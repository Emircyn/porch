import "server-only"

import type { ClickStats } from "@/components/editor/analytics-panel"
import { getDb } from "@/lib/db/client"
import { getClickStats } from "@/lib/db/stats"
import { platformForUrl } from "@/lib/platforms"

const countryNames = new Intl.DisplayNames(["en"], { type: "region" })

function sourceName(host: string | null) {
  if (!host) return "Direct"
  return platformForUrl(`https://${host}`)?.name ?? host.replace(/^www\./, "")
}

/** Pro stats for the signed-in user, shaped for the analytics panel. Null when not Pro or on error. */
export async function loadStats(userId: string): Promise<ClickStats | null> {
  const raw = await getClickStats(getDb(), userId).catch(() => null)
  if (!raw) return null
  const total = Math.max(1, raw.total)
  return {
    daily: raw.daily,
    perLink: raw.perLink,
    referrers: raw.referrers.map((row) => ({ name: sourceName(row.host), share: row.clicks / total })),
    countries: raw.countries.map((row) => ({
      code: row.code,
      name: countryNames.of(row.code) ?? row.code,
      share: row.clicks / total,
    })),
  }
}
