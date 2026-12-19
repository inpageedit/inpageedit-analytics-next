import * as echarts from 'echarts'

/**
 * Draw an ECharts option into a container once it is mounted, redraw when the option changes,
 * and follow the container's size. A null option leaves the chart empty.
 */
export function useEChart(
  container: Ref<HTMLElement | null>,
  option: () => echarts.EChartsOption | null
) {
  let chart: echarts.ECharts | null = null
  let observer: ResizeObserver | null = null

  onMounted(() => {
    watch(
      [container, option],
      ([el, value]) => {
        if (!el || !value) return
        if (!chart || chart.getDom() !== el) {
          chart?.dispose()
          observer?.disconnect()
          chart = echarts.init(el)
          observer = new ResizeObserver(() => chart?.resize())
          observer.observe(el)
        }
        chart.setOption(value, { notMerge: true })
      },
      { immediate: true }
    )
  })

  onBeforeUnmount(() => {
    observer?.disconnect()
    chart?.dispose()
  })
}
