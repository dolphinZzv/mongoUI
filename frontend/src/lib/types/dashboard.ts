export interface DashboardConfig {
  id: string
  name: string
  order?: string[]
  spans?: Record<string, number>
  rowSpans?: Record<string, number>
  hidden?: string[]
  filter?: string
  /** Custom grid columns (0/undefined = responsive 2/3 default). */
  columns?: number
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
