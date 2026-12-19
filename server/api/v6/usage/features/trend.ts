import {
  buildCacheKey,
  floorToBucket,
  getNowSeconds,
  getOrSetJson,
  TTL_STATS,
} from '~~/server/utils/cache.js'
import { currentFeatureUsage, monthlyFeatureUsage } from '~~/server/utils/featureUsage.js'
import { totalsOf } from '~~/shared/utils/featureGroups.js'

interface TrendMonth {
  month: string
  /** Raw event key → count for the month */
  counts: Record<string, number>
  /** This month so far */
  partial: boolean
}

/** Every settled month's raw event totals, then this month so far */
export default eventHandler(async (event) => {
  const kv = useKV(event)
  const { data } = await getOrSetJson<TrendMonth[]>(
    event,
    buildCacheKey('usage', 'features-trend', { end: floorToBucket(getNowSeconds()) }),
    TTL_STATS,
    async () => {
      const months = await monthlyFeatureUsage.months(kv)
      const settled = await Promise.all(months.map((month) => monthlyFeatureUsage.read(kv, month)))
      const trend: TrendMonth[] = settled
        .filter((usage) => usage !== null)
        .map((usage) => ({ month: usage.month, counts: totalsOf(usage.hours), partial: false }))
      const current = await currentFeatureUsage(event)
      if (!months.includes(current.month)) {
        trend.push({ month: current.month, counts: totalsOf(current.hours), partial: true })
      }
      return trend
    }
  )
  return Response.json({ data })
})
