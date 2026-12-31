import { NextResponse, type NextRequest } from "next/server"

import { GITHUB_COOKIE, githubCookie } from "@/lib/auth/cookie"
import { fetchIdentity, githubApp, sameState } from "@/lib/auth/github"
import { startSession } from "@/lib/auth/session"
import { getDb, RuleError } from "@/lib/db/client"
import { findOrCreateGitHubUser } from "@/lib/db/users"
import { requestOrigin } from "@/lib/request-origin"
import { safeNext } from "@/lib/safe-next"

function readCookie(value: string | undefined): { state: string; next: string } {
  try {
    const { state, next } = JSON.parse(value ?? "")
    return { state: String(state), next: safeNext(next) }
  } catch {
    return { state: "", next: safeNext(null) }
  }
}

// GitHub sends people back here with a one-time code.
export async function GET(request: NextRequest) {
  const go = (path: string) => {
    const response = NextResponse.redirect(`${requestOrigin(request)}${path}`)
    response.cookies.set(githubCookie("")) // one use only
    return response
  }

  const app = githubApp()
  const code = request.nextUrl.searchParams.get("code")
  const { state, next } = readCookie(request.cookies.get(GITHUB_COOKIE)?.value)
  if (!app || !code || !sameState(state, request.nextUrl.searchParams.get("state") ?? "")) return go("/login?error=oauth")

  try {
    const identity = await fetchIdentity(app, code)
    if (!identity) return go("/login?error=oauth")
    await startSession(await findOrCreateGitHubUser(getDb(), identity))
    return go(next)
  } catch (error) {
    if (error instanceof RuleError && error.rule === "email_taken") return go("/login?error=email")
    console.error("GitHub sign-in failed", error)
    return go("/login?error=oauth")
  }
}
