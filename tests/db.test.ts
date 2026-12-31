import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { avatarUrl, getAvatar, isWebp, MAX_AVATAR_BYTES, removeAvatar, saveAvatar } from "@/lib/db/avatars"
import { saveBilling, setStripeCustomer } from "@/lib/db/billing"
import type { Database } from "@/lib/db/client"
import { addLink, deleteLink, getLinks, reorderLinks, updateLink } from "@/lib/db/links"
import { getAccount, saveNameAndBio, saveSocials, setTheme, setUsername, usernameAvailable } from "@/lib/db/profiles"
import { publicPage, recordClick, reportPage } from "@/lib/db/public"
import { getClickStats } from "@/lib/db/stats"
import { createUser } from "@/lib/db/users"
import { ownAvatarUrl } from "@/lib/public-page"

import { createTestDb } from "./support/d1"

// The data layer on a real D1 with the real migrations: these are the rules the money path and privacy depend on.
let db: Database
let dispose: () => Promise<void>
let maya: string
let other: string

const link = (n: number | string, extra: object = {}) => ({
  id: crypto.randomUUID(),
  title: `Link ${n}`,
  url: `https://example.com/${n}`,
  layout: "classic",
  ...extra,
})
const setPlan = (id: string, plan: string) => db.prepare("update profiles set plan = ? where id = ?").bind(plan, id).run()
const makeDemo = (id: string) => db.prepare("update profiles set is_demo = 1 where id = ?").bind(id).run()
const count = async (table: string) => (await db.prepare(`select count(*) as n from ${table}`).first<{ n: number }>())!.n
const profileOf = async (id: string) => (await getAccount(db, id))!.profile

beforeAll(async () => {
  ;({ db, dispose } = await createTestDb())
})
afterAll(() => dispose())

beforeEach(async () => {
  await db.prepare("delete from users").run() // everything else goes with them
  maya = await createUser(db, { email: "Maya@Example.com", username: "Maya", displayName: "Maya Okafor" })
  other = await createUser(db, { email: "other@example.com" })
})

describe("sign-up", () => {
  it("creates a profile with the chosen name, lower-cased, on the free plan", async () => {
    const account = await getAccount(db, maya)
    expect(account).toMatchObject({
      email: "maya@example.com",
      profile: { username: "maya", plan: "free", display_name: "Maya Okafor", theme_id: "vercel", socials: [], is_demo: false },
    })
  })

  it("refuses a taken name or e-mail, whatever the case, and leaves nothing behind", async () => {
    await expect(createUser(db, { email: "new@example.com", username: "MAYA" })).rejects.toMatchObject({ rule: "username_taken" })
    await expect(createUser(db, { email: "MAYA@example.com", username: "fresh" })).rejects.toMatchObject({ rule: "email_taken" })
    expect([await count("users"), await count("profiles")]).toEqual([2, 2])
  })
})

describe("usernames", () => {
  it("knows which names are free", async () => {
    const names = ["maya", "MAYA", "someone", "dashboard", "themes", "ab", "has space"]
    expect(await Promise.all(names.map((name) => usernameAvailable(db, name)))).toEqual([false, false, true, false, false, false, false])
    expect(await usernameAvailable(db, "maya", maya)).toBe(true)
    expect(await usernameAvailable(db, "maya", other)).toBe(false)
  })

  it("lets people pick a free name only", async () => {
    await expect(setUsername(db, other, "Maya")).rejects.toMatchObject({ rule: "username_taken" })
    await expect(setUsername(db, other, "admin")).rejects.toMatchObject({ rule: "username_invalid" })
    await setUsername(db, other, "Someone.Else")
    expect((await profileOf(other)).username).toBe("someone.else")
  })
})

describe("free plan limits", () => {
  it("allows five links and refuses the sixth, also when they arrive at once", async () => {
    const results = await Promise.allSettled([1, 2, 3, 4, 5, 6, 7].map((n) => addLink(db, maya, link(n))))
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(5)
    await expect(addLink(db, maya, link(8))).rejects.toMatchObject({ rule: "link_limit" })
    expect(await getLinks(db, maya)).toHaveLength(5)
  })

  it("refuses Pro themes and keeps analytics for Pro", async () => {
    await expect(setTheme(db, maya, "cyberpunk")).rejects.toMatchObject({ rule: "pro_theme" })
    await expect(setTheme(db, maya, "no-such-theme")).rejects.toThrow(/Unknown theme/)
    await setTheme(db, maya, "caffeine")
    expect((await profileOf(maya)).theme_id).toBe("caffeine")
    await expect(getClickStats(db, maya)).rejects.toMatchObject({ rule: "pro_required" })
  })
})

