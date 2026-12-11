/**
 * _track.js — 投递状态机 + 看板同步（共享）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

export const STATUSES = [
  "discovered",
  "saved",
  "greeted",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
];

export const STATUS_LABELS = {
  discovered: "🆕 发现",
  saved: "🔖 已收藏",
  greeted: "👋 已打招呼",
  applied: "📤 已投递",
  screening: "🔍 筛选中",
  interview: "💬 面试中",
  offer: "🎉 Offer",
  rejected: "❌ 已拒绝",
};

/** Boss 求职主路径 */
export const VALID_TRANSITIONS = {
  discovered: ["saved", "greeted", "applied", "rejected"],
  saved: ["greeted", "applied", "rejected"],
  greeted: ["screening", "interview", "rejected"],
  applied: ["screening", "interview", "rejected"],
  screening: ["interview", "rejected"],
  interview: ["offer", "rejected"],
  offer: ["rejected"],
  rejected: [],
};

export const ACTIVE_STATUSES = ["saved", "greeted", "applied", "screening", "interview"];

export const STATUS_ALIASES = {
  greet: "greeted",
  greeted: "greeted",
  打招呼: "greeted",
  apply: "applied",
  applied: "applied",
  投递: "applied",
  reject: "rejected",
  rejected: "rejected",
  拒绝: "rejected",
  interview: "interview",
  面试: "interview",
  offer: "offer",
  save: "saved",
  saved: "saved",
};

export function loadJobs() {
  if (!fs.existsSync(CACHE_PATH)) {
    throw new Error("job_cache.json not found. 请先跑 boss-daily");
  }
  return JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
}

export function saveJobs(jobs) {
  fs.writeFileSync(CACHE_PATH, JSON.stringify(jobs, null, 2), "utf-8");
}

export function normalizeStatus(input) {
  const raw = String(input || "").trim().toLowerCase();
  return STATUS_ALIASES[raw] || raw;
}

export function canTransition(from, to, { force = false } = {}) {
  if (force) return true;
  if (from === to) return true;
  const allowed = VALID_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

export function transitionJob(jobs, jobId, newStatusInput, options = {}) {
  const newStatus = normalizeStatus(newStatusInput);
  if (!STATUSES.includes(newStatus)) {
    throw new Error(`无效状态 "${newStatusInput}"。可用：${STATUSES.join(", ")}`);
  }

  const job = jobs[jobId];
  if (!job) throw new Error(`Job "${jobId}" not found.`);

  const current = job.status || "discovered";
  const { force = false, note = null } = options;

  if (!canTransition(current, newStatus, { force })) {
    const allowed = VALID_TRANSITIONS[current] || [];
    throw new Error(
      `无效流转：${current} → ${newStatus}\n允许：${allowed.join(", ") || "(终态)"}${force ? "" : "\n加 --force 可强制"}`
    );
  }

  const now = new Date().toISOString();
  const prev = current;
  job.status = newStatus;
  job.last_updated = now;
  if (!job.logs) job.logs = [];

  if (newStatus === "greeted" && !job.greeted_date) job.greeted_date = now.split("T")[0];
  if ((newStatus === "applied" || newStatus === "greeted") && !job.applied_date) {
    job.applied_date = now.split("T")[0];
  }

  const logNote =
    note ||
    (prev === newStatus ? `note: stay ${newStatus}` : `status: ${prev} → ${newStatus}`);
  job.logs.push({ date: now, note: logNote });

  return { job, prev, newStatus, now };
}

export function appendJobLog(jobs, jobId, note) {
  const job = jobs[jobId];
  if (!job) throw new Error(`Job "${jobId}" not found.`);
  const now = new Date().toISOString();
  job.logs = job.logs || [];
  job.logs.push({ date: now, note });
  job.last_updated = now;
  return job;
}

export function authIcon(score) {
  if (score > 70) return "🟢";
  if (score >= 40) return "🟡";
  return "🔴";
}

export function formatJobLine(job) {
  const status = job.status || "discovered";
  return `[${status.padEnd(10)}] ${authIcon(job.authenticity_score || 0)} ${job.match_score || 0}% | ${job.title} @ ${job.company}`;
}

export function listJobs(jobs, filter) {
  let entries = Object.values(jobs);
  if (filter === "active") {
    entries = entries.filter((j) => ACTIVE_STATUSES.includes(j.status));
  } else if (filter) {
    const f = normalizeStatus(filter);
    entries = entries.filter((j) => j.status === f);
  }
  return entries.sort((a, b) => (b.match_score || 0) - (a.match_score || 0));
}

export function buildNextActions(jobs, { variant = null, limit = 15 } = {}) {
  const items = [];

  for (const job of Object.values(jobs)) {
    if (variant && job.variant !== variant) continue;
    const status = job.status || "discovered";
    let action = null;
    let priority = 0;

    if (status === "discovered" && (job.match_score || 0) >= 50) {
      action = "shortlist → customize-resume → greet";
      priority = 30;
    } else if (status === "saved") {
      action = "customize-resume → greet → track greeted";
      priority = 50;
    } else if (status === "greeted") {
      action = "等 HR 回复；有回复 → track screening";
      priority = 40;
    } else if (status === "applied" || status === "screening") {
      action = "跟进消息 / 约面";
      priority = 35;
    } else if (status === "interview") {
      action = "准备面试 / 复盘";
      priority = 60;
    }

    if (action) {
      items.push({ job, action, priority, status });
    }
  }

  return items.sort((a, b) => b.priority - a.priority || (b.job.match_score || 0) - (a.job.match_score || 0)).slice(0, limit);
}

export function validateJobs(jobs) {
  const issues = [];

  for (const job of Object.values(jobs)) {
    const id = job.id;
    const status = job.status || "discovered";

    if (!STATUSES.includes(status)) {
      issues.push({ level: "error", id, message: `未知状态: ${status}` });
    }

    if (!job.last_updated && status !== "discovered") {
      issues.push({ level: "warn", id, message: "非 discovered 但缺少 last_updated" });
    }

    if (status === "greeted" && !job.greeted_date && !job.applied_date) {
      issues.push({ level: "warn", id, message: "greeted 但无 greeted_date/applied_date" });
    }

    if (["greeted", "applied", "screening", "interview"].includes(status) && !job.logs?.length) {
      issues.push({ level: "warn", id, message: `${status} 但无 logs 记录` });
    }

    const updated = job.last_updated ? new Date(job.last_updated).getTime() : 0;
    if (status === "greeted" && updated && Date.now() - updated > 7 * 86400000) {
      issues.push({
        level: "info",
        id,
        message: "打招呼超过 7 天无更新，考虑 follow-up 或 rejected",
      });
    }
  }

  const dupCheck = new Map();
  for (const job of Object.values(jobs)) {
    const key = `${job.company}::${job.title}`;
    if (dupCheck.has(key)) {
      issues.push({
        level: "info",
        id: job.id,
        message: `可能与 ${dupCheck.get(key)} 重复`,
      });
    } else {
      dupCheck.set(key, job.id);
    }
  }

  return issues;
}

export function batchTransition(jobs, jobIds, newStatus, options = {}) {
  const results = [];
  for (const id of jobIds) {
    try {
      const r = transitionJob(jobs, id, newStatus, options);
      results.push({ id, ok: true, ...r });
    } catch (e) {
      results.push({ id, ok: false, error: e.message });
    }
  }
  return results;
}
