import { and, count, countDistinct, eq, gte, lte } from 'drizzle-orm'
import { eventLogTable } from '~~/db/schema.js'
import { getAllTimeTotals } from '~~/server/utils/allTimeTotals.js'
import {
  alignWindow,
  buildCacheKey,
  getNowSeconds,
  getOrSetJson,
  getTTLForWindow,
  TTL_STATS,
} from '~~/server/utils/cache.js'

interface TotalResponse {
  data: {
    total: number
    users: number
    sites: number
  }
  filters: {
    siteId?: number
    userId?: number
    start?: number
    end?: number
  }
  cached?: boolean
}

export default eventHandler(async (event) => {
  const query = getQuery(event)
  const siteId = parseInt(String(query.siteId || ''))
  const userId = parseInt(String(query.userId || ''))
  let start = query.start ? parseInt(String(query.start)) : undefined
  let end = query.end ? parseInt(String(query.end)) : undefined
  // 允许毫秒时间戳，自动转为秒
  if (start && start > 1_000_000_000_000) start = Math.floor(start / 1000)
  if (end && end > 1_000_000_000_000) end = Math.floor(end / 1000)
  // 简单修复时间戳错误
  if (start && end && start > end) {
    ;[start, end] = [end, start]
  }

  const hasSite = Number.isFinite(siteId) && siteId > 0
  const hasUser = Number.isFinite(userId) && userId > 0

  if (!hasSite && !hasUser && start === undefined && end === undefined) {
    const totals = await getAllTimeTotals(
      useDrizzle(event),
      useKV(event),
      getNowSeconds(),
      TTL_STATS
    )
    return Response.json({ data: totals.data, filters: {}, updatedAt: totals.checkedAt })
  }

  ;({ start, end } = alignWindow(start, end))
  const ttl = getTTLForWindow(end)
  const cacheKey = buildCacheKey('usage', 'total', {
    site: hasSite ? siteId : 0,
    user: hasUser ? userId : 0,
    start: start ?? 0,
    end: end ?? 0,
  })

  // Try to get from cache or execute query
  const result = await getOrSetJson<TotalResponse>(
    event,
    cacheKey,
    ttl,
    async () => {
      const drizzle = useDrizzle(event)

      const whereClause = and(
        hasSite ? eq(eventLogTable.siteId, siteId) : undefined,
        hasUser ? eq(eventLogTable.userId, userId) : undefined,
        start ? gte(eventLogTable.createdAt, start) : undefined,
        end ? lte(eventLogTable.createdAt, end) : undefined
      )

      // 总使用量：事件总数
      const totalUsageRows = await drizzle
        .select({ total: count() })
        .from(eventLogTable)
        .where(whereClause)
        .all()

      const totalUsage = totalUsageRows[0]?.total ?? 0

      // 总用户量：去重 userId 数
      const totalUsersRows = await drizzle
        .select({ total: countDistinct(eventLogTable.userId) })
        .from(eventLogTable)
        .where(whereClause)
        .all()

      const totalUsers = totalUsersRows[0]?.total ?? 0

      // 总站点数：去重 siteId 数
      const totalSitesRows = await drizzle
        .select({ total: countDistinct(eventLogTable.siteId) })
        .from(eventLogTable)
        .where(whereClause)
        .all()

      const totalSites = totalSitesRows[0]?.total ?? 0

      return {
        data: { total: totalUsage, users: totalUsers, sites: totalSites },
        filters: {
          siteId: hasSite ? siteId : undefined,
          userId: hasUser ? userId : undefined,
          start,
          end,
        },
      }
    }
  )

  return Response.json({
    ...result.data,
    cached: result.cached,
  })
})
