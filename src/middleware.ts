import { NextResponse, type NextRequest } from "next/server"

import { expiredSessionCookie, SESSION_COOKIE, sessionCookie } from "@/lib/auth/cookie"
import { getDb } from "@/lib/db/client"
import { readSession, renewSession } from "@/lib/db/sessions"

// Classic (edge) middleware on purpose: OpenNext on Workers does not support Node middleware (`proxy.ts`) yet.
// It only runs on app routes, so public pages at /<username> stay cacheable and cost no auth work. Visitors without
// a session cookie cost no database read either.

const authPages = ["/login", "/signup"]

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const token = request.cookies.get(SESSION_COOKIE)?.value
  const session = token ? await readSession(getDb(), token) : null

  const withCookie = (response: NextResponse) => {
    if (token && !session) response.cookies.set(expiredSessionCookie)
    return response
  }
  const redirect = (to: string) => {
    const url = request.nextUrl.clone()
    url.pathname = to
    url.search = ""
    if (to === "/login") url.searchParams.set("next", pathname)
    return withCookie(NextResponse.redirect(url))
  }

  if (!session && (pathname.startsWith("/dashboard") || pathname === "/onboarding")) {
    return redirect("/login")
  }
  if (session && authPages.includes(pathname)) {
    return redirect("/dashboard")
  }

  const response = withCookie(NextResponse.next({ request }))
  // Sliding expiry: only on page views, so it can never race the cookie a server action (log out) sets.
  if (token && session?.stale && request.method === "GET") {
    await renewSession(getDb(), token)
    response.cookies.set(sessionCookie(token))
  }
  return response
}

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding", "/login", "/signup"],
}
