/**
 * _json-builders.js — greet / customize-resume 的工具化 JSON 契约（纯函数）
 */

/** greet 的 items（[{ job, g }]）→ { variant, count, style, items, note } */
export function buildGreetingJson(variant, items, opts = {}) {
  return {
    variant,
    count: items.length,
    style: opts.style || "all",
    items: items.map(({ job, g }) => ({
      jobId: job.id,
      company: job.company,
      title: job.title,
      short: g.short,
      standard: g.standard,
      bold: g.bold,
      enShort: g.en_short,
      enStandard: g.en_standard,
    })),
    note: "只生成，发送需人工",
  };
}

/** customize 的 items（[{ job, plan }]）→ { variant, count, items } */
export function buildCustomizeJson(variant, items) {
  return {
    variant,
    count: items.length,
    items: items.map(({ job, plan }) => ({
      jobId: job.id,
      company: job.company,
      title: job.title,
      summarySuggested: plan?.summary?.suggested || "",
      checklist: plan?.checklist || [],
      overlayPath: job.resume_customize?.overlay_path || null,
    })),
  };
}
