import {
  getMonthlyIndex,
  monthlyKey,
  MONTH_PATTERN,
  type MonthlyLeaderboard,
} from '~~/server/utils/monthlyLeaderboard.js'

/**
 * Settled monthly leaderboards. Reads KV only: the cron job ranks each month once. Without
 * `month`, returns the latest month that has any events.
 */
export default eventHandler(async (event) => {
  const query = getQuery(event)
  const kv = useKV(event)
  const months = await getMonthlyIndex(kv)
  const read = async (month: string) =>
    (await kv?.get(monthlyKey(month), 'json')) as MonthlyLeaderboard | null

  let board: MonthlyLeaderboard | null = null
  if (query.month) {
    const month = String(query.month)
    if (!MONTH_PATTERN.test(month)) {
      return Response.json({ error: true, message: 'month 格式应为 YYYY-MM' }, { status: 400 })
    }
    board = months.includes(month) ? await read(month) : null
  } else {
    for (const month of [...months].reverse()) {
      board = await read(month)
      if (board?.total) break
    }
  }

  if (!board) {
    return Response.json(
      { error: true, message: '没有这个月的排行榜', months },
      { status: 404 }
    )
  }
  return Response.json({ data: board, months })
})
