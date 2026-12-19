/** Event key ("feature" or "feature/subtype") → counts by UTC hour of day (24 entries) */
export type FeatureHours = Record<string, number[]>

export interface FeatureGroup {
  id: string
  label: string
  match: (key: string) => boolean
}

const exactly =
  (...keys: string[]) =>
  (key: string) =>
    keys.includes(key)
const anyOf = (feature: string) => (key: string) => key === feature || key.startsWith(`${feature}/`)

/**
 * How raw event keys become chart series. One action logs several events (a toolbox click, the
 * open, the submit), so each group takes only the event that means "used once"; stacking every
 * event would count one action two or three times. The raw counts stay complete, so these rules
 * can change without recounting history.
 */
export const FEATURE_GROUPS: FeatureGroup[] = [
  { id: 'quick-edit', label: '快速编辑·打开', match: exactly('quick-edit') },
  { id: 'quick-edit-submit', label: '快速编辑·提交', match: exactly('quick-edit/submit') },
  { id: 'quick-diff', label: '快速差异', match: exactly('quick-diff/loaded') },
  { id: 'quick-preview', label: '快速预览', match: exactly('quick-preview/loaded') },
  { id: 'quick-redirect', label: '快速重定向', match: exactly('quick-redirect/submit') },
  { id: 'quick-move', label: '快速移动', match: exactly('quick-move/submit') },
  { id: 'quick-delete', label: '快速删除', match: anyOf('quick-delete') },
  { id: 'quick-upload', label: '快速上传', match: anyOf('quick-upload') },
  { id: 'quick-cat', label: '快速分类', match: anyOf('quick-cat') },
  { id: 'quick-usage', label: '页面用量', match: anyOf('quick-usage') },
  { id: 'plugin-store', label: '插件商店', match: anyOf('plugin-store') },
  { id: 'ipe-cli', label: 'IPE CLI', match: anyOf('ipe-cli') },
]

export const OTHER_GROUP = { id: 'other', label: '其他' }

/** Entry points (charted as entries instead) and events that are not feature use */
const NOT_FEATURES = ['toolbox', 'in-article-links', 'analytics', 'beacon', 'easter-egg'].map(anyOf)

/** Group id of an event key; `other` for unknown events, null for events that are not feature use */
export function groupOf(key: string): string | null {
  if (NOT_FEATURES.some((match) => match(key))) return null
  return FEATURE_GROUPS.find((group) => group.match(key))?.id ?? OTHER_GROUP.id
}

export const groupLabel = (id: string) =>
  FEATURE_GROUPS.find((group) => group.id === id)?.label ?? OTHER_GROUP.label

/** Sum each key's 24 hours */
export function totalsOf(hours: FeatureHours): Record<string, number> {
  return Object.fromEntries(
    Object.entries(hours).map(([key, counts]) => [key, counts.reduce((a, b) => a + b, 0)])
  )
}

/** Add up raw counts by group */
export function groupTotals(counts: Record<string, number>): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const [key, count] of Object.entries(counts)) {
    const id = groupOf(key)
    if (id) totals[id] = (totals[id] ?? 0) + count
  }
  return totals
}

/** Add up raw hourly counts by group */
export function groupHours(hours: FeatureHours): Record<string, number[]> {
  const grouped: Record<string, number[]> = {}
  for (const [key, counts] of Object.entries(hours)) {
    const id = groupOf(key)
    if (!id) continue
    const target = (grouped[id] ??= Array<number>(24).fill(0))
    counts.forEach((count, hour) => (target[hour]! += count))
  }
  return grouped
}

/**
 * Groups to draw, largest first: those under `minShare` of the whole fold into "other", which
 * comes last.
 */
export function visibleGroups(
  totals: Record<string, number>,
  minShare = 0.01
): {
  ids: string[]
  /** Group id → the series it is drawn in */
  seriesOf: (id: string) => string
} {
  const sum = Object.values(totals).reduce((a, b) => a + b, 0)
  const kept = Object.entries(totals)
    .filter(([id, count]) => id !== OTHER_GROUP.id && sum > 0 && count / sum >= minShare)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
  const folds = Object.keys(totals).some((id) => !kept.includes(id))
  return {
    ids: folds ? [...kept, OTHER_GROUP.id] : kept,
    seriesOf: (id) => (kept.includes(id) ? id : OTHER_GROUP.id),
  }
}

/** Shift UTC hour-of-day counts to a zone offsetHours ahead of UTC */
export function rotateHours(counts: number[], offsetHours: number): number[] {
  return counts.map((_, hour) => counts[(hour - offsetHours + 24) % 24] ?? 0)
}

/**
 * Features whose opening is logged, so their entry points can be estimated: the toolbox and
 * in-article link clicks are logged apart from the open and not linked to it, so "other" (edit
 * links, opened from another feature, shortcuts…) is whatever the two do not account for.
 */
export const ENTRY_FEATURES = [
  { id: 'quick-edit', label: '快速编辑', opens: 'quick-edit' },
  { id: 'quick-diff', label: '快速差异', opens: 'quick-diff/loaded' },
  { id: 'quick-preview', label: '快速预览', opens: 'quick-preview/loaded' },
]

export interface FeatureEntries {
  id: string
  label: string
  opens: number
  toolbox: number
  inArticle: number
  /** Estimated: opens minus the two logged entries, never below zero */
  other: number
}

export function entriesOf(counts: Record<string, number>): FeatureEntries[] {
  return ENTRY_FEATURES.map(({ id, label, opens: opensKey }) => {
    const opens = counts[opensKey] ?? 0
    const toolbox = counts[`toolbox/button-clicked#${id}`] ?? 0
    const inArticle = counts[`in-article-links/${id}`] ?? 0
    return { id, label, opens, toolbox, inArticle, other: Math.max(0, opens - toolbox - inArticle) }
  }).filter((row) => row.opens > 0)
}
