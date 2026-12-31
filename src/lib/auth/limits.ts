import "server-only"

import { headers } from "next/headers"

import { getDb } from "@/lib/db/client"
import { allowAttempt, type Limit } from "@/lib/db/rate-limit"

/** Cloudflare sets this header itself. For IPv6 the first half counts, since one person usually has all the rest. */
export function clientKey(ip: string | null) {
  if (!ip) return "unknown"
  if (!ip.includes(":")) return ip
  const [head, tail = ""] = ip.split("::")
  const groups = head.split(":").filter(Boolean)
  const missing = ip.includes("::") ? 8 - groups.length - tail.split(":").filter(Boolean).length : 0
  return [...groups, ...Array<string>(missing).fill("0")].slice(0, 4).join(":")
}

/** Counts this visitor's attempt; false when they have made too many. */
export async function allowVisitor(action: "sign-in" | "sign-up" | "demo", email?: string) {
  const visitor = clientKey((await headers()).get("cf-connecting-ip"))
  const limits: Record<typeof action, Limit[]> = {
    // The second limit slows down guessing one account from many addresses. It is generous, because anyone who
    // knows the e-mail can use it up and keep its owner out for the rest of the window.
    "sign-in": [
      { key: `sign-in:${visitor}`, max: 20, minutes: 15 },
      { key: `sign-in:${email}`, max: 50, minutes: 15 },
    ],
    "sign-up": [{ key: `sign-up:${visitor}`, max: 10, minutes: 60 }],
    demo: [{ key: `demo:${visitor}`, max: 30, minutes: 15 }],
  }
  return allowAttempt(getDb(), limits[action])
}
