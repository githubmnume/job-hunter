/**
 * resume-pdf.ts — 一条命令：导出变体 + 渲染 PDF
 *
 * Usage: node --experimental-strip-types scripts/resume-pdf.ts <variant> [lang] [template]
 * Example: node --experimental-strip-types scripts/resume-pdf.ts tech-manager zh classic
 */

import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const variant = process.argv[2];
const lang = process.argv[3] || "zh";
const template = process.argv[4] || "classic";

if (!variant) {
  console.error("Usage: node scripts/resume-pdf.ts <variant> [zh|en] [classic|modern]");
  process.exit(1);
}

function run(script: string, args: string[] = []) {
  const r = spawnSync("node", ["--experimental-strip-types", path.join("scripts", script), ...args], {
    cwd: ROOT,
    stdio: "inherit",
    encoding: "utf-8",
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run("render-pdf.ts", [variant, lang, template]);
