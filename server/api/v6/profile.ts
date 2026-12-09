import { eq, sql } from 'drizzle-orm'
import { wikiSiteTable, wikiUserTable } from '~~/db/schema.js'
import { getNowSeconds, ONE_DAY, ONE_HOUR, PRECALC_KEY_PREFIX } from '~~/server/utils/cache.js'
import { findWikiSite } from '~~/server/utils/wikiSite.js'
import { findWikiUser } from '~~/server/utils/wikiUser.js'

/**
 * Personal usage stats for the IPE preferences "Analytics" tab, readable cross-origin.
 *
 * D1 bills by rows scanned, so each user has an incremental snapshot in KV: the first view
 * aggregates all of the user's events once, later views only the events added since, and views
 * within REFRESH_AFTER read KV alone.
 */

const SNAPSHOT_PREFIX = 'ipea:profile'
const USER_MAP_PREFIX = 'ipea:profile-user'
const REFRESH_AFTER = 10 * 60
const USER_MAP_TTL = 30 * ONE_DAY
const MAX_PAGES = 200
const HOURS_KEPT = 400 * 24
/**
 * Submit stores the client's timestamp, up to an hour before the insert. An event with an id
 * above the snapshot's was inserted after its last check, so its createdAt is at least
 * checkedAt - 1h; the extra hour covers clock skew between workers. Narrowing this window
 * below the submit window loses events.
 */
const LATE_EVENT_WINDOW = 2 * ONE_HOUR

const WIKI_API_REGEXP = /^https?:\/\/[^/]+\/.*api\.php$/

interface ProfileSnapshot {
  userId: number
  name: string
  site: { name: string; apiUrl: string; articlePath: string }
  /** Highest event id counted */
  lastId: number
  /** When D1 was last read */
  checkedAt: number
  firstAt: number | null
  total: number
  features: Record<string, number>
  pages: Record<string, number>
  /** UTC hour (epoch seconds / 3600) → count; empty hours left out */
  hours: Record<string, number>
}

interface AggregateRow {
  feature: string
  page: string | null
  hour: number
  count: number
  firstAt: number
  maxId: number
}

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Access-Control-Allow-Origin': '*' },
  })

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const siteApi = String(query.siteApi || '').trim()
  const mwUserId = parseInt(String(query.mwUserId || '0'))
  if (!WIKI_API_REGEXP.test(siteApi) || !mwUserId) {
    return json({ error: 'invalid_params' }, 400)
  }

  const kv = useKV(event)
  const drizzle = useDrizzle(event)
  const now = getNowSeconds()

  // (siteApi, mwUserId) → internal user id never changes once found
  const mapKey = `${USER_MAP_PREFIX}:${siteApi}:${mwUserId}`
  let userId = Number((await kv?.get(mapKey)) || 0)
  if (!userId) {
    const site = await findWikiSite(event, siteApi)
    const user =
      site &&
      (await findWikiUser(
        event,
        site.isMigrated ? [site.original.id, site.current.id] : [site.current.id],
        mwUserId
      ))
    if (!user) return json({ error: 'user_not_found' }, 404)
    userId = user.id
    await kv?.put(mapKey, String(userId), { expirationTtl: USER_MAP_TTL })
  }

  const snapshotKey = `${SNAPSHOT_PREFIX}:${userId}`
  let snapshot = (await kv?.get(snapshotKey, 'json')) as ProfileSnapshot | null
  let cached = true

  if (!snapshot || now - snapshot.checkedAt >= REFRESH_AFTER) {
    cached = false
    const [info] = await drizzle
      .select({ user: wikiUserTable, site: wikiSiteTable })
      .from(wikiUserTable)
      .innerJoin(wikiSiteTable, eq(wikiSiteTable.id, wikiUserTable.siteId))
      .where(eq(wikiUserTable.id, userId))
      .limit(1)
    if (!info) return json({ error: 'user_not_found' }, 404)

    const base: ProfileSnapshot = snapshot ?? {
      userId,
      name: info.user.name,
      site: info.site,
      lastId: 0,
      checkedAt: 0,
      firstAt: null,
      total: 0,
      features: {},
      pages: {},
      hours: {},
    }
    // A first scan reads every event of the user; later ones only the recent index range
    const since = snapshot ? snapshot.checkedAt - LATE_EVENT_WINDOW : 0
    const rows = await drizzle.all<AggregateRow>(sql`
      SELECT feature, page_name AS page, created_at / 3600 AS hour, COUNT(*) AS count,
        MIN(created_at) AS firstAt, MAX(id) AS maxId
      FROM event_log
      WHERE user_id = ${userId} AND created_at >= ${since} AND id > ${base.lastId}
      GROUP BY feature, page_name, created_at / 3600
    `)
    snapshot = merge({ ...base, name: info.user.name, site: info.site, checkedAt: now }, rows, now)
    await kv?.put(snapshotKey, JSON.stringify(snapshot))
  }

  return json({
    user: { name: snapshot.name, site: snapshot.site },
    firstAt: snapshot.firstAt,
    total: snapshot.total,
    features: snapshot.features,
    pages: Object.entries(snapshot.pages)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, count]) => ({ name, count })),
    hours: snapshot.hours,
    rank30d: await rankOf(kv, userId),
    updatedAt: snapshot.checkedAt,
    cached,
  })
})

function merge(snapshot: ProfileSnapshot, rows: AggregateRow[], now: number): ProfileSnapshot {
  const { features, pages, hours } = snapshot
  for (const row of rows) {
    snapshot.total += row.count
    snapshot.lastId = Math.max(snapshot.lastId, row.maxId)
    snapshot.firstAt =
      snapshot.firstAt === null ? row.firstAt : Math.min(snapshot.firstAt, row.firstAt)
    features[row.feature] = (features[row.feature] ?? 0) + row.count
    if (row.page) pages[row.page] = (pages[row.page] ?? 0) + row.count
    hours[row.hour] = (hours[row.hour] ?? 0) + row.count
  }
  // Bounded so the KV value stays small: drop the least visited pages and hours past 400 days
  const pageEntries = Object.entries(pages)
  if (pageEntries.length > MAX_PAGES) {
    snapshot.pages = Object.fromEntries(pageEntries.sort((a, b) => b[1] - a[1]).slice(0, MAX_PAGES))
  }
  const oldest = Math.floor(now / ONE_HOUR) - HOURS_KEPT
  for (const hour of Object.keys(hours)) {
    if (Number(hour) < oldest) delete hours[hour]
  }
  return snapshot
}

/** Rank on the global last-30-days board the cron job keeps; null when not on it */
async function rankOf(kv: any, userId: number) {
  const board = (await kv?.get(`${PRECALC_KEY_PREFIX}:leaderboard:user:last_30d`, 'json')) as {
    data: { userId: number; count: number }[]
  } | null
  const index = board?.data.findIndex((row) => row.userId === userId) ?? -1
  return index < 0 ? null : { rank: index + 1, count: board!.data[index]!.count }
}
