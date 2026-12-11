/**
 * tui.ts — job-hunter 单入口 TUI（@clack/prompts 箭头菜单）
 *
 * 菜单 → 调用已有脚本；另有「Scout 对话」进入 agent cockpit（会话+时间线+审批卡+状态栏）。
 * 运行：npm run ui
 *
 * 变体持久化：db/tui-state.json
 * 非交互（非 TTY）时直接提示，不崩。
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import {
  intro,
  outro,
  select,
  text,
  confirm,
  isCancel,
  cancel,
  log,
} from "@clack/prompts";
import { STATUSES, STATUS_LABELS } from "./_track.js";
import {
  isCdpUp,
  openChromeCdp,
  CDP_URL,
  CDP_PORT,
  CHROME_USER_DATA_DIR,
} from "./_cdp-status.js";
import { runAgent, buildSystemPrompt } from "./_scout-loop.js";
import { loadLlmConfig, createChatFn } from "./_scout-llm.js";
import { runTool, listTools } from "../tools/registry.js";
import { buildFollowups, buildWeeklyRecap } from "./_recap.js";
import {
  loadState as loadScoutState,
  saveState as saveScoutState,
  recordRun,
  recordApprovals,
  loadJobCache,
} from "./_scout-state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const STATE_PATH = path.join(ROOT, "db", "tui-state.json");
const VARIANTS_PATH = path.join(ROOT, "config", "variants.json");

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, "utf-8"));
    return { variant: s.variant || "tech-manager" };
  } catch {
    return { variant: "tech-manager" };
  }
}

function saveState(state) {
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), "utf-8");
  } catch {
    /* 忽略 */
  }
}

function loadVariants() {
  try {
    return JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function runScript(script, args = []) {
  console.log("\n" + "─".repeat(56));
  const r = spawnSync(
    "node",
    ["--experimental-strip-types", path.join("scripts", script), ...args],
    { cwd: ROOT, stdio: "inherit", encoding: "utf-8" }
  );
  console.log("─".repeat(56) + "\n");
  if (r.status !== 0) log.warn(`脚本退出码 ${r.status ?? "?"}（${script}）`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killCdpChrome() {
  try {
    spawnSync("sh", ["-c", `lsof -ti tcp:${CDP_PORT} | xargs kill 2>/dev/null`], {
      encoding: "utf-8",
    });
  } catch {
    /* 忽略 */
  }
}

async function cdpStatusLine() {
  const s = await isCdpUp();
  if (s.up) log.info(`Chrome CDP 已连接${s.browser ? " · " + s.browser : ""}`);
  else log.warn(`Chrome CDP 未开启（${CDP_URL}）· 搜岗 / PDF 需要它`);
}

async function launchChromeAndWait() {
  const r = openChromeCdp();
  if (!r.ok) {
    log.error(`无法启动 Chrome：${r.error}`);
    return false;
  }
  log.success(`已启动 Chrome · profile: ${r.userDataDir}`);
  log.info("请在该 Chrome 窗口里确认已登录 Boss（zhipin.com）");
  for (let i = 0; i < 8; i++) {
    await sleep(800);
    const s = await isCdpUp();
    if (s.up) {
      log.success(`CDP 就绪${s.browser ? " · " + s.browser : ""}`);
      return true;
    }
  }
  log.warn("暂未检测到 CDP，稍后可在菜单「Chrome / CDP」重试");
  return false;
}

async function manageCdp() {
  const s = await isCdpUp();
  if (s.up) {
    log.info(`Chrome CDP 已在线${s.browser ? " · " + s.browser : ""}（${CDP_URL}）`);
    log.warn("若搜岗在 code37 走 CDP 时报 targetInfo 崩溃，多半是当前实例带了扩展");
    const act = await select({
      message: "当前调试实例",
      options: [
        {
          value: "restart",
          label: "重启调试实例",
          hint: "关闭当前 9222 的 Chrome，禁用扩展后重开",
        },
        { value: "back", label: "← 返回" },
      ],
    });
    if (isCancel(act) || act === "back") return;
    if (act === "restart") {
      log.step("关闭当前 9222 上的 Chrome…");
      killCdpChrome();
      await sleep(1500);
      await launchChromeAndWait();
    }
    return;
  }

  log.warn(`Chrome CDP 未开启（${CDP_URL}）`);
  const go = await confirm({
    message: `打开 Chrome（调试模式 · 禁用扩展 · profile: ${CHROME_USER_DATA_DIR}）？`,
    initialValue: true,
  });
  if (isCancel(go) || !go) return;
  await launchChromeAndWait();
}

/** 搜岗前预检：未开则询问是否打开；无论结果都继续（走 Node fetch 兜底） */
async function preflightCdp() {
  const s = await isCdpUp();
  if (s.up) return;
  log.warn(`Chrome CDP 未开启（${CDP_URL}），搜岗会走较弱的 Node fetch 兜底`);
  const go = await confirm({ message: "现在打开 Chrome（调试模式）？", initialValue: true });
  if (isCancel(go) || !go) return;
  await launchChromeAndWait();
}

async function trackMenu() {
  const action = await select({
    message: "追踪",
    options: [
      { value: "next", label: "待跟进 next", hint: "按优先级列动作" },
      { value: "state", label: "改状态", hint: "输入 id/序号 + 新状态" },
      { value: "kanban", label: "看板 kanban" },
      { value: "validate", label: "检查 validate" },
      { value: "back", label: "← 返回" },
    ],
  });
  if (isCancel(action) || action === "back") return;

  if (action === "next") return runScript("track-application.ts", ["next"]);
  if (action === "kanban") return runScript("track-application.ts", ["kanban"]);
  if (action === "validate") return runScript("track-application.ts", ["validate"]);

  if (action === "state") {
    const ref = await text({
      message: "岗位 id 或序号（如 1）",
      placeholder: "boss-xxx 或 1",
    });
    if (isCancel(ref) || !String(ref).trim()) return;
    const status = await select({
      message: "新状态",
      options: STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] || s })),
    });
    if (isCancel(status)) return;
    runScript("track-application.ts", [String(ref).trim(), String(status)]);
  }
}

