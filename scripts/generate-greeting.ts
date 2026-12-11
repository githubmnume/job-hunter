/**
 * generate-greeting.ts — Boss 直聘风格开场白生成（单岗位）
 *
 * Usage:
 *   npm run generate-greeting -- <job-id>
 *   npm run generate-greeting -- <job-id> --style short
 *
 * 批量短名单：npm run greet -- tech-manager
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  buildGreetingVariants,
  loadGreetingProfile,
  jobFullText,
  parseRoleAngle,
  extractJdKeywords,
  resumeUsesTemplate,
} from "./_greeting.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

function main() {
  const args = process.argv.slice(2);
  const jobId = args.find((a) => !a.startsWith("--"));
  const style = args.includes("--style")
    ? args[args.indexOf("--style") + 1] || "all"
    : "all";

  if (!jobId) {
    console.error("Usage: npm run generate-greeting -- <job-id> [--style short|standard|bold|all]");
    console.error("批量：npm run greet -- tech-manager");
    process.exit(1);
  }

  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found.");
    process.exit(1);
  }

  const resume = fs.existsSync(RESUME_PATH)
    ? JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"))
    : { sections: [] };
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const profile = loadGreetingProfile();
  const jobs = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));

  const job = jobs[jobId];
  if (!job) {
    console.error(`Job "${jobId}" not found.`);
    process.exit(1);
  }

  const variantDef = variants[job.variant] || variants["tech-manager"];
  const g = buildGreetingVariants(job, variantDef, resume, profile);
  const fullText = jobFullText(job);
  const { angle, hook } = parseRoleAngle(job.title, fullText);
  const kws = extractJdKeywords(fullText);

  const authStatus =
    job.authenticity_score > 70 ? "🟢" :
    job.authenticity_score >= 40 ? "🟡" : "🔴";

  console.log("═".repeat(64));
  console.log(`  岗位: ${job.title} @ ${job.company}`);
  console.log(`  变体: ${variantDef.label_zh}  |  匹配 ${job.match_score}%  |  真实度 ${authStatus} ${job.authenticity_score}`);
  console.log(`  解析: ${angle} → ${hook}`);
  if (kws.length) console.log(`  JD 关键词: ${kws.join(", ")}`);
  console.log("═".repeat(64));

  if (resumeUsesTemplate(resume, variantDef)) {
    console.log("\n⚠️  简历还是模板内容，文案用的是 greeting-profile.json 兜底。\n");
  }

  const printStyle = (label: string, text: string, note?: string) => {
    console.log(`\n【${label}】${note ? `  ${note}` : ""}`);
    console.log(`(${text.length} 字)`);
    console.log(text);
  };

  if (style === "all" || style === "short") {
    printStyle("极速版 · 推荐发 Boss", g.short, "≤200字，HR 扫一眼能 get 到点");
  }
  if (style === "all" || style === "standard") {
    printStyle("标准版", g.standard);
  }
  if (style === "all" || style === "bold") {
    printStyle("进攻版", g.bold);
  }
  if (style === "all") {
    printStyle("English · Short", g.en_short);
    printStyle("English · Standard", g.en_standard);
  }

  console.log("\n💡 批量生成：npm run greet -- " + (job.variant || "tech-manager"));
  console.log("⚠️  审核后再手动发送，不会自动投递。");

  if (job.status === "discovered") {
    job.status = "saved";
    fs.writeFileSync(CACHE_PATH, JSON.stringify(jobs, null, 2), "utf-8");
    console.log("\n✓ 状态已更新: discovered → saved");
  }
}

main();
