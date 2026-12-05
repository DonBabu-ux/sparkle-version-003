#!/usr/bin/env sh
# Production checklist gate — see docs/PRODUCTION_CHECKLIST.md §17.
#
# The logic lives in production-check.cjs so the bash, PowerShell and
# `npm run check:prod` entry points all run exactly the same checks.
# Usage: sh scripts/production-check.sh [--report-only]
set -e
exec node "$(dirname "$0")/production-check.cjs" "$@"