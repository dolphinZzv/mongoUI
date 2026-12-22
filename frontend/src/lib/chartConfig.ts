import { formatBytes, isPlainObject } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

import { toDate } from "./chartDate"

export type ChartType = "bar" | "line" | "area" | "pie" | "hbar" | "scatter" | "combo"
export type ChartAggregate = "none" | "count" | "sum" | "avg" | "min" | "max"
export type ChartSort = "none" | "asc" | "desc"
export type ChartTimeBucket = "none" | "auto" | "day" | "week" | "month" | "quarter" | "year"
export type ChartNumberFormat = "auto" | "plain" | "percent" | "currency"
export type ChartTimeZone = "utc" | "local"
export type ChartAxisScale = "none" | "k" | "m" | "b" | "bytes"
export type ChartAlertOperator = "off" | "above" | "below"
export type ChartXAxisFormat =
  | "auto"
  | "number"
  | "compact"
  | "percent"
  | "date"
  | "datetime"
  | "year"
  | "month"

export interface ChartConfig {
  type: ChartType
  x: string
  y: string[]
  aggregate: ChartAggregate
  sort: ChartSort
  limit: number
  /** Optional categorical field that becomes the series (stacked bars / lines). */
  group: string
  /** Draw bar series on top of each other instead of side by side. */
  stacked: boolean
  /** Truncate temporal x values into buckets instead of one point per value. */
  timeBucket: ChartTimeBucket
  /** Merge categories beyond `limit` into a single "Other" category. */
  others: boolean
  /** Print numeric labels on bars/slices. */
  showValues: boolean
  /** How values are rendered on axes, labels, tooltips and the data table. */
  numberFormat: ChartNumberFormat
  /** Optional unit shown next to values; for currency it is used as a prefix. */
  unit: string
  /** Fixed decimal places; null keeps compact automatic formatting. */
  decimals: number | null
  /** Optional chart title shown above the plot. */
  title: string
  /** Normalise stacked bars to 100%. */
  percentStacked: boolean
  /** Optional horizontal reference line, in value units. */
  referenceLine: number | null
  /** Bucket dates in UTC or the viewer's local time zone. */
  timeZone: ChartTimeZone
  /** Display conversion applied to the Y axis, labels and tooltips. */
  yAxisScale: ChartAxisScale
  /** How category labels on the X axis are rendered. */
  xAxisFormat: ChartXAxisFormat
  /** Automatic refresh interval in seconds; 0 disables it. */
  refreshInterval: number
  /** Rolling time window in minutes applied to a temporal X field; 0 = all data. */
  liveWindowMinutes: number
  /** Client-side threshold alert evaluated on every refresh. */
  alertOperator: ChartAlertOperator
  alertThreshold: number | null
}

export interface ChartSeries {
  name: string
  values: number[]
}

export interface ChartData {
  categories: string[]
  series: ChartSeries[]
  /** Original (unformatted) value per category, used for click-to-filter. */
  rawCategories: unknown[]
  /** Start/end ISO timestamps for bucketed categories, used for drill-down. */
  ranges?: ({ start: string; end: string } | undefined)[]
}

/** One point for a scatter plot; scatter uses a separate numeric x axis. */
/** A named chart configuration stored locally or shared through the server. */
export interface SavedChartView {
  id: string
  name: string
  config: ChartConfig
  filter?: string
  pinned?: boolean
  shared?: boolean
  updatedAt?: string
  updatedBy?: string
}

export interface ScatterPoint {
  x: number
  y: number
  label: string
  group: string
}

const CHART_TYPE_VALUES: ChartType[] = ["bar", "hbar", "line", "area", "pie", "scatter", "combo"]
const AGGREGATE_VALUES: ChartAggregate[] = ["none", "count", "sum", "avg", "min", "max"]
const SORT_VALUES: ChartSort[] = ["none", "asc", "desc"]
const BUCKET_VALUES: ChartTimeBucket[] = ["none", "auto", "day", "week", "month", "quarter", "year"]

