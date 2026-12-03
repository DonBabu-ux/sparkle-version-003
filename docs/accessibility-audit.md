# Accessibility audit — static scan (2026-12-03)

**Method:** grep-level scan of `frontend/src` for the skill's red-flag patterns.
**Not covered (and why):** axe-core/pa11y could not run in this environment (the
axe CLI's puppeteer download hung); keyboard, screen-reader, zoom, forced-colors
and contrast verification all require a browser session with a human. Per the
skill, automated checks are a smoke test and manual testing is mandatory, so
this document is a **findings list, not a conformance claim**.

## What the scan showed

**Good:** decorative images consistently use `alt=""` with the name carried in
adjacent text; meaningful images carry real alt (`item.name`, `"Gift"`,
`"Image attachment"`); newer components (Messages, MessagesSettings toggle)
use the correct `focus:outline-none focus-visible:ring-2` pattern; icon
buttons in Messages carry `aria-label` + `title` ("Start voice call" etc.).

## Violations found (clusters, ordered by severity)

### Serious — interactive elements with no visible focus indicator

- `frontend/src/pages/Verified.tsx` — 10+ interactive cards use
  `focus:outline-none` with **no** replacement (no ring, no border change):
  lines ~192-260, 297-298, 339-340, 371-387, 404-405, 425-426, 467-534.
  Keyboard users get no indication of position on these controls.

### Serious — click-only elements (not keyboard operable)

- `frontend/src/pages/StoryViewer.tsx` — toggle switches and openers are bare
  `<div onClick>` with no `role`, no `tabIndex`, no key handlers:
  the settings toggles (~1542, 1549, 1562, 1569, 1576, 1583), viewers sheet
  opener (~1011), sheet grabber (~1172), mention rows (~1671).
- `frontend/src/pages/Verified.tsx` — sheet openers as `<div onClick>`
  (~561, ~579, ~699).

### Moderate — weak focus indicators on inputs

- `frontend/src/pages/StoryViewer.tsx` — inputs rely on
  `outline-none focus:border-primary/60` (~1099, ~1604, ~1658, ~1826, ~1853).
  A subtle border change on dark surfaces is a weak indicator (SC 2.4.7).
- `frontend/src/pages/Streams.tsx` / `SparklyBot.tsx` / `SellItem.tsx` /
  `OrderDetail.tsx` / `ReportIssue.tsx` — same `outline-none` +
  border-only-focus pattern on search/inputs.

## Deliberately not fixed in this pass

Per the skill's Phase 4, fixes must be verified with an automated re-run plus
manual keyboard/AT checks. Neither was available in this session, so the
remediation is deferred to the browser session together with the device smoke
test (`docs/device-smoke-test.md`), not shipped blind.

## Next step

Run `npx --yes @axe-core/cli@4.13.0 <url>` (puppeteer available) + the keyboard
pass in that session; fix the clusters above at the root cause (real
`<button>` elements, `role="switch"` + `aria-checked` on toggles,
`focus-visible` rings on the Verified cards), then re-run the tools.