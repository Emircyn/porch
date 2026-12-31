import type { PublicLink, SocialLink } from "@/lib/demo-profile"
import { FREE_LINK_LIMIT } from "@/lib/plans"
import { themes } from "@/lib/themes"

import type { Database, Statement } from "./client"

/** What visitors can reach without signing in: read a page, count a click, report a page. */

export type PublicPage = {
  username: string
  displayName: string
  bio: string
  avatarUrl: string | null
  socials: SocialLink[]
  themeId: string
  links: PublicLink[]
}

type PageRow = Omit<PublicPage, "socials" | "links"> & { socials: string; plan: string }

/**
 * Everything a public page needs in one round trip. Free plans show the first 5 enabled links and a free theme,
 * which is also what a lapsed Pro page falls back to.
 */
export async function publicPage(db: Database, username: string): Promise<PublicPage | null> {
  const name = username.toLowerCase()
  const statements: Statement[] = [
    db
      .prepare(
        `select username, display_name as displayName, bio, avatar_url as avatarUrl, socials, theme_id as themeId, plan
         from profiles where username = ?`
      )
      .bind(name),
    db
      .prepare(
        `select l.id, l.title, l.url, l.layout from links l join profiles p on p.id = l.user_id
         where p.username = ? and l.enabled = 1 order by l.position, l.created_at`
      )
      .bind(name),
  ]
  const [pages, links] = await db.batch<unknown>(statements)
  const row = pages.results[0] as PageRow | undefined
  if (!row) return null
  const { plan, socials, ...page } = row
  const pro = plan === "pro"
  return {
    ...page,
    socials: JSON.parse(socials),
    themeId: !pro && themes.find((theme) => theme.id === page.themeId)?.pro ? themes[0].id : page.themeId,
    links: (links.results as PublicLink[]).slice(0, pro ? undefined : FREE_LINK_LIMIT),
  }
}

/** Counts a click on an enabled link. No cookies, no IP stored. */
export async function recordClick(
  db: Database,
  linkId: string,
  { referrerHost, country }: { referrerHost?: string; country?: string } = {}
) {
  const { meta } = await db
    .prepare(
      `insert into clicks (link_id, user_id, created_at, referrer_host, country)
       select id, user_id, ?, ?, ? from links where id = ? and enabled = 1`
    )
    .bind(new Date().toISOString(), referrerHost?.slice(0, 255) || null, country?.toUpperCase().slice(0, 2) || null, linkId)
    .run()
  return meta.changes > 0
}

/** Stores a visitor's report. Returns false when there is no such page. */
export async function reportPage(db: Database, username: string, reason: string, details?: string) {
  const { meta } = await db
    .prepare("insert into reports (profile_id, reason, details, created_at) select id, ?, ?, ? from profiles where username = ?")
    .bind(reason, details?.slice(0, 500).trim() || null, new Date().toISOString(), username.toLowerCase())
    .run()
  return meta.changes > 0
}
