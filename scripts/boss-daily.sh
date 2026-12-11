#!/usr/bin/env bash
# Boss 每日例行 — 搜索 + JD + 评分 + 看板
# 用法: ./scripts/boss-daily.sh [variant]
# Cookie 过期: node --experimental-strip-types scripts/boss-extract-cookie.ts

set -euo pipefail
cd "$(dirname "$0")/.."
VARIANT="${1:-ai-engineer}"
node --experimental-strip-types scripts/boss-daily.ts "$VARIANT"
