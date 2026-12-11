/**
 * scout.ts — Scout（求职军师）agent 入口
 *
 * 用法：
 *   node --experimental-strip-types scripts/scout.ts "搜技术经理,短名单前5"
 *   node --experimental-strip-types scripts/scout.ts "..." --yes          # 免审批（谨慎）
 *   node --experimental-strip-types scripts/scout.ts --dry-run            # 只看系统提示 + 工具规格，不调模型
 *   node --experimental-strip-types scripts/scout.ts "..." --max-steps 6
 *
 * 环境变量：
 *   SCOUT_LLM_API_KEY   （必填；兼容 OPENAI_API_KEY / DEEPSEEK_API_KEY）
 *   SCOUT_LLM_BASE_URL  默认 https://api.openai.com/v1
 *   SCOUT_LLM_MODEL     默认 gpt-4o-mini
 */

import readline from "node:readline/promises";
import { listTools, runTool } from "../tools/registry.js";
import { loadLlmConfig, createChatFn } from "./_scout-llm.js";
import { runAgent, buildSystemPrompt, buildToolSpecs } from "./_scout-loop.js";
import { buildFollowups } from "./_recap.js";
import { loadState, saveState, recordRun, recordApprovals, loadJobCache } from "./_scout-state.js";

function printHelp() {
  console.log(`
🦉 Scout（求职军师）

用法:
  npm run -s scout -- "搜技术经理,短名单前5"
  npm run -s scout -- "..." --yes            （免审批，谨慎）
  npm run -s scout -- --dry-run              （只看系统提示+工具规格）
  npm run -s scout -- "..." --max-steps 6

环境变量:
  SCOUT_LLM_API_KEY   （必填，兼容 OPENAI_API_KEY / DEEPSEEK_API_KEY）
  SCOUT_LLM_BASE_URL  默认 https://api.openai.com/v1
  SCOUT_LLM_MODEL     默认 gpt-4o-mini
  也可写进项目根 .env（复制 .env.example）；env > .env > 默认

示例（DeepSeek）:
  export SCOUT_LLM_BASE_URL=https://api.deepseek.com
  export SCOUT_LLM_MODEL=deepseek-chat
  export SCOUT_LLM_API_KEY=sk-...
`);
}

function makeApprover({ yes }: { yes: boolean }) {
  const dangerous = new Set(["search_jobs", "resync_cookie", "clean_cache"]);
  const interactive = Boolean(process.stdin.isTTY) && !yes;
  const rl = interactive
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null;

  const approver: any = async ({ name, input, effect }: any) => {
    const needs = effect === "write" || effect === "destructive" || dangerous.has(name);
    if (!needs) return true;
    if (yes) return true;
    if (!rl) return false; // 非交互且未 --yes → 拒绝危险动作
    const ans = await rl.question(
      `\n⚠️  ${name} [${effect}] ${JSON.stringify(input)}\n   同意执行? [y/N] `
    );
    return /^y(es)?$/i.test(ans.trim());
  };
  approver.close = () => rl?.close();
  return approver;
}

async function main() {
  const argv = process.argv.slice(2);
  let yes = false;
  let dryRun = false;
  let maxSteps = 8;
  const goalParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes" || a === "-y") yes = true;
    else if (a === "--dry-run") dryRun = true;
    else if (a === "--max-steps") maxSteps = parseInt(argv[++i] || "8", 10);
    else if (a === "--help" || a === "-h") {
      printHelp();
      return;
    } else goalParts.push(a);
  }
  const goal = goalParts.join(" ").trim();

  if (dryRun) {
    console.log("=== SYSTEM PROMPT ===");
    console.log(buildSystemPrompt());
    console.log("\n=== TOOLS ===");
    console.log(JSON.stringify(buildToolSpecs(listTools()), null, 2));
    console.log("\n(dry-run：未调用模型。设置 SCOUT_LLM_API_KEY 后去掉 --dry-run 实跑)");
    return;
  }

  if (!goal) {
    printHelp();
    process.exit(1);
  }

  const cfg = loadLlmConfig();
  if (!cfg.apiKey) {
    console.error(
      "❌ 未配置 LLM key。设置 SCOUT_LLM_API_KEY（可选 SCOUT_LLM_BASE_URL / SCOUT_LLM_MODEL），或先 --dry-run 看规格。"
    );
    process.exit(1);
  }

  // 记忆：注入偏好 / 上次运行 / 待跟进数到系统提示
  const memory = loadState();
  const memLines: string[] = [];
  if (memory.preferences?.variant) memLines.push(`用户默认变体：${memory.preferences.variant}`);
  if (memory.lastRun) {
    memLines.push(
      `上次运行(${String(memory.lastRun.at).slice(0, 10)}) 目标“${memory.lastRun.goal}”，用过工具：${(memory.lastRun.toolsUsed || []).join(",") || "无"}`
    );
  }
  const dueCount = buildFollowups(loadJobCache(), {}).length;
  if (dueCount) memLines.push(`当前有 ${dueCount} 个岗位待跟进（可先调 followups 工具）`);
  const systemPrompt = memLines.length
    ? buildSystemPrompt() + "\n\n[记忆]\n" + memLines.join("\n")
    : buildSystemPrompt();

  const chat = createChatFn(cfg);
  const executeTool = (name: string, input: any) => runTool(name, input);
  const approve = makeApprover({ yes });

  const onEvent = (ev: any) => {
    if (ev.type === "assistant") {
      console.log(`\n🦉 ${ev.content}\n`);
    } else if (ev.type === "tool") {
      const status = !ev.approved ? "✗ 未批准" : ev.error ? `✗ ${ev.error}` : "✓";
      console.log(`  ● ${ev.name}(${JSON.stringify(ev.input)}) ${status}`);
      if (ev.approved && !ev.error) {
        console.log(`     → ${JSON.stringify(ev.result).slice(0, 200)}`);
      }
    }
  };

  try {
    console.log(`\n🦉 Scout · 目标：${goal}\n${"─".repeat(56)}`);
    const result = await runAgent({
      userMessage: goal,
      systemPrompt,
      tools: listTools(),
      chat,
      executeTool,
      approve,
      maxSteps,
      onEvent,
    });

    recordRun(memory, { goal, steps: result.steps });
    recordApprovals(memory, result.steps);
    saveState(memory);

    console.log(`${"─".repeat(56)}`);
    console.log(`✅ 结束（工具调用 ${result.steps.length} 次）\n`);
    if (result.final) console.log(result.final + "\n");
  } finally {
    approve.close();
  }
}

main().catch((e: any) => {
  console.error("\n❌ " + e.message + "\n");
  process.exit(1);
});
