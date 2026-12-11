/**
 * _boss-api.js — Boss 直聘 API 共享层（纯 fetch，不导航页面）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const COOKIE_PATH = path.resolve(__dirname, "..", "config", "boss-cookie.txt");
export const LOG_PATH = path.resolve(__dirname, "..", "db", ".boss_search.log.jsonl");

export function logEvent(ev) {
  try {
    const dir = path.dirname(LOG_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      LOG_PATH,
      JSON.stringify({ ts: new Date().toISOString(), ...ev }) + "\n",
      "utf-8"
    );
  } catch {}
}

export function buildCookieHeader() {
  if (!fs.existsSync(COOKIE_PATH)) {
    throw new Error("未找到 cookie，请先运行: node --experimental-strip-types scripts/boss-extract-cookie.ts");
  }
  const raw = fs.readFileSync(COOKIE_PATH, "utf-8").trim();
  if (!raw || raw.startsWith("#")) {
    throw new Error("boss-cookie.txt 为空，请重新提取 cookie");
  }
  return raw.includes("wt2=") ? raw : `wt2=${raw}`;
}

export function isApiSuccess(raw) {
  if (!raw || typeof raw !== "object") return false;
  if ("code" in raw) return raw.code === 0;
  return Boolean(raw.zpData);
}

export async function fetchBossAPI(url, cookie, referer, extraHeaders = {}) {
  const headers = {
    Cookie: cookie,
    Referer: referer,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    ...extraHeaders,
  };

  const resp = await fetch(url, { headers, redirect: "manual" });
  if (resp.status >= 300 && resp.status < 400) {
    const loc = resp.headers.get("location") || "";
    if (loc.includes("login") || loc.includes("user")) {
      throw new Error("Cookie 失效，请重新提取 cookie");
    }
    return fetchBossAPI(loc, cookie, referer, extraHeaders);
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
  }
  return resp.json();
}

export function parseSalary(text) {
  if (!text) return { min: 0, max: 0 };
  const m = text.match(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*([Kk万])/);
  if (!m) return { min: 0, max: 0 };
  const mul = m[3].toLowerCase() === "万" ? 10000 : 1000;
  return {
    min: Math.round(parseFloat(m[1]) * mul),
    max: Math.round(parseFloat(m[2]) * mul),
  };
}

export function buildBossJobText(j) {
  return [
    j.jobName || j.title,
    j.postDescription || j.jobDesc || j.description,
    ...(j.jobLabels || []),
    ...(j.skills || []),
    j.jobExperience,
    j.jobDegree,
    j.brandIndustry,
    j.brandStageName,
    j.brandScaleName,
    ...(j.welfareList || []),
  ]
    .filter(Boolean)
    .join("; ");
}

export function stableJobId(j) {
  const enc = j.encryptJobId || j.encJobId;
  if (enc) return `boss-${enc}`;
  const sec = j.securityId;
  if (sec) return `boss-${sec.slice(0, 24)}`;
  return `boss-${Math.random().toString(36).slice(2, 12)}`;
}

export function jobDetailUrl(encJobId) {
  return `https://www.zhipin.com/job_detail/${encJobId}.html`;
}

/**
 * 抓取完整 JD（求职者侧）
 * 依次尝试多个已知端点
 */
export async function fetchJobDetail(cookie, job) {
  const encJobId = job.encryptJobId || job.encJobId;
  const securityId = job.securityId;
  const lid = job.lid || "";

  if (!encJobId && !securityId) return null;

  const referer = encJobId
    ? jobDetailUrl(encJobId)
    : "https://www.zhipin.com/web/geek/jobs";

  const endpoints = [];

  if (securityId) {
    endpoints.push({
      label: "geek/job/detail",
      url:
        `https://www.zhipin.com/wapi/zpgeek/job/detail.json?` +
        `securityId=${encodeURIComponent(securityId)}` +
        (lid ? `&lid=${encodeURIComponent(lid)}` : ""),
    });
    endpoints.push({
      label: "geek/job/card",
      url:
        `https://www.zhipin.com/wapi/zpgeek/job/card.json?` +
        `securityId=${encodeURIComponent(securityId)}` +
        (lid ? `&lid=${encodeURIComponent(lid)}` : ""),
    });
  }

  if (encJobId) {
    endpoints.push({
      label: "geek/job/detail-by-id",
      url:
        `https://www.zhipin.com/wapi/zpgeek/job/detail.json?` +
        `jobId=${encodeURIComponent(encJobId)}`,
    });
    endpoints.push({
      label: "zpjob/job/edit",
      url:
        `https://www.zhipin.com/wapi/zpjob/job/edit?` +
        `encJobId=${encodeURIComponent(encJobId)}&lid=&encAtsJobId=`,
      referer: `https://www.zhipin.com/web/frame/job/edit?encryptId=${encJobId}`,
    });
  }

  for (const ep of endpoints) {
    try {
      const data = await fetchBossAPI(ep.url, cookie, ep.referer || referer);
      if (!isApiSuccess(data)) continue;
      const text = extractJdText(data);
      if (text && text.length > 50) {
        return { text, endpoint: ep.label, raw: data };
      }
    } catch {
      // try next
    }
  }
  return null;
}

export function extractJdText(data) {
  const z = data?.zpData;
  if (!z) return "";

  const candidates = [
    z.jobInfo?.postDescription,
    z.jobInfo?.jobDesc,
    z.job?.postDescription,
    z.job?.jobDesc,
    z.jobDetail?.postDescription,
    z.postDescription,
    z.jobDesc,
    z.description,
  ];

  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 20) return c.trim();
  }

  // 部分接口把描述放在 html 字段
  const html = z.jobInfo?.postDescriptionHtml || z.job?.postDescriptionHtml;
  if (typeof html === "string") {
    return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  return "";
}

/** 从详情 API 提取 Boss 活跃信息 */
export function extractBossActivityFields(data) {
  const z = data?.zpData;
  if (!z) return {};
  const boss = z.bossInfo || z.boss || {};
  const job = z.jobInfo || z.job || {};
  return {
    boss_online: Boolean(boss.online ?? boss.bossOnline ?? z.bossOnline),
    boss_active_desc:
      boss.activeTimeDesc ||
      boss.activeTime ||
      boss.lastActiveTimeDesc ||
      job.activeTimeDesc ||
      z.activeTimeDesc ||
      null,
    job_valid_status: job.jobValidStatus ?? z.jobValidStatus ?? null,
  };
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
