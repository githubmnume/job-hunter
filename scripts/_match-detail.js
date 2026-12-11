/**
 * _match-detail.js — 简历 vs JD 匹配细节 + 初筛框架
 */

import { buildScreening } from "./_screening.js";
import { applyJdQuality } from "./_jd-quality.js";

/** @returns {{ hits, gaps, breakdown, narrative, score_hint, screening, jd_quality }} */
export function buildMatchDetail(job, resume, jdParsed, variantDef = {}) {
  const jd_quality = applyJdQuality(job, jdParsed);
  const screening = buildScreening(job, resume, jdParsed, variantDef);
  const hits = screening.match_points.map((m, i) => ({
    label: m.label,
    term: m.label,
    weight: Math.max(4, 10 - i),
  }));

  const gaps = [
    ...screening.hard_gate.blockers.map((b) => ({ label: b, type: "hard_blocker", impact: "高" })),
    ...screening.hard_gate.issues.map((b) => ({ label: b, type: "hard_issue", impact: "中" })),
    ...screening.gaps,
    ...screening.risk_signals
      .filter((r) => r.severity !== "none")
      .map((r) => ({ label: r.label, type: "quality_risk", impact: r.severity })),
  ];

  const narrative = [
    `【${screening.conclusion}】${screening.score_reason}`,
    `JD质量 ${jd_quality.score}（${jd_quality.grade}）`,
    hits.length ? `匹配点：${hits.slice(0, 4).map((h) => h.label).join("、")}` : null,
    gaps.length ? `注意：${gaps.slice(0, 3).map((g) => g.label).join("；")}` : null,
  ]
    .filter(Boolean)
    .join("。");

  return {
    hits,
    gaps,
    screening,
    jd_quality,
    breakdown: {
      ...screening.subscores,
      total: screening.total_score,
      jd_quality: jd_quality.score,
      hit_count: hits.length,
      gap_count: gaps.length,
    },
    narrative,
    score_hint: screening.total_score,
  };
}

export function applyMatchDetailScore(job, detail) {
  if (!detail) return;
  job.match_details = detail;
  job.screening = detail.screening || null;
  if (detail.jd_quality) {
    job.jd_quality = detail.jd_quality;
    job.jd_quality_score = detail.jd_quality.score;
    job.jd_quality_grade = detail.jd_quality.grade;
  }
  // 初筛总分为主，保留原关键词分作参考
  const base = job.match_score || 0;
  const blended = Math.round(base * 0.25 + detail.score_hint * 0.75);
  job.match_score = Math.max(0, Math.min(100, blended));
}
