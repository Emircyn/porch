import fs from "node:fs"
import path from "node:path"

import { PGlite } from "@electric-sql/pglite"
import { beforeAll, describe, expect, it } from "vitest"

// Runs every migration on an in-memory Postgres and checks the rules the money path depends on.
const MAYA = "00000000-0000-0000-0000-00000000000a"
const OTHER = "00000000-0000-0000-0000-00000000000b"

let db: PGlite

async function as<T>(user: string | null, sql: string, params: unknown[] = []) {
  await db.exec(user ? `set request.jwt.claim.sub = '${user}'; set role authenticated;` : `set request.jwt.claim.sub = ''; set role anon;`)
  try {
    return (await db.query<T>(sql, params)).rows
  } finally {
    await db.exec("reset role;")
  }
}

async function admin<T>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(fs.readFileSync(path.join(import.meta.dirname, "support/supabase-stub.sql"), "utf8"))
  const dir = path.join(import.meta.dirname, "../supabase/migrations")
  for (const file of fs.readdirSync(dir).sort()) await db.exec(fs.readFileSync(path.join(dir, file), "utf8"))
  await db.exec(`insert into auth.users (id, raw_user_meta_data) values
    ('${MAYA}', '{"username":"Maya","full_name":"Maya Okafor"}'),
    ('${OTHER}', '{"username":"maya"}')`)
})

describe("sign-up", () => {
  it("creates a profile with the chosen name, lower-cased, on the free plan", async () => {
    const [maya] = await admin<{ username: string; plan: string; display_name: string }>(
      `select username, plan, display_name from public.profiles where id = $1`,
      [MAYA]
    )
    expect(maya).toEqual({ username: "maya", plan: "free", display_name: "Maya Okafor" })
  })

  it("leaves the name empty when it is already taken", async () => {
    const [other] = await admin<{ username: string | null }>(`select username from public.profiles where id = $1`, [OTHER])
    expect(other.username).toBeNull()
  })
})

describe("free plan limits", () => {
  it("allows five links and refuses the sixth", async () => {
    for (let i = 1; i <= 5; i++) {
      await as(MAYA, `insert into public.links (title, url, position) values ($1, $2, $3)`, [`Link ${i}`, `https://example.com/${i}`, i])
    }
    await expect(
      as(MAYA, `insert into public.links (title, url) values ('Six', 'https://example.com/6')`)
    ).rejects.toThrow(/free plan allows 5 links/)
  })

  it("refuses Pro themes", async () => {
    await expect(as(MAYA, `update public.profiles set theme_id = 'cyberpunk' where id = $1`, [MAYA])).rejects.toThrow(/needs Pro/)
  })

  it("does not let users give themselves Pro", async () => {
    await expect(as(MAYA, `update public.profiles set plan = 'pro' where id = $1`, [MAYA])).rejects.toThrow(/permission denied/)
    await expect(
      as(MAYA, `update public.profiles set stripe_customer_id = 'cus_fake' where id = $1`, [MAYA])
    ).rejects.toThrow(/permission denied/)
  })

  it("keeps analytics for Pro", async () => {
    await expect(as(MAYA, `select public.get_click_stats(30)`)).rejects.toThrow(/need Pro/)
  })
})

describe("pro plan", () => {
  it("lifts the link limit and unlocks themes once the webhook sets Pro", async () => {
    await admin(`update public.profiles set plan = 'pro' where id = $1`, [MAYA])
    await as(MAYA, `insert into public.links (title, url, layout) values ('Six', 'https://youtube.com/watch?v=abcdefghijk', 'featured')`)
    const [row] = await as<{ theme_id: string }>(MAYA, `update public.profiles set theme_id = 'cyberpunk' where id = $1 returning theme_id`, [MAYA])
    expect(row.theme_id).toBe("cyberpunk")
  })

  it("falls back to five links and a free theme when Pro lapses, without deleting anything", async () => {
    await admin(`update public.profiles set plan = 'free' where id = $1`, [MAYA])
    const [page] = await as<{ page: { themeId: string; links: unknown[] } }>(null, `select public.public_page('MAYA') as page`)
    expect(page.page.themeId).toBe("vercel")
    expect(page.page.links).toHaveLength(5)
    const [{ count }] = await admin<{ count: number }>(`select count(*)::int as count from public.links where user_id = $1`, [MAYA])
    expect(count).toBe(6)
  })
})

