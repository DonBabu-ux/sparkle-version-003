#!/usr/bin/env pwsh
# Production checklist gate — see docs/PRODUCTION_CHECKLIST.md §17.
#
# The logic lives in production-check.cjs so the bash, PowerShell and
# `npm run check:prod` entry points all run exactly the same checks.
# Usage: .\scripts\production-check.ps1 [-ReportOnly]
$ErrorActionPreference = 'Stop'
& node $PSScriptRoot\production-check.cjs @args
exit $LASTEXITCODE