/** Validates persisted/shared config so a stale or tampered value cannot break rendering. */
export function normalizeChartConfig(input: unknown): ChartConfig {
  const raw = (input && typeof input === "object" ? input : {}) as Partial<ChartConfig>
  return {
    type: CHART_TYPE_VALUES.includes(raw.type as ChartType) ? (raw.type as ChartType) : "line",
    x: typeof raw.x === "string" ? raw.x : "",
    y: Array.isArray(raw.y) ? raw.y.filter((field): field is string => typeof field === "string") : [],
    aggregate: AGGREGATE_VALUES.includes(raw.aggregate as ChartAggregate)
      ? (raw.aggregate as ChartAggregate)
      : "count",
    sort: SORT_VALUES.includes(raw.sort as ChartSort) ? (raw.sort as ChartSort) : "none",
    limit:
      typeof raw.limit === "number" && Number.isFinite(raw.limit) && raw.limit > 0
        ? Math.min(Math.floor(raw.limit), 500)
        : 20,
    group: typeof raw.group === "string" ? raw.group : "",
    stacked: Boolean(raw.stacked),
    timeBucket: BUCKET_VALUES.includes(raw.timeBucket as ChartTimeBucket)
      ? (raw.timeBucket as ChartTimeBucket)
      : "none",
    others: raw.others !== false,
    showValues: Boolean(raw.showValues),
    numberFormat: ["auto", "plain", "percent", "currency"].includes(raw.numberFormat as string)
      ? (raw.numberFormat as ChartNumberFormat)
      : "auto",
    unit: typeof raw.unit === "string" ? raw.unit : "",
    decimals:
      typeof raw.decimals === "number" && Number.isFinite(raw.decimals)
        ? Math.max(0, Math.min(6, Math.floor(raw.decimals)))
        : null,
    title: typeof raw.title === "string" ? raw.title : "",
    percentStacked: Boolean(raw.percentStacked),
    referenceLine:
      typeof raw.referenceLine === "number" && Number.isFinite(raw.referenceLine)
        ? raw.referenceLine
        : null,
    timeZone: raw.timeZone === "local" ? "local" : "utc",
    yAxisScale: ["none", "k", "m", "b", "bytes"].includes(raw.yAxisScale as string)
      ? (raw.yAxisScale as ChartAxisScale)
      : "none",
    xAxisFormat: [
      "auto",
      "number",
      "compact",
      "percent",
      "date",
      "datetime",
      "year",
      "month",
    ].includes(raw.xAxisFormat as string)
      ? (raw.xAxisFormat as ChartXAxisFormat)
      : "auto",
    refreshInterval:
      typeof raw.refreshInterval === "number" &&
      Number.isFinite(raw.refreshInterval) &&
      raw.refreshInterval > 0
        ? Math.min(Math.floor(raw.refreshInterval), 3600)
        : 0,
    liveWindowMinutes:
      typeof raw.liveWindowMinutes === "number" &&
      Number.isFinite(raw.liveWindowMinutes) &&
      raw.liveWindowMinutes > 0
        ? Math.min(Math.floor(raw.liveWindowMinutes), 10080)
        : 0,
    alertOperator: ["off", "above", "below"].includes(raw.alertOperator as string)
      ? (raw.alertOperator as ChartAlertOperator)
      : "off",
    alertThreshold:
      typeof raw.alertThreshold === "number" && Number.isFinite(raw.alertThreshold)
        ? raw.alertThreshold
        : null,
  }
}

/** Resolves the "auto" bucket from the time span of the sampled documents. */
export function resolveTimeBucket(
  documents: MongoDocument[],
  column: string,
  bucket: ChartTimeBucket,
): ChartTimeBucket {
  if (bucket !== "auto") return bucket
  const times = documents
    .map((doc) => toDate(doc[column]))
    .filter((date): date is Date => date !== null)
    .map((date) => date.getTime())
    .sort((a, b) => a - b)
  if (times.length < 2) return "day"
  const span = times[times.length - 1] - times[0]
  const day = 86_400_000
  if (span <= 21 * day) return "day"
  if (span <= 180 * day) return "week"
  if (span <= 730 * day) return "month"
  return "year"
}

