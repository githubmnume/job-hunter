# Job Hunter 使用文档

职业操作系统：简历 PDF → Boss 搜岗 → 短名单 → 定制简历 → 打招呼 → 投递追踪。

| 项 | 路径 |
|----|------|
| Skill 根目录 | `~/Documents/skills/job-hunter/job-hunter/` |
| Obsidian Vault | `~/Documents/ResumeVault/` |
| 默认变体 | `tech-manager`（技术经理） |
| 岗位缓存 | `db/job_cache.json` |
| 看板 | Vault `Track/Kanban.md` · 本地 `output/Kanban.md` |

所有命令在 Skill 根目录执行：

```bash
cd ~/Documents/skills/job-hunter/job-hunter
```

---

## 0. 单入口 TUI（推荐）

不想记命令，直接：

```bash
npm run ui      # 或 npm run menu
```

箭头菜单选操作，**变体记住**（存 `db/tui-state.json`，默认 `tech-manager`，顶栏显示，进「设置」切换）：

```
今日      搜岗 → 短名单 → 待跟进
Scout 对话 自然语言 · 逐步确认（需 LLM key；写操作/搜岗逐条确认）
搜岗      boss-daily
短名单    shortlist
定制简历  customize-resume
打招呼    greet（只生成）
追踪      next / 改状态 / 看板 / validate
简历 PDF  resume
Chrome/CDP 检查 · 打开调试实例（127.0.0.1:9222）
设置      切换变体 · 同步 Cookie
```

> **Chrome CDP 自动预检**：进「搜岗 / 今日 / 同步 Cookie」时先探测 `127.0.0.1:9222`。未开则弹「现在打开 Chrome（调试模式）？」，确认后自动用 `--remote-debugging-port=9222 --user-data-dir=~/.chrome-cdp-profile` 启动并等待就绪；也可在「Chrome / CDP」手动检查/打开。启动后请在该窗口登录 Boss。

需真实终端；非交互环境（如 Agent）会提示改用子命令。

**序号引用**：跑过 `next` / `shortlist` / `greet` 后，可用列表序号代替长 id：

```bash
npm run track -- 1 greeted      # 取上次列表第 1 条
```

---

## Scout（agent 入口）

用自然语言驱动整套流程（需要 LLM key）：

```bash
# 先看系统提示 + 工具规格（不调模型、不需要 key）
npm run -s scout -- --dry-run

# 实跑（OPENAI_API_KEY 会被自动识别）
npm run -s scout -- "搜技术经理,短名单前5"

# 免审批（谨慎；否则写操作 / 搜岗会逐条问）
npm run -s scout -- "..." --yes
```

**配置 key**：复制 `.env.example` 为 `.env` 并填 `SCOUT_LLM_API_KEY`（`.env` 已 gitignore）；或直接 `export` 环境变量。优先级：**进程 env > `.env` > 默认**。

环境变量：`SCOUT_LLM_API_KEY`（也认 `OPENAI_API_KEY` / `DEEPSEEK_API_KEY`）、`SCOUT_LLM_BASE_URL`（默认 `https://api.openai.com/v1`）、`SCOUT_LLM_MODEL`（默认 `gpt-4o-mini`）。

DeepSeek 示例：

```bash
export SCOUT_LLM_BASE_URL=https://api.deepseek.com
export SCOUT_LLM_MODEL=deepseek-chat
export SCOUT_LLM_API_KEY=sk-...
```

安全：`track_status`（写）与 `search_jobs`（驱动 Chrome）执行前逐条确认；非交互环境默认拒绝，除非 `--yes`。工具清单：`npm run tools`。设计见 [`SCOUT.md`](./SCOUT.md)。

**记忆 / 周报**：`npm run -s recap [--variant v] [--greeted-days 7] [--json]` 看近 7 天周报与待跟进。Scout 会把偏好、上次运行、待跟进数记进 `db/scout-state.json`，下次运行时自动注入系统提示。

---

## 1. 日常投递闭环（推荐）

```text
boss-daily  →  shortlist  →  customize-resume  →  greet（手动发）  →  track greeted
                ↑                                                    ↓
                └────────────── track next / validate ←──────────────┘
```

```bash
# ① 搜岗 + 拉 JD + 评分 + 看板
npm run boss-daily -- tech-manager

# ② 可投短名单
npm run shortlist -- tech-manager

# ③ 按岗定制简历建议（可选出 PDF）
npm run customize-resume -- tech-manager --limit 5
npm run customize-resume -- boss-<id> --pdf

# ④ 生成打招呼话术（只生成，不自动发送）
npm run greet -- tech-manager --limit 3

# ⑤ 手动在 Boss 发完后，记状态
npm run track -- boss-<id> greeted

# ⑥ 看下一步该干什么
npm run track -- next tech-manager
```

Cookie 失效时先同步：

```bash
npm run boss-extract-cookie
```

---

## 2. 简历 PDF

内容只改 Vault `Content/`，不要手改 `data/resume.json` 或 PDF。

