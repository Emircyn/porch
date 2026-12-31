"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import * as z from "zod/mini"

import { githubCookie } from "@/lib/auth/cookie"
import { authorizeUrl, githubApp } from "@/lib/auth/github"
import { allowVisitor } from "@/lib/auth/limits"
import { hashPassword, verifyPassword } from "@/lib/auth/password"
import { endSession, startSession } from "@/lib/auth/session"
import { getDb, RuleError } from "@/lib/db/client"
import { usernameAvailable } from "@/lib/db/profiles"
import { createUser, findPasswordHash, setPasswordHash } from "@/lib/db/users"
import { safeNext } from "@/lib/safe-next"
import { usernameSchema } from "@/lib/usernames"

export type AuthState = {
  error?: string
  fieldErrors?: Partial<Record<"email" | "password" | "username", string>>
  values?: { email?: string; username?: string }
} | null

async function siteOrigin() {
  const fromHeader = (await headers()).get("origin")
  return fromHeader ?? process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"
}

const emailSchema = z.pipe(
  z.string().check(z.trim(), z.toLowerCase()),
  z.email("Enter a valid e-mail address.").check(z.maxLength(254, "Enter a valid e-mail address."))
)

const TOO_MANY = "Too many attempts. Wait a few minutes, then try again."

export async function signIn(_: AuthState, formData: FormData): Promise<AuthState> {
  const email = emailSchema.safeParse(formData.get("email"))
  const password = String(formData.get("password") ?? "")
  if (!email.success) {
    return { fieldErrors: { email: email.error.issues[0].message }, values: { email: String(formData.get("email") ?? "") } }
  }
  if (!password) {
    return { fieldErrors: { password: "Enter your password." }, values: { email: email.data } }
  }

  try {
    if (!(await allowVisitor("sign-in", email.data))) return { error: TOO_MANY, values: { email: email.data } }
    const user = await findPasswordHash(getDb(), email.data)
    const { ok, outdated } = verifyPassword(password, user?.hash)
    if (!user || !ok) return { error: "That e-mail and password don't match.", values: { email: email.data } }
    if (outdated) await setPasswordHash(getDb(), user.id, hashPassword(password))
    await startSession(user.id)
  } catch (error) {
    console.error("sign-in failed", error)
    return { error: "Couldn't log you in. Try again in a moment.", values: { email: email.data } }
  }

  redirect(safeNext(formData.get("next")))
}

const signUpSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: z.string().check(z.minLength(8, "Use at least 8 characters."), z.maxLength(72, "Use 72 characters or fewer.")),
})

export async function signUp(_: AuthState, formData: FormData): Promise<AuthState> {
  const values = {
    username: String(formData.get("username") ?? ""),
    email: String(formData.get("email") ?? ""),
  }
  const parsed = signUpSchema.safeParse({ ...values, password: formData.get("password") })
  if (!parsed.success) {
    const fieldErrors: NonNullable<AuthState>["fieldErrors"] = {}
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as "username" | "email" | "password"
      fieldErrors[field] ??= issue.message
    }
    return { fieldErrors, values }
  }

  const taken = { fieldErrors: { username: "That name is taken. Try another." }, values }
  try {
    if (!(await allowVisitor("sign-up"))) return { error: TOO_MANY, values }
    // Checked before hashing the password, which is the expensive part; createUser() still decides.
    if (!(await usernameAvailable(getDb(), parsed.data.username))) return taken
    const { username, email, password } = parsed.data
    // There is no mail sender, so no confirmation e-mail either: signing up signs you in.
    await startSession(await createUser(getDb(), { username, email, passwordHash: hashPassword(password) }))
  } catch (error) {
    if (error instanceof RuleError && error.rule === "username_taken") return taken
    if (error instanceof RuleError && error.rule === "email_taken") {
      return { fieldErrors: { email: "An account with this e-mail already exists. Log in instead." }, values }
    }
    console.error("sign-up failed", error)
    return { error: "Couldn't create your account. Try again in a moment.", values }
  }

  redirect(safeNext(formData.get("next")))
}

export async function signInWithGitHub(formData: FormData) {
  const app = githubApp()
  if (!app) redirect("/login?error=oauth")
  const state = crypto.randomUUID()
  // The callback only accepts the state this browser was sent away with, so nobody can finish a sign-in for them.
  const store = await cookies()
  store.set(githubCookie(JSON.stringify({ state, next: safeNext(formData.get("next")) })))
  redirect(authorizeUrl(app.id, state, `${await siteOrigin()}/auth/callback`))
}

export async function signOut() {
  await endSession()
  redirect("/")
}
