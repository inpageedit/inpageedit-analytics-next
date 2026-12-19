import type { KVNamespace } from '@cloudflare/workers-types'
import { and, count, desc, eq, gte, lt, sql } from 'drizzle-orm'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import { eventLogTable, wikiSiteTable, wikiUserTable } from '~~/db/schema.js'
import { PRECALC_KEY_PREFIX } from '~~/server/utils/cache.js'
import { SettledMonthStore } from '~~/server/utils/settledMonths.js'

/** As many as the live leaderboard's first page */
const TOP_N = 50

export interface MonthlyLeaderboard {
  /** UTC month, YYYY-MM */
  month: string
  total: number
  sites: unknown[]
  users: unknown[]
  generatedAt: number
}

export const monthlyLeaderboards = new SettledMonthStore<MonthlyLeaderboard>(
  `${PRECALC_KEY_PREFIX}:monthly`
)

/** Store the leaderboard of every settled month that lacks one */
export function ensureMonthlyLeaderboards(
  drizzle: DrizzleD1Database,
  kv: KVNamespace,
  now: number
) {
  return monthlyLeaderboards.settle(drizzle, kv, now, (month, start, end) =>
    rankMonth(drizzle, month, start, end)
  )
}

async function rankMonth(
  drizzle: DrizzleD1Database,
  month: string,
  start: number,
  end: number
): Promise<MonthlyLeaderboard> {
  const inMonth = and(gte(eventLogTable.createdAt, start), lt(eventLogTable.createdAt, end))

  const [total] = await drizzle.select({ count: count() }).from(eventLogTable).where(inMonth).all()

  // Same item shapes as the rolling leaderboards, so the pages render them alike
  const sites = await drizzle
    .select({ siteId: eventLogTable.siteId, count: count(), site: wikiSiteTable })
    .from(eventLogTable)
    .leftJoin(wikiSiteTable, eq(eventLogTable.siteId, wikiSiteTable.id))
    .where(inMonth)
    .groupBy(eventLogTable.siteId)
    .orderBy(desc(sql`count(*)`))
    .limit(TOP_N)
    .all()

  const users = await drizzle
    .select({
      userId: eventLogTable.userId,
      count: count(),
      user: wikiUserTable,
      site: wikiSiteTable,
    })
    .from(eventLogTable)
    .leftJoin(wikiUserTable, eq(eventLogTable.userId, wikiUserTable.id))
    .leftJoin(wikiSiteTable, eq(wikiUserTable.siteId, wikiSiteTable.id))
    .where(inMonth)
    .groupBy(eventLogTable.userId)
    .orderBy(desc(sql`count(*)`))
    .limit(TOP_N)
    .all()

  return {
    month,
    total: total?.count ?? 0,
    sites,
    users,
    generatedAt: Math.floor(Date.now() / 1000),
  }
}
