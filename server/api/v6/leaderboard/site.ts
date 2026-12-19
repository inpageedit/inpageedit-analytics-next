import { and, desc, gte, lte, sql, count, eq } from 'drizzle-orm'
import { eventLogTable, wikiSiteTable } from '~~/db/schema.js'
import {
  alignWindow,
  buildCacheKey,
  getOrSetJson,
  getTTLForWindow,
  isPrecalcLeaderboardWindow,
  PRECALC_KEY_PREFIX,
} from '~~/server/utils/cache.js'

interface LeaderboardSiteResponse {
  data: any[]
  pager: {
    limit: number
    offset: number
    hasMore: boolean
  }
  filter: {
    start?: number
    end?: number
  }
  cached?: boolean
  precalc?: boolean
}

export default eventHandler(async (event) => {
  const query = getQuery(event)
  let start = query.start ? parseInt(String(query.start)) : undefined
  let end = query.end ? parseInt(String(query.end)) : undefined

  // 支持毫秒时间戳，自动转为秒
  if (start && start > 1_000_000_000_000) start = Math.floor(start / 1000)
  if (end && end > 1_000_000_000_000) end = Math.floor(end / 1000)

  const { limit, offset } = getPagerParams(event)
  ;({ start, end } = alignWindow(start, end))

  // Check for pre-calculated window (only for first page with standard limit)
  const usePrecalc = offset === 0 && limit <= 50 ? isPrecalcLeaderboardWindow(start, end) : false
  if (usePrecalc) {
    const kv = useKV(event)
    if (kv) {
      const precalcKey = `${PRECALC_KEY_PREFIX}:leaderboard:site:this_month`
      try {
        const precalc = await kv.get(precalcKey, 'json') as { data?: any[]; end?: number } | null
        if (precalc?.data && precalc.end === end) {
          return Response.json({
            data: precalc.data.slice(0, limit),
            pager: {
              limit,
              offset,
              hasMore: precalc.data.length > limit,
            },
            filter: { start, end },
            precalc: true,
          })
        }
      } catch {
        // Fall through to regular cache
      }
    }
  }

  const ttl = getTTLForWindow(end)

  // Build cache key
  const cacheKey = buildCacheKey(
    'leaderboard',
    'site',
    {
      start: start ?? 0,
      end: end ?? 0,
      limit,
      offset,
    }
  )

  // Try to get from cache or execute query
  const result = await getOrSetJson<LeaderboardSiteResponse>(
    event,
    cacheKey,
    ttl,
    async () => {
      const drizzle = useDrizzle(event)

      const whereClause = and(
        start ? gte(eventLogTable.createdAt, start) : undefined,
        end ? lte(eventLogTable.createdAt, end) : undefined
      )

      // 站点使用总数排行
      const rows = await drizzle
        .select({
          siteId: eventLogTable.siteId,
          count: count(),
          site: wikiSiteTable,
        })
        .from(eventLogTable)
        .leftJoin(wikiSiteTable, eq(eventLogTable.siteId, wikiSiteTable.id))
        .where(whereClause)
        .groupBy(
          eventLogTable.siteId,
          wikiSiteTable.id,
          wikiSiteTable.name,
          wikiSiteTable.apiUrl
        )
        .orderBy(desc(sql`count(*)`))
        .limit(limit + 1)
        .offset(offset)
        .all()

      return {
        data: rows.slice(0, limit),
        pager: {
          limit,
          offset,
          hasMore: rows.length > limit,
        },
        filter: { start, end },
      }
    }
  )

  return Response.json({
    ...result.data,
    cached: result.cached,
  })
})
