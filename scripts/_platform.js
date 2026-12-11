/**
 * _platform.js — Platform adapter interface
 *
 * Each platform (boss, liepin, linkedin, lagou, ...) implements this interface.
 * Core scripts (search-jobs, track-application) call into adapters via dispatch.
 *
 * Adapter contract:
 *   - search(variantDef, options): Promise<RawJob[]>
 *   - normalize(raw): NormalizedJob
 *   - healthCheck(): Promise<{ healthy: boolean, reason?: string }>
 *
 * RawJob fields:
 *   { id, title, company, salary_text, url, city, jd_text, posted_at? }
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class RateLimiter {
  constructor({ minIntervalMs = 3000, dailyLimit = 50, baseDir = path.resolve(__dirname, "..") } = {}) {
    this.minIntervalMs = minIntervalMs;
    this.dailyLimit = dailyLimit;
    this.lastCall = 0;
    this.todayCount = 0;
    this.todayDate = new Date().toISOString().split("T")[0];
    this.stateFile = path.resolve(baseDir, "db", ".rate_state.json");
    this._loadState();
  }

  _loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const s = JSON.parse(fs.readFileSync(this.stateFile, "utf-8"));
        if (s.date === this.todayDate) {
          this.todayCount = s.count || 0;
          this.lastCall = s.lastCall || 0;
        }
      }
    } catch {}
  }

  _saveState() {
    try {
      const dir = path.dirname(this.stateFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify({
        date: this.todayDate,
        count: this.todayCount,
        lastCall: this.lastCall,
      }), "utf-8");
    } catch {}
  }

  async wait() {
    const now = Date.now();
    const elapsed = now - this.lastCall;
    if (elapsed < this.minIntervalMs) {
      const waitMs = this.minIntervalMs - elapsed;
      console.log(`   ⏱  Rate limiter: waiting ${(waitMs/1000).toFixed(1)}s`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (this.todayCount >= this.dailyLimit) {
      throw new Error(`Daily limit reached (${this.dailyLimit}). Run again tomorrow.`);
    }
    this.lastCall = Date.now();
    this.todayCount++;
    this._saveState();
  }

  reset() {
    this.todayCount = 0;
    this._saveState();
  }

  status() {
    return {
      todayCount: this.todayCount,
      dailyLimit: this.dailyLimit,
      remaining: Math.max(0, this.dailyLimit - this.todayCount),
    };
  }
}

const USER_AGENTS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
];

export function pickUserAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

export function parseSalary(salaryText) {
  if (!salaryText) return { min: 0, max: 0 };
  // "30-50K·15薪" or "30-50K" or "15-30K·13薪"
  const match = salaryText.match(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*([Kk万])/);
  if (!match) return { min: 0, max: 0 };
  const min = parseFloat(match[1]);
  const max = parseFloat(match[2]);
  const unit = match[3];
  const multiplier = unit === "万" ? 10000 : 1000;
  return {
    min: Math.round(min * multiplier),
    max: Math.round(max * multiplier),
  };
}

/**
 * Simulate human-like mouse movement on a page.
 * Use sparingly — random walks can be detected.
 */
export async function humanDelay(page, ms = 1500) {
  await page.waitForTimeout(ms);
  // Random scroll to mimic browsing
  try {
    await page.evaluate(() => {
      window.scrollBy({ top: Math.random() * 200, behavior: "smooth" });
    });
  } catch {}
}

export class PlatformAdapter {
  constructor(name, config = {}, baseDir = path.resolve(__dirname, "..")) {
    this.name = name;
    this.config = config;
    this.baseDir = baseDir;
    this.sessionPath = path.resolve(baseDir, "db", `${name}_session`);
  }

  async loadSession(context) {
    if (fs.existsSync(this.sessionPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.sessionPath, "utf-8"));
      } catch {}
    }
    return undefined;
  }

  async saveSession(context) {
    try {
      const state = await context.storageState();
      const dir = path.dirname(this.sessionPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.sessionPath, JSON.stringify(state, null, 2), "utf-8");
      console.log(`   ✓ Session saved: ${path.basename(this.sessionPath)}`);
    } catch (e) {
      console.log(`   ⚠️  Failed to save session: ${e.message}`);
    }
  }

  async healthCheck(page) {
    return { healthy: true };
  }
}
