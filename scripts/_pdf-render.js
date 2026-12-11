/**
 * HTML → PDF — 多后端，不依赖 Playwright 浏览器下载
 *
 * 优先级：
 * 1. 本机 Chrome/Edge 无头 CLI (--print-to-pdf)
 * 2. 已运行的 Chrome CDP (127.0.0.1:9222) — 与 Boss 搜岗共用
 * 3. wkhtmltopdf (brew install wkhtmltopdf)
 */

import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";

const CDP_URL = "http://127.0.0.1:9222";

const BROWSER_CANDIDATES = [
  { name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
  { name: "Google Chrome Canary", path: "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary" },
  { name: "Chromium", path: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
  { name: "Microsoft Edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
];

function profileDir() {
  return path.resolve(process.cwd(), ".chrome-pdf-profile");
}

export function htmlToPdfCli(htmlPath, pdfPath) {
  if (!fs.existsSync(htmlPath)) throw new Error(`HTML not found: ${htmlPath}`);

  const absHtml = path.resolve(htmlPath);
  const absPdf = path.resolve(pdfPath);
  const url = `file://${absHtml}`;
  const errors = [];

  fs.mkdirSync(profileDir(), { recursive: true });

  for (const browser of BROWSER_CANDIDATES) {
    if (!fs.existsSync(browser.path)) continue;
    if (fs.existsSync(absPdf)) fs.unlinkSync(absPdf);

    const r = spawnSync(
      browser.path,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        `--user-data-dir=${profileDir()}`,
        "--run-all-compositor-stages-before-draw",
        "--virtual-time-budget=8000",
        "--no-pdf-header-footer",
        `--print-to-pdf=${absPdf}`,
        url,
      ],
      { encoding: "utf-8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] }
    );

    if (r.status === 0 && fs.existsSync(absPdf) && fs.statSync(absPdf).size > 500) {
      return { engine: `${browser.name} (headless CLI)`, pdfPath: absPdf };
    }
    errors.push(`${browser.name}: ${(r.stderr || r.stdout || `exit ${r.status}`).trim().slice(0, 120)}`);
  }

  const err = new Error("Chrome CLI failed");
  err.details = errors;
  throw err;
}

export async function htmlToPdfCdp(htmlPath, pdfPath) {
  const { chromium } = await import("playwright");
  const absHtml = path.resolve(htmlPath);
  const absPdf = path.resolve(pdfPath);
  const url = `file://${absHtml}`;

  let browser;
  try {
    browser = await chromium.connectOverCDP(CDP_URL, { timeout: 5000 });
  } catch {
    const err = new Error("CDP not available");
    err.hint =
      '启动 Chrome: /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=9222 --disable-extensions --user-data-dir="$HOME/.chrome-cdp-profile"';
    throw err;
  }

  const context = browser.contexts()[0];
  if (!context) throw new Error("Chrome CDP: no browser context");

  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    await page.pdf({
      path: absPdf,
      format: "A4",
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });
  } finally {
    await page.close();
    // 不断开/关闭用户 Chrome，只关临时标签页
  }

  if (!fs.existsSync(absPdf) || fs.statSync(absPdf).size < 500) {
    throw new Error("CDP print produced empty PDF");
  }

  return { engine: "Chrome CDP (9222)", pdfPath: absPdf };
}

export function htmlToPdfWkhtml(htmlPath, pdfPath) {
  const which = spawnSync("which", ["wkhtmltopdf"], { encoding: "utf-8" });
  if (which.status !== 0 || !which.stdout.trim()) return null;

  const absPdf = path.resolve(pdfPath);
  if (fs.existsSync(absPdf)) fs.unlinkSync(absPdf);

  const r = spawnSync(
    which.stdout.trim(),
    [
      "--enable-local-file-access",
      "-B", "10mm", "-T", "10mm", "-L", "8mm", "-R", "8mm",
      path.resolve(htmlPath),
      absPdf,
    ],
    { encoding: "utf-8", timeout: 60_000 }
  );

  if (r.status === 0 && fs.existsSync(absPdf) && fs.statSync(absPdf).size > 500) {
    return { engine: "wkhtmltopdf", pdfPath: absPdf };
  }
  return null;
}

/** @returns {{ engine: string, pdfPath: string }} */
export async function renderPdf(htmlPath, pdfPath) {
  const attempts = [];

  try {
    return htmlToPdfCli(htmlPath, pdfPath);
  } catch (e) {
    attempts.push(`CLI: ${e.details?.join("; ") || e.message}`);
  }

  try {
    return await htmlToPdfCdp(htmlPath, pdfPath);
  } catch (e) {
    attempts.push(`CDP: ${e.message}`);
  }

  const wk = htmlToPdfWkhtml(htmlPath, pdfPath);
  if (wk) return wk;
  attempts.push("wkhtmltopdf: not installed");

  const err = new Error(
    `所有 PDF 后端均失败。\n` +
      attempts.map((a) => `  · ${a}`).join("\n") +
      `\n\nHTML 已保存，可用浏览器打开后 Cmd+P 另存为 PDF。`
  );
  throw err;
}
