import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { sameState } from "@/lib/auth/github"
import { clientKey } from "@/lib/auth/limits"
import { hashPassword, verifyPassword } from "@/lib/auth/password"
import type { Database } from "@/lib/db/client"
import { allowAttempt } from "@/lib/db/rate-limit"
import { createSession, deleteSession, readSession, renewSession, SESSION_DAYS } from "@/lib/db/sessions"
import { createUser, findDemoUser, findOrCreateGitHubUser, findPasswordHash } from "@/lib/db/users"

import { createTestDb } from "./support/d1"

const DAY = 86_400_000
let db: Database
let dispose: () => Promise<void>

beforeAll(async () => {
  ;({ db, dispose } = await createTestDb())
})
afterAll(() => dispose())
beforeEach(async () => {
  await db.batch([db.prepare("delete from users"), db.prepare("delete from rate_limits")])
})

describe("passwords", () => {
  it("accepts the right one only, and salts every hash", () => {
    const hash = hashPassword("correct horse")
    expect(hash).toMatch(/^scrypt\$4096\$8\$1\$/)
    expect(hash).not.toBe(hashPassword("correct horse"))
    expect(verifyPassword("correct horse", hash)).toEqual({ ok: true, outdated: false })
    expect(verifyPassword("Correct horse", hash).ok).toBe(false)
  })

  it("keeps old hashes working after the parameters change, and says so", () => {
    expect(verifyPassword("correct horse", hashPassword("correct horse", { N: 1024, r: 8, p: 1 }))).toEqual({ ok: true, outdated: true })
  })

  it("does the same work and says no when there is no account or no password", () => {
    expect(verifyPassword("anything", null).ok).toBe(false)
    expect(verifyPassword("", undefined).ok).toBe(false)
  })
})

describe("sessions", () => {
  it("live until they expire, and only their hash is stored", async () => {
    const user = await createUser(db, { email: "maya@example.com" })
    const now = Date.now()
    const token = await createSession(db, user, now)
    expect(await readSession(db, token, now)).toEqual({ userId: user, stale: false })
    expect(await readSession(db, `${token}x`, now)).toBeNull()
    expect(await readSession(db, token, now + SESSION_DAYS * DAY)).toBeNull()

    const { results } = await db.prepare("select * from sessions").all()
    expect(JSON.stringify(results)).not.toContain(token)
  })

  it("slide forward with use, but an expired one cannot be revived", async () => {
    const user = await createUser(db, { email: "maya@example.com" })
    const start = Date.now()
    const token = await createSession(db, user, start)
    const later = start + 20 * DAY
    expect((await readSession(db, token, later))?.stale).toBe(true)
    await renewSession(db, token, later)
    expect(await readSession(db, token, start + 45 * DAY)).toEqual({ userId: user, stale: true })

    await renewSession(db, token, start + 60 * DAY)
    expect(await readSession(db, token, start + 60 * DAY)).toBeNull()
  })

  it("end at sign-out, and expired ones are swept when someone signs in", async () => {
    const user = await createUser(db, { email: "maya@example.com" })
    const [phone, laptop] = [await createSession(db, user), await createSession(db, user)]
    await deleteSession(db, phone)
    expect(await readSession(db, phone)).toBeNull()
    expect(await readSession(db, laptop)).not.toBeNull()

    await createSession(db, user, Date.now() + 31 * DAY)
    expect((await db.prepare("select * from sessions").all()).results).toHaveLength(1)
  })
})

describe("rate limits", () => {
  it("count per key and open again when the window closes", async () => {
    const now = Date.now()
    const limit = { key: "sign-in:1.2.3.4", max: 2, minutes: 15 }
    const attempts = []
    for (let i = 0; i < 3; i++) attempts.push(await allowAttempt(db, [limit], now))
    expect(attempts).toEqual([true, true, false])
    expect(await allowAttempt(db, [{ ...limit, key: "sign-in:5.6.7.8" }], now)).toBe(true)
    expect(await allowAttempt(db, [{ ...limit, key: "fresh" }, limit], now)).toBe(false)
    expect(await allowAttempt(db, [limit], now + 15 * 60_000)).toBe(true)
  })

  it("treat an IPv6 network as one visitor", () => {
    expect(clientKey("203.0.113.9")).toBe("203.0.113.9")
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe(clientKey("2001:db8:1:2:bbbb:c:d:e"))
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0")
    expect(clientKey("2001:db8:1:3::1")).not.toBe(clientKey("2001:db8:1:2::1"))
  })
})

describe("GitHub sign-in", () => {
  const github = { id: 42, username: "Maya-Codes", name: "Maya", email: "maya@example.com" }

  it("creates the account once and finds it again, even after the e-mail changes", async () => {
    const id = await findOrCreateGitHubUser(db, github)
    expect(await findOrCreateGitHubUser(db, { ...github, email: "new@example.com" })).toBe(id)
    expect(await findPasswordHash(db, "maya@example.com")).toEqual({ id, hash: null })
  })

  it("never joins an account that signed up with the same e-mail and a password", async () => {
    await createUser(db, { email: "maya@example.com", passwordHash: hashPassword("someone else's") })
    await expect(findOrCreateGitHubUser(db, github)).rejects.toMatchObject({ rule: "email_taken" })
  })

  it("only accepts the state this browser was sent away with", () => {
    expect(sameState("abc", "abc")).toBe(true)
    expect(sameState("abc", "abd")).toBe(false)
    expect(sameState("", "")).toBe(false)
  })
})

describe("the demo", () => {
  it("is found by its flag, and only when seeded", async () => {
    expect(await findDemoUser(db)).toBeNull()
    const id = await createUser(db, { email: "demo@example.com", username: "mayamakes" })
    await db.prepare("update profiles set is_demo = 1 where id = ?").bind(id).run()
    expect(await findDemoUser(db)).toBe(id)
  })
})
