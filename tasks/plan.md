# Implementation Plan: sparkle production truth

Source: post-walk findings (2026-12-05). Score before: 88.

## Overview
Every gate was green, but `docs/PRODUCTION_CHECKLIST.md` still declared the app
NOT READY because of a typecheck failure that no longer exists. The staleness
masked the genuine blockers. Phase 1 makes the doc and the gates agree.

## Task List

### Phase 1: Truth
- [x] Task 1: every checklist claim re-verified against the current tree; stale claims corrected (typecheck, AAB produced by release.yml, Crashlytics declared, test counts, bundle sizes, Cordova is Capacitor)
- [x] Task 2: `scripts/production-check.cjs` + `.sh`/`.ps1` wrappers, `npm run check:prod` — 11 blocking gate items, 10 report-only readiness items
- [x] Task 3: CI wired — `prod-check` job (blocking) + `release-readiness` job (reported, never fails); both workflows machine-validated with js-yaml

### Checkpoint: Phase 1
- [x] `npm run check:prod` exits 0; 11/11 gate items pass
- [x] Genuine blockers now visible: no crash-reporting call sites, no analytics, no device proof, no Play App Signing

### Phase 2: The real blockers
- [ ] Task 4: wire the existing Crashlytics bridge into the JS layer (bridge + plugin exist, 0 call sites)
- [ ] Task 5: add an analytics dependency + events for the funnel that matters
- [ ] Task 6: Play App Signing enrolment runbook

### Phase 3: Cold start
- [ ] Task 7: split `/health` into `/health/live` (process up, <1s) and `/health/ready` (schema done) so a 20s DDL run doesn't read as an outage

### Phase 4: Warning debt
- [ ] Task 8: replace empty `catch (e) {}` in the 5 named stores/services
- [ ] Task 9: decide `backend/src/hooks/useUserTabs.ts` (misfiled frontend hook: move or delete)

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Doc corrections hide a real failure | Med | The gate script runs the commands; it failed on the two genuine gaps |
| Blocking CI on signing items | Med | Signing items are report-only by design |

## Open Questions
- Owner: who holds the keystore? Play enrolment needs it.
- Owner: is `email_digests`-style runtime table creation acceptable long-term, or do marketplace tables need migrations?