describe("privacy", () => {
  it("keeps each user's links to themselves", async () => {
    expect(await as(OTHER, `select * from public.links`)).toHaveLength(0)
    expect(await as(OTHER, `update public.links set title = 'hacked' returning id`)).toHaveLength(0)
  })

  it("gives visitors no direct table access", async () => {
    await expect(as(null, `select * from public.profiles`)).rejects.toThrow(/permission denied/)
    await expect(as(null, `select * from public.clicks`)).rejects.toThrow(/permission denied/)
    await expect(as(null, `select * from public.reports`)).rejects.toThrow(/permission denied/)
  })

  it("counts clicks on enabled links only, without storing who clicked", async () => {
    const [link] = await admin<{ id: string }>(`select id from public.links where user_id = $1 order by position limit 1`, [MAYA])
    const [hit] = await as<{ url: string }>(null, `select public.record_click($1, 'instagram.com', 'tr') as url`, [link.id])
    expect(hit.url).toMatch(/^https:\/\//)
    await admin(`update public.links set enabled = false where id = $1`, [link.id])
    const [miss] = await as<{ url: string | null }>(null, `select public.record_click($1) as url`, [link.id])
    expect(miss.url).toBeNull()
    const [click] = await admin<{ country: string }>(`select country from public.clicks limit 1`)
    expect(click.country).toBe("TR")
  })

  it("accepts reports for existing pages only", async () => {
    const [ok] = await as<{ ok: boolean }>(null, `select public.report_page('maya', 'spam') as ok`)
    const [missing] = await as<{ ok: boolean }>(null, `select public.report_page('nobody', 'spam') as ok`)
    expect([ok.ok, missing.ok]).toEqual([true, false])
  })
})

describe("profile photos", () => {
  it("only accepts photos from the owner's own avatars folder", async () => {
    const own = `https://x.supabase.co/storage/v1/object/public/avatars/${OTHER}/avatar.webp?v=1`
    const foreign = `https://x.supabase.co/storage/v1/object/public/avatars/${MAYA}/avatar.webp`
    const [row] = await as<{ avatar_url: string }>(OTHER, `update public.profiles set avatar_url = $1 where id = $2 returning avatar_url`, [own, OTHER])
    expect(row.avatar_url).toBe(own)
    await expect(as(OTHER, `update public.profiles set avatar_url = $1 where id = $2`, [foreign, OTHER])).rejects.toThrow(/uploaded to Porch/)
    await expect(as(OTHER, `update public.profiles set avatar_url = 'https://evil.example/pixel.gif' where id = $1`, [OTHER])).rejects.toThrow(/uploaded to Porch/)
    await as(OTHER, `update public.profiles set avatar_url = null where id = $1`, [OTHER])
  })

  // Known gap: the trigger cannot know the storage host, so it accepts any address that contains the folder.
  // getPublicPage() (ownAvatarUrl) is what keeps such an address off the public page.
  it("cannot tell another site from our storage, which is why public pages check the host", async () => {
    const elsewhere = `https://evil.example/pixel.gif?/storage/v1/object/public/avatars/${OTHER}/x`
    const [row] = await as<{ avatar_url: string }>(OTHER, `update public.profiles set avatar_url = $1 where id = $2 returning avatar_url`, [elsewhere, OTHER])
    expect(row.avatar_url).toBe(elsewhere)
    await as(OTHER, `update public.profiles set avatar_url = null where id = $1`, [OTHER])
  })
})

describe("demo account", () => {
  it("cannot be changed by whoever is logged in as the demo", async () => {
    await admin(`update public.profiles set is_demo = true where id = $1`, [MAYA])
    await expect(as(MAYA, `update public.profiles set bio = 'defaced' where id = $1`, [MAYA])).rejects.toThrow(/read-only/)
    await expect(as(MAYA, `insert into public.links (title, url) values ('spam', 'https://spam.example')`)).rejects.toThrow(/read-only/)
    await expect(as(MAYA, `delete from public.links where user_id = $1`, [MAYA])).rejects.toThrow(/read-only/)
    await expect(as(MAYA, `update public.profiles set is_demo = false where id = $1`, [MAYA])).rejects.toThrow(/read-only|permission denied/)
  })

  it("cannot upload files either, while everyone else keeps their own avatars folder", async () => {
    const upload = (user: string) => as(user, `insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${user}/avatar.webp`])
    await expect(upload(MAYA)).rejects.toThrow(/row-level security/)
    await upload(OTHER)
    await expect(as(OTHER, `insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${MAYA}/avatar.webp`])).rejects.toThrow(/row-level security/)
  })

  it("can still be written by the service role (seed script, webhook)", async () => {
    await admin(`update public.profiles set bio = 'seeded' where id = $1`, [MAYA])
    await admin(`update public.profiles set is_demo = false where id = $1`, [MAYA])
  })
})

describe("usernames", () => {
  it("knows which names are free", async () => {
    const [row] = await as<{ taken: boolean; free: boolean; reserved: boolean; themes: boolean }>(
      null,
      `select public.username_available('maya') as taken, public.username_available('someone') as free, public.username_available('dashboard') as reserved, public.username_available('themes') as themes`
    )
    expect(row).toEqual({ taken: false, free: true, reserved: false, themes: false })
  })
})
