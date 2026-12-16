# The unslop concentration map

Where sparkle's tastecheck complaints actually land, and which treatment unit
each rule needs. This is the evidence the phase order (S-2 … S-6) is set from,
so it is committed, not left in a report.

Regenerate every number here:

```
node scripts/unslop-counts.cjs --area frontend/src        # this map's tables
node scripts/unslop-counts.cjs --rule sparkle-icon        # every file + line for one rule
node scripts/unslop-counts.cjs --top 20                    # longer file lists
```

Baseline: `.tastecheck/unslop-baseline.json` — the detector's `--json` scan of
2026-12-16, **6,165 findings** in 1,235 scanned files, **896 noticeable /
5,269 minor**, **35 rules**. `npm run gate:ui` runs the same detector with the
built android bundle ignored, so today it reports **5,248 findings / 789
noticeable**; both sets appear below and both reconcile. The 917 bundle findings
are build output that regenerates from `frontend/src` in phase 7, so every
`frontend/src` number here is the number the bundle will inherit.

## Headline

| | |
|---|---|
| `frontend/src` share of everything | **4,455 of 6,165 findings (72%)**, in 331 files, 33 rules |
| of those, gate-blocking (`noticeable`) | **740** — the other 3,715 are minor |
| biggest rule | `sparkle-icon`, 990 (22% of src), in 187 files |
| top file of the biggest rule | 106 findings, **11%** of it |
| top 5 files of the biggest rule | 242 findings, **24%** of it |
| hottest single file | `frontend/src/pages/Messages.tsx`, 150 findings across 16 rules |
| top 15 files | hold **24%** of src's findings |
| rules a single component edit could retire | **0** — the biggest rule's top file holds 11% of it; the only rules one file can retire outright are three single-file rules (`vague-button`, `buzzword-copy`, `hover-no-focus`) |
| `frontend/src/theme/` findings | **2** (`designTokens.ts`); the Tailwind config, **0** |
| rules one token edit would retire | **0** — `default-font` is the only token-*shaped* rule (7 findings, one type-system decision) |

Three consequences run through the rest of this map:

1. **The plan's leverage assumption does not hold for the label/icon/tile
   cluster.** `tracked-caps-label` (570 in 150 files, top file 6%, top 5 files
   20%), `icon-tile` (391 in 120 files, top 5 files 22%) and `status-dot` (92 in
   54 files, top 5 files 25%) are flat, and there is no shared eyebrow, label,
   tile or dot component to edit — the patterns are inline `className` strings
   written per page. Those three are a sweep, not a component batch.
2. **There is no token batch yet.** Two findings live in `theme/` and none in the
   Tailwind config; the palette is inline in class strings across 87 files
   (`glow-shadow`) and 55 (`slop-gradient`). A token batch has to be *built* (one
   shared primitive per pattern, then theme tokens for the palette) — that is
   work S-5 creates, not work it finds.
3. **Only 740 of 4,455 findings move the gate.** Phase order by gate movement is
   not phase order by raw count: `sparkle-icon`'s 990 are all minor.

## 1. Findings per rule, `frontend/src`

`conc.` is the top-5-files share (the concentration number the unit is chosen
from); the counter prints top file / top 3 / top 5 for every rule.

