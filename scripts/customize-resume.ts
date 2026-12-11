/**
 * customize-resume.ts — 岗位向简历定制（修改清单 + overlay + 可选 PDF）
 *
 * Usage:
 *   npm run customize-resume -- tech-manager
 *   npm run customize-resume -- tech-manager --limit 3
 *   npm run customize-resume -- boss-18fb7f6ca7fe7d7f0nV93N20FFNT
 *   npm run customize-resume -- boss-18fb7f6ca7fe7d7f0nV93N20FFNT --pdf
 *   npm run customize-resume -- boss-xxx --pdf --lang en --template classic
 */

import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { buildResume, writeResume } from "./_resume-lib.js";
import {
  buildResumeCustomizePlan,
  mdCustomizeSection,
  mdCustomizeIndex,
} from "./_resume-customize.js";
import {
  parseShortlistArgs,
  pickShortlistJobs,
  conclusionOf,
  assertKnownFlags,
} from "./_shortlist-lib.js";
import { buildCustomizeJson } from "./_json-builders.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf-8"));
const CACHE_PATH = path.join(ROOT, "db", "job_cache.json");
const RESUME_PATH = path.join(ROOT, "data", "resume.json");
const VARIANTS_PATH = path.join(ROOT, "config", "variants.json");
const OVERLAY_DIR = path.join(ROOT, "db", "resume-overlays");
const JOBS_DIR = path.join(CONFIG.vaultPath, "Jobs");
const TRACK_DIR = path.join(CONFIG.vaultPath, "Track");
const OUTPUT_DIR = path.join(ROOT, "output");

let JSON_OUT = false;

function parseArgs(argv: string[]) {
  const base = parseShortlistArgs(argv);
  return {
    ...base,
    pdf: argv.includes("--pdf"),
    lang: argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] || "zh" : "zh",
    template: argv.includes("--template")
      ? argv[argv.indexOf("--template") + 1] || "classic"
      : "classic",
  };
}

