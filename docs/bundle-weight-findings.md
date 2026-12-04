# Bundle weight findings (2026-12-03)

## What was measured

The production entry chunk (`dist/assets/index-*.js`) is ~1.8 MB raw / ~487 kB
gzip. A vendor split (`manualChunks` for react/capacitor) was tried and
**reverted**: it moved only ~66 kB out of the entry chunk, so the entry was
never vendor-dominated. The split also grouped less than it claimed (react-dom
did not land in the react-vendor chunk), so the config would have been
misleading.

## What actually dominates the entry chunk

Marker scan of the built chunk found these eagerly bundled, each needed by one
feature surface rather than the shell:

| Library | Approximate weight | Needed by | Fix |
|---|---|---|---|
| three.js (+ react-three) | ~600-700 kB | 3D surfaces | lazy `import()` at the usage site |
| socket.io-client | ~40 kB | realtime hooks (`useMessageSocket`) | dynamic import when a socket screen mounts |
| qrcode | ~30-60 kB | QR display/scan features | dynamic import on the QR screen |
| canvas-confetti | ~10 kB | celebration effects | dynamic import at the celebration call site |

Route-level chunks already exist for the heavy screens (Moments ~700 kB,
Messages ~685 kB, MicrophoneShowcase ~938 kB); these four libraries bypass that
splitting because they are reached through eagerly-imported modules.

## Why this is not being changed tonight

Converting these to lazy imports is import-graph surgery on four feature areas,
and the only honest verification is a browser session (each lazy boundary can
fail at runtime in ways a passing build does not catch). Tonight's release bar
is the signed APK + AAB; shipping untested lazy boundaries at the same moment
is the "green build hid a red gate" failure mode in a new costume.

## Next step (browser session, with the device smoke test)

1. Find the eager import path for each of the four libraries.
2. Convert to `React.lazy` (components) or `await import()` (modules), one
   library at a time.
3. After each change: build, confirm the entry chunk drops and the route chunk
   that needs the library grows, then click through the feature on the device.
4. Re-measure; the target is an entry chunk under ~600 kB raw.