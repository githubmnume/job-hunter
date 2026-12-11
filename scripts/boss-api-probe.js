/**
 * boss-api-probe.js — 粘贴到 Boss 直聘搜索结果页的 Chrome Console 中运行
 *
 * 作用：捕获 Boss 直聘搜索 API 的完整请求参数、Cookie、响应格式
 *
 * 使用方法：
 *   1. 在 Chrome 中打开 https://www.zhipin.com/web/geek/job?query=AI工程师&city=成都
 *   2. 确保已登录 Boss 直聘
 *   3. F12 打开 DevTools → Console
 *   4. 粘贴此脚本，回车运行
 *   5. 复制输出的 JSON，发给 Codex
 */

(async function probeBossAPI() {
  const results: any = {
    timestamp: new Date().toISOString(),
    url: location.href,
    cookies: {},
    apiRequests: [],
    searchRequest: null,
  };

  // 1. 提取所有 cookie
  document.cookie.split(";").forEach(c => {
    const [key, ...rest] = c.trim().split("=");
    results.cookies[key.trim()] = rest.join("=");
  });

  console.log("📋 Cookie keys:", Object.keys(results.cookies));

  // 2. 劫持 fetch 和 XHR 捕获 API 请求
  const captured: any[] = [];

  // Hook fetch
  const origFetch = window.fetch;
  window.fetch = async function(...args: any[]) {
    const [url, options] = args;
    const urlStr = typeof url === "string" ? url : url.url || url.toString();
    if (urlStr.includes("zhipin.com") && (urlStr.includes("wapi") || urlStr.includes("api"))) {
      const entry: any = {
        type: "fetch",
        url: urlStr,
        method: options?.method || "GET",
        headers: options?.headers || {},
        body: undefined,
      };
      if (options?.body) {
        try { entry.body = JSON.parse(typeof options.body === "string" ? options.body : options.body.toString()); } catch {}
      }
      captured.push(entry);
      results.apiRequests.push(entry);
      console.log(`📡 [FETCH] ${entry.method} ${urlStr}`);
    }
    const resp = await origFetch.apply(this, args as any);
    return resp;
  };

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method: string, url: string | URL) {
    const urlStr = url.toString();
    (this as any).__url = urlStr;
    (this as any).__method = method;
    return origOpen.apply(this, arguments as any);
  };
  XMLHttpRequest.prototype.send = function(body?: Document | XMLHttpRequestBodyInit | null) {
    const urlStr = (this as any).__url;
    if (urlStr && urlStr.includes("zhipin.com") && (urlStr.includes("wapi") || urlStr.includes("api"))) {
      const entry: any = {
        type: "xhr",
        url: urlStr,
        method: (this as any).__method || "GET",
        body: undefined,
      };
      if (body) {
        try { entry.body = JSON.parse(body.toString()); } catch {}
      }
      captured.push(entry);
      results.apiRequests.push(entry);
      console.log(`📡 [XHR] ${entry.method} ${urlStr}`);
    }
    return origSend.apply(this, arguments as any);
  };

  // 3. 触发一个新搜索（翻页），捕获搜索 API
  console.log("\n🔍 触发翻页以捕获搜索 API...");
  await new Promise(r => setTimeout(r, 1000));

  // 找"下一页"按钮点击
  const nextBtn = document.querySelector(".page-next, .ui-page-next, .next, [class*='next']") as HTMLElement;
  if (nextBtn && !nextBtn.classList.contains("disabled")) {
    nextBtn.click();
    console.log("   已点击下一页");
  } else {
    console.log("   ⚠️  没有下一页，尝试修改查询参数触发重新搜索...");
  }

  await new Promise(r => setTimeout(r, 5000));

  // 4. 找出搜索 API（URL 包含 search/joblist 或类似）
  const searchApis = captured.filter(c => 
    c.url.includes("search") || c.url.includes("joblist") || c.url.includes("geek/job")
  );
  if (searchApis.length > 0) {
    results.searchRequest = searchApis[searchApis.length - 1];
  }

  // 5. 恢复原始函数
  window.fetch = origFetch;
  XMLHttpRequest.prototype.open = origOpen;
  XMLHttpRequest.prototype.send = origSend;

  // 6. 输出结果
  console.log("\n" + "=".repeat(60));
  console.log("📦 探测结果（复制以下 JSON）");
  console.log("=".repeat(60));
  
  // 找出最重要的认证 cookie — Boss 登录态
  const authKeys = ["wt2", "wbg", "zp_token", "token", "__zp_stoken__", "__c", "lastCity"];
  results.authCookies = {};
  for (const k of authKeys) {
    if (results.cookies[k]) results.authCookies[k] = results.cookies[k];
  }

  const output = {
    cookies: results.cookies,
    authCookies: results.authCookies,
    searchRequest: results.searchRequest,
    apiRequests: results.apiRequests.slice(0, 10),
    note: "搜索 API 通常在 searchRequest 字段中",
  };

  console.log(JSON.stringify(output, null, 2));
  console.log("\n💡 复制上面的 JSON，返回 Codex 粘贴");
})();
