/**
 * _scout-state.js — Scout 长期记忆（db/scout-state.json）
 *
 * 存：偏好、上次运行摘要、审批记录。
 * 所有函数接受可选 path，便于测试注入临时文件。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");
export const DEFAULT_STATE_PATH = path.join(ROOT, "db", "scout-state.json");
export const CACHE_PATH = path.join(ROOT, "db", "job_cache.json");

export function defaultState() {
  return { version: 1, preferences: {}, lastRun: null, approvals: [], updatedAt: null };
}

export function loadState(statePath = DEFAULT_STATE_PATH) {
  try {
    const s = JSON.parse(fs.readFileSync(statePath, "utf-8"));
    return {
      ...defaultState(),
      ...s,
      preferences: s.preferences || {},
      approvals: Array.isArray(s.approvals) ? s.approvals : [],
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state, statePath = DEFAULT_STATE_PATH) {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf-8");
  return state;
}

export function setPreference(state, key, value) {
  state.preferences = state.preferences || {};
  state.preferences[key] = value;
  return state;
}

export function recordRun(state, { goal, steps = [] } = {}) {
  const toolSteps = steps.filter((s) => s && s.kind === "tool");
  state.lastRun = {
    at: new Date().toISOString(),
    goal: goal || "",
    toolsUsed: [...new Set(toolSteps.map((s) => s.name))],
    stepCount: toolSteps.length,
  };
  return state;
}

export function recordApprovals(state, steps = []) {
  state.approvals = state.approvals || [];
  for (const s of steps) {
    if (!s || s.kind !== "tool") continue;
    state.approvals.push({ at: new Date().toISOString(), tool: s.name, approved: !!s.approved });
  }
  if (state.approvals.length > 100) state.approvals = state.approvals.slice(-100);
  return state;
}

export function loadJobCache(cachePath = CACHE_PATH) {
  try {
    return JSON.parse(fs.readFileSync(cachePath, "utf-8"));
  } catch {
    return {};
  }
}
