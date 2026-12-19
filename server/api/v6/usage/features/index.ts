import { currentFeatureUsage, monthlyFeatureUsage } from '~~/server/utils/featureUsage.js'
import { MONTH_PATTERN } from '~~/server/utils/settledMonths.js'

/**
 * One month's raw event counts by UTC hour. `month=current` is this month so far; a settled month
 * reads KV only; without `month`, the latest settled month.
 */
export default eventHandler(async (event) => {
  const query = getQuery(event)
  const kv = useKV(event)
  const months = await monthlyFeatureUsage.months(kv)
  const month = query.month ? String(query.month) : undefined

  if (month === 'current') {
    return Response.json({ data: { ...(await currentFeatureUsage(event)), partial: true }, months })
  }
  if (month && !MONTH_PATTERN.test(month)) {
    return Response.json({ error: true, message: 'month 应为 YYYY-MM 或 current' }, { status: 400 })
  }
  const target = month ?? months.at(-1)
  const usage =
    target && months.includes(target) ? await monthlyFeatureUsage.read(kv, target) : null
  if (!usage) {
    return Response.json({ error: true, message: '没有这个月的功能用量', months }, { status: 404 })
  }
  return Response.json({ data: { ...usage, partial: false }, months })
})
