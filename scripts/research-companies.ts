/**
 * research-companies.ts — 对 Top N 岗位公司联网调研
 *
 * Usage:
 *   node --experimental-strip-types scripts/research-companies.ts [variant] [--limit N]
 *   node --experimental-strip-types scripts/research-companies.ts tech-manager --limit 5
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { researchCompaniesForJobs } from "./_company-research.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "config.json"), "utf-8"));
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

function main() {
  const args = process.argv.slice(2);
  const variant = args.find((a) => !a.startsWith("--")) || "tech-manager";
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1] || "5", 10) : 5;

  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found");
    process.exit(1);
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const jobs = Object.values(cache).filter(
    (j) => j.variant === variant && j.platform === "boss"
  );

  console.log(`\n🏢 公司联网调研 · ${variant} · Top ${limit} 公司\n`);

  researchCompaniesForJobs(jobs, CONFIG.vaultPath, { limit })
    .then((results) => {
      fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");

      console.log(`\n✅ 完成: 新调研 ${results.ok} · 缓存 ${results.skipped} · 失败 ${results.failed}`);
      console.log(`   档案目录: ${path.join(CONFIG.vaultPath, "CompanyPool")}`);
      for (const u of results.updated) {
        console.log(`   · ${u.company}: ${u.status}`);
      }
    })
    .catch((e) => {
      console.error("❌", e.message);
      process.exit(1);
    });
}

main();
