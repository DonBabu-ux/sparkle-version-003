<div align="center">

# ✦ SPARKLE

### Presence over performance. Connection over clout.

<a href="https://donbabu-ux.github.io/sparkle-version-003/">
  <img src="https://img.shields.io/badge/▶-OPEN%20THE%20LIVE%20DEMO-ff2d87?style=for-the-badge&labelColor=0b0712" alt="Open the live demo">
</a>

<br><br>

<img src="https://img.shields.io/badge/✦-CAMPUS%20FIRST-ff2d87?style=for-the-badge&labelColor=0b0712">
<img src="https://img.shields.io/badge/◉-PRIVACY%20FIRST-8134af?style=for-the-badge&labelColor=0b0712">
<img src="https://img.shields.io/badge/⚡-REAL%20TIME-ff4fa3?style=for-the-badge&labelColor=0b0712">
<img src="https://img.shields.io/badge/◈-COMMUNITY-6d5dfc?style=for-the-badge&labelColor=0b0712">

<br><br>

> **A social universe designed around people, proximity, privacy and real campus life.**

</div>

---

## What this is

Sparkle is a campus social network. It ships as a React web app and an Android app, both talking to one Node API backed by MySQL, with realtime chat, calls and notifications over Socket.IO.

Campus life sits in one place: a feed, stories, messaging, groups, clubs, a buy and sell marketplace, a wallet, live streams, polls, events, confessions, and an in-app assistant called Sparkly.

## Requirements

- Node 22 or newer. The root `package.json` pins `engines.node` to `>=22.0.0`.
- MySQL.
- Redis is optional for local work. Production uses it for caching, rate limiting, and the Socket.IO adapter.

## Quick start

```bash
git clone https://github.com/DonBabu-ux/sparkle-version-003.git
cd sparkle-version-003
npm install
npm install --prefix frontend
```

