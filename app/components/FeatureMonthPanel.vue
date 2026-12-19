<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-clock" class="w-5 h-5 text-gray-500" />
          <span class="font-semibold text-gray-900 dark:text-white">一天里大家在用什么</span>
          <span class="text-sm text-gray-500 dark:text-gray-400">
            （{{ dayOffset === 8 ? '北京时间' : 'UTC' }}）
          </span>
        </div>
        <USelect v-if="options.length" v-model="selected" :items="options" class="w-48" />
      </div>
    </template>

    <div v-if="status === 'idle' || status === 'pending'" class="p-6">
      <USkeleton class="h-64" />
    </div>
    <div v-else-if="!usage" class="p-6 text-center text-gray-500 dark:text-gray-400">
      暂无数据
    </div>
    <div v-else class="space-y-8 p-4">
      <div ref="container" style="width: 100%; height: 360px"></div>

      <div class="space-y-4">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h3 class="font-semibold text-gray-900 dark:text-white">从哪里打开</h3>
          <div class="flex items-center gap-4 text-sm text-gray-600 dark:text-gray-400">
            <span v-for="part in ENTRY_PARTS" :key="part.key" class="flex items-center gap-1">
              <span class="inline-block w-3 h-3 rounded-sm" :class="part.color" />
              {{ part.label }}
            </span>
          </div>
        </div>
        <div v-for="row in entries" :key="row.id" class="space-y-1">
          <div class="flex justify-between text-sm">
            <span class="text-gray-700 dark:text-gray-300">{{ row.label }}</span>
            <span class="text-gray-500 dark:text-gray-400">打开 {{ formatNumber(row.opens) }} 次</span>
          </div>
          <div class="flex h-4 w-full overflow-hidden rounded bg-gray-100 dark:bg-gray-800">
            <div
              v-for="part in ENTRY_PARTS"
              :key="part.key"
              :class="part.color"
              :style="{ width: `${share(row[part.key], row)}%` }"
              :title="`${part.label}：${formatNumber(row[part.key])} 次（${share(row[part.key], row)}%）`"
            />
          </div>
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          「其他」包括页面上的编辑链接、从别的功能里打开、快捷键等，等于打开次数减去工具盒和文中链接的点击，是估算值。
        </p>
        <p v-if="submitRate !== null" class="text-sm text-gray-600 dark:text-gray-400">
          快速编辑提交率：<span class="font-semibold text-gray-900 dark:text-white">{{ submitRate }}%</span>
          （打开编辑框后真正提交了编辑的比例）
        </p>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import type { EChartsOption } from 'echarts'
import type { AnalyticsFeatureUsageResponse } from '#shared/types/AnalyticsResponse'
import {
  entriesOf,
  groupHours,
  groupLabel,
  rotateHours,
  totalsOf,
  visibleGroups,
  type FeatureEntries,
} from '#shared/utils/featureGroups'
import { getBrowserDayOffset, type StatsDayOffset } from '#shared/utils/statsCache'

const ENTRY_PARTS = [
  { key: 'toolbox', label: '工具盒', color: 'bg-blue-500' },
  { key: 'inArticle', label: '文中链接', color: 'bg-emerald-500' },
  { key: 'other', label: '其他（估算）', color: 'bg-gray-400' },
] as const

/** Empty means the latest settled month */
const month = ref('')
const { data, status } = useFetch<AnalyticsFeatureUsageResponse>('/api/v6/usage/features', {
  query: computed(() => ({ month: month.value || undefined })),
  server: false,
})

// Hours are stored in UTC; the browser's zone is only known on the client
const dayOffset = ref<StatsDayOffset>(0)
onMounted(() => (dayOffset.value = getBrowserDayOffset()))

const usage = computed(() => data.value?.data)
// Fetched on the client only, so the server renders the skeleton rather than "no data"

const options = computed(() => {
  const months = data.value?.months ?? []
  return [
    { label: '本月（截至目前）', value: 'current' },
    ...[...months].reverse().map((value) => {
      const [year, mon] = value.split('-')
      return { label: `${year} 年 ${Number(mon)} 月`, value }
    }),
  ]
})
const selected = computed({
  get: () => (usage.value?.partial ? 'current' : (usage.value?.month ?? month.value)),
  set: (value: string) => (month.value = value),
})

const totals = computed(() => (usage.value ? totalsOf(usage.value.hours) : {}))
const entries = computed(() => entriesOf(totals.value))
const submitRate = computed(() => {
  const opens = totals.value['quick-edit'] ?? 0
  const submits = totals.value['quick-edit/submit'] ?? 0
  return opens ? Math.round((submits / opens) * 100) : null
})

const share = (count: number, row: FeatureEntries) => {
  const whole = row.toolbox + row.inArticle + row.other
  return whole ? Math.round((count / whole) * 100) : 0
}
const formatNumber = (num: number) => new Intl.NumberFormat('zh-CN').format(num)

const container = ref<HTMLDivElement | null>(null)

useEChart(container, (): EChartsOption | null => {
  if (!usage.value) return null
  const grouped = groupHours(usage.value.hours)
  const groupSums = Object.fromEntries(
    Object.entries(grouped).map(([id, counts]) => [id, counts.reduce((a, b) => a + b, 0)])
  )
  const { ids, seriesOf } = visibleGroups(groupSums)
  const series = ids.map((id) => {
    const counts = Array<number>(24).fill(0)
    for (const [group, hours] of Object.entries(grouped)) {
      if (seriesOf(group) === id) hours.forEach((count, hour) => (counts[hour]! += count))
    }
    return {
      name: groupLabel(id),
      type: 'bar' as const,
      stack: 'total',
      emphasis: { focus: 'series' as const },
      data: rotateHours(counts, dayOffset.value),
    }
  })
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, order: 'seriesDesc' },
    legend: { type: 'scroll', top: 0 },
    grid: { left: '3%', right: '4%', bottom: '3%', top: 40, containLabel: true },
    xAxis: {
      type: 'category',
      data: Array.from({ length: 24 }, (_, hour) => `${hour} 点`),
    },
    yAxis: { type: 'value' },
    series,
  }
})
</script>
