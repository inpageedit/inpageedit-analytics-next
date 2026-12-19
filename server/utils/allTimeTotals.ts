import type { KVNamespace } from '@cloudflare/workers-types'
import { count, gt, max, sql } from 'drizzle-orm'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import { eventLogTable } from '~~/db/schema.js'
import { PRECALC_KEY_PREFIX } from '~~/server/utils/cache.js'

export const ALL_TIME_TOTALS_KEY = `${PRECALC_KEY_PREFIX}:usage:total:all_time`

export interface AllTimeTotals {
  data: { total: number; users: number; sites: number }
  /** Highest event id counted into data.total */
  lastId: number
  /** When D1 was last read */
  checkedAt: number
}

/**
 * All-time totals from an incremental KV snapshot, refreshed once it is maxAge old.
 *
 * Never aggregate event_log without a condition here: it holds most of the database and D1 bills
 * every row scanned. A refresh counts only events with an id above the snapshot's (ids only grow),
 * and counts users and sites through EXISTS probes on the event indexes, about one row each.
 * Without a snapshot the first refresh counts every event once.
 */
export async function getAllTimeTotals(
  drizzle: DrizzleD1Database,
  kv: KVNamespace | undefined,
  now: number,
  maxAge: number
): Promise<AllTimeTotals> {
  const snapshot = (await kv?.get(ALL_TIME_TOTALS_KEY, 'json')) as AllTimeTotals | null
  const valid = snapshot && typeof snapshot.lastId === 'number' ? snapshot : null
  if (valid && now - valid.checkedAt < maxAge) return valid

  const lastId = valid?.lastId ?? 0
  const [added] = await drizzle
    .select({ count: count(), maxId: max(eventLogTable.id) })
    .from(eventLogTable)
    .where(gt(eventLogTable.id, lastId))
    .all()
  const [users] = await drizzle.all<{ total: number }>(sql`
    SELECT COUNT(*) AS total FROM wiki_user u
    WHERE EXISTS (SELECT 1 FROM event_log e WHERE e.user_id = u.id)
  `)
  const [sites] = await drizzle.all<{ total: number }>(sql`
    SELECT COUNT(*) AS total FROM wiki_site s
    WHERE EXISTS (SELECT 1 FROM event_log e WHERE e.site_id = s.id)
  `)

  const totals: AllTimeTotals = {
    data: {
      total: (valid?.data.total ?? 0) + (added?.count ?? 0),
      users: users?.total ?? 0,
      sites: sites?.total ?? 0,
    },
    lastId: added?.maxId ?? lastId,
    checkedAt: now,
  }
  // No expiry: the snapshot is the base the next refresh adds to
  await kv?.put(ALL_TIME_TOTALS_KEY, JSON.stringify(totals))
  return totals
}
