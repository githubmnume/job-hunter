/**
 * export-resume.ts — Obsidian Vault → resume.json
 *
 * Usage: node --experimental-strip-types scripts/export-resume.ts [variant-name]
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildResume, writeResume } from "./_resume-lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const OUTPUT_PATH = path.resolve(__dirname, "..", "data", "resume.json");

const variantName = process.argv[2];

try {
  const resume = buildResume(VAULT_PATH, variantName, VARIANTS_PATH);
  writeResume(resume, OUTPUT_PATH);
  const note = variantName ? `variant "${variantName}"` : "all tags";
  console.log(`✅ resume.json generated — ${resume.sections.length} sections (${note})`);
  console.log(`   Output: ${OUTPUT_PATH}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
