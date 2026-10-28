# 한귤 · Hangyul — Member App (Frontend)

A polished, mobile-first **consumer app** for Hangyul, built with **React + Vite +
TypeScript**. It is a real language-learning experience (home dashboard,
conversation & TOPIK learning, streaks, leagues, friends, AI tutor, subscription,
settings) **and** a complete client that exercises every member-facing API in the
backend.

It is intentionally **not** an API tester or admin panel: no raw payloads, no
endpoint names, no developer controls are shown to users. Admin-only APIs are not
integrated.

Hangyul is three repositories that work together:

| Repository                                                    | What it is                                     |
| ------------------------------------------------------------- | ---------------------------------------------- |
| **hangyul-learn-app** (this one)                              | The member web app                             |
| [hangyul-admin](https://github.com/hangyul-edu/hangyul-admin) | The admin portal, on its own domain and server |
| hangyul-api                                                   | The backend API both apps call                 |

---

## 1. Requirements

- **Node.js 22, 22.22 or newer** (`engines` in `package.json`, `.nvmrc`: run `nvm use`) and npm.
  Not 20: `livekit-client` bundles `machina`, which the speaking sessions ship
  in the app and which declares Node 22.22 as its minimum; the builds and
  tests are run on Node 22.
- The **Hangyul backend** running and reachable (see §5).

---

## 2. Install dependencies

```bash
git clone https://github.com/hangyul-edu/hangyul-learn-app.git
cd hangyul-learn-app
npm install
```

Clone it next to the other two repositories (`hangyul-api`, `hangyul-admin`) in
the same parent folder: the backend finds the app's build and its message
catalogs there.

---

## 3. Configure environment variables

Copy the example file and edit if needed:

```bash
cp .env.example .env
```

| Variable                       | Purpose                                                                                                                                                                                                                              | Default                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `VITE_API_BASE_URL`            | Backend base URL used by the app. **Leave empty for local dev** → the app calls `/api`, which the Vite dev server proxies to the backend (no CORS). Set it to the real origin for production builds, e.g. `https://api.hangyul.app`. | _(empty → `/api`)_          |
| `VITE_DEV_BACKEND`             | Where the dev proxy forwards `/api` (dev only).                                                                                                                                                                                      | `http://127.0.0.1:8000`     |
| `VITE_CHANNEL_TALK_PLUGIN_KEY` | ChannelTalk web SDK plugin key. When set, the messenger boots at startup and the FAQ support button opens it.                                                                                                                        | _(empty → SDK not loaded)_  |
| `CSP_LIVEKIT_URL`              | Build only: the LiveKit server the page's Content-Security-Policy lets the app reach — the API's `LIVEKIT_URL`, e.g. `wss://livekit.example.com` (§7).                                                                               | _(empty → LiveKit blocked)_ |

### Setting the backend API base URL

- **Local development:** leave `VITE_API_BASE_URL` empty and point `VITE_DEV_BACKEND`
  at your backend (default `http://127.0.0.1:8000`). The dev proxy strips the
  `/api` prefix, so `/api/users/me` → `http://127.0.0.1:8000/users/me`.
- **Production / hosted backend:** set `VITE_API_BASE_URL=https://your-backend`
  before building. The app then calls that origin directly — which makes it a
  cross-origin caller, so the backend must name this app's origin in
  `CORS_ALLOW_ORIGINS`. The backend does **not** allow all origins: with
  `CORS_ALLOW_ORIGINS` unset it trusts only `SOCIAL_WEB_APP_URL` (plus any
  loopback port in `local`/`test`), and logs a warning at startup when a
  deployed environment ends up trusting nothing remote. The app uses bearer
  tokens, not cookies, so once the origin is allowed nothing else is needed.

---

## 4. Run the frontend locally

```bash
npm run dev
```

Open **http://localhost:5173**. On a desktop browser the app renders inside a
centered 375×812 phone frame — the size the designs are drawn at (shorter only
when the window can't fit it) — so a screen lays out exactly as on a phone; on
a phone it fills the screen. The frame is a size container (size things with
`cqw`/`cqh`, not `vw`/`vh`) and the containing block of `position: fixed`
overlays, so dims, sheets and dialogs stay inside it. It hot-reloads on save.

The admin portal is not part of this app or its server: it runs on its own
(`npm run dev` in hangyul-admin → http://localhost:5174).

---

## 5. Run the backend together with the frontend

From the **hangyul-api** repository:

```bash
# 1) Provide a database schema.
#    Option A — Postgres (production-like): run the migrations.
DB_URL="postgresql+asyncpg://user:pass@localhost/hangyul" .venv/bin/alembic upgrade head

#    Option B — quick SQLite for local testing (no Postgres needed).
#    Create all tables from the ORM metadata, then point the app at the file:
.venv/bin/python - <<'PY'
from sqlalchemy import create_engine
import apps.api.main            # registers every ORM model
from src.common.db.base import Base
Base.metadata.create_all(create_engine("sqlite:////tmp/hangyul_dev.db"))
print("schema ready")
PY

# 2) Start the API. APP_ENV=local logs verification codes so you can complete
#    phone/email verification without a real SMS/email provider.
DB_URL="sqlite+aiosqlite:////tmp/hangyul_dev.db" APP_ENV=local \
  .venv/bin/python -m uvicorn apps.api.main:app --port 8000 --reload
```

On startup the API seeds the fixed catalogs — subscription plans, sentences,
quizzes and the curriculum (skills, prerequisites, topics). Admin-managed content (FAQs, notices, banners, courses
and lectures) is **never** seeded and starts empty; create it in the admin
portal if you need it. In a **second terminal**, run the frontend
(`npm run dev`). That's it — the two talk over the dev proxy.

> The offline backend needs no third-party keys: verification codes are
> **printed to the API log** instead of sent by SMS/email, speech is
> transcribed by local Whisper (see §9) with a deterministic mock pronunciation
> score, and AI replies come from a stub.

---

## 6. Open and test the web app

Go to **http://localhost:5173**. You land on the welcome screen.

### Test the main member flows

1. **Sign up** → _이메일로 시작하기_: enter name, phone, email, password →
   verify phone → verify email → accept agreements → done. The account is created
   and you're logged in.
   - **Getting the verification codes (offline dev):** they're in the API log
     (the uvicorn terminal; the greps below assume you redirected its output to
     `/tmp/hangyul-api.log`).
     ```bash
     # phone code
     grep "verification code to +8210" /tmp/hangyul-api.log | tail -1
     # email code
     grep "email verification code to" /tmp/hangyul-api.log | tail -1
     ```
2. **Profile setup** → nickname (tap 중복확인) + pick an avatar → 다음.
3. **Onboarding** → choose 회화 or TOPIK → level/target → daily goal → 시작.
4. **Attendance** → right after sign-in the daily 출석 check-in runs on its
   own and shows the points / streak modal once a day.
5. **홈** tab → streak, the 회화 and TOPIK daily goals, and shortcuts to
   **강의** and **복습** (saved sentences and questions).
6. **맞춤 학습** tab → start a **회화** session (listen, record to get a
   pronunciation score, save sentences) or a **TOPIK** session (solve
   questions, see grading). The gear opens each track's level and daily-goal
   settings.
7. **강의** tab → browse courses → open a lesson → watch (progress saved) →
   for TOPIK lessons, tap _복습 문제 풀기_ to run an AI practice set. Courses and
   lectures are admin-managed and start empty, so create one in the admin portal
   first or this list is legitimately empty.
8. **리그** tab → your rank, weekly leaderboard, points history.
9. **더보기 → 친구 관리** → search by phone, send/accept requests.
10. **더보기 → 구독 플랜** → start a trial / subscribe, apply a coupon, manage
    **결제수단 관리** and view **결제 내역** (invoices). The phone number's
    country decides the currency and the card: a `+82` number is billed in KRW
    and registers a Korean-issued card, any other number in USD with a card
    issued abroad.
    - **국내 카드** (+82 members): Toss's billing window via the SDK; without a
      Toss client key (offline dev) paste the authKey to confirm.
    - **해외 카드** (everyone else): the app's own form — the billing currency is
      fixed to the member's, then card number + MM/YY (birth date only if the
      currency requires it; never a CVC). Offline dev accepts any Luhn-valid
      number with a future expiry, e.g. `4242 4242 4242 4242`.
      See `docs/payments/02-payment-method-registration.md` §2.3.5 in hangyul-api.
11. **더보기** → settings, **계정 관리** (change email / phone / password),
    logout, delete account.

> Premium-gated areas (premium lectures, AI practice, AI
> sentence recommendations past the free quota) return `402` for free members;
> the app shows a clean upgrade prompt. A daily goal above 5 is rejected (`422`)
> for free members. Start a
> free trial from **더보기 → 구독 플랜** to unlock them for testing.

### Use test accounts

There are no pre-seeded end-user accounts (users are created via sign-up). The
fastest path is to **sign up a fresh account** as above — with `APP_ENV=local`
the codes are in the log, so it takes seconds. Re-use that account to log in
later; toggle **자동 로그인 유지** on the login screen to test auto-login (reload
the page — you stay signed in).

### Verify authentication and API integration

- After login, reload the browser: you remain signed in (**auto-login** restores
  the session from `localStorage` and calls `/users/me`).
- Open **DevTools → Network** and watch requests carry
  `Authorization: Bearer …`. When the access token expires the app calls
  `/auth/token/refresh` transparently and retries; if the server rejects the
  refresh token it signs you out and returns to the welcome screen. A refresh
  that fails for network/5xx reasons surfaces an error but keeps the session.
- Every screen calls real endpoints — Home → `/dashboard/summary`, 리그 →
  `/leagues/status` + `/leagues/current/rankings`, etc.

### Day boundaries follow the device timezone

Attendance, the streak, daily goals, calendars, allowances and reminders all
roll over at the member's **local midnight** in the device's timezone. The app
reads it with `Intl.DateTimeFormat().resolvedOptions().timeZone`
(`lib/timezone.ts`) and syncs it with `PUT /users/me/timezone`
(`lib/timezoneSync.ts`, driven by `hooks/useDeviceTimezoneSync.ts`): on
sign-in, on returning to the foreground, and on a light one-minute check. The
attendance check-in waits for that sync, and a changed zone refreshes every
cached query. To try it, change the OS timezone (or Chrome DevTools → Sensors →
Location) and return to the tab: the request appears in the Network panel. The
weekly league is the exception — its schedule is shown in US Eastern Time
because every member's league shares one week.

---

## 7. Build for production

```bash
VITE_API_BASE_URL=https://your-backend npm run build   # type-checks, then bundles
npm run preview                                        # serve the built dist locally
```

The build output is static files in `dist/`. The app is deployed on its own
**Vercel** project, calling the API (hangyul-api, on AWS) cross-origin; the
admin portal is a separate Vercel project (hangyul-admin).

### Vercel project

| Setting                        | Value                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Git repository                 | `hangyul-edu/hangyul-learn-app`                                                                                                                                                                                          |
| Root Directory                 | the repository root                                                                                                                                                                                                      |
| Framework preset               | Vite — `vercel.json` sets build `npm run build`, output `dist`, and the SPA rewrite (every route → `index.html`; real files such as `/assets/*` are served first)                                                        |
| Response headers               | `vercel.json` sends `nosniff`, `strict-origin-when-cross-origin`, no framing (`X-Frame-Options: DENY`) and the Content-Security-Policy header (below) on every path; hashed `/assets/*` are cached a year as `immutable` |
| Node.js                        | 22.x — Vercel takes it from `engines` in `package.json` (`^22.22.0`)                                                                                                                                                     |
| `VITE_API_BASE_URL`            | **Required.** The API's https URL, no `/api` suffix, e.g. `https://api.talkhangyul.com`. A Vercel build without an https value fails on purpose: the `/api` default would call this app's own domain                     |
| `VITE_CHANNEL_TALK_PLUGIN_KEY` | Optional — the ChannelTalk plugin key (empty → no messenger)                                                                                                                                                             |
| `CSP_LIVEKIT_URL`              | The API's `LIVEKIT_URL` (`wss://…`). Empty → the page's policy blocks LiveKit and speaking practice uploads recordings instead; the build log warns                                                                      |
| Domain                         | the member app's domain, e.g. `talkhangyul.com`                                                                                                                                                                          |

`VITE_*` values are **inlined at build time**: changing one requires a fresh
build (redeploy with the build cache cleared), not just a restart. The same
goes for `CSP_LIVEKIT_URL`.

### Content-Security-Policy

Two policies are enforced together; `src/csp.ts` lists every source and why
it is there:

- **The header** (`vercel.json`, the same on every deployment): scripts only
  from this app, Toss Payments and ChannelTalk — no inline script, no `eval`;
  no plugins (`object-src 'none'`), `base-uri 'self'`, forms only to this app,
  no framing (`frame-ancestors 'none'`), fetches over https/wss only.
- **The page's `<meta>`**, written into `index.html` by the build: the same,
  with `connect-src` narrowed to this build's `VITE_API_BASE_URL`,
  `CSP_LIVEKIT_URL`, Cloudflare Stream, Toss and (with a plugin key)
  ChannelTalk.

`style-src` allows `'unsafe-inline'` only when ChannelTalk is configured: its
loader and messenger write inline styles. Images and media may come from any
https host, because the storage bucket, CDN and Stream account are
admin-editable API settings. Moving the API or LiveKit to another host means
updating `VITE_API_BASE_URL` / `CSP_LIVEKIT_URL` and redeploying. The build
fails if `index.html` gains an inline script, and `src/csp.test.ts` checks
the header against `src/csp.ts`; a new third-party script, frame or API host
must be added to `src/csp.ts` and `vercel.json` together.

### What the API needs to know about this app

Set on the API (hangyul-api's `.env.example` / `docs/deployment.md`):

| API setting          | Value                                                                            | Why                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `CORS_ALLOW_ORIGINS` | this app's origin(s), e.g. `https://talkhangyul.com,https://www.talkhangyul.com` | The browser calls the API cross-origin (Bearer token, no cookies)                                        |
| `SOCIAL_WEB_APP_URL` | this app's origin                                                                | Social login lands on `/auth/complete` here; card registration windows return to `/account/payment` here |

Social-provider consoles register the API's callback
(`https://<api-domain>/auth/social/<provider>/callback`), not this app.

Any other static host works the same way: build with `VITE_API_BASE_URL`,
**serve `index.html` for unknown routes** (SPA fallback) so deep links work on
refresh, and send the response headers in `vercel.json` (the API does when it
hosts the build itself: hangyul-api `apps/api/spa.py`).

---

## 8. Project structure

```
hangyul-learn-app/
├─ index.html
├─ vite.config.ts          # dev server + /api → backend proxy; fails a Vercel build without VITE_API_BASE_URL;
│                          #   writes the CSP <meta>, emits the language-pack preload as a file
├─ vitest.config.ts        # test runner (jsdom + Testing Library; setup in src/test/setup.ts)
├─ vercel.json             # build command, output dir, SPA rewrite, security + asset cache headers
├─ scripts/                # clean-figma-svg.mjs — normalises exported brand SVGs (npm run assets:check)
├─ .env.example
└─ src/
   ├─ csp.ts               # the Content-Security-Policy (header + the build's <meta>)
   ├─ main.tsx             # providers: QueryClient, I18n, Toast, Auth
   ├─ App.tsx              # router (createBrowserRouter), auth gating (RequireAuth / RequireGuest),
   │                       #   retired-address redirects, app-root gates (attendance, realtime, timezone)
   ├─ styles/              # theme.css (tokens) + global.css (every screen's rules, Figma node ids in comments)
   ├─ i18n/                # typed ko/en catalogs (+ API error catalogs), t() and <T>, language context
   ├─ lib/                 # framework-free logic: config, http client (+refresh), storage, types,
   │                       #   format, phone, payments, speech, session snapshots, realtime stream
   ├─ api/endpoints.ts     # typed API layer — one place, grouped by domain
   ├─ api/queries.ts       # shared react-query hooks and the cache keys more than one screen touches
   ├─ hooks/               # auth context, toast, login + social-login flow, verification timers,
   │                       #   voice recorder / speech input, timezone sync, modal focus, drag reorder
   ├─ components/ui/       # kit.tsx (Button, Avatar, OptionCard), Field, Modal (Sheet / Dialog /
   │                       #   ConfirmDialog), Spinner, CountrySelect, TwoButtonAlert, states (Async…)
   ├─ components/layout/   # Screen, AcctHeader, AppShell (bottom nav)
   ├─ components/          # app-wide modals and gates, plus per-domain folders:
   │                       #   brand, faq, lecture, profile, session, social, topik
   ├─ screens/             # one file per journey screen; a screen with several parts keeps
   │                       #   them in a folder of its own name (league/, lecture/, subscription/, …)
   └─ test/setup.ts        # jsdom shims (Request, Web Storage, IntersectionObserver)
```

Design principles: a single typed API layer (`api/endpoints.ts`), a reusable UI
kit + consistent design tokens, `@tanstack/react-query` for
loading/error/retry/caching, and central token/refresh handling in `lib/http.ts`.

Checks: `npm run check` runs all four — `npm run typecheck` (tsc, unused
locals/parameters are errors), `npm run lint` (ESLint 9, `eslint.config.js`:
the recommended JavaScript, TypeScript and React Hooks rules — the React
Compiler ones included — plus React Refresh's; a disable comment that
suppresses nothing is an error), `npm run format:check` (Prettier, config in
`.prettierrc.json`: the defaults plus a 120-column width; `npm run format`
rewrites in place) and `npm test` (vitest; tests mock the API boundary and
never hit a backend).

---

## 9. Troubleshooting

**CORS errors in the browser**

- In dev, always use `npm run dev` and leave `VITE_API_BASE_URL` empty — requests
  go through the same-origin `/api` proxy, so CORS never applies.
- In production the backend answers only origins it was told about. Confirm this
  app's exact origin (scheme + host + port, no trailing path) is listed in the
  backend's `CORS_ALLOW_ORIGINS`, that `VITE_API_BASE_URL` points at the correct
  backend origin, and that the backend is reachable from the browser. A
  preflight from an unlisted origin comes back without an
  `Access-Control-Allow-Origin` header; the API also logs a
  "CORS_ALLOW_ORIGINS is unset" warning at startup when nothing remote is
  trusted.

**“401 / logged out unexpectedly” or token expiration**

- Access tokens are short-lived (~30 min). The app refreshes them automatically.
- Refresh tokens are **single-use**. Tabs share the stored session, so they
  refresh one at a time (a Web Lock, `lib/http.ts`): a tab that waited adopts
  the pair the other tab stored (same session only) and retries, instead of
  spending the rotated token and signing out.
- Changing your password intentionally signs you out of all sessions.

**API requests fail / spinner never ends**

- Check the backend is running: `curl http://127.0.0.1:8000/subscriptions/plans`
  should return JSON.
- Check the browser Network tab for the failing request's status and the JSON
  `code`/`detail`. The app never shows `detail`: it maps `code` to its own
  catalog wording (`src/i18n/locales/apiErrors.*.ts`), with a generic
  message by status for an unmapped code.
- Verify `VITE_DEV_BACKEND` matches where uvicorn is listening.

**Verification code never arrives**

- The offline backend does **not** send real SMS/email. Read the code from the
  API log (see §6). Ensure the API was started with `APP_ENV=local`.

**Environment/config not applied**

- Vite only reads `VITE_*` variables, and only at **dev-server start / build
  time**. After editing `.env`, restart `npm run dev` (or rebuild).

**Backend won't start**

- Most often the schema is missing. Run the migrations, or use the SQLite
  `create_all` snippet in §5. If startup logs a Redis warning, that's fine —
  without `REDIS_URL` the API uses an in-memory session store for dev.

**Microphone / pronunciation not working**

- Speaking screens stream the microphone live into the API's self-hosted
  LiveKit server when `GET /speech/availability` says it is up (LiveKit
  running + the STT agent heartbeating); otherwise they record and upload,
  and the API transcribes with local Whisper. Either way the server grades
  what was said (`correct` / `feedback_code`, incl. `unrelated_speech`);
  the app never marks a take correct on its own. The browser must reach the
  LiveKit URL (`ws://localhost:7880` locally) directly, not through the Vite
  proxy. See `hangyul-api/docs/stt.md`.
- The record button needs mic permission and a secure context. `localhost` is
  treated as secure; on other hosts serve over HTTPS.

**Blank page after deploying**

- Configure your static host's SPA fallback to serve `index.html` for all routes.
