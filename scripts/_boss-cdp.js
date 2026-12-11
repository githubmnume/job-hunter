/**
 * _boss-cdp.js — 通过 CDP 同步 Boss Cookie + context.request 调 API
 *
 * 不再在 Boss SPA 页面里 page.evaluate(fetch)，避免 navigation destroy context。
 */

import fs from "fs";
import { chromium } from "playwright";
import { COOKIE_PATH, isApiSuccess, logEvent } from "./_boss-api.js";

export const CDP_URL = "http://127.0.0.1:9222";

// 全程复用一个标签页，避免「新开标签→跳转→关闭」反复开合导致窗口频闪
const SHARED_PAGES = new WeakMap();

export async function getSharedPage(context) {
  let page = SHARED_PAGES.get(context);
  if (page && !page.isClosed()) return page;
  page = await context.newPage();
  SHARED_PAGES.set(context, page);
  return page;
}

export async function closeSharedPage(context) {
  const page = context ? SHARED_PAGES.get(context) : null;
  SHARED_PAGES.delete(context);
  if (page) await page.close().catch(() => {});
}

export const CHROME_START_HINT = `
请先启动 Chrome（调试模式）并在其中登录 Boss：

  /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome \\
    --remote-debugging-port=9222 \\
    --disable-extensions \\
    --user-data-dir="$HOME/.chrome-cdp-profile"

然后在 Chrome 里打开 https://www.zhipin.com 并确认已登录。
`.trim();

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export async function connectCDP(maxRetries = 5) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await chromium.connectOverCDP(CDP_URL);
    } catch {
      if (i === maxRetries - 1) {
        throw new Error("无法连接 Chrome CDP (127.0.0.1:9222)\n" + CHROME_START_HINT);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error("unreachable");
}

export function cookiesToHeader(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

export async function saveCookies(cookies) {
  const header = cookiesToHeader(cookies);
  fs.writeFileSync(COOKIE_PATH, header + "\n", "utf-8");
  return header;
}

/**
 * 后台开标签页刷新 __zp_stoken__，然后立即关闭（不刷带 query 的搜索 URL）
 */
export async function syncBossCookiesViaCDP() {
  console.log("   🔄 CDP 同步 Boss Cookie（复用标签页）...");
  const browser = await connectCDP();
  const context = browser.contexts()[0];
  if (!context) throw new Error("Chrome 无可用 context");

  const page = await getSharedPage(context);
  await page.goto("https://www.zhipin.com/web/geek/jobs", {
    waitUntil: "domcontentloaded",
    timeout: 25000,
  });
  await page.waitForTimeout(3000);

  const cookies = await context.cookies("https://www.zhipin.com");
  const wt2 = cookies.find((c) => c.name === "wt2");
  const stoken = cookies.find((c) => c.name === "__zp_stoken__");

  if (!wt2) {
    throw new Error("Chrome 里未登录 Boss，请先在浏览器中登录 zhipin.com");
  }

  const header = await saveCookies(cookies);
  console.log(
    "   ✓ Cookie 已同步" +
      (stoken ? "（含 __zp_stoken__）" : "（⚠️ 无 __zp_stoken__）")
  );
  logEvent({
    event: "session_refresh",
    has_stoken: Boolean(stoken),
    cookie_count: cookies.length,
    mode: "sync_only",
  });
  return { header, context, browser };
}

/** 用 Playwright APIRequestContext + 浏览器 Cookie 调 Boss API（无 page.evaluate） */
export async function fetchBossApiViaContext(context, apiUrl, referer) {
  const cookies = await context.cookies("https://www.zhipin.com");
  const cookieHeader = cookiesToHeader(cookies);

  const resp = await context.request.get(apiUrl, {
    headers: {
      Cookie: cookieHeader,
      Referer: referer,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "User-Agent": UA,
    },
  });

  const text = await resp.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`非 JSON 响应 HTTP ${resp.status()}: ${text.slice(0, 200)}`);
  }

  if (!resp.ok() && !isApiSuccess(data)) {
    throw new Error(`HTTP ${resp.status()}: ${data?.message || text.slice(0, 120)}`);
  }
  return data;
}

/** 仅连接 CDP，不打开新标签（JD 拉取复用搜索会话时用） */
export async function connectBossContext() {
  const browser = await connectCDP();
  const context = browser.contexts()[0];
  if (!context) throw new Error("Chrome 无可用 context");
  return { browser, context };
}

/** @deprecated */
export async function refreshBossSession(_searchUrl) {
  const { header } = await syncBossCookiesViaCDP();
  return { cookies: [], cookieHeader: header, page: null, browser: null };
}

/** 在 Chrome 内直接打开 API URL 读 JSON（复用同一标签，避免频闪） */
export async function fetchBossApiViaPageGoto(context, apiUrl, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30000;
  const page = await getSharedPage(context);

  const resp = await page.goto(apiUrl, {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs,
  });
  if (!resp) throw new Error("goto API 无响应");

  const text = await page.locator("body").innerText();
  let data;
  try {
    data = JSON.parse(text.trim());
  } catch {
    throw new Error(`API 非 JSON HTTP ${resp.status()}: ${text.slice(0, 150)}`);
  }

  await saveCookies(await context.cookies("https://www.zhipin.com"));
  return data;
}

/**
 * CDP 搜索：同步 Cookie → 拉取指定页
 * @returns {{ data, context, header, fetchPage }}
 */
export async function searchJobsViaCDP(query, cityCode, fetchBossAPI, referer, page = 1) {
  const apiUrl = buildJobListUrl(query, cityCode, page);
  const { header, context } = await syncBossCookiesViaCDP();

  async function fetchPage(pageNum) {
    const url = buildJobListUrl(query, cityCode, pageNum);

    try {
      console.log(`   📡 Chrome goto API (page ${pageNum})...`);
      const data = await fetchBossApiViaPageGoto(context, url);
      if (isApiSuccess(data)) {
        console.log(`   ✅ Chrome goto page ${pageNum} 成功`);
        return data;
      }
      console.log(`   ⚠️  Chrome goto code=${data?.code} ${data?.message || ""}`);
    } catch (e) {
      console.log(`   ⚠️  Chrome goto: ${e.message}`);
    }

    try {
      const data = await fetchBossAPI(url, header, referer);
      if (isApiSuccess(data)) {
        console.log(`   ✅ Node fetch page ${pageNum} 成功`);
        return data;
      }
      console.log(`   ⚠️  Node fetch code=${data?.code} ${data?.message || ""}`);
    } catch (e) {
      console.log(`   ⚠️  Node fetch: ${e.message}`);
    }

    console.log(`   📡 context.request page ${pageNum}...`);
    const data = await fetchBossApiViaContext(context, url, referer);
    if (!isApiSuccess(data)) {
      throw new Error(data?.message || `Boss API code=${data?.code}`);
    }
    console.log(`   ✅ context.request page ${pageNum} 成功`);
    return data;
  }

  const data = await fetchPage(page);
  return { data, context, header, fetchPage };
}

export function buildJobListUrl(query, cityCode, page = 1, pageSize = 30) {
  return (
    `https://www.zhipin.com/wapi/zpgeek/search/joblist.json?` +
    `scene=1&query=${encodeURIComponent(query)}&city=${cityCode}` +
    `&page=${page}&pageSize=${pageSize}`
  );
}
