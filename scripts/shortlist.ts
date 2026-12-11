/**
 * shortlist.ts — 可投短名单（匹配 + 初筛 + 活跃度 + JD质量）
 *
 * Usage:
 *   npm run shortlist -- tech-manager
 *   npm run shortlist -- tech-manager --limit 8
 *   npm run shortlist -- tech-manager --include-ok
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  parseShortlistArgs,
  pickShortlistJobs,
  conclusionOf,
  activityIndicator,
  assertKnownFlags,
  buildShortlistJson,
} from "./_shortlist-lib.js";
import { saveLastList } from "./_last-list.js";
import { buildResume, writeResume } from "./_resume-lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf-8"));
const CACHE_PATH = path.join(ROOT, "db", "job_cache.json");
const RESUME_PATH = path.join(ROOT, "data", "resume.json");
const VARIANTS_PATH = path.join(ROOT, "config", "variants.json");
const TRACK_DIR = path.join(CONFIG.vaultPath, "Track");

function mdShortlist(variant: string, jobs: any[], opts: ReturnType<typeof parseShortlistArgs>): string {
  const today = new Date().toISOString().split("T")[0];
  const lines = [
    `# 可投短名单 · ${variant}`,
    ``,
    `> 自动生成 ${today} · Top ${jobs.length}`,
    `>`,
    `> 条件：初筛=${opts.includeOk ? "值得重点投|可以投" : "值得重点投"} · 匹配≥${opts.minMatch}% · 真实度≥${opts.minAuth} · 活跃度≥${opts.minActivity} · JD质量≥${opts.minJdQuality} · 排除 stale/dead`,
    ``,
    `| # | 初筛 | 匹配 | 活跃度 | JD质量 | 真实度 | 公司 | 岗位 | 薪资 | id |`,
    `|---|------|------|--------|--------|--------|------|------|------|----|`,
  ];

  jobs.forEach((j, i) => {
    const salary =
      j.salary_min || j.salary_max
        ? `${Math.round((j.salary_min || 0) / 1000)}-${Math.round((j.salary_max || 0) / 1000)}K`
        : "—";
    const act = `${activityIndicator(j.hiring_status || j.hiring_activity_score)} ${j.hiring_status_label || ""} ${j.hiring_activity_score ?? ""}`.trim();
    lines.push(
      `| ${i + 1} | ${conclusionOf(j)} | ${j.match_score}% | ${act} | ${j.jd_quality_score}(${j.jd_quality_grade || "—"}) | ${j.authenticity_score} | ${j.company} | ${j.title} | ${salary} | \`${j.id}\` |`
    );
  });

  lines.push(``, `## 行动清单`, ``);
  jobs.forEach((j, i) => {
    const highlight =
      j.screening?.apply_advice?.resume_highlight?.slice(0, 3)?.join("；") ||
      j.match_details?.screening?.apply_advice?.resume_highlight?.slice(0, 3)?.join("；") ||
      "—";
    lines.push(`### ${i + 1}. ${j.title} @ ${j.company}`);
    lines.push(``);
    lines.push(`- [ ] 定制简历（突出：${highlight}）`);
    lines.push(`- [ ] \`npm run customize-resume -- ${j.id}\``);
    lines.push(`- [ ] \`npm run greet -- ${j.id}\``);
    lines.push(`- [ ] \`npm run track -- ${j.id} greeted\``);
    if (j.url) lines.push(`- 链接：${j.url}`);
    lines.push(``);
  });

  if (jobs.length === 0) {
    lines.push(`_(无命中。可试 \`--include-ok\` 或降低 \`--min-jd-quality\` / \`--min-activity\`。)_`);
  }

  return lines.join("\n");
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`
🎯 shortlist — 可投短名单

用法:
  npm run shortlist -- tech-manager
  npm run shortlist -- tech-manager --limit 8
  npm run shortlist -- tech-manager --include-ok

参数:
  --limit N          最多几条 (默认 10)
  --min-match N      最低匹配 (默认 50)
  --min-auth N       最低真实度 (默认 70)
  --min-activity N   最低活跃度 (默认 50)
  --min-jd-quality N 最低 JD 质量 (默认 65)
  --include-ok       纳入「可以投」
  --no-refresh       不重算分数
  --json             结构化输出（stdout 只出一个 JSON）
`);
    return;
  }
  try {
    assertKnownFlags(argv, [], { context: "shortlist" });
  } catch (e: any) {
    console.error(`\n❌ ${e.message}\n`);
    process.exit(1);
  }
  const opts = parseShortlistArgs(argv);
  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found，请先跑 boss-daily");
    process.exit(1);
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  // 每次从 Vault 重建，防 stale（Vault 改了但没人跑过 customize-resume 的情况）
  const resume = buildResume(CONFIG.vaultPath, opts.variant, VARIANTS_PATH);
  writeResume(resume, RESUME_PATH);
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[opts.variant] || {};

  const shortlist = pickShortlistJobs(cache, opts, variantDef, resume, CONFIG.vaultPath);

  if (shortlist.length > 0) {
    saveLastList(shortlist.map((j) => j.id), { variant: opts.variant, source: "shortlist" });
  }

  if (opts.refresh) {
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");
  }

  const json = Boolean(opts.json);

  // 先落文件产物（side effect 与输出格式无关）
  const outPath = path.join(TRACK_DIR, `Shortlist-${opts.variant}.md`);
  const localOut = path.join(ROOT, "output", `Shortlist-${opts.variant}.md`);
  const body = mdShortlist(opts.variant, shortlist, opts);
  const written: string[] = [];
  try {
    if (!fs.existsSync(TRACK_DIR)) fs.mkdirSync(TRACK_DIR, { recursive: true });
    fs.writeFileSync(outPath, body, "utf-8");
    written.push(outPath);
  } catch (e: any) {
    console.error(`⚠️  无法写入 Vault: ${e.message}`);
  }
  try {
    const outDir = path.dirname(localOut);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(localOut, body, "utf-8");
    written.push(localOut);
  } catch (e: any) {
    console.error(`⚠️  本地副本失败: ${e.message}`);
  }

  if (json) {
    const result = buildShortlistJson(opts.variant, shortlist, opts, written);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  console.log(`\n🎯 短名单 · ${opts.variant} · ${shortlist.length} 条`);
  console.log(
    `   过滤：初筛=${opts.includeOk ? "值得重点投|可以投" : "值得重点投"} · 匹配≥${opts.minMatch} · 活跃≥${opts.minActivity} · JD质量≥${opts.minJdQuality} · 真实度≥${opts.minAuth}\n`
  );

  if (shortlist.length === 0) {
    console.log("   （无命中）试：npm run shortlist -- tech-manager --include-ok");
  } else {
    shortlist.forEach((j, i) => {
      const act = `${activityIndicator(j.hiring_status || "unknown")} ${j.hiring_status_label || ""}`;
      console.log(
        `   ${String(i + 1).padStart(2)}. ${j.match_score}% | ${conclusionOf(j)} | ${act} | JD${j.jd_quality_score} | ${j.title} @ ${j.company}`
      );
      console.log(`       id=${j.id}`);
    });
    console.log(`\n   💬 批量打招呼: npm run greet -- ${opts.variant}`);
    console.log(`   📝 批量定制简历: npm run customize-resume -- ${opts.variant}`);
  }

  written.forEach((p) => console.log(`✅ ${p}`));
}

main();
