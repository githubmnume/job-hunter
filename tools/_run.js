/**
 * tools/_run.js — 工具执行器：spawn 现有 CLI 并加 --json，解析结构化输出
 *
 * 工具层不复制业务逻辑，只把已具备 --json 的脚本包成可编排的函数。
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");

/**
 * 运行 scripts/<script> ...args --json，返回解析后的对象。
 * 非零退出但有 JSON（如 track 的 {ok:false}）也返回该对象；
 * 只有拿不到 JSON 时才抛错（带 stderr 片段）。
 */
export function runCliJson(script, args = [], { timeoutMs = 180000 } = {}) {
  const full = [
    "--experimental-strip-types",
    path.join(ROOT, "scripts", script),
    ...args,
    "--json",
  ];
  const r = spawnSync("node", full, {
    cwd: ROOT,
    encoding: "utf-8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (r.error) throw r.error;

  const out = (r.stdout || "").trim();
  if (!out) {
    throw new Error(
      `工具无输出（${script} exit ${r.status ?? "?"}）: ${(r.stderr || "").trim().slice(0, 300)}`
    );
  }
  try {
    return JSON.parse(out);
  } catch {
    throw new Error(`工具输出非 JSON（${script}）: ${out.slice(0, 200)}`);
  }
}
