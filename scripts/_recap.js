/**
 * _recap.js — 待跟进 + 周报（纯函数，无 IO，便于测试）
 */

const DAY_MS = 86400000;

function daysSince(ts, now) {
  if (!ts) return null;
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((now - t) / DAY_MS);
}

function asArray(jobs) {
  return Array.isArray(jobs) ? jobs : Object.values(jobs || {});
}

const FOLLOWUP_SUGGESTION = {
  greeted: "跟进 HR：催回复 / 再发一条",
  applied: "确认是否已读 / 问进度",
  screening: "约面 / 问进度",
  interview: "准备面试 / 复盘结果",
};

/**
 * 跟进话术草稿（规则版）。只引用已核实的事实：岗位、间隔天数、打招呼日期。
 */
export function buildFollowupDraft(job, { now = Date.now() } = {}) {
  const status = job.status || "discovered";
  if (!["greeted", "applied", "screening", "interview"].includes(status)) return null;

  const company = shortCompanyName(job.company);
  const title = job.title || "该岗位";
  const days = daysSince(job.last_updated || job.greeted_date || job.applied_date, now) ?? 0;

  if (status === "greeted") {
    return [
      `${company}的「${title}」之前和您联系过（约${days}天前）。岗位还在招的话，想再确认下：团队这个位置当前最想补的能力是哪块？我的背景如果对不上也可以直说，不耽误彼此时间。`,
    ].join("");
  }
  if (status === "applied" || status === "screening") {
    return [
      `您好，之前投了贵司「${title}」，想跟进下进度（约${days}天前联系）。如果还在推进，我随时可以配合约个时间聊；如果已有人选也麻烦说一声，我就不再追问了。`,
    ].join("");
  }
  return [
    `您好，「${title}」面试后想做个跟进：上次聊到的方向我后来又整理了下思路，如果流程还在走，想了解下下一步安排；无论结果如何都感谢机会。`,
  ].join("");
}

function shortCompanyName(name) {
  const s = String(name || "").trim();
  return s.split(/有限|集团|股份|控股|信息技术|网络科技|信息科技|科技|公司/)[0].trim() || s;
}

/** 跟进话术润色 prompt：在规则草稿基础上改语气，不新增事实 */
export function buildFollowupPolishPrompt(f, { draft } = {}) {
  const system = [
    "你是求职跟进消息助手。在给定草稿基础上改写语气。",
    "硬性规则：",
    "- 只用草稿里的事实（公司/岗位/天数/状态），不新增任何经历或承诺。",
    "- 自然、简短、给对方台阶（对方可能已招到人）。",
    "- ≤120字；不要 emoji；不要「您好」后接长段。",
    '- 只输出 JSON：{"draft":"..."}。',
  ].join("\n");
  const user = [
    `公司：${f.company}`,
    `岗位：${f.title}`,
    `状态：${f.status}（${f.reason}）`,
    `原草稿：${draft}`,
    "",
    "输出改写后的跟进消息 JSON。",
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * 需要跟进的岗位（按拖延天数降序）。
 *  - greeted/applied/screening：超过 greetedDays 天无更新 → 跟进
 *  - interview：超过 interviewStaleDays 天无更新 → 复盘/等结果
 */
export function buildFollowups(jobs, { now = Date.now(), greetedDays = 7, interviewStaleDays = 7 } = {}) {
  const items = [];
  for (const j of asArray(jobs)) {
    const status = j.status || "discovered";
    if (!["greeted", "applied", "screening", "interview"].includes(status)) continue;
    const base = j.last_updated || j.greeted_date || j.applied_date;
    const ds = daysSince(base, now);
    if (ds == null) continue;
    const threshold = status === "interview" ? interviewStaleDays : greetedDays;
    if (ds < threshold) continue;
    items.push({
      jobId: j.id,
      title: j.title,
      company: j.company,
      status,
      daysSince: ds,
      reason: `${status} 已 ${ds} 天无更新`,
      suggestion: FOLLOWUP_SUGGESTION[status] || "跟进",
    });
  }
  return items.sort((a, b) => b.daysSince - a.daysSince);
}

/** 近 7 天周报汇总 */
export function buildWeeklyRecap(jobs, { now = Date.now() } = {}) {
  const weekStart = now - 7 * DAY_MS;
  const arr = asArray(jobs);
  const byStatus = {};
  for (const j of arr) {
    const s = j.status || "discovered";
    byStatus[s] = (byStatus[s] || 0) + 1;
  }
  const within = (ts) => {
    if (!ts) return false;
    const t = new Date(ts).getTime();
    return !Number.isNaN(t) && t >= weekStart;
  };
  return {
    total: arr.length,
    byStatus,
    newThisWeek: arr.filter((j) => within(j.first_seen)).length,
    greetedThisWeek: arr.filter((j) => within(j.greeted_date)).length,
    appliedThisWeek: arr.filter((j) => within(j.applied_date)).length,
    followupsDue: buildFollowups(jobs, { now }).length,
    interviews: byStatus.interview || 0,
    offers: byStatus.offer || 0,
    weekStart: new Date(weekStart).toISOString(),
  };
}
