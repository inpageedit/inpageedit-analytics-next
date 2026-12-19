import type { KVNamespace } from '@cloudflare/workers-types'
import { min } from 'drizzle-orm'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import { eventLogTable } from '~~/db/schema.js'
import { ONE_HOUR } from '~~/server/utils/cache.js'

/**
 * Submit stores the client's timestamp, up to an hour before the insert. A month is final once
 * this long has passed after it ends; settling it sooner would miss its late events for good.
 */
const SETTLE_AFTER = 2 * ONE_HOUR

export const MONTH_PATTERN = /^\d{4}-\d{2}$/

/** UTC month (YYYY-MM) holding a timestamp in seconds */
export const monthOf = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 7)

/** [start, end) of a UTC month in seconds */
export function monthRange(month: string): [number, number] {
  const [year, mon] = month.split('-').map(Number) as [number, number]
  return [Date.UTC(year, mon - 1, 1) / 1000, Date.UTC(year, mon, 1) / 1000]
}

/**
 * Per-month results in KV that never change once a month is settled: one key per month and an
 * index of the months stored, oldest first.
 */
export class SettledMonthStore<T> {
  constructor(private readonly prefix: string) {}

  key(month: string) {
    return `${this.prefix}:${month}`
  }

  async months(kv: KVNamespace | undefined): Promise<string[]> {
    return ((await kv?.get(`${this.prefix}:index`, 'json')) as string[] | null) ?? []
  }

  async read(kv: KVNamespace | undefined, month: string): Promise<T | null> {
    return ((await kv?.get(this.key(month), 'json')) as T | null) ?? null
  }

  /**
   * Compute and store every settled month that lacks a result, from the month of the first event.
   * Each month is computed once, so its events are scanned a single time.
   */
  async settle(
    drizzle: DrizzleD1Database,
    kv: KVNamespace,
    now: number,
    compute: (month: string, start: number, end: number) => Promise<T>
  ): Promise<string[]> {
    const index = await this.months(kv)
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
        await kv.put(this.key(month), JSON.stringify(await compute(month, start, end)))
        index.push(month)
        index.sort()
        // Saved per month so a run that dies midway keeps what it finished
        await kv.put(`${this.prefix}:index`, JSON.stringify(index))
        added.push(month)
      }
      month = monthOf(end)
    }
    return added
  }
}
