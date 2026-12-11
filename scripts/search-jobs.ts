/**
 * search-jobs.ts
 *
 * Searches jobs across all configured platforms, scores matches,
 * and calculates ghost job authenticity scores.
 *
 * Usage: node --experimental-strip-types scripts/search-jobs.ts <variant>
 *
 * For now uses mock data to demonstrate scoring logic.
 * Real platform integration via Playwright is opt-in via PLATFORM_FETCH env var.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exportKanban } from "./_kanban.js";
import {
  calculateMatchScore,
  calculateAuthenticity,
  scoreJobs,
  printScoreSummary,
  statusIndicator,
} from "./_scoring.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const rawConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");

// ── Types ──────────────────────────────────────────────────────────

interface JobRecord {
  id: string;
  title: string;
  company: string;
  platform: string;
  url: string;
  jd_text: string;
  salary_min: number;
  salary_max: number;
  city: string;
  first_seen: string;
  last_refreshed: string;
  refresh_count: number;
  jd_changed: boolean;
  authenticity_score: number;
  status: "discovered" | "saved" | "applied" | "screening" | "interview" | "offer" | "rejected";
  variant: string;
  match_score: number;
  ghost_signals: string[];
}

// ── Scoring (re-exported via _scoring.js) ───────────────────────────

function rescoreVariant(variantName) {
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variantName];
  if (!variantDef) {
    console.error(`Variant "${variantName}" not found.`);
    process.exit(1);
  }

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));
  if (!fs.existsSync(CACHE_PATH)) {
    console.error("No job cache found. Run boss-api-search first.");
    process.exit(1);
  }

  const jobs = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const updated = scoreJobs(jobs, variantName, variantDef, resume);
  fs.writeFileSync(CACHE_PATH, JSON.stringify(jobs, null, 2), "utf-8");
  try { exportKanban(true); } catch {}

  console.log(`\n✅ Rescored ${updated} jobs for "${variantDef.label_zh}"`);
  printScoreSummary(variantDef, jobs, variantName);
  console.log("💡 Kanban updated → Track/Kanban.md");
}

// Legacy inline wrappers kept for mock path compatibility
function _calculateMatchScore(jdText: string, variantDef: any, resume: any): number {
  return calculateMatchScore({ jd_text: jdText, title: "", company: "" }, variantDef, resume);
}

interface GhostSignals {
  score: number;
  signals: string[];
}

function _calculateAuthenticity(job: Partial<JobRecord>): GhostSignals {
  return calculateAuthenticity(job);
}

// ── Mock search (placeholder for real Playwright integration) ─────

function mockSearch(variantDef: any): Partial<JobRecord>[] {
  const now = new Date();
  const old = new Date(Date.now() - 75 * 24 * 60 * 60 * 1000);
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

  return [
    {
      title: `${variantDef.label_zh} - 后端架构`,
      company: "字节跳动",
      platform: "boss",
      url: "https://www.zhipin.com/job_detail/sample1.html",
      jd_text: `我们正在寻找一名${variantDef.label_zh}，参与基础架构建设。要求熟悉 Kubernetes、Go、gRPC、分布式事务、Kafka 等技术。`,
      salary_min: 50000,
      salary_max: 90000,
      city: variantDef.search_city || "北京",
      first_seen: recent.toISOString(),
      last_refreshed: now.toISOString(),
      refresh_count: 1,
      jd_changed: false,
    },
    {
      title: `${variantDef.label_zh} - 平台方向`,
      company: "某创业公司",
      platform: "boss",
      url: "https://www.zhipin.com/job_detail/sample2.html",
      jd_text: `核心团队，弹性工作。需要 ${variantDef.label_zh} 经验，熟悉 Python/Go，至少一项。薪资open。`,
      salary_min: 30000,
      salary_max: 80000,
      city: variantDef.search_city || "北京",
      first_seen: old.toISOString(),
      last_refreshed: now.toISOString(),
      refresh_count: 8,
      jd_changed: false,
    },
    {
      title: `${variantDef.label_zh} - 急招`,
      company: "腾讯",
      platform: "liepin",
      url: "https://www.liepin.com/sample3.html",
      jd_text: `高级${variantDef.label_zh}，15-30k，急招！`,
      salary_min: 15000,
      salary_max: 30000,
      city: variantDef.search_city || "北京",
      first_seen: old.toISOString(),
      last_refreshed: now.toISOString(),
      refresh_count: 15,
      jd_changed: false,
    },
    {
      title: `${variantDef.label_zh} - Tech Lead`,
      company: "美团",
      platform: "lagou",
      url: "https://www.lagou.com/sample4.html",
      jd_text: `我们需要一个 Tech Lead 来带领一支 8 人团队，负责微服务架构演进、跨部门协作、推动技术变革。技术栈：Go、Kubernetes、PostgreSQL。`,
      salary_min: 60000,
      salary_max: 100000,
      city: variantDef.search_city || "北京",
      first_seen: recent.toISOString(),
      last_refreshed: now.toISOString(),
      refresh_count: 1,
      jd_changed: false,
    },
  ];
}

// ── Main ───────────────────────────────────────────────────────────

function main() {
  const variantName = process.argv[2];
  const rescoreOnly = process.argv.includes("--rescore");

  if (!variantName) {
    console.error("Usage: node scripts/search-jobs.ts <variant> [--rescore]");
    process.exit(1);
  }

  if (rescoreOnly) {
    rescoreVariant(variantName);
    return;
  }

  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variantName];
  if (!variantDef) {
    console.error(`Variant "${variantName}" not found.`);
    process.exit(1);
  }

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));

  let jobs: Record<string, JobRecord> = {};
  if (fs.existsSync(CACHE_PATH)) {
    jobs = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  }

  const results = mockSearch(variantDef);

  let newCount = 0;
  for (const raw of results) {
    const id =
      `${raw.platform}-${raw.company}-${raw.title}`
        .replace(/\s+/g, "-")
        .toLowerCase();

    if (jobs[id]) {
      jobs[id].last_refreshed = new Date().toISOString();
      jobs[id].refresh_count++;
      jobs[id].jd_changed =
        jobs[id].jd_changed || jobs[id].jd_text !== raw.jd_text;
    } else {
      jobs[id] = {
        id,
        title: raw.title || "",
        company: raw.company || "",
        platform: raw.platform || "",
        url: raw.url || "",
        jd_text: raw.jd_text || "",
        salary_min: raw.salary_min || 0,
        salary_max: raw.salary_max || 0,
        city: raw.city || "",
        first_seen: raw.first_seen || new Date().toISOString(),
        last_refreshed: raw.last_refreshed || new Date().toISOString(),
        refresh_count: raw.refresh_count || 1,
        jd_changed: raw.jd_changed || false,
        authenticity_score: 0,
        status: "discovered",
        variant: variantName,
        match_score: 0,
        ghost_signals: [],
      };
      newCount++;
    }

    jobs[id].match_score = _calculateMatchScore(jobs[id].jd_text, variantDef, resume);
    const ghost = _calculateAuthenticity(jobs[id]);
    jobs[id].authenticity_score = ghost.score;
    jobs[id].ghost_signals = ghost.signals;
  }

  if (!fs.existsSync(path.dirname(CACHE_PATH))) {
    fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  }
  fs.writeFileSync(CACHE_PATH, JSON.stringify(jobs, null, 2), "utf-8");

  // Auto-export kanban after cache write
  try { exportKanban(true); } catch {}


  const variantJobs = Object.values(jobs).filter(
    (j) => j.variant === variantName
  );

  const green = variantJobs.filter((j) => j.authenticity_score > 70);
  const yellow = variantJobs.filter(
    (j) => j.authenticity_score >= 40 && j.authenticity_score <= 70
  );
  const red = variantJobs.filter((j) => j.authenticity_score < 40);

  console.log(`\n📊 Search Summary for "${variantDef.label_zh}"`);
  console.log("─".repeat(60));
  console.log(`   🟢 ${green.length}  likely real`);
  console.log(`   🟡 ${yellow.length}  uncertain`);
  console.log(`   🔴 ${red.length}  likely ghost`);
  console.log(`   📝 ${newCount} new this run`);
  console.log(`   💾 Total tracked: ${variantJobs.length}\n`);

  // Show green jobs sorted by match
  if (green.length > 0) {
    console.log("🎯 Top matches (likely real):");
    green
      .sort((a, b) => b.match_score - a.match_score)
      .forEach((j) => {
        console.log(
          `   ${j.match_score}% match | ${statusIndicator(j.authenticity_score)} ${j.authenticity_score} | ${j.title} @ ${j.company}`
        );
      });
    console.log();
  }

  // Show ghost jobs with reasons
  if (red.length > 0 || yellow.length > 0) {
    console.log("⚠️  Suspicious jobs (showing reasons):");
    [...yellow, ...red].forEach((j) => {
      console.log(
        `   ${statusIndicator(j.authenticity_score)} ${j.title} @ ${j.company}`
      );
      for (const sig of j.ghost_signals) {
        console.log(`      - ${sig}`);
      }
    });
    console.log();
  }

  console.log("💡 Tip: run 'generate-greeting <job-id>' for a job to draft an opening message.");
}

main();