async function settingsMenu(state) {
  const action = await select({
    message: "设置",
    options: [
      { value: "variant", label: "切换变体", hint: `当前 ${state.variant}` },
      { value: "cookie", label: "同步 Boss Cookie", hint: "cookie 过期时用" },
      { value: "back", label: "← 返回" },
    ],
  });
  if (isCancel(action) || action === "back") return state;

  if (action === "cookie") {
    await preflightCdp();
    runScript("boss-extract-cookie.ts", []);
    return state;
  }

  if (action === "variant") {
    const variants = loadVariants();
    const options = Object.entries(variants).map(([key, v]) => ({
      value: key,
      label: `${v.label_zh || key} (${key})`,
    }));
    const picked = await select({ message: "选择变体", options });
    if (isCancel(picked)) return state;
    const next = { variant: String(picked) };
    saveState(next);
    log.success(`变体已切换为 ${next.variant}`);
    return next;
  }
  return state;
}

async function scoutStatusBar(state) {
  const s = await isCdpUp();
  const jobs = loadJobCache();
  const js = Object.fromEntries(
    Object.entries(jobs).filter(([, j]) => j.variant === state.variant)
  );
  const recap = buildWeeklyRecap(js, {});
  return `变体 ${state.variant} · CDP ${s.up ? "✓" : "✗"} · 岗位 ${recap.total} · 待跟进 ${recap.followupsDue}`;
}