```bash
# 默认：tech-manager / 中文 / classic
npm run resume

# 自然语言
npm run resume -- "技术经理中文版 classic"
npm run resume -- "架构师 英文 modern"

# 显式参数
npm run resume -- tech-manager zh classic
```

输出：`output/<variant>-<lang>-<template>.pdf`

| 变体 | 说明 |
|------|------|
| `tech-manager` | 技术经理（默认） |
| `architect` | 架构师 |
| `ai-engineer` | AI 工程师 |

变体与搜索词见 `config/variants.json`。

---

## 3. Boss 搜岗

```bash
# 一条龙（推荐）
npm run boss-daily -- tech-manager

# 仅 API 搜索（可调页数 / JD）
npm run boss-api-search -- tech-manager --with-jd --jd-limit 15 --pages 5

# 多关键词轮询时限制词数
npm run boss-api-search -- tech-manager --max-queries 3
```

**入库硬过滤**（`config/candidate-preferences.json` + 变体）：

- 薪资上限低于 `hard_filter_salary_min`（当前 25K）直接丢弃；面议保留
- 标题/公司/标签命中 dealbreaker 丢弃

**JD 拉取冷却**：失败后按 6h / 24h / 7d 退避；`jd_skip` 可永久跳过。

**单标签复用**：整个搜岗过程只复用**一个**标签页反复跳转（同步 Cookie → 翻页 → 拉 JD），不再反复开/关标签，Chrome 窗口不会频闪。

---

## 4. 短名单

```bash
npm run shortlist -- tech-manager
npm run shortlist -- tech-manager --limit 8
npm run shortlist -- tech-manager --include-ok   # 含「可以投」
```

默认条件（可改参数）：

- 初筛：`值得重点投`（`--include-ok` 时加上 `可以投`）
- 匹配 ≥ 50 · 真实度 ≥ 70 · 活跃度 ≥ 50 · JD 质量 ≥ 65
- 通过硬过滤；排除 stale / dead

输出：

- Vault `Track/Shortlist-tech-manager.md`
- 本地 `output/Shortlist-tech-manager.md`

---

## 5. 定制简历（半自动）

对短名单或指定岗位生成：建议摘要、bullet 重排 overlay、检查清单。

```bash
npm run customize-resume -- tech-manager
npm run customize-resume -- tech-manager --limit 3
npm run customize-resume -- boss-<id>
npm run customize-resume -- boss-<id> --pdf
npm run customize-resume -- boss-<id> --pdf --lang en --template classic
```

- Overlay：`db/resume-overlays/<job-id>.json`（临时，不改 Vault 源文件）
- 索引：`Track/ResumeCustomize-<variant>.md` · `output/ResumeCustomize-<variant>.md`

---

## 6. 打招呼

**只生成文案，绝不自动发送。** greeting 会优先引用**定制简历摘要**和**岗位级亮点**（每岗不同），建议先 `customize-resume` 再 `greet`；没跑过定制时会提示并回退到静态简历亮点。

**LLM 润色（可选）**：`npm run greet -- tech-manager --limit 3 --llm` —— 用配置的模型润色语气（只改表达、不编事实，喂的是定制摘要/岗位亮点/JD 关键词）；失败自动回退规则版。需要 `SCOUT_LLM_API_KEY`（或 `.env`），输出行会标 `✨LLM`，`greeting.polished=true` 可追溯。

```bash
# 按短名单批量
npm run greet -- tech-manager
npm run greet -- tech-manager --limit 5
npm run greet -- tech-manager --style short   # short | all

# 单岗位
npm run greet -- boss-<id>
npm run generate-greeting -- boss-<id>
```

输出：

- 写入对应岗位笔记 `## 打招呼`
- `Track/Greetings-<variant>.md` · `output/Greetings-<variant>.md`

发完后务必：

```bash
npm run track -- boss-<id> greeted
```

---

## 7. 投递追踪（track）

```bash
npm run track -- <job-id> greeted [--note "已发极速版"]
npm run track -- 1 greeted                       # 序号引用（上次 next/shortlist/greet 列表）
npm run track -- shortlist tech-manager greeted
npm run track -- next [variant]
npm run track -- list [active|greeted|saved|...]
npm run track -- validate
npm run track -- kanban
npm run track -- log <job-id|序号> <note>
npm run track -- create <job-id>
```

兼容旧命令：`npm run track-application -- ...`  
兼容旧写法：`npm run track -- status <job-id> greeted`

> 长 id 不用手抄：`next` / `shortlist` / `greet` 每次展示会记录列表到 `db/last-list.json`，随后 `npm run track -- <序号> <status>` 直接定位。

### 状态机

```text
discovered → saved → greeted → screening → interview → offer
                ↘ applied（遗留）↗
任意活跃态 ──────────────────────────→ rejected
```

| 状态 | 含义 | 常见下一步 |
|------|------|------------|
| `discovered` | 新发现 | shortlist |
| `saved` | 已收藏 / 短名单 | customize → greet → `track greeted` |
| `greeted` | 已打招呼 | 等回复 → `screening` |
| `applied` | 已投递（遗留） | 跟进 |
| `screening` | 筛选中 | 约面 → `interview` |
| `interview` | 面试中 | 准备 / 复盘 |
| `offer` | Offer | — |
| `rejected` | 终态 | — |

