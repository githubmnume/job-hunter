/**
 * _jd-quality.js — JD 本身写作质量评分（0-100）
 *
 * 与 authenticity（假岗行为）和 match（人岗匹配）解耦：
 * 只评「这份 JD 写得好不好、信息全不全」。
 */

const SECTION_MARKERS = [
  /岗位职责|工作职责|工作内容|你会做什么|职位描述/,
  /任职要求|岗位要求|任职资格|我们希望你|基本要求/,
  /加分|优先考虑|加分项/,
];

const COMPLETENESS_CHECKS = [
  { key: "reporting", re: /汇报|直接上级|向.+汇报|report\s*to/i, label: "汇报关系", weight: 8 },
  { key: "team_size", re: /团队.{0,6}(\d+|人)|(\d+)\s*人.{0,4}团队|带团队|管理\s*\d/, label: "团队规模", weight: 8 },
  { key: "business_goal", re: /业务目标|业务场景|解决|负责.*系统|负责.*平台|产品|客户/, label: "业务目标/场景", weight: 10 },
  { key: "tech_stack", re: /java|spring|go|python|微服务|架构|mysql|redis|kafka|react|vue|分布式/i, label: "技术栈", weight: 10 },
  { key: "years", re: /\d+\s*年|年限/, label: "年限要求", weight: 6 },
  { key: "education", re: /本科|硕士|学历|大专/, label: "学历要求", weight: 4 },
  { key: "location", re: /工作地点|办公|成都|北京|上海|远程|居家/, label: "地点/远程", weight: 6 },
  { key: "salary_hint", re: /\d+\s*[-~到至]\s*\d+\s*[Kk万]|薪资|年薪|总包/, label: "薪资信息", weight: 6 },
];

const SPECIFICITY_POSITIVE = [
  /主导|负责|推进|设计|落地|治理|交付|拆解|协同/,
  /\d+%|\d+人|\d+万|\d+天|\d+个月/,
  /Core\s*HR|Payroll|EOR|微服务|领域|DDD|月结/i,
];

const VAGUE_PATTERNS = [
  { re: /相关经验优先|熟悉相关技术|有相关经验/, label: "要求过于笼统", penalty: 4 },
  { re: /等技术|等各种|等工具|等等/, label: "技术列举含糊（等…）", penalty: 2 },
  { re: /综合素质高|责任心强|抗压能力强|沟通能力强/, label: "软性套话偏多", penalty: 3 },
  { re: /能者上|狼性|奋斗|加班加点/, label: "空泛鸡血话术", penalty: 6 },
];

const RISK_PATTERNS = [
  { re: /996|大小周|单休|早10晚10|接受加班|能加班/, label: "高压工时表述", penalty: 8 },
  { re: /人才库|储备岗|多个方向|择优录取/, label: "疑似人才池表述", penalty: 6 },
  { re: /面议|薪资面议|待遇面议/, label: "薪资完全不透明", penalty: 4 },
];

function gradeLabel(score) {
  if (score >= 80) return "优";
  if (score >= 65) return "良";
  if (score >= 50) return "中";
  if (score >= 35) return "偏弱";
  return "差";
}

/**
 * @param {object} job
 * @param {object} [jdParsed]
 * @returns {{ score, grade, subscores, strengths, gaps, summary }}
 */
export function scoreJdQuality(job, jdParsed = null) {
  const text = [(job.title || ""), (job.jd_text || "")].join("\n").trim();
  const strengths = [];
  const gaps = [];

  // —— 1. 结构清晰度 0-25 ——
  let structure = 0;
  if (text.length >= 200) {
    structure += 6;
    strengths.push("正文长度达标（≥200字）");
  } else if (text.length >= 80) {
    structure += 3;
    gaps.push({ label: "正文偏短，细节可能不足", impact: "中" });
  } else {
    gaps.push({ label: "正文过短，难以评估岗位", impact: "高" });
  }

  let sectionHits = 0;
  for (const re of SECTION_MARKERS) {
    if (re.test(text)) sectionHits++;
  }
  structure += Math.min(12, sectionHits * 4);
  if (sectionHits >= 2) strengths.push("具备职责/要求等分段结构");
  else gaps.push({ label: "缺少清晰的职责/要求分段", impact: "中" });

  const bulletLike = (text.match(/(?:^|\n)\s*(?:[-•*]|\d+[.、)])\s+\S+/gm) || []).length;
  if (bulletLike >= 4) {
    structure += 7;
    strengths.push("条目化表述清晰");
  } else if (bulletLike >= 2) {
    structure += 4;
  } else {
    gaps.push({ label: "条目化不足，阅读成本偏高", impact: "低" });
  }
  structure = Math.min(25, structure);

  // —— 2. 信息完整度 0-35 ——
  let completeness = 0;
  const present = [];
  const missing = [];
  for (const c of COMPLETENESS_CHECKS) {
    if (c.re.test(text) || (c.key === "salary_hint" && (job.salary_min || job.salary_max))) {
      completeness += c.weight;
      present.push(c.label);
    } else {
      missing.push(c.label);
    }
  }
  // 上限 35：权重合计 58，按比例压缩
  completeness = Math.round((completeness / 58) * 35);
  if (present.length) strengths.push(`信息覆盖：${present.slice(0, 4).join("、")}`);
  if (missing.length) gaps.push({ label: `缺少：${missing.slice(0, 4).join("、")}`, impact: "中" });

  // —— 3. 具体性 0-25 ——
  let specificity = 8; // 基础分
  let specificHits = 0;
  for (const re of SPECIFICITY_POSITIVE) {
    if (re.test(text)) specificHits++;
  }
  specificity += Math.min(12, specificHits * 4);

  const sec = jdParsed?.sections || {};
  const respCount = (sec.responsibilities || []).length;
  const reqCount = (sec.requirements || []).length;
  if (respCount >= 3) specificity += 3;
  if (reqCount >= 3) specificity += 2;

  for (const v of VAGUE_PATTERNS) {
    if (v.re.test(text)) {
      specificity -= v.penalty;
      gaps.push({ label: v.label, impact: "低" });
    }
  }
  specificity = Math.max(0, Math.min(25, specificity));
  if (specificHits >= 2) strengths.push("职责表述较具体");

  // —— 4. 风险写作扣分（从满分池 15 起扣，最低 0）——
  let riskScore = 15;
  for (const r of RISK_PATTERNS) {
    if (r.re.test(text)) {
      riskScore -= r.penalty;
      gaps.push({ label: r.label, impact: "高" });
    }
  }
  riskScore = Math.max(0, riskScore);
  if (riskScore >= 12) strengths.push("未见明显高压/模糊招聘话术");

  const score = Math.max(
    0,
    Math.min(100, structure + completeness + specificity + riskScore)
  );

  const summary = [
    `JD质量 ${score}（${gradeLabel(score)}）`,
    `结构${structure}/25 · 完整${completeness}/35 · 具体${specificity}/25 · 风险项${riskScore}/15`,
  ].join("；");

  return {
    score,
    grade: gradeLabel(score),
    subscores: {
      structure,
      completeness,
      specificity,
      risk_writing: riskScore,
    },
    present_fields: present,
    missing_fields: missing,
    strengths: strengths.slice(0, 5),
    gaps: gaps.slice(0, 6),
    summary,
  };
}

export function applyJdQuality(job, jdParsed = null) {
  const quality = scoreJdQuality(job, jdParsed || job.jd_parsed);
  job.jd_quality = quality;
  job.jd_quality_score = quality.score;
  job.jd_quality_grade = quality.grade;
  return quality;
}
