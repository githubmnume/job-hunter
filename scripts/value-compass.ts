/**
 * value-compass.ts — 价值罗盘追踪
 *
 * Tracks Value Compass ratings over time and visualizes trend.
 *
 * Storage: db/value_compass.json — array of snapshots:
 *   [{ date: "2026-H1", values: { financial: 7, tech_depth: 9, ... } }, ...]
 *
 * Usage:
 *   node --experimental-strip-types scripts/value-compass.ts log <period> <values...>
 *   node --experimental-strip-types scripts/value-compass.ts view
 *   node --experimental-strip-types scripts/value-compass.ts export
 *
 *   Example:
 *     node --experimental-strip-types scripts/value-compass.ts log 2026-H1 7 9 5 4 6 8
 *     (financial tech_depth influence wlb meaning stability)
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const COMPASS_PATH = path.resolve(__dirname, "..", "db", "value_compass.json");

const DIMENSIONS = [
  "financial",
  "tech_depth",
  "influence",
  "wLB",
  "meaning",
  "stability",
];

const LABELS: Record<string, string> = {
  financial: "财务回报",
  tech_depth: "技术深度",
  influence: "影响力",
  wLB: "WLB",
  meaning: "意义感",
  stability: "稳定性",
};

interface Snapshot {
  date: string;
  values: Record<string, number>;
}

function loadCompass(): Snapshot[] {
  if (fs.existsSync(COMPASS_PATH)) {
    return JSON.parse(fs.readFileSync(COMPASS_PATH, "utf-8"));
  }
  return [];
}

function saveCompass(snapshots: Snapshot[]): void {
  if (!fs.existsSync(path.dirname(COMPASS_PATH))) {
    fs.mkdirSync(path.dirname(COMPASS_PATH), { recursive: true });
  }
  fs.writeFileSync(COMPASS_PATH, JSON.stringify(snapshots, null, 2), "utf-8");
}

function logSnapshot(period: string, values: number[]): void {
  if (values.length !== DIMENSIONS.length) {
    console.error(`Expected ${DIMENSIONS.length} values, got ${values.length}`);
    console.error(`Dimensions: ${DIMENSIONS.join(", ")}`);
    process.exit(1);
  }
  const valueMap: Record<string, number> = {};
  DIMENSIONS.forEach((dim, i) => { valueMap[dim] = values[i]; });

  const snapshots = loadCompass();
  // Replace existing period or append
  const existingIndex = snapshots.findIndex((s) => s.date === period);
  const snapshot: Snapshot = { date: period, values: valueMap };
  if (existingIndex >= 0) {
    snapshots[existingIndex] = snapshot;
    console.log(`✓ Updated ${period}`);
  } else {
    snapshots.push(snapshot);
    snapshots.sort((a, b) => a.date.localeCompare(b.date));
    console.log(`✓ Added ${period}`);
  }
  saveCompass(snapshots);
}

function viewCompass(): void {
  const snapshots = loadCompass();
  if (snapshots.length === 0) {
    console.log("\n⚠️  还没有价值罗盘数据。运行 value-compass log 添加第一次评估。\n");
    return;
  }

  console.log("\n📊 价值罗盘历史\n" + "═".repeat(70) + "\n");

  // Header
  let header = "  维度         ";
  snapshots.forEach((s) => { header += `${s.date.padStart(8)} `; });
  console.log(header);
  console.log("  " + "─".repeat(snapshots.length * 9 + 14));

  // Rows
  DIMENSIONS.forEach((dim) => {
    let row = `  ${LABELS[dim].padEnd(10)} `;
    snapshots.forEach((s) => {
      const v = s.values[dim] || 0;
      const filled = Math.round(v / 10);
      const bar = "█".repeat(filled) + "░".repeat(10 - filled);
      row += `${bar}${v} `;
    });
    console.log(row);
  });

  // Trend analysis
  console.log("\n" + "─".repeat(70));
  console.log("\n  📈 趋势分析:\n");
  if (snapshots.length >= 2) {
    const first = snapshots[0];
    const last = snapshots[snapshots.length - 1];
    DIMENSIONS.forEach((dim) => {
      const diff = (last.values[dim] || 0) - (first.values[dim] || 0);
      if (Math.abs(diff) >= 2) {
        const icon = diff > 0 ? "↑" : "↓";
        const label = diff > 0 ? "上升" : "下降";
        console.log(`  ${icon} ${LABELS[dim].padEnd(8)}: ${label} ${Math.abs(diff)} 分 (${first.values[dim]} → ${last.values[dim]})`);
      }
    });
  } else {
    console.log("  (需要至少 2 次评估才能看出趋势)");
  }
  console.log();
}

function exportToVault(): void {
  const snapshots = loadCompass();
  const philosophyDir = path.join(VAULT_PATH, "Philosophy");
  if (!fs.existsSync(philosophyDir)) fs.mkdirSync(philosophyDir, { recursive: true });

  const now = new Date().toISOString().split("T")[0];
  let md = `# 价值罗盘 - 趋势追踪

> 自动生成于 ${now}。运行 \`node --experimental-strip-types scripts/value-compass.ts export\` 更新。
> 数据源：\`db/value_compass.json\`

## 评估历史

| 维度 |`;
  snapshots.forEach((s) => { md += ` ${s.date} |`; });
  md += `\n|------|${snapshots.map(() => "------|").join("")}\n`;

  DIMENSIONS.forEach((dim) => {
    md += `| ${LABELS[dim]} |`;
    snapshots.forEach((s) => { md += ` ${s.values[dim] || "—"}/10 |`; });
    md += `\n`;
  });

  md += `\n## 趋势 (与第一次评估相比)\n\n`;
  if (snapshots.length >= 2) {
    const first = snapshots[0];
    const last = snapshots[snapshots.length - 1];
    DIMENSIONS.forEach((dim) => {
      const diff = (last.values[dim] || 0) - (first.values[dim] || 0);
      if (diff >= 2) md += `- 📈 **${LABELS[dim]}** 上升 ${diff} 分\n`;
      else if (diff <= -2) md += `- 📉 **${LABELS[dim]}** 下降 ${Math.abs(diff)} 分\n`;
    });
  } else {
    md += `_(需要至少 2 次评估)_\n`;
  }

  md += `\n## 价值回归线\n\n`;
  md += `> 哪个维度在持续上升？那就是你真正的"锚"。\n\n`;
  if (snapshots.length >= 3) {
    DIMENSIONS.forEach((dim) => {
      const values = snapshots.map((s) => s.values[dim] || 0);
      const totalChange = values[values.length - 1] - values[0];
      if (Math.abs(totalChange) >= 3) {
        const trend = totalChange > 0 ? "📈 持续上升" : "📉 持续下降";
        md += `- **${LABELS[dim]}**: ${trend}（${values.join(" → ")}）\n`;
      }
    });
  } else {
    md += `_(需要至少 3 次评估才能识别持续趋势)_\n`;
  }

  md += `\n## 行动建议\n\n`;
  md += `- 高上升的维度（在你的价值主张里权重在增加）：在职业选择中给更高权重\n`;
  md += `- 高下降的维度：重新审视你是否仍在为此付出代价\n`;
  md += `- 平稳的维度：说明它是稳定的基础设施，不会因外部变化而剧烈波动\n\n`;

  md += `---\n\n## 手动反思模板\n\n`;
  md += `> 半年后回来看这些数字：\n\n`;
  md += `- 我是否在做和价值匹配的事？\n`;
  md += `- 哪些维度是被"应该有"绑架的？哪些是真实的我？\n`;
  md += `- 哪些决策和这个曲线一致？哪些是偏离的？\n`;

  const outPath = path.join(philosophyDir, "价值罗盘-趋势.md");
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`✅ Exported to: ${outPath}`);
}

function main() {
  const cmd = process.argv[2];
  const arg1 = process.argv[3];

  if (cmd === "log") {
    const period = arg1;
    const values = process.argv.slice(4).map((v) => parseInt(v));
    if (!period || values.some(isNaN)) {
      console.error("Usage: value-compass log <period> <6 values 0-10>");
      console.error(`Dimensions: ${DIMENSIONS.join(", ")}`);
      process.exit(1);
    }
    logSnapshot(period, values);
  } else if (cmd === "export") {
    exportToVault();
  } else if (cmd === "view" || !cmd) {
    viewCompass();
  } else {
    console.error(`Unknown: ${cmd}`);
    console.log(`Commands: log <period> <6 values>, view, export`);
  }
}

main();
