// One-command deploy to Cloudflare Workers. Without --yes it only prints the plan and changes nothing.
//
//   node scripts/deploy.mjs          # dry run: show what would happen
//   node scripts/deploy.mjs --yes    # do it
//
// Needs: `wrangler login` done. Stripe and GitHub values are uploaded from .env.local when it has them; without
// them whatever the Worker already holds is left alone. Steps are idempotent; running it again redeploys.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Stripe from "stripe"

import { customDomain } from "./custom-domain.mjs"

const apply = process.argv.includes("--yes")
const WORKER = "porch"
const DATABASE = "porch"
const KV = { NEXT_INC_CACHE_KV: "porch-next-inc-cache", NEXT_TAG_CACHE_KV: "porch-next-tag-cache" }
const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]
// Runtime secrets for the Worker, by feature: each group is uploaded whole or not at all.
const STRIPE_SECRETS = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID"]
const GITHUB_SECRETS = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"]

const env = Object.fromEntries(
  (fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8") : "")
    .split("\n")
    .filter((line) => /^[A-Z_]+=./.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])
)
const inEnv = (names) => {
  const found = names.filter((name) => env[name])
  if (found.length && found.length < names.length) throw new Error(`.env.local needs all of ${names.join(", ")}, or none`)
  return found.length > 0
}
const localStripe = inEnv(STRIPE_SECRETS)
const localGitHub = inEnv(GITHUB_SECRETS)
if (localStripe && !env.STRIPE_SECRET_KEY.startsWith("sk_test_")) throw new Error("Porch only deploys with a Stripe test key")

const step = (message) => console.log(`\n${apply ? "▶" : "•"} ${message}`)
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })

/** Names only; Cloudflare never shows a secret's value. Empty before the first deploy, when there is no Worker. */
function secretNames() {
  try {
    return JSON.parse(wrangler("secret", "list", "--name", WORKER)).map((secret) => secret.name)
  } catch {
    return []
  }
}

// 1. Where the Worker will live.
const account = JSON.parse(wrangler("whoami", "--json")).accounts[0]
const token = fs
  .readFileSync(path.join(os.homedir(), ".config/.wrangler/config/default.toml"), "utf8")
  .match(/oauth_token\s*=\s*"([^"]+)"/)?.[1]
