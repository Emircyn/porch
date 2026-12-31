import type { Database } from "./client"

export type Limit = { key: string; max: number; minutes: number }

/**
 * Counts one attempt against every limit and says whether all of them still have room. Fixed windows: the first
 * attempt opens one, and it closes `minutes` later no matter how many attempts follow.
 */
export async function allowAttempt(db: Database, limits: Limit[], now = Date.now()) {
  const iso = new Date(now).toISOString()
  const results = await db.batch<{ count: number }>([
    ...limits.map(({ key, minutes }) =>
      db
        .prepare(
          `insert into rate_limits (key, count, resets_at) values (?1, 1, ?2)
           on conflict (key) do update set
             count = case when resets_at <= ?3 then 1 else count + 1 end,
             resets_at = case when resets_at <= ?3 then excluded.resets_at else resets_at end
           returning count`
        )
        .bind(key, new Date(now + minutes * 60_000).toISOString(), iso)
    ),
    db.prepare("delete from rate_limits where resets_at <= ?").bind(iso),
  ])
  return limits.every(({ max }, index) => results[index].results[0].count <= max)
}
