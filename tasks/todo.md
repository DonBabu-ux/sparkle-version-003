# Task list: Sparkle production release readiness

Plan: tasks/plan.md. Ordered; each task independently mergeable. Check `tasks/plan.md` for acceptance criteria detail.

## Phase 0 — Stop the bleeding

- [ ] **Task 0** — Gate the release workflow's APK steps; fail closed when signing secrets are missing (OTA path untouched and keeps publishing)
  - Verify: workflow_dispatch with guard off → OTA runs, APK skipped with a warning; no path publishes a debug artifact
  - Files: `.github/workflows/release.yml`

## Phase 1 — Release pipeline

- [ ] **Task 1** — Signed release APK from CI: decode `KEYSTORE_BASE64`, `app:assembleRelease` with `-P` signing properties, `apksigner` assertion in the publish path
  - Depends: 0, user secrets
  - Verify: APK ~8–9 MB, release signature asserted by CI; same build reproducible locally
  - Files: `.github/workflows/release.yml`
- [ ] **Task 2** — `versionCode` from `github.run_number`; `build.gradle` prefers `-PVERSION_CODE` over the local counter
  - Depends: none (parallel with 1)
  - Verify: increasing versionCode across runs, no `version.properties` mutation in CI, suites green
  - Files: `.github/workflows/release.yml`, `android/app/build.gradle`
- [ ] **Task 3** — AAB via `app:bundleRelease`, uploaded to the rolling release
  - Depends: 1
  - Verify: AAB asset present, `jarsigner -verify` passes, downloaded + inspected once locally
  - Files: `.github/workflows/release.yml`
- [ ] **Task 4** — Merge gate: release run green, publishes OTA + signed APK + AAB
  - Depends: 1–3

## Phase 2 — Device smoke (deferred per user decision 2026-12-03; scheduled for next phone session)

- [ ] **Task 5** — One-device smoke: signature check, cold start, login, feed, story create/view (CSS visual check), OTP via Reawap → webhook → `otp_delivery_logs`, offline queue replay, admin console
  - Depends: 4, user's phone; smoke script to be pre-written during Phase 1 so it runs plug-and-play
- [ ] **Task 6** — Merge `fix/css-lightningcss-legacy-theme` after its overrides render correctly in Task 5
  - Depends: 5

## Checkpoint — "Production ready" (user-agreed bar for today)

- [ ] CI green on main; release run publishes OTA + signed release APK + AAB
- [ ] `apksigner`/`jarsigner` assertions prove the release signature in the publish path
- [ ] `versionCode` from `github.run_number`; no machine-local counter in CI
- [ ] No secrets/keystore in any commit
- [ ] Device smoke + CSS merge scheduled (deferred, recorded — not dropped)

## Deferred (recorded, not today)

- [ ] Android 7–16 matrix, accessibility audit, low-end performance
- [ ] R8 keep-rule coverage audit
- [ ] Crash/analytics instrumentation decision
- [ ] Play Console submission (human step)