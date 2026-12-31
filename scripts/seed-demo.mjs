// Creates or resets the public demo account (Maya Okafor, @mayamakes): profile, links and 90 days of clicks.
// Safe to run again: it replaces the demo's own rows and touches nothing else.
//
//   npm run seed:demo                # the local database (next dev, npm run preview)
//   npm run seed:demo -- --remote    # the live one; scripts/deploy.mjs does this when the demo is missing or stale
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const target = process.argv.includes("--remote") ? "--remote" : "--local"

// Fixed ids, so pages cached before a reset keep counting clicks on links that still exist.
const USER_ID = "de300000-0000-4000-8000-000000000000"
const linkId = (index) => `de300000-0000-4000-8000-00000000000${index + 1}`

const EMAIL = "demo@example.com"
const USERNAME = "mayamakes"
const DAYS = 90
const LAUNCH = 21 // days ago the autumn collection went live

// A small seeded random generator, so every reset produces the same, believable numbers.
let seed = 20260930
const random = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = (weights) => {
  const total = weights.reduce((sum, [, w]) => sum + w, 0)
  let roll = random() * total
  for (const [value, w] of weights) if ((roll -= w) <= 0) return value
  return weights.at(-1)[0]
}

const text = (value) => (value === null ? "null" : `'${String(value).replaceAll("'", "''")}'`)
const now = new Date().toISOString()

const socials = [
  { platform: "instagram", url: "https://instagram.com/mayamakes" },
  { platform: "tiktok", url: "https://tiktok.com/@mayamakes" },
  { platform: "youtube", url: "https://youtube.com/@mayamakes" },
  { platform: "pinterest", url: "https://pinterest.com/mayamakes" },
]
const profile = {
  username: USERNAME,
  display_name: "Maya Okafor",
  bio: "Wheel-thrown stoneware from a tiny studio in Lisbon. New batch every season, classes every weekend.",
  avatar_url: "/demo/maya.svg",
  theme_id: "clean-slate",
  socials: JSON.stringify(socials),
  plan: "pro",
  updated_at: now,
}

const linkRows = [
  { title: "The autumn collection is live", url: "https://mayamakes.shop/autumn", layout: "featured", enabled: true, weight: 34 },
  { title: "Book a wheel-throwing class", url: "https://cal.com/mayamakes/class", layout: "classic", enabled: true, weight: 24 },
  { title: "Studio vlog: glazing, start to finish", url: "https://youtube.com/@mayamakes", layout: "classic", enabled: true, weight: 16 },
  { title: "Seconds and one-offs on Etsy", url: "https://etsy.com/shop/mayamakes", layout: "classic", enabled: true, weight: 13 },
  { title: "Letters from the studio", url: "https://mayamakes.substack.com", layout: "classic", enabled: true, weight: 9 },
  { title: "What I throw pots to", url: "https://open.spotify.com/playlist/mayamakes", layout: "classic", enabled: false, weight: 4 },
]
const referrers = [["instagram.com", 55], ["tiktok.com", 20], [null, 13], ["youtube.com", 7], ["t.co", 3], ["pinterest.com", 2]]
const countries = [["PT", 32], ["GB", 16], ["US", 15], ["DE", 9], ["BR", 8], ["ES", 6], ["FR", 5], ["NL", 4], ["TR", 3], ["JP", 2]]
// Evenings and lunch breaks, when people scroll.
const hours = Array.from({ length: 24 }, (_, h) => [h, h < 7 ? 1 : h >= 19 && h <= 22 ? 9 : h >= 12 && h <= 14 ? 6 : 3])

const clicks = []
const today = new Date()
today.setUTCHours(0, 0, 0, 0)
for (let daysAgo = DAYS - 1; daysAgo >= 0; daysAgo--) {
  const day = new Date(today.getTime() - daysAgo * 86_400_000)
  const growth = 18 + (DAYS - daysAgo) * 0.75 // a page slowly finding its audience
  const weekend = [0, 6].includes(day.getUTCDay()) ? 1.45 : 1
  const launch = daysAgo <= LAUNCH ? 1 + 1.3 * Math.exp(-(LAUNCH - daysAgo) / 3.5) : 1 // the autumn collection
  const count = Math.round(growth * weekend * launch * (0.85 + random() * 0.3))
  for (let i = 0; i < count; i++) {
    const hour = pick(hours)
    const at = new Date(day.getTime() + hour * 3_600_000 + Math.floor(random() * 3_600_000))
    if (at > new Date()) continue
    const linkWeights = linkRows.map((row, index) => [
      index,
      index === 0 ? (daysAgo > LAUNCH ? row.weight * 0.3 : row.weight * 1.6) : index === 5 && daysAgo < 30 ? 0 : row.weight,
    ])
    clicks.push([linkId(pick(linkWeights)), USER_ID, at.toISOString(), pick(referrers), pick(countries)])
  }
}

// No password: /demo is the only way in.
const columns = Object.keys(profile)
const statements = [
  `insert into users (id, email, created_at) values (${text(USER_ID)}, ${text(EMAIL)}, ${text(now)}) on conflict (id) do nothing`,
  `insert into profiles (id, is_demo, created_at, ${columns.join(", ")})
   values (${text(USER_ID)}, 1, ${text(now)}, ${Object.values(profile).map(text).join(", ")})
   on conflict (id) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}`,
  `delete from links where user_id = ${text(USER_ID)}`, // clicks go with them (on delete cascade)
  ...linkRows.map(
    (row, position) =>
      `insert into links (id, user_id, title, url, layout, enabled, position, created_at)
       values (${[linkId(position), USER_ID, row.title, row.url, row.layout].map(text).join(", ")}, ${Number(row.enabled)}, ${position}, ${text(now)})`
  ),
]
// D1 takes statements of up to 100 KB; 400 clicks are about half of that.
for (let i = 0; i < clicks.length; i += 400) {
  const rows = clicks.slice(i, i + 400).map((click) => `(${click.map(text).join(",")})`)
  statements.push(`insert into clicks (link_id, user_id, created_at, referrer_host, country) values\n${rows.join(",\n")}`)
}

const file = path.join(os.tmpdir(), `porch-demo-${process.pid}.sql`)
fs.writeFileSync(file, `${statements.join(";\n")};\n`)
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", target, "--yes", "--file", file], { stdio: ["ignore", "ignore", "inherit"] })
} finally {
  fs.rmSync(file)
}

console.log(`Demo ready (${target.slice(2)}): @${USERNAME}, ${linkRows.length} links, ${clicks.length} clicks over ${DAYS} days`)
