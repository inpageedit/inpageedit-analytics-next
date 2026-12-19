/**
 * Stats are cached and pre-calculated in buckets of this length, so they may lag this much. The
 * pages state it next to the numbers.
 */
export const STATS_CACHE_SECONDS = 60 * 60

/**
 * Daily stats are split by UTC days, or by UTC+8 days for browsers in that zone. Only these two
 * are served: each offset is another cached copy of every series.
 */
export const STATS_DAY_OFFSETS = [0, 8] as const
export type StatsDayOffset = (typeof STATS_DAY_OFFSETS)[number]

/** The day offset for the current browser */
export const getBrowserDayOffset = (): StatsDayOffset => {
  return new Date().getTimezoneOffset() === -8 * 60 ? 8 : 0
}
