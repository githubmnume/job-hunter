/**
 * _scoring.js — shared job match + authenticity + hiring activity scoring
 */

import { applyJdQuality } from "./_jd-quality.js";
import { applyHiringActivity, activityIndicator } from "./_job-activity.js";

export function buildSearchableText(job) {
  return [
    job.title,
    job.company,
    job.jd_text,
    ...(job.jobLabels || []),
    ...(job.skills || []),
    job.brandIndustry,
    job.jobExperience,
    job.jobDegree,
    job.city,
  ]
    .filter(Boolean)
    .join(" ");
}

export function calculateMatchScore(job, variantDef, resume) {
  const text = buildSearchableText(job).toLowerCase();
  let score = 0;

  for (const kw of variantDef.search_keywords || []) {
    if (text.includes(String(kw).toLowerCase())) score += 12;
  }

  const resumeText = JSON.stringify(resume?.sections || []).toLowerCase();
  const techTerms = [
    "java", "spring", "go", "golang", "python", "typescript",
    "kubernetes", "docker", "grpc", "kafka", "redis", "rocketmq",
    "mysql", "mongodb", "微服务", "分布式", "架构", "领域", "ddd",
    "技术经理", "技术负责人", "研发经理", "管理", "跨部门",
    "payroll", "core hr", "eor", "人事", "出海", "saas",
    "支付", "账务", "财务", "月结",
    "大模型", "llm", "机器学习", "深度学习", "人工智能", "ai", "agent",
  ];

  for (const term of techTerms) {
    if (resumeText.includes(term) && text.includes(term)) score += 8;
  }

  const city = (variantDef.search_city || "").toLowerCase();
  if (city && text.includes(city)) score += 5;

  const salaryMin = variantDef.search_salary_min || 0;
  if (salaryMin > 0 && job.salary_max > 0 && job.salary_max >= salaryMin) score += 5;
  if (salaryMin > 0 && job.salary_max > 0 && job.salary_max < salaryMin) score -= 10;

  return Math.max(0, Math.min(score, 100));
}

export function calculateAuthenticity(job) {
  let score = 100;
  const signals = [];

  // 注意：first_seen 是「我们首次发现」的时间，不是 Boss 发布时间
  const daysTracked = job.first_seen
    ? Math.floor((Date.now() - new Date(job.first_seen).getTime()) / (1000 * 60 * 60 * 24))
    : 0;

  if (daysTracked > 60) {
    score -= 15;
    signals.push(`已跟踪 ${daysTracked} 天（长期未转化需警惕）`);
  } else if (daysTracked > 30) {
    score -= 5;
    signals.push(`已跟踪 ${daysTracked} 天`);
  }

  if (!job.jd_changed && (job.refresh_count || 0) > 3) {
    score -= 15;
    signals.push(`JD 从未变化但已刷新 ${job.refresh_count} 次`);
  }

  const searchableLen = buildSearchableText(job).length;
  if (searchableLen < 30) {
    score -= 10;
    signals.push(`岗位信息过短 (${searchableLen} 字符)`);
  }

  if (job.salary_max && job.salary_min && job.salary_max / job.salary_min > 5) {
    score -= 10;
    signals.push(`薪资跨度过大 (${job.salary_min}-${job.salary_max})`);
  }

  if (job.salary_max && job.salary_min && job.salary_max - job.salary_min > 80000) {
    score -= 5;
    signals.push("薪资范围过宽");
  }

  if (job.proxyJob === 1) {
    score -= 20;
    signals.push("代招岗位");
  }

  // 招人活跃度并入真实度（停招/僵尸明显降权）
  const hiring = job.hiring_activity_score;
  if (typeof hiring === "number") {
    if (hiring < 35) {
      score -= 35;
      signals.push(`招人活跃度低 (${hiring})`);
    } else if (hiring < 50) {
      score -= 15;
      signals.push(`招人活跃度偏弱 (${hiring})`);
    } else if (hiring >= 80) {
      score = Math.min(100, score + 5);
    }
  }

  return { score: Math.max(0, score), signals };
}

