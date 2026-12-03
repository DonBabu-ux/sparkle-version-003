# Task list: Sparkle production release readiness

Plan: tasks/plan.md. Ordered; each task independently mergeable. Check `tasks/plan.md` for acceptance criteria detail.

## Phase 0 — Stop the bleeding

- [x] **Task 0** — Gate the release workflow's APK steps; fail closed when signing secrets are missing (OTA path untouched and keeps publishing)
  - Merged in `a94c408` (PR #25). Verified live: release run on main showed `RELEASE_APK: false`, APK steps skipped, OTA published (one transient OtaKit 500, clean on rerun)

## Phase 1 — Release pipeline

- [x] **Task 1** — Signed release APK from CI: decode `KEYSTORE_BASE64`, `app:assembleRelease`, `apksigner` assertion in the publish path
  - Code merged (a94c408); exercised for real once the 4 secrets exist (below)
- [x] **Task 2** — `versionCode` from `github.run_number` via `ORG_GRADLE_VERSION_CODE`; `build.gradle` prefers the explicit property
  - Merged (a94c408); gradle configuration validated locally
- [x] **Task 3** — AAB via `app:bundleRelease`, published as `sparkle.aab`
  - Code merged (a94c408); exercised for real once the 4 secrets exist
- [ ] **Task 4** — Enabling run: create the 4 secrets, set `RELEASE_APK_ENABLED=true`, dispatch release, confirm OTA + signed APK + AAB published with signatures asserted
  - **Owner action** — see the checklist in the handoff message. Until this runs, the release pipeline is code-complete but never exercised with the real key.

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