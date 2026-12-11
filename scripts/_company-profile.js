/**
 * _company-profile.js — 公司介绍（Boss 字段 + CompanyPool 本地档案）
 */

import fs from "fs";
import path from "path";
import matter from "gray-matter";

function poolDir(vaultPath) {
  return path.join(vaultPath, "CompanyPool");
}

function findPoolFile(vaultPath, companyName) {
  const dir = poolDir(vaultPath);
  if (!fs.existsSync(dir) || !companyName) return null;

  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith("模板"));
  const norm = companyName.replace(/\s+/g, "").toLowerCase();

  for (const f of files) {
    const base = f.replace(/\.md$/, "").replace(/\s+/g, "").toLowerCase();
    if (base === norm || base.includes(norm) || norm.includes(base)) {
      return path.join(dir, f);
    }
  }
  return null;
}

function excerptFromPool(content) {
  const { content: body, data } = matter(content);
  const why = body.match(/## 为什么关注\s*\n([\s\S]*?)(?=\n## |$)/);
  const overview = body.match(/## 公司概况\s*\n([\s\S]*?)(?=\n## |$)/);
  const publicInfo = body.match(/## 公开信息摘要\s*\n([\s\S]*?)(?=\n## |$)/);

  const lines = why ? why[1].trim().split("\n").filter((l) => l.startsWith("-")) : [];
  const whyText = lines
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 3)
    .join("；");

  const meta = [
    data.industry && `行业：${data.industry}`,
    data.size && `规模：${data.size}`,
    data.funding && `融资：${data.funding}`,
    data.tier && `目标等级：${data.tier}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const business = publicInfo
    ? publicInfo[1]
        .trim()
        .split("\n")
        .filter((l) => l.startsWith("-"))
        .map((l) => l.replace(/^-\s*/, ""))
        .slice(0, 3)
        .join("\n")
    : "";

  return {
    summary: [overview?.[1]?.trim().slice(0, 300) || whyText, meta].filter(Boolean).join("\n\n"),
    meta,
    business,
    frontmatter: data,
    researched_at: data.last_researched,
    research_source: data.research_source,
  };
}

function profileFromBossFields(job) {
  const parts = [
    job.brandIndustry && `行业：${job.brandIndustry}`,
    job.brandScaleName && `规模：${job.brandScaleName}`,
    job.brandStageName && `阶段：${job.brandStageName}`,
    job.city && `城市：${job.city}`,
  ].filter(Boolean);

  if (parts.length === 0) return null;
  return `Boss 列表信息 — ${parts.join(" · ")}`;
}

/** @returns {{ status, summary, source, note?, meta? }} */
export function buildCompanyProfile(job, vaultPath) {
  const poolFile = findPoolFile(vaultPath, job.company);
  if (poolFile) {
    try {
      const raw = fs.readFileSync(poolFile, "utf-8");
      const { summary, meta, business, researched_at, research_source } = excerptFromPool(raw);
      return {
        status: research_source === "web_auto" ? "web_researched" : "local_pool",
        summary: [summary, meta].filter(Boolean).join("\n\n"),
        business: business || null,
        source: path.basename(poolFile),
        pool_file: path.basename(poolFile),
        researched_at: researched_at ? `${researched_at}T00:00:00.000Z` : null,
        note: research_source === "web_auto" ? "自动联网检索，建议人工核对" : "来自 ResumeVault/CompanyPool",
      };
    } catch {
      // fall through
    }
  }

  const bossSummary = profileFromBossFields(job);
  if (bossSummary) {
    return {
      status: "boss_listing",
      summary: bossSummary,
      source: "boss_api",
      note: "可补充 CompanyPool 档案或运行 research-companies 联网调研",
    };
  }

  return {
    status: "pending",
    summary: null,
    source: null,
    note: "待补充：可写入 CompanyPool 或后续联网查询",
  };
}
