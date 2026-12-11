/**
 * track-application.ts — 投递状态管理（P1-2 增强）
 *
 * Usage:
 *   npm run track -- <job-id> greeted [--note "已发极速版"]
 *   npm run track -- shortlist tech-manager greeted
 *   npm run track -- next [variant]
 *   npm run track -- list [active|greeted|...]
 *   npm run track -- validate
 *   npm run track -- kanban
 *
 * 兼容旧写法：
 *   npm run track-application -- status <job-id> greeted
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  loadJobs,
  saveJobs,
  transitionJob,
  appendJobLog,
  listJobs,
  buildNextActions,
  validateJobs,
  batchTransition,
  formatJobLine,
  STATUS_LABELS,
  STATUSES,
  normalizeStatus,
} from "./_track.js";
import { exportKanban } from "./_kanban.js";
import { parseShortlistArgs, pickShortlistJobs, conclusionOf } from "./_shortlist-lib.js";
import { resolveJobRef, saveLastList, isIndexRef } from "./_last-list.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf-8"));
const VARIANTS_PATH = path.join(ROOT, "config", "variants.json");
const RESUME_PATH = path.join(ROOT, "data", "resume.json");
const TRACK_DIR = path.join(CONFIG.vaultPath, "Track");

function hasFlag(argv: string[], flag: string) {
  return argv.includes(flag);
}

function flagValue(argv: string[], flag: string) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
}

function printHelp() {
  console.log(`
📋 track — 投递状态管理

快捷（推荐）:
  npm run track -- <job-id> greeted
  npm run track -- <job-id> screening --note "HR 已读"
  npm run track -- shortlist tech-manager greeted

命令:
  list [active|status]     列出岗位
  next [variant]           待跟进动作
  validate                 检查 cache / 状态异常
  kanban                   终端看板
  log <job-id> <note>      追加日志
  create <job-id>          创建 Track 笔记

状态: ${STATUSES.join(" → ")}
  --json                   结构化输出（stdout 只出一个 JSON）
`);
}

function persist(jobs: Record<string, unknown>) {
  saveJobs(jobs);
  try {
    exportKanban(true);
  } catch {}
}

// ── JSON 输出（--json 时 stdout 只出一个 JSON 文档）────────────────
let JSON_OUT = false;
function emitJson(obj: unknown) {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

function cmdList(filter?: string) {
  const jobs = loadJobs();
  const entries = listJobs(jobs, filter);
  if (JSON_OUT) {
    emitJson({
      filter: filter || null,
      count: entries.length,
      items: entries.map((j: any) => ({
        id: j.id,
        status: j.status || "discovered",
        matchScore: j.match_score ?? 0,
        authenticity: j.authenticity_score ?? 0,
        title: j.title,
        company: j.company,
        greetedDate: j.greeted_date || null,
        appliedDate: j.applied_date || null,
      })),
    });
    return;
  }
  if (entries.length === 0) {
    console.log(`\n（无岗位${filter ? ` · ${filter}` : ""}）\n`);
    return;
  }
  console.log(`\n📋 ${entries.length} 条${filter ? ` (${filter})` : ""}\n`);
  for (const j of entries) {
    console.log(`  ${formatJobLine(j)}`);
    console.log(`     id: ${j.id}`);
    if (j.greeted_date) console.log(`     greeted: ${j.greeted_date}`);
    if (j.applied_date) console.log(`     applied: ${j.applied_date}`);
    console.log();
  }
}

function cmdNext(variant?: string) {
  const jobs = loadJobs();
  const items = buildNextActions(jobs, { variant: variant || null });
  if (items.length > 0) {
    saveLastList(items.map((i) => i.job.id), { variant: variant || null, source: "next" });
  }
  if (JSON_OUT) {
    emitJson({
      variant: variant || null,
      count: items.length,
      items: items.map((item: any, i: number) => ({
        rank: i + 1,
        jobId: item.job.id,
        company: item.job.company,
        title: item.job.title,
        status: item.status,
        action: item.action,
        priority: item.priority,
      })),
    });
    return;
  }
  if (items.length === 0) {
    console.log("\n✅ 暂无待跟进项\n");
    return;
  }
  console.log(`\n📌 待跟进${variant ? ` · ${variant}` : ""} · ${items.length} 条\n`);
  items.forEach((item, i) => {
    const label = STATUS_LABELS[item.status] || item.status;
    console.log(` ${String(i + 1).padStart(2)}. [${label}] ${item.job.title} @ ${item.job.company}`);
    console.log(`     ${item.action}`);
    console.log(`     npm run track -- ${item.job.id} <status>   (或序号: npm run track -- ${i + 1} <status>)`);
    console.log(`     id=${item.job.id}\n`);
  });
}

function cmdValidate() {
  const jobs = loadJobs();
  const issues = validateJobs(jobs);
  const errors = issues.filter((i) => i.level === "error");
  const warns = issues.filter((i) => i.level === "warn");
  const infos = issues.filter((i) => i.level === "info");

  if (JSON_OUT) {
    emitJson({
      total: Object.keys(jobs).length,
      error: errors.length,
      warn: warns.length,
      info: infos.length,
      issues,
    });
    return;
  }

  console.log(`\n🔍 validate · ${Object.keys(jobs).length} 条岗位`);
  console.log(`   error ${errors.length} · warn ${warns.length} · info ${infos.length}\n`);

  if (issues.length === 0) {
    console.log("✅ 未发现异常\n");
    return;
  }

  for (const i of [...errors, ...warns, ...infos].slice(0, 30)) {
    const tag = i.level === "error" ? "❌" : i.level === "warn" ? "⚠️" : "ℹ️";
    const job = jobs[i.id];
    const title = job ? `${job.title} @ ${job.company}` : i.id;
    console.log(` ${tag} ${title}`);
    console.log(`    ${i.message}\n`);
  }
}

function cmdKanban() {
  const jobs = loadJobs();
  if (JSON_OUT) {
    const counts: Record<string, number> = {};
    for (const col of STATUSES) {
      counts[col] = Object.values(jobs).filter((j: any) => (j.status || "discovered") === col).length;
    }
    emitJson({ counts });
    return;
  }
  console.log("\n" + "═".repeat(70));
  console.log("  📋 投递看板");
  console.log("═".repeat(70) + "\n");
  for (const col of STATUSES) {
    const items = Object.values(jobs).filter((j) => (j.status || "discovered") === col);
    console.log(`${STATUS_LABELS[col]} (${items.length})`);
    if (items.length === 0) {
      console.log("   (empty)\n");
      continue;
    }
    listJobs(jobs, col)
      .slice(0, 8)
      .forEach((j) => console.log(`   ${formatJobLine(j)}`));
    if (items.length > 8) console.log(`   … +${items.length - 8} 条`);
    console.log();
  }
}

function cmdCreate(jobId: string) {
  const jobs = loadJobs();
  const job = jobs[jobId];
  if (!job) {
    console.error(`Job "${jobId}" not found.`);
    process.exit(1);
  }
  if (!fs.existsSync(TRACK_DIR)) fs.mkdirSync(TRACK_DIR, { recursive: true });
  const today = new Date().toISOString().split("T")[0];
  const fileName = `${today}-${job.company}-${job.title.replace(/\s+/g, "")}.md`;
  const filePath = path.join(TRACK_DIR, fileName);
  if (fs.existsSync(filePath)) {
    console.log(`ℹ️  Track 文件已存在: ${filePath}`);
    return;
  }
  const content = `---
platform: ${job.platform}
company: ${job.company}
role: ${job.title}
variant: ${job.variant}
status: ${job.status}
job_id: ${job.id}
url: ${job.url || ""}
match_score: ${job.match_score}
---

# ${job.company} - ${job.title}

## 时间线
${(job.logs || []).map((l) => `- ${l.date.split("T")[0]}: ${l.note}`).join("\n") || `- ${today}: 创建`}
`;
  fs.writeFileSync(filePath, content, "utf-8");
  console.log(`✅ Track 文件: ${filePath}`);
}

function cmdShortlistBatch(variant: string, statusInput: string, argv: string[]) {
  const opts = parseShortlistArgs(["", variant, ...argv.filter((a) => a !== "shortlist")]);
  const jobs = loadJobs();
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));
  const variantDef = variants[variant] || {};
  const targets = pickShortlistJobs(jobs, opts, variantDef, resume, CONFIG.vaultPath);

  if (targets.length === 0) {
    if (JSON_OUT) {
      emitJson({ variant, status: normalizeStatus(statusInput), ok: 0, total: 0, results: [], error: "shortlist empty" });
    } else {
      console.log("\n短名单为空，无法批量更新\n");
    }
    process.exit(1);
  }

  const note = flagValue(argv, "--note") || "shortlist batch";
  const force = hasFlag(argv, "--force");
  const results = batchTransition(
    jobs,
    targets.map((j) => j.id),
    statusInput,
    { note, force }
  );

  persist(jobs);

  if (JSON_OUT) {
    emitJson({
      variant,
      status: normalizeStatus(statusInput),
      ok: results.filter((r) => r.ok).length,
      total: results.length,
      results: results.map((r: any) =>
        r.ok ? { id: r.id, prev: r.prev, newStatus: r.newStatus } : { id: r.id, error: r.error }
      ),
    });
    return;
  }

  console.log(`\n✅ 批量 ${normalizeStatus(statusInput)} · ${variant} · ${results.filter((r) => r.ok).length}/${results.length}\n`);
  results.forEach((r) => {
    if (r.ok) {
      console.log(` ✓ ${r.job.title} @ ${r.job.company} (${r.prev} → ${r.newStatus})`);
    } else {
      console.log(` ✗ ${r.id}: ${r.error}`);
    }
  });
  console.log("");
}

function cmdTransition(jobId: string, statusInput: string, argv: string[]) {
  try {
    const jobs = loadJobs();
    const note = flagValue(argv, "--note");
    const force = hasFlag(argv, "--force");
    const resolvedId = resolveJobRef(jobId);
    const { job, prev, newStatus } = transitionJob(jobs, resolvedId, statusInput, { note, force });
    persist(jobs);
    if (JSON_OUT) {
      emitJson({ ok: true, jobId: resolvedId, prev, newStatus, title: job.title, company: job.company });
      return;
    }
    console.log(`\n✅ ${job.title} @ ${job.company}`);
    console.log(`   ${prev} → ${newStatus} (${STATUS_LABELS[newStatus]})`);
    console.log(`   id=${resolvedId}\n`);
  } catch (e: any) {
    if (JSON_OUT) {
      emitJson({ ok: false, error: e.message, jobId });
      process.exit(1);
    }
    throw e;
  }
}

function main() {
  const rawArgv = process.argv.slice(2);
  if (rawArgv.length === 0 || rawArgv.includes("--help") || rawArgv.includes("-h")) {
    printHelp();
    return;
  }
  JSON_OUT = rawArgv.includes("--json");
  const argv = rawArgv.filter((a) => a !== "--json");

  const cmd = argv[0];
  const subcmds = new Set([
    "list",
    "next",
    "validate",
    "kanban",
    "log",
    "create",
    "status",
    "shortlist",
  ]);

  try {
    if (subcmds.has(cmd)) {
      switch (cmd) {
        case "list":
          cmdList(argv[1]);
          break;
        case "next":
          cmdNext(argv[1]);
          break;
        case "validate":
          cmdValidate();
          break;
        case "kanban":
          cmdKanban();
          break;
        case "log": {
          const id = argv[1];
          const note = argv.slice(2).join(" ");
          if (!id || !note) {
            console.error("Usage: track log <job-id|序号> <note>");
            process.exit(1);
          }
          const jobs = loadJobs();
          appendJobLog(jobs, resolveJobRef(id), note);
          persist(jobs);
          console.log(`✅ log · ${id}: ${note}`);
          break;
        }
        case "create":
          if (!argv[1]) {
            console.error("Usage: track create <job-id>");
            process.exit(1);
          }
          cmdCreate(argv[1]);
          break;
        case "status":
          if (!argv[1] || !argv[2]) {
            console.error("Usage: track status <job-id> <new-status>");
            process.exit(1);
          }
          cmdTransition(argv[1], argv[2], argv.slice(3));
          break;
        case "shortlist":
          if (!argv[1] || !argv[2]) {
            console.error("Usage: track shortlist <variant> <status>");
            process.exit(1);
          }
          cmdShortlistBatch(argv[1], argv[2], argv.slice(3));
          break;
        default:
          printHelp();
      }
      return;
    }

    // 快捷: track boss-xxx greeted / track 3 greeted（序号引用）
    if ((cmd.startsWith("boss-") || isIndexRef(cmd)) && argv[1]) {
      cmdTransition(cmd, argv[1], argv.slice(2));
      return;
    }

    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(1);
  } catch (e: any) {
    console.error(`\n❌ ${e.message}\n`);
    process.exit(1);
  }
}

main();
