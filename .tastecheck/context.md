<!-- tastecheck-context: format 1 -->

# Context

The one page the detector reads before it judges this project. Only the bullet
lines are read as fields and waivers; the rest is prose the engine ignores.

## Product

- product: Sparkle
- audience:
  Campus communities in Nigeria who already know each other: they chat, trade,
  post moments, and run clubs in the app. They open Sparkle for the people in
  it, not for the interface around them.
- platform:
  A Capacitor Android app, touch-first: safe-area insets, system back
  handling, big tap targets, no hover. The same build is also served to the
  web, so a fix has to hold on both.

## Notes

`android/app/src/main/assets/public` is the one entry in
`.tastecheck/config.json`'s `ignorePaths`. It is the Capacitor web bundle: the
compiled output of `frontend/src`, written there by `npx cap sync android`, and
nobody edits it by hand. Its 917 findings across 119 files are the frontend's
own tells seen through the minifier, so scanning it would double-count work
that phase 1 to 6 already do, and those findings would vanish on the next sync
anyway.

The ignore expires at phase 7 of the unslop plan: once `frontend/src` is clean,
`cap sync android` regenerates this folder from treated source and the entry is
deleted. Until then it keeps the gate honest about generated code.

The native Android sources under `android/app/src/main` outside that bundle are
deliberately not ignored. Their 11 findings (`AndroidManifest.xml`,
`res/values/strings.xml`, `res/layout/activity_incoming_call.xml`) are real
tells queued for a later phase.