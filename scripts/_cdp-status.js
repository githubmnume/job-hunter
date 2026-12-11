/**
 * _cdp-status.js — Chrome CDP 状态检测 & 启动（轻量，只用 node fetch，不加载 playwright）
 *
 * CDP 端口 127.0.0.1:9222，与 _boss-cdp.js 保持一致（同一 profile）。
 */

import fs from "fs";
import os from "os";
import { spawn } from "child_process";

export const CDP_HOST = "127.0.0.1";
export const CDP_PORT = 9222;
export const CDP_URL = `http://${CDP_HOST}:${CDP_PORT}`;
export const CHROME_USER_DATA_DIR = `${os.homedir()}/.chrome-cdp-profile`;

const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

export function findChromeBin() {
  return CHROME_CANDIDATES.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  }) || null;
}

/** 探测 CDP 是否在线。返回 { up, browser }，永不抛错。 */
export async function isCdpUp(timeoutMs = 800) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${CDP_URL}/json/version`, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return { up: false, browser: null };
    const data = await res.json().catch(() => ({}));
    return { up: true, browser: data.Browser || data.browser || null };
  } catch {
    return { up: false, browser: null };
  }
}

/** 启动 Chrome 调试实例（detached，不阻塞）。 */
export function openChromeCdp(url = "https://www.zhipin.com") {
  const bin = findChromeBin();
  if (!bin) {
    return { ok: false, error: "未找到 Google Chrome（/Applications 或 PATH）" };
  }
  try {
    const child = spawn(
      bin,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${CHROME_USER_DATA_DIR}`,
        // 关闭扩展，避免扩展的 service worker 目标（无 browserContextId）
        // 让 Playwright connectOverCDP 触发 assert 崩溃
        "--disable-extensions",
        "--disable-component-extensions-with-background-pages",
        url,
      ],
      { detached: true, stdio: "ignore" }
    );
    child.unref();
    return { ok: true, bin, userDataDir: CHROME_USER_DATA_DIR };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
