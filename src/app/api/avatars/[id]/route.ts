import * as z from "zod/mini"

import { getAvatar } from "@/lib/db/avatars"
import { getDb } from "@/lib/db/client"

// Serves the profile photos kept in the database. The address carries the upload's version, so a photo can be cached
// for a year and a new one shows up at once.
export async function GET(request: Request, { params }: RouteContext<"/api/avatars/[id]">) {
  const { id } = await params
  const avatar = z.uuid().safeParse(id).success ? await getAvatar(getDb(), id) : null
  if (!avatar) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } })

  const current = new URL(request.url).searchParams.get("v") === String(avatar.version)
  return new Response(avatar.data, {
    headers: {
      "Content-Type": "image/webp", // checked on upload, see isWebp()
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : "no-cache",
    },
  })
}
