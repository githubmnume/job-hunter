# Scout — 求职军师 · 设计方案

> 版本：draft v0.1 · 状态：待评审 · **P0–P4 全部完成**（`--json` + 14 工具 + agent loop + 记忆/周报 + TUI cockpit）
> 一句话：**Scout 负责听、规划、调度；job-hunter 负责干活。**
> 按 P0 → P1 → P2 → P3 → P4 分阶段落地，每步不破坏现有行为。

---

## 0. 目标与定位

把现有确定性流水线（搜岗 → 短名单 → 定制简历 → 打招呼 → 追踪）升级为一个**会规划、能对话、但在副作用前必须你点头**的个人求职 agent。

非目标（刻意不做）：
- ❌ 不自动发送消息 / 自动投递
- ❌ 不让模型决定匹配分数、状态流转等事实性判断
- ❌ 不把现有脚本推倒重写

---

## 1. 分层架构

```
┌─────────────────────────────────────────────┐
│ Scout（本次新增）                             │
│  · 会话入口（自然语言）                        │
│  · LLM 规划器 + 工具调度                       │
│  · 记忆/反思 + 审批门                          │
│  · TUI cockpit                                │
└───────────────┬─────────────────────────────┘
                │ 调工具（结构化 in/out）
┌───────────────▼─────────────────────────────┐
│ job-hunter（现有，保持稳定）                   │
│  _shortlist-lib.js · _track.js · _greeting.js │
│  _resume-customize.js · boss-api-search.ts    │
│  _boss-cdp.js · _cdp-status.js · db/*.json    │
└──────────────────────────────────────────────┘
```

原则：**Scout 换掉、加语音/IM 入口，底层一行不动。** 底层脚本保持 CLI + 库双形态。

---

## 2. 确定性边界（红线）

| 交给 LLM（语言 & 编排） | 留给确定性代码（事实 & 副作用） |
|---|---|
| 意图理解、下一步规划 | 搜索/打分/硬过滤（`_shortlist-lib.js`） |
| 决定调用哪个工具、参数填什么 | 状态机流转合法性（`_track.js`） |
| 打招呼/摘要/「为什么匹配」文案润色 | 薪资、真实度、活跃度阈值 |
| 解释、周报、跟进建议 | CDP 抓取、Cookie、去重、冷却 |

**绝不让模型输出数字结论或改状态机规则。** 模型只能「选工具 + 填参数 + 读结果 + 说话」。

---

## 3. 工具清单与契约

每个工具：`{ name, description, input, output, effect }`，`effect ∈ read | write | destructive`。
所有工具支持 `--json`（见第 8 节），返回值可被 agent 直接消费；长任务需**流式进度 + 可取消**。

| 工具 | 底层 | effect | 说明 |
|------|------|--------|------|
| `search_jobs` | `boss-api-search.ts` | read* | *读接口但驱动你登录的 Chrome，需一次确认 |
| `shortlist` | `_shortlist-lib.js` / `shortlist.ts` | read | |
| `customize_resume` | `_resume-customize.js` | read | 只出建议 + overlay，不改源 |
| `draft_greeting` | `_greeting.js` / `greet.ts` | read | **只生成，绝不发送** |
| `render_pdf` | `render-pdf.ts` | read | 本地产物 |
| `track_status` | `_track.js` | write | 改状态（内部数据，可批量） |
| `next_actions` | `_track.js` | read | |
| `list_jobs` | `_track.js` | read | |
| `cdp_status` | `_cdp-status.js` | read | 探活 |
| `resync_cookie` | `boss-extract-cookie.ts` | write | 驱动 Chrome 同步 Cookie |
| `clean_cache` | `clean-cache.ts` | destructive | 必须审批 |

### 关键 input/output 契约（目标态）

```jsonc
// search_jobs
in : { variant: "tech-manager", keywords?: string[], pages?: number, withJd?: boolean, jdLimit?: number }
out: { ok, variant, fetched, filtered, new, refreshed, pagesFetched,
       jobs: [{ id, title, company, salary, matchScore, authenticity, activity, jdQuality }] }

// shortlist
in : { variant, limit?, includeOk?, minMatch?, minAuth?, minActivity?, minJdQuality? }
out: { variant, count, items: [{ id, rank, conclusion, matchScore, activity, jdQuality,
                                authenticity, company, title, salary, url }] }

// customize_resume
in : { variant, limit? } | { jobId }
out: { items: [{ jobId, company, title, summarySuggested, checklist: string[], overlayPath }] }

// draft_greeting
in : { variant, limit? } | { jobId }
out: { items: [{ jobId, company, title, short, standard, bold, enShort, enStandard }],
       note: "只生成，发送需人工" }

// track_status
in : { ref: string /* id 或序号 */, status, note?, force? }
out: { ok, jobId, prev, newStatus } | { ok:false, error }

// next_actions
in : { variant? }
out: { items: [{ jobId, rank, company, title, status, action, priority }] }

// cdp_status
out: { up: boolean, browser: string|null, url }
```

> 工具内部复用现有 `_*.js`，**不复制业务逻辑**。

---

## 4. Agent Loop

