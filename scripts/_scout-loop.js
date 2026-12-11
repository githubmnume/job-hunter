/**
 * _scout-loop.js — Scout agent loop（纯逻辑，依赖全注入，便于测试）
 *
 * chat(messages, toolSpecs) → assistant message（含可选 tool_calls）
 * executeTool(name, input) → Promise<result>
 * approve({ name, input, effect }) → Promise<boolean>
 *
 * 不引入网络/文件依赖；生产在 scout.ts 里装配真实实现。
 */

/** 简单输入规格 "string" / "number?" → JSON Schema 属性 */
function propSchema(spec) {
  const base = String(spec).replace(/\?$/, "");
  return { type: base };
}

/** 输入规格对象 → JSON Schema 对象 */
export function schemaFromInput(input = {}) {
  const properties = {};
  const required = [];
  for (const [key, spec] of Object.entries(input)) {
    properties[key] = propSchema(spec);
    if (!String(spec).endsWith("?")) required.push(key);
  }
  return { type: "object", properties, required };
}

/** 工具清单（listTools 形状）→ OpenAI function 工具规格 */
export function buildToolSpecs(tools = []) {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description || "",
      parameters: schemaFromInput(t.input || {}),
    },
  }));
}

export function buildSystemPrompt() {
  return [
    "你是 Scout（求职军师），一个求职代理，用中文回复。",
    "你可以调用工具完成：搜岗、短名单、待跟进、改状态等。",
    "规则：",
    "- 事实性判断（匹配分、过滤、状态是否合法）由工具决定，不要编造数字。",
    "- 绝不替用户发送消息或投递；只生成草稿、给建议。",
    "- 写操作（track_status）和驱动浏览器的 search_jobs，工具层会请求用户批准。",
    "- 不确定现状时，先用只读工具（cdp_status / list_jobs / next_actions）了解情况。",
    "- 工具返回 {ok:false} 时如实说明原因，不要假装成功。",
    "- 完成任务后用一两句话总结做了什么、产出了什么。",
  ].join("\n");
}

/**
 * 运行一轮 agent 对话循环。
 * @returns {Promise<{ final: string, steps: Array, messages: Array, truncated?: boolean }>}
 */
export async function runAgent({
  userMessage,
  systemPrompt = buildSystemPrompt(),
  tools = [],
  chat,
  executeTool,
  approve = async () => true,
  maxSteps = 8,
  onEvent = () => {},
}) {
  if (typeof chat !== "function") throw new Error("runAgent 需要 chat 函数");
  if (typeof executeTool !== "function") throw new Error("runAgent 需要 executeTool 函数");

  const toolSpecs = buildToolSpecs(tools);
  const effectOf = Object.fromEntries(tools.map((t) => [t.name, t.effect]));

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage },
  ];
  const steps = [];

  for (let step = 0; step < maxSteps; step++) {
    const assistant = await chat(messages, toolSpecs);
    const msg = {
      role: "assistant",
      content: assistant.content ?? null,
      ...(assistant.tool_calls ? { tool_calls: assistant.tool_calls } : {}),
    };
    messages.push(msg);
    if (msg.content) onEvent({ type: "assistant", content: msg.content });

    const calls = assistant.tool_calls || [];
    if (calls.length === 0) {
      return { final: msg.content || "", steps, messages };
    }

    for (const call of calls) {
      const name = call.function?.name;
      let input = {};
      try {
        input = JSON.parse(call.function?.arguments || "{}");
      } catch {
        input = {};
      }
      const effect = effectOf[name] || "unknown";
      const approved = await approve({ name, input, effect });

      let result;
      let error = null;
      if (!approved) {
        result = { ok: false, error: "needs approval / denied" };
      } else {
        try {
          result = await executeTool(name, input);
        } catch (e) {
          error = e.message;
          result = { ok: false, error: e.message };
        }
      }

      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
      const rec = { kind: "tool", name, input, effect, approved, result, error };
      steps.push(rec);
      onEvent({ type: "tool", ...rec });
    }
  }

  return { final: "(达到步数上限，未收敛)", steps, messages, truncated: true };
}