function axisConversion(value: number, scale: ChartAxisScale): { value: number; suffix: string } {
  switch (scale) {
    case "k":
      return { value: value / 1_000, suffix: "k" }
    case "m":
      return { value: value / 1_000_000, suffix: "M" }
    case "b":
      return { value: value / 1_000_000_000, suffix: "B" }
    default:
      return { value, suffix: "" }
  }
}

/** Formats a value using the chart's axis conversion, number format and unit. */
export function formatChartValue(value: number, config: ChartConfig): string {
  if (config.yAxisScale === "bytes") return formatBytes(value)
  const converted = axisConversion(value, config.yAxisScale)
  if (config.numberFormat === "percent") {
    return `${(converted.value * 100).toFixed(config.decimals ?? 1)}%`
  }
  const text =
    config.decimals !== null
      ? converted.value.toFixed(config.decimals)
      : formatNumber(converted.value)
  const number = `${text}${converted.suffix}`
  if (!config.unit) return number
  return config.numberFormat === "currency" ? `${config.unit}${number}` : `${number} ${config.unit}`
}

/** Compact value formatter for axis ticks, honouring the same conversion. */
export function formatAxisValue(value: number, config: ChartConfig): string {
  if (config.yAxisScale === "bytes") return formatBytes(value)
  const converted = axisConversion(value, config.yAxisScale)
  if (config.numberFormat === "percent") return `${(converted.value * 100).toFixed(0)}%`
  const text =
    config.decimals !== null
      ? converted.value.toFixed(config.decimals)
      : formatNumber(converted.value)
  const number = `${text}${converted.suffix}`
  if (!config.unit) return number
  return config.numberFormat === "currency" ? `${config.unit}${number}` : `${number} ${config.unit}`
}

/** Palette backed by the theme's chart CSS variables. */
export const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--chart-7)",
  "var(--chart-8)",
]

export const DEFAULT_CHART_CONFIG: ChartConfig = {
  type: "line",
  x: "",
  y: [],
  aggregate: "count",
  sort: "none",
  limit: 20,
  group: "",
  stacked: false,
  timeBucket: "none",
  others: true,
  showValues: false,
  numberFormat: "auto",
  unit: "",
  decimals: null,
  title: "",
  percentStacked: false,
  referenceLine: null,
  timeZone: "utc",
  yAxisScale: "none",
  xAxisFormat: "auto",
  refreshInterval: 0,
  liveWindowMinutes: 0,
  alertOperator: "off",
  alertThreshold: null,
}

/** Distinct group values rendered as series; beyond this the largest win. */
export const MAX_GROUP_SERIES = 8

/** Converts a BSON / Extended JSON value to a number when possible. */
export function toNumeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean") return value ? 1 : 0
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed === "") return null
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : null
  }
  if (isPlainObject(value)) {
    for (const key of ["$numberInt", "$numberLong", "$numberDouble", "$numberDecimal"]) {
      if (key in value) {
        const n = Number(value[key])
        if (Number.isFinite(n)) return n
      }
    }
  }
  return null
}

/** Renders a value as a short, human friendly category label. */
export function formatCategory(value: unknown): string {
  if (value === null || value === undefined) return "null"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (keys.length === 1) {
      const key = keys[0]
      const inner = value[key]
      if (key === "$oid" || key === "$numberInt" || key === "$numberLong") {
        return String(inner)
      }
      if (key === "$numberDouble" || key === "$numberDecimal") return String(inner)
      if (key === "$date") {
        if (typeof inner === "string") return inner
        if (isPlainObject(inner) && "$numberLong" in inner) {
          return new Date(Number(inner.$numberLong)).toISOString()
        }
      }
    }
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/** Compact number formatting for axis labels and tooltips. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(2).replace(/\.?0+$/, "")
}
