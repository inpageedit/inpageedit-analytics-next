export interface AnalyticsResponse<T = any> {
  error?: boolean
  message?: string
  statusText?: string
  data: T
  filters: Record<string, any>
  pager?: {
    limit: number
    offset: number
    hasMore: boolean
  }
}

export interface AnalyticsUser {
  id: number
  name: string
  mwUserId: number
  siteId: number
  createdAt: number
  updatedAt: number
}

export interface AnalyticsSite {
  id: number
  name: string
  apiUrl: string
  articlePath: string
  migratedToId: number | null
  createdAt: number
  updatedAt: number
}

export interface AnalyticsRecentActivityItem {
  id: number
  pageName: string | null
  feature: string
  subtype: string | null
  coreVersion: string | null
  createdAt: number
  user: AnalyticsUser
  site: AnalyticsSite
}

export type AnalyticsRecentActivityResponse = AnalyticsResponse<AnalyticsRecentActivityItem[]>

export type AnalyticsTotalUsageResponse = AnalyticsResponse<{
  total: number
  users: number
  sites: number
}>

export type AnalyticsUserUsageResponse = AnalyticsResponse<{
  user: AnalyticsUser
  site: AnalyticsSite
  total: number
  features: Record<string, number>
}>

export type AnalyticsSiteUsageResponse = AnalyticsResponse<{
  site: AnalyticsSite
  total: number
}>

export interface AnalyticsDailyUsageItem {
  date: string
  count: number
}

export interface AnalyticsDailyUsageResponse extends AnalyticsResponse<AnalyticsDailyUsageItem[]> {
  /** The current day so far; data holds complete days only */
  today: AnalyticsDailyUsageItem
}

export interface AnalyticsLeaderboardSiteItem {
  siteId: number
  count: number
  site: AnalyticsSite | null
}

export type AnalyticsLeaderboardSiteResponse = AnalyticsResponse<AnalyticsLeaderboardSiteItem[]>

export interface AnalyticsLeaderboardUserItem {
  userId: number
  count: number
  user: AnalyticsUser | null
  site: AnalyticsSite | null
}

export type AnalyticsLeaderboardUserResponse = AnalyticsResponse<AnalyticsLeaderboardUserItem[]>

export interface AnalyticsMonthlyLeaderboard {
  /** UTC month, YYYY-MM */
  month: string
  total: number
  sites: AnalyticsLeaderboardSiteItem[]
  users: AnalyticsLeaderboardUserItem[]
  generatedAt: number
}

export interface AnalyticsMonthlyLeaderboardResponse {
  data: AnalyticsMonthlyLeaderboard
  /** Months with a leaderboard, oldest first */
  months: string[]
}

export interface AnalyticsFeatureUsageResponse {
  data: {
    /** UTC month, YYYY-MM */
    month: string
    /** Raw event key → counts by UTC hour of day */
    hours: Record<string, number[]>
    /** This month so far */
    partial: boolean
  }
  /** Settled months, oldest first */
  months: string[]
}

export interface AnalyticsFeatureTrendResponse {
  data: { month: string; counts: Record<string, number>; partial: boolean }[]
}
