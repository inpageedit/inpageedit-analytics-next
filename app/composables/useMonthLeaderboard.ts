import type {
  AnalyticsLeaderboardSiteItem,
  AnalyticsLeaderboardUserItem,
  AnalyticsMonthlyLeaderboardResponse,
  AnalyticsResponse,
} from '#shared/types/AnalyticsResponse'

type Kind = 'site' | 'user'
type ItemOf<K extends Kind> = K extends 'site'
  ? AnalyticsLeaderboardSiteItem
  : AnalyticsLeaderboardUserItem

/** `?month=` value for this month so far */
export const CURRENT_MONTH = 'current'
/** With fewer live entries (early in a month) the page opens on the latest settled month */
const MIN_LIVE_ENTRIES = 10
const PAGE_SIZE = 50

const formatMonth = (month: string) => {
  const [year, mon] = month.split('-')
  return `${year} 年 ${Number(mon)} 月`
}

/**
 * A leaderboard by UTC month: this month so far (live, paged), or a settled month from the
 * cron job. `?month=` picks one; without it the page shows this month unless it is still thin.
 *
 * Await `ready` in the page's setup, not in here: code after an await inside a composable runs
 * without the Nuxt instance, and the second fetch then throws during SSR.
 */
export function useMonthLeaderboard<K extends Kind>(kind: K) {
  const route = useRoute()
  const router = useRouter()
  const chosen = computed(() =>
    typeof route.query.month === 'string' ? route.query.month : undefined
  )

  const now = Date.now()
  const today = new Date(now)
  const monthStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)

  const offset = ref(0)
  const liveItems = ref<ItemOf<K>[]>([]) as Ref<ItemOf<K>[]>
  const live = useFetch<AnalyticsResponse<ItemOf<K>[]>>(`/api/v6/leaderboard/${kind}`, {
    query: computed(() => ({
      start: Math.floor(monthStart / 1000),
      end: Math.floor(now / 1000),
      limit: PAGE_SIZE,
      offset: offset.value,
    })),
  })
  watch(
    () => live.data.value?.data,
    (rows) => {
      if (!rows) return
      liveItems.value = offset.value === 0 ? rows : [...liveItems.value, ...rows]
    },
    { immediate: true }
  )

  // Without a month the API answers with the latest month that has events
  const settled = useFetch<AnalyticsMonthlyLeaderboardResponse>(
    '/api/v6/leaderboard/monthly',
    {
      query: computed(() => ({
        month: chosen.value && chosen.value !== CURRENT_MONTH ? chosen.value : undefined,
      })),
    }
  )
  const settledMonths = computed<string[]>(
    () =>
      settled.data.value?.months ??
      (settled.error.value?.data as { months?: string[] } | undefined)?.months ??
      []
  )

  const showsLive = computed(
    () =>
      chosen.value === CURRENT_MONTH ||
      (!chosen.value &&
        (liveItems.value.length >= MIN_LIVE_ENTRIES || !settled.data.value))
  )
  const settledBoard = computed(() => (showsLive.value ? undefined : settled.data.value?.data))

  const items = computed<ItemOf<K>[] | undefined>(() =>
    showsLive.value
      ? liveItems.value
      : (settledBoard.value?.[kind === 'site' ? 'sites' : 'users'] as ItemOf<K>[] | undefined)
  )
  const pending = computed(() =>
    showsLive.value ? live.pending.value && offset.value === 0 : settled.pending.value
  )
  const hasMore = computed(() => showsLive.value && !!live.data.value?.pager?.hasMore)

  const loadingMore = ref(false)
  const loadMore = async () => {
    if (loadingMore.value || !hasMore.value) return
    loadingMore.value = true
    offset.value += PAGE_SIZE
    await live.refresh()
    loadingMore.value = false
  }

  const options = computed(() => [
    { label: '本月（实时）', value: CURRENT_MONTH },
    ...[...settledMonths.value].reverse().map((month) => ({ label: formatMonth(month), value: month })),
  ])
  const selected = computed({
    get: () => (showsLive.value ? CURRENT_MONTH : (chosen.value ?? settledBoard.value?.month)),
    set: (value) => router.replace({ query: { ...route.query, month: value } }),
  })

  const period = computed(() => {
    if (showsLive.value) {
      const start = new Date(monthStart).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
      return `${start}（UTC）至今`
    }
    const month = settledBoard.value?.month ?? chosen.value
    return month ? `${formatMonth(month)}（已定版）` : ''
  })

  const ready = Promise.all([live, settled])

  return { ready, items, pending, hasMore, loadingMore, loadMore, options, selected, showsLive, period }
}
