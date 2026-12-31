import { NextResponse, type NextRequest } from "next/server"

import { allowVisitor } from "@/lib/auth/limits"
import { startSession } from "@/lib/auth/session"
import { getDb } from "@/lib/db/client"
import { findDemoUser } from "@/lib/db/users"
import { requestOrigin } from "@/lib/request-origin"

// One click into the demo account: it has no password, so this is the only way in and nobody can lock it.
export async function GET(request: NextRequest) {
  // Link prefetches (and browser speculative loads) must never sign anyone in: only a real click does.
  const prefetch =
    request.headers.has("next-router-prefetch") ||
    request.headers.get("sec-purpose")?.includes("prefetch") ||
    request.headers.get("purpose") === "prefetch" ||
    request.nextUrl.searchParams.has("_rsc")
  if (prefetch) return new NextResponse(null, { status: 204 })

  const origin = requestOrigin(request)
  try {
    const userId = (await allowVisitor("demo")) ? await findDemoUser(getDb()) : null
    if (!userId) return NextResponse.redirect(`${origin}/login?error=demo`)
    await startSession(userId)
    return NextResponse.redirect(`${origin}/dashboard`)
  } catch (error) {
    console.error("demo sign-in failed", error)
    return NextResponse.redirect(`${origin}/login?error=demo`)
  }
}
