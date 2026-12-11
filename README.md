# job-hunter · Scout

> **Scout** — a personal job-search agent for [Boss直聘](https://www.zhipin.com) (zhipin.com).
> Resume PDF → job search → shortlist → tailored resume → greeting drafts → application tracking,
> with an optional LLM agent and a terminal (TUI) cockpit.

![tests](https://img.shields.io/badge/tests-85%20passing-brightgreen)
![CI](https://github.com/githubmnume/job-hunter/actions/workflows/ci.yml/badge.svg)
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%3E%3D22.6-informational)

> ⚠️ **Personal / educational use only.** You drive a browser you are already logged into,
> against a third-party site. You are responsible for complying with that site's terms of
> service. See [Disclaimer](#disclaimer). Never ship your cookies, resume, or keys.

---

## What it is

`job-hunter` is a deterministic CLI pipeline (search, score, filter, track) plus **Scout**, a thin
LLM layer that orchestrates those same commands as tools. The guiding rule:

> **The LLM handles language & orchestration; code handles facts & side-effects.**
> Scoring, filtering and the status machine are deterministic. The model only picks tools,
> fills arguments, reads results, and talks.

Everything reads/writes plain Markdown (an Obsidian vault) and JSON, so you can inspect and edit
everything by hand.

## Features

- **Resume PDF** — Markdown vault → `resume.json` → PDF via your local Chrome (headless print).
- **Job search** — Boss直聘 via a logged-in Chrome (CDP), hard filters (salary/title/company), JD fetch with backoff.
- **Shortlist** — match / authenticity / activity / JD-quality scoring with sane thresholds.
- **Tailored resume** — per-job suggested summary + bullet reordering overlay (non-destructive).
- **Greeting drafts** — generate several styles; **never auto-sends**.
- **Application tracking** — `discovered → saved → greeted → screening → interview → offer` state machine, kanban, `--json`.
- **Weekly recap & follow-ups** — pure rules, `npm run recap`.
- **Scout agent** — natural-language goal → tool calls, with per‑action approval gates.
- **TUI cockpit** — `npm run ui`: arrow menu + a "Scout chat" mode (timeline, approval cards, status bar).
- **Zero-magic data** — one cache file, one markdown vault, `--json` on the core commands.

## Screenshot

```
┌ job-hunter · Scout 对话 ─────────────────────────────┐
│ > look at my follow-ups and this week's recap         │
│ ● plan: followups → weekly_recap                      │
│   ● followups({}) ✓  → {"count":3,...}                │
│   ● weekly_recap({}) ✓ → {"total":370,...}            │
│ ⚠️ run search_jobs [read] {...}?  [Y/n]                │
└───────────────────────────────────────────────────────┘
```

<!-- TODO: add docs/screenshot-tui.png (a real terminal GIF) -->

## Requirements

- **macOS** (primary; Linux partial). Chrome installed.
- **Node.js ≥ 22.6** (uses `--experimental-strip-types`).
- An Obsidian-style markdown **vault** for your resume content.

## Quick start

```bash
git clone https://github.com/githubmnume/job-hunter.git
cd job-hunter

# Playwright is only used to connect to *your* Chrome over CDP — skip the browser download:
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install

# Create your local config from templates (real files are gitignored):
cp config.example.json config.json
cp config/variants.example.json config/variants.json
cp config/candidate-preferences.example.json config/candidate-preferences.json
cp config/greeting-profile.example.json config/greeting-profile.json
cp .env.example .env                          # then fill SCOUT_LLM_API_KEY (optional, for the agent)
cp config/boss-cookie.example.txt config/boss-cookie.txt

# Edit config.json -> set vaultPath to your absolute ResumeVault path.
# Edit config/variants.json etc. to describe your own background.
```

Then:

```bash
npm test                 # unit tests
npm run ui               # single-entry TUI (recommended)
# or the raw pipeline:
npm run boss-daily -- tech-manager
npm run shortlist -- tech-manager
npm run -s recap
```

**Boss login / Chrome CDP:** search drives a Chrome you're logged into. From the TUI, choose
**Chrome / CDP → 重启调试实例** — it launches `Chrome --remote-debugging-port=9222 --disable-extensions
--user-data-dir=~/.chrome-cdp-profile`; log into zhipin.com in that window once. (Or run
`npm run boss-extract-cookie` to (re)sync cookies.)

## Configuration

| File | Purpose |
|------|---------|
| `config.json` | `vaultPath` (absolute), output/db paths |
| `config/variants.json` | role variants (tags, search keywords, salary floor, summary) |
| `config/candidate-preferences.json` | hard filters, dealbreakers, skills |
| `config/greeting-profile.json` | persona used for greeting drafts |
| `config/boss-cookie.txt` | Boss cookie header (from `boss-extract-cookie`) |
| `.env` | `SCOUT_LLM_API_KEY` / `SCOUT_LLM_BASE_URL` / `SCOUT_LLM_MODEL` |

LLM config precedence: **process env (non-empty) > `.env` > defaults**. Works with any OpenAI‑compatible
endpoint (OpenAI, DeepSeek, Moonshot, GLM, Qwen-compatible…). Example (DeepSeek):

```bash
# .env
SCOUT_LLM_BASE_URL=https://api.deepseek.com
SCOUT_LLM_MODEL=deepseek-chat
SCOUT_LLM_API_KEY=sk-...
```

## Usage

### One-entry TUI

```bash
npm run ui        # arrow menu + "Scout 对话" chat mode
```

### Scout agent (natural language)

```bash
npm run -s scout -- --dry-run                 # print system prompt + tool schema (no model call)
npm run -s scout -- "shortlist tech-manager, draft greetings for top 3"
npm run -s scout -- "..." --yes                # skip per-action approval (careful)
```

### CLI (deterministic)

```bash
npm run resume -- "architect english modern"   # resume PDF
npm run boss-daily -- tech-manager             # search + fetch JD + score + kanban
npm run shortlist -- tech-manager --limit 8
npm run customize-resume -- boss-<id> --pdf
npm run greet -- tech-manager --limit 3        # drafts only, never sends
npm run track -- boss-<id> greeted            # or: npm run track -- 1 greeted (index ref)
npm run track -- next tech-manager
npm run recap -- --variant tech-manager       # weekly recap + follow-ups
npm run tools                                  # list agent tools
```

Add `--json` to core commands (use `npm run -s … --json` for clean stdout) — tool contracts are documented in
[`SCOUT.md`](./SCOUT.md).

## How it works

```
Obsidian Vault (markdown + tags)
        │  npm run resume
        ▼
  data/resume.json ──► Chrome print ──► output/*.pdf

Chrome (CDP, logged-in)  ──► db/job_cache.json  ──► shortlist / customize / greet / track
                                        │
                        tools/registry (14 tools)  +  --json contracts
                                        │
                        Scout agent loop (LLM tool-calling)  ──►  TUI cockpit
```

- `scripts/_*.js` — shared logic (pure, unit-tested). `scripts/*.ts` — thin CLIs.
- `tools/registry.js` — the 14 tools the agent can call (`read`/`write`/`destructive`).
- `db/scout-state.json` — the agent's memory (preferences, last run, approvals).

Design details: [`SCOUT.md`](./SCOUT.md). Human handbook (中文): [`USAGE.md`](./USAGE.md).
Agent-facing notes: [`SKILL.md`](./SKILL.md).

## Project structure

```
scripts/    CLIs (.ts) + shared libs (_*.js)
tools/      Scout tool registry + runner
config/     example configs (real ones gitignored)
data/       resume.json (generated, gitignored)
db/         job cache & state (gitignored)
SCOUT.md    agent design spec   USAGE.md  user guide
```

## Disclaimer

This project automates interactions with third-party websites (e.g. Boss直聘 / zhipin.com) using a
browser session you control. It may violate those sites' terms of service. **Use at your own risk.**
The authors provide no warranty and accept no liability for account restrictions, data loss, or
damages. Do not use others' credentials. Rate-limit responsibly. See [`LICENSE`](./LICENSE).

## Contributing

Issues and PRs welcome. Please run `npm test` before submitting and keep the determinism boundary
(LLM = language/orchestration, code = facts/side-effects). See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) © 2026 githubmnume

---

## 中文速览

个人求职工具，Boss直聘自动化 + 简历/搜岗/短名单/定制/打招呼/投递追踪，外加一个会用自然语言调度这些能力的 agent（Scout）和 TUI。

```bash
# 初始化本地配置（真实文件已被 gitignore）
cp config.example.json config.json            # 改 vaultPath 为你 ResumeVault 绝对路径
cp config/variants.example.json config/variants.json
cp config/candidate-preferences.example.json config/candidate-preferences.json
cp config/greeting-profile.example.json config/greeting-profile.json
cp .env.example .env                          # 填 SCOUT_LLM_API_KEY（用 agent 时）
cp config/boss-cookie.example.txt config/boss-cookie.txt

PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install
npm run ui        # 菜单 + 「Scout 对话」
npm run -s recap  # 周报 + 待跟进
```

> 仅供个人学习研究，需自行遵守目标平台用户协议；风险自负。详见 [`LICENSE`](./LICENSE)。
> 详细中文说明见 [`USAGE.md`](./USAGE.md)、设计方案见 [`SCOUT.md`](./SCOUT.md)。