describe("pro plan", () => {
  const update = {
    plan: "pro" as const,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_1",
    subscription_status: "active",
    current_period_end: "2027-01-31T00:00:00.000Z",
    cancel_at_period_end: true,
  }

  it("is set by billing, matched on the Stripe customer first and the user id second", async () => {
    expect(await saveBilling(db, update, null)).toBeNull()
    expect(await saveBilling(db, update, maya)).toEqual({ username: "maya" })
    // Once the customer is known, the user id in an event no longer decides whose plan changes.
    expect(await saveBilling(db, { ...update, plan: "free" }, other)).toEqual({ username: "maya" })
    expect(await profileOf(maya)).toMatchObject({ plan: "free", cancel_at_period_end: true, current_period_end: update.current_period_end })
    expect(await profileOf(other)).toMatchObject({ plan: "free", stripe_customer_id: null })
    await setStripeCustomer(db, other, "cus_2")
    expect((await profileOf(other)).stripe_customer_id).toBe("cus_2")
  })

  it("lifts the limits, and falls back without deleting anything when it lapses", async () => {
    await setPlan(maya, "pro")
    for (let n = 1; n <= 6; n++) await addLink(db, maya, link(n))
    await setTheme(db, maya, "cyberpunk")
    expect(await publicPage(db, "maya")).toMatchObject({ themeId: "cyberpunk", links: { length: 6 } })

    await setPlan(maya, "free")
    const page = await publicPage(db, "MAYA")
    expect(page).toMatchObject({ themeId: "vercel", links: { length: 5 } })
    expect(await getLinks(db, maya)).toHaveLength(6)
    await setTheme(db, maya, "cyberpunk") // saving the theme they already had is not a change
  })
})

describe("links", () => {
  it("puts new links on top, edits, reorders and restores them", async () => {
    const [a, b, c] = [link("a"), link("b"), link("c")]
    for (const each of [a, b, c]) await addLink(db, maya, each)
    const titles = async () => (await getLinks(db, maya)).map(({ title }) => title)
    expect(await titles()).toEqual(["Link c", "Link b", "Link a"])

    await updateLink(db, maya, b.id, { title: "Bee", enabled: false })
    expect((await getLinks(db, maya))[1]).toEqual({ ...b, title: "Bee", enabled: false })

    await reorderLinks(db, maya, [a.id, crypto.randomUUID(), c.id, b.id])
    expect(await titles()).toEqual(["Link a", "Link c", "Bee"])

    expect(await deleteLink(db, maya, a.id)).toBe(true)
    await addLink(db, maya, { ...a, position: 0, enabled: false })
    expect((await getLinks(db, maya))[0]).toEqual({ ...a, enabled: false })
  })

  it("refuses addresses that aren't web pages", async () => {
    for (const url of ["javascript:alert(1)", "https://", "https://a b"]) {
      await expect(addLink(db, maya, link("x", { url }))).rejects.toThrow(/CHECK/)
    }
  })
})

describe("ownership", () => {
  it("keeps each user's links to themselves", async () => {
    const [a, b] = [link("a"), link("b")]
    await addLink(db, maya, a)
    await addLink(db, maya, b)
    const before = await getLinks(db, maya)

    expect(await getLinks(db, other)).toEqual([])
    expect(await updateLink(db, other, a.id, { title: "hacked", url: "https://evil.example" })).toBe(false)
    expect(await deleteLink(db, other, a.id)).toBe(false)
    expect(await reorderLinks(db, other, [a.id, b.id])).toBe(false)
    await expect(addLink(db, other, { ...link("mine"), id: a.id })).rejects.toThrow() // no overwriting by id either
    expect(await getLinks(db, maya)).toEqual(before)
  })

  it("changes only the caller's profile", async () => {
    await saveNameAndBio(db, other, { displayName: "Someone", bio: "Hi" })
    await saveSocials(db, other, [{ platform: "github", url: "https://github.com/x" }])
    expect(await profileOf(maya)).toMatchObject({ display_name: "Maya Okafor", bio: "", socials: [] })
    expect(await profileOf(other)).toMatchObject({ display_name: "Someone", bio: "Hi", socials: [{ platform: "github" }] })
  })
})

describe("visitors", () => {
  it("see enabled links and nothing private", async () => {
    await addLink(db, maya, link("shown"))
    await addLink(db, maya, link("hidden", { enabled: false }))
    const page = await publicPage(db, "maya")
    expect(page!.links.map(({ title }) => title)).toEqual(["Link shown"])
    expect(Object.keys(page!).sort()).toEqual(["avatarUrl", "bio", "displayName", "links", "socials", "themeId", "username"])
    expect(await publicPage(db, "nobody")).toBeNull()
  })

  it("are counted on enabled links only, without storing who clicked", async () => {
    const target = link("a")
    await addLink(db, maya, target)
    expect(await recordClick(db, target.id, { referrerHost: "instagram.com", country: "tr" })).toBe(true)
    await updateLink(db, maya, target.id, { enabled: false })
    expect(await recordClick(db, target.id)).toBe(false)
    expect(await recordClick(db, crypto.randomUUID())).toBe(false)
    const { results } = await db.prepare("select * from clicks").all<Record<string, unknown>>()
    expect(results).toEqual([
      { id: expect.any(Number), link_id: target.id, user_id: maya, created_at: expect.any(String), referrer_host: "instagram.com", country: "TR" },
    ])
  })

  it("can report existing pages only", async () => {
    expect(await reportPage(db, "MAYA", "spam", "  looks odd ")).toBe(true)
    expect(await reportPage(db, "nobody", "spam")).toBe(false)
    await expect(reportPage(db, "maya", "boring")).rejects.toThrow(/CHECK/)
    expect(await db.prepare("select profile_id, reason, details from reports").all()).toMatchObject({
      results: [{ profile_id: maya, reason: "spam", details: "looks odd" }],
    })
  })
})

