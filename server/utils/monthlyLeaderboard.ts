import type { KVNamespace } from '@cloudflare/workers-types'
import { and, count, desc, eq, gte, lt, min, sql } from 'drizzle-orm'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import { eventLogTable, wikiSiteTable, wikiUserTable } from '~~/db/schema.js'
import { ONE_HOUR, PRECALC_KEY_PREFIX } from '~~/server/utils/cache.js'

const MONTHLY_PREFIX = `${PRECALC_KEY_PREFIX}:monthly`
const MONTHLY_INDEX_KEY = `${MONTHLY_PREFIX}:index`
/** As many as the live leaderboard's first page */
const TOP_N = 50
/**
 * Submit stores the client's timestamp, up to an hour before the insert. A month is final once
 * this long has passed after it ends; ranking it sooner would miss its late events for good.
 */
const SETTLE_AFTER = 2 * ONE_HOUR

export interface MonthlyLeaderboard {
  /** UTC month, YYYY-MM */
  month: string
  total: number
  sites: unknown[]
  users: unknown[]
  generatedAt: number
}

export const MONTH_PATTERN = /^\d{4}-\d{2}$/

export const monthlyKey = (month: string) => `${MONTHLY_PREFIX}:${month}`

/** Months with a stored leaderboard, oldest first */
export async function getMonthlyIndex(kv: KVNamespace | undefined): Promise<string[]> {
  return ((await kv?.get(MONTHLY_INDEX_KEY, 'json')) as string[] | null) ?? []
}

const monthOf = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 7)

/** [start, end) of a UTC month in seconds */
function monthRange(month: string): [number, number] {
  const [year, mon] = month.split('-').map(Number) as [number, number]
  return [Date.UTC(year, mon - 1, 1) / 1000, Date.UTC(year, mon, 1) / 1000]
}

/**
 * Store the leaderboard of every settled month that lacks one, from the month of the first event.
 * Each month is ranked once and never changes, so this scans each month's events a single time.
 */
export async function ensureMonthlyLeaderboards(
  drizzle: DrizzleD1Database,
  kv: KVNamespace,
  now: number
): Promise<string[]> {
  const index = await getMonthlyIndex(kv)
  let first = index[0]
  if (!first) {
    const [row] = await drizzle
      .select({ at: min(eventLogTable.createdAt) })
      .from(eventLogTable)
      .all()
    if (!row?.at) return []
    first = monthOf(row.at)
  }

  const added: string[] = []
  for (let month = first; ; ) {
    const [start, end] = monthRange(month)
    if (end + SETTLE_AFTER > now) break
    if (!index.includes(month)) {
      await kv.put(monthlyKey(month), JSON.stringify(await rankMonth(drizzle, month, start, end)))
      index.push(month)
      index.sort()
      // Saved per month so a run that dies midway keeps what it finished
      await kv.put(MONTHLY_INDEX_KEY, JSON.stringify(index))
      added.push(month)
    }
    month = monthOf(end)
  }
  return added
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

  return { month, total: total?.count ?? 0, sites, users, generatedAt: Math.floor(Date.now() / 1000) }
}