| rule | family | notice. | minor | total | files | conc. | unit | phase |
|---|---|---|---|---|---|---|---|---|
| sparkle-icon | looks-generated | 0 | 990 | 990 | 187 | 24% | page (content hybrid) | S-3 |
| tracked-caps-label | tasteful-default | 0 | 570 | 570 | 150 | 20% | page | S-5 |
| hover-only | native-fit | 0 | 559 | 559 | 128 | 15% | page | S-4 |
| icon-tile | tasteful-default | 0 | 391 | 391 | 120 | 22% | page | S-5 |
| glow-shadow | looks-generated | 0 | 254 | 254 | 87 | 25% | page | S-5 |
| clickable-div | a11y | 244 | 0 | 244 | 108 | 20% | page | S-4 |
| hover-scale | motion | 0 | 208 | 208 | 95 | 18% | page | S-4 |
| transition-all | motion | 0 | 199 | 199 | 199 | 3% | page | S-5 |
| placeholder-label | a11y | 192 | 0 | 192 | 91 | 20% | page | S-4 |
| reduced-motion | motion | 0 | 129 | 129 | 129 | 4% | page | S-4 |
| slop-gradient | looks-generated | 127 | 0 | 127 | 55 | 32% | page | S-5 |
| focus-removed | a11y | 112 | 0 | 112 | 51 | 40% | page | S-4 |
| decorative-pulse | motion | 0 | 102 | 102 | 58 | 31% | page | S-5 |
| status-dot | tasteful-default | 0 | 92 | 92 | 54 | 25% | page | S-5 |
| emoji-icon | looks-generated | 0 | 80 | 80 | 20 | 64% | component | S-2 |
| glass-everywhere | looks-generated | 0 | 41 | 41 | 41 | 12% | page | S-5 |
| accent-word | tasteful-default | 0 | 22 | 22 | 21 | 27% | page | S-6 |
| placeholder-content | truthfulness | 19 | 0 | 19 | 15 | 47% | page | S-6 |
| decorative-blob | looks-generated | 0 | 18 | 18 | 8 | 78% | component | S-2 |
| template-punctuation | tasteful-default | 0 | 18 | 18 | 11 | 67% | component | S-6 |
| img-no-alt | a11y | 15 | 0 | 15 | 7 | 87% | component | S-4 |
| nested-cards | looks-generated | 14 | 0 | 14 | 12 | 50% | page | S-5 |
| oops-error | copy | 10 | 0 | 10 | 8 | 70% | component | S-6 |
| invented-stat | truthfulness | 0 | 8 | 8 | 4 | 100% | component | S-6 |
| welcome-back | copy | 0 | 8 | 8 | 5 | 100% | component | S-6 |
| default-font | tasteful-default | 0 | 7 | 7 | 7 | 71% | token (decision) | S-5 |
| gradient-text | looks-generated | 7 | 0 | 7 | 5 | 100% | component | S-2 |
| animate-layout | motion | 0 | 6 | 6 | 5 | 100% | component | S-2 |
| entrance-everywhere | motion | 0 | 5 | 5 | 5 | 100% | component | S-2 |
| default-lucide | looks-generated | 0 | 3 | 3 | 3 | 100% | component | S-2 |
| vague-button | copy | 0 | 3 | 3 | 1 | 100% | component | S-6 |
| buzzword-copy | copy | 0 | 1 | 1 | 1 | 100% | component | S-6 |
| hover-no-focus | a11y | 0 | 1 | 1 | 1 | 100% | component | S-4 |
| **33 rules** | | **740** | **3,715** | **4,455** | 331 | | | |

Two rules never touch `frontend/src`: `keyboard-cover` (2 findings, both
`android/app/src/main/AndroidManifest.xml:23` and `:136`) and `unverified-claim`
(1, in `backend/`). They belong to S-4 and S-6 respectively.

## 2. Hot files

A phase that files first instead of rules first retires several rules in one
commit. The top 15 files hold 24% of src's findings; `ChatSettingsModal.tsx`
alone carries 21 rules.

| # | file | findings | rules |
|---|---|---|---|
| 1 | frontend/src/pages/Messages.tsx | 150 | 16 |
| 2 | frontend/src/components/chat/ChatSettingsModal.tsx | 113 | 21 |
| 3 | frontend/src/data/legal/terms.ts | 106 | 1 |
| 4 | frontend/src/pages/Streams.tsx | 80 | 16 |
| 5 | frontend/src/pages/LockedLivePage.tsx | 74 | 16 |
| 6 | frontend/src/pages/SecurityCentre.tsx | 71 | 13 |
| 7 | frontend/src/components/onboarding/OnboardingSheet.tsx | 63 | 11 |
| 8 | frontend/src/pages/Signup.tsx | 59 | 13 |
| 9 | frontend/src/pages/Invite.tsx | 56 | 10 |
| 10 | frontend/src/components/profile/EditProfileModal.tsx | 55 | 9 |
| 11 | frontend/src/services/smartReminders/CelebrationCalendar.ts | 52 | 2 |
| 12 | frontend/src/components/chat/SparklePeopleHubModal.tsx | 51 | 13 |
| 13 | frontend/src/pages/MessagesSettings.tsx | 50 | 10 |
| 14 | frontend/src/services/smartReminders/templates.ts | 50 | 3 |
| 15 | frontend/src/pages/Search.tsx | 49 | 12 |

