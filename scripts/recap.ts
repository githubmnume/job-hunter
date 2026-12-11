/**
 * recap.ts — 周报 + 待跟进（可选 --drafts 生成跟进话术，--llm 润色）
 *
 * Usage:
 *   npm run -s recap
 *   npm run -s recap -- --variant tech-manager
 *   npm run -s recap -- --greeted-days 5 --json
 *   npm run -s recap -- --drafts            # 为待跟进岗位生成跟进话术（规则版）
 *   npm run -s recap -- --drafts --llm      # LLM 润色话术
 */

import { buildFollowups, buildWeeklyRecap, buildFollowupDraft, buildFollowupPolishPrompt } from "./_recap.js";
import { loadState, loadJobCache } from "./_scout-state.js";
import { extractJson } from "./_greeting-llm.js";

async function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  const vIdx = argv.indexOf("--variant");
  const variant = vIdx >= 0 ? argv[vIdx + 1] : null;
  const gIdx = argv.indexOf("--greeted-days");
  const greetedDays = gIdx >= 0 ? parseInt(argv[gIdx + 1] || "7", 10) : 7;

  let jobs = loadJobCache();
  if (variant) {
    jobs = Object.fromEntries(
      Object.entries(jobs).filter(([, j]) => j.variant === variant)
    );
  }

  const recap = buildWeeklyRecap(jobs, {});
  let followups = buildFollowups(jobs, { greetedDays });
  const state = loadState();

  // --drafts：为待跟进岗位生成话术草稿（--llm 可选润色）
  const wantDrafts = argv.includes("--drafts");
  const useLlm = argv.includes("--llm");
  let llmInfo: { asked: number; ok: number } | null = null;
  if (wantDrafts && followups.length > 0) {
    const byId = new Map(Object.entries(jobs).map(([k, v]: [string, any]) => [v.id || k, v]));
    let chatFn: any = null;
    let llmCfg: any = null;
    if (useLlm) {
      const { loadLlmConfig, createChatFn } = await import("./_scout-llm.js");
      llmCfg = loadLlmConfig();
      if (llmCfg.apiKey) chatFn = createChatFn(llmCfg);
      else console.error("⚠️  --llm 未检测到 key，使用规则版话术。");
    }
    let ok = 0;
    followups = followups.map((f: any) => {
      const job = byId.get(f.jobId) || {};
      f.draft = buildFollowupDraft(job, {});
      f.llm = false;
      if (f.draft) ok++;
      return f;
    });

    // LLM 润色（逐条，失败保持规则版）
    if (chatFn) {
      for (const f of followups) {
        try {
          const msgs = buildFollowupPolishPrompt(f, { draft: f.draft });
          const msg = await chatFn(msgs, []);
          const parsed = extractJson(msg?.content);
          if (parsed && typeof parsed.draft === "string" && parsed.draft.length >= 10) {
            f.draft = parsed.draft.slice(0, 200);
            f.llm = true;
          }
        } catch {
          /* 保持规则版 */
        }
      }
    }
    llmInfo = { asked: chatFn ? followups.length : 0, ok };
  }

  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          variant: variant || null,
          recap,
          followups,
          draftsGenerated: wantDrafts,
          llm: llmInfo,
          lastRun: state.lastRun,
          preferences: state.preferences,
        },
        null,
        2
      ) + "\n"
    );
    return;
  }

  console.log(`\n📊 周报${variant ? ` · ${variant}` : ""}`);
  console.log(
    `   总数 ${recap.total} · 本周新增 ${recap.newThisWeek} · 本周打招呼 ${recap.greetedThisWeek} · 本周投递 ${recap.appliedThisWeek}`
  );
  console.log(`   面试 ${recap.interviews} · Offer ${recap.offers} · 待跟进 ${recap.followupsDue}`);
  const dist = Object.entries(recap.byStatus)
    .map(([k, v]) => `${k}:${v}`)
    .join("  ");
  console.log(`   状态分布: ${dist || "—"}`);

  console.log(`\n⏰ 待跟进 (${followups.length})`);
  if (!followups.length) console.log("   (无)");
  followups.slice(0, 20).forEach((f: any, i: number) => {
    console.log(`   ${String(i + 1).padStart(2)}. ${f.title} @ ${f.company} · ${f.reason} → ${f.suggestion}${f.llm ? " ✨LLM" : ""}`);
    console.log(`       id=${f.jobId}`);
    if (wantDrafts && f.draft) {
      console.log(`       草稿：${f.draft}`);
    }
  });

  if (state.lastRun) {
    console.log(`\n🧠 上次运行 ${state.lastRun.at.slice(0, 10)}：${state.lastRun.goal}`);
  }
  console.log("");
}

main().catch((e: any) => {
  console.error("\n❌ " + e.message + "\n");
  process.exit(1);
});