别名：`打招呼`→`greeted`，`投递`→`applied`，`面试`→`interview`，`拒绝`→`rejected`  
非法流转可加 `--force`。

变更会写回 `db/job_cache.json`，并尽量刷新看板。

---

## 结构化输出（--json）

给脚本 / agent 消费时加 `--json`：stdout 只输出一个 JSON，人类日志转 stderr。契约见 [`SCOUT.md`](./SCOUT.md) 第 3 节。

```bash
# npm 的脚本 banner 会进 stdout，要干净 JSON 用 -s（或直接 node 跑脚本）
npm run -s shortlist -- tech-manager --json | jq .count
npm run -s track -- next --json | jq '.items[].jobId'
npm run -s track -- list active --json | jq .count
npm run -s boss-api-search -- tech-manager --pages 1 --json | jq .fetched
npm run -s greet -- tech-manager --limit 3 --json | jq '.items[].short'
npm run -s customize-resume -- tech-manager --limit 3 --json | jq '.items[0].summarySuggested'
```

---

## 8. 其他常用命令

| 命令 | 用途 |
|------|------|
| `npm run export-kanban` | 仅刷新看板 |
| `npm run tools` | 列出 Scout 工具；`npm run tools -- <name> '<json>'` 调用单个工具 |
| `npm run recap` | 近 7 天周报 + 待跟进（`--variant` / `--json`） |
| `npm run export-job-insights` | 导出 JD 洞察到 Vault `Jobs/` |
| `npm run research-companies` | Top N 公司调研 |
| `npm run clean-cache -- --dry-run` | 清理 mock / 重复（先 dry-run） |
| `npm test` | 单元测试 |

面试准备相关（按需）：`answer-matrix` · `skill-radar` · `skill-trend` · `value-compass` · `value-match`。

---

## 9. 配置一览

| 文件 | 作用 |
|------|------|
| `config.json` | Vault / output / db 路径 |
| `config/variants.json` | 变体、搜索词、薪资门、摘要 |
| `config/candidate-preferences.json` | 硬过滤、筛选偏好 |
| `config/resume-preferences.json` | 默认变体 / 语言 / 模板 |
| `config/greeting-profile.json` | 打招呼人设 |
| `config/boss-cookie.txt` | Boss Cookie（勿提交） |
| `config/platforms.json` | 平台适配 |
| `config/cities.json` | 城市码 |

---

## 10. 产出物地图

```text
db/
  job_cache.json              # 岗位主库
  resume-overlays/<id>.json   # 按岗简历临时 overlay

output/
  Shortlist-<variant>.md
  Greetings-<variant>.md
  ResumeCustomize-<variant>.md
  Kanban.md
  <variant>-zh-classic.pdf

ResumeVault/
  Content/                    # 简历源（唯一真相）
  Track/Kanban.md
  Track/Shortlist-*.md
  Track/Greetings-*.md
  Jobs/                       # 岗位笔记
  CompanyPool/                # 公司档案
```

---

## 11. 常见问题

**Cookie / 搜岗失败（含 code 37）**  
先打开已登录的 Boss Chrome，再：

```bash
npm run boss-extract-cookie
npm run boss-daily -- tech-manager
```

**搜岗报 `targetInfo` / `service_worker` 崩溃（code37 切 CDP 时）**  
这是 CDP 那个 Chrome 里装了浏览器扩展，扩展的后台 Service Worker 让 Playwright `connectOverCDP` 断言崩溃。修法：用**禁用扩展**的方式启动调试 Chrome。TUI 里进「Chrome / CDP」→「重启调试实例」即可（会关闭当前 9222 实例再重开），或手动：

```bash
# 先退出当前调试 Chrome，然后：
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --disable-extensions \
  --user-data-dir="$HOME/.chrome-cdp-profile"
```

重开后登录一次 Boss，再跑搜岗。登录态在 profile 里，一般无需重新登录。

**看板写不到 Vault**  
本地仍有 `output/Kanban.md`；检查 `config.json` 的 `vaultPath` 与目录权限。

**短名单为空**  
先 `boss-daily` 拉 JD；放宽可用 `--include-ok` 或调低 `--min-match` 等参数（见 `shortlist --help` 对应 argv）。

**状态改不了**  
看允许流转表；临时可用 `--force`。用 `npm run track -- validate` 查异常。

**参数写错没反应**  
现在会直接报「未知参数」并列出可用参数（不再静默按默认跑）。每条命令加 `--help` 看用法。

**定制 PDF 不想改长期简历**  
`--pdf` 只用 overlay，源文件仍在 Vault `Content/`。

---

## 12. Agent 协作说明

在 Cursor 里可用自然语言（「搜岗」「出简历」「打招呼」），由 Agent 代跑命令。Agent 侧约定见 [`SKILL.md`](./SKILL.md)。

人工维护本文件时，以当前 `npm run` 脚本与 `_track.js` 状态机为准；大改流程后请同步更新本节闭环与命令表。
