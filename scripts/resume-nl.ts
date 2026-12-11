/**
 * resume-nl.ts — 自然语言 / 默认偏好 → 生成 PDF
 *
 * Usage:
 *   node --experimental-strip-types scripts/resume-nl.ts
 *   node --experimental-strip-types scripts/resume-nl.ts "生成技术经理中文版简历"
 *   node --experimental-strip-types scripts/resume-nl.ts tech-manager zh classic
 */

import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PREFS_PATH = path.resolve(ROOT, "config", "resume-preferences.json");
const VARIANTS_PATH = path.resolve(ROOT, "config", "variants.json");

interface Prefs {
  default_variant: string;
  default_lang: string;
  default_template: string;
  variant_aliases: Record<string, string[]>;
  lang_aliases: Record<string, string[]>;
  template_aliases: Record<string, string[]>;
}

function loadPrefs(): Prefs {
  return JSON.parse(fs.readFileSync(PREFS_PATH, "utf-8"));
}

function loadVariantIds(): string[] {
  return Object.keys(JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8")));
}

function matchAlias(text: string, aliases: Record<string, string>): string | null {
  const lower = text.toLowerCase();
  for (const [id, words] of Object.entries(aliases)) {
    for (const w of words) {
      if (lower.includes(w.toLowerCase())) return id;
    }
  }
  return null;
}

function parseNaturalLanguage(text: string, prefs: Prefs, variantIds: string[]): {
  variant: string;
  lang: string;
  template: string;
} {
  let variant = prefs.default_variant;
  let lang = prefs.default_lang;
  let template = prefs.default_template;

  const vAlias = matchAlias(text, prefs.variant_aliases);
  if (vAlias) variant = vAlias;

  const lAlias = matchAlias(text, prefs.lang_aliases);
  if (lAlias) lang = lAlias;

  const tAlias = matchAlias(text, prefs.template_aliases);
  if (tAlias) template = tAlias;

  // 直接写 variant id 也认
  for (const id of variantIds) {
    if (text.toLowerCase().includes(id)) variant = id;
  }
  if (/\bzh\b/i.test(text)) lang = "zh";
  if (/\ben\b/i.test(text)) lang = "en";

  return { variant, lang, template };
}

function parseArgs(argv: string[], prefs: Prefs, variantIds: string[]): {
  variant: string;
  lang: string;
  template: string;
  source: string;
} {
  if (argv.length === 0) {
    return {
      variant: prefs.default_variant,
      lang: prefs.default_lang,
      template: prefs.default_template,
      source: "default preferences",
    };
  }

  // 显式三参数：tech-manager zh classic
  if (variantIds.includes(argv[0])) {
    return {
      variant: argv[0],
      lang: argv[1] || prefs.default_lang,
      template: argv[2] || prefs.default_template,
      source: "explicit args",
    };
  }

  // 其余当自然语言
  const text = argv.join(" ");
  const parsed = parseNaturalLanguage(text, prefs, variantIds);
  return { ...parsed, source: `natural language: "${text}"` };
}

function runRender(variant: string, lang: string, template: string) {
  const r = spawnSync(
    "node",
    ["--experimental-strip-types", path.join("scripts", "render-pdf.ts"), variant, lang, template],
    { cwd: ROOT, stdio: "inherit", encoding: "utf-8" }
  );
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const prefs = loadPrefs();
const variantIds = loadVariantIds();
const argv = process.argv.slice(2);
const { variant, lang, template, source } = parseArgs(argv, prefs, variantIds);

if (!variantIds.includes(variant)) {
  console.error(`Unknown variant: ${variant}. Available: ${variantIds.join(", ")}`);
  process.exit(1);
}

const label = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"))[variant]?.label_zh || variant;
console.log(`📋 简历生成 · ${label} · ${lang} · ${template}`);
console.log(`   (${source})`);

runRender(variant, lang, template);

const pdfPath = path.join(ROOT, "output", `${variant}-${lang}-${template}.pdf`);
const htmlPath = path.join(ROOT, "output", `_temp-${variant}-${lang}-${template}.html`);

if (fs.existsSync(pdfPath)) {
  console.log(`\n✅ PDF → ${pdfPath}`);
} else if (fs.existsSync(htmlPath)) {
  console.log(`\n📂 HTML 预览 → ${htmlPath}`);
  console.log(`   （PDF 未生成，可在浏览器 Cmd+P 另存）`);
  process.exit(1);
}
