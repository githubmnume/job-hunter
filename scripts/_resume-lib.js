/**
 * Shared resume parsing / filtering for export-resume & render-pdf
 */

import fs from "fs";
import path from "path";
import matter from "gray-matter";

const TYPE_ORDER = { work: 0, project: 1, skills: 2, education: 3 };

function parseKeyValue(line) {
  const cleaned = line.replace(/^-\s*/, "").trim();
  if (!cleaned) return null;
  const colonIndex = cleaned.indexOf("：") !== -1 ? cleaned.indexOf("：") : cleaned.indexOf(":");
  if (colonIndex === -1) return null;
  return [cleaned.slice(0, colonIndex).trim().toLowerCase(), cleaned.slice(colonIndex + 1).trim()];
}

function extractLocalized(content) {
  const zhMatch = content.match(/## zh\s*\n([\s\S]*?)(?=## en|$)/i);
  const enMatch = content.match(/## en\s*\n([\s\S]*?)$/i);
  return {
    zh: zhMatch ? zhMatch[1].trim() : "",
    en: enMatch ? enMatch[1].trim() : "",
  };
}

function extractBullets(text) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("-"))
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter(Boolean);
}

function toId(filePath, type) {
  const basename = path.basename(filePath, ".md");
  return `${type}-${basename.replace(/\s+/g, "-").toLowerCase()}`;
}

function walkDir(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkDir(fullPath));
    else if (entry.name.endsWith(".md")) results.push(fullPath);
  }
  return results;
}

function parseBasics(filePath) {
  const raw = fs.readFileSync(filePath, "utf-8");
  const { content } = matter(raw);
  const { zh, en } = extractLocalized(content);
  const zhMap = {};
  const enMap = {};
  for (const line of zh.split("\n")) {
    const kv = parseKeyValue(line);
    if (kv) zhMap[kv[0]] = kv[1];
  }
  for (const line of en.split("\n")) {
    const kv = parseKeyValue(line);
    if (kv) enMap[kv[0]] = kv[1];
  }
  const toPerson = (m) => ({
    name: m["姓名"] || m["name"] || "",
    phone: m["电话"] || m["phone"] || "",
    email: m["邮箱"] || m["email"] || "",
    github: m["github"] || undefined,
    website: m["博客/个人网站"] || m["网站"] || m["website"] || undefined,
    location: m["城市"] || m["location"] || undefined,
    years: m["工作年限"] || m["years of experience"] ? parseInt(m["工作年限"] || m["years of experience"]) : undefined,
    education: m["最高学历"] || m["education"] || undefined,
    target: m["求职方向"] || m["target roles"] || undefined,
  });
  return { zh: toPerson(zhMap), en: toPerson(enMap) };
}

function parseSection(filePath, type) {
  const raw = fs.readFileSync(filePath, "utf-8");
  const { data, content } = matter(raw);
  if (!data.type || data.type !== type) return null;
  const { zh, en } = extractLocalized(content);
  return {
    id: toId(filePath, type),
    type,
    tags: data.tags || [],
    parent_company: data.parent_company || undefined,
    date: { start: data.date_start || "", end: data.date_end || "" },
    weight: data.weight || 99,
    zh: {
      company: data.company || undefined,
      title: data.title || undefined,
      bullets: extractBullets(zh),
      summary: data.summary || undefined,
    },
    en: {
      company: data.company_en || undefined,
      title: data.title_en || undefined,
      bullets: extractBullets(en),
      summary: data.summary || undefined,
    },
  };
}

export function sortSections(sections) {
  return [...sections].sort((a, b) => {
    const ta = TYPE_ORDER[a.type] ?? 9;
    const tb = TYPE_ORDER[b.type] ?? 9;
    if (ta !== tb) return ta - tb;
    return a.weight - b.weight;
  });
}

export function companyMatches(parent, companyName = "") {
  if (!parent || !companyName) return false;
  const p = parent.replace(/\s/g, "");
  const c = companyName.replace(/\s/g, "");
  return c.includes(p) || p.includes(c.slice(0, Math.min(4, c.length)));
}

export function filterByVariant(sections, variant) {
  if (!variant) return sections;
  const tagged = sections.filter(
    (s) =>
      s.type === "skills" ||
      s.type === "education" ||
      s.tags.some((tag) => variant.include_tags.includes(tag))
  );
  return sortSections(tagged);
}

export function buildResume(vaultPath, variantName, variantsPath) {
  const contentDir = path.join(vaultPath, "Content");
  if (!fs.existsSync(contentDir)) {
    throw new Error(`Vault Content directory not found: ${contentDir}`);
  }

  let basics = { zh: {}, en: {} };
  const sections = [];

  for (const file of walkDir(contentDir)) {
    const { data } = matter(fs.readFileSync(file, "utf-8"));
    switch (data.type) {
      case "basics":
        basics = parseBasics(file);
        break;
      case "work":
      case "project":
      case "education":
      case "skills": {
        const s = parseSection(file, data.type);
        if (s) sections.push(s);
        break;
      }
    }
  }

  let variant = null;
  if (variantName && variantsPath) {
    const variants = JSON.parse(fs.readFileSync(variantsPath, "utf-8"));
    variant = variants[variantName];
    if (!variant) throw new Error(`Variant "${variantName}" not found`);
  }

  const filtered = variant ? filterByVariant(sections, variant) : sortSections(sections);

  return {
    variant: variantName || null,
    meta: variant
      ? {
          label_zh: variant.label_zh,
          label_en: variant.label_en,
          summary_zh: variant.zh?.summary || "",
          summary_en: variant.en?.summary || "",
          nest_projects: variant.nest_projects ?? false,
        }
      : null,
    basics,
    sections: filtered,
  };
}

export function writeResume(resume, outputPath) {
  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(resume, null, 2), "utf-8");
}
