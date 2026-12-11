/**
 * Quick probe: fetch one job JD via CDP
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { syncBossCookiesViaCDP, fetchBossApiViaPageGoto } from "./_boss-cdp.js";
import { fetchJobDetailViaContext } from "./_boss-jd-fetch.js";
import { isApiSuccess, extractJdText } from "./_boss-api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cache = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "db", "job_cache.json"), "utf-8"));
const job = Object.values(cache).find((j) => j.variant === "tech-manager" && j.encrypt_job_id);

console.log("Testing JD for:", job?.title, "@", job?.company);

const sec = job.security_id;
const url =
  `https://www.zhipin.com/wapi/zpgeek/job/detail.json?securityId=${encodeURIComponent(sec)}&lid=${encodeURIComponent(job.lid || "")}`;

const { context } = await syncBossCookiesViaCDP();
console.log("API url:", url.slice(0, 80) + "...");

const raw = await fetchBossApiViaPageGoto(context, url);
console.log("code:", raw?.code, "keys:", raw?.zpData ? Object.keys(raw.zpData) : "none");
console.log("extractJdText len:", extractJdText(raw)?.length);
console.log("isApiSuccess:", isApiSuccess(raw));

const t0 = Date.now();
const detail = await fetchJobDetailViaContext(context, job);
console.log("elapsed ms:", Date.now() - t0);
console.log("endpoint:", detail?.endpoint);
console.log("len:", detail?.text?.length);
console.log("preview:", detail?.text?.slice(0, 300));
