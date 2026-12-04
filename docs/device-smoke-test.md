# Device smoke test — Sparkle release build

Run this once a signed release APK exists on the rolling release
(`RELEASE_APK_ENABLED=true` → dispatched release run → assets attached).
Target: one real Android phone, Android 8.0+ (release body states the floor;
the 7–16 matrix is a separate deferred task).

Time: ~45 minutes. Record every row of the results table at the end.

## 0. Get the artifact and prove it is properly signed

```bash
gh release download latest --dir /tmp/sparkle-release --pattern 'sparkle-*.apk'
APK=$(ls /tmp/sparkle-release/sparkle-*.apk | head -1)
$ANDROID_HOME/build-tools/*/apksigner verify --print-certs "$APK"
```

- [ ] Output contains `Certificate DN:` and **NOT** `CN=Android Debug`.
      (The publish path asserts this in CI too — this is the human double-check.)
- [ ] APK size is ~8–9 MB, not ~16.9 MB (debug-signed/unshrunk builds are the failure mode).
- [ ] `adb install -r "$APK"` succeeds. (`-r` must not hit a versionCode downgrade
      error — if it does, `versionCode` from `github.run_number` has regressed.)

## 1. Cold start and authentication

- [ ] App launches to the expected entry screen; no immediate crash (check `adb logcat --pid=$(adb shell pidof com.sparkleapp)` for R8-stripped-class crashes — the classic `ClassNotFoundException`/`NoSuchMethodError` signatures).
- [ ] Log in with a real account; session persists after a kill and relaunch.

## 2. Core surfaces

- [ ] Feed scrolls; images and video thumbnails load.
- [ ] Story creation end-to-end: create with a device photo, publish, view in the story tray.
- [ ] Story viewer poster/frame renders correctly.
- [ ] Messages opens; send one message.

## 3. CSS visual check (gates the LightningCSS branch merge)

The unmerged `fix/css-lightningcss-legacy-theme` branch restores overrides that
Lightning CSS silently dropped. Confirm the shipped CSS is correct **before**
that branch merges:

- [ ] Chat surfaces using `data-chat-mode` theming render their themed colours
      (no unstyled/default-colored chat chrome).
- [ ] Elements carrying `theme-legacy` classes render their legacy styling
      (no layout/colour regressions vs. the web build).
- [ ] Screenshot both; attach to the CSS branch merge decision.

## 4. OTP via Reawap (proves the webhook fix end-to-end)

- [ ] Trigger an OTP that routes to Reawap (admin OTP config: provider reawap, or a force-provider path).
- [ ] OTP arrives on WhatsApp; entering it completes verification.
- [ ] `otp_delivery_logs` shows the row and its `delivery_status` updated by the webhook (admin console → OTP overview, or DB query). This proves the fail-closed webhook still lets *legitimate* Reawap callbacks through.
- [ ] From another machine: `curl -X POST https://<host>/api/webhooks/reawap -H 'content-type: application/json' -d '{"type":"webhook.test"}'` returns **401**. (Un-signed callbacks must be rejected now.)

## 5. Offline queue

- [ ] Airplane mode on → perform a like/comment → observe queued.
- [ ] Airplane mode off → queue replays in order; server state matches.

## 6. Admin console (spot check)

- [ ] `/admin/intelligence` loads; SIC panels render.
- [ ] With a `super_admin` or `security_auditor` token, SIC mutation buttons appear
      (rollback/experiments/insights) and step-up re-auth fires when used.
      With `analytics_admin`, they must **not** appear (the gate decision from 2026-12-03).

## Results

| # | Check | Result | Evidence (screenshot/log) |
|---|---|---|---|
| 0 | Release-signed, ~8–9 MB, installs | | |
| 1 | Cold start + login | | |
| 2 | Feed / stories / messages | | |
| 3 | CSS theming visual | | |
| 4 | OTP via Reawap + webhook + 401 on unsigned | | |
| 5 | Offline queue replay | | |
| 6 | Admin console + RBAC | | |

All rows green → device smoke passed; the CSS branch may merge (Task 6), and the
release build may be submitted to Play. Any red → fix or defer with the finding
recorded in `tasks/plan.md`.