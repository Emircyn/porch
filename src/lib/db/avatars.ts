import { RuleError, type Database } from "./client"

export const MAX_AVATAR_BYTES = 512 * 1024

/** The first bytes of a WebP file. The browser's word for the type is not enough: we serve these bytes ourselves. */
export function isWebp(bytes: Uint8Array) {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  return bytes.length > 12 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP"
}

export const avatarUrl = (userId: string, version: number) => `/api/avatars/${userId}?v=${version}`

/** Stores the user's photo and points their profile at it, both or neither. Returns the photo's address. */
export async function saveAvatar(db: Database, userId: string, bytes: Uint8Array, version = Date.now()) {
  if (!isWebp(bytes) || bytes.length > MAX_AVATAR_BYTES) throw new Error("Not a WebP photo of an acceptable size")
  const url = avatarUrl(userId, version)
  const [, profile] = await db.batch([
    db
      .prepare(
        `insert into avatars (user_id, data, version) select id, ?, ? from profiles where id = ? and is_demo = 0
         on conflict (user_id) do update set data = excluded.data, version = excluded.version`
      )
      .bind(new Uint8Array(bytes).buffer, version, userId),
    db
      .prepare("update profiles set avatar_url = ?, updated_at = ? where id = ? and is_demo = 0")
      .bind(url, new Date().toISOString(), userId),
  ])
  if (profile.meta.changes === 0) throw new RuleError("demo")
  return url
}

export async function removeAvatar(db: Database, userId: string) {
  const [, profile] = await db.batch([
    db.prepare("delete from avatars where user_id = (select id from profiles where id = ? and is_demo = 0)").bind(userId),
    db
      .prepare("update profiles set avatar_url = null, updated_at = ? where id = ? and is_demo = 0")
      .bind(new Date().toISOString(), userId),
  ])
  if (profile.meta.changes === 0) throw new RuleError("demo")
}

export async function getAvatar(db: Database, userId: string) {
  const row = await db
    .prepare("select data, version from avatars where user_id = ?")
    .bind(userId)
    .first<{ data: number[]; version: number }>() // D1 hands blobs back as a plain array of bytes
  return row && { data: new Uint8Array(row.data), version: row.version }
}
