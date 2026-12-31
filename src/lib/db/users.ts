import { usernameSchema } from "@/lib/usernames"

import { onConflict, RuleError, type Database } from "./client"

type NewUser = {
  email: string
  passwordHash?: string
  username?: string
  displayName?: string
  github?: { id: number; username: string }
}

/** Creates the account and its profile together. Returns the new user's id. */
export async function createUser(db: Database, user: NewUser) {
  const username = user.username === undefined ? null : usernameSchema.safeParse(user.username)
  if (username?.success === false) throw new RuleError("username_invalid")
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  try {
    await db.batch([
      db
        .prepare("insert into users (id, email, password_hash, github_id, github_username, created_at) values (?, ?, ?, ?, ?, ?)")
        .bind(id, user.email.toLowerCase(), user.passwordHash ?? null, user.github?.id ?? null, user.github?.username ?? null, now),
      db
        .prepare("insert into profiles (id, username, display_name, created_at, updated_at) values (?, ?, ?, ?, ?)")
        .bind(id, username?.data ?? null, [...(user.displayName ?? "")].slice(0, 60).join(""), now, now),
    ])
  } catch (error) {
    onConflict(error, { "users.email": "email_taken", "profiles.username": "username_taken" })
  }
  return id
}

export function findPasswordHash(db: Database, email: string) {
  return db
    .prepare("select id, password_hash as hash from users where email = ?")
    .bind(email.toLowerCase())
    .first<{ id: string; hash: string | null }>()
}

export async function setPasswordHash(db: Database, userId: string, hash: string) {
  await db.prepare("update users set password_hash = ? where id = ?").bind(hash, userId).run()
}

/**
 * The account behind a GitHub sign-in, created on the first one. An existing account with the same e-mail is never
 * joined automatically: sign-up doesn't verify addresses, so its password may belong to someone else, who would
 * then share the account. That case throws email_taken.
 */
export async function findOrCreateGitHubUser(
  db: Database,
  github: { id: number; username: string; name: string | null; email: string }
) {
  const known = await db.prepare("select id from users where github_id = ?").bind(github.id).first<{ id: string }>()
  if (known) return known.id
  return createUser(db, {
    email: github.email,
    displayName: github.name ?? "",
    github: { id: github.id, username: github.username },
  })
}

/** The demo account's id, or null when it has not been seeded. */
export async function findDemoUser(db: Database) {
  const row = await db.prepare("select id from profiles where is_demo = 1").first<{ id: string }>()
  return row?.id ?? null
}
