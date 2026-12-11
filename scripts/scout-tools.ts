/**
 * scout-tools.ts — Scout 工具入口（列出 / 调用）
 *
 * 用法：
 *   npm run tools                     列出工具
 *   npm run tools -- cdp_status       调用（无参）
 *   npm run tools -- shortlist '{"variant":"tech-manager","limit":3}'
 *   node --experimental-strip-types scripts/scout-tools.ts shortlist '{"variant":"tech-manager"}'
 */

import { listTools, runTool } from "../tools/registry.js";

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === "list" || cmd === "--help" || cmd === "-h") {
    const tools = listTools();
    console.log(`\n🧰 Scout tools (${tools.length})\n`);
    for (const t of tools) {
      console.log(`  ${t.name.padEnd(14)} [${t.effect}] ${t.description}`);
      const keys = Object.keys(t.input);
      if (keys.length) {
        console.log(`     input: ${keys.map((k) => `${k}:${(t.input as any)[k]}`).join(", ")}`);
      }
    }
    console.log(`\n用法: npm run tools -- <name> '<json-input>'\n`);
    return;
  }

  let input: any = {};
  if (argv[1]) {
    try {
      input = JSON.parse(argv[1]);
    } catch (e: any) {
      console.error(`❌ 输入不是合法 JSON: ${e.message}`);
      process.exit(1);
    }
  }

  const result = await runTool(cmd, input);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

main().catch((e: any) => {
  console.error("\n❌ " + e.message + "\n");
  process.exit(1);
});
