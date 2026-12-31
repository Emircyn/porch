import "server-only"

import { cookies } from "next/headers"
import { cache } from "react"

import { getDb } from "@/lib/db/client"
import { createSession, deleteSession, readSession } from "@/lib/db/sessions"

import { expiredSessionCookie, SESSION_COOKIE, sessionCookie } from "./cookie"

/** The signed-in user's id, read from the session cookie. The one source of "who is asking" for the data layer. */
export const getUserId = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  return token ? ((await readSession(getDb(), token))?.userId ?? null) : null
})

/** Signs this browser in. Any session it already had ends, rather than living on without a cookie. */
export async function startSession(userId: string) {
  const store = await cookies()
  const previous = store.get(SESSION_COOKIE)?.value
  if (previous) await deleteSession(getDb(), previous)
  store.set(sessionCookie(await createSession(getDb(), userId)))
}

export async function endSession() {
  const store = await cookies()
  const token = store.get(SESSION_COOKIE)?.value
  if (token) await deleteSession(getDb(), token)
  store.set(expiredSessionCookie)
}
