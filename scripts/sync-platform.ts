/**
 * sync-platform.ts
 *
 * Fills online resume forms using Playwright browser automation.
 *
 * Usage: npx tsx scripts/sync-platform.ts <variant> <platform>
 *   Example: npx tsx scripts/sync-platform.ts architect boss
 *
 * Requires: Playwright (browser automation)
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── Config ─────────────────────────────────────────────────────────

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const rawConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));

const RESUME_PATH = path.resolve(__dirname, "..", "data", "resume.json");
const VARIANTS_PATH = path.resolve(__dirname, "..", "config", "variants.json");
const PLATFORMS_PATH = path.resolve(__dirname, "..", "config", "platforms.json");

// ── Placeholder (Playwright integration to be implemented) ─────────

function syncPlaceholder(
  variantName: string,
  platformKey: string,
  platformDef: any,
  resume: any
): void {
  console.log(`\n🔄 Syncing variant "${variantName}" to ${platformDef.name}...\n`);

  const basics = resume.basics.zh;
  console.log(`   Name: ${basics.name}`);
  console.log(`   Phone: ${basics.phone}`);
  console.log(`   Email: ${basics.email}`);
  console.log(`   Sections: ${resume.sections.length} entries`);

  if (!platformDef.resume_url) {
    console.log(`   ⚠️  No resume URL configured for ${platformDef.name}`);
    console.log(`   (Playwright automation to be implemented)\n`);
    return;
  }

  console.log(`   Resume URL: ${platformDef.resume_url}`);
  console.log(`\n   In production, this would:`);
  console.log(`   1. Launch Playwright browser`);
  console.log(`   2. Navigate to ${platformDef.resume_url}`);
  console.log(`   3. Fill form fields per platforms.json selectors`);
  console.log(`   4. Submit/save\n`);
}

// ── Main ───────────────────────────────────────────────────────────

function main() {
  const variantName = process.argv[2];
  const platformKey = process.argv[3];

  if (!variantName || !platformKey) {
    console.error(
      "Usage: npx tsx scripts/sync-platform.ts <variant> <platform>"
    );
    console.error("  Platforms: boss, liepin, linkedin, lagou, maimai, zhilian, 51job");
    process.exit(1);
  }

  // Check prerequisites
  if (!fs.existsSync(RESUME_PATH)) {
    console.error("resume.json not found. Run export-resume.ts first.");
    process.exit(1);
  }

  const resume = JSON.parse(fs.readFileSync(RESUME_PATH, "utf-8"));
  const variants = JSON.parse(fs.readFileSync(VARIANTS_PATH, "utf-8"));
  const platforms = JSON.parse(fs.readFileSync(PLATFORMS_PATH, "utf-8"));

  if (!variants[variantName]) {
    console.error(`Variant "${variantName}" not found.`);
    process.exit(1);
  }
  if (!platforms[platformKey]) {
    console.error(`Platform "${platformKey}" not found.`);
    process.exit(1);
  }

  syncPlaceholder(
    variantName,
    platformKey,
    platforms[platformKey],
    resume
  );
}

main();
