"use server"

import { redirect } from "next/navigation"

import { getDb, RuleError } from "@/lib/db/client"
import { setUsername } from "@/lib/db/profiles"
import { getCurrentProfile } from "@/lib/profile"
import { usernameSchema } from "@/lib/usernames"

export type OnboardingState = { error?: string; username?: string } | null

export async function chooseUsername(_: OnboardingState, formData: FormData): Promise<OnboardingState> {
  const raw = String(formData.get("username") ?? "")
  const parsed = usernameSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.issues[0].message, username: raw }

  const { profile } = await getCurrentProfile()
  try {
    await setUsername(getDb(), profile.id, parsed.data)
  } catch (error) {
    const taken = error instanceof RuleError && error.rule === "username_taken"
    return { error: taken ? "That name is taken. Try another." : "Couldn't save your name. Try again.", username: raw }
  }
  redirect("/dashboard")
}