async function scoutConversation(state) {
  const cfg = loadLlmConfig();
  if (!cfg.apiKey) {
    log.warn("未配置 LLM key（SCOUT_LLM_API_KEY / OPENAI_API_KEY）");
    log.info("设置环境变量后再试；或用菜单里的快捷操作（不依赖模型）");
    return;
  }

  const chat = createChatFn(cfg);
  const executeTool = (name, input) => runTool(name, input);
  const memory = loadScoutState();

  log.info("Scout 对话模式 · 输入自然语言；写操作 / 搜岗会逐条确认；空回车返回");

  while (true) {
    const status = await scoutStatusBar(state);
    const goal = await text({
      message: `Scout · ${status}｜说点什么（空=返回）`,
      placeholder: "例：看看待跟进和本周周报",
    });
    if (isCancel(goal)) return;
    const g = String(goal).trim();
    if (!g) return;

    // 记忆上下文
    const jobs = loadJobCache();
    const due = buildFollowups(jobs, {}).length;
    const memLines: string[] = [];
    if (memory.preferences?.variant) memLines.push(`默认变体：${memory.preferences.variant}`);
    if (memory.lastRun) {
      memLines.push(
        `上次运行(${String(memory.lastRun.at).slice(0, 10)}) 目标“${memory.lastRun.goal}”`
      );
    }
    if (due) memLines.push(`当前 ${due} 个岗位待跟进`);
    const systemPrompt = memLines.length
      ? buildSystemPrompt() + "\n\n[记忆]\n" + memLines.join("\n")
      : buildSystemPrompt();

    const approver = async ({ name, input, effect }: any) => {
      const needs = effect === "write" || effect === "destructive" || name === "search_jobs";
      if (!needs) return true;
      const ok = await confirm({
        message: `执行 ${name} [${effect}] ${JSON.stringify(input)}？`,
        initialValue: true,
      });
      return !isCancel(ok) && ok === true;
    };

    const onEvent = (ev: any) => {
      if (ev.type === "assistant") {
        if (ev.content) console.log(`\n🦉 ${ev.content}\n`);
      } else if (ev.type === "tool") {
        const st = !ev.approved ? "✗ 未批准" : ev.error ? `✗ ${ev.error}` : "✓";
        console.log(`  ● ${ev.name}(${JSON.stringify(ev.input)}) ${st}`);
        if (ev.approved && !ev.error) {
          console.log(`     → ${JSON.stringify(ev.result).slice(0, 180)}`);
        }
      }
    };

    try {
      log.step("Scout 思考中…");
      const result = await runAgent({
        userMessage: g,
        systemPrompt,
        tools: listTools(),
        chat,
        executeTool,
        approve: approver,
        maxSteps: 8,
        onEvent,
      });
      recordRun(memory, { goal: g, steps: result.steps });
      recordApprovals(memory, result.steps);
      saveScoutState(memory);
      if (result.final) console.log(`\n✅ ${result.final}\n`);
    } catch (e: any) {
      log.error(`Scout: ${e.message}`);
    }
  }
}

async function main() {
  if (!process.stdin.isTTY) {
    console.log("⚠️  TUI 需要交互式终端。请在本地终端运行：npm run ui");
    console.log("   非交互场景请直接用子命令，如：npm run boss-daily -- tech-manager");
    process.exit(0);
  }

  let state = loadState();
  intro(`job-hunter  ·  变体: ${state.variant}`);
  await cdpStatusLine();

  while (true) {
    const choice = await select({
      message: `变体: ${state.variant} · 选择操作`,
      options: [
        { value: "scout", label: "Scout 对话", hint: "自然语言 · 逐步确认" },
        { value: "today", label: "今日", hint: "搜岗 → 短名单 → 待跟进" },
        { value: "search", label: "搜岗", hint: "boss-daily" },
        { value: "shortlist", label: "短名单", hint: "shortlist" },
        { value: "customize", label: "定制简历", hint: "customize-resume" },
        { value: "greet", label: "打招呼", hint: "greet（只生成，不发送）" },
        { value: "track", label: "追踪", hint: "next / 改状态 / 看板" },
        { value: "resume", label: "简历 PDF", hint: "resume" },
        { value: "chrome", label: "Chrome / CDP", hint: "检查 · 打开调试实例" },
        { value: "settings", label: "设置", hint: "变体 / Cookie" },
        { value: "quit", label: "退出" },
      ],
    });

    if (isCancel(choice) || choice === "quit") {
      cancel("已退出");
      break;
    }

    switch (choice) {
      case "scout":
        await scoutConversation(state);
        break;
      case "today":
        await preflightCdp();
        runScript("boss-daily.ts", [state.variant]);
        runScript("shortlist.ts", [state.variant]);
        runScript("track-application.ts", ["next", state.variant]);
        break;
      case "search":
        await preflightCdp();
        runScript("boss-daily.ts", [state.variant]);
        break;
      case "shortlist":
        runScript("shortlist.ts", [state.variant]);
        break;
      case "customize":
        runScript("customize-resume.ts", [state.variant]);
        break;
      case "greet":
        runScript("greet.ts", [state.variant]);
        break;
      case "resume":
        runScript("resume-nl.ts", []);
        break;
      case "chrome":
        await manageCdp();
        break;
      case "track":
        await trackMenu();
        break;
      case "settings":
        state = await settingsMenu(state);
        break;
    }
  }

  outro("再见");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