const subdomain = (
  await (
    await fetch(`https://api.cloudflare.com/client/v4/accounts/${account.id}/workers/subdomain`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json()
).result?.subdomain
if (!subdomain) throw new Error("Could not read the workers.dev subdomain; run `npx wrangler login`")
const workersDev = `https://${WORKER}.${subdomain}.workers.dev`
const domain = customDomain()
const site = domain ? `https://${domain}` : workersDev
step(`Site: ${site} (account ${account.name})`)

// 2. KV namespaces for the ISR cache.
const existing = JSON.parse(wrangler("kv", "namespace", "list"))
let config = fs.readFileSync("wrangler.jsonc", "utf8")
for (const [binding, title] of Object.entries(KV)) {
  let id = existing.find((ns) => ns.title === title)?.id
  if (!id) {
    step(`Create KV namespace ${title}`)
    if (apply) id = wrangler("kv", "namespace", "create", title).match(/"?id"?\s*[:=]\s*"([0-9a-f]{32})"/)?.[1]
  } else {
    step(`KV namespace ${title} exists (${id})`)
  }
  if (id) config = config.replace(new RegExp(`("binding": "${binding}", "id": ")[^"]+(")`), `$1${id}$2`)
}

// 3. The D1 database: create it once, bring its schema up to date, and seed the demo when it needs it.
const findDatabase = () => JSON.parse(wrangler("d1", "list", "--json")).find((db) => db.name === DATABASE)?.uuid
let databaseId = findDatabase()
step(databaseId ? `D1 database ${DATABASE} exists (${databaseId})` : `Create D1 database ${DATABASE}`)
if (apply) {
  if (!databaseId) {
    wrangler("d1", "create", DATABASE)
    databaseId = findDatabase()
    if (!databaseId) throw new Error(`Created the D1 database ${DATABASE}, but it is not in the list yet. Run this again.`)
  }
  config = config.replace(/("database_id": ")[^"]+(")/, `$1${databaseId}$2`)
  fs.writeFileSync("wrangler.jsonc", config)
}
step("Apply the migrations in migrations/")
if (apply) execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--remote"], { stdio: ["ignore", "inherit", "inherit"] })

// A reset writes some 30,000 rows and the free plan allows 100,000 a day, so not on every deploy.
step("Seed the demo account if it is missing or has no clicks from the last week")
if (apply) {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const query = `select count(*) as recent from clicks where created_at >= '${weekAgo}' and user_id = (select id from profiles where is_demo = 1)`
  const [{ results }] = JSON.parse(wrangler("d1", "execute", "DB", "--remote", "--json", "--command", query))
  if (results[0].recent < 100) execFileSync("node", ["scripts/seed-demo.mjs", "--remote"], { stdio: "inherit" })
  else console.log("  The demo is fresh; left as it is.")
}

// 4. Stripe webhook endpoint for the live URL. After a domain change the existing endpoint is moved instead of
// replaced: it keeps its signing secret, and only moves once the new address answers (step 7). Until then the old
// address keeps working, because next.config.ts never redirects /api.
const onWorker = new Set(secretNames())
const secrets = {}
const webhookUrl = `${site}/api/stripe/webhook`
let stripe = null
let webhookToMove = null
if (localStripe) {
  stripe = new Stripe(env.STRIPE_SECRET_KEY)
  const oldWebhookUrl = `${workersDev}/api/stripe/webhook`
  const endpoints = await stripe.webhookEndpoints.list({ limit: 100 })
  if (endpoints.data.some((e) => e.url === webhookUrl)) {
    step(`Stripe webhook exists for ${webhookUrl} (secret already on the Worker)`)
  } else if ((webhookToMove = endpoints.data.find((e) => e.url === oldWebhookUrl))) {
    step(`After the deploy, move the Stripe webhook from ${oldWebhookUrl} to ${webhookUrl} (same secret)`)
  } else {
    step(`Create Stripe webhook ${webhookUrl}`)
    if (apply) {
      const created = await stripe.webhookEndpoints.create({ url: webhookUrl, enabled_events: WEBHOOK_EVENTS })
      secrets.STRIPE_WEBHOOK_SECRET = created.secret
    }
  }
} else {
  step("Skipped the Stripe webhook: no Stripe keys in .env.local")
  const missing = [...STRIPE_SECRETS, "STRIPE_WEBHOOK_SECRET"].filter((name) => !onWorker.has(name))
  console.log(missing.length ? `  Billing will be off: the Worker has no ${missing.join(", ")}.` : "  The Worker keeps the Stripe secrets it has.")
}

// 5. Secrets.
for (const name of [...(localStripe ? STRIPE_SECRETS : []), ...(localGitHub ? GITHUB_SECRETS : [])]) secrets[name] = env[name]
if (Object.keys(secrets).length) {
  step(`Upload Worker secrets: ${Object.keys(secrets).join(", ")}`)
  if (apply) {
    const file = path.join(os.tmpdir(), `porch-secrets-${process.pid}.json`)
    fs.writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 })
    try {
      wrangler("secret", "bulk", file, "--name", WORKER)
    } finally {
      fs.rmSync(file)
    }
  }
} else {
  step("No secrets to upload")
}
const github = localGitHub || GITHUB_SECRETS.every((name) => onWorker.has(name))
step(`"Continue with GitHub" is ${github ? "on" : `off (needs ${GITHUB_SECRETS.join(" and ")})`}`)

// 6. Build (public URL baked in) and deploy.
step("Build with OpenNext and deploy")
if (apply) {
  const buildEnv = { ...process.env, ...env, NEXT_PUBLIC_SITE_URL: site, GITHUB_LOGIN: github ? "1" : "", DEV_TUNNEL_HOST: "" }
  execFileSync("npx", ["opennextjs-cloudflare", "build"], { stdio: "inherit", env: buildEnv })
  // The landing page is fully static. As a plain asset, Cloudflare serves it before the Worker runs at all,
  // which saves ~20 ms of Worker CPU per visit (the free plan allows 10 ms per request).
  fs.copyFileSync(".next/server/app/index.html", ".open-next/assets/index.html")
  execFileSync("npx", ["opennextjs-cloudflare", "deploy"], { stdio: "inherit", env: buildEnv })

  // 7. The new address only takes Stripe's events once it answers: an unsigned call must get the route's 400.
  if (webhookToMove) {
    let ready = false
    for (let attempt = 0; attempt < 30 && !ready; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 10_000)) // DNS and certificate of a new domain
      ready = await fetch(webhookUrl, { method: "POST" }).then((res) => res.status === 400, () => false)
    }
    if (!ready) throw new Error(`${webhookUrl} does not answer yet; the Stripe webhook was left where it was. Run this again.`)
    await stripe.webhookEndpoints.update(webhookToMove.id, { url: webhookUrl })
    step(`Moved the Stripe webhook to ${webhookUrl}`)
  }
  console.log(`\nLive: ${site}\nDemo: ${site}/demo`)
} else {
  console.log("\nDry run only. Run again with --yes to deploy.")
}
