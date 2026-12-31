import "server-only"

import { redirect } from "next/navigation"
import { cache } from "react"

import { getUserId } from "@/lib/auth/session"
import { getDb } from "@/lib/db/client"
import { getAccount } from "@/lib/db/profiles"

/** The signed-in user's profile, once per request. Redirects to /login when signed out. */
export const getCurrentProfile = cache(async () => {
  const userId = await getUserId()
  if (!userId) redirect("/login")

  const account = await getAccount(getDb(), userId)
  if (!account) throw new Error("Could not load your profile")
  return account
})
