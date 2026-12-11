/**
 * _screening.js — JD 初筛（参考求职 Agent 框架，规则化实现）
 *
 * 原则：不追求 100% 匹配；硬门槛优先；识别岗位质量风险。
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREFS_PATH = path.resolve(__dirname, "..", "config", "candidate-preferences.json");

const QUALITY_RISK_PATTERNS = [
  { re: /抗压|高强度|狼性|能加班|接受加班|996|大小周|单休|早10晚10/, label: "强调高压/高强度工作模式", severity: "high" },
  { re: /职责.*(兼|同时|各类|全能|什么都|一条龙)/, label: "职责过杂/一人多岗", severity: "medium" },
  { re: /(总监|负责人|经理).{0,8}(执行|打杂|全栈|运维|测试)/, label: "职级与职责可能不匹配", severity: "medium" },
  { re: /精通.{10,}|熟悉.{5,}.*熟悉/, label: "技能栈要求过多", severity: "medium" },
  { re: /面议|薪资面议|待遇面议/, label: "薪资不透明", severity: "low" },
  { re: /人才库|储备|多个方向|择优录取/, label: "疑似人才池/方向不清", severity: "medium" },
  { re: /业务目标不清|暂无|待定/, label: "业务目标描述模糊", severity: "low" },
];

const HARD_GATE_PATTERNS = {
  master_degree: /硕士|研究生及以上|985|211.*硕/,
  fresh_grad: /应届|在校生|实习/,
  english_must: /英语.*(流利|工作语言|母语)|cet-6|雅思|托福/i,
  onsite_only: /驻场|现场办公|不接受远程|必须到岗/,
  heavy_travel: /频繁出差|长期出差|出差.*50%|常驻海外/,
};

function loadPrefs() {
  if (!fs.existsSync(PREFS_PATH)) return {};
  return JSON.parse(fs.readFileSync(PREFS_PATH, "utf-8"));
}

function resumeText(resume) {
  return [
    resume?.meta?.summary_zh || "",
    JSON.stringify(resume?.sections || []),
    resume?.basics?.zh?.target || "",
  ]
    .join("\n")
    .toLowerCase();
}

function includesAny(text, terms) {
  const lower = (text || "").toLowerCase();
  return terms.some((t) => lower.includes(t.toLowerCase()));
}

function extractYearsReq(text) {
  const m = (text || "").match(/(\d+)\s*年(?:以上|及以上|\+)?/);
  return m ? parseInt(m[1], 10) : null;
}

/** 要求分类：必须项 / 核心 / 可补足 / 加分 / 模糊风险 */
export function classifyJdRequirements(jdParsed) {
  const sec = jdParsed?.sections || {};
  const out = {
    must_have: [],
    core_responsibilities: [...(sec.responsibilities || [])],
    fillable: [],
    nice_to_have: [...(sec.nice_to_have || [])],
    fuzzy_risk: [],
  };

  const classifyLine = (line) => {
    if (/加分|优先|了解即可|熟悉者优先|有.*经验优先|更佳/.test(line)) return "nice_to_have";
    if (/抗压|弹性工作|能适应|出差|狼性|高强度|单休|大小周/.test(line)) return "fuzzy_risk";
    if (/必须|硬性|统招|及以上|cet|英语.*流利|\d+年(?:以上|及以上)/.test(line)) return "must_have";
    if (/精通|深入|熟练掌握|丰富经验/.test(line)) return "must_have";
    if (/负责|主导|带领|推进|设计|建设|管理|协调|治理/.test(line)) return "core";
    return "fillable";
  };

  for (const req of sec.requirements || []) {
    const cat = classifyLine(req);
    out[cat === "core" ? "core_responsibilities" : cat].push(req);
  }

  for (const other of sec.other || []) {
    const cat = classifyLine(other);
    if (cat === "core") out.core_responsibilities.push(other);
    else out[cat].push(other);
  }

  return out;
}

