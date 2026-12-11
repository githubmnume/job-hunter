---
name: job-hunter
description: >
  职业操作系统（Boss 直聘优先）：简历 PDF 生成、职位搜索、打招呼、投递追踪。
  用户用自然语言即可，Agent 必须代为执行命令，不要让用户自己 cd/npm。
  触发词：导出简历、生成简历、更新简历、刷新 PDF、出一份简历、搜岗、Boss 每日、打招呼、
  tech-manager、技术经理简历、架构师简历、ai-engineer。
  Vault：~/Documents/ResumeVault/；Skill 根目录：~/Documents/skills/job-hunter/job-hunter/
---

# Job Hunter

人工完整使用说明（闭环、命令表、状态机、配置）：[`USAGE.md`](./USAGE.md)

**Scout（agent 化设计方案）**：[`SCOUT.md`](./SCOUT.md)

**单入口 TUI**：用户不想记命令时，让他跑 `npm run ui`（箭头菜单，变体记忆）。

## 最重要：自然语言优先

**用户不应自己跑 npm/cd。** 听到下列说法时，Agent 直接在 job-hunter 目录执行命令，并把 PDF 路径告诉用户：

| 用户可能说 | Agent 执行 |
|-----------|-----------|
| 「导出简历」「生成 PDF」「更新一下简历」「出份简历」 | `npm run resume`（默认 tech-manager / 中文 / classic） |
| 「技术经理中文版」「研发经理简历 classic」 | `npm run resume -- "技术经理中文版 classic"` |
| 「架构师英文 modern」 | `npm run resume -- "架构师 英文 modern"` |
| 「搜岗」「Boss 每日」「今天有什么岗位」 | `npm run boss-daily -- tech-manager`（或用户指定的变体） |
| 「给 xxx 打招呼」 | `npm run generate-greeting -- <job-id>` |

**默认偏好**（`config/resume-preferences.json`）：
- 变体：`tech-manager`
- 语言：`zh`
- 模板：`classic`

生成成功后，可用 `open_resource` 打开 PDF：
`output/tech-manager-zh-classic.pdf`

---

## 简历生成（一条命令）

```bash
cd ~/Documents/skills/job-hunter/job-hunter

# 默认（推荐）
npm run resume

# 自然语言
npm run resume -- "生成技术经理中文版简历"
npm run resume -- "架构师 英文 modern"

# 显式参数（兼容）
npm run resume -- tech-manager zh classic
```

底层流程：`resume-nl.ts` → `render-pdf.ts`（HTML + **本机 Chrome 无头打印**）→ `output/*.pdf`

PDF 渲染（按优先级，**不再下载 Playwright 浏览器**）：
1. **本机 Chrome 无头 CLI** — `--print-to-pdf`，最快
2. **Chrome CDP (9222)** — 与 Boss 搜岗共用已打开的 Chrome，Playwright 只连 CDP 不 launch
3. **wkhtmltopdf** — 可选 `brew install wkhtmltopdf`

Agent Browser / Playwright MCP 适合交互预览，不适合批量 PDF 流水线。

**内容编辑**：只改 Obsidian Vault `~/Documents/ResumeVault/Content/`，不要手改 JSON/PDF。

---

## Boss 每日搜岗

```bash
npm run boss-daily -- tech-manager
# 或
npm run boss-daily -- ai-engineer
```

Cookie 过期时先：`npm run boss-extract-cookie`

---

## 投递闭环（摘要）

```bash
npm run boss-daily -- tech-manager
npm run shortlist -- tech-manager
npm run customize-resume -- tech-manager --limit 5
npm run greet -- tech-manager --limit 3          # 只生成，不发送
npm run track -- boss-<id> greeted               # 手动发完后记状态
npm run track -- 1 greeted                        # 或用序号（上次 next/shortlist/greet 列表）
npm run track -- next tech-manager
```

详细参数与状态机见 [`USAGE.md`](./USAGE.md)。

## 打招呼

```bash
npm run greet -- tech-manager
# 或单岗
npm run generate-greeting -- <job-id>
```

只生成文案，**绝不自动发送**。发完后：`npm run track -- <job-id> greeted`。

---

## 架构

```
Obsidian Vault (~/Documents/ResumeVault/)
       │  Markdown + tags
       ▼
  export-resume / render-pdf
       ▼
  output/<variant>-<lang>-<template>.pdf
```

变体配置：`config/variants.json`（tag 过滤 + `nest_projects` 嵌套代表项目）

---

## Agent 回复规范

1. 用户说自然语言 → **直接跑命令**，不要贴教程让用户自己执行
2. 跑完告诉 PDF 绝对路径；失败则说明原因并尝试修复
3. 用户改 Vault 内容后说「导出」→ 重新 `npm run resume`
4. 中文回复用户
