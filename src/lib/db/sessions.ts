import type { Database } from "./client"

const DAY = 86_400_000

/** A session lasts this long after the last visit… */
export const SESSION_DAYS = 30
/** …but is only written again once this much of it has passed, so most requests are a single read. */
const RENEW_AFTER_DAYS = 1

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Starts a session and returns the token for the cookie. The database only ever sees its hash. */
export async function createSession(db: Database, userId: string, now = Date.now()) {
  const random = crypto.getRandomValues(new Uint8Array(32))
  const token = btoa(String.fromCharCode(...random)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "")
  await db.batch([
    db
      .prepare("insert into sessions (token_hash, user_id, created_at, expires_at) values (?, ?, ?, ?)")
      .bind(await hashToken(token), userId, new Date(now).toISOString(), new Date(now + SESSION_DAYS * DAY).toISOString()),
    // No cron job: whoever signs in sweeps out what has expired.
    db.prepare("delete from sessions where expires_at <= ?").bind(new Date(now).toISOString()),
  ])
  return token
}

/** Who a token belongs to; null when it is unknown or expired. */
export async function readSession(db: Database, token: string, now = Date.now()) {
  const row = await db
    .prepare("select user_id as userId, expires_at as expiresAt from sessions where token_hash = ? and expires_at > ?")
    .bind(await hashToken(token), new Date(now).toISOString())
    .first<{ userId: string; expiresAt: string }>()
  if (!row) return null
  return { userId: row.userId, stale: Date.parse(row.expiresAt) - now < (SESSION_DAYS - RENEW_AFTER_DAYS) * DAY }
}

/** Gives a live session its full lifetime again. */
export async function renewSession(db: Database, token: string, now = Date.now()) {
  await db
    .prepare("update sessions set expires_at = ? where token_hash = ? and expires_at > ?")
    .bind(new Date(now + SESSION_DAYS * DAY).toISOString(), await hashToken(token), new Date(now).toISOString())
    .run()
}

export async function deleteSession(db: Database, token: string) {
  await db.prepare("delete from sessions where token_hash = ?").bind(await hashToken(token)).run()
}
