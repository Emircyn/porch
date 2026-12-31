import type { SocialLink } from "@/lib/demo-profile"
import { themes } from "@/lib/themes"
import { usernameSchema } from "@/lib/usernames"

import { isDemo, onConflict, RuleError, type Database } from "./client"

export type Plan = "free" | "pro"

export type Profile = {
  id: string
  username: string | null
  display_name: string
  bio: string
  avatar_url: string | null
  theme_id: string
  socials: SocialLink[]
  is_demo: boolean
  plan: Plan
  stripe_customer_id: string | null
  subscription_status: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
}

type Raw = Omit<Profile, "socials" | "is_demo" | "cancel_at_period_end"> & {
  socials: string
  is_demo: number
  cancel_at_period_end: number
  email: string
  github_username: string | null
}

/** The signed-in user's own profile and account details. */
export async function getAccount(db: Database, userId: string) {
  const row = await db
    .prepare(
      `select p.id, p.username, p.display_name, p.bio, p.avatar_url, p.theme_id, p.socials, p.is_demo, p.plan,
         p.stripe_customer_id, p.subscription_status, p.current_period_end, p.cancel_at_period_end,
         u.email, u.github_username
       from profiles p join users u on u.id = p.id
       where p.id = ?`
    )
    .bind(userId)
    .first<Raw>()
  if (!row) return null
  const { email, github_username, ...raw } = row
  const profile: Profile = {
    ...raw,
    socials: JSON.parse(raw.socials),
    is_demo: raw.is_demo === 1,
    cancel_at_period_end: raw.cancel_at_period_end === 1,
  }
  return { profile, email, githubUsername: github_username ?? undefined }
}

/** Is this name free? Someone's own current name counts as free for them. */
export async function usernameAvailable(db: Database, name: string, userId: string | null = null) {
  const parsed = usernameSchema.safeParse(name)
  if (!parsed.success) return false
  const taken = await db
    .prepare("select 1 from profiles where username = ? and id is not ?")
    .bind(parsed.data, userId)
    .first()
  return taken === null
}

// Only these columns can be set by their owner. The plan and the Stripe fields have their own door (billing.ts),
// and avatar_url follows from an upload (avatars.ts).
async function update(db: Database, userId: string, columns: Record<string, string>) {
  const names = Object.keys(columns)
  const { meta } = await db
    .prepare(`update profiles set ${names.map((name) => `${name} = ?`).join(", ")}, updated_at = ? where id = ? and is_demo = 0`)
    .bind(...Object.values(columns), new Date().toISOString(), userId)
    .run()
  if (meta.changes === 0) throw new RuleError("demo")
}

export function saveNameAndBio(db: Database, userId: string, input: { displayName: string; bio: string }) {
  return update(db, userId, { display_name: input.displayName, bio: input.bio })
}

export function saveSocials(db: Database, userId: string, socials: SocialLink[]) {
  return update(db, userId, { socials: JSON.stringify(socials) })
}

export async function setUsername(db: Database, userId: string, name: string) {
  const parsed = usernameSchema.safeParse(name)
  if (!parsed.success) throw new RuleError("username_invalid")
  try {
    await update(db, userId, { username: parsed.data })
  } catch (error) {
    onConflict(error, { "profiles.username": "username_taken" })
  }
}

/** Pro themes need Pro. Only checked when the theme changes, so a downgrade never blocks other edits. */
export async function setTheme(db: Database, userId: string, themeId: string) {
  const theme = themes.find((candidate) => candidate.id === themeId)
  if (!theme) throw new Error(`Unknown theme: ${themeId}`)
  const { meta } = await db
    .prepare(
      `update profiles set theme_id = ?1, updated_at = ?2
       where id = ?3 and is_demo = 0 and (?4 = 0 or plan = 'pro' or theme_id = ?1)`
    )
    .bind(theme.id, new Date().toISOString(), userId, theme.pro ? 1 : 0)
    .run()
  if (meta.changes === 0) throw new RuleError((await isDemo(db, userId)) ? "demo" : "pro_theme")
}