function inferJobFocus(jdParsed, classified) {
  const all = [
    ...classified.core_responsibilities,
    ...classified.must_have,
    ...(jdParsed?.sections?.requirements || []),
  ].join(" ");

  const topSkills = (jdParsed?.keywords || []).slice(0, 5);
  const problem =
    classified.core_responsibilities[0] ||
    jdParsed?.summary?.slice(0, 80) ||
    "待从 JD 进一步确认业务目标";

  const daily =
    classified.core_responsibilities.slice(0, 2).join("；") ||
    "以 JD 核心职责为准，面试时需追问日常节奏";

  return {
    problem_to_solve: problem,
    daily_work: daily,
    top_capabilities: topSkills.length ? topSkills : ["待补充"],
  };
}

function scoreHardGates(job, prefs, jdText) {
  let score = 20;
  const issues = [];
  const blockers = [];

  const text = `${job.title} ${jdText} ${job.city || ""}`;
  const yearsReq = extractYearsReq(text);
  const userYears = prefs.years || 13;

  if (yearsReq && userYears < yearsReq) {
    blockers.push(`年限硬门槛：要求 ${yearsReq} 年，当前约 ${userYears} 年`);
    score -= 12;
  }

  if (HARD_GATE_PATTERNS.master_degree.test(text) && prefs.education === "本科") {
    blockers.push("学历硬门槛：要求硕士及以上");
    score -= 10;
  }

  if (HARD_GATE_PATTERNS.fresh_grad.test(text) && userYears >= 5) {
    blockers.push("岗位面向应届/实习，与资深背景不匹配");
    score -= 15;
  }

  if (HARD_GATE_PATTERNS.english_must.test(text)) {
    issues.push("语言要求偏高，需确认是否硬性");
    score -= 4;
  }

  const jobCity = (job.city || "").replace(/市$/, "");
  const remoteOk = prefs.accept_remote && /远程|居家|不限地点/.test(text);
  const cityOk =
    !jobCity ||
    jobCity.includes(prefs.location?.replace(/市$/, "") || "成都") ||
    (prefs.preferred_cities || []).some((c) => jobCity.includes(c.replace(/市$/, ""))) ||
    remoteOk;

  if (!cityOk && !remoteOk) {
    issues.push(`地点冲突：岗位在 ${job.city}，偏好 ${prefs.location}`);
    score -= 6;
  }

  const salaryMax = job.salary_max || 0;
  const expectMin = prefs.salary_min || 35000;
  if (salaryMax > 0 && salaryMax < expectMin * 0.85) {
    issues.push(`薪资上限 ${salaryMax} 低于期望下限 ${expectMin}`);
    score -= 8;
  }

  for (const db of prefs.dealbreakers || []) {
    if (text.toLowerCase().includes(db.toLowerCase())) {
      if (["单休", "大小周", "996"].includes(db)) blockers.push(`不能接受的条件：${db}`);
      else issues.push(`踩中排斥项：${db}`);
      score -= db.length <= 3 ? 8 : 5;
    }
  }

  return { score: Math.max(0, score), issues, blockers };
}

function scoreCoreCapability(jdParsed, classified, rText, prefs) {
  let score = 0;
  const hits = [];
  const gaps = [];

  const coreItems = [
    ...classified.core_responsibilities,
    ...classified.must_have,
  ];
  const checkItems = coreItems.length ? coreItems : (jdParsed?.sections?.requirements || []);

  if (!checkItems.length) {
    for (const skill of prefs.core_skills || []) {
      if ((jdParsed?.keywords || []).some((k) => k.toLowerCase().includes(skill))) {
        if (rText.includes(skill)) hits.push(skill);
        else gaps.push({ label: skill, type: "fillable", impact: "中" });
      }
    }
    const ratio = hits.length / Math.max(1, hits.length + gaps.length);
    score = Math.round(ratio * 25);
    return { score, hits, gaps, core_match_ratio: ratio };
  }

  let matched = 0;
  for (const item of checkItems) {
    const lower = item.toLowerCase();
    const coreHit = (prefs.core_skills || []).some((s) => lower.includes(s) && rText.includes(s));
    const fillable = (prefs.fillable_skills || []).some((s) => lower.includes(s));
    const genericMgmt = /管理|团队|项目|跨部门|架构|java|后端/.test(item) && rText.includes(item.slice(0, 2).toLowerCase());

    if (coreHit || genericMgmt) {
      matched++;
      hits.push(item.slice(0, 60));
    } else if (fillable) {
      gaps.push({ label: item.slice(0, 60), type: "可补足缺口", impact: "中", remedy: "简历中补充相关项目或学习经历" });
      matched += 0.5;
    } else if (/必须|硬性|统招|硕士|\d+年以上/.test(item)) {
      gaps.push({ label: item.slice(0, 60), type: "致命缺口", impact: "高", remedy: "硬门槛，需确认或放弃" });
    } else {
      gaps.push({ label: item.slice(0, 60), type: "简历表达缺口", impact: "低", remedy: "定制简历时改写相关经历关键词" });
      matched += 0.35;
    }
  }

  const ratio = matched / checkItems.length;
  // 70% 核心职责可胜任即可给较高分
  if (ratio >= 0.7) score = 18 + Math.round((ratio - 0.7) * 23);
  else score = Math.round(ratio * 25);

  return { score: Math.min(25, score), hits, gaps, core_match_ratio: ratio };
}

