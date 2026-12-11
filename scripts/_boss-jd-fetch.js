/**
 * _boss-jd-fetch.js — 通过 CDP 拉取岗位 JD 详情
 */

import { isApiSuccess, extractJdText, extractBossActivityFields, jobDetailUrl } from "./_boss-api.js";
import {
  fetchBossApiViaPageGoto,
  syncBossCookiesViaCDP,
  getSharedPage,
} from "./_boss-cdp.js";
import { parseBossActiveDesc } from "./_job-activity.js";

/** 每条 JD 之间的随机间隔（毫秒），降低 Boss 限流/风控风险 */
const JD_FETCH_INTERVAL_MIN_MS = 3000;
const JD_FETCH_INTERVAL_MAX_MS = 10000;
/** 单条岗位 JD 拉取总超时（含所有端点尝试） */
const JOB_JD_TOTAL_MS = 36000;
/** 单个 API goto 超时 */
const API_GOTO_MS = 15000;
/** HTML 详情页 goto 超时 */
const HTML_GOTO_MS = 18000;
/** 完整 JD 最少字数（低于此视为未拉全，下次继续） */
const MIN_DETAIL_JD_LEN = 200;

function isValidDetailJd(text) {
  return typeof text === "string" && text.trim().length >= MIN_DETAIL_JD_LEN;
}

function randomJdFetchDelayMs() {
  return (
    JD_FETCH_INTERVAL_MIN_MS +
    Math.floor(Math.random() * (JD_FETCH_INTERVAL_MAX_MS - JD_FETCH_INTERVAL_MIN_MS + 1))
  );
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 是否已有详情页/接口拉取的完整 JD */
export function hasDetailJd(job) {
  const text = (job.jd_text || "").trim();
  if (text.length < MIN_DETAIL_JD_LEN) return false;
  if (job.jd_detail_fetched) return true;
  return Boolean(job.jd_fetched && job.jd_endpoint);
}

/** 是否还需要拉详情 JD */
function jdCooldownHours(attempts) {
  if (attempts >= 3) return 24 * 7;
  if (attempts >= 2) return 24;
  if (attempts >= 1) return 6;
  return 0;
}

export function needsDetailJd(job) {
  if (hasDetailJd(job)) return false;
  if (job.jd_skip) return false;

  const attempts = job.jd_fetch_attempts || 0;
  const lastAt = job.last_jd_fetch_attempt;
  if (attempts > 0 && lastAt) {
    const hours = (Date.now() - new Date(lastAt).getTime()) / 3600000;
    const cooldown = jdCooldownHours(attempts);
    if (hours < cooldown) return false;
  }
  return true;
}

function classifyJdError(detail, err) {
  const msg = err?.message || "";
  if (msg.includes("timeout") || msg.includes("超时")) return "timeout";
  if (msg.includes("HTTP")) return "http";
  if (!detail) return "empty";
  return "unknown";
}

/** 挑选待拉 JD 的岗位：按匹配分优先，跳过已完整 JD / jd_skip / 冷却中 */
export function pickJdFetchTargets(jobs, limit = 15) {
  return [...jobs]
    .filter((j) => !j.jd_skip && needsDetailJd(j))
    .sort((a, b) => {
      const scoreDiff = (b.match_score || 0) - (a.match_score || 0);
      if (scoreDiff !== 0) return scoreDiff;
      const attemptDiff = (a.jd_fetch_attempts || 0) - (b.jd_fetch_attempts || 0);
      if (attemptDiff !== 0) return attemptDiff;
      return (a.first_seen || "").localeCompare(b.first_seen || "");
    })
    .slice(0, limit);
}

function detailEndpoints(job) {
  const enc = job.encrypt_job_id || job.encryptJobId;
  const sec = job.security_id || job.securityId;
  const lid = job.lid || "";
  const endpoints = [];

  if (sec) {
    endpoints.push({
      label: "geek/job/detail",
      url:
        `https://www.zhipin.com/wapi/zpgeek/job/detail.json?` +
        `securityId=${encodeURIComponent(sec)}` +
        (lid ? `&lid=${encodeURIComponent(lid)}` : ""),
    });
    endpoints.push({
      label: "geek/job/card",
      url:
        `https://www.zhipin.com/wapi/zpgeek/job/card.json?` +
        `securityId=${encodeURIComponent(sec)}` +
        (lid ? `&lid=${encodeURIComponent(lid)}` : ""),
    });
  }
  if (enc) {
    endpoints.push({
      label: "geek/job/detail-by-id",
      url: `https://www.zhipin.com/wapi/zpgeek/job/detail.json?jobId=${encodeURIComponent(enc)}`,
    });
    endpoints.push({
      label: "job_detail_html",
      url: jobDetailUrl(enc),
      isHtml: true,
    });
  }
  return endpoints;
}

async function extractJdFromDetailPage(page) {
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const selectors = [
      ".job-sec-text",
      ".job-detail-section .text",
      '[class*="job-detail"] .text',
      ".detail-content",
    ];
    let jdText = "";
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length) {
        const t = [...nodes].map((n) => n.innerText?.trim()).filter(Boolean).join("\n\n");
        if (t.length > 80) {
          jdText = t;
          break;
        }
      }
    }
    if (!jdText) {
      const main = document.querySelector(".job-detail, .job-box, main");
      jdText = main?.innerText?.trim() || document.body.innerText?.trim() || "";
    }
    jdText = jdText.replace(/\n{3,}/g, "\n\n").trim();

    const body = document.body.innerText || "";
    const activeMatch = body.match(
      /(刚刚活跃|今日活跃|今天活跃|3日内活跃|三日内活跃|本周活跃|一周内活跃|2周内活跃|两周内活跃|本月活跃|一个月内活跃|近一个月活跃)/
    );

    return {
      text: jdText,
      boss_active_desc: activeMatch ? activeMatch[1] : null,
    };
  });
}

