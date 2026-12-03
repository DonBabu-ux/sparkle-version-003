# Implementation Plan: Sparkle production release readiness

Source: release-readiness handoff (2026-12-03) + CI/security work completed this session.
Scope target: **prod-ready by end of today**, defined in the Final Checkpoint below.

## Overview

`main` is now honest (all CI gates green: backend 716/716, frontend lint + type gate + 1094/1094 tests + build), and the three security findings are fixed. What remains is release engineering plus a device smoke test. Today's plan covers: stopping the debug-APK publication hazard, wiring release signing into CI, producing an AAB, deriving `versionCode` in CI, and one real-device smoke pass. The full verification matrix (Android 7–16, accessibility, low-end performance) is explicitly **deferred**, listed in the Final Checkpoint so it is not silently forgotten.

## Architecture Decisions

- **Fail closed on secrets.** `app/build.gradle` falls back to *debug signing* when `STORE_PASSWORD` is absent (it logs a warning and produces an installable-but-undeployable APK). CI must never rely on that fallback: the release job checks all four signing inputs and hard-fails before packaging if any is missing. A debug-signed APK reaching the rolling "latest" release is the failure mode this plan exists to prevent.
- **Keystore as a secret, never in the repo.** Keystore (`sparkle-release.jks`) stays gitignored; CI decodes `KEYSTORE_BASE64` into a build-scoped file. Credentials come from GitHub repository secrets only. Nothing secret is written to disk in the repo or echoed.
- **`versionCode` from `github.run_number`.** Replaces the machine-local `android/version.properties` counter, which cannot be monotonic across CI and dev machines. `versionName` keeps sourcing from `frontend/package.json` (users see it; APK filename uses it).
- **OTA untouched.** The OTA path works and is out of scope; the plan only gates the APK steps of the release workflow, so OTA keeps publishing on every merge.
- **Rolling "latest" release stays** (permanent `sparkle.apk` link + OTA first-install) — now carrying the *signed release* build instead of debug.
- **AAB as a release asset.** `bundleRelease` output uploaded alongside the APK; Play console submission itself is a manual, human step after this plan (store listing, data-safety form etc. are not engineering work).

## Task List

### Phase 0 — Stop the bleeding (must land before any other push to main)

- [ ] **Task 0: Gate the release workflow's APK steps and fail closed on secrets**
  - Edit `.github/workflows/release.yml`: keep everything through the OTA publish (user-confirmed working); add a guard so the APK steps only run when a repo variable `RELEASE_APK_ENABLED=true`, and add an explicit preflight step that fails the job when any of `KEYSTORE_BASE64 / STORE_PASSWORD / KEY_ALIAS / KEY_PASSWORD` is unset.
  - Acceptance: with the variable off (or secrets missing), a push to main still publishes OTA and skips APK with a clear warning; with everything set, APK proceeds. No path can publish a debug-signed artifact.
  - Verification: `workflow_dispatch` a dry run with the guard off (OTA runs, APK skipped); inspect logs for the skip reason.
  - Scope: S (1 file). No dependency on secrets existing.

### Phase 1 — Release pipeline (core of today)

- [ ] **Task 1: Signed release APK from CI** (depends: 0, user secrets)
  - `release.yml`: decode `KEYSTORE_BASE64` → `android/app/sparkle-release.jks` (gitignored, cleaned up after); run `./gradlew app:assembleRelease -PSTORE_PASSWORD=... -PKEY_ALIAS=... -PKEY_PASSWORD=... --console=plain`; replace the `cp` of debug output with the release output dir.
  - Acceptance: APK is ~8–9 MB (R8-shrunk), signed with the release key.
  - Verification: CI step runs `apksigner verify --print-certs` and asserts the signer is the release certificate, not the debug one (fails the job otherwise). Locally reproducible with the same flags.
  - Scope: S (1 file).

- [ ] **Task 2: `versionCode` from CI** (depends: none; independent of 1)
  - `release.yml` passes `-PVERSION_CODE=${{ github.run_number }}`; `app/build.gradle` prefers that property over the `version.properties` counter when present (file remains for local builds).
  - Acceptance: two CI runs produce strictly increasing `versionCode` with no `version.properties` mutation; local release builds unchanged.
  - Verification: `aapt dump badging` (or gradle output) shows the injected `versionCode`; full backend+frontend suites still green after the gradle edit.
  - Scope: S (2 files).

- [ ] **Task 3: AAB via `bundleRelease`** (depends: 1)
  - Add `./gradlew app:bundleRelease` with the same signing properties; upload `app-release.aab` to the rolling release.
  - Acceptance: an AAB exists as a release asset, signed, `bundletool`-inspectable.
  - Verification: CI step asserts the file exists and `jarsigner -verify` passes; artifact downloaded and inspected once locally.
  - Scope: S (1 file).

- [ ] **Task 4: Merge gate for Phase 1** (depends: 1–3)
  - One PR per task or one combined release PR; CI green on all jobs; the workflow run publishes exactly: OTA bundle + signed APK + AAB.
  - Acceptance: release run `conclusion: success`; downloaded APK installs on a device (see Task 5); AAB present.
  - Scope: S.

### Phase 2 — Device smoke (the only real-world verification today)