function scoreNarrative(rText, prefs) {
  let score = 0;
  const stories = [];
  for (const p of prefs.highlight_projects || []) {
    if (rText.includes(p.toLowerCase().slice(0, 4)) || rText.includes(p.toLowerCase())) {
      stories.push(p);
      score += 3;
    }
  }
  if (/管理|负责人|经理|主导|跨部门/.test(rText)) score += 3;
  return { score: Math.min(15, score), stories };
}

function scoreGrowthReward(job, prefs) {
  let score = 8;
  const notes = [];

  const max = job.salary_max || 0;
  const min = job.salary_min || 0;
  const expect = prefs.salary_min || 35000;

  if (max >= expect) {
    score += 4;
    notes.push("薪资上限达预期");
  } else if (max > 0 && max < expect * 0.9) {
    score -= 4;
    notes.push("薪资回报偏弱");
  }

  if (/技术负责人|研发经理|架构|总监/.test(job.title || "")) {
    score += 2;
    notes.push("职级方向匹配");
  }

  if (/hr|人事|saas|企业|出海|payroll|财务|支付/.test((job.jd_text || "").toLowerCase())) {
    score += 1;
    notes.push("行业/领域有延续性");
  }

  return { score: Math.max(0, Math.min(15, score)), notes };
}

function scoreJobQuality(job, jdText) {
  let score = 12;
  const risks = [];

  for (const p of QUALITY_RISK_PATTERNS) {
    if (p.re.test(jdText)) {
      risks.push({ label: p.label, severity: p.severity });
      score -= p.severity === "high" ? 4 : p.severity === "medium" ? 2 : 1;
    }
  }

  const auth = job.authenticity_score || 70;
  if (auth >= 85) score += 2;
  else if (auth < 60) {
    score -= 3;
    risks.push({ label: "真实度偏低，疑似 ghost 信号", severity: "high" });
  }

  if ((job.jd_text || "").length < 120) {
    score -= 2;
    risks.push({ label: "JD 信息过少，回报/团队不透明", severity: "medium" });
  }

  if (!risks.length) risks.push({ label: "未发现明显风险", severity: "none" });

  return { score: Math.max(0, Math.min(15, score)), risks };
}

function scoreInterviewRoi(total, blockers, conclusion) {
  if (blockers.length) return { score: 1, note: "硬门槛冲突，面试投入性价比低" };
  if (conclusion === "值得重点投") return { score: 9, note: "匹配较好，值得准备面试" };
  if (conclusion === "可以投") return { score: 7, note: "可投，面试前补齐 2-3 个缺口即可" };
  if (conclusion === "谨慎投") return { score: 4, note: "先在线沟通确认再决定是否深度准备" };
  return { score: 2, note: "不建议投入面试准备时间" };
}

function deriveConclusion(total, blockers, coreRatio) {
  if (blockers.length) return "不建议投";
  if (total >= 72 && coreRatio >= 0.55) return "值得重点投";
  if (total >= 55 && coreRatio >= 0.45) return "可以投";
  if (total >= 40) return "谨慎投";
  return "不建议投";
}

