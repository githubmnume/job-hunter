/**
 * skill-radar.ts — 能力雷达
 *
 * Combines self-assessment (from Vault) with objective answer matrix data
 * to produce a unified skill radar.
 *
 * Usage:
 *   node --experimental-strip-types scripts/skill-radar.ts
 *   node --experimental-strip-types scripts/skill-radar.ts set <dimension> <0-100>     # self-rate
 *   node --experimental-strip-types scripts/skill-radar.ts export                     # export to Vault
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const RADAR_PATH = path.resolve(__dirname, "..", "db", "skill_radar.json");
const MATRIX_PATH = path.resolve(__dirname, "..", "db", "answer_matrix.json");

// Default radar dimensions (you can add/remove in radar.json)
const DEFAULT_DIMENSIONS = [
  "system-design",
  "distributed-systems",
  "tech-stack-specific",
  "coding",
  "project-narrative",
  "leadership",
  "behavioral",
  "communication",
  "system-thinking",
];

function loadRadar(): Record<string, number> {
  if (fs.existsSync(RADAR_PATH)) {
    return JSON.parse(fs.readFileSync(RADAR_PATH, "utf-8"));
  }
  const r: Record<string, number> = {};
  for (const d of DEFAULT_DIMENSIONS) r[d] = 0;
  return r;
}

function saveRadar(r: Record<string, number>): void {
  if (!fs.existsSync(path.dirname(RADAR_PATH))) {
    fs.mkdirSync(path.dirname(RADAR_PATH), { recursive: true });
  }
  fs.writeFileSync(RADAR_PATH, JSON.stringify(r, null, 2), "utf-8");
}

function loadMatrix(): Record<string, { clear: number; chaotic: number; blind: number; entries: any[] }> {
  if (fs.existsSync(MATRIX_PATH)) {
    return JSON.parse(fs.readFileSync(MATRIX_PATH, "utf-8"));
  }
  return {};
}

function objectiveScores(): Record<string, number> {
  const m = loadMatrix();
  const scores: Record<string, number> = {};
  for (const dim of DEFAULT_DIMENSIONS) {
    const stats = m[dim];
    if (!stats) { scores[dim] = 0; continue; }
    const total = stats.clear + stats.chaotic + stats.blind;
    if (total === 0) { scores[dim] = 0; continue; }
    // 70% clear → 100, 50% clear + 50% chaotic → 50, all blind → 0
    const mastery = (stats.clear * 1.0 + stats.chaotic * 0.5) / total;
    scores[dim] = Math.round(mastery * 100);
  }
  return scores;
}

function renderAsciiRadar(scores: Record<string, number>, width: number = 50): string {
  const dims = Object.keys(scores);
  const values = Object.values(scores);

  let out = "\n" + "═".repeat(width) + "\n";
  out += "  🎯 能力雷达 (Skill Radar)\n";
  out += "═".repeat(width) + "\n\n";

  for (let i = 0; i < dims.length; i++) {
    const v = values[i];
    const filled = Math.round(v / 100 * 20);
    const bar = "█".repeat(filled) + "░".repeat(20 - filled);
    const vIcon = v >= 80 ? "💚" : v >= 60 ? "💛" : v >= 40 ? "🧡" : "❤️";
    out += `  ${dims[i].padEnd(22)} ${bar} ${vIcon} ${v}/100\n`;
  }

  out += "\n  图例: 💚 80+ | 💛 60+ | 🧡 40+ | ❤️ <40\n";
  out += `\n  (覆盖: ${dims.filter((d) => scores[d] > 0).length}/${dims.length} 维度有数据)\n\n`;
  return out;
}

function exportRadarToVault(selfScores: Record<string, number>, objScores: Record<string, number>): void {
  const careerDir = path.join(VAULT_PATH, "Career");
  if (!fs.existsSync(careerDir)) fs.mkdirSync(careerDir, { recursive: true });

  const now = new Date().toISOString().split("T")[0];
  let md = `# 能力雷达

> 自动生成于 ${now}。运行 \`node --experimental-strip-types scripts/skill-radar.ts export\` 更新。
> 综合"自我评估"与"答题矩阵"两个数据源。

## 数据源

- **自我评估**：\`db/skill_radar.json\`（手动评分）
- **客观数据**：\`db/answer_matrix.json\`（面试答题数据）

## 各维度综合得分

| 维度 | 自我评估 | 客观数据 | Gap |
|------|---------|---------|-----|
`;

  for (const dim of DEFAULT_DIMENSIONS) {
    const self = selfScores[dim] || 0;
    const obj = objScores[dim] || 0;
    const gap = self - obj;
    const gapIcon = gap > 20 ? "⚠️ 高估" : gap < -20 ? "⚠️ 低估" : "✅ 一致";
    md += `| ${dim} | ${self}/100 | ${obj}/100 | ${gapIcon} (${gap >= 0 ? "+" : ""}${gap}) |\n`;
  }

  md += `\n## 雷达可视化\n\n\`\`\`\n`;
  for (const dim of DEFAULT_DIMENSIONS) {
    const v = Math.max(selfScores[dim] || 0, objScores[dim] || 0);
    const filled = Math.round(v / 100 * 20);
    const bar = "█".repeat(filled) + "░".repeat(20 - filled);
    md += `${dim.padEnd(22)} ${bar} ${v}/100\n`;
  }
  md += `\`\`\`\n`;

  md += `\n## 改进建议\n\n`;

  // Combine scores (max of self and obj, but cap to 100)
  const combined: Array<{ dim: string; score: number }> = [];
  for (const dim of DEFAULT_DIMENSIONS) {
    const combined_score = Math.max(selfScores[dim] || 0, objScores[dim] || 0);
    combined.push({ dim, score: combined_score });
  }
  combined.sort((a, b) => a.score - b.score);

  const weakest = combined.slice(0, 3);
  md += `### 🔴 最弱 3 项（优先改进）\n\n`;
  for (const w of weakest) {
    md += `- **${w.dim}** (${w.score}/100)\n`;
  }

  md += `\n### 💚 最强 3 项（保持）\n\n`;
  const strongest = combined.slice(-3).reverse();
  for (const s of strongest) {
    md += `- **${s.dim}** (${s.score}/100)\n`;
  }

  md += `\n## 与目标岗位对比\n\n`;
  md += `> 需要先运行 search-jobs.ts 收集目标岗位 JD 关键词，再做匹配。\n\n`;
  md += `参考：\`db/job_cache.json\` 中岗位的 \`match_score\` 可以作为该岗位对各维度的需求强度。\n`;

  const outPath = path.join(careerDir, "能力雷达.md");
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`✅ Exported to: ${outPath}`);
}

function main() {
  const cmd = process.argv[2];
  const arg1 = process.argv[3];
  const arg2 = process.argv[4];

  if (cmd === "set") {
    if (!arg1 || !arg2) {
      console.error("Usage: skill-radar set <dimension> <0-100>");
      process.exit(1);
    }
    const score = parseInt(arg2);
    if (isNaN(score) || score < 0 || score > 100) {
      console.error("Score must be 0-100");
      process.exit(1);
    }
    const r = loadRadar();
    r[arg1] = score;
    saveRadar(r);
    console.log(`✓ ${arg1}: ${score}/100`);
  } else if (cmd === "export") {
    const r = loadRadar();
    const obj = objectiveScores();
    exportRadarToVault(r, obj);
  } else {
    const r = loadRadar();
    const obj = objectiveScores();
    process.stdout.write(renderAsciiRadar(r));
    process.stdout.write("\n--- 客观数据 (来自答题矩阵) ---\n");
    process.stdout.write(renderAsciiRadar(obj));
  }
}

main();
