import { defineCloudflareConfig } from "@opennextjs/cloudflare"
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache"
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue"
import kvNextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/kv-next-tag-cache"

// Public pages use ISR (revalidate = 60, plus revalidatePath after every edit). Workers KV holds the cached
// pages and the revalidation tags, a Durable Object de-duplicates background refreshes. All three are on the
// Workers free plan and, unlike R2, need no activation in the dashboard.
const config = defineCloudflareConfig({
  incrementalCache: kvIncrementalCache,
  tagCache: kvNextTagCache,
  queue: doQueue,
})

// Webpack instead of Turbopack for the production build: Turbopack copies shared modules into every route's server
// chunk, which makes the Worker about 10% larger (1.84 MiB against 1.67; the free plan's limit is 3).
config.buildCommand = "npx next build --webpack"

export default config