describe("click stats", () => {
  it("covers the last 30 days per day, link, source and country, for the owner's page only", async () => {
    const now = Date.parse("2026-12-31T12:00:00.000Z")
    const [a, b] = [link("a"), link("b")]
    await setPlan(maya, "pro")
    await setPlan(other, "pro")
    await addLink(db, maya, a)
    await addLink(db, maya, b)
    const theirs = link("theirs")
    await addLink(db, other, theirs)
    const click = (id: string, user: string, at: string, host: string | null, country: string | null) =>
      db
        .prepare("insert into clicks (link_id, user_id, created_at, referrer_host, country) values (?, ?, ?, ?, ?)")
        .bind(id, user, at, host, country)
    await db.batch([
      click(a.id, maya, "2026-12-31T00:00:00.000Z", "instagram.com", "TR"),
      click(a.id, maya, "2026-12-30T23:59:59.999Z", "instagram.com", "PT"),
      click(b.id, maya, "2026-12-02T00:00:00.000Z", null, "TR"), // the first of the 30 days
      click(b.id, maya, "2026-12-01T23:59:59.999Z", "too-old.example", "US"),
      click(theirs.id, other, "2026-12-31T01:00:00.000Z", "other.example", "DE"),
    ])

    const stats = await getClickStats(db, maya, 30, now)
    expect(stats.total).toBe(3)
    expect(stats.daily).toHaveLength(30)
    expect(stats.daily[0]).toEqual({ day: "2026-12-02", clicks: 1 })
    expect(stats.daily.slice(-2)).toEqual([{ day: "2026-12-30", clicks: 1 }, { day: "2026-12-31", clicks: 1 }])
    expect(stats.perLink).toEqual([{ linkId: a.id, clicks: 2 }, { linkId: b.id, clicks: 1 }])
    expect(stats.referrers).toEqual([{ host: "instagram.com", clicks: 2 }, { host: null, clicks: 1 }])
    expect(stats.countries).toEqual([{ code: "TR", clicks: 2 }, { code: "PT", clicks: 1 }])
  })
})

const webp = (size = 64) => {
  const bytes = new Uint8Array(size).fill(7)
  bytes.set(new TextEncoder().encode("RIFF"), 0)
  bytes.set(new TextEncoder().encode("WEBP"), 8)
  return bytes
}

describe("profile photos", () => {
  it("stores one photo per person and points their profile at it", async () => {
    const url = await saveAvatar(db, maya, webp(), 1)
    expect(url).toBe(avatarUrl(maya, 1))
    expect(ownAvatarUrl(url)).toBe(url)
    expect((await profileOf(maya)).avatar_url).toBe(url)

    // The largest photo we accept has to fit in a D1 row.
    await saveAvatar(db, maya, webp(MAX_AVATAR_BYTES), 2)
    expect(await getAvatar(db, maya)).toEqual({ data: webp(MAX_AVATAR_BYTES), version: 2 })
    expect(await count("avatars")).toBe(1)
    expect(await getAvatar(db, other)).toBeNull()

    await removeAvatar(db, maya)
    expect([await getAvatar(db, maya), (await profileOf(maya)).avatar_url]).toEqual([null, null])
  })

  it("only accepts WebP files of a sensible size", async () => {
    expect(isWebp(new TextEncoder().encode("<svg onload=alert(1)></svg>"))).toBe(false)
    await expect(saveAvatar(db, maya, new TextEncoder().encode("<html>not a photo</html>"))).rejects.toThrow(/WebP/)
    await expect(saveAvatar(db, maya, webp(MAX_AVATAR_BYTES + 1))).rejects.toThrow(/WebP/)
    expect(await count("avatars")).toBe(0)
  })
})

describe("demo account", () => {
  it("cannot be changed by whoever is logged in as the demo", async () => {
    const existing = link("a")
    await addLink(db, maya, existing)
    await makeDemo(maya)
    const before = [await profileOf(maya), await getLinks(db, maya)]

    const attempts = [
      saveNameAndBio(db, maya, { displayName: "", bio: "defaced" }),
      saveSocials(db, maya, []),
      setUsername(db, maya, "defaced"),
      setTheme(db, maya, "caffeine"),
      addLink(db, maya, link("spam")),
      updateLink(db, maya, existing.id, { title: "spam" }),
      deleteLink(db, maya, existing.id),
      reorderLinks(db, maya, [existing.id]),
      saveAvatar(db, maya, webp()),
      removeAvatar(db, maya),
    ]
    for (const result of await Promise.allSettled(attempts)) {
      expect(result).toMatchObject({ status: "rejected", reason: { rule: "demo" } })
    }
    expect([await profileOf(maya), await getLinks(db, maya)]).toEqual(before)
    expect(await count("avatars")).toBe(0)
  })
})
