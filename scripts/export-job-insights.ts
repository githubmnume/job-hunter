/**
 * export-job-insights.ts — 导出 JD 拆解 + 匹配细节到 Obsidian
 *
 * Usage: node --experimental-strip-types scripts/export-job-insights.ts [variant] [--limit N]
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseJdText } from "./_jd-parse.js";
import { buildMatchDetail, applyMatchDetailScore } from "./_match-detail.js";
import { buildCompanyProfile } from "./_company-profile.js";
import { researchCompaniesForJobs } from "./_company-research.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "config.json"), "utf-8"));
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const JOBS_DIR = path.join(CONFIG.vaultPath, "Jobs");

function safeName(s: string) {
  return s.replace(/[/\\:*?"<>|]/g, "-").slice(0, 40);
}

function mdJob(job: any): string {
  const jd = job.jd_parsed || {};
  const sec = jd.sections || {};
  const md = job.match_details || {};
  const sc = md.screening || job.screening || {};
  const cls = sc.classified || {};
  const co = job.company_profile || {};
  const adv = sc.apply_advice || {};
  const jq = job.jd_quality || md.jd_quality || {};

  let out = `---
id: ${job.id}
company: ${job.company}
title: ${job.title}
platform: ${job.platform}
variant: ${job.variant}
match_score: ${job.match_score}
screening_score: ${sc.total_score ?? job.match_score}
conclusion: ${sc.conclusion || "—"}
jd_quality_score: ${job.jd_quality_score ?? jq.score ?? ""}
jd_quality_grade: ${job.jd_quality_grade ?? jq.grade ?? ""}
hiring_status: ${job.hiring_status || ""}
hiring_activity_score: ${job.hiring_activity_score ?? ""}
authenticity_score: ${job.authenticity_score}
salary_min: ${job.salary_min || 0}
salary_max: ${job.salary_max || 0}
city: ${job.city || ""}
status: ${job.status || "discovered"}
jd_fetched: ${Boolean(job.jd_fetched)}
url: ${job.url || ""}
---

# ${job.title} @ ${job.company}

## 初筛结论

| 项目 | 结果 |
|------|------|
| **结论** | **${sc.conclusion || "—"}** |
| **初筛总分** | ${sc.total_score ?? "—"} / 100 |
| **匹配度** | ${job.match_score}% |
| **JD 质量** | ${job.jd_quality_score ?? jq.score ?? "—"}（${job.jd_quality_grade ?? jq.grade ?? "—"}） |
| **招人活跃度** | ${job.hiring_status_label || "—"}（${job.hiring_activity_score ?? "—"}） |
| **真实度** | ${job.authenticity_score} |
| **薪资** | ${job.salary_min || "?"} - ${job.salary_max || "?"} |
| **城市** | ${job.city || "—"} |

${sc.score_reason ? `> ${sc.score_reason}\n` : ""}
${jq.summary ? `> ${jq.summary}\n` : ""}
${job.hiring_activity?.signals?.length ? `> 活跃信号：${job.hiring_activity.signals.join("；")}\n` : ""}
${job.boss_active_desc ? `> Boss 活跃文案：${job.boss_active_desc}\n` : ""}
${md.narrative ? `\n> ${md.narrative}\n` : ""}

### 分项评分

| 维度 | 得分 |
|------|------|
| 硬门槛匹配 | ${sc.subscores?.hard_gate ?? "—"} / 20 |
| 核心能力匹配 | ${sc.subscores?.core_capability ?? "—"} / 25 |
| 履历可讲述性 | ${sc.subscores?.narrative ?? "—"} / 15 |
| 成长与回报 | ${sc.subscores?.growth_reward ?? "—"} / 15 |
| 岗位质量信号 | ${sc.subscores?.job_quality ?? "—"} / 15 |
| 面试投入性价比 | ${sc.subscores?.interview_roi ?? "—"} / 10 |

### JD 质量分项

| 维度 | 得分 |
|------|------|
| 结构清晰度 | ${jq.subscores?.structure ?? "—"} / 25 |
| 信息完整度 | ${jq.subscores?.completeness ?? "—"} / 35 |
| 表述具体性 | ${jq.subscores?.specificity ?? "—"} / 25 |
| 风险写作（越高越好） | ${jq.subscores?.risk_writing ?? "—"} / 15 |

${(jq.strengths || []).length ? `**优点**：${jq.strengths.join("；")}\n` : ""}
${(jq.gaps || []).length ? `**不足**：\n${jq.gaps.map((g: any) => `- ${g.label}${g.impact ? ` _(${g.impact})_` : ""}`).join("\n")}\n` : ""}
${(jq.missing_fields || []).length ? `**建议追问**：${jq.missing_fields.join("、")}\n` : ""}

## JD 拆解

${sc.job_focus?.problem_to_solve ? `- **要解决的问题**：${sc.job_focus.problem_to_solve}` : ""}
${sc.job_focus?.daily_work ? `- **日常大概率在做**：${sc.job_focus.daily_work}` : ""}
${sc.job_focus?.top_capabilities?.length ? `- **最看重能力**：${sc.job_focus.top_capabilities.join("、")}` : ""}

${jd.summary ? `\n**摘要**：${jd.summary}\n` : ""}

### 要求分类

**必须项**
${(cls.must_have || []).map((l: string) => `- ${l}`).join("\n") || "_(暂无)_"}

**核心职责**
${(cls.core_responsibilities || sec.responsibilities || []).map((l: string) => `- ${l}`).join("\n") || "_(暂无)_"}

**可补足技能**
${(cls.fillable || []).map((l: string) => `- ${l}`).join("\n") || "_(暂无)_"}

**加分项**
${(cls.nice_to_have || sec.nice_to_have || []).map((l: string) => `- ${l}`).join("\n") || "_(暂无)_"}

**模糊/风险要求**
${(cls.fuzzy_risk || []).map((l: string) => `- ${l}`).join("\n") || "_(暂无)_"}

### 关键词

${(jd.keywords || []).map((k: string) => `\`${k}\``).join(" · ") || "_(暂无)_"}

## 匹配分析

### ✅ 我的匹配点

${(sc.match_points || md.hits || []).map((h: any) => `- **${h.label}**${h.why ? ` — ${h.why}` : ""}`).join("\n") || "_(暂无)_"}

### ⚠️ 主要缺口

${(sc.gaps || md.gaps || []).map((g: any) => `- ${g.label}${g.type ? ` _[${g.type}]_` : ""}${g.impact ? ` · 影响：${g.impact}` : ""}${g.remedy ? `\n  - 补救：${g.remedy}` : ""}`).join("\n") || "_(暂无)_"}

### 🚩 风险信号

${(sc.risk_signals || []).map((r: any) => `- ${r.label}${r.severity && r.severity !== "none" ? ` _(${r.severity})_` : ""}`).join("\n") || "_(暂无)_"}

## 投递建议

| 问题 | 建议 |
|------|------|
| 是否建议投递 | ${adv.should_apply ? "✅ 是" : "❌ 否"} |
| 值得定制简历 | ${adv.customize_resume ? "✅" : "—"} |
| 值得找内推 | ${adv.referral_worth ? "✅" : "—"} |
| 值得准备面试 | ${adv.interview_prep_worth ? "✅" : "—"} |

**简历应突出**：${(adv.resume_highlight || []).join("、") || "—"}

**简历应弱化**：${(adv.resume_downplay || []).join("、") || "—"}

**面试前最该准备的 3 个问题**：
${(adv.interview_questions || []).map((q: string, i: number) => `${i + 1}. ${q}`).join("\n") || "_(暂无)_"}

## 最终建议

${(sc.final_summary || []).map((s: string) => `- ${s}`).join("\n") || "_(暂无)_"}

## 公司介绍

${co.summary ? co.summary : "_(待补充 — 运行 `npm run research-companies` 或手动填写 CompanyPool)_"}

${co.business ? `\n### 业务与公开信息\n\n${co.business.split("\n").map((l: string) => `- ${l}`).join("\n")}\n` : ""}

${co.sources?.length ? `\n### 信息来源\n\n${co.sources.map((s: any) => `- [${s.title || s.url}](${s.url})`).join("\n")}\n` : ""}

${co.researched_at ? `\n> 调研时间：${co.researched_at.split("T")[0]} · 来源：\`${co.source || co.status}\`${co.pool_file ? ` · 档案：\`CompanyPool/${co.pool_file}\`` : ""}\n` : co.source ? `\n> 来源：\`${co.source}\` · 状态：\`${co.status || "pending"}\`\n` : co.status === "pending" ? "\n> `company_profile.status`: pending\n" : ""}

**链接**：${job.url || "—"}

## 原始 JD

<details>
<summary>展开</summary>

${job.jd_text || "_(未拉取)_"}

</details>
`;
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const variant = args.find((a) => !a.startsWith("--")) || "tech-manager";
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1] || "20", 10) : 20;
  const withResearch = args.includes("--research");
  const researchLimitIdx = args.indexOf("--research-limit");
  const researchLimit =
    researchLimitIdx >= 0 ? parseInt(args[researchLimitIdx + 1] || "5", 10) : 5;

  if (!fs.existsSync(CACHE_PATH)) {
    console.error("job_cache.json not found");
    process.exit(1);
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const variantDef = variants[variant] || {};

  let jobs = Object.values(cache)
    .filter((j: any) => j.variant === variant && j.platform === "boss")
    .map((job: any) => {
      if ((job.jd_text || "").length > 40) {
        job.jd_parsed = job.jd_parsed || parseJdText(job.jd_text);
        job.company_profile = job.company_profile || buildCompanyProfile(job, CONFIG.vaultPath);
        applyMatchDetailScore(job, buildMatchDetail(job, resume, job.jd_parsed, variantDef));
      }
      return job;
    })
    .sort((a: any, b: any) => b.match_score - a.match_score);

  const runExport = async () => {
    if (withResearch) {
      console.log(`\n🏢 联网调研 Top ${researchLimit} 公司…\n`);
      const topForResearch = jobs.slice(0, Math.max(researchLimit * 2, limit));
      await researchCompaniesForJobs(topForResearch, CONFIG.vaultPath, { limit: researchLimit });
      fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");
      // 刷新 company_profile（含新写入的 CompanyPool）
      for (const job of jobs as any[]) {
        job.company_profile = buildCompanyProfile(job, CONFIG.vaultPath);
      }
    }

    jobs = jobs.slice(0, limit);

    if (!fs.existsSync(JOBS_DIR)) fs.mkdirSync(JOBS_DIR, { recursive: true });

  let n = 0;
  for (const job of jobs as any[]) {
    const fname = `${safeName(job.company)}-${safeName(job.title)}-${job.id}.md`;
    fs.writeFileSync(path.join(JOBS_DIR, fname), mdJob(job), "utf-8");
    n++;
  }

  // 索引页
  const index = `# 岗位洞察 · ${variant}

> 自动生成 ${new Date().toISOString().split("T")[0]}，Top ${n} 条

| 初筛 | 匹配 | JD质量 | 活跃度 | 真实度 | 公司 | 岗位 | JD |
|------|------|--------|--------|--------|------|------|-----|
${(jobs as any[])
  .map(
    (j) =>
      `| ${j.screening?.conclusion || j.match_details?.screening?.conclusion || "—"} | ${j.match_score}% | ${j.jd_quality_score ?? "—"} | ${j.hiring_status_label || j.hiring_status || "—"} | ${j.authenticity_score} | ${j.company} | ${j.title} | ${j.jd_fetched ? "✅" : "—"} |`
  )
  .join("\n")}
`;

  fs.writeFileSync(path.join(JOBS_DIR, `_index-${variant}.md`), index, "utf-8");
  console.log(`✅ 导出 ${n} 条岗位洞察 → ${JOBS_DIR}`);
  };

  runExport().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

main();
