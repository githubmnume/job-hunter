/**
 * _shortlist-lib.js — 短名单筛选逻辑（shortlist / greet 共享）
 */

import { parseJdText } from "./_jd-parse.js";
import { buildMatchDetail, applyMatchDetailScore } from "./_match-detail.js";
import { applyHiringActivity, activityIndicator } from "./_job-activity.js";
import { applyJdQuality } from "./_jd-quality.js";
import { buildCompanyProfile } from "./_company-profile.js";
import { passesHardFilter } from "./_hard-filters.js";

export const CONCLUSION_RANK = {
  值得重点投: 4,
  可以投: 3,
  谨慎投: 2,
  不建议投: 1,
};

const BASE_FLAGS = new Set([
  "--limit",
  "--min-activity",
  "--min-jd-quality",
  "--min-match",
  "--min-auth",
  "--include-ok",
  "--no-refresh",
  "--json",
  "--help",
  "-h",
]);

/** 校验未知 --flag，typo 不再静默失效 */
export function assertKnownFlags(argv, extra = [], { context = "命令" } = {}) {
  const known = new Set([...BASE_FLAGS, ...extra]);
  const unknown = argv.filter((a) => a.startsWith("--") && !known.has(a));
  if (unknown.length > 0) {
    throw new Error(
      `${context} 未知参数: ${unknown.join(", ")}\n可用参数: ${[...known].join(" ")}`
    );
  }
}

export function parseShortlistArgs(argv, defaults = {}) {
  const positional = argv.filter((a) => !a.startsWith("--"));
  const variant = positional.find((a) => !a.startsWith("boss-")) || defaults.variant || "tech-manager";
  const jobIds = positional.filter((a) => a.startsWith("boss-"));

  const getNum = (flag, fallback) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? parseInt(argv[i + 1] || String(fallback), 10) : fallback;
  };

  return {
    variant,
    jobIds,
    limit: getNum("--limit", defaults.limit ?? 10),
    minActivity: getNum("--min-activity", 50),
    minJdQuality: getNum("--min-jd-quality", 65),
    minMatch: getNum("--min-match", 50),
    minAuth: getNum("--min-auth", 70),
    includeOk: argv.includes("--include-ok"),
    refresh: !argv.includes("--no-refresh"),
    json: argv.includes("--json"),
  };
}

export function conclusionOf(job) {
  return job.screening?.conclusion || job.match_details?.screening?.conclusion || "";
}

/** 短名单 → 工具化 JSON 契约（纯函数，便于测试与 agent 消费） */
export function buildShortlistJson(variant, jobs, opts = {}, files = []) {
  return {
    variant,
    count: jobs.length,
    filters: {
      includeOk: !!opts.includeOk,
      minMatch: opts.minMatch,
      minAuth: opts.minAuth,
      minActivity: opts.minActivity,
      minJdQuality: opts.minJdQuality,
    },
    items: jobs.map((j, i) => ({
      rank: i + 1,
      id: j.id,
      conclusion: conclusionOf(j),
      matchScore: j.match_score ?? 0,
      activity: j.hiring_activity_score ?? null,
      activityLabel: j.hiring_status_label || j.hiring_status || null,
      jdQuality: j.jd_quality_score ?? null,
      jdQualityGrade: j.jd_quality_grade || null,
      authenticity: j.authenticity_score ?? null,
      company: j.company,
      title: j.title,
      salary: { min: j.salary_min ?? 0, max: j.salary_max ?? 0 },
      url: j.url || null,
    })),
    files,
  };
}

export function ensureJobScores(job, resume, variantDef, vaultPath) {
  applyHiringActivity(job);
  if ((job.jd_text || "").trim().length >= 40) {
    job.jd_parsed = job.jd_parsed || parseJdText(job.jd_text);
    applyJdQuality(job, job.jd_parsed);
    job.company_profile = job.company_profile || buildCompanyProfile(job, vaultPath);
    if (!job.screening || !job.match_details) {
      applyMatchDetailScore(job, buildMatchDetail(job, resume, job.jd_parsed, variantDef));
    }
  }
}

export function passesShortlist(job, opts, variantDef) {
  if (!passesHardFilter(job, variantDef)) return false;
  if (["rejected", "offer"].includes(job.status)) return false;

  const conclusion = conclusionOf(job);
  const allowed = opts.includeOk ? ["值得重点投", "可以投"] : ["值得重点投"];
  if (!allowed.includes(conclusion)) return false;

  if ((job.match_score || 0) < opts.minMatch) return false;
  if ((job.authenticity_score || 0) < opts.minAuth) return false;

  const activity = job.hiring_activity_score;
  if (activity == null || activity < opts.minActivity) return false;
  if (job.hiring_status === "dead" || job.hiring_status === "stale") return false;

  const jq = job.jd_quality_score;
  if (jq == null || jq < opts.minJdQuality) return false;

  return true;
}

export function sortShortlist(a, b) {
  const cr = (CONCLUSION_RANK[conclusionOf(b)] || 0) - (CONCLUSION_RANK[conclusionOf(a)] || 0);
  if (cr !== 0) return cr;
  const mr = (b.match_score || 0) - (a.match_score || 0);
  if (mr !== 0) return mr;
  const ar = (b.hiring_activity_score || 0) - (a.hiring_activity_score || 0);
  if (ar !== 0) return ar;
  return (b.jd_quality_score || 0) - (a.jd_quality_score || 0);
}

export function pickShortlistJobs(cache, opts, variantDef, resume, vaultPath) {
  let jobs = Object.values(cache).filter(
    (j) => j.variant === opts.variant && j.platform === "boss"
  );

  if (opts.refresh) {
    for (const job of jobs) ensureJobScores(job, resume, variantDef, vaultPath);
  }

  if (opts.jobIds.length > 0) {
    const idSet = new Set(opts.jobIds);
    jobs = jobs.filter((j) => idSet.has(j.id));
    if (opts.refresh) {
      for (const job of jobs) ensureJobScores(job, resume, variantDef, vaultPath);
    }
    return jobs.sort(sortShortlist);
  }

  return jobs.filter((j) => passesShortlist(j, opts, variantDef)).sort(sortShortlist).slice(0, opts.limit);
}

export { activityIndicator };
