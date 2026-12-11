/**
 * _scout-llm.js — OpenAI 兼容 chat 封装（DeepSeek/Moonshot/GLM/Qwen 兼容模式通用）
 *
 * 只用原生 fetch，不引 SDK。配置全部走 env：
 *   SCOUT_LLM_API_KEY   （必填；也兼容 OPENAI_API_KEY / DEEPSEEK_API_KEY）
 *   SCOUT_LLM_BASE_URL  默认 https://api.openai.com/v1
 *   SCOUT_LLM_MODEL     默认 gpt-4o-mini
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ENV_PATH = path.resolve(__dirname, "..", ".env");

/** 解析 KEY=VALUE（# 注释，容忍引号） */
export function parseDotEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function readDotEnv(envPath = ENV_PATH) {
  try {
    return parseDotEnv(fs.readFileSync(envPath, "utf-8"));
  } catch {
    return {};
  }
}

/**
 * 优先级：进程 env（非空） > .env 文件 > 默认。
 * fileEnv 可注入以便测试。
 */
export function loadLlmConfig(env = process.env, fileEnv = readDotEnv()) {
  const merged = {};
  for (const [k, v] of Object.entries(fileEnv || {})) merged[k] = v;
  for (const [k, v] of Object.entries(env || {})) {
    if (v !== undefined && v !== "") merged[k] = v; // 空 env 不覆盖文件
  }
  const apiKey =
    merged.SCOUT_LLM_API_KEY || merged.OPENAI_API_KEY || merged.DEEPSEEK_API_KEY || "";
  const baseUrl = (merged.SCOUT_LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = merged.SCOUT_LLM_MODEL || "gpt-4o-mini";
  return { apiKey, baseUrl, model };
}

/**
 * 创建 chat 函数：chat(messages, toolSpecs) → { role:"assistant", content, tool_calls? }
 */
export function createChatFn({ baseUrl, apiKey, model, temperature = 0.3, fetchImpl = fetch }) {
  if (!apiKey) throw new Error("缺少 LLM API key（设置 SCOUT_LLM_API_KEY）");
  const url = `${baseUrl}/chat/completions`;

  return async function chat(messages, toolSpecs = []) {
    const body = {
      model,
      messages,
      temperature,
      ...(toolSpecs.length ? { tools: toolSpecs, tool_choice: "auto" } : {}),
    };
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error("LLM 响应无 message: " + JSON.stringify(data).slice(0, 200));
    return {
      role: "assistant",
      content: msg.content ?? null,
      ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}),
    };
  };
}
