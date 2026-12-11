/**
 * _job-activity.js — 判断岗位是否仍在积极招人
 *
 * Boss 列表很少给「发布时间」；可靠信号主要是：
 * 1) Boss 活跃文案（刚刚活跃 / 3日内活跃 / 2周内活跃…）
 * 2) bossOnline / jobValidStatus
 * 3) 本地：是否连续多轮搜索仍出现、JD 是否长期不变
 */

const ACTIVE_PATTERNS = [
  { re: /刚刚活跃|在线/, days: 0, label: "刚刚活跃/在线", tier: "hot" },
  { re: /今日活跃|今天活跃/, days: 1, label: "今日活跃", tier: "hot" },
  { re: /3\s*日内活跃|三日内活跃/, days: 3, label: "3日内活跃", tier: "active" },
  { re: /本周活跃|一周内活跃|7\s*日内活跃/, days: 7, label: "本周活跃", tier: "active" },
  { re: /2\s*周内活跃|两周内活跃/, days: 14, label: "2周内活跃", tier: "warm" },
  { re: /本月活跃|一个月内活跃|30\s*日内活跃|近一个月活跃/, days: 30, label: "本月活跃", tier: "warm" },
  { re: /半年|长期未活跃|很少活跃|不活跃/, days: 180, label: "长期不活跃信号", tier: "dead" },
];

export function parseBossActiveDesc(text) {
  if (!text) return null;
  for (const p of ACTIVE_PATTERNS) {
    if (p.re.test(text)) {
      return { label: p.label, days_hint: p.days, tier: p.tier, raw_match: (text.match(p.re) || [])[0] };
    }
  }
  return null;
}

/** 从 detail API JSON 里抠活跃相关字段 */
export function extractActivityFromDetailApi(raw) {
  const z = raw?.zpData || {};
  const boss = z.bossInfo || z.boss || z.jobInfo?.bossInfo || {};
  const job = z.jobInfo || z.job || {};

  const candidates = [
    boss.activeTimeDesc,
    boss.activeTime,
    boss.lastActiveTimeDesc,
    job.activeTimeDesc,
    z.activeTimeDesc,
    typeof boss.activeTime === "number" ? null : null,
  ].filter(Boolean);

  let parsed = null;
  for (const c of candidates) {
    parsed = parseBossActiveDesc(String(c));
    if (parsed) {
      parsed.source = "detail_api";
      parsed.raw = String(c);
      break;
    }
  }

  return {
    boss_online: boss.online === true || boss.bossOnline === true || z.bossOnline === true,
    boss_active_desc: parsed?.raw || candidates[0] || null,
    activity_parsed: parsed,
    job_valid_status: job.jobValidStatus ?? z.jobValidStatus ?? null,
  };
}

/** 从详情页全文里抠「x日内活跃」 */
export function extractActivityFromText(text) {
  const parsed = parseBossActiveDesc(text || "");
  if (!parsed) return null;
  return { ...parsed, source: "jd_text" };
}

/**
 * @returns {{
 *   score: number,           // 0-100，越高越可能仍在招
 *   status: 'hot'|'active'|'warm'|'stale'|'dead'|'unknown',
 *   label: string,
 *   signals: string[],
 *   recommend_apply: boolean
 * }}
 */
export function calculateHiringActivity(job) {
  const signals = [];
  let score = 55; // 未知时偏中性
  let status = "unknown";

  // 1) Boss 活跃文案（最强信号）
  const fromField = job.boss_active_desc ? parseBossActiveDesc(job.boss_active_desc) : null;
  const fromText = !fromField ? extractActivityFromText(job.jd_text) : null;
  const parsed = job.activity_parsed || fromField || fromText;

  if (parsed) {
    signals.push(`Boss活跃：${parsed.label}`);
    if (parsed.tier === "hot") {
      score = 95;
      status = "hot";
    } else if (parsed.tier === "active") {
      score = 85;
      status = "active";
    } else if (parsed.tier === "warm") {
      score = parsed.days_hint <= 14 ? 70 : 55;
      status = parsed.days_hint <= 14 ? "warm" : "stale";
    } else if (parsed.tier === "dead") {
      score = 15;
      status = "dead";
    }
  }

  // 2) 在线
  if (job.boss_online === true) {
    score = Math.max(score, 90);
    status = status === "unknown" || status === "stale" ? "hot" : status;
    signals.push("Boss 当前在线");
  }

  // 3) 岗位有效状态
  if (job.job_valid_status != null && Number(job.job_valid_status) !== 1) {
    score = Math.min(score, 20);
    status = "dead";
    signals.push(`jobValidStatus=${job.job_valid_status}（疑似已下架）`);
  }

  // 4) 本地观测：很久没在搜索结果出现
  if (job.last_seen_in_search) {
    const daysAway = Math.floor(
      (Date.now() - new Date(job.last_seen_in_search).getTime()) / 86400000
    );
    if (daysAway >= 14) {
      score -= 25;
      signals.push(`${daysAway} 天未再出现在搜索结果`);
      if (status === "unknown" || status === "warm") status = "stale";
    } else if (daysAway >= 7) {
      score -= 10;
      signals.push(`${daysAway} 天未出现在最近搜索`);
    } else {
      signals.push("近期仍出现在搜索结果");
      if (status === "unknown") {
        score = Math.max(score, 60);
        status = "warm";
      }
    }
  }

  // 5) 多次刷新 JD 完全不变 → 僵尸岗嫌疑（弱信号）
  if (!job.jd_changed && (job.refresh_count || 0) >= 5 && (job.jd_text || "").length > 120) {
    score -= 10;
    signals.push(`JD 已刷新 ${job.refresh_count} 次但内容未变`);
  }

  // 6) 仅有 first_seen 很久、又无活跃文案 → 降权（注意：first_seen=我们发现时间，不是发布时间）
  const daysTracked = job.first_seen
    ? Math.floor((Date.now() - new Date(job.first_seen).getTime()) / 86400000)
    : 0;
  if (!parsed && daysTracked >= 45) {
    score -= 15;
    signals.push(`已跟踪 ${daysTracked} 天且无 Boss 活跃信息`);
    if (status === "unknown") status = "stale";
  }

  score = Math.max(0, Math.min(100, score));

  if (status === "unknown") {
    if (score >= 75) status = "active";
    else if (score >= 55) status = "warm";
    else if (score >= 35) status = "stale";
    else status = "dead";
  }

  const labelMap = {
    hot: "高度活跃",
    active: "在招活跃",
    warm: "一般活跃",
    stale: "活跃度偏低",
    dead: "疑似停招/僵尸",
    unknown: "活跃度未知",
  };

  return {
    score,
    status,
    label: labelMap[status] || "活跃度未知",
    signals,
    recommend_apply: score >= 50 && status !== "dead",
    boss_active_desc: parsed?.label || job.boss_active_desc || null,
  };
}

export function applyHiringActivity(job) {
  const activity = calculateHiringActivity(job);
  job.hiring_activity = activity;
  job.hiring_activity_score = activity.score;
  job.hiring_status = activity.status;
  job.hiring_status_label = activity.label;
  return activity;
}

export function activityIndicator(statusOrScore) {
  if (typeof statusOrScore === "string") {
    return (
      {
        hot: "🔥",
        active: "🟢",
        warm: "🟡",
        stale: "🟠",
        dead: "⚫",
        unknown: "⚪",
      }[statusOrScore] || "⚪"
    );
  }
  if (statusOrScore >= 75) return "🟢";
  if (statusOrScore >= 50) return "🟡";
  if (statusOrScore >= 35) return "🟠";
  return "⚫";
}
