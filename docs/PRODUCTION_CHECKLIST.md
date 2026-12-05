# Sparkle Production Checklist

Status: **NOT READY** — as of 2026-12-05. Every build, lint and test gate in
this repo is green; what is left is release engineering and on-device proof.

Legend: `[x]` verified · `[~]` partial / weak evidence · `[ ]` not done · `[!]` known blocker

Every item below is tied to a command or a file in this repo. "Verified" means
someone ran it and saw the result — not that the code looks correct. Verified
lines name the command and the date. Re-run the whole set with
`npm run check:prod` (see §17); it prints PASS/FAIL per item and exits non-zero
when a gate item fails.

> **Latest pass (2026-12-05):** the frontend **typecheck gate is green — 0
> errors**. `npm run typecheck` and `npx tsc -p tsconfig.app.json --noEmit`
> both exit 0 on the current tree. The 2026-12-03 pass below reported 10
> typecheck errors and treated that as the headline blocker; that measurement
> is **stale and is corrected here** — the fix (`70152d18` "chore: zero
> TypeScript errors (130 -> 0)", 2026-11-25) was already on the branch, and the
> 2026-12-03 note predated a re-run. A gate that was red once is not evidence it
> is red today — the same rule that produced the old note now retires it.
>
> The genuine blockers, in the order they will bite: **the app has never run on
> a device**, the **release build (R8, release signing) has never been proven**,
> **no Google Play App Signing enrolment**, and **the JS layer never reports
> into the Crashlytics bridge that now exists**. Remote-DB instability is still
> unexplained.

## Corrections recorded on 2026-12-05

- Frontend typecheck: **FAILS → PASSES** (0 errors; 70152d18, re-verified today).
- "No Android App Bundle is produced anywhere": **stale**. There is still no
  `bundleRelease` *npm script*, but `.github/workflows/release.yml` (job step
  "Build signed AAB", `./gradlew app:bundleRelease`, added in `d1eb7b07`) does
  produce, sign-verify and publish `sparkle.aab`. The conclusion "there is no
  artifact this app can be uploaded with" is false.
- "AndroidManifest.xml sets `usesCleartextTraffic` … one of the two is a lie":
  **stale**. The manifest sets `android:usesCleartextTraffic="false"` with
  `tools:replace`, and there is no `network_security_config` anywhere. Both
  sides now say the same thing.
- "No error monitoring, no crash reporting, no analytics — nothing in the
  dependency tree": **stale for native**. `firebase-crashlytics` is declared in
  `android/app/build.gradle:139` and auto-initialises from
  `android/app/google-services.json`, and `SparkleDiagnosticsPlugin.java`
exposes a JS bridge (`recordNonFatal`, `log`, `setUserId`). Corrected
  2026-12-05 (second pass): the JS layer now calls it —
  `frontend/src/services/crashReporting.ts` is the typed wrapper, `main.tsx`
  installs the `window.error`/`unhandledrejection` handlers through it and
  `components/ErrorBoundary.tsx` forwards render-phase crashes. What remains
  true: **there is no analytics dependency at all**; `services/analytics.ts` is
  a local-only event bus, so retention and post-launch regressions still cannot
  be measured until a vendor (or a server endpoint) is chosen.
- `version.pro`: the file is `android/version.properties` (not `version.pro`),
  it is machine-local and git-ignored (`android/.gitignore:105`), and CI
  overrides it with `-PVERSION_CODE=${{ github.run_number }}`
  (`android/app/build.gradle:42-48`).
- `backend/tests/` holding 4 files missed the real suite tree: root `tests/`
  holds 68 files (66 assertion suites + 2 load harnesses); `npm test` globs it
  via `scripts/run-backend-tests.cjs`.
- `marketplace_search_history` / `marketplace_notifications` have **no versioned
  migration** — they are created at runtime by
  `backend/utils/database/init.js:2474,2489` (`CREATE TABLE IF NOT EXISTS`) and
  are also in `backend/data/db.sql`.

---

## 1. Build artifacts

- `[x]` **Frontend typecheck PASSES — `npx tsc -p tsconfig.app.json --noEmit`
  exits 0.** Verified 2026-12-05 (`npm run typecheck` and the direct `tsc` both
  exit 0). The ten errors listed here on 2026-12-03 (`AdminIntelligenceDashboard`
  `canDecryptOrLookup`, `PluginListenerHandle`, `IntelligenceIdentity`,
  `piiSanitizer`, `SicClient` `effectiveType`/`saveData`, and the four
  `mediaGallery` test errors) were fixed by `70152d18` on 2026-11-25, before the
  checklist's "failing" measurement was taken. Do not re-report this as red
  without re-running it.
- `[~]` Frontend lints — `npx eslint .` exits 0 on **0 errors**, but **1010
  warnings**. Verified 2026-12-05 (second pass), down from exactly 1057.
  Breakdown: `no-explicit-any` 684, `no-unused-vars` 144, `no-empty` **53**,
  `react-hooks/exhaustive-deps` 63, `react-refresh/only-export-components` 25,
  `no-require-imports` 18, `prefer-const` 11, `no-constant-binary-expression` 5.
  The `no-empty` family is not cosmetic: the 24 empty `catch (e) {}` blocks in
  `Messages.tsx`, `uploadStore.ts`, `chatStore.ts` and `CallProvider.tsx` —
  the ones on the failing path of a local delete tombstone, a call-history
  read or a video upgrade — were given handlers on 2026-12-05; 53 remain
  across `PermissionService`, `socketService`, `ServerFailoverManager` and
  others. Swallowed errors in production = failures you never hear about.
- `[x]` Frontend tests — `npx vitest run`: **1105 passed / 123 files**
  (verified 2026-12-05, after the crash-reporting and analytics work).
  The 2026-12-03 note ("1054/1054 earlier, the
  `mediaGallery` test no longer typechecks so it cannot be passing") is stale:
  the suite typechecks and passes, and is now larger than the earlier count.
- `[x]` Backend tests — `npm test`: **718/718 pass, 152 suites, 0 fail**
  (verified 2026-12-05, full scope). The 2026-12-03 note ("16/16 marketplace,
  not re-run after merge") is stale. CI runs the no-database subset
  (`BACKEND_TEST_SCOPE=pure npm test`, as in `ci.yml`) = 362 passed.
  Full scope on a loaded machine is flaky: the slow DB suites
  (`accountLifecycle`, `dataCentreAndRecovery`, `dbErrorHandlingValidation`)
  time out under concurrency and each passes when run alone; the same flake
  reproduces on a clean checkout, so it is environmental, not a regression.
- `[x]` Debug APK builds — `npm run build:apk`. Artifact on disk:
  `android/app/build/outputs/apk/debug/sparkle-1.0.6.apk`, **16.90 MB**,
  debug-signed (`apksigner verify --print-certs` → `CN=Android Debug`,
  verified 2026-12-05). Built 2026-12-03 18:04 — after `70152d18` but **before
  the current HEAD** (`00e412ee`, 2026-12-04), so it does not cover today's tree.
- `[x]` Release APK builds — `npm run build:apk:release`. Artifact on disk:
  `android/app/build/outputs/apk/release/sparkle-1.0.6.apk`, **8.80 MB** (R8 +
  shrinkResources, `minifyEnabled true`, `build.gradle:88-92`), **release-signed**
  — `apksigner verify --print-certs` → `Signer #1 certificate DN: CN=Don Babu,
  OU=Sparkle, O=Sparkle, L=Nairobi, ST=Nairobi, C=KE`, SHA-256
  `75e2cf29…63dab52` (verified 2026-12-05). Built 2026-12-03 13:xx, so like the
  debug APK it predates HEAD.
- `[x]` No service worker / PWA artifacts in the WebView bundle
  (`frontend/scripts/buildForApk.cjs` asserts it, and the merged release assets
  contain no `sw.js`/`workbox`/`manifest.webmanifest` — verified 2026-12-05).
  Note the split by design: the *web/OTA* build (`npm run build`) legitimately
  emits `dist/sw.js` (PWA `generateSW`, 213 precache entries) and the APK build
  strips it. Do not "fix" the web build's service worker — OTA needs it.
- `[x]` CSS parser warnings — 0 (verified 2026-12-05: `npm run build` in
  `frontend/` completed with no CSS/LightningCSS warnings). The
  `fix/css-lightningcss-legacy-theme` branch is still unmerged; the visual
  consequence is unchecked (see §4).
- `[~]` **No `bundleRelease` npm script exists** — `package.json` only has
  `assembleDebug` (`build:apk`) and `assembleRelease` (`build:apk:release`),
  both APKs, so a local `npm run` cannot produce an AAB. **But this is no longer
  "no App Bundle anywhere":** `.github/workflows/release.yml` builds
  `./gradlew app:bundleRelease`, verifies the bundle signature, and publishes
  `sparkle.aab` beside the APK on the rolling `latest` release (commit
  `d1eb7b07`). The remaining work is a local convenience script plus Play
  enrolment (§2), not a missing artifact. The old wording ("there is no artifact
  this app can be uploaded with") was wrong and is corrected.
- `[~]` `versionCode` auto-increments — from **`android/version.properties`**
  (the checklist's `android/app/version.pro` does not exist), on *every*
  packaging build including debug. The file is **machine-local and git-ignored**
  (`android/.gitignore:105`; `git check-ignore` confirms), so two machines can
  still emit the same code. Mitigated for CI only: `build.gradle:42-48` lets
  `-PVERSION_CODE` win and `release.yml` passes `github.run_number`. Fix the
  local half by committing the counter or always building in CI.
- `[x]` `capacitor.config.json` sets `cleartext: false` and `androidScheme: https`
  (root config and the copy packaged into the APK at
  `android/app/src/main/assets/capacitor.config.json` — verified 2026-12-05).
- `[x]` **The `usesCleartextTraffic` contradiction is resolved.**
  `android/app/src/main/AndroidManifest.xml` sets
  `android:usesCleartextTraffic="false"` with
  `tools:replace="android:usesCleartextTraffic"`, and no
  `networkSecurityConfig`/`network_security_config` exists in the tree. Nothing
  to resolve; the 2026-12-03 "one of the two is a lie" item is retired.
- `[~]` Repeat every gate above on the release branch after merge — **partly
  done**: typecheck, lint, tests and both web builds were re-run on the current
  HEAD on 2026-12-05. The Android packaging gates are not: both APK artifacts
  on disk are from 2026-12-03 and predate HEAD (`00e412ee`, 2026-12-04). Rebuild
  before shipping.

## 2. Signing and identity

- `[x]` Release keystore exists — `android/app/sparkle-release.jks` (2241 bytes,
  on disk, verified 2026-12-05). Its validity-to-2054 and cert contents come
  from the earlier `signing-path-verified` pass; re-running `keytool -list -v`
  needs `STORE_PASSWORD`, which is not available here. CI re-proves the signing
  path on every release run (`release.yml` preflight + `apksigner verify`).
- `[x]` Release APK signed with it — verified 2026-12-05 by
  `apksigner verify --print-certs` on the 8.80 MB release APK:
  `CN=Don Babu, OU=Sparkle, O=Sparkle` (not `CN=Android Debug`). Debug APK
  verified debug-signed the same way. Cert-digest equality with the keystore
  itself still needs the password — CI's fail-closed preflight covers it.
- `[x]` Credentials live outside the repo: `.gitignore` covers `*.jks`,
  `*.keystore`, `keystore.properties`, `local.properties` (lines 53-54, 107-109,
  127; `*.keystore` added 2026-12-05, uncommitted). The keystore and
  `google-services.json` are on disk but untracked, and `signingConfigs.release`
  only activates when `STORE_PASSWORD` is present (`build.gradle:71-80`).
- `[~]` Keystore backed up — location not verified from here (unchanged).
- `[!]` **No Google Play App Signing.** Keystore loss = app can never be updated.
  Enrol before first upload. Unchanged — a Play Console action, nothing in this
  repo can verify or fix it.
- `[ ]` Verify the backup keystore actually opens on a different machine
- `[x]` `applicationId` and version policy — **answered** 2026-12-05:
  `applicationId "com.sparkleapp"` (`build.gradle:59`); `versionName` is derived
  from `frontend/package.json` (`build.gradle:18-29`); `versionCode` is the
  auto-increment counter, overridden per-run in CI (`build.gradle:42-48`). The
  auto-versioning commit (`987b728f`) concern is closed; only the machine-local
  counter in §1 remains.

## 3. Runtime verification — device

- `[ ]` **Install the release APK on a real phone.** Nothing has been run yet, not once.
  A ready-made runbook exists now — `docs/device-smoke-test.md` (2026-12-03) —
  with the signature/size/install checks and a results table. Still unexecuted.
- `[ ]` Smoke test cold start, login, and navigation on that build
- `[ ]` Confirm the merged native code actually works: `MediaGalleryPlugin`, `MainActivity`, local notifications, push
- `[~]` **R8 is on for release only** — and the *config* side is now verified
  (2026-12-05): `proguard-rules.pro` keeps `SourceFile,LineNumberTable`, keeps
  the two reflection-instantiated classes (`SparkleIntelligenceSyncWorker`,
  `SparkleIntelligencePlugin` via WorkManager), and `git grep` finds **no**
  `@JavascriptInterface` and **no** Gson/JSON model users under `android/` — so
  there is no reflection surface left unkept that this repo can see. What is
  still unproven is the release build *on a device* (the `ClassNotFoundException`
  / `NoSuchMethodError` signatures in `docs/device-smoke-test.md` §1). Config:
  good enough; proof: outstanding.
- `[ ]` Verify no `debuggable` flag or `StrictMode` leaks into the release build
- `[ ]` Test on a low-RAM device — the JS bundle is heavy (see Performance)
- `[ ]` Test a clean install *and* an upgrade over the previous build (signing/upgrade path)
- `[ ]` Camera, filesystem, and permissions flows on Android 13/14/15 — `MediaGalleryPlugin` is new

## 4. Visual and UX verification

- `[ ]` **The CSS fix ships, but nobody has looked at the result.** 48 selectors now match class names as exact strings — a mismatch fails silently
- `[ ]` Walk chat and marketplace in **light and dark** mode, compare against intended design
- `[ ]` Walk the marketplace routes that changed today (reviews, offers, disputes, seller analytics)
- `[ ]` Check `theme-legacy` overrides still apply (rules now rewritten, not simply re-escaped)
- `[~]` e2e walk — `scripts/e2e-walk.cjs` exists and **has been run for 4
  routes** (2026-12-03): `docs/e2e-walk-report.md` (laptop `/marketplace/my-shop`
  rendered + interacted), with route plans `docs/walks/01-08`. Not yet the
  marketplace set this item asks for, and no console-error check.
- `[ ]` Verify no console errors in the WebView during those walks

## 5. Backend and data

- `[!]` **Remote DB instability** (`ETIMEDOUT`, `ECONNRESET`) caused transient 500s earlier. Root cause unknown.
  Nothing in the tree explains or reproduces it (checked 2026-12-05: no timeout /
  pool-limit config story in `backend/config`, no incident doc). Operational,
  needs the DB host's metrics — treat as an open blocker.
- `[~]` Confirm the DB migrations the merge added (`marketplace_search_history`,
  `marketplace_notifications`) ran in production, not just `db.sql` —
  **corrected 2026-12-05**: there are no migration files for these two tables at
  all. They are created at runtime by
  `backend/utils/database/init.js:2474,2489` (`CREATE TABLE IF NOT EXISTS`) and
  also defined in `backend/data/db.sql:672,708`. So "did the migration run" is
  the wrong question; the right one is "did the runtime init run against
  production", which needs DB access to answer.
- `[~]` Verify the merged features have any test coverage at all — **checked
  2026-12-05**: OTP router/router messages are covered (`tests/otpProviders.test.js`
  exercises `OtpProviderRouter` + `ReawapService`), and encrypted-user
  intelligence is covered (`tests/intelligenceSecurity.test.js`, incl. the
  "private key must never ship in the APK" assertion). **Not** covered: the
  Reawap *webhook* route itself and the BullMQ/notification throttle path
  (no test file references them).
- `[~]` `backend/tests/` holds 4 files for a backend of this size — **the count
  was looking at the wrong directory.** Root `tests/` has 68 files (66 suites,
  plus `empirical_capacity_load_test.js` / `render-saturation.js` load
  harnesses), including 14 marketplace suites; `backend/tests/` adds 4 more
  (identity-bloom ×3, turso-messages). `npm test` globs root `tests/` so nothing
  on disk is silently skipped (`scripts/run-backend-tests.cjs`).
- `[ ]` Check rate limiting / throttle behaviour under the merged BunMQ path
- `[x]` Confirm the backend serves the signed APK's WebView requests over the
  intended origin — **answered 2026-12-05**: cleartext is off on both sides
  (`capacitor.config.json cleartext:false`, manifest
  `usesCleartextTraffic="false"`), `androidScheme` is `https`, so the WebView
  talks HTTPS and no cleartext exception is needed. The old wording assumed
  cleartext was permitted; it is not.

## 6. Performance

- `[x]` Main JS bundle is 1.8 MB raw / 510 KB gzip — no `manualChunks`
  configured. Verified 2026-12-05 (`npm run build`): entry chunk
  `index-*.js` **1,866.28 kB raw / 509.77 kB gzip**; `docs/bundle-weight-findings.md`
  measured 487 kB gzip on 2026-12-03. The numbers are confirmed; the *fix*
  (lazy-importing three.js, socket.io-client, qrcode, canvas-confetti) is still
  open and deliberately deferred.
- `[x]` `MicrophoneShowcase` 938 KB, `Moments` 700 KB, `Messages` 680 KB —
  split candidates. Verified 2026-12-05: 938.11 kB / 699.88 kB / 680.42 kB.
  Route-level chunks already exist; the four libraries above bypass them.
- `[ ]` Measure cold-start time on a mid-range device, not emulator
- `[ ]` Check memory ceiling under the media gallery and story flows

## 7. Security

- `[!]` **Crash reporting: wired end to end; analytics: still nothing.**
  Corrected 2026-12-05 (second pass) - the old claim ("nothing in the
  dependency tree") is half stale:
  - PRESENT: `firebase-crashlytics` in `android/app/build.gradle:139`
    (auto-initialises from `android/app/google-services.json`), plus
    `SparkleDiagnosticsPlugin.java` exposing `recordNonFatal`, `log`, `setUserId`
    to the JS layer.
  - PRESENT (since 2026-12-05): **JS call sites** -
    `frontend/src/services/crashReporting.ts` is the typed bridge wrapper,
    `main.tsx` routes `window.error`/`unhandledrejection` through
    `initCrashReporting()`, and `components/ErrorBoundary.tsx` forwards
    render-phase crashes in `componentDidCatch`, so the most common WebView
    crash class now reaches Crashlytics. Covered by
    `frontend/src/services/__tests__/crashReporting.test.ts`; the gate item
    "Crash reporting wired into the JS layer" passes.
  - MISSING: analytics of any kind (no dependency in root or frontend
    `package.json`). You cannot measure retention or spot a post-launch
    regression. `frontend/src/services/analytics.ts` is a local-only event bus
    (in-memory + localStorage queue, `track()`, funnel events on login, socket
    connect, deposit/withdraw and client errors), so the instrumentation exists
    but nothing is collected. Choose a vendor or add a server endpoint to close
    it; until then you are still shipping **part-blind**.
- `[x]` `usesCleartextTraffic` is enabled in `AndroidManifest.xml` — **it is
  not**: the manifest sets `false` with `tools:replace` and no network security
  config exists (verified 2026-12-05). Nothing to confirm; claim retired.
- `[x]` Confirm no secrets, tokens, or API keys ship inside `assets/public/` —
  verified 2026-12-05: a pattern scan of the APK bundle
  (`frontend/dist` after `buildForApk.cjs`) for `-----BEGIN … PRIVATE KEY-----`,
  `sk-…`, `otakit_sk_…`, `AKIA…`, Slack tokens found **zero** hits. The gate
  script re-runs this scan on every pass.
- `[~]` Confirm the encrypted-user-intelligence keys are not embedded in the
  client bundle — **test-enforced**: `tests/intelligenceSecurity.test.js` asserts
  the private key never ships in `frontend/`; it passed in the 718/718 run of
  2026-12-05. Good evidence, but it is a test, not a build-time gate — run it on
  every release (it does, via `npm test`).
- `[~]` OTP/Reawap webhook endpoints authenticated, not open — **code-verified
  2026-12-05**: `backend/routes/api/auth.routes.js:67-71` calls
  `reawapService.verifyWebhook(req)` and rejects on failure (fail-closed).
  End-to-end delivery, the unsigned-request 401 and the legitimate-callback path
  are unverified (`docs/device-smoke-test.md` §4 is the runbook).

## 8. Store compliance

- `[x]` `targetSdk 36` — current: `android/variables.gradle:2-4` sets
  `compileSdk = targetSdk = 36`, `minSdk 24` (verified 2026-12-05). Still confirm
  Play's requirement at upload time.
- `[ ]` Data safety form, privacy policy URL, content rating
- `[ ]` Declare every permission the manifest requests with a justification
  (the manifest requests 20+, incl. `PACKAGE_USAGE_STATS` and
  `USE_FULL_SCREEN_INTENT`, which carry Play policy scrutiny)
- `[ ]` App icons and store listing assets exist
- `[x]` Terms/privacy PDFs in `assets/public/docs/` are the versions to ship —
  **the files exist** (verified 2026-12-05): `Sparkle_Kenya_Community_Guidelines_2026-08-21-2.pdf`,
  `Sparkle_Kenya_General_Terms_and_Conditions_2026-08-21.pdf`,
  `Sparkle_Privacy_and_Platform_Policies_Kenya_2026-08-23.pdf`. "The versions you
  intend to be bound by" is still a human decision.

## 9. Operability

- `[ ]` Rollback story — `release:ota` and `release:full` push Capacitor OTA updates; know how to revert one
- `[ ]` Decide whether OTA updates bypass Play review for you, and whether that is acceptable
- `[ ]` Backend deploy / rollback procedure documented and tested
- `[ ]` Someone other than the author can produce a signed build

---

## 10. Over-the-air updates — the highest-risk path in this app

Premise verified 2026-12-05: `@otakit/capacitor-updater` is a dependency and
`release:ota` / `release:full` exist in `package.json`, with `release.yml`
uploading to the OtaKit base channel after every green gate. The liability is
real and the checklist's original framing stands.

- `[ ]` Confirm what an OTA bundle actually contains — it is the whole `dist/` tree, so the
  broken `dist` from today ships straight to existing users, bypassing every other gate here
- `[ ]` Version pinning: can a client refuse an OTA bundle whose version is older/newer
  than it expects
- `[ ]` Staged rollout — is there a percentage rollout, or is every user hit at once
- `[ ]` Test the rollback: push a deliberately broken bundle and prove you can revert it
- `[ ]` Confirm the OTA bundle is signed and the client validates it
- `[ ]` Decide whether OTA changes are permitted to alter native-facing behaviour (they can
  break the WebView↔native bridge that `MediaGalleryPlugin` implements)

## 11. Communications

- `[ ]` Push notifications end to end: FCM credentials, notification channels, permission
  flow, delivery with the app killed, and deep-link tapping through to the right screen
- `[ ]` The merged OTP router / Reawap webhook — delivery verified, not just compiled
- `[ ]` In-app notification bell wires to `marketplace_notifications` (shipped earlier, never verified)

## 12. Auth and account edge cases

- `[ ]` Session expiry and refresh while the app is backgrounded
- `[ ]` OTP flow failure modes: wrong code, expired code, resend rate-limit, phone change
- `[ ]` Account recovery portal (`AccountRecoveryPortal` exists) tested against a real account
- `[ ]` Logout-all / token revocation behaviour

## 13. Offline behaviour

The app has an offline queue (`PersistentOfflineQueue`, `offlineQueueStore`,
`ModernOfflineState`) that has never been exercised.

- `[ ]` Queue survives a cold start and eventually flushes
- `[ ]` Duplicate sends and out-of-order delivery on reconnect
- `[ ]` Queue growth bound — it must not fill storage forever

## 14. Safety and legal

- `[ ]` Reporting and blocking (`ReportListing`, `BlockedUsers`, `UrgentReportModal`) tested
  end to end, including that reports actually reach a moderator
- `[ ]` Terms and privacy acceptance recorded at signup, not just shipped as PDFs in
  `assets/public/docs/`
- `[ ]` The three Kenya legal PDFs are the versions you intend to be bound by

## 15. Accessibility and telemetry

- `[~]` Screen-reader pass over chat, marketplace, and story flows (WCAG AA) —
  **a static scan has now run** (`docs/accessibility-audit.md`, 2026-12-03):
  decorative images and newer components are clean, but serious findings are
  recorded — `pages/Verified.tsx` interactive cards with `focus:outline-none`
  and no replacement, `StoryViewer.tsx` toggles/openers as bare `<div onClick>`
  with no role/tabIndex/key handlers, and border-only focus on inputs in
  `Streams`/`SparklyBot`/`SellItem`/`OrderDetail`/`ReportIssue`. axe-core could
  not run (puppeteer download hung), so this is a findings list, not a
  conformance claim; keyboard and screen-reader passes remain unrun.
- `[!]` No analytics dependency exists either — alongside the crash-reporting
  gap in §7 this means you could not measure retention or find a regression
  after launch. Verified still true 2026-12-05 (no analytics dep anywhere).

## 16. Device matrix

- `[ ]` Verify on Android 7 through 16 (`minSdk 24`) — and specifically that the merged
  `MediaGalleryPlugin` respects scoped storage on Android 10+
- `[ ]` Verify upgrades: existing user's data migrates under `StorageVersionManager`
- `[ ]` Small-screen / low-RAM pass (the JS bundle is heavy)

---

## 17. Repo hygiene and how to re-run this checklist

Added 2026-12-05. These are facts the tree confirmed that no earlier item
covered.

- `[x]` `android/app/src/main/assets/public/cordova.js` and `cordova_plugins.js`
  are **0-byte and unreferenced** (verified 2026-12-05; `git grep` finds no
  reference in any `java`/`ts`/`tsx`/`json` source). Capacitor, not Cordova —
  the `capacitor-cordova-android-plugins/` directory is Capacitor's own scaffold,
  not a Cordova project. Harmless; deletable later, not a gate.
- `[x]` `backend/src/hooks/useUserTabs.ts` is an **orphan**: a React hook file
  inside `backend/src/` whose imports resolve only in the frontend tree, and
  nothing in the repo imports it (verified 2026-12-05). Dead weight; not a gate.
- `[x]` `frontend/.tsc-baseline.txt` is now **stale**: it still lists the 161
  pre-fix errors while `tsc` reports 0, so `typecheck:gate` passes on a clean
  tree and would tolerate a re-introduction of any listed error. The strict
  `tsc --noEmit` gate in `check:prod` covers that. Retire or regenerate the
  baseline when convenient (no deletion made here).
- `[x]` Re-run the verifiable items any time:
  ```bash
  npm run check:prod                              # gate items; exits non-zero on any failure
  npm run check:prod -- --report-only             # everything, nothing fails
  node scripts/production-check.cjs --readiness-only   # release-readiness items only, no builds
  ```
  Gate items (must pass): typecheck, lint (0 errors), backend tests, frontend
  tests, web build, APK web bundle + PWA assertion, bundle secret scan,
  cleartext config on both sides, Cordova-artifact and versionCode wiring.
  Reported-only items (release readiness, never fail CI): AAB produced by
  `release.yml`, keystore present and untracked, Play App Signing enrolment, R8
  keep rules, the JS→Crashlytics wiring gap, device install, DB instability,
  marketplace-table migrations, analytics absence.

---

## The short version

Verified 2026-12-05. The build surface is healthy — that part of the old
checklist was measuring a branch state that no longer exists:

1. ~~The code does not typecheck~~ — **it does.** 0 errors since `70152d18`
   (2026-11-25), re-verified today with `tsc -p tsconfig.app.json --noEmit`.
   The 2026-12-03 "10 errors" headline was stale, and the lesson it drew ("a gate
   that was green once is not evidence it is green today") is what retired it.

What actually blocks shipping now, in the order it will bite you:

1. **The app has never been run.** Both APKs assemble (16.9 MB debug,
   8.8 MB release-signed); neither has touched a device. `docs/device-smoke-test.md`
   is the runbook — it has never been executed.
2. **The release build has never been proven.** R8/shrinkResources on, release
   signing on, zero device runs. The keep rules now look right and no reflection
   surface is unguarded, but "looks right" is not a phone boot.
3. **No Google Play App Signing enrolment.** Keystore loss = the app can never
   be updated. A Console action, not a repo fix.
4. **You would still be half-blind.** Native Crashlytics is in the build and a
   JS bridge plugin exists, but nothing in the SPA calls it — the crashes you
   are most likely to have (a thrown promise in the WebView) reach nobody — and
   there is no analytics at all, on an app with a large unreviewed merge in it.
5. **The remote database still times out** (`ETIMEDOUT`/`ECONNRESET`, transient
   500s) with no root cause on record.

Everything else is either measured-and-true (bundle weights, warning counts,
lint totals, config facts) or a known-unknown that a human with a phone, a
Console login and the DB host has to close.