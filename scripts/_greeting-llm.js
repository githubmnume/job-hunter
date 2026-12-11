/**
 * _greeting-llm.js — 用 LLM 润色打招呼文案（可选，greet --llm）
 *
 * 原则：LLM 只改语气/表达，不新增事实；喂给它的是已经算好的
 * 定制摘要 / 岗位级亮点 / JD 关键词。解析失败或超时 → 返回 null，
 * 调用方回退到规则版文案。
 */

import { loadLlmConfig, createChatFn } from "./_scout-llm.js";

/** 组装润色 prompt（注入已核实的岗位事实，禁止编造） */
export function buildPolishPrompt(ctx) {
  const {
    title,
    company,
    angle,
    hook,
    keywords = [],
    customizeSummary,
    highlights = [],
    headline,
  } = ctx;

  const facts = [
    `岗位：${title} @ ${company}`,
    angle ? `切入角度：${angle}（hook：${hook}）` : "",
    keywords.length ? `JD 关键词：${keywords.join("、")}` : "",
    customizeSummary ? `定制简历摘要（已核实）：${customizeSummary}` : "",
    highlights.length ? `最相关的岗位亮点（已核实）：${highlights[0]}` : "",
    headline ? `个人 headline：${headline}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const system = [
    "你是求职文案助手。根据给定素材写 Boss 直聘打招呼文案。",
    "硬性规则：",
    "- 只用素材里的事实，绝不编造数字、项目、经历。",
    "- 每条只讲 1-2 个与该岗位最相关的点；禁止罗列经历清单，禁止把所有素材塞进去。",
    "- 禁止用「13年经验」「X年…经验」开头自报家门；经验只能作为佐证自然带出。",
    "- 口语化、具体、像同行间第一句真话；删掉无信息量的词（如「最佳实践落地」「领域建模与能力抽象」「复杂业务系统交付」）。",
    "- 优先用具体名词/场景（如 EOR、Payroll、月结、切流）代替抽象概括。",
    "- short ≤120字；standard ≤200字；bold ≤180字。",
    "- bold 允许一点锋芒但不油腻；不要 emoji；不要「您好」后接长段自述。",
    '- 只输出 JSON：{"short":"...","standard":"...","bold":"..."}，不要多余文本。',
    "",
    "范例（仅供参考语气与信息密度，禁止照抄内容）：",
    "「看了贵司这个岗位，EOR 多国 payroll 我正好从 0 到 1 建过一轮，月结切流也趟过坑。你们这个方向我不熟的部分想先问清楚：团队现在更缺架构还是带队伍？」",
  ].join("\n");

  const user = `${facts}\n\n基于以上素材，输出润色后的三条文案 JSON。`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** 从模型输出提取 JSON（容忍 ```json 围栏 / 前后废话） */
export function extractJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

const CAPS = { short: 140, standard: 240, bold: 200 };

/** 校验润色结果：三个字段齐全、长度合规、无占位词 */
export function validatePolished(obj) {
  if (!obj || typeof obj !== "object") return null;
  const out = {};
  for (const key of ["short", "standard", "bold"]) {
    const v = String(obj[key] ?? "").trim();
    if (!v || v.length < 10) return null;
    if (v.length > CAPS[key]) v = v.slice(0, CAPS[key] - 1) + "…";
    if (/模板|占位|placeholder|示例文案/i.test(v)) return null;
    out[key] = v;
  }
  return out;
}

/**
 * 润色单岗文案。任何失败返回 null（调用方回退规则版）。
 * @param ctx 见 buildPolishPrompt
 */
export async function polishGreeting(ctx, { cfg, chat, timeoutMs = 25000 } = {}) {
  try {
    const config = cfg || loadLlmConfig();
    if (!config.apiKey) return null;
    const chatFn = chat || createChatFn(config);
    const messages = buildPolishPrompt(ctx);
    const work = chatFn(messages, []);
    const timer = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("polish timeout")), timeoutMs)
    );
    const msg = await Promise.race([work, timer]);
    return validatePolished(extractJson(msg?.content));
  } catch {
    return null;
  }
}
