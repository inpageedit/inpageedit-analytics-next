import { drizzle } from 'drizzle-orm/d1'
import { and, count, desc, eq, gte, lte, sql } from 'drizzle-orm'
import { D1Database, KVNamespace } from '@cloudflare/workers-types'
import { eventLogTable, wikiSiteTable, wikiUserTable } from '~~/db/schema.js'
import { getAllTimeTotals } from '~~/server/utils/allTimeTotals.js'
import {
  floorToBucket,
  getNowSeconds,
  ONE_DAY,
  PRECALC_KEY_PREFIX,
  PRECALC_LEADERBOARD_DAYS,
} from '~~/server/utils/cache.js'

/**
 * Only what pages read is pre-calculated: the last-30-days boards (leaderboard pages, the profile
 * rank) and the all-time totals (home page). The window ends on the current bucket so it equals
 * the aligned window a request asks for in the same bucket.
 */
const PRECALC_WINDOWS = [{ name: 'last_30d', days: PRECALC_LEADERBOARD_DAYS }]

const TOP_N = 50 // Number of top items to pre-calculate

interface CloudflareEnv {
  D1: D1Database
  KV: KVNamespace
}

export default nitroPlugin((app) => {
  app.hooks.hook('cloudflare:scheduled', async ({ context, controller, env }) => {
    const cfEnv = env as CloudflareEnv
    const d1 = cfEnv.D1
    const kv = cfEnv.KV

    if (!d1 || !kv) {
      console.error('[Cron] Missing D1 or KV binding')
      return
    }

    const drizzle_ = drizzle(d1, { casing: 'snake_case' })
    const now = getNowSeconds()

    try {
      await preCalculateLeaderboards(drizzle_, kv, floorToBucket(now))
      await getAllTimeTotals(drizzle_, kv, now, 0)

      console.info('[Cron] Pre-calculation completed successfully')
    } catch (error) {
      console.error('[Cron] Pre-calculation failed:', error)
    }
  })
})

async function preCalculateLeaderboards(drizzle_: any, kv: KVNamespace, now: number) {
  for (const window of PRECALC_WINDOWS) {
    const start = now - window.days * ONE_DAY
    const end = now

    // Site leaderboard
    const siteKey = `${PRECALC_KEY_PREFIX}:leaderboard:site:${window.name}`
    const siteRows = await drizzle_
      .select({
        siteId: eventLogTable.siteId,
        count: count(),
        site: wikiSiteTable,
      })
      .from(eventLogTable)
      .leftJoin(wikiSiteTable, eq(eventLogTable.siteId, wikiSiteTable.id))
      .where(and(gte(eventLogTable.createdAt, start), lte(eventLogTable.createdAt, end)))
      .groupBy(eventLogTable.siteId, wikiSiteTable.id, wikiSiteTable.name, wikiSiteTable.apiUrl)
      .orderBy(desc(sql`count(*)`))
      .limit(TOP_N)
      .all()

    await kv.put(
      siteKey,
      JSON.stringify({
        data: siteRows,
        window: window.name,
        start,
        end,
        updatedAt: now,
      }),
      { expirationTtl: 2 * ONE_DAY }
    )

    // User leaderboard (global)
    const userKey = `${PRECALC_KEY_PREFIX}:leaderboard:user:${window.name}`
    const userRows = await drizzle_
      .select({
        userId: eventLogTable.userId,
        count: count(),
        user: wikiUserTable,
        site: wikiSiteTable,
      })
      .from(eventLogTable)
      .leftJoin(wikiUserTable, eq(eventLogTable.userId, wikiUserTable.id))
      .leftJoin(wikiSiteTable, eq(wikiUserTable.siteId, wikiSiteTable.id))
      .where(and(gte(eventLogTable.createdAt, start), lte(eventLogTable.createdAt, end)))
      .groupBy(
        eventLogTable.userId,
        wikiUserTable.id,
        wikiUserTable.name,
        wikiUserTable.mwUserId,
        wikiUserTable.siteId
      )
      .orderBy(desc(sql`count(*)`))
      .limit(TOP_N)
      .all()

    await kv.put(
      userKey,
      JSON.stringify({
        data: userRows,
        window: window.name,
        start,
        end,
        updatedAt: now,
      }),
      { expirationTtl: 2 * ONE_DAY }
    )
  }
}