- [ ] **Task 5: One-device smoke pass** (depends: 4; needs the user's phone)
  - Install the CI-produced signed release APK. Script: signature check (not debug-signed), cold start, login, feed scroll, story create + view (this is also the CSS visual check for the unmerged LightningCSS fix), OTP send → Reawap delivery → webhook updates `otp_delivery_logs` (proves the fail-closed fix end-to-end), offline queue replay, one admin console view.
  - Acceptance: every step passes; screenshots/logs captured.
  - Verification: `device-test-loop` style checklist executed by the user with me driving the steps.
  - Scope: M.

- [ ] **Task 6: Merge the CSS branch after visual confirmation** (depends: 5)
  - `fix/css-lightningcss-legacy-theme` merges only after its `[class~="..."]` overrides render correctly on the device in Task 5.
  - Acceptance: visual confirmation recorded, then merged; release workflow reruns once.
  - Scope: S.

### Checkpoint: "Production ready" for today

**Scope decided with the user (2026-12-03): signed APK + AAB from CI; device test deferred to whenever a phone is available, not dropped.**

- [ ] CI on `main` green; release run publishes OTA (unchanged) + **signed release APK** + **AAB**
- [ ] `apksigner`/`jarsigner` assertions prove the release signature in the publish path (a debug-signed artifact cannot ship)
- [ ] `versionCode` derives from `github.run_number`; no machine-local counter in CI
- [x] **Signing path proven locally** (2026-12-03): local `app:assembleRelease` (R8, 8.8 MB) signed with the real key — `apksigner verify --print-certs` shows DN `CN=Don Babu, OU=Sparkle…` and signer SHA-256 `75e2cf29…3dab52`, exactly the fingerprint in the signing backup. CI passes the same three values via `ORG_GRADLE_*`, so the CI artifact carries the identical signature.
- [ ] No secret, keystore, or credential in any commit (`git log -p` review of the release PR)
- [ ] Device smoke pass (Task 5) + CSS branch merge (Task 6) scheduled for the next phone session; smoke script pre-written so it is plug-and-play

### Explicitly deferred (recorded; NOT part of today's definition)

- Android 7–16 device matrix; accessibility audit; low-end hardware performance
- ~~R8 keep-rule coverage audit~~ — **done 2026-12-03**: all 8 `com.sparkleapp.plugins.*` classes are public `com.getcapacitor.Plugin` subclasses, covered by Capacitor's own consumer rules (annotated `@PluginMethod`/callback members included); the 7 that matter are registered by class reference in MainActivity (reachable). Local `assembleRelease` verified: 8.8 MB, BUILD SUCCESSFUL. Findings, no action needed: `SparkleDiagnosticsPlugin` is dead (never registered, zero frontend callers); `mediaGallery.ts`'s header comment claims the build ships no MediaGallery plugin, but MainActivity registers one (JS stays no-op by design — comment is stale).
- Crash/analytics instrumentation (none exists in the tree — a launch-readiness question). **Research done 2026-12-03**: firebase-admin is already wired for FCM (a Firebase project exists), but no Crashlytics; the Android app has **no uncaught-exception handler**, so a release-build crash dies silently with no report; the backend logs via winston to console/file with no external tracking. Options for the owner:
  (a) Firebase Crashlytics — least new plumbing given the existing Firebase project, but adds the Crashlytics SDK + Gradle plugin to the app and needs a data-collection statement against the intelligence privacy contract;
  (b) local-only capture — an uncaught-exception handler writing a stack to app-private storage with an opt-in "send report" prompt, no data leaves the device unsent; smallest, privacy-clean, but no aggregation;
  (c) ship as-is — every release crash is invisible until a user complains.
  Recommendation: (a) if the Firebase console is acceptable under the privacy contract, else (b). Not implemented — adding an external service is ask-first, and untested native crash code should not ship the same day it is written.
- `backend-integration` DB matrix (needs DB secrets), Vercel/Cloudflare deploy checks (external; the Vercel root-bundle bug is fixed in PR #27 — the dashboard-side cause still needs `vercel login` + `vercel inspect` to confirm)
- Play Console submission itself (store listing, data-safety, rollout) — human step after the AAB exists

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| User can't create the 4 repo secrets today | Tasks 1–4 blocked | Task 0 still lands (no debug APK ships); signing done tomorrow with the same plan |
| Debug-signing fallback fires silently in CI | A debug APK reaches users | Task 0/1 preflight fails closed + `apksigner` assertion in the publish path |
| `github.run_number` not monotonic enough for Play | Upload rejected later | It is strictly increasing per repo run; for the first Play upload use the AAB from a known run and confirm against Play's counter |
| R8 release breaks runtime behavior smoke misses | Broken release shipped | Task 5 smoke pass before declaring ready; keep rules adjusted as findings appear |
| No device available today | Phase 2 blocked | Definition-of-ready not met; report honestly rather than claim done |
| Time overrun | Partial release work | Order is 0 → 1 → 2 → 3; each is independently mergeable and leaves the repo consistent |

## Open Questions (need the user before Phase 1)

1. Create the four repo secrets now? `KEYSTORE_BASE64` (from the backed-up `sparkle-release.jks`), `STORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` — Settings → Secrets and variables → Actions. I can generate the base64 line for you; you paste it.
2. Confirm `versionCode = github.run_number` (recommended) vs. a persisted counter file in-repo (rejected: drifts).
3. Accept today's definition-of-ready (signed APK + AAB from CI + one-device smoke), with the device matrix/a11y/perf deferred and recorded?

## Parallelization Opportunities

- Task 2 (versionCode) is independent of Task 1 (signing) — can be built and reviewed in parallel.
- Task 5's script can be written while Task 1's CI runs.
- Everything else is sequential by dependency.