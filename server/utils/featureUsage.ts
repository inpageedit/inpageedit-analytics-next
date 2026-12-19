import type { KVNamespace } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import type { H3Event } from 'h3'
import {
  buildCacheKey,
  floorToBucket,
  getNowSeconds,
  getOrSetJson,
  monthStartOf,
  PRECALC_KEY_PREFIX,
  TTL_STATS,
} from '~~/server/utils/cache.js'
import { monthOf, SettledMonthStore } from '~~/server/utils/settledMonths.js'
import type { FeatureHours } from '~~/shared/utils/featureGroups.js'

export interface MonthlyFeatureUsage {
  /** UTC month, YYYY-MM */
  month: string
  hours: FeatureHours
  generatedAt: number
}

export const monthlyFeatureUsage = new SettledMonthStore<MonthlyFeatureUsage>(
  `${PRECALC_KEY_PREFIX}:features`
)

/**
 * Raw counts of every event key ("feature" or "feature/subtype") by UTC hour of day, for
 * [start, end). Everything is kept, entry and heartbeat events included: which keys make a
 * feature is a display rule, and changing it must not require recounting history.
 */
export async function countFeatureHours(
  drizzle: DrizzleD1Database,
  start: number,
  end: number
): Promise<FeatureHours> {
  const rows = await drizzle.all<{
    feature: string
    subtype: string | null
    hour: number
    count: number
  }>(sql`
    SELECT feature, subtype, (created_at / 3600) % 24 AS hour, COUNT(*) AS count
    FROM event_log
    WHERE created_at >= ${start} AND created_at < ${end}
    GROUP BY feature, subtype, hour
  `)
  const hours: FeatureHours = {}
  for (const row of rows) {
    const key = row.subtype ? `${row.feature}/${row.subtype}` : row.feature
    ;(hours[key] ??= Array<number>(24).fill(0))[row.hour] = row.count
  }
  return hours
}

/** Store the feature usage of every settled month that lacks one */
export function ensureMonthlyFeatureUsage(
  drizzle: DrizzleD1Database,
  kv: KVNamespace,
  now: number
) {
  return monthlyFeatureUsage.settle(drizzle, kv, now, async (month, start, end) => ({
    month,
    hours: await countFeatureHours(drizzle, start, end),
    generatedAt: Math.floor(Date.now() / 1000),
  }))
}

/** This month so far, up to the current bucket, cached like other live stats */
export async function currentFeatureUsage(event: H3Event): Promise<MonthlyFeatureUsage> {
  const now = getNowSeconds()
  const start = monthStartOf(now)
  const end = floorToBucket(now)
  const month = monthOf(start)
  const { data } = await getOrSetJson(
    event,
    buildCacheKey('usage', 'features', { month, end }),
    TTL_STATS,
    () => countFeatureHours(useDrizzle(event), start, end)
  )
  return { month, hours: data, generatedAt: end }
}