export function scoreJobs(jobs, variantName, variantDef, resume) {
  let updated = 0;
  for (const job of Object.values(jobs)) {
    if (variantName && job.variant !== variantName) continue;
    applyHiringActivity(job);
    job.match_score = calculateMatchScore(job, variantDef, resume);
    const ghost = calculateAuthenticity(job);
    job.authenticity_score = ghost.score;
    job.ghost_signals = ghost.signals;
    if ((job.jd_text || "").trim().length >= 40) {
      applyJdQuality(job, job.jd_parsed || null);
    }
    job.last_updated = new Date().toISOString();
    updated++;
  }
  return updated;
}

export function statusIndicator(score) {
  if (score > 70) return "🟢";
  if (score >= 40) return "🟡";
  return "🔴";
}

export function printScoreSummary(variantDef, jobs, variantName) {
  const variantJobs = Object.values(jobs).filter((j) => j.variant === variantName);
  const green = variantJobs.filter((j) => j.authenticity_score > 70);
  const yellow = variantJobs.filter((j) => j.authenticity_score >= 40 && j.authenticity_score <= 70);
  const red = variantJobs.filter((j) => j.authenticity_score < 40);

  console.log(`\n📊 Score Summary for "${variantDef.label_zh}"`);
  console.log("─".repeat(60));
  console.log(`   🟢 ${green.length}  likely real`);
  console.log(`   🟡 ${yellow.length}  uncertain`);
  console.log(`   🔴 ${red.length}  likely ghost`);
  console.log(`   💾 Total tracked: ${variantJobs.length}\n`);

  const top = [...variantJobs]
    .filter((j) => j.authenticity_score > 70)
    .sort((a, b) => b.match_score - a.match_score)
    .slice(0, 10);

  if (top.length > 0) {
    console.log("🎯 Top matches (likely real):");
    for (const j of top) {
      const jq = j.jd_quality_score != null ? ` | JD质量 ${j.jd_quality_score}${j.jd_quality_grade ? `(${j.jd_quality_grade})` : ""}` : "";
      const ha = j.hiring_status
        ? ` | ${activityIndicator(j.hiring_status)} ${j.hiring_status_label || j.hiring_status}`
        : "";
      console.log(
        `   ${j.match_score}% match | ${statusIndicator(j.authenticity_score)} ${j.authenticity_score}${jq}${ha} | ${j.title} @ ${j.company}`
      );
    }
    console.log();
  }

  const hot = variantJobs
    .filter(
      (j) =>
        j.match_score >= 50 &&
        j.authenticity_score > 70 &&
        (j.hiring_activity_score == null || j.hiring_activity_score >= 50)
    )
    .sort((a, b) => b.match_score - a.match_score);

  if (hot.length > 0) {
    console.log("🔥 重点关注 (匹配 ≥50% 且真实度 🟢 且招人活跃度尚可):");
    for (const j of hot.slice(0, 5)) {
      console.log(
        `   ${j.match_score}% | ${activityIndicator(j.hiring_status || "unknown")} ${j.hiring_status_label || ""} | ${j.title} @ ${j.company} | id=${j.id}`
      );
    }
    console.log();
  }

  const stale = variantJobs
    .filter((j) => j.hiring_status === "stale" || j.hiring_status === "dead")
    .sort((a, b) => (a.hiring_activity_score || 0) - (b.hiring_activity_score || 0))
    .slice(0, 5);
  if (stale.length > 0) {
    console.log("😴 活跃度偏低 / 疑似停招（建议降权）:");
    for (const j of stale) {
      console.log(
        `   ${activityIndicator(j.hiring_status)} ${j.hiring_activity_score} ${j.hiring_status_label} | ${j.title} @ ${j.company}`
      );
    }
    console.log();
  }
}
