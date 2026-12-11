/**
 * _company-research.js — 联网公司背景调研（DuckDuckGo + 维基百科）
 */

import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import matter from "gray-matter";

const execFileAsync = promisify(execFile);

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const RESEARCH_MIN_MS = 2000;
const RESEARCH_MAX_MS = 5000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomDelayMs() {
  return RESEARCH_MIN_MS + Math.floor(Math.random() * (RESEARCH_MAX_MS - RESEARCH_MIN_MS + 1));
}

function safeFileName(name) {
  return name.replace(/[/\\:*?"<>|]/g, "-").trim();
}

function poolPath(vaultPath, company) {
  return path.join(vaultPath, "CompanyPool", `${safeFileName(company)}.md`);
}

function stripHtml(s) {
  return (s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** 解析 DuckDuckGo HTML 搜索结果 */
function parseDdgHtml(html) {
  const results = [];
  const re = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && results.length < 6) {
    const url = m[1].replace(/^\/\/duckduckgo\.com\/l\/\?uddg=/, "").replace(/&.*$/, "");
    let href = url;
    try {
      href = decodeURIComponent(url);
    } catch {
      /* keep */
    }
    results.push({
      title: stripHtml(m[2]),
      snippet: stripHtml(m[3]),
      url: href.startsWith("http") ? href : m[1],
    });
  }

  // 宽松兜底
  if (!results.length) {
    const snipRe = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    while ((m = snipRe.exec(html)) && results.length < 5) {
      const snippet = stripHtml(m[1]);
      if (snippet.length > 20) results.push({ title: "", snippet, url: "" });
    }
  }
  return results;
}

async function searchDuckDuckGo(query) {
  const body = new URLSearchParams({ q: query, kl: "cn-zh" }).toString();

  try {
    const resp = await fetch("https://html.duckduckgo.com/html/", {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) throw new Error(`DDG HTTP ${resp.status}`);
    return parseDdgHtml(await resp.text());
  } catch (fetchErr) {
    // macOS 兜底：部分环境 Node fetch 不可用
    try {
      const { stdout } = await execFileAsync(
        "curl",
        [
          "-s",
          "-A",
          UA,
          "-X",
          "POST",
          "https://html.duckduckgo.com/html/",
          "-d",
          body,
        ],
        { timeout: 18000, maxBuffer: 3 * 1024 * 1024 }
      );
      const parsed = parseDdgHtml(stdout);
      if (parsed.length) return parsed;
    } catch {
      /* fall through */
    }
    throw fetchErr;
  }
}

async function searchWikipedia(company) {
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: company,
    format: "json",
    utf8: "1",
    srlimit: "3",
  });
  const resp = await fetch(`https://zh.wikipedia.org/w/api.php?${params}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const hits = data?.query?.search || [];
  const hit = hits.find((h) => h.title.includes(company.slice(0, 2)) || company.includes(h.title.slice(0, 2)));
  if (!hit) return null;

  const sumParams = new URLSearchParams({
    action: "query",
    prop: "extracts",
    exintro: "1",
    explaintext: "1",
    titles: hit.title,
    format: "json",
  });
  const sumResp = await fetch(`https://zh.wikipedia.org/w/api.php?${sumParams}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(10000),
  });
  if (!sumResp.ok) return null;
  const sumData = await sumResp.json();
  const pages = sumData?.query?.pages || {};
  const page = Object.values(pages)[0];
  if (!page?.extract || page.extract.length < 40) return null;
  return {
    title: hit.title,
    extract: page.extract.slice(0, 600),
    url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(hit.title)}`,
  };
}

function inferIndustry(snippets, job) {
  const text = snippets.map((s) => s.snippet).join(" ");
  if (/供应链|物流|仓储/.test(text)) return "供应链/物流科技";
  if (/人力资源|hr|招聘/.test(text.toLowerCase())) return "人力资源服务";
  if (/金融|支付|银行/.test(text)) return "金融科技";
  if (/游戏|娱乐/.test(text)) return "游戏/娱乐";
  if (/医疗|健康/.test(text)) return "医疗健康";
  if (job?.brandIndustry) return job.brandIndustry;
  return "";
}

function buildWhyBullets(snippets, job, wiki) {
  const bullets = [];
  const top = snippets[0]?.snippet;
  if (top) bullets.push(top.slice(0, 120));
  if (job?.brandIndustry) bullets.push(`Boss 行业标签：${job.brandIndustry}`);
  if (wiki?.extract) bullets.push(`公开资料：${wiki.extract.slice(0, 100)}…`);
  if (job?.title) bullets.push(`当前在招：${job.title}`);
  return bullets.slice(0, 3);
}

function buildPoolMarkdown(company, research) {
  const today = new Date().toISOString().split("T")[0];
  const fm = {
    tier: "B",
    status: "跟踪中",
    industry: research.industry || "",
    size: research.size_hint || "",
    funding: "",
    last_researched: today,
    research_source: "web_auto",
  };

  const sources = research.snippets
    .filter((s) => s.url)
    .slice(0, 4)
    .map((s) => `- [${s.title || s.url}](${s.url})`)
    .join("\n");

  const body = `# ${company}

## 为什么关注

${research.why.map((w) => `- ${w}`).join("\n")}

## 公司概况

${research.overview || "_(联网检索摘要见下)_"}

${research.wiki ? `\n**维基百科**：${research.wiki.extract.slice(0, 400)}…\n[链接](${research.wiki.url})\n` : ""}

## 公开信息摘要

${research.snippets.map((s) => `- ${s.snippet}${s.url ? ` ([来源](${s.url}))` : ""}`).join("\n") || "- _(未检索到)_"}

## 信息来源

${sources || "- DuckDuckGo 检索"}

## 动态监控

- ${today}: 自动联网检索 ↑

## 当前活跃岗位

| 岗位 | 平台 | 状态 | 备注 |
|------|------|------|------|
| ${research.active_job || "—"} | Boss | 跟踪中 | 自动生成 |

## 价值匹配度评估

| 维度 | 评估 | 备注 |
|------|------|------|
| 财务回报 | — | 待补充 |
| 技术深度 | — | 待人工评估 |
| WLB | — | 待补充 |
| 意义感 | — | 待补充 |
| 稳定性 | — | 待补充 |
| **综合** | **—** | 自动初稿，需人工确认 |
`;

  return matter.stringify(body, fm);
}

function isFreshPool(filePath, maxAgeDays = 7) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const { data } = matter(raw);
    const d = data.last_researched;
    if (!d) return false;
    const age = (Date.now() - new Date(d).getTime()) / (86400000);
    return age <= maxAgeDays;
  } catch {
    return false;
  }
}

/**
 * 对单个公司联网调研
 * @returns {Promise<{ ok: boolean, profile: object, poolFile?: string, skipped?: boolean }>}
 */
export async function researchCompany(company, job = {}, vaultPath) {
  const file = poolPath(vaultPath, company);
  if (isFreshPool(file)) {
    return { ok: true, skipped: true, poolFile: file, profile: profileFromPoolFile(file) };
  }

  const query = `${company} 公司 简介 业务`;
  console.log(`   🔎 调研公司：${company}`);

  let snippets = [];
  let wiki = null;

  try {
    snippets = await searchDuckDuckGo(query);
  } catch (e) {
    console.log(`      ⚠️  DDG: ${e.message}`);
  }

  try {
    wiki = await searchWikipedia(company);
  } catch {
    /* optional */
  }

  if (!snippets.length && !wiki) {
    return {
      ok: false,
      profile: {
        status: "research_failed",
        summary: null,
        note: "联网检索无结果，可手动补充 CompanyPool",
      },
    };
  }

  const industry = inferIndustry(snippets, job);
  const why = buildWhyBullets(snippets, job, wiki);
  const overview = snippets[0]?.snippet || wiki?.extract?.slice(0, 200) || "";

  const research = {
    industry,
    size_hint: /小微企业|中小企业|员工.*人|规模/.test(snippets.map((s) => s.snippet).join(" "))
      ? snippets.find((s) => /小微企业|员工|规模/.test(s.snippet))?.snippet.slice(0, 80)
      : job.brandScaleName || "",
    overview,
    why,
    snippets,
    wiki,
    active_job: job.title || "",
  };

  const md = buildPoolMarkdown(company, research);
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, md, "utf-8");
  console.log(`      ✅ 已写入 ${file}`);

  const profile = {
    status: "web_researched",
    summary: [overview, industry && `行业：${industry}`, research.size_hint].filter(Boolean).join("\n\n"),
    business: snippets.slice(0, 3).map((s) => s.snippet).join("\n"),
    sources: snippets.filter((s) => s.url).map((s) => ({ url: s.url, title: s.title || s.url })),
    researched_at: new Date().toISOString(),
    source: wiki ? "ddg+wikipedia" : "ddg",
    pool_file: path.basename(file),
    note: "自动联网检索，建议人工核对",
  };

  return { ok: true, profile, poolFile: file };
}

function profileFromPoolFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf-8");
  const { content, data } = matter(raw);
  const overview = content.match(/## 公司概况\s*\n([\s\S]*?)(?=\n## |$)/);
  return {
    status: "local_pool",
    summary: (overview?.[1] || content).trim().slice(0, 500),
    source: path.basename(filePath),
    researched_at: data.last_researched,
    note: "来自 CompanyPool（缓存）",
  };
}

/**
 * 批量调研 Top N 岗位涉及的公司（去重，按匹配分排序）
 */
export async function researchCompaniesForJobs(jobs, vaultPath, { limit = 5, maxAgeDays = 7 } = {}) {
  const seen = new Set();
  const targets = [];

  for (const job of [...jobs].sort((a, b) => (b.match_score || 0) - (a.match_score || 0))) {
    const co = job.company?.trim();
    if (!co || seen.has(co)) continue;
    seen.add(co);
    targets.push(job);
    if (targets.length >= limit) break;
  }

  const results = { ok: 0, skipped: 0, failed: 0, updated: [] };

  for (let i = 0; i < targets.length; i++) {
    const job = targets[i];
    const file = poolPath(vaultPath, job.company);
    if (isFreshPool(file, maxAgeDays)) {
      const profile = profileFromPoolFile(file);
      for (const j of jobs) {
        if (j.company === job.company) j.company_profile = profile;
      }
      results.skipped++;
      results.updated.push({ company: job.company, status: "cached" });
      continue;
    }

    const r = await researchCompany(job.company, job, vaultPath);
    if (r.ok && r.profile) {
      for (const j of jobs) {
        if (j.company === job.company) j.company_profile = r.profile;
      }
      if (r.skipped) results.skipped++;
      else results.ok++;
      results.updated.push({ company: job.company, status: r.skipped ? "cached" : "researched" });
    } else {
      results.failed++;
      results.updated.push({ company: job.company, status: "failed" });
    }

    if (i < targets.length - 1) {
      const delay = randomDelayMs();
      console.log(`      ⏳ 间隔 ${(delay / 1000).toFixed(1)}s`);
      await sleep(delay);
    }
  }

  return results;
}
