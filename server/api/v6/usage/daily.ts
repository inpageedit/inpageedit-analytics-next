import { and, count, eq, gte, lt, sql } from 'drizzle-orm'
import { eventLogTable } from '~~/db/schema.js'
import {
  buildCacheKey,
  floorToBucket,
  getNowSeconds,
  getOrSetJson,
  getTTLForWindow,
  normalizeToDayStart,
  TTL_STATS,
} from '~~/server/utils/cache.js'
import { STATS_DAY_OFFSETS, type StatsDayOffset } from '~~/shared/utils/statsCache.js'

const MAX_DAYS = 180
const DEFAULT_DAYS = 30
const SECONDS_PER_DAY = 86400

interface DailyStat {
  date: string
  count: number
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

  // Day boundaries: UTC, or UTC+8 when asked with tz=8
  const tz = parseInt(String(query.tz || '0')) as StatsDayOffset
  if (!STATS_DAY_OFFSETS.includes(tz)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Bad Request',
      message: `tz 只支持 ${STATS_DAY_OFFSETS.join('、')}。`,
    })
  }
  const offset = tz * 3600

  const hasSite = Number.isFinite(siteId) && siteId > 0
  const hasUser = Number.isFinite(userId) && userId > 0
  const now = getNowSeconds()
  const todayStart = normalizeToDayStart(now, tz)

  // [rangeStart, rangeEnd) covers whole days and ends before today
  let rangeEnd = todayStart
  if (end !== undefined) {
    rangeEnd = Math.min(normalizeToDayStart(end, tz) + SECONDS_PER_DAY, todayStart)
  }
  const rangeStart =
    start !== undefined ? normalizeToDayStart(start, tz) : rangeEnd - DEFAULT_DAYS * SECONDS_PER_DAY

  const timeRangeInDays = (rangeEnd - rangeStart) / SECONDS_PER_DAY
  if (timeRangeInDays > MAX_DAYS) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Bad Request',
      message: `时间范围不能超过 ${MAX_DAYS} 天。当前请求的时间范围为 ${Math.ceil(
        timeRangeInDays
      )} 天。`,
    })
  }

  const filterClause = and(
    hasSite ? eq(eventLogTable.siteId, siteId) : undefined,
    hasUser ? eq(eventLogTable.userId, userId) : undefined
  )
  const site = hasSite ? siteId : 0
  const user = hasUser ? userId : 0
  const day = sql<string>`strftime('%Y-%m-%d', ${eventLogTable.createdAt} + ${sql.raw(String(offset))}, 'unixepoch')`

  const days = await getOrSetJson<DailyStat[]>(
    event,
    buildCacheKey('usage', 'daily', { site, user, tz, start: rangeStart, end: rangeEnd }),
    getTTLForWindow(rangeEnd),
    () =>
      useDrizzle(event)
        .select({ date: day, count: count() })
        .from(eventLogTable)
        .where(
          and(
            filterClause,
            gte(eventLogTable.createdAt, rangeStart),
            lt(eventLogTable.createdAt, rangeEnd)
          )
        )
        .groupBy(day)
        .orderBy(day)
        .all()
  )

  const today = await getOrSetJson<number>(
    event,
    buildCacheKey('usage', 'today', { site, user, tz, bucket: floorToBucket(now) }),
    TTL_STATS,
    async () => {
      const [row] = await useDrizzle(event)
        .select({ count: count() })
        .from(eventLogTable)
        .where(and(filterClause, gte(eventLogTable.createdAt, todayStart)))
        .all()
      return row?.count ?? 0
    }
  )

  // Days without events are absent from the aggregate; list them as zero so the axis stays even
  const counts = new Map(days.data.map((row) => [row.date, row.count]))
  const series: DailyStat[] = []
  for (let t = rangeStart; t < rangeEnd; t += SECONDS_PER_DAY) {
    const date = new Date((t + offset) * 1000).toISOString().slice(0, 10)
    series.push({ date, count: counts.get(date) ?? 0 })
  }

  return Response.json({
    data: series,
    today: {
      date: new Date((todayStart + offset) * 1000).toISOString().slice(0, 10),
      count: today.data,
    },
    filters: {
      siteId: hasSite ? siteId : undefined,
      userId: hasUser ? userId : undefined,
      tz,
      start: rangeStart,
      end: rangeEnd,
    },
    cached: days.cached && today.cached,
  })
})
