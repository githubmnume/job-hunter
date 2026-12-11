/**
 * _hard-filters.js — 搜索入库硬过滤（薪资下限 + 错岗词）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseSalary } from "./_boss-api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREFS_PATH = path.resolve(__dirname, "..", "config", "candidate-preferences.json");
const PREFS_EXAMPLE_PATH = path.resolve(__dirname, "..", "config", "candidate-preferences.example.json");

/** 列表阶段通常看不到，留给初筛 */
const WORK_SCHEDULE_TERMS = new Set(["单休", "大小周", "996"]);

/** 本地配置缺失时的兜底（与 candidate-preferences.example.json 一致的通用值） */
const DEFAULT_PREFS = {
  hard_filter_salary_min: 20000,
  dealbreakers: ["ios", "android", "鸿蒙", "光伏", "电梯", "单休", "大小周", "996"],
};

let cachedPrefs = null;

export function loadHardFilterPrefs() {
  if (!cachedPrefs) {
    if (fs.existsSync(PREFS_PATH)) {
      cachedPrefs = JSON.parse(fs.readFileSync(PREFS_PATH, "utf-8"));
    } else if (fs.existsSync(PREFS_EXAMPLE_PATH)) {
      try {
        cachedPrefs = JSON.parse(fs.readFileSync(PREFS_EXAMPLE_PATH, "utf-8"));
      } catch {
        cachedPrefs = DEFAULT_PREFS;
      }
    } else {
      cachedPrefs = DEFAULT_PREFS;
    }
  }
  return cachedPrefs;
}

export function getHardFilterDealbreakers(prefs = null) {
  const p = prefs || loadHardFilterPrefs();
  return (p.dealbreakers || []).filter((db) => !WORK_SCHEDULE_TERMS.has(db));
}

/** 硬过滤薪资下限（与初筛/打分期望 salary_min 分离，默认 25K） */
export function getHardFilterSalaryMin(variantDef = null, prefs = null) {
  const p = prefs || loadHardFilterPrefs();
  if (variantDef?.hard_filter_salary_min != null) return variantDef.hard_filter_salary_min;
  if (p.hard_filter_salary_min != null) return p.hard_filter_salary_min;
  return 25000;
}

function resolveSalaryMax(job) {
  const max = job.salary_max || 0;
  if (max > 0) return max;
  const desc = job.salaryDesc || job.salary || "";
  if (!desc) return 0;
  return parseSalary(desc).max;
}

function buildListStageText(job) {
  return [
    job.title || job.jobName,
    job.company || job.brandName || job.companyName,
    ...(job.jobLabels || []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * @param {object} job — cache 记录或 Boss 列表卡片
 * @param {object} variantDef
 * @param {object} [prefs]
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function checkHardFilter(job, variantDef, prefs = null) {
  const reasons = [];
  const p = prefs || loadHardFilterPrefs();
  const salaryMin = getHardFilterSalaryMin(variantDef, p);

  const salaryMax = resolveSalaryMax(job);
  if (salaryMax > 0 && salaryMax < salaryMin) {
    reasons.push(`salary_below_min:${salaryMax}<${salaryMin}`);
  }

  const text = buildListStageText(job);
  for (const db of getHardFilterDealbreakers(p)) {
    if (text.includes(String(db).toLowerCase())) {
      reasons.push(`dealbreaker:${db}`);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

export function passesHardFilter(job, variantDef, prefs = null) {
  return checkHardFilter(job, variantDef, prefs).ok;
}
