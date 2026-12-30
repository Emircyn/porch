/**
 * Only same-site paths, so `?next=` cannot send people to another domain. Browsers read "\" as "/" and drop
 * tabs and line breaks, so "/\evil.example" and "/<tab>/evil.example" both mean "//evil.example": resolve the
 * value the way a browser would and keep it only if it stays on this site.
 */
export function safeNext(value: unknown, fallback = "/dashboard") {
  if (typeof value !== "string" || !value.startsWith("/")) return fallback
  try {
    const url = new URL(value, "http://porch.invalid")
    return url.origin === "http://porch.invalid" ? `${url.pathname}${url.search}${url.hash}` : fallback
  } catch {
    return fallback
  }
}
