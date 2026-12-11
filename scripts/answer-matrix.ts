/**
 * answer-matrix.ts — 答题能力矩阵追踪
 *
 * Tracks per-domain ability across interview rounds:
 *   秒答 (clear) | 混沌 (chaotic) | 盲区 (blind)
 *
 * Storage: db/answer_matrix.json
 *   {
 *     "system-design": { clear: 5, chaotic: 2, blind: 1 },
 *     "behavioral": { clear: 1, chaotic: 4, blind: 1 },
 *     ...
 *   }
 *
 * Usage:
 *   node --experimental-strip-types scripts/answer-matrix.ts
 *   node --experimental-strip-types scripts/answer-matrix.ts log <job-id> <round> <category> <rating> <note>
 *   node --experimental-strip-types scripts/answer-matrix.ts export     # export to Obsidian Vault
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const MATRIX_PATH = path.resolve(__dirname, "..", "db", "answer_matrix.json");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

const CATEGORIES = [
  "system-design",
  "coding",
  "project-narrative",
  "behavioral",
  "distributed-systems",
  "leadership",
  "tech-stack-specific",
  "system-thinking",
  "communication",
];

const RATING_LABELS: Record<string, string> = {
  clear: "秒答",
  chaotic: "混沌",
  blind: "盲区",
};

function loadMatrix(): Record<string, { clear: number; chaotic: number; blind: number; entries: Array<any> }> {
  if (fs.existsSync(MATRIX_PATH)) {
    return JSON.parse(fs.readFileSync(MATRIX_PATH, "utf-8"));
  }
  const m: Record<string, any> = {};
  for (const c of CATEGORIES) {
    m[c] = { clear: 0, chaotic: 0, blind: 0, entries: [] };
  }
  return m;
}

function saveMatrix(m: any): void {
  if (!fs.existsSync(path.dirname(MATRIX_PATH))) {
    fs.mkdirSync(path.dirname(MATRIX_PATH), { recursive: true });
  }
  fs.writeFileSync(MATRIX_PATH, JSON.stringify(m, null, 2), "utf-8");
}

function logEntry(jobId: string, round: string, category: string, rating: string, note: string): void {
  if (!CATEGORIES.includes(category)) {
    console.error(`Unknown category. Valid: ${CATEGORIES.join(", ")}`);
    process.exit(1);
  }
  if (!["clear", "chaotic", "blind"].includes(rating)) {
    console.error(`Invalid rating. Valid: clear, chaotic, blind`);
    process.exit(1);
  }
  const m = loadMatrix();
  if (!m[category]) m[category] = { clear: 0, chaotic: 0, blind: 0, entries: [] };
  m[category][rating]++;
  m[category].entries.push({
    date: new Date().toISOString(),
    job_id: jobId,
    round,
    rating,
    note,
  });
  saveMatrix(m);
  console.log(`✓ ${category}: ${rating} (${RATING_LABELS[rating]}) — "${note.slice(0, 40)}..."`);
}

function renderMatrixView(): string {
  const m = loadMatrix();
  let output = `\n📊 答题能力矩阵\n${"═".repeat(70)}\n\n`;

  let totalClear = 0, totalChaotic = 0, totalBlind = 0;

  for (const cat of CATEGORIES) {
    const stats = m[cat] || { clear: 0, chaotic: 0, blind: 0, entries: [] };
    const total = stats.clear + stats.chaotic + stats.blind;
    if (total === 0) {
      output += `  ${cat.padEnd(22)}  (no data)\n`;
      continue;
    }
    const mastery = Math.round((stats.clear / total) * 100);
    const chaosRate = Math.round((stats.chaotic / total) * 100);
    const blindRate = Math.round((stats.blind / total) * 100);
    const filled = Math.round(mastery / 10);
    const bar = "█".repeat(filled) + "░".repeat(10 - filled);
    output += `  ${cat.padEnd(22)}  ${bar} ${mastery}%  (混沌 ${chaosRate}% / 盲区 ${blindRate}%)  n=${total}\n`;
    totalClear += stats.clear;
    totalChaotic += stats.chaotic;
    totalBlind += stats.blind;
  }

  const total = totalClear + totalChaotic + totalBlind;
  if (total > 0) {
    const overallMastery = Math.round((totalClear / total) * 100);
    output += `\n  ${"总体掌握度".padEnd(22)}  ${overallMastery}%  (n=${total})\n`;
    output += `\n  ⚠️  重点改进方向: 混沌率 ≥40% 或 盲区 ≥20% 的领域\n`;
  }
  output += `\n`;
  return output;
}

function exportMatrixToVault(): void {
  const m = loadMatrix();
  const careerDir = path.join(VAULT_PATH, "Career");
  if (!fs.existsSync(careerDir)) fs.mkdirSync(careerDir, { recursive: true });

  const now = new Date().toISOString().split("T")[0];
  let md = `# 答题能力矩阵

> 自动生成于 ${now}。运行 \`node --experimental-strip-types scripts/answer-matrix.ts export\` 更新。
> 数据源：\`db/answer_matrix.json\`

## 总体掌握度

`;

  let totalClear = 0, totalChaotic = 0, totalBlind = 0;
  for (const cat of CATEGORIES) {
    const s = m[cat] || { clear: 0, chaotic: 0, blind: 0 };
    totalClear += s.clear;
    totalChaotic += s.chaotic;
    totalBlind += s.blind;
  }
  const total = totalClear + totalChaotic + totalBlind;
  if (total === 0) {
    md += `_(no data yet)_\n`;
  } else {
    const mastery = Math.round((totalClear / total) * 100);
    md += `- 秒答: ${totalClear} 题\n`;
    md += `- 混沌: ${totalChaotic} 题\n`;
    md += `- 盲区: ${totalBlind} 题\n`;
    md += `- **总体掌握度: ${mastery}%**\n`;
  }

  md += `\n## 各领域分布\n\n`;
  md += `| 考察领域 | 秒答 | 混沌 | 盲区 | 总数 | 掌握度 |\n`;
  md += `|---------|------|------|------|------|--------|\n`;

  for (const cat of CATEGORIES) {
    const s = m[cat] || { clear: 0, chaotic: 0, blind: 0 };
    const t = s.clear + s.chaotic + s.blind;
    const mastery = t === 0 ? "—" : `${Math.round((s.clear / t) * 100)}%`;
    md += `| ${cat} | ${s.clear} | ${s.chaotic} | ${s.blind} | ${t} | ${mastery} |\n`;
  }

  md += `\n## 改进优先级\n\n`;
  const priorities: Array<{ cat: string; chaosRate: number; blindRate: number; total: number }> = [];
  for (const cat of CATEGORIES) {
    const s = m[cat] || { clear: 0, chaotic: 0, blind: 0 };
    const t = s.clear + s.chaotic + s.blind;
    if (t === 0) continue;
    priorities.push({
      cat,
      chaosRate: (s.chaotic / t) * 100,
      blindRate: (s.blind / t) * 100,
      total: t,
    });
  }
  priorities.sort((a, b) => (b.chaosRate + b.blindRate * 1.5) - (a.chaosRate + a.blindRate * 1.5));

  if (priorities.length === 0) {
    md += `_(no priorities yet)_\n`;
  } else {
    md += `| 优先级 | 考察领域 | 混沌率 | 盲区率 | 行动建议 |\n`;
    md += `|--------|---------|--------|--------|----------|\n`;
    priorities.slice(0, 5).forEach((p, i) => {
      const action =
        p.blindRate >= 30 ? "🚨 系统学习" :
        p.chaosRate >= 50 ? "📝 大量练习" :
        p.chaosRate >= 30 ? "🎯 重点突破" : "👀 持续保持";
      md += `| ${i + 1} | ${p.cat} | ${Math.round(p.chaosRate)}% | ${Math.round(p.blindRate)}% | ${action} |\n`;
    });
  }

  md += `\n## 最近 20 条记录\n\n`;
  const allEntries: Array<any> = [];
  for (const cat of CATEGORIES) {
    const s = m[cat] || { entries: [] };
    for (const e of s.entries || []) allEntries.push({ ...e, category: cat });
  }
  allEntries.sort((a, b) => b.date.localeCompare(a.date));
  allEntries.slice(0, 20).forEach((e) => {
    const date = e.date.split("T")[0];
    md += `- ${date} | ${e.category} | ${RATING_LABELS[e.rating]} | ${e.note}\n`;
  });

  const outPath = path.join(careerDir, "答题能力矩阵.md");
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`✅ Exported to: ${outPath}`);
}

function main() {
  const cmd = process.argv[2];

  if (cmd === "log") {
    const [, , , jobId, round, category, rating, ...rest] = process.argv;
    const note = rest.join(" ");
    if (!jobId || !round || !category || !rating) {
      console.error("Usage: answer-matrix log <job-id> <round> <category> <rating> <note>");
      console.error(`  Categories: ${CATEGORIES.join(", ")}`);
      console.error(`  Ratings: clear, chaotic, blind`);
      process.exit(1);
    }
    logEntry(jobId, round, category, rating, note);
  } else if (cmd === "export") {
    exportMatrixToVault();
  } else {
    process.stdout.write(renderMatrixView());
  }
}

main();
