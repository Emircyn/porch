import type { EditorLink } from "@/lib/demo-profile"
import { FREE_LINK_LIMIT } from "@/lib/plans"

import { isDemo, RuleError, type Database } from "./client"

/** Every write below names the owner in its WHERE clause, so someone else's link is simply not found. */
const notDemo = "not exists (select 1 from profiles where id = user_id and is_demo = 1)"

export async function getLinks(db: Database, userId: string): Promise<EditorLink[]> {
  const { results } = await db
    .prepare("select id, title, url, layout, enabled from links where user_id = ? order by position, created_at")
    .bind(userId)
    .all<Omit<EditorLink, "enabled"> & { enabled: number }>()
  return results.map((link) => ({ ...link, enabled: link.enabled === 1 }))
}

type NewLink = { id: string; title: string; url: string; layout: string; enabled?: boolean; position?: number }

/**
 * Adds a link, on top of the list unless a position is given. The free plan's limit is part of the insert, so two
 * parallel requests cannot both slip under it.
 */
export async function addLink(db: Database, userId: string, link: NewLink) {
  const { meta } = await db
    .prepare(
      `insert into links (id, user_id, title, url, layout, enabled, position, created_at)
       select ?1, p.id, ?2, ?3, ?4, ?5,
         coalesce(?6, (select min(position) from links where user_id = p.id) - 1, 0), ?7
       from profiles p
       where p.id = ?8 and p.is_demo = 0
         and (p.plan = 'pro' or (select count(*) from links where user_id = p.id) < ${FREE_LINK_LIMIT})`
    )
    .bind(
      link.id,
      link.title,
      link.url,
      link.layout,
      (link.enabled ?? true) ? 1 : 0,
      link.position ?? null,
      new Date().toISOString(),
      userId
    )
    .run()
  if (meta.changes === 0) throw new RuleError((await isDemo(db, userId)) ? "demo" : "link_limit")
}

export type LinkPatch = { title?: string; url?: string; layout?: string; enabled?: boolean }

/** Returns false when the user has no such link. */
export async function updateLink(db: Database, userId: string, id: string, patch: LinkPatch) {
  const { meta } = await db
    .prepare(
      `update links set title = coalesce(?1, title), url = coalesce(?2, url), layout = coalesce(?3, layout),
         enabled = coalesce(?4, enabled)
       where id = ?5 and user_id = ?6 and ${notDemo}`
    )
    .bind(
      patch.title ?? null,
      patch.url ?? null,
      patch.layout ?? null,
      patch.enabled === undefined ? null : patch.enabled ? 1 : 0,
      id,
      userId
    )
    .run()
  return changed(db, userId, meta.changes)
}

/** Deletes the link and, with it, its clicks. Returns false when the user has no such link. */
export async function deleteLink(db: Database, userId: string, id: string) {
  const { meta } = await db.prepare(`delete from links where id = ? and user_id = ? and ${notDemo}`).bind(id, userId).run()
  return changed(db, userId, meta.changes)
}

/** Saves a drag-and-drop order in one statement. Ids that are not the user's own are ignored. */
export async function reorderLinks(db: Database, userId: string, ids: string[]) {
  const { meta } = await db
    .prepare(
      `update links set position = wanted.key + 1 from json_each(?) as wanted
       where links.id = wanted.value and links.user_id = ? and ${notDemo}`
    )
    .bind(JSON.stringify(ids), userId)
    .run()
  return changed(db, userId, meta.changes)
}

async function changed(db: Database, userId: string, changes: number) {
  if (changes === 0 && (await isDemo(db, userId))) throw new RuleError("demo")
  return changes > 0
}
