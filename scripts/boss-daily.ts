/**
 * boss-daily.ts — 每日 Boss 求职例行脚本（一条命令跑完）
 *
 * 流程：搜索 → 拉 JD 详情 → 评分 → 更新看板
 *
 * Usage:
 *   node --experimental-strip-types scripts/boss-daily.ts [variant]
 *   node --experimental-strip-types scripts/boss-daily.ts ai-engineer
 *
 * Cookie 过期时先跑：
 *   node --experimental-strip-types scripts/boss-extract-cookie.ts
 */

import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function run(script: string, args: string[] = []) {
  const cmd = ["--experimental-strip-types", path.join("scripts", script), ...args];
  console.log(`\n▶ node ${cmd.join(" ")}\n`);
  const r = spawnSync("node", cmd, { cwd: ROOT, stdio: "inherit", encoding: "utf-8" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const variant = process.argv[2] || "tech-manager";

console.log("═".repeat(60));
console.log(`  Boss 每日例行 · 变体: ${variant}`);
console.log("═".repeat(60));

run("boss-api-search.ts", [variant, "--with-jd", "--jd-limit", "15", "--pages", "5"]);

console.log("\n═".repeat(60));
console.log("  ✅ 完成");
console.log("  · 岗位数据: db/job_cache.json");
console.log("  · 看板: ~/Documents/ResumeVault/Track/Kanban.md");
console.log("  · 岗位洞察: ~/Documents/ResumeVault/Jobs/");
console.log("  · 公司档案: ~/Documents/ResumeVault/CompanyPool/");
console.log("  · 短名单: npm run shortlist -- " + variant);
console.log("  · 打招呼: npm run greet -- " + variant);
console.log("  · 定制简历: npm run customize-resume -- " + variant);
console.log("  · 记状态: npm run track -- <job-id> greeted");
console.log("═".repeat(60));
