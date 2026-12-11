/**
 * _resume-customize.js — 岗位向简历定制计划 + overlay 应用
 */

import { parseRoleAngle, extractJdKeywords } from "./_greeting.js";

function normalizeTerms(job, screening) {
  const adv = screening?.apply_advice || {};
  const fromScreening = [
    ...(adv.resume_highlight || []),
    ...(screening?.match_points || []).map((m) => m.label),
    ...(screening?.job_focus?.top_capabilities || []),
  ];
  const fromJd = extractJdKeywords(job.jd_text || "");
  const fromTitle = (job.title || "").split(/[（(·/\s]/).filter((t) => t.length >= 2);
  return [...new Set([...fromScreening, ...fromJd, ...fromTitle].filter(Boolean))];
}

function scoreBullet(bullet, terms) {
  const text = String(bullet).toLowerCase();
  let score = 0;
  for (const term of terms) {
    const t = String(term).toLowerCase();
    if (t.length < 2) continue;
    if (text.includes(t)) score += 4;
    else if (text.includes(t.slice(0, Math.min(4, t.length)))) score += 2;
  }
  if (/管理|负责人|架构|领域|core hr|payroll|出海|ai|大模型|agent/.test(text)) score += 1;
  return score;
}

function cleanPhrase(text) {
  return String(text)
    .replace(/^[·•\-]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function pickDisplayHighlights(screening, sectionPlans) {
  const fromBullets = sectionPlans
    .flatMap((sp) => sp.boosts.slice(0, 1))
    .map((b) => cleanPhrase(b.bullet))
    .filter((t) => t.length >= 8 && t.length <= 48);

  const fromStories = (screening?.match_points || [])
    .map((m) => cleanPhrase(m.label || m))
    .filter((t) => t.length >= 4 && t.length <= 40 && !/^必须|^硬性|^本科|^硕士/.test(t));

  const merged = [...new Set([...fromBullets, ...fromStories])];
  return merged.slice(0, 3);
}

function buildSummarySuggestion(job, variantDef, screening, resume, displayHighlights) {
  const original = variantDef?.zh?.summary || resume?.meta?.summary_zh || "";
  const years = resume?.basics?.zh?.years || 13;
  const { hook } = parseRoleAngle(job.title, job.jd_text || "");

  const focus =
    displayHighlights.join("、") ||
    screening?.apply_advice?.resume_highlight?.slice(0, 2).map(cleanPhrase).join("、") ||
    hook;

  const domain =
    original.split("。").find((p) => /Core HR|Payroll|出海|领域|HR|管理/.test(p)) ||
    original.split("。")[0] ||
    "";

  let suggested = `${years}年企业软件研发经验，针对「${job.title}」@${job.company} 重点呈现：${focus}。${domain}。`;
  if (suggested.length > 180) suggested = suggested.slice(0, 177) + "…";

  return {
    original,
    suggested,
    suggested_en: buildSummaryEn(job, variantDef, screening, resume, focus, years),
    rationale: "基于高相关 bullet 重排 + JD 匹配点生成，可直接用于 PDF 摘要",
  };
}

function buildSummaryEn(job, variantDef, screening, resume, focus, years) {
  const original = variantDef?.en?.summary || resume?.meta?.summary_en || "";
  const lead = focus.slice(0, 80);
  let suggested = `${years} years in enterprise software, targeting "${job.title}" at ${job.company}: ${lead}.`;
  if (suggested.length > 220) suggested = suggested.slice(0, 217) + "…";
  return { original, suggested };
}

function planSectionBullets(section, terms, lang = "zh") {
  const bullets = section[lang]?.bullets || [];
  if (!bullets.length) return null;

  const scored = bullets.map((b, i) => ({
    index: i,
    bullet: b,
    score: scoreBullet(b, terms),
  }));
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const reorder = sorted.map((x) => x.index);
  const changed = reorder.some((v, i) => v !== i);

  const boosts = sorted.filter((x) => x.score > 0).slice(0, 3);
  if (!changed && boosts.length === 0) return null;

  return {
    section_id: section.id,
    company: section[lang]?.company || section[lang]?.title || section.id,
    reorder,
    boosts: boosts.map((x) => ({
      index: x.index,
      bullet: x.bullet,
      score: x.score,
      action: x.score >= 4 ? "置顶" : "保留",
      reason: "与 JD / 初筛匹配点相关",
    })),
  };
}

/**
 * @returns 定制计划（含 overlay，供 render-pdf 使用）
 */
export function buildResumeCustomizePlan(job, resume, variantDef, screening) {
  const terms = normalizeTerms(job, screening);
  const downplay = (screening?.apply_advice?.resume_downplay || [])
    .map(cleanPhrase)
    .filter((t) => t.length >= 4 && t.length <= 60);

  const sectionPlans = [];
  const overlaySections = {};

  for (const section of resume.sections || []) {
    if (!["work", "project"].includes(section.type)) continue;
    const zhPlan = planSectionBullets(section, terms, "zh");
    if (!zhPlan) continue;
    sectionPlans.push(zhPlan);
    overlaySections[section.id] = {
      reorder: zhPlan.reorder,
      reorder_en: planSectionBullets(section, terms, "en")?.reorder,
    };
  }

  const displayHighlights = pickDisplayHighlights(screening, sectionPlans);
  const summary = buildSummarySuggestion(job, variantDef, screening, resume, displayHighlights);

  const checklist = [
    "审核「建议摘要」，确认无夸大表述",
    sectionPlans.length
      ? `已规划 ${sectionPlans.length} 段经历/项目的 bullet 重排（高相关条目置顶）`
      : "当前 bullet 顺序已较合理，可仅改摘要",
    downplay.length ? `弱化或不主动展开：${downplay.join("、")}` : null,
    "PDF 仅临时 overlay，长期维护请回 Obsidian 源文件修改",
    `生成 PDF：npm run customize-resume -- ${job.id} --pdf`,
  ].filter(Boolean);

  const overlay = {
    job_id: job.id,
    company: job.company,
    title: job.title,
    summary_zh: summary.suggested,
    summary_en: summary.suggested_en?.suggested || summary.suggested,
    sections: overlaySections,
  };

  return {
    job_id: job.id,
    company: job.company,
    title: job.title,
    terms,
    summary,
    highlights: displayHighlights.length
      ? displayHighlights
      : (screening?.apply_advice?.resume_highlight || []).map(cleanPhrase).slice(0, 3),
    downplay,
    section_plans: sectionPlans,
    checklist,
    overlay,
  };
}

export function applyResumeOverlay(resume, overlay) {
  const copy = JSON.parse(JSON.stringify(resume));
  if (!overlay) return copy;

  if (copy.meta) {
    if (overlay.summary_zh) copy.meta.summary_zh = overlay.summary_zh;
    if (overlay.summary_en) copy.meta.summary_en = overlay.summary_en;
  }

  for (const section of copy.sections || []) {
    const plan = overlay.sections?.[section.id];
    if (!plan?.reorder?.length) continue;

    const zhBullets = section.zh?.bullets || [];
    const enBullets = section.en?.bullets || [];
    const zhOrder = plan.reorder.filter((i) => i >= 0 && i < zhBullets.length);
    const enOrder = (plan.reorder_en || plan.reorder).filter((i) => i >= 0 && i < enBullets.length);

    if (zhOrder.length === zhBullets.length) {
      section.zh.bullets = zhOrder.map((i) => zhBullets[i]);
    }
    if (enOrder.length === enBullets.length) {
      section.en.bullets = enOrder.map((i) => enBullets[i]);
    }
  }

  copy.customized_for = {
    job_id: overlay.job_id,
    company: overlay.company,
    title: overlay.title,
  };

  return copy;
}

export function mdCustomizeSection(plan, generatedAt) {
  const lines = [
    "## 定制简历",
    "",
    `> 生成 ${generatedAt} · 半自动 overlay（不修改 Obsidian 源文件）`,
    "",
    "### 建议摘要",
    "",
    plan.summary.suggested,
    "",
    `<details><summary>原版摘要 / 说明</summary>`,
    "",
    plan.summary.original,
    "",
    plan.summary.rationale,
    "",
    `</details>`,
    "",
    "### 修改清单",
    "",
    ...plan.checklist.map((c) => `- [ ] ${c}`),
    "",
  ];

  if (plan.highlights.length) {
    lines.push("### 应突出", "", ...plan.highlights.map((h) => `- ${h}`), "");
  }
  if (plan.downplay.length) {
    lines.push("### 应弱化", "", ...plan.downplay.map((h) => `- ${h}`), "");
  }

  if (plan.section_plans.length) {
    lines.push("### Bullet 重排建议", "");
    for (const sp of plan.section_plans) {
      lines.push(`**${sp.company}**`, "");
      for (const b of sp.boosts) {
        lines.push(`- [${b.action}] ${b.bullet.slice(0, 80)}${b.bullet.length > 80 ? "…" : ""}`);
      }
      lines.push("");
    }
  }

  lines.push(
    "### 导出 PDF",
    "",
    "```bash",
    `npm run customize-resume -- ${plan.job_id} --pdf`,
    "```",
    ""
  );

  return lines.join("\n");
}

export function mdCustomizeIndex(variant, items, generatedAt) {
  const lines = [
    `# 定制简历 · ${variant}`,
    "",
    `> 自动生成 ${generatedAt} · ${items.length} 条`,
    "",
    "| # | 公司 | 岗位 | 匹配 | 初筛 | id |",
    "|---|------|------|------|------|----|",
  ];

  items.forEach((item, i) => {
    const j = item.job;
    lines.push(
      `| ${i + 1} | ${j.company} | ${j.title} | ${j.match_score}% | ${item.conclusion} | \`${j.id}\` |`
    );
  });

  lines.push("", "## 详情", "");
  for (const item of items) {
    lines.push(`### ${item.job.title} @ ${item.job.company}`, "");
    lines.push("**建议摘要**", "", item.plan.summary.suggested, "");
    lines.push("**清单**", "", ...item.plan.checklist.map((c) => `- [ ] ${c}`), "");
    lines.push("```bash", `npm run customize-resume -- ${item.job.id} --pdf`, "```", "");
  }

  return lines.join("\n");
}
