/**
 * _greeting.js — Boss 打招呼文案生成（共享）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROFILE_PATH = path.resolve(__dirname, "..", "config", "greeting-profile.json");

function isPlaceholder(text) {
  if (!text || text.length < 4) return true;
  const patterns = [
    /模板|占位|YYYY|公司中文名|动词开头|示例|placeholder/i,
    /体现影响范围|避免流水账|一句话一个点|数据支撑/i,
    /一句话概括|概括核心职责/i,
    /Start with action verb|Show scope|so what/i,
    /项目背景与目标|我的角色与关键决策|技术选型与架构/i,
    /^职位中文$|^项目名称$|^公司中文名$/,
  ];
  return patterns.some((p) => p.test(text));
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + "…";
}

export function loadGreetingProfile() {
  if (fs.existsSync(PROFILE_PATH)) {
    return JSON.parse(fs.readFileSync(PROFILE_PATH, "utf-8"));
  }
  return { zh: {}, en: {} };
}

export function jobFullText(job) {
  return [
    job.title,
    job.company,
    job.jd_text,
    ...(job.jobLabels || []),
    ...(job.skills || []),
    job.brandIndustry,
    job.jobExperience,
    job.jobDegree,
  ]
    .filter(Boolean)
    .join(" ");
}

export function parseRoleAngle(title, fullText) {
  const t = `${title} ${fullText}`.toLowerCase();

  if (/技术经理|研发经理|技术总监|tech lead|技术负责人|engineering manager|cto/.test(t)) {
    return {
      angle: "技术团队与管理",
      hook: "团队搭建与复杂业务系统交付",
    };
  }
  if (/大模型|llm|agent|rag|prompt|微调|sft|rlhf/.test(t)) {
    return {
      angle: "大模型应用落地",
      hook: "RAG/Agent 在业务场景的工程化交付",
    };
  }
  if (/ai.*应用|应用.*ai|workflow|工作流/.test(t)) {
    return {
      angle: "AI 工作流与产品化",
      hook: "把模型能力嵌进真实业务流程",
    };
  }
  if (/架构|architect|基础架构|平台/.test(t)) {
    return {
      angle: "平台/基础架构",
      hook: "高可用架构演进与稳定性治理",
    };
  }
  if (/全栈|full.?stack|native/.test(t)) {
    return {
      angle: "AI 全栈交付",
      hook: "从模型接口到前端体验的端到端落地",
    };
  }
  if (/数据|data|标注|训练/.test(t)) {
    return {
      angle: "AI 数据与训练链路",
      hook: "数据质量与训练/评测闭环",
    };
  }
  if (/售前|解决方案|solution/.test(t)) {
    return {
      angle: "AI 方案与售前",
      hook: "把技术方案翻译成客户可落地的路径",
    };
  }
  if (/ai|人工智能|机器学习|深度学习/.test(t)) {
    return {
      angle: "AI 工程",
      hook: "模型能力产品化与线上稳定性",
    };
  }
  return {
    angle: "技术匹配",
    hook: title.replace(/[（(].*[)）]/g, "").trim() || "该岗位核心方向",
  };
}

export function extractJdKeywords(fullText) {
  const dict = [
    "大模型", "LLM", "RAG", "Agent", "Python", "Go", "Java",
    "Kubernetes", "微服务", "分布式", "高并发", "PyTorch",
    "深度学习", "机器学习", "推理", "微调", "向量", "Embedding",
    "LangChain", "vLLM", "Transformer", "多模态",
    "Core HR", "Payroll", "EOR", "领域建模", "DDD",
  ];
  const lower = fullText.toLowerCase();
  return dict.filter((k) => lower.includes(k.toLowerCase())).slice(0, 3);
}

function pickHighlight(resume, tags) {
  const candidates = [];

  for (const section of resume.sections || []) {
    if (!tags.some((t) => (section.tags || []).includes(t))) continue;
    const bullets = section.zh?.bullets || [];
    for (const b of bullets) {
      if (!b || isPlaceholder(b)) continue;
      const hasMetric = /\d+%|\d+倍|\d+万|\d+人|\d+个|QPS|TPS|ms|秒|分钟/.test(b);
      candidates.push({
        text: b.replace(/^[-•]\s*/, "").trim(),
        hasMetric,
        source: section.zh?.title || section.type,
      });
    }
    const summary = section.zh?.summary;
    if (summary && !isPlaceholder(summary)) {
      candidates.push({ text: summary, hasMetric: false, source: section.zh?.title || section.type });
    }
  }

  candidates.sort((a, b) => Number(b.hasMetric) - Number(a.hasMetric));
  return candidates[0] || null;
}

