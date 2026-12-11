import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import matter from "gray-matter";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const COMPANY_DIR = path.join(VAULT_PATH, "CompanyPool");

const DIMENSIONS = ["financial", "tech_depth", "wLB", "meaning", "stability"];

const LABELS: Record<string, string> = {
  financial: "财务回报",
  tech_depth: "技术深度",
  wLB: "WLB",
  meaning: "意义感",
  stability: "稳定性",
};

const WEIGHTS: Record<string, number> = {
  financial: 0.30,
  tech_depth: 0.25,
  wLB: 0.20,
  meaning: 0.15,
  stability: 0.10,
};

function findCompanyFile(slug: string): string | null {
  if (!fs.existsSync(COMPANY_DIR)) return null;
  const files = fs.readdirSync(COMPANY_DIR).filter((f) => f.endsWith(".md") && !f.startsWith("模板"));
  for (const file of files) {
    const baseName = file.replace(".md", "");
    if (baseName.includes(slug) || baseName.toLowerCase().includes(slug.toLowerCase())) {
      return path.join(COMPANY_DIR, file);
    }
  }
  return null;
}

function computeScore(valuesMatch: any): { score: number; weighted: Record<string, number> } {
  const weighted: Record<string, number> = {};
  let total = 0;
  for (const dim of DIMENSIONS) {
    const v = valuesMatch?.[dim] || 0;
    const w = WEIGHTS[dim] || 0;
    weighted[dim] = v * w;
    total += weighted[dim];
  }
  return { score: Math.round(total), weighted };
}

function scoreCompany(slug: string): void {
  const filePath = findCompanyFile(slug);
  if (!filePath) {
    console.error(`Company "${slug}" not found in CompanyPool.`);
    process.exit(1);
  }

  const content = fs.readFileSync(filePath, "utf-8");
  const { data } = matter(content);
  const companyName = data.name || path.basename(filePath, ".md");
  const vm = data.values_match || {};
  const { score, weighted } = computeScore(vm);

  console.log("\n" + "═".repeat(60));
  console.log(`  🏢 ${companyName}`);
  console.log("═".repeat(60));
  console.log("\n  价值匹配度评分:\n");
  console.log("    维度         原始分        权重    加权分");
  console.log("    " + "─".repeat(50));

  for (const dim of DIMENSIONS) {
    const v = vm[dim] || 0;
    const w = WEIGHTS[dim];
    const filled = Math.round(v / 10);
    const bar = "█".repeat(filled) + "░".repeat(10 - filled);
    console.log(
      `    ${LABELS[dim].padEnd(10)}  ${bar} ${String(v).padStart(3)}/100   ×${(w * 100).toFixed(0)}%   ${weighted[dim].toFixed(1)}`
    );
  }

  console.log("    " + "─".repeat(50));
  console.log(`    综合评分: ${score}/100`);
  console.log();

  if (score >= 80) console.log("  💚 高度匹配 — 强烈推荐投递");
  else if (score >= 60) console.log("  💛 中度匹配 — 可投递，但关注缺口维度");
  else if (score >= 40) console.log("  🧡 低度匹配 — 谨慎投递");
  else console.log("  ❤️  低度匹配 — 不建议投递");

  console.log("\n  口径说明:");
  console.log("    • 财务回报 (30%): 薪资、股权、晋升空间");
  console.log("    • 技术深度 (25%): 技术挑战、深度成长");
  console.log("    • WLB (20%): 工作生活平衡");
  console.log("    • 意义感 (15%): 业务价值、使命感");
  console.log("    • 稳定性 (10%): 公司财务健康、抗风险能力\n");
}

function listCompanies(): void {
  if (!fs.existsSync(COMPANY_DIR)) {
    console.error(`CompanyPool directory not found: ${COMPANY_DIR}`);
    process.exit(1);
  }
  const files = fs.readdirSync(COMPANY_DIR).filter((f) => f.endsWith(".md") && !f.startsWith("模板"));
  console.log(`\n📂 ${files.length} company file(s) in CompanyPool:\n`);
  files.forEach((f) => console.log(`   ${f.replace(".md", "")}`));
}

function main() {
  const arg = process.argv[2];
  if (!arg || arg === "--list") listCompanies();
  else scoreCompany(arg);
}

main();
