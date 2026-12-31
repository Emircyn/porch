import { RuleError, type Database } from "./client"

export type RawStats = {
  total: number
  daily: { day: string; clicks: number }[]
  perLink: { linkId: string; clicks: number }[]
  referrers: { host: string | null; clicks: number }[]
  countries: { code: string; clicks: number }[]
}

const DAY = 86_400_000

/** Pro-only analytics for the user's own page: per day (UTC) and per link, top 5 sources and countries. */
export async function getClickStats(db: Database, userId: string, days = 30, now = Date.now()): Promise<RawStats> {
  const owner = await db.prepare("select plan from profiles where id = ?").bind(userId).first<{ plan: string }>()
  if (owner?.plan !== "pro") throw new RuleError("pro_required")

  const span = Math.min(Math.max(Math.trunc(days), 1), 365)
  const today = Math.floor(now / DAY) * DAY
  const since = new Date(today - (span - 1) * DAY).toISOString()
  const [daily, perLink, referrers, countries] = await db.batch<unknown>([
    db
      .prepare("select substr(created_at, 1, 10) as day, count(*) as clicks from clicks where user_id = ? and created_at >= ? group by 1")
      .bind(userId, since),
    db
      .prepare(
        `select l.id as linkId, coalesce(c.clicks, 0) as clicks from links l
         left join (select link_id, count(*) as clicks from clicks where user_id = ?1 and created_at >= ?2 group by link_id) c
           on c.link_id = l.id
         where l.user_id = ?1 order by clicks desc, l.position`
      )
      .bind(userId, since),
    db
      .prepare(
        `select referrer_host as host, count(*) as clicks from clicks where user_id = ? and created_at >= ?
         group by referrer_host order by clicks desc limit 5`
      )
      .bind(userId, since),
    db
      .prepare(
        `select country as code, count(*) as clicks from clicks where user_id = ? and created_at >= ? and country is not null
         group by country order by clicks desc limit 5`
      )
      .bind(userId, since),
  ])

  // Days without clicks have no rows; the chart still needs them.
  const counts = new Map((daily.results as RawStats["daily"]).map((row) => [row.day, row.clicks]))
  const series = Array.from({ length: span }, (_, index) => {
    const day = new Date(today - (span - 1 - index) * DAY).toISOString().slice(0, 10)
    return { day, clicks: counts.get(day) ?? 0 }
  })
  return {
    total: series.reduce((sum, { clicks }) => sum + clicks, 0),
    daily: series,
    perLink: perLink.results as RawStats["perLink"],
    referrers: referrers.results as RawStats["referrers"],
    countries: countries.results as RawStats["countries"],
  }
}