```
输入：用户自然语言 + 当前记忆快照
loop:
  1. plan   : LLM 依据目标 + 工具清单 + 记忆，产出下一步 tool_call（或 final）
  2. guard  : 若 effect ∈ {write*, destructive} → 弹审批；拒绝则改道
  3. act    : 执行工具（流式进度；可取消）
  4. observe: 拿结构化 out，更新工作记忆
  5. reflect: 是否达成目标 / 需修正计划 / 追问用户
  直至 final 或用户中断
```

- **单轮最多 N 步**（默认 8）防跑飞。
- 工具失败按类型处理：`code 37 / CDP 未就绪` → 走 `resync_cookie` 或提示人工，**不盲目重试**。
- 每次 mutation 落一行审计日志（who/what/when）。

---

## 5. 记忆与状态

| 存储 | 内容 |
|------|------|
| `db/job_cache.json` | 岗位主库（已有，唯一真相） |
| `db/last-list.json` | 上次展示列表（已有，序号引用） |
| `db/tui-state.json` | 当前变体（已有） |
| **`db/scout-state.json`（新）** | 用户偏好快照、待跟进游标、上次运行摘要、审批记录 |

- 记忆读写都走同一批文件，Scout 只管「读快照、写摘要」，不改业务字段。
- 无 TTL 也可；对外可见的记忆保持人类可读 JSON。

---

## 6. 安全与审批

| 动作 | 策略 |
|------|------|
| 发送消息 / 投递 | **永远人工**；Scout 只生成草稿 + 你确认后 `track_status:greeted` |
| `search_jobs` / `resync_cookie` | 驱动真实 Chrome，执行前一次 `confirm` |
| `track_status` 批量 | 显示「N 条 → X」确认 |
| `clean_cache` | destructive，强确认 + 预览 |
| `code 37` / CDP 崩溃 | 视为「需人工重连」，提示而非硬重试 |
| Secrets（Boss cookie、LLM key） | 只走 env，绝不进 argv / 日志 / 对话回显 |

---

## 7. TUI 交互规格（Scout cockpit）

在现有 `tui.ts + @clack/prompts` 上加，不换框架。

```
┌ Scout · 求职军师 ─ 变体: tech-manager · CDP:✓ · 短名单8 已打招呼2 待跟进5 ┐
│ > 搜技术经理，短名单前5，全生成打招呼                              │
├───────────────────────────────────────────────────────────────┤
│ ● 规划：search → shortlist → draft_greeting                    │
│ ● search_jobs(tech-manager)          ✓ 抓取42 新增5           │
│ ● shortlist(tech-manager, limit5)    ✓ 5 条                   │
│ ● draft_greeting(...)                ✓ 5 条（待你发送）        │
│ ? 要标记这 5 个为「已打招呼」吗？  [是] [否] [先看草稿]         │
└───────────────────────────────────────────────────────────────┘
```

- **输入行**：自然语言；也接受快捷指令 `search/shortlist/greet/next`（保留菜单为宏）。
- **步骤时间线**：每步工具调用 + 结果摘要 + 耗时，可中断（Ctrl+C 撤当前步）。
- **审批卡**：复用 `confirm`，副作用前必弹。
- **状态栏常驻**：变体 / CDP / 短名单数 / 已打招呼 / 待跟进。
- 非 TTY（agent 环境）：走同一工具层，但不进 cockpit，直接 JSON 交互。

---

## 8. 输出契约（P0：`--json`）

第一阶段只做**结构化输出**，不改任何业务逻辑：

- 给 `search_jobs`（`boss-api-search.ts`）、`shortlist`、`track`（`next`/`list`/`status`）加 `--json`。
- 有 `--json` 时：**stdout 只输出一个 JSON 文档**，人类日志转 stderr 或静默。
- 契约见第 3 节；`npm test` 覆盖 schema 形状。
- 这是工具化的地基，后续 agent loop 直接消费。

验收：`npm run shortlist -- tech-manager --json | jq .count` 可用；`--json` 前后默认行为不变。

---

## 9. 路线图与验收

| 阶段 | 交付 | 验收 |
|------|------|------|
| **P0** ✅ | search/shortlist/track `--json` | `jq` 可解析；默认行为不变；测试通过 |
| **P1** ✅ | `tools/` 注册表（schema + execute 包现有库） | 每个工具单测，返回符合契约 |
| **P2** ✅ | agent loop + 自然语言入口 `scout "..."` | loop 单测（工具调用/审批拒绝）；真机需 LLM key |
| **P3** ✅ | `db/scout-state.json` 记忆 + 周报/跟进 | 记住偏好、列出待跟进；`npm run recap` |
| **P4** ✅ | TUI cockpit（会话+时间线+审批+状态栏） | 「Scout 对话」菜单；副作用前审批卡 |

---

## 10. 命名与命令

- 人设/展示：**求职军师 / Scout**
- 入口命令：**`scout`**（先 `npm run scout -- ...`，后续可建软链/别名）
- 底层 skill/引擎：**job-hunter**（不变）

---

## 附：与现有约定的一致性

- 沿用 `db/last-list.json` 序号引用、`--force`、`code 37` 处理、`--disable-extensions` 等既有规则。
- 中文回复、命令由 agent 代跑（见 `SKILL.md`）。
- 变更以本文为准；实现与本文冲突时先改本文再改码。
