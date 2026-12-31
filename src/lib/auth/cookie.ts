import { SESSION_DAYS } from "@/lib/db/sessions"

// The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain, so a sibling subdomain cannot plant one.
// Browsers treat http://localhost as secure, so this also works in development.
export const SESSION_COOKIE = "__Host-porch_session"

const base = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const

export const sessionCookie = (token: string) =>
  ({ ...base, name: SESSION_COOKIE, value: token, maxAge: SESSION_DAYS * 86_400 }) as const

export const expiredSessionCookie = { ...base, name: SESSION_COOKIE, value: "", maxAge: 0 } as const

/** Holds a GitHub sign-in together while the visitor is away on github.com. */
export const GITHUB_COOKIE = "__Host-porch_github"

export const githubCookie = (value: string) => ({ ...base, name: GITHUB_COOKIE, value, maxAge: value ? 600 : 0 }) as const
