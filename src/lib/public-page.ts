import "server-only"

import { cache } from "react"

import type { PublicProfile } from "@/lib/demo-profile"
import { getDb } from "@/lib/db/client"
import { publicPage } from "@/lib/db/public"
import { getTheme } from "@/lib/themes"

/**
 * A profile photo is only shown when it is one of our own uploads or one of the bundled demo images. Uploads are the
 * only way to set the address (src/lib/db/avatars.ts), so this is a second lock: whatever ends up in that column,
 * a public page never loads a picture from another site.
 */
export function ownAvatarUrl(url: string | null | undefined): string | null {
  return url && /^\/(demo\/[\w-]+\.svg|api\/avatars\/[0-9a-f-]{36}\?v=\d+)$/.test(url) ? url : null
}

/** One database round trip per page (publicPage() does the plan rules), shared by metadata and the page. */
export const getPublicPage = cache(async (username: string) => {
  const page = await publicPage(getDb(), username)
  if (!page) return null
  const { links, ...raw } = page
  const profile: PublicProfile = { ...raw, avatarUrl: ownAvatarUrl(raw.avatarUrl), themeId: getTheme(raw.themeId).id }
  return { profile, links }
})
