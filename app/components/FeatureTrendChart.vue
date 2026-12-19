<template>
  <UCard>
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-heroicons-chart-bar" class="w-5 h-5 text-gray-500" />
        <span class="font-semibold text-gray-900 dark:text-white">功能月度趋势</span>
        <span class="text-sm text-gray-500 dark:text-gray-400">（按 UTC 月，本月截至目前）</span>
      </div>
    </template>
    <div v-if="status === 'idle' || status === 'pending'" class="p-6">
      <USkeleton class="h-64" />
    </div>
    <div v-else class="p-4">
      <div ref="container" style="width: 100%; height: 380px"></div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import type { EChartsOption } from 'echarts'
import type { AnalyticsFeatureTrendResponse } from '#shared/types/AnalyticsResponse'
import { groupLabel, groupTotals, visibleGroups } from '#shared/utils/featureGroups'

const { data, status } = useFetch<AnalyticsFeatureTrendResponse>('/api/v6/usage/features/trend', {
  server: false,
})

const container = ref<HTMLDivElement | null>(null)

useEChart(container, (): EChartsOption | null => {
  const months = data.value?.data
  if (!months?.length) return null
  const perMonth = months.map((month) => groupTotals(month.counts))
  const overall: Record<string, number> = {}
  for (const totals of perMonth) {
    for (const [id, count] of Object.entries(totals)) overall[id] = (overall[id] ?? 0) + count
  }
  const { ids, seriesOf } = visibleGroups(overall)
  const series = ids.map((id) => ({
    name: groupLabel(id),
    type: 'line' as const,
    stack: 'total',
    areaStyle: {},
    smooth: true,
    symbol: 'none',
    emphasis: { focus: 'series' as const },
    data: perMonth.map((totals) =>
      Object.entries(totals)
        .filter(([group]) => seriesOf(group) === id)
        .reduce((sum, [, count]) => sum + count, 0)
    ),
  }))
  return {
    tooltip: { trigger: 'axis', order: 'seriesDesc' },
    legend: { type: 'scroll', top: 0 },
    grid: { left: '3%', right: '4%', bottom: '3%', top: 40, containLabel: true },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: months.map((month) => (month.partial ? `${month.month}（截至目前）` : month.month)),
    },
    yAxis: { type: 'value' },
    series,
  }
})
</script>
