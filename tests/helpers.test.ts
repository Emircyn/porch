import { describe, expect, it } from "vitest"

import { editorReducer, type EditorState } from "@/components/editor/editor-state"
import { demoLinks, demoProfile } from "@/lib/demo-profile"
import { platformForUrl } from "@/lib/platforms"
import { ownAvatarUrl } from "@/lib/public-page"
import { safeNext } from "@/lib/safe-next"
import { suggestTitle } from "@/lib/suggest-title"
import { themes } from "@/lib/themes"
import { usernameSchema } from "@/lib/usernames"
import { youtubeVideoId } from "@/lib/youtube"

describe("youtubeVideoId", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "dQw4w9WgXcQ"],
  ])("finds the id in %s", (url, id) => expect(youtubeVideoId(url)).toBe(id))

  it.each(["https://youtube.com/@maya", "https://example.com/watch?v=dQw4w9WgXcQ", "not a url"])(
    "returns null for %s",
    (url) => expect(youtubeVideoId(url)).toBeNull()
  )
})

describe("suggestTitle", () => {
  it.each([
    ["youtube.com/watch?v=dQw4w9WgXcQ", "Watch on YouTube"],
    ["https://www.etsy.com/shop/maya", "Shop on Etsy"],
    ["cal.com/maya/intro", "Book a call"],
    ["maya.substack.com", "Read my newsletter"],
    ["example.org/about", "example.org"],
  ])("suggests a title for %s", (url, title) => expect(suggestTitle(url)).toBe(title))

  it("stays quiet until the address looks like one", () => expect(suggestTitle("youtu")).toBeNull())
})

describe("platformForUrl", () => {
  it("matches subdomains but not look-alikes", () => {
    expect(platformForUrl("https://open.spotify.com/x")?.id).toBe("spotify")
    expect(platformForUrl("https://notinstagram.com")).toBeNull()
  })
})

describe("usernameSchema", () => {
  it("lower-cases valid names", () => expect(usernameSchema.parse("  Maya.Makes ")).toBe("maya.makes"))
  it.each(["ab", "has space", "dashboard", "themes", "a".repeat(31)])("rejects %s", (name) =>
    expect(usernameSchema.safeParse(name).success).toBe(false)
  )
})

describe("safeNext", () => {
  it.each(["/dashboard", "/dashboard/billing", "/onboarding?username=maya", "/a/b#c"])("keeps the same-site path %s", (next) =>
    expect(safeNext(next)).toBe(next)
  )

  // A browser reads each of these as another site: "\\" counts as "/", and tabs and line breaks are dropped.
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "\\/evil.example", "dashboard", "", null])(
    "falls back for %j",
    (next) => {
      expect(safeNext(next)).toBe("/dashboard")
      if (typeof next === "string" && next.startsWith("/")) expect(new URL(next, "https://porch.example").host).toBe("evil.example")
    }
  )
})

describe("ownAvatarUrl", () => {
  const storage = "https://x.supabase.co"
  const own = `${storage}/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/avatar.webp?v=1`

  it("keeps photos from Porch's avatars bucket and the bundled demo images", () => {
    expect(ownAvatarUrl(own, storage)).toBe(own)
    expect(ownAvatarUrl("/demo/maya.svg", storage)).toBe("/demo/maya.svg")
    expect(ownAvatarUrl(null, storage)).toBeNull()
  })

  // The database trigger only looks for the folder somewhere in the address, so these get past it.
  it.each([
    "https://evil.example/pixel.gif?/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/x",
    "https://evil.example/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/pixel.gif",
    "https://x.supabase.co.evil.example/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/a.webp",
    "//evil.example/demo/x.gif",
    "/demo/../api/click",
  ])("drops %s", (url) => expect(ownAvatarUrl(url, storage)).toBeNull())
})

describe("themes", () => {
  it("has three free themes and keeps the free ones first", () => {
    expect(themes.filter((t) => !t.pro)).toHaveLength(3)
    expect(themes.findIndex((t) => t.pro)).toBe(3)
  })
})

describe("editorReducer", () => {
  const start: EditorState = { profile: demoProfile, links: demoLinks }

  it("adds new links to the top", () => {
    const link = { id: "new", title: "New", url: "https://example.com", layout: "classic" as const, enabled: true }
    expect(editorReducer(start, { type: "add-link", link }).links[0].id).toBe("new")
  })

  it("restores a deleted link where it was", () => {
    const removed = start.links[2]
    const without = editorReducer(start, { type: "remove-link", id: removed.id })
    const back = editorReducer(without, { type: "restore-link", link: removed, index: 2 })
    expect(back.links.map((l) => l.id)).toEqual(start.links.map((l) => l.id))
  })

  it("reorders by id and ignores unknown ids", () => {
    const ids = start.links.map((l) => l.id).reverse()
    const next = editorReducer(start, { type: "reorder", ids: [...ids, "ghost"] })
    expect(next.links.map((l) => l.id)).toEqual(ids)
  })
})
