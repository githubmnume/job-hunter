/**
 * sync-tracker.ts
 *
 * Syncs job_cache.json with Track/ files in Obsidian Vault.
 * - Creates Track files for new jobs
 * - Updates frontmatter in existing Track files
 * - Reconciles status between cache and Track files
 *
 * Usage:
 *   node scripts/sync-tracker.ts            # Full sync
 *   node scripts/sync-tracker.ts --status   # Status report only
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.resolve(__dirname, "..", "config.json");
const VAULT_PATH: string = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")).vaultPath;
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");
const TRACK_DIR = path.join(VAULT_PATH, "Track");

interface JobRecord {
  id: string;
  title: string;
  company: string;
  platform: string;
  variant: string;
  match_score: number;
  authenticity_score: number;
  status: string;
  applied_date?: string;
}

function loadJobs(): Record<string, JobRecord> {
  if (!fs.existsSync(CACHE_PATH)) return {};
  return JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
}

function findTrackFile(company: string, title: string): string | null {
  if (!fs.existsSync(TRACK_DIR)) return null;
  const files = fs.readdirSync(TRACK_DIR).filter((f) => f.endsWith(".md"));
  for (const file of files) {
    if (file.includes(company) && file.includes(title.replace(/\s+/g, "").slice(0, 12))) {
      return path.join(TRACK_DIR, file);
    }
  }
  return null;
}

function updateFrontmatter(filePath: string, job: JobRecord): void {
  let content = fs.readFileSync(filePath, "utf-8");

  const updates: Array<[string, string]> = [
    ["platform", job.platform],
    ["status", job.status],
    ["match_score", String(job.match_score)],
    ["authenticity", String(job.authenticity_score)],
  ];

  for (const [key, value] of updates) {
    const regex = new RegExp(`^${key}:.*$`, "m");
    if (content.match(regex)) {
      content = content.replace(regex, `${key}: ${value}`);
    } else {
      // Insert into frontmatter before closing ---
      content = content.replace(
        /\n---\n/,
        `\n${key}: ${value}\n---\n`
      );
    }
  }

  fs.writeFileSync(filePath, content, "utf-8");
}

function fullSync(): void {
  const jobs = loadJobs();
  const jobList = Object.values(jobs);

  if (jobList.length === 0) {
    console.log("No jobs in cache. Run search-jobs.ts first.");
    return;
  }

  if (!fs.existsSync(TRACK_DIR)) {
    fs.mkdirSync(TRACK_DIR, { recursive: true });
  }

  let created = 0;
  let updated = 0;

  for (const job of jobList) {
    const existing = findTrackFile(job.company, job.title);
    if (existing) {
      updateFrontmatter(existing, job);
      updated++;
      console.log(`  ↻ Updated: ${path.basename(existing)} (status: ${job.status})`);
    } else {
      // Suggest creating
      console.log(`  + New: ${job.company} - ${job.title} (run: track-application create ${job.id})`);
      created++;
    }
  }

  console.log(`\n📊 Sync report:`);
  console.log(`   ${updated} Track files updated`);
  console.log(`   ${created} new jobs need Track files (run 'track-application create' to create)`);
}

function statusReport(): void {
  const jobs = loadJobs();
  const jobList = Object.values(jobs);

  console.log(`\n📊 Status Report (${jobList.length} jobs)\n`);

  const byStatus: Record<string, JobRecord[]> = {};
  for (const j of jobList) {
    if (!byStatus[j.status]) byStatus[j.status] = [];
    byStatus[j.status].push(j);
  }

  const order = ["discovered", "saved", "applied", "screening", "interview", "offer", "rejected"];
  for (const s of order) {
    if (byStatus[s] && byStatus[s].length > 0) {
      console.log(`  ${s}: ${byStatus[s].length}`);
    }
  }

  // Check for orphaned Track files (no job in cache)
  if (fs.existsSync(TRACK_DIR)) {
    const trackFiles = fs.readdirSync(TRACK_DIR).filter((f) => f.endsWith(".md"));
    const trackedCompanies = new Set(jobList.map((j) => j.company));
    let orphaned = 0;
    for (const f of trackFiles) {
      const content = fs.readFileSync(path.join(TRACK_DIR, f), "utf-8");
      const companyMatch = content.match(/^company:\s*(.+)$/m);
      if (companyMatch && !trackedCompanies.has(companyMatch[1].trim())) {
        orphaned++;
      }
    }
    if (orphaned > 0) {
      console.log(`\n⚠️  ${orphaned} orphaned Track files (no matching job in cache)`);
    }
  }
}

function main() {
  const arg = process.argv[2];
  if (arg === "--status") {
    statusReport();
  } else {
    fullSync();
  }
}

main();
