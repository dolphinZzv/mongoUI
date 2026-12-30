export interface DashboardConfig {
  id: string
  name: string
  order?: string[]
  spans?: Record<string, number>
  hidden?: string[]
  filter?: string
  /** Rolling time window in minutes; null keeps each chart's own setting. */
  range?: number | null
  refresh?: number
  updatedAt?: string
  updatedBy?: string
}

export interface DashboardList {
  version: number
  dashboards: DashboardConfig[]
}