Create a `.env.local` file at the repo root with the variables listed under [Configuration](#configuration), then run the two halves:

```bash
npm run dev                     # API on http://127.0.0.1:3000
npm run dev --prefix frontend   # web app on http://localhost:5173
npm run seed                    # optional: demo data
```

The API creates the tables it needs on startup and applies its idempotent migrations there, so a fresh database is ready after the first `npm run dev`. The schema lives in `backend/utils/database/init.js`.

The Vite dev server proxies `/api` and `/socket.io` to `127.0.0.1:3000`, so the frontend on 5173 talks to the API on 3000 with no extra setup.

## Configuration

Environment variables go in `.env.local` at the repo root. Git ignores that file, so keep real values out of the repository.

Required:

| Variable | Purpose |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `JWT_SECRET` | Signs access and refresh tokens |
| `NODE_ENV` | `development` or `production` |

When `NODE_ENV=production`, the API reads the `_PROD` versions instead: `DB_HOST_PROD`, `DB_PORT_PROD`, `DB_USER_PROD`, `DB_PASSWORD_PROD`, `DB_NAME_PROD`.

Optional, depending on which features you turn on:

- Redis or Upstash credentials, for caching, rate limits and the Socket.IO adapter
- Cloudinary, AWS S3 or Backblaze B2 credentials, for media storage
- Firebase admin credentials, for the realtime mirror of chats and marketplace orders
- Groq or Bytez API keys, for the Sparkly assistant
- SMTP credentials for email, and VAPID keys for web push
- Supabase, Paystack and Telegram bot tokens, for those specific integrations

## Commands

From the repository root:

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API in watch mode on port 3000 |
| `npm start` | Starts the API |
| `npm run seed` | Loads demo data |
| `npm test` | Runs the backend test suites |
| `npm run lint` | Lints the backend and the frontend |
| `npm run lint:backend` | Lints the backend only |
| `npm run typecheck` | Type-checks the frontend with `tsc` |
| `npm run build:web` | Builds the web app and the PWA service worker |
| `npm run build:css` | Builds Tailwind CSS |
| `npm run build:apk` | Builds a debug Android app |
| `npm run build:apk:release` | Builds a release Android app |
| `npm run release:ota` | Builds and uploads an over-the-air update |
| `npm run release:full` | Runs the OTA release and the APK build |

Frontend commands take `--prefix frontend`:

| Command | What it does |
|---|---|
| `npm run dev --prefix frontend` | Vite dev server on port 5173 |
| `npm test --prefix frontend` | Vitest suite |
| `npm run lint --prefix frontend` | ESLint |
| `npm run typecheck --prefix frontend` | `tsc -p tsconfig.app.json` |
| `npm run preview --prefix frontend` | Serves the production build locally |

## Project layout

```
frontend/src/
  pages/          one file per screen
  components/     UI, organised by feature (marketplace, chat, stories, camera, ...)
  services/       API clients and platform services (uploads, push, sockets, media)
  store/          Zustand stores (user, feed, notifications, marketplace, ...)
  api/  audio/  context/  hooks/  features/  types/  utils/
frontend/         vite.config.ts, capacitor config, android/, public/
backend/
  controllers/    request handlers
  models/         MySQL access
  routes/api/     REST routes
  services/       business logic, providers and platform adapters
  socket/         Socket.IO namespaces and realtime handlers
  jobs/           background workers
  middleware/     auth, security headers, rate limits, CSRF
  schemas/        Joi validation schemas
  utils/          database init and migrations, shared helpers
tests/            backend test suites (node:test)
scripts/          e2e walker, release and lint tooling
docs/             design docs, QA walk reports, agent reference
```

## Testing and quality gates

| Gate | Command | Scope |
|---|---|---|
| Backend tests | `npm test` | 663 tests with `node:test` |
| Frontend tests | `npm test --prefix frontend` | 1053 tests with Vitest |
| Lint | `npm run lint` | ESLint on backend and frontend |
| Type check | `npm run typecheck` | `tsc` over `frontend/src` |
| Production build | `npm run build:web` | Vite build plus the PWA service worker |

All of these pass on `main`. The PWA build precaches 206 files, about 5 MB, which keeps the service worker install small by leaving the large route bundles to load on first navigation.

Several suites guard behaviour that used to break quietly. Examples: the marketplace model must not define a method twice, `marketplace_messages.message_type` must accept every type the chat sends, and pagination parameters must be clamped to safe integers.

## End-to-end walks

`scripts/e2e-walk.cjs` walks every route in the app the way a tester would: it boots the servers, signs up a throwaway account, then visits each route at phone (390x844) and laptop (1440x900), checks that the page rendered content, clicks buttons and types into inputs, and records console errors, failed requests, broken images, horizontal overflow and dead controls.

The route list lives in `scripts/e2e-route-inventory.json`. A unit test fails if a route in `App.tsx` is missing from that inventory, so silent route additions cannot skip testing.

```bash
node scripts/e2e-walk.cjs                           # every route
node scripts/e2e-walk.cjs --routes=/marketplace     # a subset
node scripts/e2e-walk.cjs --quick                   # first few routes
```

Reports land in `docs/walks/` as one file per feature group (groups 01 to 20), with a summary in `docs/e2e-walk-report.md`.

## Features

| Area | What is there |
|---|---|
| Accounts | Signup, login, email verification, account recovery, onboarding, session keep-alive |
| Feed | Feed, post detail, comments, likes |
| Stories and reels | Viewer, story composer, drafts, stickers, audience controls, GIFs, music |
| Messaging | 1:1 and group chat, media, GIFs and stickers, forwarding, read receipts, typing and presence |
| Calls | Voice and video calling with permissions and privacy per chat |
| Groups | Group feed, members, admin and settings |
| Clubs | Clubs, club detail, roles |
| Discovery | Explore, follow requests, search across people, posts, groups and listings |
| Confessions | Anonymous posts and replies with rotating aliases |
| Polls and events | Polls with voting, campus events with RSVPs |
| Live streams | Streaming with viewers, live comments and interactions |
| Marketplace | Listings with media and geo search, seller shops, orders with a full status lifecycle, meetups, disputes, buyer and seller reviews, chat, wishlist, seller alerts |
| Wallet | Deposits and withdrawals through Paystack, history, auto-withdrawal settings |
| Ads | Ad placements |
| Skill market | Skill listings and a hub |
| Sparkly AI | Assistant, bot mentions in chat, AI search and a deal-hunter shopping assistant |
| Notifications | In-app notifications and push |
| Settings and security | Account, privacy, blocked users, security centre, 2FA, data centre |
| Support and legal | Support tickets, safety centre, legal pages |
| Memories and gallery | Memories and device gallery |

## How it fits together

- **Frontend.** React with Vite and TypeScript, Tailwind for styles, framer-motion for animation, socket.io-client for realtime, Leaflet for maps and `@react-three/fiber` for the 3D moments. Capacitor wraps the same build into an Android app.
- **API.** Express REST under `/api`, validated with Joi, plus two Socket.IO namespaces. The default namespace carries chat, calls and marketplace order events. The `/marketplace` namespace carries buyer and seller messaging.
- **Data.** MySQL through a `mysql2` pool. The pool has a circuit breaker: when the database stops answering, queries fail fast with a 503 instead of hanging until the connect timeout. Redis backs caching, rate limiting and the Socket.IO adapter. A Firebase realtime database mirrors chat and marketplace order events.
- **Media.** Uploads go to Cloudinary, AWS S3 or Backblaze B2 through an adapter, with a media registry that tracks which rows reference each file so orphaned files can be swept.
- **Auth.** JWT access tokens with rotating refresh tokens, bcrypt password hashing, CSRF protection on cookie-authenticated mutations, and TOTP two-factor.
- **Orders.** Marketplace orders run a state machine (pending, accepted, completed, plus rejected, cancelled and disputed) with an audit log, and money never passes through Sparkle: buyers and sellers agree a price and meet in person.

## Building and deploying

```bash
npm run build:web              # web and PWA build into frontend/dist
npm run build:apk              # Android debug build
npm run build:apk:release      # Android release build
npm run release:ota            # bundle and upload an OTA update
```

For Capacitor builds set `VITE_PWA_DISABLE=true`. The WebView already serves the bundled app, so the service worker would only copy the same files into cache storage again and slow cold start.

## Documentation

- `docs/agent.md` is the development reference for AI agents working in this repo.
- `docs/walks/` holds the QA walk reports, one file per feature group.
- Design notes: `docs/moments-production-architecture.md`, `docs/media-sharing-design.md`, `docs/discovery-logic.md`, `docs/implementation_plan.md`, `docs/ALGORITHMS.md`.
- Audits and inventories: `docs/TEST_COVERAGE.md`, `docs/UI_AUDIT.md`, `docs/route-audit.md`, `docs/api-inventory.json`.
- `docs/FIXES_NEEDED.md` and `docs/FIXED_PROGRESS.md` track known issues and what has been resolved.