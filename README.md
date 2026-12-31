# Porch

[![CI](https://github.com/Emircyn/porch/actions/workflows/ci.yml/badge.svg)](https://github.com/Emircyn/porch/actions/workflows/ci.yml)

A link-in-bio page builder: sign up, add your photo, links and a theme, and share one short address.
Built from idea to working MVP with Next.js and Stripe, on Cloudflare Workers with its own small backend on D1.

**Live:** [porch.emircyn.com](https://porch.emircyn.com) · **One-click demo account:** [/demo](https://porch.emircyn.com/demo) (no sign-up) · Test card: `4242 4242 4242 4242`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.webp">
  <img src="docs/hero-light.webp" alt="Porch landing page">
</picture>

## What it does

- **Editor with a live phone preview.** Drag links into order (mouse, touch or keyboard), feature one as a big
  card (YouTube links get their thumbnail), hide links without deleting them, undo a delete. Titles are
  suggested from the address. Every change saves as you type and shows on the phone straight away.
- **12 themes, each with a dark mode.** Real shadcn/ui themes imported from [tweakcn](https://tweakcn.com);
  the page follows the visitor's own light or dark setting.
- **Free and Pro plans (Stripe, test mode).** Free: 5 links and 3 themes. Pro ($5/month): unlimited links,
  every theme and click analytics. Checkout, the Customer Portal and signed webhooks.
- **Analytics.** Clicks per day and per link, top sources and countries, counted without cookies.
- **Public pages at `/<username>`.** Cached, tiny, and quick in Instagram's and TikTok's in-app browsers.
- **A read-only demo account** with 90 days of believable traffic, one click away.

### On a phone

Every screen is built for phones first: the landing page, the editor (drag handles, a menu for each link,
a Preview button), analytics and the public page.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/mobile-dark.webp">
  <img src="docs/mobile-light.webp" alt="Porch on a phone: landing page, editor, analytics and a public page">
</picture>

### Editor and analytics

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/editor-dark.webp">
  <img src="docs/editor-light.webp" alt="The editor with a live phone preview">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/analytics-dark.webp">
  <img src="docs/analytics-light.webp" alt="Click analytics: clicks per day, per link, sources and countries">
</picture>

### Themes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/themes-dark.webp">
  <img src="docs/themes-light.webp" alt="Twelve themes, each shown on a different creator's page">
</picture>

The public page follows the visitor's own light or dark setting:

![A public page in light and dark mode](docs/public-page.webp)

<sub>Screenshots follow your GitHub theme: switch between light and dark to see both.</sub>

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · shadcn/ui · Cloudflare D1 (SQLite) ·
Stripe · Cloudflare Workers via OpenNext · Vitest · dnd-kit · Recharts · Magic UI

## Decisions worth a look

- **One Worker and one database, nothing else to keep alive.** Accounts, sessions, pages, clicks and profile photos
  all live in Cloudflare D1, reached through the Worker's own binding. (Porch started on Supabase; its free project
  was paused for inactivity and took the live demo down with it.)
- **One module holds every rule.** `src/lib/db` is the only code that talks to the database: plain SQL, no ORM.
  Plan limits, "only your own links" and the read-only demo sit in the `WHERE` clause of the write they guard, so a
  rule and its write are one atomic statement and two parallel requests can't slip a sixth link in. The user id
  always comes from the session. Tested on a real local D1 with the real migrations (`tests/db.test.ts`).
- **Sign-in is our own, and small.** Opaque random tokens in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; the
  database keeps only their SHA-256. Sessions last 30 days from the last visit. Wrong e-mails cost the same time
  and give the same message as wrong passwords, and attempts are rate-limited per visitor and per account.
- **Password hashing is a compromise, on purpose.** scrypt with N=4096, r=8, p=1 (4 MiB) takes about 5 ms of CPU in
  the Workers runtime (measured locally, on a Ryzen 5 5600X), half of the free plan's 10 ms per request. OWASP
  recommends at least 20 times that work, so a stolen database would be cheaper to attack than it should be. The
  parameters are stored in each hash: raise `N` in `src/lib/auth/password.ts` on a paid plan and every password is re-hashed at its next sign-in.
- **No e-mail is sent.** There is no mail provider, so signing up signs you in without confirming the address, and
  there is no "forgot password". Because addresses are unverified, GitHub sign-in never joins an existing password
  account with the same e-mail.
- **Stripe webhooks are the only thing that changes a plan.** Each event re-reads the subscription from Stripe,
  so events arriving late, twice or out of order can't undo newer state (`src/lib/stripe-webhook.ts`).
  Signatures are checked with WebCrypto so it runs on Workers.
- **Public pages ship almost no JavaScript.** They have their own root layout (no theme switcher, toasts or
  animation libraries), dark mode comes from CSS alone, and clicks are counted with `navigator.sendBeacon`
  instead of a redirect, so links go straight to where they point. Lighthouse (mobile): 98 / 100 / 100 / 100.
- **Themes are fixed to WCAG AA on import.** Ten of the twelve tweakcn themes failed contrast somewhere;
  `scripts/import-page-themes.mjs` measures every pair and adjusts OKLCH lightness until it passes.
- **Phone previews use real iPhone 16 geometry.** The page is laid out at 393 px (the real viewport) and
  scaled into a frame built from Apple's measurements, so the preview matches the phone
  (`src/components/phone-frame.tsx`).
- **Link previews cost the Worker nothing.** Every theme page and every user page has an Open Graph card in
  its own theme (`public/og`), drawn with the real components and screenshotted ahead of time by
  `npm run og:build`, instead of rendering images on each request with `ImageResponse`.
- **It runs on the Workers free plan (10 ms of CPU per request).** Measured on the live Worker and cut down
  route by route: the landing page is a plain asset (no Worker at all), login and sign-up are static, public
  pages stay cached for a day and refresh on edit, the dashboard editor renders in the browser, and dashboard
  links don't prefetch. Warm requests took 5–14 ms of CPU (measured before the move to D1); only cold starts go
  over, which the free plan tolerates when they are occasional.
- **The Worker went from 2.65 MiB to 1.67 MiB** (gzip) to fit the free plan's 3 MiB: `zod/mini`, no database
  client library, and a webpack build so shared modules aren't duplicated per route.
- **The demo can't be vandalised.** Its editor runs locally, and the data layer refuses every write and upload
  from the demo account even when its server actions are called directly.

## Run it locally

```bash
npm install
npm run db:migrate                # creates the local D1 database from migrations/
npm run seed:demo                 # the demo account
npm run dev
```

That is a working copy: no accounts or keys needed. For billing, `cp .env.example .env.local`, fill in Stripe
test keys and run `npx dotenv -e .env.local -- node scripts/stripe-setup.mjs`, which creates the Pro price; copy its id
into the same file. "Continue with GitHub" appears once `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set.
`npm run preview` runs the production build in the Workers runtime with the same local database (it reads keys from
`.dev.vars`).

The local database belongs to the `database_id` in `wrangler.jsonc`. When that id changes (the first deploy writes the
real one), run the two database commands again.

For local webhooks: `stripe listen --forward-to localhost:3000/api/stripe/webhook`, then put the printed
secret in `STRIPE_WEBHOOK_SECRET`.

```bash
npm test          # 98 tests: the data layer and sign-in on D1, webhooks, helpers
npm run lint
npm run typecheck
```

The same three run in CI on every push and pull request.

## Deploy

`npm run deploy` shows the plan and changes nothing; `npm run deploy -- --yes` creates the D1 database and the KV
namespaces for the page cache and writes their ids into `wrangler.jsonc` (commit that change), applies the migrations,
seeds the demo when it is missing or stale, builds and deploys to Cloudflare Workers. The live address is the custom
domain in `wrangler.jsonc` (remove that route to use the Worker's workers.dev address). All it needs is
`wrangler login`.

- **Stripe:** with the keys in `.env.local` it also uploads them and registers the webhook for the live URL. Without
  them it leaves the Worker's existing secrets and the webhook alone.
- **GitHub sign-in:** create an [OAuth app](https://github.com/settings/developers) with the callback
  `https://<your site>/auth/callback`, then either put its id and secret in `.env.local` or set both with
  `wrangler secret put`, and deploy again. The login page is static, so the button is decided at build time.
- **A fresh demo:** `npm run seed:demo -- --remote` resets it with 90 days of clicks up to today.

## Credits

Themes from [tweakcn](https://tweakcn.com) · brand icons from [Simple Icons](https://simpleicons.org) (CC0) ·
demo avatars from [DiceBear](https://www.dicebear.com/licenses/) (styles by Micah Lanier, Ashley Seo,
Lisa Wischofsky, Draftbit, vijay verma and Johan Melin under CC BY 4.0; Pablo Stanley; Zoish and others under CC0).

## Licence

MIT, see [LICENSE](LICENSE). The demo avatars keep their own licences (see Credits).

Porch is a portfolio project by Emircan Erdemci. Stripe runs in test mode: no real money moves.
