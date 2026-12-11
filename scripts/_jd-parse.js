/**
 * _jd-parse.js — JD 文本拆解
 */

const SECTION_PATTERNS = [
  { key: "responsibilities", labels: ["岗位职责", "工作职责", "你会做什么", "职位描述", "工作内容"] },
  { key: "requirements", labels: ["任职要求", "岗位要求", "我们希望你", "基本要求", "任职资格"] },
  { key: "nice_to_have", labels: ["加分项", "优先", "亮点"] },
];

function splitLines(text) {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function extractBullets(block) {
  const items = [];
  for (const line of splitLines(block)) {
    const m = line.match(/^(?:\d+[.、)]\s*|[-•*]\s*)(.+)/);
    items.push(m ? m[1].trim() : line);
  }
  return items.slice(0, 12);
}

/** @returns {{ raw: string, summary: string, sections: object, keywords: string[] }} */
export function parseJdText(text) {
  if (!text || text.length < 40) {
    return {
      raw: text || "",
      summary: text || "",
      sections: { responsibilities: [], requirements: [], nice_to_have: [], other: splitLines(text) },
      keywords: extractKeywords(text),
    };
  }

  // 列表页短描述（分号分隔）
  if (!text.includes("\n") && text.includes(";")) {
    const parts = text.split(";").map((s) => s.trim()).filter(Boolean);
    return {
      raw: text,
      summary: parts.slice(0, 3).join("；"),
      sections: {
        responsibilities: [],
        requirements: parts,
        nice_to_have: [],
        other: [],
      },
      keywords: extractKeywords(text),
    };
  }

  const sections = { responsibilities: [], requirements: [], nice_to_have: [], other: [] };
  let current = "other";
  const lines = splitLines(text);

  for (const line of lines) {
    let matched = false;
    for (const pat of SECTION_PATTERNS) {
      if (pat.labels.some((lb) => line.startsWith(lb) || line === lb)) {
        current = pat.key;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    sections[current].push(line);
  }

  for (const key of Object.keys(sections)) {
    sections[key] = extractBullets(sections[key].join("\n"));
  }

  const summaryParts = [
    ...sections.responsibilities.slice(0, 2),
    ...sections.requirements.slice(0, 2),
  ];

  return {
    raw: text,
    summary: summaryParts.join("；") || text.slice(0, 200),
    sections,
    keywords: extractKeywords(text),
  };
}

const KEYWORD_TERMS = [
  "java", "spring", "go", "golang", "python", "react", "vue",
  "微服务", "分布式", "架构", "ddd", "领域",
  "mysql", "redis", "kafka", "rocketmq",
  "技术经理", "技术负责人", "研发经理", "tech lead", "team lead",
  "管理", "团队", "跨部门", "项目",
  "saas", "hr", "payroll", "eor", "人事", "出海",
  "支付", "账务", "财务", "月结",
  "ai", "大模型", "llm", "rag", "agent",
  "远程", "成都",
];

export function extractKeywords(text) {
  const lower = (text || "").toLowerCase();
  const found = [];
  for (const term of KEYWORD_TERMS) {
    if (lower.includes(term.toLowerCase())) found.push(term);
  }
  return [...new Set(found)];
}
