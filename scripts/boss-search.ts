/**
 * boss-search.ts — Boss直聘真实搜索（V2，含护栏与可观测性）
 *
 * ⚠️ RISK NOTES (see references/platform-risks.md):
 * - Always headed mode (headless is detected)
 * - Rate limiter prevents daily overage
 * - First run requires manual login; session saved
 * - Anti-CAPTCHA: stop and ask user, never auto-solve
 *
 * Usage:
 *   node --experimental-strip-types scripts/boss-search.ts <variant>
 *   node --experimental-strip-types scripts/boss-search.ts <variant> --strict
 *   node --experimental-strip-types scripts/boss-search.ts --status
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
const LOG_PATH = path.resolve(__dirname, "..", "db", ".boss_search.log.jsonl");

const BOSS_SEARCH_URL = "https://www.zhipin.com/web/geek/job";
const BOSS_RESUME_URL = "https://www.zhipin.com/web/geek/resume";

// ── Logging ────────────────────────────────────────────────────────

function logEvent(event: Record<string, unknown>): void {
  try {
    const dir = path.dirname(LOG_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(LOG_PATH, JSON.stringify({ ts: new Date().toISOString(), ...event }) + "\n", "utf-8");
  } catch {}
}

// ── Captcha detection ──────────────────────────────────────────────

async function detectCaptcha(page: any): Promise<boolean> {
  const indicators = [
    ".verify-slider",
    ".geetest_slider",
    "[class*='captcha']",
    "[class*='verify']",
    "iframe[src*='captcha']",
    "iframe[src*='verify']",
  ];
  for (const sel of indicators) {
    const count = await page.locator(sel).count();
    if (count > 0) return true;
  }
  // Check for blocked page content
  const text = await page.locator("body").textContent().catch(() => "");
  if (text.includes("访问频次") || text.includes("请完成验证") || text.includes("behavior check")) {
    return true;
  }
  return false;
}

// ── Boss adapter ────────────────────────────────────────────────────

class BossAdapter extends PlatformAdapter {
  constructor() {
    super("boss");
    this.searchUrl = BOSS_SEARCH_URL;
  }

  async healthCheck(page: any): Promise<{ healthy: boolean; reason?: string }> {
    const captcha = await detectCaptcha(page);
    if (captcha) return { healthy: false, reason: "CAPTCHA detected" };
    return { healthy: true };
  }
}

const adapter = new BossAdapter();

// ── Parsing helpers ────────────────────────────────────────────────

interface RawJob {
  id: string;
  title: string;
  company: string;
  salary_text: string;
  url: string;
  city: string;
  experience?: string;
  education?: string;
  jd_text: string;
}

async function extractListings(page: any): Promise<RawJob[]> {
  return await page.evaluate(() => {
    const cards = document.querySelectorAll(".job-card, .job-list-item");
    const results: any[] = [];
    cards.forEach((card: any) => {
      try {
        const titleEl = card.querySelector(".job-name");
        const companyEl = card.querySelector(".company-name");
        const salaryEl = card.querySelector(".salary");
        const linkEl = card.querySelector("a");
        const cityEl = card.querySelector(".job-area");
        const expEl = card.querySelector(".job-info .tag-list li");

        const url = linkEl?.getAttribute("href") || "";
        const fullUrl = url.startsWith("http") ? url : "https://www.zhipin.com" + url;

        results.push({
          id: fullUrl.split("/").pop()?.split("?")[0] || Math.random().toString(36),
          title: titleEl?.textContent?.trim() || "",
          company: companyEl?.textContent?.trim() || "",
          salary_text: salaryEl?.textContent?.trim() || "",
          url: fullUrl,
          city: cityEl?.textContent?.trim() || "",
          experience: expEl?.textContent?.trim() || "",
          jd_text: "",
        });
      } catch {}
    });
    return results;
  });
}

async function extractJD(page: any): Promise<string> {
  return await page.evaluate(() => {
    const el = document.querySelector(".job-detail-body, .job-sec-text, .text");
    return el?.textContent?.trim() || "";
  });
}

// ── Scoring (same as search-jobs.ts) ───────────────────────────────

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
    score -= 15;
    signals.push(`JD 未变但刷新 ${existing.refresh_count} 次`);
  }
  if ((job.jd_text || "").length < 100) { score -= 10; signals.push("JD 文本过短"); }
  if (job.salary_max && job.salary_min && job.salary_max / job.salary_min > 5) {
    score -= 10;
    signals.push("薪资跨度大");
  }
  return { score: Math.max(0, score), signals };
}

// ── Main ───────────────────────────────────────────────────────────

async function waitForEnter(prompt: string): Promise<void> {
  console.log(`\n   ${prompt}`);
  console.log("   按 ENTER 继续... ");
  await new Promise<void>((resolve) => {
    process.stdin.once("data", () => resolve());
  });
}

// ── Stealth helpers ─────────────────────────────────────────────

async function injectStealth(page: any): Promise<void> {
  // Remove navigator.webdriver and other automation signals
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
    Object.defineProperty(navigator, "languages", { get: () => ["zh-CN", "zh", "en"] });
    // Override chrome.runtime
    (window as any).chrome = { runtime: {} };
  });
}

function isLoginPage(url: string): boolean {
  return url.includes("/web/user/") ||
    url.includes("/web/common/security/login") ||
    url.includes("/account-bind") ||
    url === "about:blank" ||
    url.includes("/web/geek/recommend") ||
    !url.includes("/web/geek/job");
}

async function checkLoginUI(page: any): Promise<boolean> {
  // Separate CSS selectors and Playwright text selectors
  const cssSelectors = [
    ".login-dialog", ".sign-in", ".login-panel", ".register-panel",
    "[class*=login]", "[class*=Login]",
    ".scan-login", ".qr-login",
  ];
  for (const sel of cssSelectors) {
    try {
      const c = await page.locator(sel).count();
      if (c > 0) return true;
    } catch {}
  }
  // Playwright text selectors separately
  try {
    const c = await page.locator("text=登录").first().count();
    if (c > 0) return true;
  } catch {}
  try {
    const c = await page.locator("text=扫码登录").first().count();
    if (c > 0) return true;
  } catch {}
  return false;
}

// ── Main ───────────────────────────────────────────────────────────


// ── Cleanup helper ────────────────────────────────────────────────

async function cleanup(context: any): Promise<void> {
  const cdpBrowser = (globalThis as any).__cdpBrowser;
  if (cdpBrowser) {
    try { await cdpBrowser.close(); } catch {}
  } else {
    try { await context.close(); } catch {}
  }
}

async function main() {
  const arg1 = process.argv[2];
  const args = process.argv.slice(3);
  const strict = args.includes("--strict");

  // --status mode
  if (arg1 === "--status") {
    const limiter = new RateLimiter({ minIntervalMs: 3000, dailyLimit: 50 });
    console.log("\n📊 Boss搜索状态:");
    console.log("   " + JSON.stringify(limiter.status()));
    const userDataDir = path.resolve(__dirname, "..", "db", "boss_userdata");
    const hasSession = fs.existsSync(path.join(userDataDir, "Default", "Cookies"));
    console.log("   Session: " + (hasSession ? "✅ 已有持久化 Profile" : "❌ 未登录"));
    return;
  }

  const variantName = arg1;
  if (!variantName) {
    console.error("Usage: boss-search <variant> [--strict] | --status");
    process.exit(1);
  }

  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variantName];
  if (!variantDef) { console.error("Variant \"" + variantName + "\" not found."); process.exit(1); }

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));

  // Rate limiter
  const limiter = new RateLimiter({
    minIntervalMs: strict ? 8000 : 3000,
    dailyLimit: strict ? 20 : 50,
  });
  console.log("\n📊 节奏限制器: " + JSON.stringify(limiter.status()) + "\n");
  if (limiter.status().remaining === 0) {
    console.error("❌ 今日额度已用完。明天再试。");
    process.exit(1);
  }

  logEvent({ event: "search_start", variant: variantName, strict });

  // ── Browser connection via CDP ─────────────────────────────────
  // Connect to already-running Chrome (no sandbox launch needed)
  const CDP_URL = "http://127.0.0.1:9222";
  const CHROME_CMD = "/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome";
  const CHROME_ARGS = "--remote-debugging-port=9222 --disable-extensions --user-data-dir=\"$HOME/.chrome-cdp-profile\"";
  let context: any;

  let cdpBrowser: any = null;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      cdpBrowser = await chromium.connectOverCDP(CDP_URL);
      break;
    } catch {
      if (attempt === 1) {
        console.log("   ⏳ Chrome CDP 未就绪，正在等待...");
        console.log("\n   💡 请在另一个终端执行:");
        console.log("      " + CHROME_CMD + " " + CHROME_ARGS);
        console.log("\n      (脚本将每 3 秒自动重试，最多 10 次)\n");
      }
      if (attempt === 10) {
        logEvent({ event: "cdp_connect_failed", attempt: 10 });
        console.error("\n   ❌ Chrome 未能在 30 秒内启动。请确认命令是否执行成功。");
        process.exit(1);
      }
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  console.log("   ✓ 已连接到 Chrome (CDP)\n");
  (globalThis as any).__cdpBrowser = cdpBrowser;

  // Create a fresh incognito context + page (never reuse existing pages)
  context = await cdpBrowser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  await injectStealth(page);

  await limiter.wait();

  const keywords = (variantDef.search_keywords || []).join(" ");
  const city = variantDef.search_city || "北京";
  const searchUrl = adapter.searchUrl + "?query=" + encodeURIComponent(keywords) + "&city=" + encodeURIComponent(city);

  console.log("   → " + searchUrl);
  await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanDelay(page, strict ? 3000 : 1500);

  // ── Login detection ──────────────────────────────────────────────
  let currentUrl = page.url();
  logEvent({ event: "landed", url: currentUrl });

  if (isLoginPage(currentUrl) || await checkLoginUI(page)) {
    logEvent({ event: "login_required", url: currentUrl });
    console.log("\n   ⚠️  检测到需要登录 (URL: " + currentUrl + ")");
    console.log("   🔐 请在浏览器中扫码登录，完成后回到终端按 ENTER");
    console.log("   💡 登录一次后，后续运行会自动记住（持久化 Profile）。\n");
    await waitForEnter("登录完成后按 ENTER 继续...");
    // Reload search page after login
    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanDelay(page, 2000);

    currentUrl = page.url();
    if (isLoginPage(currentUrl)) {
      console.log("\n   ❌ 登录后仍然在登录页。URL: " + currentUrl);
      console.log("   💡 建议: 确认已在浏览器中完成扫码/输入，或手动登录后重试。\n");
      logEvent({ event: "login_failed", url: currentUrl });
      await cleanup(context);
      process.exit(1);
    }
    logEvent({ event: "login_success" });
    console.log("   ✅ 登录成功！Session 已持久化到 boss_userdata/\n");
  }

  // Health check
  const health = await adapter.healthCheck(page);
  if (!health.healthy) {
    logEvent({ event: "captcha_detected", reason: health.reason });
    console.log("\n   ❌ " + health.reason);
    await waitForEnter("在浏览器中解决验证后，按 ENTER 继续...");
    await humanDelay(page, 2000);
    const recheck = await adapter.healthCheck(page);
    if (!recheck.healthy) {
      console.log("   ❌ 验证未解决。建议今天停止所有自动化操作。");
      logEvent({ event: "captcha_unresolved" });
      await cleanup(context);
      process.exit(1);
    }
  }

  // Wait for job list
  await page.waitForSelector(".job-card, .job-list-item", { timeout: 15000 }).catch(() => {});
  await humanDelay(page, 1000);

  console.log("\n   📋 解析岗位列表...");
  const rawJobs = await extractListings(page);
  console.log("   找到 " + rawJobs.length + " 个岗位\n");

  // Fetch JD details (rate-limited)
  const detailLimit = strict ? 3 : Math.min(rawJobs.length, 10);
  console.log("   📄 获取 Top " + detailLimit + " 个 JD 详情...\n");

  for (let i = 0; i < detailLimit && i < rawJobs.length; i++) {
    const job = rawJobs[i];
    try {
      const detailPage = await context.newPage();
      await detailPage.goto(job.url, { waitUntil: "domcontentloaded", timeout: 15000 });
      await humanDelay(detailPage, strict ? 2500 : 1200);
      job.jd_text = await extractJD(detailPage);
      await detailPage.close();
      if (i < detailLimit - 1) {
        await limiter.wait();
      }
    } catch (e: any) {
      console.log("      " + (i + 1) + "/" + detailLimit + ": " + job.title + " - 失败: " + e.message);
    }
  }

  // Merge with cache
  let cache: Record<string, any> = {};
  if (fs.existsSync(CACHE_PATH)) cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));

  let newCount = 0;
  for (const job of rawJobs) {
    const id = "boss-" + job.id;
    const now = new Date().toISOString();
    if (cache[id]) {
      cache[id].last_refreshed = now;
      cache[id].refresh_count++;
      cache[id].jd_changed = cache[id].jd_changed || cache[id].jd_text !== job.jd_text;
    } else {
      const salary = parseSalary(job.salary_text);
      cache[id] = {
        id, title: job.title, company: job.company, platform: "boss",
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

  logEvent({
    event: "search_complete",
    variant: variantName,
    found: rawJobs.length,
    new: newCount,
    withJD: rawJobs.filter((j: any) => j.jd_text).length,
  });

  console.log("\n✅ 完成: 找到 " + rawJobs.length + ", 新增 " + newCount + ", 有JD " + rawJobs.filter((j: any) => j.jd_text).length);
  console.log("   节奏限制器状态: " + JSON.stringify(limiter.status()));
  console.log("\n💡 下一步:");
  console.log("   node --experimental-strip-types scripts/search-jobs.ts " + variantName);
  console.log("   node --experimental-strip-types scripts/generate-greeting.ts <job-id>");

  await cleanup(context);
}

main().catch((e) => {
  logEvent({ event: "error", message: e.message });
  console.error(`\n❌ 错误: ${e.message}`);
  console.log(`\n💡 Tips:`);
  console.log(`   -- 首次使用需手动登录，session 会自动保存`);
  console.log(`   -- 触发验证码：手动解决后按 ENTER`);
  console.log(`   -- 频繁失败：使用 --strict 降低频率`);
  console.log(`   -- 查看限制: boss-search --status`);
  process.exit(1);
});
