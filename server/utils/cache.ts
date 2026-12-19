import type { H3Event } from 'h3'
import { STATS_CACHE_SECONDS } from '~~/shared/utils/statsCache.js'

// Key prefixes
export const CACHE_KEY_PREFIX = 'ipea:v6'
export const PRECALC_KEY_PREFIX = 'ipea:precalc'

// Time constants (in seconds)
export const ONE_HOUR = 3600
export const ONE_DAY = 86400
/**
 * Submit stores the client's timestamp, up to an hour before the insert, so only windows ending
 * before this offset stop changing.
 */
export const FROZEN_WINDOW_OFFSET = ONE_HOUR
/**
 * Windows are aligned to this so requests within one bucket share a cache key; a key holding raw
 * seconds never hits and makes every request a D1 aggregation plus a KV write. Keep it a divisor
 * of 8 hours so buckets also align with UTC+8 days, and in step with the cron schedule.
 */
export const STATS_BUCKET = STATS_CACHE_SECONDS

// TTL configurations (in seconds)
export const TTL_LONG = 7 * ONE_DAY // windows that no longer change
export const TTL_STATS = STATS_BUCKET // everything else that aggregates events
export const TTL_SHORT = 30 // recent activity
export const TTL_SEARCH = 30 * 60 // search results

export interface CacheResult<T> {
  data: T
  cached: boolean
  key?: string
}

/**
 * Get current timestamp in seconds
 */
export const getNowSeconds = (): number => {
  return Math.floor(Date.now() / 1000)
}

/**
 * Round a timestamp (seconds) down to its stats bucket
 */
export const floorToBucket = (timestamp: number): number => {
  return timestamp - (timestamp % STATS_BUCKET)
}

/**
 * Align an optional time window to stats buckets. Queries and cache keys must both use the
 * aligned values, or a cached result would not match its key.
 */
export const alignWindow = (
  start: number | undefined,
  end: number | undefined
): { start: number | undefined; end: number | undefined } => ({
  start: start === undefined ? undefined : floorToBucket(start),
  end: end === undefined ? undefined : floorToBucket(end),
})

/**
 * TTL for a window: long once it ends before late events can still arrive
 */
export const getTTLForWindow = (end: number | undefined): number => {
  return end !== undefined && end <= getNowSeconds() - FROZEN_WINDOW_OFFSET ? TTL_LONG : TTL_STATS
}

/**
 * Start of the UTC month holding a timestamp (seconds)
 */
export const monthStartOf = (timestamp: number): number => {
  const date = new Date(timestamp * 1000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000
}

/**
 * Whether an aligned window is this month so far, the one the cron job pre-calculates
 */
export const isPrecalcLeaderboardWindow = (
  start: number | undefined,
  end: number | undefined
): boolean => {
  const bucket = floorToBucket(getNowSeconds())
  return end === bucket && start === monthStartOf(bucket)
}

/**
 * Start (00:00:00) of the day holding a timestamp, in a zone offsetHours ahead of UTC
 */
export const normalizeToDayStart = (timestamp: number, offsetHours = 0): number => {
  return timestamp - ((timestamp + offsetHours * ONE_HOUR) % ONE_DAY)
}

/**
 * Build cache key with normalized parameters
 */
export const buildCacheKey = (
  group: string,
  endpoint: string,
  params: Record<string, string | number | undefined>
): string => {
  const parts: string[] = [CACHE_KEY_PREFIX, group, endpoint]

  // Sort keys for consistent ordering
  const sortedKeys = Object.keys(params).sort()
  for (const key of sortedKeys) {
    const value = params[key]
    if (value !== undefined && value !== '') {
      parts.push(`${key}=${value}`)
    }
  }

  return parts.join(':')
}

/**
 * Get or set JSON cache value
 * Returns cached value if exists, otherwise executes loader and caches result
 */
export const getOrSetJson = async <T>(
  event: H3Event,
  key: string,
  ttl: number,
  loader: () => Promise<T>
): Promise<CacheResult<T>> => {
  const kv = useKV(event)

  if (!kv) {
    // KV not available, execute loader directly
    const data = await loader()
    return { data, cached: false }
  }

  try {
    // Try to get from cache
    const cached = await kv.get(key, 'json')
    if (cached !== null) {
      return { data: cached as T, cached: true, key }
    }
  } catch {
    // Cache miss or error, continue to loader
  }

  // Execute loader and cache result
  const data = await loader()

  try {
    // Only cache if TTL is valid (not Infinity)
    if (Number.isFinite(ttl) && ttl > 0) {
      await kv.put(key, JSON.stringify(data), { expirationTtl: ttl })
    }
  } catch {
    // Ignore cache write errors
  }

  return { data, cached: false, key }
}