`terms.ts`, `CelebrationCalendar.ts` and `templates.ts` are copy and
data, one rule each — they are content batches (S-3 and S-6), not UI work.

## 3. Top files per rule

Top 5 per rule (the counter prints the top 10, and `--rule <id>` prints every
file and line). Paths are written relative to `frontend/src/`.

| rule | total | top files |
|---|---|---|
| sparkle-icon | 990 | data/legal/terms.ts (106) · services/smartReminders/CelebrationCalendar.ts (44) · services/smartReminders/templates.ts (34) · data/securityLearnMoreTopics.ts (30) · data/legal/privacy.ts (28) |
| tracked-caps-label | 570 | pages/Messages.tsx (32) · components/chat/ChatSettingsModal.tsx (24) · pages/Streams.tsx (22) · pages/PollDetail.tsx (21) · pages/Search.tsx (17) |
| hover-only | 559 | components/profile/EditProfileModal.tsx (23) · pages/SecurityCentre.tsx (17) · pages/Invite.tsx (15) · pages/Profile.tsx (15) · components/modals/PostModal.tsx (14) |
| icon-tile | 391 | pages/MessagesSettings.tsx (22) · pages/Messages.tsx (21) · pages/SecurityCentre.tsx (16) · pages/Invite.tsx (13) · pages/StoryViewer.tsx (13) |
| glow-shadow | 254 | components/onboarding/OnboardingSheet.tsx (17) · pages/LockedLivePage.tsx (15) · pages/Messages.tsx (15) · pages/Verified.css (9) · pages/Signup.tsx (8) |
| clickable-div | 244 | pages/Messages.tsx (15) · pages/StoryViewer.tsx (10) · pages/ListingDetail.tsx (9) · components/chat/ChatSettingsModal.tsx (8) · components/profile/EditProfileModal.tsx (8) |
| hover-scale | 208 | pages/Messages.tsx (11) · pages/Moments.tsx (8) · components/chat/ChatSettingsModal.tsx (6) · components/chat/SharedContentExplorer.tsx (6) · components/PostCard.tsx (6) |
| transition-all | 199 | 1 finding in each of 199 files — audio/diagnostics/AudioDiagnostics.tsx, components/auth/AuthErrorCard.tsx, components/CallOverlay.tsx, components/camera/CameraControls.tsx, components/camera/CameraPermissionsManager.tsx, … |
| placeholder-label | 192 | pages/SecurityCentre.tsx (11) · components/chat/ChatSettingsModal.tsx (9) · components/profile/EditProfileModal.tsx (6) · pages/ProfessionalDashboard.tsx (6) · pages/Signup.tsx (6) |
| reduced-motion | 129 | 1 finding in each of 129 files — App.tsx, audio/diagnostics/AudioDiagnostics.tsx, components/AchievementGrid.tsx, components/auth/AuthErrorCard.tsx, components/Avatar.tsx, … |
| slop-gradient | 127 | components/onboarding/OnboardingSheet.tsx (10) · pages/InviteLandingPage.tsx (10) · pages/LockedLivePage.tsx (9) · components/notifications/NotificationCard.tsx (6) · pages/Verified.css (6) |
| focus-removed | 112 | components/chat/StructuredCodeAuthorModal.tsx (13) · pages/Verified.tsx (13) · components/CallOverlay.tsx (8) · components/chat/ChatSettingsModal.tsx (7) · features/reels/components/ComposeStage.tsx (4) |
| decorative-pulse | 102 | pages/Messages.tsx (10) · pages/Streams.tsx (9) · components/CallOverlay.tsx (5) · pages/Help.tsx (4) · pages/MarketplaceSettings.tsx (4) |
| status-dot | 92 | pages/Signup.tsx (7) · pages/Help.tsx (4) · pages/LockedLivePage.tsx (4) · pages/Messages.tsx (4) · pages/Streams.tsx (4) |
| emoji-icon | 80 | services/smartReminders/templates.ts (14) · components/onboarding/Slide5.tsx (12) · pages/Messages.tsx (11) · services/smartReminders/CelebrationCalendar.ts (8) · components/chat/ReplyPreview.tsx (6) |
| glass-everywhere | 41 | 1 finding in each of 41 files — audio/diagnostics/AudioDiagnostics.tsx, components/CallOverlay.tsx, components/chat/CameraModal.tsx, components/chat/ChatSettingsModal.tsx, components/chat/LocationPickerModal.tsx, … |
| accent-word | 22 | pages/LockedLivePage.tsx (2) · 20 files at 1 each (SparkleHub.tsx, OnboardingSheet.tsx and the onboarding Slides, Help.tsx, …) |
| placeholder-content | 19 | pages/Streams.tsx (3) · pages/Groups.tsx (2) · pages/MarketplaceChat.tsx (2) · components/CallOverlay.tsx (1) · components/chat/ChatSettingsModal.tsx (1) |
| decorative-blob | 18 | pages/LockedLivePage.tsx (5) · pages/LearnMorePage.tsx (3) · components/modals/PollModal.tsx (2) · components/stories/AddYoursSticker.tsx (2) · pages/Search.tsx (2) |
| template-punctuation | 18 | components/onboarding/OnboardingSheet.tsx (5) · pages/AdvancedSettingsDetail.tsx (3) · pages/Notifications.tsx (2) · components/intelligence/SicAdminPanels.tsx (1) · components/intelligence/SicSeasonalCampaignsPanel.tsx (1) |
| img-no-alt | 15 | components/chat/ChatSettingsModal.tsx (5) · pages/Moments.tsx (3) · components/chat/CameraModal.tsx (2) · components/modals/MomentShareModal.tsx (2) · components/chat/LocationMessageBubble.tsx (1) |
| nested-cards | 14 | pages/Invite.tsx (2) · pages/LockedLivePage.tsx (2) · 10 files at 1 each (ChatSettingsModal, DeveloperEmergencyConsoleModal, OfficialInteractiveOnboarding, …) |
| oops-error | 10 | utils/authErrorClassifier.ts (3) · components/modals/NoteEditorModal.tsx (1) · components/onboarding/Slide5.tsx (1) · pages/Confessions.tsx (1) · pages/CreateStory.tsx (1) |
| invented-stat | 8 | pages/About.tsx (4) · pages/Signup.tsx (2) · pages/CreateStory.tsx (1) · pages/Developer.tsx (1) |
| welcome-back | 8 | pages/Login.tsx (3) · services/smartReminders/templates.ts (2) · components/chat/SparklePeopleHubModal.tsx (1) · components/onboarding/OnboardingSheet.tsx (1) · services/smartReminders/LocalMediaPool.ts (1) |
| default-font | 7 | components/modals/SkillDetailModal.tsx (1) · components/modals/SkillOfferModal.tsx (1) · components/OTAUpdateProvider.tsx (1) · pages/ai/SparkleAIScreen.css (1) · pages/SkillHub.tsx (1) · theme/designTokens.ts (1) |
| gradient-text | 7 | pages/About.tsx (2) · pages/SkillMarket.tsx (2) · audio/diagnostics/AudioDiagnostics.tsx (1) · index.css (1) · pages/AdvancedSettings.tsx (1) |
| animate-layout | 6 | components/modals/SkillOfferModal.tsx (2) · components/stories/AudioReactiveVisualizer.tsx (1) · features/reels/components/CameraStage.tsx (1) · index.css (1) · pages/Signup.tsx (1) |
| entrance-everywhere | 5 | components/ui/ModernOfflineState.tsx (1) · pages/LockedLivePage.tsx (1) · pages/MarketplaceSettings.tsx (1) · pages/ProfessionalDashboard.tsx (1) · pages/Search.tsx (1) |
| default-lucide | 3 | pages/admin/AdminIntelligenceDashboard.tsx (1) · pages/Settings.tsx (1) · utils/postUtils.ts (1) |
| vague-button | 3 | components/chat/ChatSettingsModal.tsx (3) |
| buzzword-copy | 1 | components/camera/CameraPermissionsManager.tsx (1) |
| hover-no-focus | 1 | pages/ai/SparkleAIScreen.css (1) |

