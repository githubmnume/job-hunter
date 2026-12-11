/**
 * boss-extract-cookie.ts — 通过 CDP 同步 Boss cookie（含 __zp_stoken__）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { syncBossCookiesViaCDP, CHROME_START_HINT, closeSharedPage } from "./_boss-cdp.js";

const COOKIE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "config", "boss-cookie.txt");

async function main() {
  console.log("🔗 连接 Chrome 并同步 Boss Cookie...\n");

  try {
    const { context } = await syncBossCookiesViaCDP();

    const cookies = await context.cookies("https://www.zhipin.com");
    const wt2 = cookies.find((c) => c.name === "wt2");
    const stoken = cookies.find((c) => c.name === "__zp_stoken__");

    console.log("\n✅ Cookie 已写入 config/boss-cookie.txt");
    console.log("   wt2:", wt2?.value.slice(0, 20) + "...");
    console.log("   __zp_stoken__:", stoken ? "✓ 已获取" : "✗ 缺失（搜索可能受限）");
    console.log("   共", cookies.length, "个 cookie\n");
    console.log("下一步：");
    console.log("  npm run boss-daily -- tech-manager");

    await closeSharedPage(context);
  } catch (e) {
    console.error("❌", e.message);
    console.error("\n" + CHROME_START_HINT);
    process.exit(1);
  }
}

main();
