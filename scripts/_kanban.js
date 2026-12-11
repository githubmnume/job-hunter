/**
 * _kanban.js — shared kanban rendering module
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { activityIndicator } from "./_job-activity.js";
import { STATUS_LABELS, STATUSES, buildNextActions } from "./_track.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const OUTPUT_DIR = path.resolve(__dirname, "..", "output");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

function authIcon(score) {
  if (score > 70) return "🟢";
  if (score >= 40) return "🟡";
  return "🔴";
}

function activityCell(j) {
  if (!j.hiring_status && j.hiring_activity_score == null) return "—";
  const icon = activityIndicator(j.hiring_status || j.hiring_activity_score);
  const label = j.hiring_status_label || j.hiring_status || "";
  const score = j.hiring_activity_score != null ? ` ${j.hiring_activity_score}` : "";
  return `${icon} ${label}${score}`.trim();
}

function writeKanban(md, silent) {
  const trackDir = path.join(VAULT_PATH, "Track");
  try {
    if (!fs.existsSync(trackDir)) fs.mkdirSync(trackDir, { recursive: true });
    fs.writeFileSync(path.join(trackDir, "Kanban.md"), md, "utf-8");
  } catch (e) {
    if (!silent) console.log(`⚠️  Vault Kanban 写入失败: ${e.message}`);
  }

  try {
    if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUTPUT_DIR, "Kanban.md"), md, "utf-8");
  } catch {}

  if (!silent) {
    console.log(`   ↳ Kanban → Track/Kanban.md`);
  }
}

export function exportKanban(silent = false) {
  if (!fs.existsSync(CACHE_PATH)) return;
  const jobs = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const jobList = Object.values(jobs);

  const now = new Date().toISOString().split("T")[0];
  let md = `# 📋 投递看板 (Application Kanban)

> 自动生成于 ${now} · \`npm run track -- validate\` · \`npm run track -- next\`

## 📊 状态总览

| 状态 | 数量 |
|------|------|
`;

  for (const col of STATUSES) {
    const count = jobList.filter((j) => (j.status || "discovered") === col).length;
    md += `| ${STATUS_LABELS[col]} | ${count} |\n`;
  }

  md += `\n---\n\n## 📌 待跟进\n\n`;
  const nextItems = buildNextActions(jobs, { limit: 12 });
  if (nextItems.length === 0) {
    md += `_(暂无)_\n\n`;
  } else {
    md += `| 状态 | 匹配 | 公司 | 岗位 | 建议动作 | id |\n|------|------|------|------|----------|----|\n`;
    nextItems.forEach((item) => {
      const j = item.job;
      md += `| ${STATUS_LABELS[item.status] || item.status} | ${j.match_score}% | ${j.company} | ${j.title} | ${item.action} | \`${j.id}\` |\n`;
    });
    md += `\n`;
  }

  md += `---\n\n## 🎯 看板视图\n\n`;
  for (const col of STATUSES) {
    const items = jobList.filter((j) => (j.status || "discovered") === col);
    md += `### ${STATUS_LABELS[col]} (${items.length})\n\n`;
    if (items.length === 0) {
      md += `_(empty)_\n\n`;
      continue;
    }
    md += `| 匹配 | 活跃度 | 真实度 | 公司 | 岗位 | 变体 | 更新 | id |\n|------|--------|--------|------|------|------|------|----|\n`;
    items
      .sort((a, b) => (b.match_score || 0) - (a.match_score || 0))
      .forEach((j) => {
        const updated = (j.last_updated || "").split("T")[0] || "—";
        md += `| ${j.match_score}% | ${activityCell(j)} | ${authIcon(j.authenticity_score)} ${j.authenticity_score} | ${j.company} | ${j.title} | ${j.variant} | ${updated} | \`${j.id}\` |\n`;
      });
    md += `\n`;
  }

  md += `---\n\n## 🔥 重点关注 (匹配 ≥50% · 真实度 🟢 · 非终态)\n\n`;
  const hot = jobList.filter(
    (j) =>
      (j.match_score || 0) >= 50 &&
      (j.authenticity_score || 0) > 70 &&
      (j.hiring_activity_score == null || j.hiring_activity_score >= 50) &&
      !["rejected", "offer"].includes(j.status)
  );
  if (hot.length === 0) md += `_(no high-priority jobs right now)_\n\n`;
  else {
    md += `| 匹配 | 活跃度 | 公司 | 岗位 | 状态 | id |\n|------|--------|------|------|------|----|\n`;
    hot
      .sort((a, b) => (b.match_score || 0) - (a.match_score || 0))
      .slice(0, 20)
      .forEach((j) => {
        md += `| ${j.match_score}% | ${activityCell(j)} | ${j.company} | ${j.title} | ${j.status} | \`${j.id}\` |\n`;
      });
    md += `\n`;
  }

  md += `---\n\n## 😴 活跃度偏低 / 疑似停招\n\n`;
  const stale = jobList.filter(
    (j) =>
      (j.hiring_status === "stale" ||
        j.hiring_status === "dead" ||
        (j.hiring_activity_score != null && j.hiring_activity_score < 50)) &&
      j.status !== "rejected"
  );
  if (stale.length === 0) md += `_(暂无)_\n\n`;
  else {
    md += `| 活跃度 | 匹配 | 公司 | 岗位 | 状态 |\n|--------|------|------|------|------|\n`;
    stale
      .sort((a, b) => (a.hiring_activity_score || 0) - (b.hiring_activity_score || 0))
      .slice(0, 30)
      .forEach((j) => {
        md += `| ${activityCell(j)} | ${j.match_score}% | ${j.company} | ${j.title} | ${j.status} |\n`;
      });
    md += `\n`;
  }

  md += `---\n\n## 📈 最近动态\n\n`;
  const recent = jobList
    .filter((j) => j.logs && j.logs.length > 0)
    .flatMap((j) => (j.logs || []).map((l) => ({ ...l, job: j })))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 15);
  if (recent.length === 0) md += `_(no recent activity)_\n`;
  else {
    md += `| 日期 | 公司 | 岗位 | 事件 |\n|------|------|------|------|\n`;
    recent.forEach((e) => {
      const date = e.date.split("T")[0];
      md += `| ${date} | ${e.job.company} | ${e.job.title} | ${e.note} |\n`;
    });
  }

  md += `\n---\n\n## 常用命令\n\n\`\`\`bash\nnpm run track -- next\nnpm run track -- boss-<id> greeted\nnpm run track -- shortlist tech-manager greeted\nnpm run track -- validate\n\`\`\`\n`;

  writeKanban(md, silent);
}
