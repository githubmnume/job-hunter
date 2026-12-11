/**
 * _platform.test.js — Unit tests for shared platform layer
 *
 * Run: npm test
 *   or: node --test scripts/_platform.test.js
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import os from "os";

import {
  RateLimiter,
  pickUserAgent,
  parseSalary,
  PlatformAdapter,
} from "./_platform.js";

// ── Helpers ────────────────────────────────────────────────────────

let tempDir;
const originalHome = process.env.HOME;

let testCounter = 0;
beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "platform-test-"));
  // Add a unique subdir for this specific test to avoid parallel-test contamination
  const sub = path.join(tempDir, "test-" + (testCounter++) + "-" + Math.random().toString(36).slice(2, 8));
  fs.mkdirSync(sub, { recursive: true });
  tempDir = sub;
  process.env.HOME = tempDir;
});

afterEach(() => {
  if (fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  process.env.HOME = originalHome;
});

// ── pickUserAgent ──────────────────────────────────────────────────

describe("pickUserAgent", () => {
  test("returns a non-empty string", () => {
    const ua = pickUserAgent();
    assert.ok(typeof ua === "string");
    assert.ok(ua.length > 20);
  });

  test("contains Mozilla/5.0 prefix", () => {
    const ua = pickUserAgent();
    assert.ok(ua.startsWith("Mozilla/5.0"));
  });

  test("distributes across pool (statistical)", () => {
    const seen = new Set();
    for (let i = 0; i < 50; i++) seen.add(pickUserAgent());
    assert.ok(seen.size >= 2, `Expected >=2 unique UAs, got ${seen.size}`);
  });
});

// ── parseSalary ────────────────────────────────────────────────────

describe("parseSalary", () => {
  test("parses '30-50K'", () => {
    assert.deepEqual(parseSalary("30-50K"), { min: 30000, max: 50000 });
  });

  test("parses '15-25K·15薪'", () => {
    assert.deepEqual(parseSalary("15-25K·15薪"), { min: 15000, max: 25000 });
  });

  test("parses '1.5-3万'", () => {
    assert.deepEqual(parseSalary("1.5-3万"), { min: 15000, max: 30000 });
  });

  test("parses '100-200K'", () => {
    assert.deepEqual(parseSalary("100-200K"), { min: 100000, max: 200000 });
  });

  test("handles '~' separator", () => {
    assert.deepEqual(parseSalary("20~30K"), { min: 20000, max: 30000 });
  });

  test("handles Chinese 至 separator", () => {
    assert.deepEqual(parseSalary("20至30K"), { min: 20000, max: 30000 });
  });

  test("returns 0/0 for empty input", () => {
    assert.deepEqual(parseSalary(""), { min: 0, max: 0 });
  });

  test("returns 0/0 for null input", () => {
    assert.deepEqual(parseSalary(null), { min: 0, max: 0 });
  });

  test("returns 0/0 for unparseable text", () => {
    assert.deepEqual(parseSalary("薪资面议"), { min: 0, max: 0 });
  });

  test("returns 0/0 for malformed range", () => {
    assert.deepEqual(parseSalary("K-K"), { min: 0, max: 0 });
  });

  test("handles lowercase k", () => {
    assert.deepEqual(parseSalary("20-30k"), { min: 20000, max: 30000 });
  });
});

// ── RateLimiter ────────────────────────────────────────────────────

describe("RateLimiter", () => {
  test("starts with full quota", () => {
    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 5, baseDir: tempDir });
    assert.equal(r.status().remaining, 5);
    assert.equal(r.status().todayCount, 0);
  });

  test("decrements on each wait()", async () => {
    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 3, baseDir: tempDir });
    await r.wait();
    assert.equal(r.status().todayCount, 1);
    await r.wait();
    assert.equal(r.status().todayCount, 2);
    await r.wait();
    assert.equal(r.status().todayCount, 3);
  });

  test("throws when daily limit reached", async () => {
    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 2, baseDir: tempDir });
    await r.wait();
    await r.wait();
    await assert.rejects(r.wait(), /Daily limit reached/);
  });

  test("respects minIntervalMs between calls", async () => {
    const r = new RateLimiter({ minIntervalMs: 200, dailyLimit: 5, baseDir: tempDir });
    const start = Date.now();
    await r.wait();
    await r.wait();
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 150, `Expected >=150ms, got ${elapsed}ms`);
  });

  test("reset() clears todayCount", async () => {
    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 2, baseDir: tempDir });
    await r.wait();
    await r.wait();
    r.reset();
    assert.equal(r.status().todayCount, 0);
  });

  test("persists state to disk", async () => {
    const r1 = new RateLimiter({ minIntervalMs: 0, dailyLimit: 5, baseDir: tempDir });
    await r1.wait();
    await r1.wait();
    const r2 = new RateLimiter({ minIntervalMs: 0, dailyLimit: 5, baseDir: tempDir });
    assert.equal(r2.status().todayCount, 2);
  });

  test("resets count when date changes", () => {
    const stateFile = path.join(tempDir, "db", ".rate_state.json");
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const yesterday = new Date(Date.now() - 86400000).toISOString().split("T")[0];
    fs.writeFileSync(stateFile, JSON.stringify({
      date: yesterday,
      count: 999,
      lastCall: 0,
    }), "utf-8");

    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 5, baseDir: tempDir });
    assert.equal(r.status().todayCount, 0);
  });

  test("concurrent calls are serialized", async () => {
    const r = new RateLimiter({ minIntervalMs: 0, dailyLimit: 10, baseDir: tempDir });
    await Promise.all([r.wait(), r.wait(), r.wait()]);
    assert.equal(r.status().todayCount, 3);
  });
});

// ── PlatformAdapter ────────────────────────────────────────────────

describe("PlatformAdapter", () => {
  test("constructs with name and config", () => {
    const a = new PlatformAdapter("test", { foo: 1 }, tempDir);
    assert.equal(a.name, "test");
    assert.equal(a.config.foo, 1);
  });

  test("sessionPath is per-platform", () => {
    const a1 = new PlatformAdapter("boss", {}, tempDir);
    const a2 = new PlatformAdapter("liepin", {}, tempDir);
    assert.ok(a1.sessionPath.endsWith("boss_session"));
    assert.ok(a2.sessionPath.endsWith("liepin_session"));
    assert.notEqual(a1.sessionPath, a2.sessionPath);
  });

  test("loadSession returns undefined when no session", async () => {
    const a = new PlatformAdapter("nonexistent-" + Date.now(), {}, tempDir);
    const result = await a.loadSession({});
    assert.equal(result, undefined);
  });

  test("loadSession reads existing session file", async () => {
    const a = new PlatformAdapter("test-load-" + Date.now(), {}, tempDir);
    fs.mkdirSync(path.dirname(a.sessionPath), { recursive: true });
    const state = { cookies: [{ name: "x", value: "y" }] };
    fs.writeFileSync(a.sessionPath, JSON.stringify(state), "utf-8");

    const result = await a.loadSession({});
    assert.deepEqual(result, state);
  });

  test("loadSession handles corrupted file gracefully", async () => {
    const a = new PlatformAdapter("test-corrupt-" + Date.now(), {}, tempDir);
    fs.mkdirSync(path.dirname(a.sessionPath), { recursive: true });
    fs.writeFileSync(a.sessionPath, "not json{{{", "utf-8");

    const result = await a.loadSession({});
    assert.equal(result, undefined);
  });

  test("saveSession writes context storageState", async () => {
    const a = new PlatformAdapter("test-save-" + Date.now(), {}, tempDir);
    const mockContext = {
      storageState: async () => ({
        cookies: [{ name: "auth", value: "token" }],
        origins: [],
      }),
    };
    await a.saveSession(mockContext);
    const saved = JSON.parse(fs.readFileSync(a.sessionPath, "utf-8"));
    assert.equal(saved.cookies[0].name, "auth");
  });

  test("default healthCheck returns healthy", async () => {
    const a = new PlatformAdapter("test-health-" + Date.now(), {}, tempDir);
    const result = await a.healthCheck({});
    assert.deepEqual(result, { healthy: true });
  });
});

// ── hard filters ───────────────────────────────────────────────────

import { checkHardFilter, getHardFilterDealbreakers, getHardFilterSalaryMin } from "./_hard-filters.js";
import { needsDetailJd } from "./_boss-jd-fetch.js";
import { buildResumeCustomizePlan, applyResumeOverlay } from "./_resume-customize.js";
import { transitionJob, normalizeStatus, canTransition } from "./_track.js";
import { assertKnownFlags, buildShortlistJson } from "./_shortlist-lib.js";
import { isIndexRef, resolveJobRef } from "./_last-list.js";
import { isCdpUp, findChromeBin } from "./_cdp-status.js";
import { listTools, TOOLS } from "../tools/registry.js";
import { schemaFromInput, buildToolSpecs, runAgent } from "./_scout-loop.js";
import { loadLlmConfig, createChatFn, parseDotEnv } from "./_scout-llm.js";
import { buildFollowups, buildWeeklyRecap, buildFollowupDraft, buildFollowupPolishPrompt } from "./_recap.js";
import { loadState, saveState, recordRun, recordApprovals, setPreference } from "./_scout-state.js";
import { buildGreetingJson, buildCustomizeJson } from "./_json-builders.js";
import { proofForJob, truncateSentence, firstSentence } from "./_greeting.js";
import { buildPolishPrompt, extractJson, validatePolished, polishGreeting } from "./_greeting-llm.js";

describe("checkHardFilter", () => {
  const variantDef = { hard_filter_salary_min: 25000 };

  test("rejects low salary", () => {
    const r = checkHardFilter(
      { title: "技术经理", company: "测试公司", salary_max: 20000 },
      variantDef
    );
    assert.equal(r.ok, false);
    assert.ok(r.reasons.some((x) => x.startsWith("salary_below_min")));
  });

  test("passes salary at 25K threshold", () => {
    const r = checkHardFilter(
      { title: "技术经理", company: "测试公司", salary_max: 25000 },
      variantDef
    );
    assert.equal(r.ok, true);
  });

  test("passes salary between 25K and screening expectation", () => {
    const r = checkHardFilter(
      { title: "技术经理", company: "测试公司", salary_max: 30000 },
      variantDef
    );
    assert.equal(r.ok, true);
  });

  test("keeps face-to-face salary (max=0)", () => {
    const r = checkHardFilter(
      { title: "技术经理", company: "测试公司", salaryDesc: "薪资面议" },
      variantDef
    );
    assert.equal(r.ok, true);
  });

  test("rejects dealbreaker in title", () => {
    const r = checkHardFilter(
      { title: "iOS开发经理", company: "测试公司", salary_max: 40000 },
      variantDef
    );
    assert.equal(r.ok, false);
    assert.ok(r.reasons.some((x) => x.startsWith("dealbreaker:ios")));
  });

  test("skips work schedule dealbreakers at list stage", () => {
    const dbs = getHardFilterDealbreakers();
    assert.ok(!dbs.includes("996"));
    assert.ok(!dbs.includes("单休"));
  });
});

describe("needsDetailJd cooldown", () => {
  test("respects jd_skip", () => {
    assert.equal(needsDetailJd({ jd_skip: true, jd_fetch_attempts: 0 }), false);
  });

  test("6h cooldown after 1 failure", () => {
    const job = {
      jd_fetch_attempts: 1,
      last_jd_fetch_attempt: new Date().toISOString(),
    };
    assert.equal(needsDetailJd(job), false);
  });

  test("allows retry after cooldown elapsed", () => {
    const job = {
      jd_fetch_attempts: 1,
      last_jd_fetch_attempt: new Date(Date.now() - 7 * 3600000).toISOString(),
    };
    assert.equal(needsDetailJd(job), true);
  });
});

describe("track status machine", () => {
  test("normalize greeted alias", () => {
    assert.equal(normalizeStatus("greeted"), "greeted");
    assert.equal(normalizeStatus("打招呼"), "greeted");
  });

  test("saved → greeted allowed", () => {
    assert.equal(canTransition("saved", "greeted"), true);
  });

  test("transition sets greeted_date", () => {
    const jobs = {
      "boss-test": {
        id: "boss-test",
        title: "TL",
        company: "Co",
        status: "saved",
        logs: [],
      },
    };
    transitionJob(jobs, "boss-test", "greeted", { note: "test" });
    assert.equal(jobs["boss-test"].status, "greeted");
    assert.ok(jobs["boss-test"].greeted_date);
  });
});

describe("resume customize", () => {
  const resume = {
    meta: { summary_zh: "原版摘要", summary_en: "Original" },
    basics: { zh: { years: 13 } },
    sections: [
      {
        id: "work-test",
        type: "work",
        zh: {
          company: "测试公司",
          bullets: ["负责仓储系统", "主导 Core HR/Payroll 领域建设", "推动 AI 单测实践"],
        },
        en: { bullets: ["warehouse", "Core HR", "AI tests"] },
      },
    ],
  };

  const job = {
    id: "boss-test",
    title: "技术总监",
    company: "测试科技",
    jd_text: "Core HR Payroll 团队管理 Java 微服务",
    match_score: 80,
  };

  const screening = {
    apply_advice: {
      resume_highlight: ["Core HR/Payroll 交付", "团队管理"],
      resume_downplay: ["仓储"],
    },
    match_points: [{ label: "Core HR" }],
    job_focus: { top_capabilities: ["团队管理", "架构设计"] },
  };

  test("builds plan with tailored summary", () => {
    const plan = buildResumeCustomizePlan(job, resume, { zh: { summary: "原版摘要" } }, screening);
    assert.ok(plan.summary.suggested.includes("技术总监"));
    assert.ok(plan.checklist.length >= 3);
    assert.ok(plan.overlay.summary_zh);
  });

  test("applyResumeOverlay reorders bullets", () => {
    const plan = buildResumeCustomizePlan(job, resume, { zh: { summary: "原版摘要" } }, screening);
    const customized = applyResumeOverlay(resume, plan.overlay);
    const first = customized.sections[0].zh.bullets[0];
    assert.ok(/Core HR|AI/.test(first));
    assert.notEqual(first, "负责仓储系统");
  });
});

describe("assertKnownFlags", () => {
  test("passes known base flags", () => {
    assert.doesNotThrow(() =>
      assertKnownFlags(["--limit", "5", "--include-ok", "tech-manager"])
    );
  });

  test("passes extra flags when declared", () => {
    assert.doesNotThrow(() => assertKnownFlags(["--style", "short"], ["--style"]));
  });

  test("throws on unknown flag (typo)", () => {
    assert.throws(() => assertKnownFlags(["--limt", "5"]), /未知参数.*--limt/);
  });

  test("ignores non-flag positionals", () => {
    assert.doesNotThrow(() => assertKnownFlags(["tech-manager", "boss-xxx"]));
  });
});

describe("index ref", () => {
  test("isIndexRef detects pure digits", () => {
    assert.equal(isIndexRef("1"), true);
    assert.equal(isIndexRef("12"), true);
    assert.equal(isIndexRef("boss-xxx"), false);
    assert.equal(isIndexRef("1a"), false);
    assert.equal(isIndexRef(""), false);
  });

  test("resolveJobRef passes through real ids", () => {
    assert.equal(resolveJobRef("boss-abc123"), "boss-abc123");
  });
});

describe("cdp status", () => {
  test("isCdpUp resolves to object without throwing", async () => {
    const r = await isCdpUp(300);
    assert.equal(typeof r.up, "boolean");
    assert.ok(r.browser === null || typeof r.browser === "string");
  });

  test("findChromeBin returns path or null", () => {
    const bin = findChromeBin();
    assert.ok(bin === null || typeof bin === "string");
  });
});

describe("buildShortlistJson", () => {
  const job = {
    id: "boss-1",
    title: "技术总监",
    company: "测试公司",
    match_score: 88,
    hiring_activity_score: 70,
    hiring_status_label: "高度活跃",
    jd_quality_score: 80,
    jd_quality_grade: "优",
    authenticity_score: 100,
    salary_min: 30000,
    salary_max: 50000,
    url: "https://www.zhipin.com/job_detail/boss-1.html",
    screening: { conclusion: "值得重点投" },
  };

  test("shape matches tool contract", () => {
    const r = buildShortlistJson("tech-manager", [job], { minMatch: 50, includeOk: false }, ["/x.md"]);
    assert.equal(r.variant, "tech-manager");
    assert.equal(r.count, 1);
    assert.deepEqual(r.filters, {
      includeOk: false,
      minMatch: 50,
      minAuth: undefined,
      minActivity: undefined,
      minJdQuality: undefined,
    });
    assert.deepEqual(r.files, ["/x.md"]);
    const it = r.items[0];
    assert.equal(it.rank, 1);
    assert.equal(it.id, "boss-1");
    assert.equal(it.conclusion, "值得重点投");
    assert.equal(it.matchScore, 88);
    assert.equal(it.activity, 70);
    assert.equal(it.jdQuality, 80);
    assert.equal(it.authenticity, 100);
    assert.deepEqual(it.salary, { min: 30000, max: 50000 });
    assert.equal(it.url, "https://www.zhipin.com/job_detail/boss-1.html");
  });

  test("empty list yields count 0", () => {
    const r = buildShortlistJson("architect", [], {});
    assert.equal(r.count, 0);
    assert.deepEqual(r.items, []);
  });
});

describe("scout tools registry", () => {
  test("every tool has name/effect/description", () => {
    const tools = listTools();
    assert.ok(tools.length >= 11);
    for (const t of tools) {
      assert.equal(typeof t.name, "string");
      assert.ok(["read", "write", "destructive"].includes(t.effect), `bad effect: ${t.effect}`);
      assert.equal(typeof t.description, "string");
      assert.equal(typeof t.input, "object");
    }
  });

  test("effects correct", () => {
    assert.equal(TOOLS.shortlist.effect, "read");
    assert.equal(TOOLS.search_jobs.effect, "read");
    assert.equal(TOOLS.track_status.effect, "write");
    assert.equal(TOOLS.cdp_status.effect, "read");
    assert.equal(TOOLS.followups.effect, "read");
    assert.equal(TOOLS.weekly_recap.effect, "read");
    assert.equal(TOOLS.recall_state.effect, "read");
    assert.equal(TOOLS.set_preference.effect, "write");
    assert.equal(TOOLS.draft_greeting.effect, "read");
    assert.equal(TOOLS.customize_resume.effect, "read");
  });

  test("shortlist buildArgs maps flags", () => {
    const { script, args } = TOOLS.shortlist.buildArgs({
      variant: "tech-manager",
      limit: 5,
      includeOk: true,
      minMatch: 60,
    });
    assert.equal(script, "shortlist.ts");
    assert.deepEqual(args, ["tech-manager", "--limit", "5", "--include-ok", "--min-match", "60"]);
  });

  test("search_jobs buildArgs with jd", () => {
    const { args } = TOOLS.search_jobs.buildArgs({
      variant: "ai-engineer",
      withJd: true,
      jdLimit: 15,
      pages: 5,
      maxQueries: 3,
    });
    assert.deepEqual(args, ["ai-engineer", "--with-jd", "--jd-limit", "15", "--pages", "5", "--max-queries", "3"]);
  });

  test("track_status buildArgs with note", () => {
    const { args } = TOOLS.track_status.buildArgs({ ref: "1", status: "greeted", note: "hi" });
    assert.deepEqual(args, ["1", "greeted", "--note", "hi"]);
  });

  test("next_actions buildArgs optional variant", () => {
    assert.deepEqual(TOOLS.next_actions.buildArgs({}).args, ["next"]);
    assert.deepEqual(TOOLS.next_actions.buildArgs({ variant: "tech-manager" }).args, ["next", "tech-manager"]);
  });
});

describe("scout loop", () => {
  test("schemaFromInput marks required", () => {
    const s = schemaFromInput({ a: "string", b: "number?" });
    assert.deepEqual(s, {
      type: "object",
      properties: { a: { type: "string" }, b: { type: "number" } },
      required: ["a"],
    });
  });

  test("buildToolSpecs wraps listTools shape", () => {
    const specs = buildToolSpecs([
      { name: "shortlist", effect: "read", description: "d", input: { variant: "string" } },
    ]);
    assert.equal(specs[0].type, "function");
    assert.equal(specs[0].function.name, "shortlist");
    assert.deepEqual(specs[0].function.parameters.required, ["variant"]);
  });

  const fakeTools = [{ name: "shortlist", effect: "read", description: "", input: {} }];

  test("runAgent executes a tool call then finalizes", async () => {
    let n = 0;
    const chat = async () => {
      n++;
      if (n === 1) {
        return {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "c1", type: "function", function: { name: "shortlist", arguments: '{"variant":"tech-manager"}' } },
          ],
        };
      }
      return { role: "assistant", content: "完成，短名单 3 条" };
    };
    let executed = null;
    const executeTool = async (name, input) => {
      executed = { name, input };
      return { count: 3 };
    };
    const res = await runAgent({ userMessage: "hi", tools: fakeTools, chat, executeTool });
    assert.equal(res.final, "完成，短名单 3 条");
    assert.equal(res.steps.length, 1);
    assert.equal(res.steps[0].name, "shortlist");
    assert.deepEqual(executed, { name: "shortlist", input: { variant: "tech-manager" } });
    // tool result 回灌进 messages
    const toolMsg = res.messages.find((m) => m.role === "tool");
    assert.ok(toolMsg && toolMsg.content.includes("3"));
  });

  test("runAgent denies when approve returns false (no execution)", async () => {
    let n = 0;
    const chat = async () => {
      n++;
      if (n === 1) {
        return {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "c1", type: "function", function: { name: "track_status", arguments: '{"ref":"1","status":"greeted"}' } },
          ],
        };
      }
      return { role: "assistant", content: "好的，未执行" };
    };
    let executed = false;
    const executeTool = async () => {
      executed = true;
      return { ok: true };
    };
    const approve = async () => false;
    const res = await runAgent({
      userMessage: "标记1已打招呼",
      tools: [{ name: "track_status", effect: "write", description: "", input: {} }],
      chat,
      executeTool,
      approve,
    });
    assert.equal(executed, false);
    assert.equal(res.steps[0].approved, false);
    assert.equal(res.steps[0].result.error, "needs approval / denied");
  });
});

describe("scout llm config", () => {
  test("defaults", () => {
    const c = loadLlmConfig({}, {});
    assert.equal(c.baseUrl, "https://api.openai.com/v1");
    assert.equal(c.model, "gpt-4o-mini");
    assert.equal(c.apiKey, "");
  });

  test("overrides + fallback key", () => {
    const c = loadLlmConfig({ SCOUT_LLM_API_KEY: "sk-x", SCOUT_LLM_BASE_URL: "https://api.deepseek.com/", SCOUT_LLM_MODEL: "deepseek-chat" }, {});
    assert.equal(c.apiKey, "sk-x");
    assert.equal(c.baseUrl, "https://api.deepseek.com");
    assert.equal(c.model, "deepseek-chat");
    assert.equal(loadLlmConfig({ DEEPSEEK_API_KEY: "sk-d" }, {}).apiKey, "sk-d");
  });

  test("parseDotEnv handles comments/quotes", () => {
    const m = parseDotEnv("# c\nA=1\nB=\"two\"\nC='x y'\nBADLINE\n");
    assert.equal(m.A, "1");
    assert.equal(m.B, "two");
    assert.equal(m.C, "x y");
  });

  test("env overrides .env, empty env ignored", () => {
    const c1 = loadLlmConfig(
      { OPENAI_API_KEY: "sk-shell" },
      { OPENAI_API_KEY: "sk-file", SCOUT_LLM_MODEL: "m2" }
    );
    assert.equal(c1.apiKey, "sk-shell");
    assert.equal(c1.model, "m2");
    const c2 = loadLlmConfig({ SCOUT_LLM_API_KEY: "" }, { OPENAI_API_KEY: "sk-file" });
    assert.equal(c2.apiKey, "sk-file");
  });

  test("createChatFn parses message with fake fetch", async () => {
    const fakeFetch = async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "你好", tool_calls: undefined } }] }),
    });
    const chat = createChatFn({ baseUrl: "https://x/v1", apiKey: "k", model: "m", fetchImpl: fakeFetch });
    const msg = await chat([{ role: "user", content: "hi" }], []);
    assert.equal(msg.role, "assistant");
    assert.equal(msg.content, "你好");
  });

  test("createChatFn throws without key", () => {
    assert.throws(() => createChatFn({ baseUrl: "https://x/v1", apiKey: "", model: "m" }), /缺少 LLM API key/);
  });
});

describe("recap", () => {
  const now = Date.parse("2026-07-12T00:00:00Z");
  const jobs = {
    a: { id: "a", title: "A", company: "Ca", status: "greeted", last_updated: "2026-07-01T00:00:00Z", first_seen: "2026-07-09T00:00:00Z" },
    b: { id: "b", title: "B", company: "Cb", status: "greeted", last_updated: "2026-07-11T00:00:00Z" },
    c: { id: "c", title: "C", company: "Cc", status: "interview", last_updated: "2026-06-20T00:00:00Z" },
    d: { id: "d", title: "D", company: "Cd", status: "saved", last_updated: "2026-07-01T00:00:00Z" },
  };

  test("followups selects stale greeted/interview only", () => {
    const f = buildFollowups(jobs, { now, greetedDays: 7 });
    const ids = f.map((x) => x.jobId);
    assert.ok(ids.includes("a"));
    assert.ok(ids.includes("c"));
    assert.ok(!ids.includes("b"));
    assert.ok(!ids.includes("d"));
    // 按拖延天数降序，c(22天) 在 a(11天) 前
    assert.equal(ids[0], "c");
  });

  test("weekly recap counts", () => {
    const r = buildWeeklyRecap(jobs, { now });
    assert.equal(r.total, 4);
    assert.equal(r.newThisWeek, 1);
    assert.equal(r.followupsDue, 2);
    assert.equal(r.interviews, 1);
  });

  test("followup draft per status, no fabrication", () => {
    const d1 = buildFollowupDraft(jobs.a, { now });
    assert.ok(d1.includes("A") && /\d+天前/.test(d1));
    assert.ok(!d1.includes("undefined"));
    const d2 = buildFollowupDraft(jobs.c, { now });
    assert.ok(d2.includes("面试"));
    assert.equal(buildFollowupDraft(jobs.d, { now }), null); // saved 不生成
  });

  test("followup polish prompt embeds draft facts", () => {
    const msgs = buildFollowupPolishPrompt(
      { company: "测试公司", title: "A", status: "greeted", reason: "greeted 已 11 天无更新" },
      { draft: "测试草稿内容" }
    );
    assert.ok(msgs[0].content.includes("不新增"));
    assert.ok(msgs[1].content.includes("测试草稿内容"));
  });
});

describe("scout state", () => {
  test("defaults when file missing", () => {
    const p = path.join(tempDir, "scout-state.json");
    const s = loadState(p);
    assert.deepEqual(s.preferences, {});
    assert.equal(s.lastRun, null);
    assert.deepEqual(s.approvals, []);
  });

  test("record run/approvals/prefs roundtrip", () => {
    const p = path.join(tempDir, "scout-state.json");
    const s = loadState(p);
    recordRun(s, {
      goal: "测试目标",
      steps: [
        { kind: "tool", name: "shortlist", approved: true },
        { kind: "tool", name: "shortlist", approved: true },
      ],
    });
    recordApprovals(s, [{ kind: "tool", name: "track_status", approved: false }]);
    setPreference(s, "variant", "tech-manager");
    saveState(s, p);

    const back = loadState(p);
    assert.equal(back.lastRun.goal, "测试目标");
    assert.deepEqual(back.lastRun.toolsUsed, ["shortlist"]);
    assert.equal(back.lastRun.stepCount, 2);
    assert.equal(back.approvals.length, 1);
    assert.equal(back.approvals[0].approved, false);
    assert.equal(back.preferences.variant, "tech-manager");
  });
});

describe("json builders", () => {
  test("buildGreetingJson", () => {
    const items = [
      { job: { id: "j1", company: "C", title: "T" }, g: { short: "s", standard: "st", bold: "b", en_short: "es", en_standard: "est" } },
    ];
    const r = buildGreetingJson("tech-manager", items, { style: "short" });
    assert.equal(r.count, 1);
    assert.equal(r.style, "short");
    assert.equal(r.items[0].jobId, "j1");
    assert.equal(r.items[0].short, "s");
    assert.ok(r.note.includes("人工"));
  });

  test("buildCustomizeJson", () => {
    const items = [
      {
        job: { id: "j1", company: "C", title: "T", resume_customize: { overlay_path: "/o.json" } },
        plan: { summary: { suggested: "SUM" }, checklist: ["a", "b"] },
      },
    ];
    const r = buildCustomizeJson("tech-manager", items);
    assert.equal(r.count, 1);
    assert.equal(r.items[0].summarySuggested, "SUM");
    assert.deepEqual(r.items[0].checklist, ["a", "b"]);
    assert.equal(r.items[0].overlayPath, "/o.json");
  });
});

describe("greeting proof", () => {
  const resume = {
    sections: [
      {
        type: "work",
        tags: ["tech-lead"],
        zh: { company: "测试信息技术集团有限公司", title: "研发经理 / 技术负责人", bullets: ["交付 X 系统，效率提升 30%"] },
      },
    ],
  };
  const vDef = { include_tags: ["tech-lead"] };

  test("prefers customize summary", () => {
    const job = { resume_customize: { summary_suggested: "定制摘要第一句。第二句。" } };
    const p = proofForJob(job, resume, vDef);
    assert.equal(p.source, "customize");
    assert.ok(p.text.startsWith("定制摘要"));
  });

  test("falls back to per-job screening highlight (longest)", () => {
    const job = {
      screening: {
        apply_advice: { resume_highlight: ["短标题", "主导核心系统架构设计，保障高并发与稳定性"] },
      },
    };
    const p = proofForJob(job, resume, vDef);
    assert.equal(p.source, "screening");
    assert.equal(p.text, "主导核心系统架构设计，保障高并发与稳定性");
  });

  test("falls back to resume static highlight", () => {
    const p = proofForJob({}, resume, vDef);
    assert.equal(p.source, "resume");
    assert.ok(p.text.includes("30%"));
  });

  test("truncateSentence cuts at punctuation, not mid-word", () => {
    const t = truncateSentence("负责建设，承担业务分析、领域建模与治理工作", 20);
    assert.equal(t, "负责建设，承担业务分析…");
  });

  test("firstSentence", () => {
    assert.equal(firstSentence("第一句。第二句", 100), "第一句。");
  });
});

describe("greeting llm polish", () => {
  const ctx = {
    title: "技术总监",
    company: "测试公司",
    angle: "技术团队与管理",
    hook: "复杂业务系统交付",
    keywords: ["Go", "微服务"],
    customizeSummary: "负责公司核心系统建设，承担领域规划与技术方案设计",
    highlights: ["主导高并发架构设计"],
    headline: "13 年研发经验",
  };

  test("buildPolishPrompt embeds facts", () => {
    const msgs = buildPolishPrompt(ctx);
    assert.equal(msgs[0].role, "system");
    assert.ok(msgs[0].content.includes("绝不编造"));
    assert.ok(msgs[1].content.includes("定制简历摘要"));
    assert.ok(msgs[1].content.includes("Go、微服务"));
  });

  test("extractJson tolerates fences", () => {
    const o = extractJson('好的，如下：\n```json\n{"short":"aaaa","standard":"bbbb","bold":"cccc"}\n```\n完');
    assert.deepEqual(o, { short: "aaaa", standard: "bbbb", bold: "cccc" });
    assert.equal(extractJson("没有json"), null);
  });

  test("validatePolished caps length and rejects junk", () => {
    const ok = validatePolished({
      short: "这是短文案超过十个字以上了",
      standard: "标准版文案内容若干字符足够",
      bold: "进攻版文案内容若干字符足够",
    });
    assert.ok(ok && ok.short.length <= 140);
    assert.equal(validatePolished({ short: "太短" }), null);
    assert.equal(validatePolished(null), null);
  });

  test("polishGreeting falls back to null on bad model output", async () => {
    const badChat = async () => ({ role: "assistant", content: "我不会输出json" });
    const r = await polishGreeting(ctx, { cfg: { apiKey: "k", baseUrl: "https://x", model: "m" }, chat: badChat, timeoutMs: 500 });
    assert.equal(r, null);
  });

  test("polishGreeting works with fake chat", async () => {
    const goodChat = async () => ({
      role: "assistant",
      content: '{"short":"一个足够长的短文案示例超过十字","standard":"一个足够长的标准版文案示例超过十字以上","bold":"一个足够长的进攻版文案示例超过十字以上"}',
    });
    const r = await polishGreeting(ctx, { cfg: { apiKey: "k", baseUrl: "https://x", model: "m" }, chat: goodChat, timeoutMs: 500 });
    assert.ok(r && r.short.includes("短文案"));
  });
});