function pickExperienceAnchor(resume, tags) {
  for (const section of resume.sections || []) {
    if (section.type !== "work") continue;
    if (!tags.some((t) => (section.tags || []).includes(t))) continue;
    const company = section.zh?.company;
    const title = section.zh?.title;
    if (company && title && !isPlaceholder(company) && !isPlaceholder(title)) {
      return `${company}${title}`;
    }
  }
  return null;
}

function shortCompany(name) {
  const s = String(name || "").trim();
  const cut = s.split(/有限|集团|股份|控股|信息技术|网络科技|信息科技|科技|公司/)[0].trim();
  return cut || s;
}

function shortAnchor(resume, tags) {
  for (const section of resume.sections || []) {
    if (section.type !== "work") continue;
    if (!tags.some((t) => (section.tags || []).includes(t))) continue;
    const company = shortCompany(section.zh?.company || "");
    const title = String(section.zh?.title || "").split(/\s*\/\s*/)[0].trim();
    if (company && title && !isPlaceholder(company) && !isPlaceholder(title)) {
      return `${company}${title}`;
    }
  }
  return null;
}

/** 在标点处截断，避免「承担业务分析、领…」这种半词 */
export function truncateSentence(text, max) {
  const t = String(text ?? "").trim().replace(/^[-•]\s*/, "");
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stops = "。！？；，、";
  let idx = -1;
  for (let i = cut.length - 1; i >= Math.floor(max * 0.4); i--) {
    if (stops.includes(cut[i])) {
      idx = i;
      break;
    }
  }
  return (idx >= 0 ? cut.slice(0, idx + 1) : cut).replace(/[，、]+$/, "") + "…";
}

/** 取第一句（到 。！？ 为止） */
export function firstSentence(text, max) {
  const t = String(text ?? "").trim();
  const m = t.match(/^[\s\S]*?[。！？]/);
  return truncateSentence(m ? m[0] : t, max);
}

/**
 * 每岗不同的 proof（这是「定制打招呼」的核心）：
 *   1. customize-resume 的摘要（跑过定制才有）
 *   2. 岗位级亮点 screening.apply_advice.resume_highlight（按 JD 算好的）
 *   3. 简历静态亮点（保底，所有岗位相同）
 */
export function proofForJob(job, resume, variantDef) {
  const custom = String(job?.resume_customize?.summary_suggested || "").trim();
  if (custom && !isPlaceholder(custom)) {
    // 摘要格式：「…背景句，针对「岗位」@公司 重点呈现：<focus>。<domain>。」
    // greeting 里岗位/公司已出现过，只取 focus 干货，避免重复。
    const idx = custom.indexOf("重点呈现：");
    const meat = idx >= 0 ? custom.slice(idx + "重点呈现：".length).trim() : custom;
    return { text: meat || custom, source: "customize" };
  }

  const lists = [
    job?.screening?.apply_advice?.resume_highlight,
    job?.match_details?.screening?.apply_advice?.resume_highlight,
  ];
  for (const list of lists) {
    const items = (list || [])
      .map((raw) => String(raw).replace(/^[-•]\s*/, "").trim())
      .filter((t) => t && !isPlaceholder(t));
    if (items.length) {
      const best = items.reduce((a, b) => (b.length > a.length ? b : a));
      return { text: best, source: "screening" };
    }
  }

  const hl = pickHighlight(resume, variantDef?.include_tags || []);
  if (hl && !isPlaceholder(hl.text)) return { text: hl.text, source: "resume" };
  return null;
}

export function buildShortZh(job, variantDef, resume, profile) {
  const fullText = jobFullText(job);
  const { hook } = parseRoleAngle(job.title, fullText);
  const kws = extractJdKeywords(fullText);
  const anchor = shortAnchor(resume, variantDef.include_tags);
  const pf = proofForJob(job, resume, variantDef);

  const kwPart = kws.length > 0 ? kws.slice(0, 2).join("/") : hook;
  const proof = pf
    ? truncateSentence(pf.text, 42)
    : profile.zh?.headline || `${profile.zh?.years || 10}年${variantDef.label_zh}背景`;

  if (anchor) {
    return truncate(
      `您好，关注${job.company}「${job.title}」。此前在${anchor}，${proof}。与贵岗${kwPart}方向契合，想进一步了解团队现状。`,
      200
    );
  }
  return truncate(
    `您好，看到${job.company}在招「${job.title}」，我${proof}，和贵岗${kwPart}较匹配，想带一个相关案例聊 15 分钟。`,
    200
  );
}

