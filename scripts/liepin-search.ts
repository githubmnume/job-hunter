/**
 * liepin-search.ts — 猎聘真实搜索
 *
 * Same architecture as boss-search.ts, using the _platform.js shared layer.
 * Lower anti-bot intensity than Boss.
 *
 * Usage: node --experimental-strip-types scripts/liepin-search.ts <variant> [--strict]
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright";
import {
  RateLimiter,
  PlatformAdapter,
  pickUserAgent,
  parseSalary,
  humanDelay,
} from "./_platform.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const LOG_PATH = path.resolve(__dirname, "..", "db", ".liepin_search.log.jsonl");

function logEvent(event: Record<string, unknown>): void {
  try {
    fs.appendFileSync(LOG_PATH, JSON.stringify({ ts: new Date().toISOString(), ...event }) + "\n", "utf-8");
  } catch {}
}

class LiepinAdapter extends PlatformAdapter {
  constructor() { super("liepin"); }
}

const adapter = new LiepinAdapter();

async function extractListings(page: any): Promise<any[]> {
  return await page.evaluate(() => {
    const cards = document.querySelectorAll(".job-card, .list-item, [data-jid]");
    const results: any[] = [];
    cards.forEach((card: any) => {
      try {
        const titleEl = card.querySelector(".job-title, .title");
        const companyEl = card.querySelector(".company-name, .comp-name");
        const salaryEl = card.querySelector(".salary, .price");
        const linkEl = card.querySelector("a");
        const cityEl = card.querySelector(".area, .location");

        const url = linkEl?.getAttribute("href") || "";
        const fullUrl = url.startsWith("http") ? url : "https://www.liepin.com" + url;

        results.push({
          id: card.getAttribute("data-jid") || url.split("/").pop()?.split("?")[0] || Math.random().toString(36),
          title: titleEl?.textContent?.trim() || "",
          company: companyEl?.textContent?.trim() || "",
          salary_text: salaryEl?.textContent?.trim() || "",
          url: fullUrl,
          city: cityEl?.textContent?.trim() || "",
          jd_text: "",
        });
      } catch {}
    });
    return results;
  });
}

async function extractJD(page: any): Promise<string> {
  return await page.evaluate(() => {
    const el = document.querySelector(".job-intro, .job-content, .content");
    return el?.textContent?.trim() || "";
  });
}

function calculateMatchScore(jdText: string, variantDef: any, resume: any): number {
  let score = 0;
  const jdLower = jdText.toLowerCase();
  for (const kw of variantDef.search_keywords || []) {
    if (jdLower.includes(kw.toLowerCase())) score += 12;
  }
  const resumeText = JSON.stringify(resume.sections || []).toLowerCase();
  const techTerms = ["go", "python", "java", "kubernetes", "docker", "grpc", "kafka",
    "微服务", "分布式", "架构", "大模型", "llm"];
  for (const term of techTerms) {
    if (resumeText.includes(term) && jdLower.includes(term)) score += 8;
  }
  if (jdLower.includes((variantDef.search_city || "").toLowerCase())) score += 5;
  return Math.min(score, 100);
}

function calculateAuthenticity(job: any, existing?: any): { score: number; signals: string[] } {
  let score = 100;
  const signals: string[] = [];
  const daysSinceFirstSeen = existing?.first_seen
    ? Math.floor((Date.now() - new Date(existing.first_seen).getTime()) / (1000 * 60 * 60 * 24))
    : 0;
  if (daysSinceFirstSeen > 60) { score -= 30; signals.push(`已发布 ${daysSinceFirstSeen} 天`); }
  if (existing && !existing.jd_changed && (existing.refresh_count || 0) > 3) {
    score -= 15; signals.push(`JD 未变但刷新 ${existing.refresh_count} 次`);
  }
  if ((job.jd_text || "").length < 100) { score -= 10; signals.push("JD 文本过短"); }
  if (job.salary_max && job.salary_min && job.salary_max / job.salary_min > 5) {
    score -= 10; signals.push("薪资跨度大");
  }
  return { score: Math.max(0, score), signals };
}

async function waitForEnter(prompt: string): Promise<void> {
  console.log(`\n   ${prompt}`);
  console.log("   按 ENTER 继续... ");
  await new Promise<void>((resolve) => process.stdin.once("data", () => resolve()));
}

async function main() {
  const arg1 = process.argv[2];
  const args = process.argv.slice(3);
  const strict = args.includes("--strict");

  if (arg1 === "--status") {
    const limiter = new RateLimiter({ minIntervalMs: 2000, dailyLimit: 80 });
    console.log(`\n📊 猎聘状态: ${JSON.stringify(limiter.status())}`);
    console.log(`   Session: ${fs.existsSync(adapter.sessionPath) ? "✅" : "❌"}`);
    return;
  }

  const variantName = arg1;
  if (!variantName) {
    console.error("Usage: liepin-search <variant> [--strict] | --status");
    process.exit(1);
  }

  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variantName];
  if (!variantDef) { console.error(`Variant "${variantName}" not found.`); process.exit(1); }

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));

  const limiter = new RateLimiter({
    minIntervalMs: strict ? 5000 : 2000,
    dailyLimit: strict ? 30 : 80,
  });
  console.log(`\n📊 节奏限制器: ${JSON.stringify(limiter.status())}\n`);

  logEvent({ event: "search_start", variant: variantName, strict });

  console.log(`🌐 启动猎聘搜索...\n`);
  const browser = await chromium.launch({ headless: false });
  const storageState = await adapter.loadSession();
  const context = await browser.newContext({
    storageState,
    viewport: { width: 1440, height: 900 },
    userAgent: pickUserAgent(),
    locale: "zh-CN",
  });
  const page = await context.newPage();

  await limiter.wait();

  const keywords = (variantDef.search_keywords || []).join(" ");
  const city = variantDef.search_city || "北京";
  const url = `https://www.liepin.com/zhaopin/?key=${encodeURIComponent(keywords)}&city=${encodeURIComponent(city)}`;

  console.log(`   → ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanDelay(page, strict ? 3000 : 1500);

  // Login check
  if (!storageState || await page.locator(".login-btn, .user-login").count() > 0) {
    console.log("\n   🔐 需要登录猎聘账号。");
    await waitForEnter("登录完成后按 ENTER 保存 session...");
    await adapter.saveSession(context);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await humanDelay(page, 2000);
  }

  await page.waitForSelector(".job-card, .list-item", { timeout: 15000 }).catch(() => {});
  await humanDelay(page, 1000);

  console.log("\n   📋 解析岗位列表...");
  const rawJobs = await extractListings(page);
  console.log(`   找到 ${rawJobs.length} 个岗位\n`);

  const detailLimit = strict ? 3 : Math.min(rawJobs.length, 10);
  console.log(`   📄 获取 Top ${detailLimit} 个 JD...\n`);

  for (let i = 0; i < detailLimit && i < rawJobs.length; i++) {
    const job = rawJobs[i];
    try {
      const detailPage = await context.newPage();
      await detailPage.goto(job.url, { waitUntil: "domcontentloaded", timeout: 15000 });
      await humanDelay(detailPage, strict ? 2000 : 1000);
      job.jd_text = await extractJD(detailPage);
      await detailPage.close();
      if (i < detailLimit - 1) await limiter.wait();
    } catch (e: any) {
      console.log(`      ${i + 1}/${detailLimit}: ${job.title} - 失败: ${e.message}`);
    }
  }

  // Merge with cache
  let cache: Record<string, any> = {};
  if (fs.existsSync(CACHE_PATH)) cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));

  let newCount = 0;
  for (const job of rawJobs) {
    const id = `liepin-${job.id}`;
    const now = new Date().toISOString();
    if (cache[id]) {
      cache[id].last_refreshed = now;
      cache[id].refresh_count++;
      cache[id].jd_changed = cache[id].jd_changed || cache[id].jd_text !== job.jd_text;
    } else {
      const { parseSalary } = await import("./_platform.js");
      const salary = parseSalary(job.salary_text);
      cache[id] = {
        id, title: job.title, company: job.company, platform: "liepin",
        url: job.url, jd_text: job.jd_text,
        salary_min: salary.min, salary_max: salary.max,
        city: job.city,
        first_seen: now, last_refreshed: now, refresh_count: 1,
        jd_changed: false, authenticity_score: 0,
        status: "discovered", variant: variantName,
        match_score: 0, ghost_signals: [], logs: [],
      };
      newCount++;
    }
    cache[id].match_score = calculateMatchScore(cache[id].jd_text, variantDef, resume);
    const ghost = calculateAuthenticity(cache[id], cache[id]);
    cache[id].authenticity_score = ghost.score;
    cache[id].ghost_signals = ghost.signals;
  }

  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");

  logEvent({ event: "search_complete", variant: variantName, found: rawJobs.length, new: newCount });
  console.log(`\n✅ 完成: 找到 ${rawJobs.length}, 新增 ${newCount}`);
  console.log(`\n💡 节奏限制器: ${JSON.stringify(limiter.status())}`);

  await browser.close();
}

main().catch((e) => {
  logEvent({ event: "error", message: e.message });
  console.error(`\n❌ 错误: ${e.message}`);
  process.exit(1);
});