function buildApplyAdvice(conclusion, screening) {
  const heavy = conclusion === "值得重点投";
  const ok = conclusion === "可以投" || heavy;
  const hits = screening.match_points.slice(0, 3).map((h) => h.label || h);

  return {
    should_apply: conclusion !== "不建议投",
    customize_resume: ok,
    referral_worth: heavy,
    interview_prep_worth: ok,
    resume_highlight: hits.length ? hits : ["跨部门项目推进", "领域建模与架构", "Core HR/Payroll 交付"],
    resume_downplay: screening.gaps
      .filter((g) => g.type === "可补足缺口" || g.impact === "低")
      .slice(0, 2)
      .map((g) => g.label),
    interview_questions: [
      "团队规模、汇报关系与当前最急的业务目标是什么？",
      "这个岗位入职 90 天如何定义成功？",
      screening.gaps[0]
        ? `JD 提到「${(screening.gaps[0].label || "").slice(0, 20)}」，团队目前如何解决？`
        : "日常协作节奏与跨部门边界如何划分？",
    ],
  };
}

/**
 * @returns 完整初筛结果（写入 job.screening / match_details.screening）
 */
export function buildScreening(job, resume, jdParsed, variantDef = {}) {
  const prefs = { ...loadPrefs(), salary_min: variantDef.search_salary_min || loadPrefs().salary_min };
  const rText = resumeText(resume);
  const jdText = job.jd_text || "";
  const classified = classifyJdRequirements(jdParsed);
  const jobFocus = inferJobFocus(jdParsed, classified);

  const hard = scoreHardGates(job, prefs, jdText);
  const core = scoreCoreCapability(jdParsed, classified, rText, prefs);
  const narrative = scoreNarrative(rText, prefs);
  const growth = scoreGrowthReward(job, prefs);
  const quality = scoreJobQuality(job, jdText);

  const subscores = {
    hard_gate: hard.score,
    core_capability: core.score,
    narrative: narrative.score,
    growth_reward: growth.score,
    job_quality: quality.score,
    interview_roi: 0,
  };

  let total =
    subscores.hard_gate +
    subscores.core_capability +
    subscores.narrative +
    subscores.growth_reward +
    subscores.job_quality;

  const conclusion = deriveConclusion(total, hard.blockers, core.core_match_ratio);
  const roi = scoreInterviewRoi(total, hard.blockers, conclusion);
  subscores.interview_roi = roi.score;
  total += roi.score;

  const score_reason =
    hard.blockers.length > 0
      ? `存在 ${hard.blockers.length} 项硬门槛冲突，总分受限`
      : core.core_match_ratio >= 0.7
        ? `核心职责约 ${Math.round(core.core_match_ratio * 100)}% 可讲述，整体值得投入`
        : `核心匹配约 ${Math.round(core.core_match_ratio * 100)}%，${quality.risks[0]?.label || "需结合回报判断"}`;

  const match_points = core.hits.slice(0, 5).map((h) => ({
    label: typeof h === "string" ? h : h.label,
    why: "简历中有可讲述的对应经历",
  }));

  if (narrative.stories.length) {
    match_points.push({
      label: narrative.stories[0],
      why: "代表项目与 JD 方向一致",
    });
  }

  const screening = {
    conclusion,
    total_score: Math.min(100, total),
    score_reason,
    subscores,
    classified,
    job_focus: jobFocus,
    hard_gate: { issues: hard.issues, blockers: hard.blockers },
    match_points: match_points.slice(0, 5),
    gaps: core.gaps.slice(0, 4),
    risk_signals: quality.risks,
    growth_notes: growth.notes,
    apply_advice: null,
    final_summary: [],
  };

  screening.apply_advice = buildApplyAdvice(conclusion, screening);
  screening.final_summary = [
    conclusion === "不建议投"
      ? "整体不适合当前阶段重点投入"
      : conclusion === "值得重点投"
        ? "岗位与履历方向较契合，可优先投入"
        : "岗位有一定匹配度，但需取舍",
    score_reason,
    screening.apply_advice.should_apply
      ? `建议：${screening.apply_advice.customize_resume ? "定制简历后投递" : "可标准简历试探"}，${screening.apply_advice.interview_prep_worth ? "并预留面试准备时间" : "先低投入试探"}`
      : "建议：跳过，把时间留给更匹配的机会",
  ];

  return screening;
}