## 4. How the unit was chosen

The three units, as this map applies them:

- **component batch** — the rule's top 5 files hold **≥60%** of its findings (five
  edits retire at least 60% of it), or the rule lives in **≤5 files** outright.
  The files are usually shared components or one data module. Fifteen of src's 33
  rules qualify — fourteen as a component batch, plus `default-font`, which is the
  token decision below.
- **token batch** — the findings concentrate in `frontend/src/theme/`, a Tailwind
  config, or a shared stylesheet entry, so one token change propagates.
- **page batch** — everything else: flat across dozens of files, each a small
  edit, retired by sweep.

**No rule with volume is a one-edit kill.** `sparkle-icon`, the largest rule,
spreads 990 findings over 187 files and its top file holds 11% of them. The only
rules a single file can retire outright are the three single-file rules
(`vague-button` is 3 findings in one file, `buzzword-copy` and `hover-no-focus`
one each) and `invented-stat`, which is exactly 50% in `pages/About.tsx`. The most
concentrated rules with real volume are `img-no-alt` (87% in 7 files),
`decorative-blob` (78% in 8) and `emoji-icon` (64% in 20). Just under the line,
and treated as sweeps: `nested-cards` (50% in 12 files) and `placeholder-content`
(47% in 15).

**Ambiguous calls, with the reason for each:**

