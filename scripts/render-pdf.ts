/**
 * render-pdf.ts — resume.json → PDF（Chrome CLI / CDP / wkhtmltopdf）
 *
 * Usage: node --experimental-strip-types scripts/render-pdf.ts <variant> <zh|en> [template]
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildResume, companyMatches, writeResume } from "./_resume-lib.js";
import { applyResumeOverlay } from "./_resume-customize.js";
import { renderPdf } from "./_pdf-render.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const TEMPLATES_DIR = path.resolve(__dirname, "..", "templates");
const OUTPUT_DIR: string = cfg.outputDir;

function escape(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolvePath(data: Record<string, unknown>, expr: string): string {
  let val: unknown = data;
  for (const p of expr.split(".")) {
    if (val == null) return "";
    val = (val as Record<string, unknown>)[p];
  }
  return val != null ? String(val) : "";
}

function renderTemplate(template: string, data: Record<string, unknown>): string {
  let result = template;
  result = result.replace(
    /\{\{\{#each\s+(\w+)\}\}([\s\S]*?)\{\{\{\/each\}\}/g,
    (_, key: string, block: string) => {
      const items = data[key];
      if (!Array.isArray(items)) return "";
      return items
        .map((item) =>
          block.replace(/\{\{\{(\w+)\}\}\}/g, (_: string, expr: string) =>
            resolvePath({ value: item } as never, "value." + expr) || ""
          )
        )
        .join("\n");
    }
  );
  result = result.replace(/\{\{\{raw\s+([\w.]+)\}\}\}/g, (_, expr: string) => resolvePath(data, expr));
  result = result.replace(/\{\{\{([\w.]+)\}\}\}/g, (_, expr: string) => escape(resolvePath(data, expr)));
  return result;
}

function formatDate(end: string, isZh: boolean): string {
  if (!end || end === "present") return isZh ? "至今" : "Present";
  return end;
}

function renderBullets(bullets: string[]): string {
  if (!bullets.length) return "";
  return `<ul>\n${bullets.map((b) => `  <li>${escape(b)}</li>`).join("\n")}\n</ul>\n`;
}

function renderWorkItem(section: ResumeSection, lang: "zh" | "en", nested: ResumeSection[], isZh: boolean): string {
  const loc = section[lang];
  const dateRange = section.date.start
    ? `${section.date.start} ~ ${formatDate(section.date.end, isZh)}`
    : "";
  const headerText =
    loc.company && loc.title ? `${loc.company} — ${loc.title}` : loc.company || loc.title || "";

  let html = `<div class="section-item">\n`;
  html += `  <div class="section-header"><span class="company">${escape(headerText)}</span><span class="date">${escape(dateRange)}</span></div>\n`;
  html += renderBullets(loc.bullets).replace(/^/gm, "  ");

  for (const proj of nested) {
    const pl = proj[lang];
    const projTitle = pl.title || pl.company || "";
    html += `  <div class="sub-project">\n`;
    html += `    <div class="sub-title">${escape(isZh ? `代表项目：${projTitle}` : `Key Project: ${projTitle}`)}</div>\n`;
    html += renderBullets(pl.bullets).replace(/^/gm, "    ");
    html += `  </div>\n`;
  }

  html += `</div>\n`;
  return html;
}

function renderProjectItem(section: ResumeSection, lang: "zh" | "en", isZh: boolean): string {
  const loc = section[lang];
  const dateRange = section.date.start
    ? `${section.date.start} ~ ${formatDate(section.date.end, isZh)}`
    : "";
  const headerText =
    loc.company && loc.title ? `${loc.company} — ${loc.title}` : loc.company || loc.title || "";

  let html = `<div class="section-item">\n`;
  html += `  <div class="section-header"><span class="company">${escape(headerText)}</span><span class="date">${escape(dateRange)}</span></div>\n`;
  html += renderBullets(loc.bullets).replace(/^/gm, "  ");
  html += `</div>\n`;
  return html;
}

interface SectionLocalized {
  company?: string;
  title?: string;
  bullets: string[];
}

interface ResumeSection {
  id: string;
  type: string;
  parent_company?: string;
  date: { start: string; end: string };
  zh: SectionLocalized;
  en: SectionLocalized;
}

interface Resume {
  variant: string | null;
  meta: {
    label_zh: string;
    label_en: string;
    summary_zh: string;
    summary_en: string;
    nest_projects: boolean;
  } | null;
  basics: {
    zh: Record<string, unknown>;
    en: Record<string, unknown>;
  };
  sections: ResumeSection[];
}

function buildSectionsHtml(resume: Resume, lang: "zh" | "en"): string {
  const isZh = lang === "zh";
  const nest = resume.meta?.nest_projects ?? false;
  const works = resume.sections.filter((s) => s.type === "work");
  const projects = resume.sections.filter((s) => s.type === "project");
  const skills = resume.sections.filter((s) => s.type === "skills");
  const education = resume.sections.filter((s) => s.type === "education");

  const nestedIds = new Set<string>();
  let html = "";

  const summary = isZh ? resume.meta?.summary_zh : resume.meta?.summary_en;
  if (summary) {
    html += `<h2>${escape(isZh ? "个人简介" : "Summary")}</h2>\n`;
    html += `<p class="summary">${escape(summary)}</p>\n`;
  }

  if (works.length) {
    html += `<h2>${escape(isZh ? "工作经历" : "Work Experience")}</h2>\n`;
    for (const work of works) {
      let nested: ResumeSection[] = [];
      if (nest) {
        nested = projects.filter((p) => {
          const match = companyMatches(p.parent_company, work[lang].company);
          if (match) nestedIds.add(p.id);
          return match;
        });
      }
      html += renderWorkItem(work, lang, nested, isZh);
    }
  }

  const standalone = nest ? projects.filter((p) => !nestedIds.has(p.id)) : projects;
  if (standalone.length) {
    html += `<h2>${escape(isZh ? "项目经验" : "Projects")}</h2>\n`;
    for (const proj of standalone) html += renderProjectItem(proj, lang, isZh);
  }

  if (skills.length) {
    html += `<h2>${escape(isZh ? "技能" : "Skills")}</h2>\n`;
    for (const s of skills) html += renderBullets(s[lang].bullets);
  }

  if (education.length) {
    html += `<h2>${escape(isZh ? "教育背景" : "Education")}</h2>\n`;
    for (const e of education) html += renderBullets(e[lang].bullets);
  }

  return html;
}

async function main() {
  const argv = process.argv.slice(2);
  const variantName = argv[0];
  const lang = argv[1] as "zh" | "en";
  const templateName = argv[2] || "classic";
  const forJobIdx = argv.indexOf("--for-job");
  const forJobId = forJobIdx >= 0 ? argv[forJobIdx + 1] : null;

  if (!variantName || !lang) {
    console.error("Usage: node scripts/render-pdf.ts <variant> <zh|en> [template] [--for-job <job-id>]");
    process.exit(1);
  }

  let resume = buildResume(cfg.vaultPath, variantName, VARIANTS_PATH) as Resume;

  if (forJobId) {
    const overlayPath = path.resolve(__dirname, "..", "db", "resume-overlays", `${forJobId}.json`);
    if (fs.existsSync(overlayPath)) {
      const payload = JSON.parse(fs.readFileSync(overlayPath, "utf-8"));
      resume = applyResumeOverlay(resume, payload.overlay) as Resume;
      console.log(`🎯 已应用岗位 overlay: ${forJobId}`);
    } else {
      console.warn(`⚠️  未找到 overlay ${overlayPath}，使用标准 ${variantName} 简历`);
    }
  }

  writeResume(resume, RESUME_PATH);

  const sectionsHtml = buildSectionsHtml(resume, lang);
  const basics = resume.basics[lang];
  const label = lang === "zh" ? resume.meta?.label_zh : resume.meta?.label_en;

  const contactParts = [basics.phone, basics.email, basics.location].filter(Boolean);
  const data = {
    name: basics.name,
    phone: basics.phone || "",
    email: basics.email || "",
    github: basics.github || "",
    website: basics.website || "",
    location: basics.location || "",
    education: basics.education || "",
    years: basics.years ? `${basics.years}${lang === "zh" ? "年经验" : " yrs"}` : "",
    target: basics.target || label || variantName,
    variant_label: label || variantName,
    contact_line: contactParts.join("  ·  "),
    sections_html: sectionsHtml,
  };

  const templatePath = path.join(TEMPLATES_DIR, `${templateName}.html`);
  if (!fs.existsSync(templatePath)) {
    console.error(`Template not found: ${templatePath}`);
    process.exit(1);
  }

  const html = renderTemplate(fs.readFileSync(templatePath, "utf-8"), data);

  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const htmlPath = path.join(OUTPUT_DIR, `_temp-${variantName}-${lang}-${templateName}.html`);
  const pdfSuffix = forJobId ? `-for-${forJobId.replace(/^boss-/, "").slice(0, 12)}` : "";
  const pdfPath = path.join(OUTPUT_DIR, `${variantName}${pdfSuffix}-${lang}-${templateName}.pdf`);
  fs.writeFileSync(htmlPath, html, "utf-8");

  console.log(`📄 Sections: ${resume.sections.length} (${variantName})`);
  console.log(`🖨️  Rendering PDF...`);

  try {
    const result = await renderPdf(htmlPath, pdfPath);
    console.log(`✅ PDF generated (${result.engine}): ${result.pdfPath}`);
  } catch (e) {
    console.warn(`⚠️  ${(e as Error).message}`);
    console.log(`📂 HTML 预览: ${htmlPath}`);
    process.exit(1);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
