import fs from "node:fs"

/** The site's own hostname. It is written down once, as the custom domain in wrangler.jsonc; null without one. */
export function customDomain(config = fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")) {
  return config.match(/"pattern":\s*"([^"/*]+)",\s*"custom_domain":\s*true/)?.[1] ?? null
}
