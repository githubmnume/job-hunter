/**
 * greet.ts — 批量生成打招呼话术（短名单 / 指定 job-id）
 *
 * Usage:
 *   npm run greet -- tech-manager
 *   npm run greet -- tech-manager --limit 5
 *   npm run greet -- tech-manager --include-ok
 *   npm run greet -- boss-18fb7f6ca7fe7d7f0nV93N20FFNT
 *   npm run greet -- tech-manager --style short
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  buildGreetingVariants,
  loadGreetingProfile,
  resumeUsesTemplate,
  proofForJob,
} from "./_greeting.js";
import { buildResume, writeResume } from "./_resume-lib.js";
import {
  parseShortlistArgs,
  pickShortlistJobs,
  conclusionOf,
  activityIndicator,
  assertKnownFlags,
} from "./_shortlist-lib.js";
import { saveLastList } from "./_last-list.js";
import { buildGreetingJson } from "./_json-builders.js";
import { polishGreeting } from "./_greeting-llm.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf-8"));
const CACHE_PATH = path.join(ROOT, "db", "job_cache.json");
const RESUME_PATH = path.join(ROOT, "data", "resume.json");
const VARIANTS_PATH = path.join(ROOT, "config", "variants.json");
const JOBS_DIR = path.join(CONFIG.vaultPath, "Jobs");
const TRACK_DIR = path.join(CONFIG.vaultPath, "Track");
const OUTPUT_DIR = path.join(ROOT, "output");

function parseArgs(argv: string[]) {
  const base = parseShortlistArgs(argv);
  const styleIdx = argv.indexOf("--style");
  const style = styleIdx >= 0 ? argv[styleIdx + 1] || "all" : "all";
  return { ...base, style };
}

function safeName(s: string) {
  return s.replace(/[/\\:*?"<>|]/g, "-").slice(0, 40);
}

function jobInsightPath(job: any) {
  return path.join(JOBS_DIR, `${safeName(job.company)}-${safeName(job.title)}-${job.id}.md`);
}

function mdGreetingSection(job: any, g: ReturnType<typeof buildGreetingVariants>, generatedAt: string) {
  return [
    "## 打招呼",
    "",
    `> 生成 ${generatedAt} · **推荐发 Boss：极速版**（${g.short.length} 字）`,
    "",
    "### 极速版",
    "",
    g.short,
    "",
    "### 标准版",
    "",
    g.standard,
    "",
    "### 进攻版",
    "",
    g.bold,
    "",
    "### English · Short",
    "",
    g.en_short,
    "",
    `**链接**：${job.url || "—"}`,
    "",
    "```bash",
    `npm run track -- ${job.id} greeted`,
    "```",
    "",
  ].join("\n");
}

function upsertGreetingSection(content: string, section: string) {
  const marker = "## 打招呼";
  if (content.includes(marker)) {
    return content.replace(/## 打招呼[\s\S]*?(?=\n## [^#]|\n---\n|$)/, section.trimEnd());
  }
  return `${content.trimEnd()}\n\n${section}`;
}

function writeTextDual(primaryPath: string, localPath: string, body: string) {
  const results: string[] = [];
  try {
    const dir = path.dirname(primaryPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(primaryPath, body, "utf-8");
    results.push(primaryPath);
  } catch (e: any) {
    console.log(`⚠️  无法写入 ${primaryPath}: ${e.message}`);
  }
  try {
    const dir = path.dirname(localPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(localPath, body, "utf-8");
    results.push(localPath);
  } catch (e: any) {
    console.log(`⚠️  本地副本失败 ${localPath}: ${e.message}`);
  }
  return results;
}

function mdGreetingsIndex(variant: string, items: any[], generatedAt: string) {
  const lines = [
    `# 打招呼话术 · ${variant}`,
    "",
    `> 自动生成 ${generatedAt} · ${items.length} 条`,
    "",
    "| # | 初筛 | 匹配 | 公司 | 岗位 | 极速版字数 | id |",
    "|---|------|------|------|------|------------|----|",
  ];

  items.forEach((item, i) => {
    lines.push(
      `| ${i + 1} | ${conclusionOf(item.job)} | ${item.job.match_score}% | ${item.job.company} | ${item.job.title} | ${item.g.short.length} | \`${item.job.id}\` |`
    );
  });

  lines.push("", "## 话术详情", "");
  items.forEach((item, i) => {
    lines.push(`### ${i + 1}. ${item.job.title} @ ${item.job.company}`);
    lines.push("");
    lines.push("**极速版（推荐）**");
    lines.push("");
    lines.push(item.g.short);
    lines.push("");
    lines.push("<details><summary>标准版 / 进攻版</summary>");
    lines.push("");
    lines.push("**标准版**");
    lines.push("");
    lines.push(item.g.standard);
    lines.push("");
    lines.push("**进攻版**");
    lines.push("");
    lines.push(item.g.bold);
    lines.push("");
    lines.push("</details>");
    lines.push("");
    if (item.job.url) lines.push(`链接：${item.job.url}`);
    lines.push("");
    lines.push("```bash");
    lines.push(`npm run track -- ${item.job.id} greeted`);
    lines.push("```");
    lines.push("");
  });

  return lines.join("\n");
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`
💬 greet — 批量/单岗打招呼话术（只生成，不发送）

用法:
  npm run greet -- tech-manager
  npm run greet -- tech-manager --limit 5 --style short
  npm run greet -- boss-<id>

参数:
  --limit N          最多几条 (默认 10)
  --style short|all  只要极速版 / 全部版本 (默认 all)
  --include-ok       纳入「可以投」
  --llm              用 LLM 润色语气（需 SCOUT_LLM_API_KEY；失败自动回退规则版）
  --json             结构化输出（stdout 只出一个 JSON）
  (其余同 shortlist: --min-match/--min-auth/--min-activity/--min-jd-quality)
`);
    return;
  }
  try {
    assertKnownFlags(argv, ["--style", "--llm"], { context: "greet" });
  } catch (e: any) {
    console.error(`\n❌ ${e.message}\n`);
    process.exit(1);
  }
  const opts = parseArgs(argv);
  const JSON_OUT = Boolean(opts.json);
  const realLog = console.log;
  if (JSON_OUT) console.log = () => {};

  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found，请先跑 boss-daily");
    process.exit(1);
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  // 每次从 Vault 重建，防 stale（打招呼引用的定制摘要基于最新简历）
  const resume = buildResume(CONFIG.vaultPath, opts.variant, VARIANTS_PATH);
  writeResume(resume, RESUME_PATH);
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[opts.variant] || {};
  const profile = loadGreetingProfile();
  const generatedAt = new Date().toISOString().split("T")[0];

  const jobs = pickShortlistJobs(cache, opts, variantDef, resume, CONFIG.vaultPath);

  if (jobs.length === 0) {
    if (JSON_OUT) {
      console.log = realLog;
      process.stdout.write(JSON.stringify(buildGreetingJson(opts.variant, [], opts), null, 2) + "\n");
    } else {
      console.log("\n（无命中岗位）");
      console.log("  试：npm run greet -- tech-manager --include-ok");
      console.log("  或：npm run greet -- boss-<id>");
    }
    process.exit(0);
  }

  saveLastList(jobs.map((j) => j.id), { variant: opts.variant, source: "greet" });

  if (resumeUsesTemplate(resume, variantDef)) {
    console.log("\n⚠️  简历可能仍是模板，话术使用 greeting-profile.json 兜底。");
  }

  console.log(`\n💬 打招呼 · ${opts.variant} · ${jobs.length} 条\n`);

  const items: any[] = [];
  const useLlm = argv.includes("--llm");
  let llmCfg: any = null;
  let chatFn: any = null;
  if (useLlm) {
    const { loadLlmConfig, createChatFn } = await import("./_scout-llm.js");
    llmCfg = loadLlmConfig();
    if (!llmCfg.apiKey) {
      console.error("⚠️  --llm 需要配置 key（SCOUT_LLM_API_KEY / OPENAI_API_KEY），本次按规则版生成。");
    } else {
      chatFn = createChatFn(llmCfg);
    }
  }

  for (const job of jobs) {
    const g = buildGreetingVariants(job, variantDef, resume, profile);

    // LLM 润色（--llm）：只改语气不编事实；失败回退规则版
    let polished = false;
    if (chatFn) {
      const pf = proofForJob ? proofForJob(job, resume, variantDef) : null;
      const ctx = {
        title: job.title,
        company: job.company,
        angle: g.meta.angle,
        hook: g.meta.hook,
        keywords: g.meta.keywords || [],
        customizeSummary:
          pf?.source === "customize" ? pf.text : (job.resume_customize?.summary_suggested || ""),
        highlights: (job.screening?.apply_advice?.resume_highlight || []).slice(0, 3),
        headline: profile.zh?.headline || "",
      };
      const better = await polishGreeting(ctx, { cfg: llmCfg, chat: chatFn });
      if (better) {
        g.short = better.short;
        g.standard = better.standard;
        g.bold = better.bold;
        g.meta.polished = true;
        polished = true;
      }
    }

    const section = mdGreetingSection(job, g, generatedAt);

    job.greeting = {
      short: g.short,
      standard: g.standard,
      bold: g.bold,
      en_short: g.en_short,
      en_standard: g.en_standard,
      generated_at: new Date().toISOString(),
      angle: g.meta.angle,
      hook: g.meta.hook,
      polished,
    };

    if (job.status === "discovered") job.status = "saved";

    const insightPath = jobInsightPath(job);
    let insightBody = "";
    if (fs.existsSync(insightPath)) {
      insightBody = fs.readFileSync(insightPath, "utf-8");
    } else {
      insightBody = `# ${job.title} @ ${job.company}\n\nid: \`${job.id}\`\n`;
    }
    const updated = upsertGreetingSection(insightBody, section);
    writeTextDual(insightPath, path.join(OUTPUT_DIR, "Jobs", path.basename(insightPath)), updated);

    items.push({ job, g });

    const act = activityIndicator(job.hiring_status || "unknown");
    console.log(` ${String(items.length).padStart(2)}. ${job.title} @ ${job.company}${polished ? " · ✨LLM" : ""}`);
    console.log(`     ${conclusionOf(job)} · ${job.match_score}% · ${act} · ${g.short.length}字`);
    console.log(`     ${g.short}`);
    console.log("");
  }

  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");

  const indexBody = mdGreetingsIndex(opts.variant, items, generatedAt);
  const indexPaths = writeTextDual(
    path.join(TRACK_DIR, `Greetings-${opts.variant}.md`),
    path.join(OUTPUT_DIR, `Greetings-${opts.variant}.md`),
    indexBody
  );

  const noCustom = items.filter((it) => !it.job.resume_customize).length;
  if (noCustom) {
    console.log(
      `\n💡 ${noCustom} 条未跑过定制简历，greeting 未引用定制摘要（建议先：npm run customize-resume -- ${opts.variant}）`
    );
  }
  console.log("─".repeat(60));
  console.log("✅ 已写入岗位笔记「## 打招呼」章节");
  indexPaths.forEach((p) => console.log(`✅ ${p}`));
  console.log("\n💡 审核极速版后到 Boss 手动发送，然后按真实 id 记状态：");
  items.forEach((it, i) => {
    console.log(`   ${String(i + 1).padStart(2)}. npm run track -- ${it.job.id} greeted`);
  });
  console.log(`\n   也可用序号：npm run track -- 1 greeted`);

  if (JSON_OUT) {
    console.log = realLog;
    process.stdout.write(JSON.stringify(buildGreetingJson(opts.variant, items, opts), null, 2) + "\n");
  }
}

main().catch((e: any) => {
  console.error("\n❌ " + e.message + "\n");
  process.exit(1);
});
