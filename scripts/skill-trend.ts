/**
 * skill-trend.ts — 技能折旧预警
 *
 * Tracks skill demand trends based on JD frequency analysis.
 * Compares your skill inventory against what's actually being requested.
 *
 * Usage:
 *   node --experimental-strip-types scripts/skill-trend.ts snapshot     # analyze current job cache
 *   node --experimental-strip-types scripts/skill-trend.ts export       # export to Vault
 *   node --experimental-strip-types scripts/skill-trend.ts list-skills  # show your skills
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const SKILLS_PATH = path.resolve(__dirname, "..", "db", "my_skills.json");
const TREND_PATH = path.resolve(__dirname, "..", "db", "skill_trend.json");

const ALL_SKILLS = [
  // Languages
  "go", "python", "java", "typescript", "javascript", "rust", "kotlin", "swift", "c++", "ruby",
  // Cloud/Infra
  "kubernetes", "docker", "terraform", "aws", "gcp", "azure", "istio", "envoy",
  // Data
  "kafka", "redis", "postgresql", "mysql", "mongodb", "elasticsearch", "clickhouse",
  // Architecture
  "microservices", "grpc", "graphql", "rest", "distributed",
  // AI/ML
  "machine learning", "deep learning", "llm", "pytorch", "tensorflow", "langchain", "rag",
  // Frontend
  "react", "vue", "angular", "svelte", "nextjs",
  // Mobile
  "ios", "android", "react native", "flutter",
  // Methods
  "agile", "scrum", "devops", "ci/cd", "tdd",
];

const TREND_INDICATORS = {
  rising: "📈",
  stable: "→",
  declining: "📉",
  cold: "❄️",
  hot: "🔥",
};

function loadJobs(): any[] {
  if (!fs.existsSync(CACHE_PATH)) return [];
  return Object.values(JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8")));
}

function loadMySkills(): Record<string, { level: number; last_used?: string }> {
  if (fs.existsSync(SKILLS_PATH)) {
    return JSON.parse(fs.readFileSync(SKILLS_PATH, "utf-8"));
  }
  return {};
}

function saveMySkills(s: any): void {
  if (!fs.existsSync(path.dirname(SKILLS_PATH))) {
    fs.mkdirSync(path.dirname(SKILLS_PATH), { recursive: true });
  }
  fs.writeFileSync(SKILLS_PATH, JSON.stringify(s, null, 2), "utf-8");
}

function loadTrend(): Record<string, { frequency: number; first_seen: string; last_seen: string; trend: string }> {
  if (fs.existsSync(TREND_PATH)) {
    return JSON.parse(fs.readFileSync(TREND_PATH, "utf-8"));
  }
  return {};
}

function saveTrend(t: any): void {
  if (!fs.existsSync(path.dirname(TREND_PATH))) {
    fs.mkdirSync(path.dirname(TREND_PATH), { recursive: true });
  }
  fs.writeFileSync(TREND_PATH, JSON.stringify(t, null, 2), "utf-8");
}

function snapshot(): void {
  const jobs = loadJobs();
  if (jobs.length === 0) {
    console.log("No jobs in cache. Run search-jobs.ts first.");
    return;
  }

  const now = new Date().toISOString();
  const counts: Record<string, number> = {};

  // Count skills across all JD texts
  for (const job of jobs) {
    const jdLower = (job.jd_text || "").toLowerCase();
    for (const skill of ALL_SKILLS) {
      if (jdLower.includes(skill.toLowerCase())) {
        counts[skill] = (counts[skill] || 0) + 1;
      }
    }
  }

  // Update trend
  const prevTrend = loadTrend();
  const newTrend: Record<string, any> = {};
  for (const skill of ALL_SKILLS) {
    const count = counts[skill] || 0;
    const prev = prevTrend[skill];
    let trend = "stable";
    if (count === 0) trend = "cold";
    else if (prev && prev.frequency > 0) {
      const change = (count - prev.frequency) / Math.max(prev.frequency, 1);
      if (change > 0.5) trend = "rising";
      else if (change < -0.5) trend = "declining";
      else trend = "stable";
    } else if (count > 0) {
      trend = "hot";  // new
    }
    newTrend[skill] = {
      frequency: count,
      first_seen: prev?.first_seen || now,
      last_seen: count > 0 ? now : prev?.last_seen || now,
      trend,
    };
  }
  saveTrend(newTrend);

  console.log(`\n📊 技能趋势快照 (基于 ${jobs.length} 个岗位)\n`);
  const sorted = Object.entries(newTrend)
    .filter(([_, v]) => v.frequency > 0)
    .sort((a, b) => b[1].frequency - a[1].frequency);

  for (const [skill, data] of sorted.slice(0, 20)) {
    const icon = TREND_INDICATORS[data.trend as keyof typeof TREND_INDICATORS] || "→";
    const bar = "█".repeat(Math.min(data.frequency, 10)) + "░".repeat(Math.max(0, 10 - data.frequency));
    console.log(`  ${icon} ${skill.padEnd(20)} ${bar} ${data.frequency}/${jobs.length}`);
  }

  console.log(`\n  共 ${sorted.length} 项技能在岗位 JD 中出现`);
}

function listSkills(): void {
  const mySkills = loadMySkills();
  const keys = Object.keys(mySkills);

  if (keys.length === 0) {
    console.log("\n⚠️  你还没有记录任何技能。运行 skill-trend 内的 set 命令添加。\n");
    return;
  }

  console.log(`\n📚 我的技能 (${keys.length})\n`);
  for (const skill of keys.sort()) {
    const data = mySkills[skill];
    const filled = Math.round(data.level / 10);
    const bar = "█".repeat(filled) + "░".repeat(10 - filled);
    console.log(`  ${skill.padEnd(20)} ${bar} ${data.level}/100`);
  }
  console.log();
}

function exportTrendToVault(): void {
  const trend = loadTrend();
  const mySkills = loadMySkills();
  const careerDir = path.join(VAULT_PATH, "Career");
  if (!fs.existsSync(careerDir)) fs.mkdirSync(careerDir, { recursive: true });

  const now = new Date().toISOString().split("T")[0];

  let md = `# 技能折旧预警

> 自动生成于 ${now}。运行 \`node --experimental-strip-types scripts/skill-trend.ts snapshot && skill-trend export\` 更新。
> 数据源：\`db/job_cache.json\` (JD 关键词聚合) + \`db/my_skills.json\` (你的技能库)

## 核心信号

`;

  // Classify
  const rising: Array<[string, any]> = [];
  const hot: Array<[string, any]> = [];
  const declining: Array<[string, any]> = [];
  const cold: Array<[string, any]> = [];
  const stable: Array<[string, any]> = [];

  for (const [skill, data] of Object.entries(trend)) {
    if (data.trend === "rising") rising.push([skill, data]);
    else if (data.trend === "hot") hot.push([skill, data]);
    else if (data.trend === "declining") declining.push([skill, data]);
    else if (data.trend === "cold") cold.push([skill, data]);
    else stable.push([skill, data]);
  }

  rising.sort((a, b) => b[1].frequency - a[1].frequency);
  hot.sort((a, b) => b[1].frequency - a[1].frequency);
  declining.sort((a, b) => b[1].frequency - a[1].frequency);
  cold.sort((a, b) => b[1].frequency - a[1].frequency);

  md += `### 📈 上升趋势（市场在加码）\n\n`;
  if (rising.length === 0) md += `_(none)_\n\n`;
  else {
    md += `| 技能 | 出现频次 | 我的掌握度 | 建议 |\n|------|----------|-----------|------|\n`;
    rising.forEach(([skill, data]) => {
      const my = mySkills[skill]?.level || 0;
      const advice = my < 50 ? "🚨 急需补" : my < 80 ? "📚 加深" : "👀 保持";
      md += `| ${skill} | ${data.frequency} | ${my}/100 | ${advice} |\n`;
    });
    md += `\n`;
  }

  md += `### 🔥 新增热门（市场新热点）\n\n`;
  if (hot.length === 0) md += `_(none)_\n\n`;
  else {
    md += `| 技能 | 出现频次 | 我的掌握度 | 建议 |\n|------|----------|-----------|------|\n`;
    hot.forEach(([skill, data]) => {
      const my = mySkills[skill]?.level || 0;
      const advice = my < 30 ? "🚨 评估是否要学" : my < 80 ? "📚 优先学" : "✅ 已掌握";
      md += `| ${skill} | ${data.frequency} | ${my}/100 | ${advice} |\n`;
    });
    md += `\n`;
  }

  md += `### → 平稳（仍是主流）\n\n`;
  if (stable.length === 0) md += `_(none)_\n\n`;
  else {
    md += `| 技能 | 出现频次 |\n|------|----------|\n`;
    stable.sort((a, b) => b[1].frequency - a[1].frequency).slice(0, 10).forEach(([skill, data]) => {
      md += `| ${skill} | ${data.frequency} |\n`;
    });
    md += `\n`;
  }

  md += `### 📉 下降趋势（市场在退潮）\n\n`;
  if (declining.length === 0) md += `_(none)_\n\n`;
  else {
    md += `| 技能 | 出现频次 | 我的掌握度 | 建议 |\n|------|----------|-----------|------|\n`;
    declining.forEach(([skill, data]) => {
      const my = mySkills[skill]?.level || 0;
      const advice = my < 30 ? "🗑️ 不必学" : "👀 维持现状";
      md += `| ${skill} | ${data.frequency} | ${my}/100 | ${advice} |\n`;
    });
    md += `\n`;
  }

  md += `### ❄️ 冷门（市场不再需求）\n\n`;
  if (cold.length === 0) md += `_(none)_\n\n`;
  else {
    md += `| 技能 | 出现频次 | 我的掌握度 | 建议 |\n|------|----------|-----------|------|\n`;
    cold.sort((a, b) => b[1].frequency - a[1].frequency).forEach(([skill, data]) => {
      const my = mySkills[skill]?.level || 0;
      const advice = my > 80 ? "⚠️ 转换方向" : "✅ 不投入";
      md += `| ${skill} | ${data.frequency} | ${my}/100 | ${advice} |\n`;
    });
    md += `\n`;
  }

  md += `---\n\n## 我的技能库\n\n`;
  if (Object.keys(mySkills).length === 0) {
    md += `_(my_skills.json 为空。运行 skill-trend set 添加技能)_\n`;
  } else {
    md += `| 技能 | 掌握度 | 最后使用 |\n|------|--------|----------|\n`;
    Object.entries(mySkills).sort((a, b) => b[1].level - a[1].level).forEach(([skill, data]: [string, any]) => {
      md += `| ${skill} | ${data.level}/100 | ${data.last_used || "—"} |\n`;
    });
  }

  const outPath = path.join(careerDir, "技能折旧预警.md");
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`✅ Exported to: ${outPath}`);
}

function main() {
  const cmd = process.argv[2];
  const arg1 = process.argv[3];
  const arg2 = process.argv[4];

  if (cmd === "snapshot") {
    snapshot();
  } else if (cmd === "export") {
    exportTrendToVault();
  } else if (cmd === "list-skills") {
    listSkills();
  } else if (cmd === "set") {
    if (!arg1 || !arg2) {
      console.error("Usage: skill-trend set <skill> <0-100>");
      process.exit(1);
    }
    const level = parseInt(arg2);
    if (isNaN(level) || level < 0 || level > 100) {
      console.error("Level must be 0-100");
      process.exit(1);
    }
    const s = loadMySkills();
    s[arg1] = { level, last_used: new Date().toISOString().split("T")[0] };
    saveMySkills(s);
    console.log(`✓ ${arg1}: ${level}/100`);
  } else {
    console.log(`Usage:
  skill-trend snapshot                 # analyze current job cache
  skill-trend export                   # export to Vault
  skill-trend list-skills              # show your skills
  skill-trend set <skill> <0-100>      # add/update a skill`);
  }
}

main();