- **`sparkle-icon` — page (content hybrid).** By file count it is the flattest
  big rule (187 files, top 5 files 24%), but 27% of it (267 findings) sits in six
  copy/data files — `terms.ts`, `privacy.ts`, `community_guidelines.ts`,
  `securityLearnMoreTopics.ts`, `CelebrationCalendar.ts`, `templates.ts` — and
  its unit is really an *intent* split: decorative sparkle vs a deliberate AI
  marker. It is a content inventory (S-3), not a code sweep. If the intent split
  comes back mostly decorative, the six data files alone retire 267 findings.
- **`default-font` — token (decision), not component.** It clears the 60%
  threshold mechanically (7 files, top 5 files 71%), but the findings are a font
  choice, not a pattern: `theme/designTokens.ts:57` names the stack, five pages
  and one CSS file name their own. One global type decision in `theme/` plus a
  per-file rename is the whole rule — it is the closest thing to a token batch
  in the codebase, and S-5 should introduce that token.
- **`template-punctuation`, `oops-error`, `invented-stat`, `welcome-back`,
  `buzzword-copy`, `vague-button` — component unit, content phase.** They are
  concentrated (top 5 files 67–100% in ≤8 files) but the edit is copy or a real
  number, so they land in S-6 with the people who can approve the words, not in
  S-2.
- **`img-no-alt` and `hover-no-focus` — component unit, a11y phase.** 87% and
  100% concentrated, but both are a11y findings; they ship with S-4's keyboard
  and focus work rather than alone.
