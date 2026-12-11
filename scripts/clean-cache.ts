/**
 * clean-cache.ts — 清理 mock 数据、非 Boss 平台、重复岗位
 *
 * Usage: node --experimental-strip-types scripts/clean-cache.ts [--dry-run]
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exportKanban } from "./_kanban.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_PATH = path.resolve(__dirname, "..", "db", "job_cache.json");

function isMock(job: any): boolean {
  const url = job.url || "";
  const id = job.id || "";
  if (/sample\d*\.html/i.test(url)) return true;
  if (job.company === "某创业公司") return true;
  if (job.company === "字节跳动" && job.title?.includes("后端架构")) return true;
  if (id.includes("字节跳动") || id.includes("某创业")) return true;
  return false;
}

function normalize(s: string): string {
  return (s || "").replace(/\s+/g, "").toLowerCase();
}

function extractEncFromUrl(url: string): string | null {
  const m = (url || "").match(/job_detail\/([^./]+)/);
  if (!m) return null;
  return m[1].length <= 40 ? m[1] : null;
}

function groupKey(job: any): string {
  const company = normalize(job.company);
  const title = normalize(job.title);
  if (company && title) return `ct:${company}|${title}`;
  const enc = job.encrypt_job_id || extractEncFromUrl(job.url);
  if (enc) return `enc:${enc}`;
  return `id:${job.id}`;
}

function pickNewer(a: any, b: any): any {
  const ta = new Date(a.last_refreshed || a.first_seen || 0).getTime();
  const tb = new Date(b.last_refreshed || b.first_seen || 0).getTime();
  return tb >= ta ? b : a;
}

function main() {
  const dryRun = process.argv.includes("--dry-run");
  if (!fs.existsSync(CACHE_PATH)) {
    console.log("job_cache.json 不存在，无需清理");
    return;
  }

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf-8"));
  const before = Object.keys(cache).length;

  const kept: Record<string, any> = {};
  let removedMock = 0;
  let removedPlatform = 0;
  let removedDup = 0;

  // 第一遍：去掉 mock 和非 boss
  for (const [id, job] of Object.entries<any>(cache)) {
    if (job.platform !== "boss") {
      removedPlatform++;
      continue;
    }
    if (isMock(job)) {
      removedMock++;
      continue;
    }
    kept[id] = job;
  }

  // 第二遍：公司+岗位 / encryptJobId 去重
  const groups = new Map<string, any>();
  for (const job of Object.values(kept)) {
    const key = groupKey(job);
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, job);
      continue;
    }
    removedDup++;
    groups.set(key, pickNewer(prev, job));
  }

  const final: Record<string, any> = {};
  for (const job of groups.values()) {
    const enc =
      job.encrypt_job_id ||
      extractEncFromUrl(job.url) ||
      (job.id?.startsWith("boss-") && job.id.length < 50 ? job.id.slice(5) : null);
    const newId = enc && enc.length <= 40 ? `boss-${enc}` : job.id;
    final[newId] = { ...job, id: newId };
    if (enc && enc.length <= 40) final[newId].encrypt_job_id = enc;
  }

  const after = Object.keys(final).length;

  console.log("🧹 清理 job_cache.json");
  console.log(`   清理前: ${before} 条`);
  console.log(`   移除 mock: ${removedMock}`);
  console.log(`   移除非 Boss: ${removedPlatform}`);
  console.log(`   合并重复: ${removedDup}`);
  console.log(`   清理后: ${after} 条`);

  if (dryRun) {
    console.log("\n(dry-run，未写入文件)");
    return;
  }

  fs.writeFileSync(CACHE_PATH, JSON.stringify(final, null, 2), "utf-8");
  try {
    exportKanban(true);
    console.log("✅ 已写入 job_cache.json，Kanban 已更新");
  } catch (e: any) {
    console.log("✅ 已写入 job_cache.json（Kanban 更新失败: " + e.message + "）");
  }
}

main();