function safeName(s: string) {
  return s.replace(/[/\\:*?"<>|]/g, "-").slice(0, 40);
}

function jobInsightPath(job: any) {
  return path.join(JOBS_DIR, `${safeName(job.company)}-${safeName(job.title)}-${job.id}.md`);
}

function upsertSection(content: string, section: string) {
  const marker = "## 定制简历";
  if (content.includes(marker)) {
    return content.replace(/## 定制简历[\s\S]*?(?=\n## [^#]|\n---\n|$)/, section.trimEnd());
  }
  return `${content.trimEnd()}\n\n${section}`;
}

function writeDual(primaryPath: string, localPath: string, body: string) {
  const written: string[] = [];
  try {
    const dir = path.dirname(primaryPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(primaryPath, body, "utf-8");
    written.push(primaryPath);
  } catch (e: any) {
    console.log(`⚠️  无法写入 ${primaryPath}: ${e.message}`);
  }
  try {
    const dir = path.dirname(localPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(localPath, body, "utf-8");
    written.push(localPath);
  } catch (e: any) {
    console.log(`⚠️  本地副本失败 ${localPath}: ${e.message}`);
  }
  return written;
}

function saveOverlay(jobId: string, plan: any) {
  if (!fs.existsSync(OVERLAY_DIR)) fs.mkdirSync(OVERLAY_DIR, { recursive: true });
  const overlayPath = path.join(OVERLAY_DIR, `${jobId}.json`);
  fs.writeFileSync(
    overlayPath,
    JSON.stringify(
      {
        job_id: jobId,
        generated_at: new Date().toISOString(),
        plan: {
          summary: plan.summary,
          highlights: plan.highlights,
          downplay: plan.downplay,
          checklist: plan.checklist,
          section_plans: plan.section_plans,
        },
        overlay: plan.overlay,
      },
      null,
      2
    ),
    "utf-8"
  );
  return overlayPath;
}

function renderPdfForJob(job: any, opts: ReturnType<typeof parseArgs>) {
  const variant = job.variant || opts.variant;
  const r = spawnSync(
    "node",
    [
      "--experimental-strip-types",
      path.join("scripts", "render-pdf.ts"),
      variant,
      opts.lang,
      opts.template,
      "--for-job",
      job.id,
    ],
    { cwd: ROOT, stdio: JSON_OUT ? "ignore" : "inherit", encoding: "utf-8" }
  );
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`
📝 customize-resume — 岗位向简历定制（清单 + overlay + 可选 PDF）

用法:
  npm run customize-resume -- tech-manager
  npm run customize-resume -- tech-manager --limit 3
  npm run customize-resume -- boss-<id>
  npm run customize-resume -- boss-<id> --pdf --lang en --template classic

参数:
  --limit N        最多几条 (默认 10)
  --pdf            仅单岗时导出 PDF（overlay 临时，不改 Vault 源）
  --lang zh|en     PDF 语言 (默认 zh)
  --template NAME  PDF 模板 (默认 classic)
  --include-ok     纳入「可以投」
  --json           结构化输出（stdout 只出一个 JSON）
`);
    return;
  }
  try {
    assertKnownFlags(argv, ["--pdf", "--lang", "--template"], { context: "customize-resume" });
  } catch (e: any) {
    console.error(`\n❌ ${e.message}\n`);
    process.exit(1);
  }
  const opts = parseArgs(argv);
  JSON_OUT = Boolean(opts.json);
  const realLog = console.log;
  if (JSON_OUT) console.log = () => {};

  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found，请先跑 boss-daily");
    process.exit(1);
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[opts.variant] || {};
  const resume = buildResume(CONFIG.vaultPath, opts.variant, VARIANTS_PATH);
  writeResume(resume, RESUME_PATH);

  const jobs = pickShortlistJobs(cache, opts, variantDef, resume, CONFIG.vaultPath);

  if (opts.refresh) {
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");
  }

  if (jobs.length === 0) {
    if (JSON_OUT) {
      console.log = realLog;
      process.stdout.write(JSON.stringify(buildCustomizeJson(opts.variant, []), null, 2) + "\n");
    } else {
      console.log("\n（无命中岗位）");
      console.log("  试：npm run customize-resume -- tech-manager --include-ok");
      console.log("  或：npm run customize-resume -- boss-<id>");
    }
    process.exit(0);
  }

  const generatedAt = new Date().toISOString().split("T")[0];
  console.log(`\n📝 定制简历 · ${opts.variant} · ${jobs.length} 条\n`);

  const items: any[] = [];

  for (const job of jobs) {
    const screening = job.screening || job.match_details?.screening;
    if (!screening) {
      console.log(` ⚠️  ${job.title} @ ${job.company} — 缺少初筛数据，跳过`);
      continue;
    }

    const plan = buildResumeCustomizePlan(job, resume, variantDef, screening);
    const section = mdCustomizeSection(plan, generatedAt);
    const overlayPath = saveOverlay(job.id, plan);

    job.resume_customize = {
      generated_at: new Date().toISOString(),
      summary_suggested: plan.summary.suggested,
      checklist: plan.checklist,
      overlay_path: overlayPath,
    };

    const insightPath = jobInsightPath(job);
    let body = fs.existsSync(insightPath)
      ? fs.readFileSync(insightPath, "utf-8")
      : `# ${job.title} @ ${job.company}\n\nid: \`${job.id}\`\n`;
    writeDual(
      insightPath,
      path.join(OUTPUT_DIR, "Jobs", path.basename(insightPath)),
      upsertSection(body, section)
    );

    items.push({ job, plan, conclusion: conclusionOf(job) });

    console.log(` ${items.length}. ${job.title} @ ${job.company}`);
    console.log(`    ${conclusionOf(job)} · ${job.match_score}%`);
    console.log(`    摘要：${plan.summary.suggested.slice(0, 72)}…`);
    console.log(`    overlay → ${overlayPath}`);
    if (opts.pdf && jobs.length === 1) {
      console.log(`    正在导出 PDF…`);
      renderPdfForJob(job, opts);
    }
    console.log("");
  }

  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");

  if (items.length > 1 && opts.pdf) {
    console.log("⚠️  批量模式请逐条导出 PDF：npm run customize-resume -- <job-id> --pdf\n");
  }

  const indexBody = mdCustomizeIndex(opts.variant, items, generatedAt);
  const indexPaths = writeDual(
    path.join(TRACK_DIR, `ResumeCustomize-${opts.variant}.md`),
    path.join(OUTPUT_DIR, `ResumeCustomize-${opts.variant}.md`),
    indexBody
  );

  console.log("─".repeat(60));
  console.log("✅ 已写入岗位笔记「## 定制简历」+ db/resume-overlays/");
  indexPaths.forEach((p) => console.log(`✅ ${p}`));
  console.log("\n💡 确认摘要与 bullet 重排后：");
  console.log("   npm run customize-resume -- <job-id> --pdf");

  if (JSON_OUT) {
    console.log = realLog;
    process.stdout.write(JSON.stringify(buildCustomizeJson(opts.variant, items), null, 2) + "\n");
  }
}

main();
