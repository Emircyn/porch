"use server"

import { revalidatePath } from "next/cache"
import * as z from "zod/mini"

import * as avatars from "@/lib/db/avatars"
import { getDb, RuleError, type Database } from "@/lib/db/client"
import * as links from "@/lib/db/links"
import * as profiles from "@/lib/db/profiles"
import { platforms } from "@/lib/platforms"
import { getCurrentProfile } from "@/lib/profile"
import { themes } from "@/lib/themes"

export type ActionResult = { error?: string }

const themeIds = themes.map((theme) => theme.id) as [string, ...string[]]
const linkFields = z.object({
  title: z.string().check(z.trim(), z.minLength(1), z.maxLength(80)),
  url: z.url({ protocol: /^https?$/ }).check(z.maxLength(2048)),
  layout: z.enum(["classic", "featured"]),
  enabled: z.boolean(),
})

const refusals: Partial<Record<RuleError["rule"], string>> = {
  demo: "The demo account is read-only. Sign up to make your own page.",
  link_limit: "The free plan has room for 5 links. Upgrade to Pro for more.",
  pro_theme: "That theme comes with Pro.",
}

/**
 * Runs a change as the signed-in user, then refreshes their cached public page. The user id comes from the session
 * here and nowhere else; the data layer refuses whatever that user may not do.
 */
async function run(change: (db: Database, userId: string) => Promise<unknown>): Promise<ActionResult> {
  const { profile } = await getCurrentProfile()
  try {
    await change(getDb(), profile.id)
  } catch (error) {
    const refusal = error instanceof RuleError ? refusals[error.rule] : undefined
    if (!refusal) console.error("saving a change failed", error)
    return { error: refusal ?? "Couldn't save that change. Try again." }
  }
  if (profile.username) revalidatePath(`/${profile.username}`)
  return {}
}

export async function saveProfile(input: { displayName: string; bio: string }): Promise<ActionResult> {
  const parsed = z
    .object({
      displayName: z.string().check(z.trim(), z.maxLength(60)),
      bio: z.string().check(z.trim(), z.maxLength(160)),
    })
    .safeParse(input)
  if (!parsed.success) return { error: "Name or bio is too long." }
  return run((db, userId) => profiles.saveNameAndBio(db, userId, parsed.data))
}

export async function saveTheme(themeId: string): Promise<ActionResult> {
  const parsed = z.enum(themeIds).safeParse(themeId)
  if (!parsed.success) return { error: "Unknown theme." }
  return run((db, userId) => profiles.setTheme(db, userId, parsed.data))
}

export async function addLink(input: { id: string; title: string; url: string; layout: string }): Promise<ActionResult> {
  const parsed = z.extend(z.omit(linkFields, { enabled: true }), { id: z.uuid() }).safeParse(input)
  if (!parsed.success) return { error: "Check the title and address." }
  return run((db, userId) => links.addLink(db, userId, parsed.data))
}

export async function updateLink(id: string, patch: Record<string, unknown>): Promise<ActionResult> {
  const parsed = z.object({ id: z.uuid(), patch: z.partial(linkFields) }).safeParse({ id, patch })
  if (!parsed.success) return { error: "Check the title and address." }
  return run((db, userId) => links.updateLink(db, userId, parsed.data.id, parsed.data.patch))
}

export async function deleteLink(id: string): Promise<ActionResult> {
  if (!z.uuid().safeParse(id).success) return { error: "Unknown link." }
  return run((db, userId) => links.deleteLink(db, userId, id))
}

export async function restoreLink(input: {
  id: string
  title: string
  url: string
  layout: string
  enabled: boolean
  position: number
}): Promise<ActionResult> {
  const parsed = z.extend(linkFields, { id: z.uuid(), position: z.int() }).safeParse(input)
  if (!parsed.success) return { error: "Couldn't restore that link." }
  return run((db, userId) => links.addLink(db, userId, parsed.data))
}

export async function reorderLinks(ids: string[]): Promise<ActionResult> {
  if (!z.array(z.uuid()).check(z.maxLength(500)).safeParse(ids).success) return { error: "Couldn't save the new order." }
  return run((db, userId) => links.reorderLinks(db, userId, ids))
}

const platformIds = platforms.map((platform) => platform.id) as [string, ...string[]]

export async function saveSocials(socials: { platform: string; url: string }[]): Promise<ActionResult> {
  const parsed = z
    .array(z.object({ platform: z.enum(platformIds), url: z.url({ protocol: /^https?$/ }).check(z.maxLength(300)) }))
    .check(z.maxLength(8))
    .safeParse(socials)
  if (!parsed.success) return { error: "Check your social links: each needs a full address." }
  return run((db, userId) => profiles.saveSocials(db, userId, parsed.data))
}

export async function removeAvatarPhoto(): Promise<ActionResult> {
  return run((db, userId) => avatars.removeAvatar(db, userId))
}

/**
 * Receives the photo the browser already cropped to a 400 × 400 WebP and stores it as the user's own. The address
 * is ours to make, never the browser's, so nobody can point their photo at another site.
 */
export async function uploadAvatarPhoto(formData: FormData): Promise<ActionResult & { url?: string }> {
  const file = formData.get("photo")
  const bytes =
    file instanceof Blob && file.size <= avatars.MAX_AVATAR_BYTES ? new Uint8Array(await file.arrayBuffer()) : null
  if (!bytes || !avatars.isWebp(bytes)) return { error: "That photo can't be used. Try a JPG or PNG." }

  let url: string | undefined
  const saved = await run(async (db, userId) => {
    url = await avatars.saveAvatar(db, userId, bytes)
  })
  return saved.error ? saved : { url }
}
