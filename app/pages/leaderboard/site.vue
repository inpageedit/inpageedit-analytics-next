<template>
  <div class="space-y-8">
    <!-- 页面标题 -->
    <div class="space-y-3">
      <!-- 面包屑导航 -->
      <UBreadcrumb :items="breadcrumbItems" />

      <div class="space-y-2">
        <div class="flex items-center gap-3">
          <UIcon name="i-heroicons-globe-alt" class="w-8 h-8 text-purple-500" />
          <h1 class="text-3xl font-bold text-gray-900 dark:text-white">
            站点排行榜
          </h1>
        </div>
        <p class="text-gray-600 dark:text-gray-400">
          统计时间段：{{ formatDate(startTime) }} - {{ formatDate(endTime) }}
          <span class="text-sm text-gray-500 dark:text-gray-500"
            >（最近 30 天）</span
          >
          <CacheDelayHint
            :max-delay-seconds="STATS_CACHE_SECONDS"
            reason="榜单数据使用缓存与定时预计算（每小时更新）"
          />
        </p>
      </div>
    </div>

    <!-- 排行榜卡片 -->
    <LeaderboardList
      :items="leaderboardWithMergedData?.data"
      :pending="pending"
      title="站点使用排名"
      unit="个站点"
      :has-more="leaderboard?.pager?.hasMore"
      :loading-more="loadingMore"
      @load-more="loadMore"
    >
      <template #item-content="{ item }">
        <NuxtLink :to="`/site/${item.siteId}`" class="group">
          <h3
            class="text-lg font-semibold text-gray-900 dark:text-white group-hover:text-primary transition-colors truncate"
          >
            {{ item.site?.name || `站点 #${item.siteId}` }}
          </h3>
        </NuxtLink>
        <a
          v-if="item.site?.apiUrl && item.site?.articlePath"
          :href="getWikiUrl(item.site.apiUrl, item.site.articlePath, '')?.href"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm text-gray-500 dark:text-gray-400 hover:text-primary transition-colors truncate inline-flex items-center gap-1 group"
        >
          {{ item.site.apiUrl }}
          <UIcon
            name="i-heroicons-arrow-top-right-on-square"
            class="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
          />
        </a>
      </template>
    </LeaderboardList>

    <!-- 说明信息 -->
    <UCard>
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-heroicons-information-circle"
            class="w-5 h-5 text-blue-500"
          />
          <span class="font-semibold text-gray-900 dark:text-white">
            说明
          </span>
        </div>
      </template>
      <div class="space-y-2 text-sm text-gray-600 dark:text-gray-400">
        <p>
          • 统计时间范围为最近 30 天（{{ formatDate(startTime) }} 至
          {{ formatDate(endTime) }}）
        </p>
        <p>• 按站点使用 InPageEdit 的总次数排序</p>
        <p>• 点击站点名称可查看该站点的详细统计信息</p>
        <p>
          •
          <UIcon
            name="i-heroicons-trophy"
            class="w-4 h-4 inline text-amber-500"
          />
          金牌、<UIcon
            name="i-heroicons-star-solid"
            class="w-4 h-4 inline text-gray-500"
          />
          银牌、<UIcon
            name="i-heroicons-star-solid"
            class="w-4 h-4 inline text-orange-500"
          />
          铜牌分别授予前三名
        </p>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import { STATS_CACHE_SECONDS } from '#shared/utils/statsCache'
import type {
  AnalyticsLeaderboardSiteResponse,
  AnalyticsLeaderboardSiteItem,
} from '#shared/types/AnalyticsResponse'
import { getWikiUrl } from '#shared/utils/getWikiUrl'

useHead({
  title: '站点排行榜',
})

// 计算最近30天的时间范围
const now = Date.now()
const endTime = now
const startTime = now - 30 * 24 * 60 * 60 * 1000 // 30天前
const startTimestamp = Math.floor(startTime / 1000)
const endTimestamp = Math.floor(endTime / 1000)

// 获取排行榜数据
const limit = ref(50)
const offset = ref(0)
const loadingMore = ref(false)
const allItems = ref<AnalyticsLeaderboardSiteItem[]>([])

const {
  data: leaderboard,
  pending,
  refresh,
} = await useFetch<AnalyticsLeaderboardSiteResponse>(
  '/api/v6/leaderboard/site',
  {
    query: computed(() => ({
      start: startTimestamp,
      end: endTimestamp,
      limit: limit.value,
      offset: offset.value,
    })),
  }
)

// 监听数据变化，合并数据
watch(
  () => leaderboard.value?.data,
  (newData) => {
    if (!newData) return
    if (offset.value === 0) {
      // 首次加载或重置时，替换数据
      allItems.value = newData
    } else {
      // 加载更多时，追加数据
      allItems.value = [...allItems.value, ...newData]
    }
  },
  { immediate: true }
)

// 使用合并后的数据
const leaderboardWithMergedData = computed(() => {
  if (!leaderboard.value) return null
  return {
    ...leaderboard.value,
    data: allItems.value,
  }
})

// 格式化数字
const formatNumber = (num: number) => {
  return new Intl.NumberFormat('zh-CN').format(num)
}

// 格式化日期
const formatDate = (timestamp: number) => {
  return new Date(timestamp).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

// 加载更多
const loadMore = async () => {
  if (loadingMore.value || !leaderboard.value?.pager?.hasMore) return
  loadingMore.value = true
  offset.value += limit.value
  await refresh()
  loadingMore.value = false
}

// 面包屑导航
const breadcrumbItems = [
  {
    label: '首页',
    to: '/',
    icon: 'i-heroicons-home',
  },
  {
    label: '排行榜',
    to: '/leaderboard',
    icon: 'i-heroicons-trophy',
  },
  {
    label: '站点排行榜',
    to: '#',
    icon: 'i-heroicons-globe-alt',
  },
]
</script>