- **`focus-removed` — page, not component, despite 40% in its top 5 files.** It
  is the co-occurring rule of `clickable-div` (plan review focus #1): it must
  fall *with* the divs that lost their focus style, so it is treated by cause in
  S-4, not by file.
- **`tracked-caps-label`, `icon-tile`, `status-dot` — page, against the plan's
  expectation.** Concentrations of 20%, 22% and 25% across 120–150 files, and no
  shared label/tile/dot component exists to edit. S-5 sweeps them and *creates*
  the shared primitives so the next occurrence is a token edit.

Unit and phase are different axes: the **unit** says how many edits a rule takes;
the **phase** says which batch the work lands in, by kind (code, interaction,
palette, copy, decision).

## 5. The phase order

Ordered by gate movement first, then by risk, then by raw count.

| phase | rules | findings | noticeable in src | why here |
|---|---|---|---|---|
| **S-2** component batch | emoji-icon, decorative-blob, gradient-text, animate-layout, entrance-everywhere, default-lucide | 119 | 7 | Cheapest and most concentrated: 6 rules, 119 findings, 40 files (no rule spans more than 20), no behavior risk. It proves the delta-table workflow before the risky batch. |
| **S-4** a11y / interaction | clickable-div, placeholder-label, focus-removed, hover-only, hover-scale, reduced-motion, img-no-alt, hover-no-focus (+ android `keyboard-cover`) | 1,460 | 563 | **563 of src's 740 noticeable findings (76%)** — the only batch that materially moves the gate. Also the one batch that can change live behavior, so it lands while the gates are green and the sweep habits are fresh. |
| **S-5** palette pass | glow-shadow, slop-gradient, decorative-pulse, glass-everywhere, transition-all, tracked-caps-label, icon-tile, status-dot, nested-cards, default-font | 1,797 | 141 | Biggest raw count (40% of src), all mechanical class work plus the surface/shadow/font decisions. Creates the shared primitives and theme tokens that make the next round token-addressable. |
| **S-3** sparkle inventory | sparkle-icon | 990 | 0 | 22% of src and **zero** noticeable findings: the gate does not move. It also needs the maintainer's call on the deliberate AI markers, so it must not block the phases that do move the gate. Its Step 1 is read-only and can be prepared from `--rule sparkle-icon` in parallel. |
| **S-6** content batch | template-punctuation, oops-error, invented-stat, welcome-back, buzzword-copy, vague-button, accent-word, placeholder-content (+ backend `unverified-claim`) | 89 | 29 | Copy and truthfulness: needs product copy and real numbers, so it is the slowest batch and the smallest gate movement. |
| **total** | 33 rules | **4,455** | **740** | matches the per-rule table and the src scope of the baseline |

Two changes to the plan's Phase B–D order, both forced by this map:

1. **S-4 moves ahead of S-3.** The plan ran the sparkle inventory third; its 990
   findings are all `minor`, so spending the program's third slot there moves the
   gate by nothing while `clickable-div` (244) + `placeholder-label` (192) +
   `focus-removed` (112) wait. S-3's inventory is read-only, so nothing is lost.
2. **`tracked-caps-label`, `icon-tile` and `status-dot` leave S-2 for S-5.** The
   plan expected them to be component-concentrated; they are flat (20–25% in
   120–150 files) with no shared component. Treating them as "one edit kills N"
   would be the plan's "leverage unproven" failure mode. If a reviewer prefers
   plan fidelity, the plan's order still works — the only wrong move is
   believing the three are a single component edit.

## 6. Per-area reconciliation

Every finding in the baseline, by area — the line that has to add back up.

| area | findings | share | files |
|---|---|---|---|
| frontend/src | 4,455 | 72% | 331 |
| android bundle (built) | 917 | 15% | 119 |
| backend | 659 | 11% | 98 |
| frontend/public | 71 | 1% | 3 |
| scripts | 45 | 0.7% | 12 |
| android native | 11 | 0.2% | 3 |
| other (repo root) | 7 | 0.1% | 2 |
| **total** | **6,165** | | 568 |

- per-rule totals (src scope): **4,455** = src findings ✓
- per-rule totals (whole scan): 6,165 = baseline findings ✓
- per-area totals: 4,455 + 917 + 659 + 71 + 45 + 11 + 7 = **6,165** ✓
- severity split: 896 noticeable + 5,269 minor = **6,165** ✓
- the gate's 5,248 = 6,165 − 917 ignored bundle findings, and its 789 noticeable
  = 896 − 107 in the bundle ✓

`other (repo root)` is 7 findings in 2 files that sit outside every area prefix:
`frontend/index.html` (5) and `frontend/vite.config.ts` (2 — both `sparkle-icon`,
on the PWA manifest's `name`/`short_name`; they belong to S-3's inventory, not to
a UI phase).

## 7. Limits of this map

- It is a **static scan**. Nothing here says a finding is right or wrong; the
  detector cannot see an intentional brand decision. That is what `context.md`
  waivers and S-3's intent split are for.
- Concentrations are counted, not judged. A 100%-concentrated copy rule is still
  a copy decision.
- The numbers are the 2026-12-16 baseline. Re-run the counter against a fresh
  `--json` scan after every phase; the delta table is the progress metric, not
  this file.