export function buildStandardZh(job, variantDef, resume, profile) {
  const fullText = jobFullText(job);
  const { angle, hook } = parseRoleAngle(job.title, fullText);
  const kws = extractJdKeywords(fullText);
  const anchor = shortAnchor(resume, variantDef.include_tags);
  const pf = proofForJob(job, resume, variantDef);

  const kwLine =
    kws.length > 0
      ? `JD 里提到的 ${kws.join("、")} 也是我近期重点方向。`
      : `贵岗偏 ${angle}，和我近期在做的 ${profile.zh?.recent_focus || "AI 工程化"} 比较一致。`;

  const proofLine = pf
    ? pf.source === "customize"
      ? `${firstSentence(pf.text, 70)}。`
      : `代表性经历：${truncateSentence(pf.text, 60)}。`
    : `${profile.zh?.headline || `我有 ${profile.zh?.years || 10} 年技术经验，持续在 ${variantDef.label_zh} 方向深耕`}。`;

  const anchorLine = anchor ? `此前在 ${anchor}，` : "";

  return [
    `您好，仔细看了 ${job.company} 的「${job.title}」。`,
    `${anchorLine}${proofLine}`,
    kwLine,
    `想请教团队目前在 ${hook} 上最看重哪块能力，我也好判断是否能为你们省掉一些磨合成本。`,
  ].join("");
}

export function buildBoldZh(job, variantDef, resume, profile) {
  const fullText = jobFullText(job);
  const { hook } = parseRoleAngle(job.title, fullText);
  const pf = proofForJob(job, resume, variantDef);
  const strength = (profile.zh?.strengths || [])[0] || variantDef.label_zh;

  const punch = pf
    ? truncateSentence(pf.text, 50)
    : profile.zh?.headline || `在 ${strength} 方向有完整交付经验`;

  return [
    `${job.company} 这个「${job.title}」我很有兴趣——不是泛投，是确实做过 ${hook} 相关交付。`,
    `${punch}。`,
    `如果团队在 ${extractJdKeywords(fullText)[0] || "AI 工程化"} 上还在扩编，我可以带案例聊 15 分钟，看看是否值得双方投入时间。`,
  ].join("");
}

export function buildShortEn(job, variantDef, resume, profile) {
  const fullText = jobFullText(job);
  const { hook } = parseRoleAngle(job.title, fullText);
  const pf = proofForJob(job, resume, variantDef);
  const proof = pf
    ? truncateSentence(pf.text, 60)
    : profile.en?.headline || `${profile.en?.years || 10}+ years in ${variantDef.label_en}`;

  return truncate(
    `Hi — I'm interested in the "${job.title}" role at ${job.company}. ${proof}. Strong fit for ${hook}. Happy to share relevant case studies.`,
    280
  );
}

export function buildStandardEn(job, variantDef, resume, profile) {
  const fullText = jobFullText(job);
  const { hook } = parseRoleAngle(job.title, fullText);
  const kws = extractJdKeywords(fullText);
  const pf = proofForJob(job, resume, variantDef);
  const proof = pf
    ? truncateSentence(pf.text, 80)
    : profile.en?.headline || `${profile.en?.years || 10} years in ${variantDef.label_en}`;

  const kwLine =
    kws.length > 0
      ? `Your posting mentions ${kws.join(", ")}, which aligns with my recent work.`
      : `The role focus on ${hook} matches what I've been building recently.`;

  return [
    `Hi, I reviewed the "${job.title}" opening at ${job.company}.`,
    proof,
    kwLine,
    `I'd love to learn what success looks like for this team in the next 6 months.`,
  ].join(" ");
}

/** @returns {{ short, standard, bold, en_short, en_standard, meta }} */
export function buildGreetingVariants(job, variantDef, resume, profile = null) {
  const p = profile || loadGreetingProfile();
  const fullText = jobFullText(job);
  const { angle, hook } = parseRoleAngle(job.title, fullText);
  const kws = extractJdKeywords(fullText);

  return {
    short: buildShortZh(job, variantDef, resume, p),
    standard: buildStandardZh(job, variantDef, resume, p),
    bold: buildBoldZh(job, variantDef, resume, p),
    en_short: buildShortEn(job, variantDef, resume, p),
    en_standard: buildStandardEn(job, variantDef, resume, p),
    meta: {
      angle,
      hook,
      keywords: kws,
      proofSource: proofForJob(job, resume, variantDef)?.source || null,
    },
  };
}

export function resumeUsesTemplate(resume, variantDef) {
  return (
    pickHighlight(resume, variantDef.include_tags) === null &&
    !pickExperienceAnchor(resume, variantDef.include_tags)
  );
}
