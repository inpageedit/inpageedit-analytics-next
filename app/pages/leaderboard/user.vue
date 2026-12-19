<template>
  <div class="space-y-8">
    <!-- 页面标题 -->
    <div class="space-y-3">
      <!-- 面包屑导航 -->
      <UBreadcrumb :items="breadcrumbItems" />

      <div class="space-y-2">
        <div class="flex items-center gap-3">
          <UIcon name="i-heroicons-user-group" class="w-8 h-8 text-green-500" />
          <h1 class="text-3xl font-bold text-gray-900 dark:text-white">
            用户排行榜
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
      title="用户活跃排名"
      unit="位用户"
      :has-more="leaderboard?.pager?.hasMore"
      :loading-more="loadingMore"
      @load-more="loadMore"
    >
      <template #item-content="{ item }">
        <NuxtLink
          :to="`/user/${item.userId}`"
          class="group flex items-center gap-2"
        >
          <h3
            class="text-lg font-semibold text-gray-900 dark:text-white group-hover:text-primary transition-colors truncate"
          >
            {{ item.user?.name || `用户 #${item.userId}` }}
          </h3>
        </NuxtLink>
        <div class="flex items-center gap-2 mt-1">
          <p class="text-sm text-gray-500 dark:text-gray-400 truncate">
            来自
            <NuxtLink
              v-if="item.site"
              :to="`/site/${item.site.id}`"
              class="hover:text-primary transition-colors"
            >
              {{ item.site.name }}
            </NuxtLink>
            <span v-else>未知站点</span>
          </p>
        </div>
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
      <ul
        class="list-disc list-inside space-y-2 text-sm text-gray-600 dark:text-gray-400"
      >
        <li>
          统计时间范围为最近 30 天（{{ formatDate(startTime) }} 至
          {{ formatDate(endTime) }}）
        </li>
        <li>按用户使用 InPageEdit 的总次数排序</li>
        <li>点击用户名称可查看该用户的详细统计信息</li>
        <li>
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
        </li>
      </ul>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import { STATS_CACHE_SECONDS } from '#shared/utils/statsCache'
import type {
  AnalyticsLeaderboardUserResponse,
  AnalyticsLeaderboardUserItem,
} from '#shared/types/AnalyticsResponse'

useHead({
  title: '用户排行榜',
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
const allItems = ref<AnalyticsLeaderboardUserItem[]>([])

const {
  data: leaderboard,
  pending,
  refresh,
} = await useFetch<AnalyticsLeaderboardUserResponse>(
  '/api/v6/leaderboard/user',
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
    label: '用户排行榜',
    to: '#',
    icon: 'i-heroicons-user-group',
  },
]
</script>
