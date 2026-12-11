/**
 * _last-list.js — 记录「最近一次展示给用户的岗位列表」，支持序号引用
 *
 * 用途：next / shortlist / greet 展示列表时写盘，
 *       track 收到纯数字参数时按序号解析成真实 job id。
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LAST_LIST_PATH = path.resolve(__dirname, "..", "db", "last-list.json");

export function saveLastList(ids, { variant = null, source = "" } = {}) {
  const clean = (ids || []).filter(Boolean);
  if (clean.length === 0) return;
  try {
    fs.writeFileSync(
      LAST_LIST_PATH,
      JSON.stringify(
        { updated: new Date().toISOString(), variant, source, ids: clean },
        null,
        2
      ),
      "utf-8"
    );
  } catch {
    /* 写失败不影响主流程 */
  }
}

export function loadLastList() {
  try {
    return JSON.parse(fs.readFileSync(LAST_LIST_PATH, "utf-8"));
  } catch {
    return null;
  }
}

export function isIndexRef(ref) {
  return /^\d+$/.test(String(ref ?? "").trim());
}

/** 数字 → 上次列表第 n 条；其它原样返回 */
export function resolveJobRef(ref) {
  const s = String(ref ?? "").trim();
  if (!isIndexRef(s)) return s;

  const list = loadLastList();
  if (!list || !Array.isArray(list.ids) || list.ids.length === 0) {
    throw new Error(
      `未找到上次列表。先跑 npm run track -- next 或 npm run shortlist -- <variant>，再用序号 #${s}`
    );
  }
  const n = parseInt(s, 10);
  if (n < 1 || n > list.ids.length) {
    throw new Error(`序号 #${s} 超出范围（上次列表共 ${list.ids.length} 条）`);
  }
  return list.ids[n - 1];
}