async function fetchJobDetailInner(context, job) {
  for (const ep of detailEndpoints(job)) {
    if (ep.isHtml) continue;
    try {
      const data = await fetchBossApiViaPageGoto(context, ep.url, { timeoutMs: API_GOTO_MS });
      if (!isApiSuccess(data)) continue;
      const text = extractJdText(data);
      if (isValidDetailJd(text)) {
        const activity = extractBossActivityFields(data);
        const parsed =
          parseBossActiveDesc(activity.boss_active_desc || "") ||
          parseBossActiveDesc(text);
        return {
          text,
          endpoint: ep.label,
          raw: data,
          activity: {
            ...activity,
            boss_active_desc: activity.boss_active_desc || parsed?.label || null,
            activity_parsed: parsed,
          },
        };
      }
    } catch {
      // next endpoint
    }
  }

  for (const ep of detailEndpoints(job)) {
    if (!ep.isHtml) continue;
    const page = await getSharedPage(context);
    try {
      await page.goto(ep.url, { waitUntil: "domcontentloaded", timeout: HTML_GOTO_MS });
      const extracted = await extractJdFromDetailPage(page);
      const text = extracted?.text || "";
      if (isValidDetailJd(text)) {
        const parsed = parseBossActiveDesc(extracted.boss_active_desc || text);
        return {
          text,
          endpoint: ep.label,
          raw: null,
          activity: {
            boss_active_desc: extracted.boss_active_desc || parsed?.label || null,
            activity_parsed: parsed,
          },
        };
      }
    } catch {
      // next
    }
  }

  return null;
}

/** 在已有 context 上尝试各 JD 端点（复用同一标签，避免频闪） */
export async function fetchJobDetailViaContext(context, job) {
  try {
    return await withTimeout(fetchJobDetailInner(context, job), JOB_JD_TOTAL_MS, job.company);
  } catch {
    return null;
  }
}

/** 批量拉 JD：复用已有 CDP context，避免二次 connect */
export async function enrichJobsWithJdViaCDP(
  targets,
  _limit = 15,
  existingContext = null,
  onJobDone = null
) {
  if (!targets.length) return { ok: 0, context: existingContext };

  let context = existingContext;
  if (!context) {
    const synced = await syncBossCookiesViaCDP();
    context = synced.context;
  } else {
    console.log("   ♻️  复用搜索 CDP 会话（跳过 Cookie 同步）");
  }

  let ok = 0;

  for (let i = 0; i < targets.length; i++) {
    const job = targets[i];
    const t0 = Date.now();
    process.stdout.write(`      · ${job.title} @ ${job.company} … `);

    let detail = null;
    let fetchErr = null;
    try {
      detail = await fetchJobDetailViaContext(context, job);
    } catch (e) {
      fetchErr = e;
      console.log(`— (${e.message})`);
    }

    if (detail?.text) {
      const prev = job.jd_text || "";
      job.jd_text = detail.text;
      job.jd_fetched = true;
      job.jd_detail_fetched = true;
      job.jd_endpoint = detail.endpoint;
      job.jd_changed = prev.length > 0 && prev !== detail.text;
      job.jd_fetch_attempts = 0;
      job.last_jd_fetch_attempt = null;
      job.jd_last_error = null;
      job.last_refreshed = new Date().toISOString();
      if (detail.activity) {
        if (detail.activity.boss_active_desc) job.boss_active_desc = detail.activity.boss_active_desc;
        if (detail.activity.boss_online != null) job.boss_online = detail.activity.boss_online;
        if (detail.activity.job_valid_status != null) {
          job.job_valid_status = detail.activity.job_valid_status;
        }
        if (detail.activity.activity_parsed) job.activity_parsed = detail.activity.activity_parsed;
      }
      ok++;
      const activeHint = job.boss_active_desc ? ` · ${job.boss_active_desc}` : "";
      console.log(
        `✅ ${detail.text.length}字 (${detail.endpoint}, ${((Date.now() - t0) / 1000).toFixed(1)}s)${activeHint}`
      );
    } else {
      job.jd_fetch_attempts = (job.jd_fetch_attempts || 0) + 1;
      job.last_jd_fetch_attempt = new Date().toISOString();
      job.jd_last_error = classifyJdError(detail, fetchErr);
      if (job.jd_fetch_attempts >= 3 && (job.match_score || 0) < 50) {
        job.jd_skip = true;
      }
      const skipHint = job.jd_skip ? " · 永久跳过" : "";
      console.log(
        `— (第 ${job.jd_fetch_attempts} 次失败, ${job.jd_last_error}, ${((Date.now() - t0) / 1000).toFixed(1)}s${skipHint})`
      );
    }

    if (onJobDone) {
      try {
        onJobDone(job, ok);
      } catch {
        /* ignore */
      }
    }

    if (i < targets.length - 1) {
      const delay = randomJdFetchDelayMs();
      console.log(`      ⏳ 间隔 ${(delay / 1000).toFixed(1)}s`);
      await sleep(delay);
    }
  }

  return { ok, context, total: targets.length };
}
