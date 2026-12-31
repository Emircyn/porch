"use server"

import { getUserId } from "@/lib/auth/session"
import { getDb } from "@/lib/db/client"
import { usernameAvailable } from "@/lib/db/profiles"

/** Is this page name free? Null when the database could not say. */
export async function isUsernameAvailable(name: string): Promise<boolean | null> {
  try {
    return await usernameAvailable(getDb(), String(name), await getUserId())
  } catch {
    return null
  }
}
