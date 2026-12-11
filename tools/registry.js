/**
 * tools/registry.js — Scout 工具注册表
 *
 * 每个工具：{ effect, description, input, buildArgs | execute, timeoutMs? }
 *   effect ∈ read | write | destructive
 *   buildArgs(input) → { script, args }  →  spawn 现有 CLI + --json
 *   或 execute(input) → 结果（进程内实现，如 cdp_status）
 *
 * 契约见 SCOUT.md 第 3 节。
 */

import { runCliJson } from "./_run.js";
import { isCdpUp, CDP_URL } from "../scripts/_cdp-status.js";
import { buildFollowups, buildWeeklyRecap, buildFollowupDraft } from "../scripts/_recap.js";
import {
  loadState,
  saveState,
  setPreference,
  loadJobCache,
} from "../scripts/_scout-state.js";

export const TOOLS = {
  search_jobs: {
    effect: "read",
    description: "按变体搜索 Boss 岗位、入库并评分（驱动 CDP，执行前需确认）",
    input: {
      variant: "string",
      withJd: "boolean?",
      jdLimit: "number?",
      pages: "number?",
      maxQueries: "number?",
    },
    timeoutMs: 300000,
    buildArgs(i) {
      const a = [String(i.variant)];
      if (i.withJd) a.push("--with-jd");
      if (i.jdLimit != null) a.push("--jd-limit", String(i.jdLimit));
      if (i.pages != null) a.push("--pages", String(i.pages));
      if (i.maxQueries != null) a.push("--max-queries", String(i.maxQueries));
      return { script: "boss-api-search.ts", args: a };
    },
  },

  shortlist: {
    effect: "read",
    description: "可投短名单（匹配/真实度/活跃度/JD质量）",
    input: {
      variant: "string",
      limit: "number?",
      includeOk: "boolean?",
      minMatch: "number?",
      minAuth: "number?",
      minActivity: "number?",
      minJdQuality: "number?",
    },
    buildArgs(i) {
      const a = [String(i.variant)];
      if (i.limit != null) a.push("--limit", String(i.limit));
      if (i.includeOk) a.push("--include-ok");
      if (i.minMatch != null) a.push("--min-match", String(i.minMatch));
      if (i.minAuth != null) a.push("--min-auth", String(i.minAuth));
      if (i.minActivity != null) a.push("--min-activity", String(i.minActivity));
      if (i.minJdQuality != null) a.push("--min-jd-quality", String(i.minJdQuality));
      return { script: "shortlist.ts", args: a };
    },
  },

  track_status: {
    effect: "write",
    description: "改岗位状态（id 或序号 + 新状态）",
    input: { ref: "string", status: "string", note: "string?", force: "boolean?" },
    buildArgs(i) {
      const a = [String(i.ref), String(i.status)];
      if (i.note) a.push("--note", String(i.note));
      if (i.force) a.push("--force");
      return { script: "track-application.ts", args: a };
    },
  },

  next_actions: {
    effect: "read",
    description: "按优先级列出待跟进动作",
    input: { variant: "string?" },
    buildArgs(i) {
      const a = ["next"];
      if (i.variant) a.push(String(i.variant));
      return { script: "track-application.ts", args: a };
    },
  },

  list_jobs: {
    effect: "read",
    description: "列出岗位（可按 active/greeted/saved 等状态过滤）",
    input: { filter: "string?" },
    buildArgs(i) {
      const a = ["list"];
      if (i.filter) a.push(String(i.filter));
      return { script: "track-application.ts", args: a };
    },
  },

  validate_jobs: {
    effect: "read",
    description: "检查 cache / 状态异常",
    input: {},
    buildArgs() {
      return { script: "track-application.ts", args: ["validate"] };
    },
  },

  kanban: {
    effect: "read",
    description: "各状态岗位数量概览",
    input: {},
    buildArgs() {
      return { script: "track-application.ts", args: ["kanban"] };
    },
  },

  cdp_status: {
    effect: "read",
    description: "检查 Chrome CDP 是否在线（127.0.0.1:9222）",
    input: {},
    async execute() {
      const s = await isCdpUp(1000);
      return { up: s.up, browser: s.browser, url: CDP_URL };
    },
  },

  followups: {
    effect: "read",
    description: "列出需要跟进的岗位（久未更新）",
    input: { greetedDays: "number?" },
    async execute(i) {
      const items = buildFollowups(loadJobCache(), { greetedDays: i?.greetedDays ?? 7 });
      return { count: items.length, items };
    },
  },

  followup_drafts: {
    effect: "read",
    description: "为待跟进岗位生成跟进话术草稿（规则版，只含已核实事实）",
    input: { greetedDays: "number?" },
    async execute(i) {
      const cache = loadJobCache();
      const items = buildFollowups(cache, { greetedDays: i?.greetedDays ?? 7 });
      const byId = new Map(Object.values(cache).map((j) => [j.id, j]));
      const drafts = items.map((f) => ({
        ...f,
        draft: buildFollowupDraft(byId.get(f.jobId) || {}, {}),
      }));
      return { count: drafts.length, items: drafts };
    },
  },

  weekly_recap: {
    effect: "read",
    description: "近 7 天周报（新增/打招呼/待跟进/面试/offer 统计）",
    input: {},
    async execute() {
      return buildWeeklyRecap(loadJobCache(), {});
    },
  },

  recall_state: {
    effect: "read",
    description: "读取 Scout 记忆（偏好、上次运行、最近审批）",
    input: {},
    async execute() {
      const s = loadState();
      return {
        preferences: s.preferences,
        lastRun: s.lastRun,
        approvals: s.approvals.slice(-10),
      };
    },
  },

  set_preference: {
    effect: "write",
    description: "记住一条用户偏好（key/value）",
    input: { key: "string", value: "string" },
    async execute(i) {
      const s = loadState();
      setPreference(s, i.key, i.value);
      saveState(s);
      return { ok: true, preferences: s.preferences };
    },
  },

  draft_greeting: {
    effect: "read",
    description: "生成打招呼话术草稿（只生成，绝不发送）",
    input: {
      variant: "string",
      jobId: "string?",
      limit: "number?",
      style: "string?",
      includeOk: "boolean?",
    },
    buildArgs(i) {
      const a = [String(i.variant)];
      if (i.jobId) a.push(String(i.jobId));
      if (i.limit != null) a.push("--limit", String(i.limit));
      if (i.style) a.push("--style", String(i.style));
      if (i.includeOk) a.push("--include-ok");
      return { script: "greet.ts", args: a };
    },
  },

  customize_resume: {
    effect: "read",
    description: "岗位向简历定制建议（摘要/bullet 重排/checklist，可选 PDF）",
    input: {
      variant: "string",
      jobId: "string?",
      limit: "number?",
      pdf: "boolean?",
      lang: "string?",
      template: "string?",
    },
    buildArgs(i) {
      const a = [String(i.variant)];
      if (i.jobId) a.push(String(i.jobId));
      if (i.limit != null) a.push("--limit", String(i.limit));
      if (i.pdf) a.push("--pdf");
      if (i.lang) a.push("--lang", String(i.lang));
      if (i.template) a.push("--template", String(i.template));
      return { script: "customize-resume.ts", args: a };
    },
  },
};

// 仍待补 --json：render_pdf、resync_cookie、clean_cache

/** 工具清单（给 LLM / 用户看） */
export function listTools() {
  return Object.entries(TOOLS).map(([name, t]) => ({
    name,
    effect: t.effect,
    description: t.description,
    input: t.input || {},
  }));
}

/** 按名调用工具 */
export async function runTool(name, input = {}) {
  const t = TOOLS[name];
  if (!t) {
    throw new Error(`未知工具: ${name}（可用: ${Object.keys(TOOLS).join(", ")}）`);
  }
  if (t.execute) return t.execute(input);
  const { script, args } = t.buildArgs(input);
  return runCliJson(script, args, { timeoutMs: t.timeoutMs });
}
