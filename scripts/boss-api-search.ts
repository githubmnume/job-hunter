/**
 * boss-api-search.ts — Boss 直聘搜索（纯 fetch API）
 *
 * Usage:
 *   node --experimental-strip-types scripts/boss-api-search.ts <variant>
 *   node --experimental-strip-types scripts/boss-api-search.ts ai-engineer --with-jd --jd-limit 15 --pages 5
 *   node --experimental-strip-types scripts/boss-api-search.ts tech-manager --pages 1 --max-queries 2
 *
 * Cookie: scripts/boss-extract-cookie.ts
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exportKanban } from "./_kanban.js";
import { scoreJobs, printScoreSummary } from "./_scoring.js";
import {
  buildCookieHeader,
  buildBossJobText,
  fetchBossAPI,
  isApiSuccess,
  logEvent,
  parseSalary,
  stableJobId,
  jobDetailUrl,
} from "./_boss-api.js";
import { searchJobsViaCDP, buildJobListUrl, CHROME_START_HINT, fetchBossApiViaPageGoto, fetchBossApiViaContext, closeSharedPage } from "./_boss-cdp.js";
import {
  enrichJobsWithJdViaCDP,
  pickJdFetchTargets,
  hasDetailJd,
  needsDetailJd,
} from "./_boss-jd-fetch.js";
import { parseJdText } from "./_jd-parse.js";
import { buildMatchDetail, applyMatchDetailScore } from "./_match-detail.js";
import { buildCompanyProfile } from "./_company-profile.js";
import { checkHardFilter, passesHardFilter, getHardFilterSalaryMin } from "./_hard-filters.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const CITIES_PATH = path.resolve(__dirname, "..", "config", "cities.json");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");

interface BossJob {
  securityId?: string;
  encryptJobId?: string;
  jobName?: string;
  title?: string;
  brandName?: string;
  companyName?: string;
  salaryDesc?: string;
  salary?: string;
  cityName?: string;
  areaDistrict?: string;
  jobLabels?: string[];
  skills?: string[];
  brandIndustry?: string;
  jobExperience?: string;
  jobDegree?: string;
  brandStageName?: string;
  brandScaleName?: string;
  welfareList?: string[];
  proxyJob?: number;
  lid?: string;
  bossOnline?: boolean;
  jobValidStatus?: number;
  activeTimeDesc?: string;
}

interface CdpState {
  context: any;
  cookieHeader: string;
  usedCdp: boolean;
}

function parseArgs(argv: string[]) {
  const variant = argv.find((a) => !a.startsWith("--")) || "";
  const withJd = argv.includes("--with-jd");
  const limitIdx = argv.indexOf("--jd-limit");
  const jdLimit = limitIdx >= 0 ? parseInt(argv[limitIdx + 1] || "10", 10) : 10;
  const pagesIdx = argv.indexOf("--pages");
  const maxPages = pagesIdx >= 0 ? parseInt(argv[pagesIdx + 1] || "5", 10) : 5;
  const maxQueriesIdx = argv.indexOf("--max-queries");
  const maxQueries =
    maxQueriesIdx >= 0 ? parseInt(argv[maxQueriesIdx + 1] || "0", 10) : 0;
  return {
    variant,
    withJd,
    jdLimit,
    maxPages: Math.max(1, Math.min(maxPages, 20)),
    maxQueries: maxQueries > 0 ? maxQueries : 0,
  };
}

function sleepMs(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomPageDelayMs() {
  return 2500 + Math.floor(Math.random() * 4500); // 2.5–7s
}

function mergeJobLists(pages: any[]): { jobs: BossJob[]; total: number; pagesFetched: number; hasMore: boolean } {
  const seen = new Set<string>();
  const jobs: BossJob[] = [];
  let total = 0;
  let hasMore = false;

  for (const raw of pages) {
    total = raw?.zpData?.resCount ?? raw?.zpData?.totalCount ?? total;
    hasMore = Boolean(raw?.zpData?.hasMore);
    for (const j of normalizeJobs(raw)) {
      const id = stableJobId(j);
      if (seen.has(id)) continue;
      seen.add(id);
      jobs.push(j);
    }
  }

  return { jobs, total, pagesFetched: pages.length, hasMore };
}

function parseCookieMap(cookie: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key) map[key.trim()] = rest.join("=");
  }
  return map;
}

function resolveCityCode(variantDef: any, cookie: string): string {
  if (variantDef.search_city_code) return String(variantDef.search_city_code);
  const cities = fs.existsSync(CITIES_PATH)
    ? JSON.parse(fs.readFileSync(CITIES_PATH, "utf-8"))
    : {};
  const cityName = variantDef.search_city || "成都";
  if (cities[cityName]) return cities[cityName];
  const lastCity = parseCookieMap(cookie).lastCity;
  if (lastCity) return lastCity;
  throw new Error("无法解析城市代码，请在 variants.json 设置 search_city_code");
}

function normalizeJobs(raw: any): BossJob[] {
  if (!raw?.zpData) return [];
  const data = raw.zpData;
  if (Array.isArray(data.jobList)) return data.jobList;
  if (data.data && Array.isArray(data.data.jobList)) return data.data.jobList;
  return [];
}

function bossRecordFromApi(
  j: BossJob,
  variantName: string,
  cityName: string,
  now: string,
  matchedQueries: string[] = []
) {
  const enc = j.encryptJobId || "";
  const salary = parseSalary(j.salaryDesc || j.salary || "");
  return {
    title: j.jobName || j.title || "",
    company: j.brandName || j.companyName || "",
    platform: "boss",
    encrypt_job_id: enc,
    security_id: j.securityId || "",
    lid: j.lid || "",
    url: enc ? jobDetailUrl(enc) : "",
    salary_min: salary.min,
    salary_max: salary.max,
    city: j.cityName || j.areaDistrict || cityName,
    jd_text: buildBossJobText(j),
    jd_fetched: false,
    jobLabels: j.jobLabels || [],
    skills: j.skills || [],
    brandIndustry: j.brandIndustry,
    jobExperience: j.jobExperience,
    jobDegree: j.jobDegree,
    proxyJob: j.proxyJob || 0,
    boss_online: Boolean(j.bossOnline),
    job_valid_status: j.jobValidStatus ?? 1,
    boss_active_desc: j.activeTimeDesc || null,
    matched_queries: matchedQueries,
    first_seen: now,
    last_refreshed: now,
    last_seen_in_search: now,
    refresh_count: 1,
    jd_changed: false,
    authenticity_score: 0,
    status: "discovered",
    variant: variantName,
    match_score: 0,
    ghost_signals: [],
  };
}

async function fetchKeywordPages(
  query: string,
  cityCode: string,
  maxPages: number,
  cookie: string,
  cdpState: CdpState | null
): Promise<{ jobs: BossJob[]; pagesFetched: number; total: number; cdpState: CdpState }> {
  const referer =
    "https://www.zhipin.com/web/geek/job?query=" +
    encodeURIComponent(query) +
    "&city=" +
    cityCode;

  let context = cdpState?.context ?? null;
  let cookieHeader = cdpState?.cookieHeader ?? cookie;
  let usedCdp = cdpState?.usedCdp ?? false;
  let fetchPageFn: ((pageNum: number) => Promise<any>) | null = null;

  async function fetchPageNode(pageNum: number) {
    const url = buildJobListUrl(query, cityCode, pageNum);
    return fetchBossAPI(url, cookieHeader, referer);
  }

  const pageRawList: any[] = [];

  if (context && cdpState?.usedCdp) {
    async function fetchPageCdp(pageNum: number) {
      const url = buildJobListUrl(query, cityCode, pageNum);
      try {
        console.log(`   📡 Chrome goto API (page ${pageNum})...`);
        const data = await fetchBossApiViaPageGoto(context, url);
        if (isApiSuccess(data)) {
          console.log(`   ✅ Chrome goto page ${pageNum} 成功`);
          return data;
        }
      } catch (e: any) {
        console.log(`   ⚠️  Chrome goto page ${pageNum}: ${e.message}`);
      }
      try {
        const data = await fetchBossAPI(url, cookieHeader, referer);
        if (isApiSuccess(data)) return data;
      } catch {}
      const data = await fetchBossApiViaContext(context, url, referer);
      if (!isApiSuccess(data)) {
        throw new Error(data?.message || `Boss API code=${data?.code}`);
      }
      return data;
    }
    fetchPageFn = fetchPageCdp;
    try {
      const data = await fetchPageCdp(1);
      pageRawList.push(data);
      console.log("   ✅ CDP 复用 page 1 成功");
    } catch (e: any) {
      console.log(`   ⚠️  CDP 复用 page 1 失败: ${e.message}，尝试 Node fetch`);
      context = null;
      fetchPageFn = null;
    }
  }

  if (pageRawList.length === 0) {
    try {
      console.log("   📡 Node fetch page 1...");
      const data = await fetchPageNode(1);
      if (isApiSuccess(data)) {
        pageRawList.push(data);
        fetchPageFn = fetchPageNode;
        console.log("   ✅ Node fetch page 1 成功");
      } else if (data?.code === 37) {
        console.log("   ⚠️  code 37 环境异常（__zp_stoken__ 过期）");
      } else {
        throw new Error("API code=" + data?.code + " " + (data?.message || ""));
      }
    } catch (e: any) {
      console.log("   ⚠️  Node fetch 失败: " + e.message);
    }
  }

  if (pageRawList.length === 0) {
    console.log("   💡 切换到 Chrome CDP 同步 Cookie");
    const result = await searchJobsViaCDP(query, cityCode, fetchBossAPI, referer, 1);
    pageRawList.push(result.data);
    context = result.context;
    cookieHeader = result.header || cookieHeader;
    fetchPageFn = result.fetchPage;
    usedCdp = true;
    console.log("   ✅ 搜索 API page 1 成功");
  }

  let hasMore = Boolean(pageRawList[0]?.zpData?.hasMore);
  for (let page = 2; page <= maxPages && hasMore; page++) {
    const delay = randomPageDelayMs();
    console.log(`   ⏳ 翻页间隔 ${(delay / 1000).toFixed(1)}s → page ${page}`);
    await sleepMs(delay);

    try {
      const data = await (fetchPageFn as (n: number) => Promise<any>)(page);
      if (!isApiSuccess(data)) {
        console.log(`   ⚠️  page ${page} 失败 code=${data?.code} ${data?.message || ""}，停止翻页`);
        break;
      }
      const n = normalizeJobs(data).length;
      hasMore = Boolean(data?.zpData?.hasMore);
      pageRawList.push(data);
      console.log(`   ✅ page ${page}: ${n} 条 | hasMore=${hasMore}`);
      if (n === 0) break;
    } catch (e: any) {
      console.log(`   ⚠️  page ${page} 异常: ${e.message}，停止翻页`);
      break;
    }
  }

  const { jobs, total, pagesFetched } = mergeJobLists(pageRawList);
  console.log(`   📦 「${query}」: ${jobs.length} 条（${pagesFetched} 页）| 平台总计约 ${total} 条`);

  return {
    jobs,
    pagesFetched,
    total,
    cdpState: { context, cookieHeader, usedCdp },
  };
}

async function enrichWithJd(
  cache: Record<string, any>,
  variantName: string,
  variantDef: any,
  _cookie: string,
  limit: number,
  resume: any,
  cdpContext: any = null,
  cachePath: string = CACHE_PATH
) {
  const variantJobs = Object.values(cache).filter(
    (j) => j.variant === variantName && j.platform === "boss"
  ) as any[];

  const hardOk = variantJobs.filter((j) => passesHardFilter(j, variantDef));
  const hardFiltered = variantJobs.length - hardOk.length;

  const permanentSkipped = hardOk.filter((j) => j.jd_skip).length;
  const cooldownSkipped = hardOk.filter(
    (j) => !j.jd_skip && !hasDetailJd(j) && !needsDetailJd(j)
  ).length;

  const eligible = hardOk.filter((j) => !j.jd_skip && passesHardFilter(j, variantDef));
  const targets = pickJdFetchTargets(eligible, limit);

  console.log(
    `\n   📋 JD 队列: 硬过滤 ${hardFiltered} · 永久跳过 ${permanentSkipped} · 冷却跳过 ${cooldownSkipped} · 本轮拉 ${targets.length}`
  );

  if (targets.length === 0) {
    console.log("\n   ℹ️  无需拉取 JD 详情（已完整或处于失败冷却）");
    return 0;
  }

  const vaultPath = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;

  console.log(`\n   📄 拉取 JD 详情 (CDP, 本批 ${targets.length} 条，按匹配分优先)…`);
  targets.slice(0, 3).forEach((j, i) => {
    console.log(`      ${i + 1}. ${j.title} @ ${j.company} (${j.match_score || 0}%)`);
  });
  if (targets.length > 3) console.log(`      … 共 ${targets.length} 条`);

  const { ok, total } = await enrichJobsWithJdViaCDP(targets, limit, cdpContext, () => {
    fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), "utf-8");
  });

  console.log(`\n   📊 JD 本批: ${ok}/${total} 条完整 (≥${200}字)`);

  for (const job of targets) {
    if (!hasDetailJd(job)) continue;

    job.jd_parsed = parseJdText(job.jd_text);
    job.company_profile = job.company_profile || buildCompanyProfile(job, vaultPath);

    const detail = buildMatchDetail(job, resume, job.jd_parsed, variantDef);
    applyMatchDetailScore(job, detail);
  }

  const missed = targets.filter((j) => !hasDetailJd(j));
  for (const job of missed) {
    console.log(`      ⚠️  ${job.title} @ ${job.company} — 未拿到完整 JD`);
  }

  return ok;
}

async function main() {
  const rawArgv = process.argv.slice(2);
  const JSON_OUT = rawArgv.includes("--json");
  const realLog = console.log;
  // --json：人类日志全部转 stderr，stdout 只留最终 JSON
  if (JSON_OUT) console.log = (...a: any[]) => console.error(...a);

  const { variant: variantName, withJd, jdLimit, maxPages, maxQueries } = parseArgs(
    rawArgv.filter((a) => a !== "--json")
  );
  if (!variantName) {
    console.error(
      "Usage: node --experimental-strip-types scripts/boss-api-search.ts <variant> [--with-jd] [--jd-limit N] [--pages N] [--max-queries N] [--json]"
    );
    process.exit(1);
  }

  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variantName];
  if (!variantDef) {
    console.error(`Variant ${variantName} not found.`);
    process.exit(1);
  }

  let cookie: string;
  try {
    cookie = buildCookieHeader();
  } catch (e: any) {
    console.error("❌ " + e.message);
    process.exit(1);
  }

  const allKeywords = variantDef.search_keywords?.length
    ? variantDef.search_keywords
    : ["AI工程师"];
  const queries =
    maxQueries > 0 ? allKeywords.slice(0, maxQueries) : allKeywords;
  const cityName = variantDef.search_city || "成都";
  const cityCode = resolveCityCode(variantDef, cookie);

  console.log("🔍 Boss API 搜索");
  console.log("   关键词: " + queries.join(" | "));
  console.log("   城市: " + cityName + " (" + cityCode + ")");
  console.log("   翻页: 每词最多 " + maxPages + " 页");
  console.log("   硬过滤: 薪资≥" + getHardFilterSalaryMin(variantDef) + " · 错岗词");

  const mergedMap = new Map<string, { job: BossJob; matched_queries: string[] }>();
  let cdpState: CdpState | null = null;
  let totalPagesFetched = 0;
  let usedCdp = false;

  for (let qi = 0; qi < queries.length; qi++) {
    const query = queries[qi];
    if (qi > 0) {
      const delay = randomPageDelayMs();
      console.log(`\n   ⏳ 词间间隔 ${(delay / 1000).toFixed(1)}s`);
      await sleepMs(delay);
    }
    console.log(`\n   🔑 [${qi + 1}/${queries.length}] ${query}`);

    try {
      const result = await fetchKeywordPages(query, cityCode, maxPages, cookie, cdpState);
      cdpState = result.cdpState;
      usedCdp = usedCdp || result.cdpState.usedCdp;
      totalPagesFetched += result.pagesFetched;

      for (const j of result.jobs) {
        const id = stableJobId(j);
        const existing = mergedMap.get(id);
        if (existing) {
          if (!existing.matched_queries.includes(query)) {
            existing.matched_queries.push(query);
          }
        } else {
          mergedMap.set(id, { job: j, matched_queries: [query] });
        }
      }
    } catch (e: any) {
      console.error(`   ❌ 关键词「${query}」搜索失败: ${e.message}`);
      if (qi === 0) {
        console.error("\n" + CHROME_START_HINT);
        process.exit(1);
      }
    }
  }

  const mergedEntries = [...mergedMap.values()];
  const jobs = mergedEntries.map((e) => e.job);

  console.log(
    `\n   汇总: ${jobs.length} 条（${queries.length} 词 · ${totalPagesFetched} 页）\n`
  );

  let cache: Record<string, any> = {};
  if (fs.existsSync(CACHE_PATH)) cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));

  for (const job of Object.values(cache) as any[]) {
    const len = (job.jd_text || "").trim().length;
    if (len >= 200 && job.jd_fetched && job.jd_endpoint) {
      job.jd_detail_fetched = true;
    } else if (len < 200 && (job.jd_detail_fetched || job.jd_endpoint)) {
      job.jd_detail_fetched = false;
    }
  }

  let newCount = 0;
  let refreshedCount = 0;
  let filteredCount = 0;
  const now = new Date().toISOString();

  for (const { job: j, matched_queries } of mergedEntries) {
    const id = stableJobId(j);
    const filterResult = checkHardFilter(j, variantDef);
    const existing = cache[id];

    if (!filterResult.ok) {
      filteredCount++;
      if (existing) {
        existing.last_seen_in_search = now;
        refreshedCount++;
      }
      continue;
    }

    const record = bossRecordFromApi(j, variantName, cityName, now, matched_queries);

    if (!existing) {
      cache[id] = { id, ...record };
      newCount++;
    } else {
      const prev = existing;
      const prevJd = prev.jd_text;
      const mergedQueries = [
        ...new Set([...(prev.matched_queries || []), ...matched_queries]),
      ];
      cache[id] = {
        ...prev,
        ...record,
        matched_queries: mergedQueries,
        first_seen: prev.first_seen,
        refresh_count: (prev.refresh_count || 0) + 1,
        status: prev.status || "discovered",
        security_id: record.security_id || prev.security_id,
        lid: record.lid || prev.lid,
        boss_online: record.boss_online,
        job_valid_status: record.job_valid_status ?? prev.job_valid_status,
        boss_active_desc: record.boss_active_desc || prev.boss_active_desc,
        last_seen_in_search: now,
        jd_text:
          (prev.jd_text || "").trim().length >= 200 &&
          (prev.jd_detail_fetched || (prev.jd_fetched && prev.jd_endpoint))
            ? prev.jd_text
            : record.jd_text,
        jd_fetched:
          ((prev.jd_text || "").trim().length >= 200 &&
            (prev.jd_detail_fetched || (prev.jd_fetched && prev.jd_endpoint))) ||
          false,
        jd_detail_fetched:
          (prev.jd_text || "").trim().length >= 200 &&
          (prev.jd_detail_fetched || Boolean(prev.jd_fetched && prev.jd_endpoint)),
        jd_endpoint:
          (prev.jd_text || "").trim().length >= 200 ? prev.jd_endpoint : undefined,
        jd_parsed: prev.jd_parsed,
        match_details: prev.match_details,
        screening: prev.screening,
        company_profile: prev.company_profile,
        jd_fetch_attempts: prev.jd_fetch_attempts,
        last_jd_fetch_attempt: prev.last_jd_fetch_attempt,
        jd_skip: prev.jd_skip,
        jd_last_error: prev.jd_last_error,
        jd_changed:
          (prev.jd_detail_fetched || (prev.jd_fetched && prev.jd_endpoint)) &&
          prevJd !== prev.jd_text,
      };
      refreshedCount++;
    }
  }

  console.log(
    `   过滤: 抓取 ${jobs.length} · 硬过滤 ${filteredCount} · 新增 ${newCount} · 刷新 ${refreshedCount}`
  );

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));
  const vaultPath = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;

  scoreJobs(cache, variantName, variantDef, resume);

  if (withJd) {
    const jdOk = await enrichWithJd(
      cache,
      variantName,
      variantDef,
      cookie,
      jdLimit,
      resume,
      cdpState?.context ?? null,
      CACHE_PATH
    );
    logEvent({ event: "jd_fetch", variant: variantName, fetched: jdOk, limit: jdLimit });
  }

  // 复用标签页收尾：全程只用一个标签，最后关掉
  if (cdpState?.context) {
    await closeSharedPage(cdpState.context);
  }

  scoreJobs(cache, variantName, variantDef, resume);

  for (const job of Object.values(cache) as any[]) {
    if (job.variant !== variantName) continue;
    if (!(job.jd_text || "").length) continue;
    job.jd_parsed = job.jd_parsed || parseJdText(job.jd_text);
    job.company_profile = job.company_profile || buildCompanyProfile(job, vaultPath);
    applyMatchDetailScore(job, buildMatchDetail(job, resume, job.jd_parsed, variantDef));
  }

  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");
  try {
    exportKanban(true);
  } catch {}

  try {
    const { spawnSync } = await import("child_process");
    spawnSync(
      "node",
      ["--experimental-strip-types", path.join("scripts", "export-job-insights.ts"), variantName, "--limit", "15"],
      { cwd: path.resolve(__dirname, ".."), stdio: JSON_OUT ? "ignore" : "inherit" }
    );
  } catch {}

  logEvent({
    event: "search_complete",
    variant: variantName,
    found: jobs.length,
    filtered: filteredCount,
    new: newCount,
    refreshed: refreshedCount,
    queries: queries.length,
    pages: totalPagesFetched,
    with_jd: withJd,
    via_cdp: usedCdp,
  });

  for (const j of jobs.slice(0, 5)) {
    console.log(`   📌 ${j.jobName} @ ${j.brandName} | ${j.salaryDesc}`);
  }

  console.log(
    `\n✅ 完成: 抓取 ${jobs.length} 条 · 过滤 ${filteredCount} · 新增 ${newCount} · 刷新 ${refreshedCount}`
  );
  printScoreSummary(variantDef, cache, variantName);
  console.log("💡 Kanban → Track/Kanban.md");
  console.log(
    `💡 岗位洞察 → ${path.join(JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "config.json"), "utf-8")).vaultPath, "Jobs")}`
  );

  if (JSON_OUT) {
    console.log = realLog;
    const variantJobs = Object.values(cache)
      .filter((j: any) => j.variant === variantName)
      .sort((a: any, b: any) => (b.match_score || 0) - (a.match_score || 0))
      .map((j: any) => ({
        id: j.id,
        title: j.title,
        company: j.company,
        matchScore: j.match_score ?? 0,
        authenticity: j.authenticity_score ?? 0,
        activity: j.hiring_activity_score ?? null,
        jdQuality: j.jd_quality_score ?? null,
        status: j.status || "discovered",
      }));
    process.stdout.write(
      JSON.stringify(
        {
          ok: true,
          variant: variantName,
          fetched: jobs.length,
          filtered: filteredCount,
          new: newCount,
          refreshed: refreshedCount,
          pagesFetched: totalPagesFetched,
          viaCdp: usedCdp,
          jobs: variantJobs,
        },
        null,
        2
      ) + "\n"
    );
  }
}

main().catch((e: any) => {
  logEvent({ event: "error", message: e.message });
  console.error("\n❌ " + e.message);
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify({ ok: false, error: e.message }) + "\n");
  }
  process.exit(1);
});
