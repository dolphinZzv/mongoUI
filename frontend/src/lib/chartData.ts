import { isPlainObject } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

import {
  MAX_GROUP_SERIES,
  formatCategory,
  formatNumber,
  toNumeric,
  type ChartAggregate,
  type ChartConfig,
  type ChartData,
  type ChartSeries,
  type ChartTimeBucket,
  type ChartTimeZone,
  type ChartXAxisFormat,
  type ScatterPoint,
} from "./chartConfig"
import {
  isTemporalColumn,
  timeBucketEnd,
  timeBucketLabel,
  timeBucketStart,
  toDate,
} from "./chartDate"

function aggregateValues(values: number[], aggregate: ChartAggregate): number {
  if (values.length === 0) return 0
  switch (aggregate) {
    case "sum":
      return values.reduce((a, b) => a + b, 0)
    case "avg":
      return values.reduce((a, b) => a + b, 0) / values.length
    case "min":
      return Math.min(...values)
    case "max":
      return Math.max(...values)
    default:
      return values[values.length - 1] ?? 0
  }
}

/**
 * Turns a list of documents plus a chart config into plot-ready categories and
 * series. `count` ignores the y fields; every other aggregate groups by x.
 */
interface Bucket {
  start: Date
  end: Date
  label: string
}

function bucketOf(
  value: unknown,
  unit: ChartTimeBucket,
  timeZone: ChartTimeZone,
): Bucket | null {
  const date = toDate(value)
  if (!date) return null
  const start = timeBucketStart(date, unit, timeZone)
  return {
    start,
    end: timeBucketEnd(start, unit, timeZone),
    label: timeBucketLabel(start, unit, timeZone),
  }
}

/** Compares two category values as numbers, dates, then labels. */
function compareCategoryValues(
  aRaw: unknown,
  bRaw: unknown,
  aLabel: string,
  bLabel: string,
): number {
  const aNumber = toNumeric(aRaw)
  const bNumber = toNumeric(bRaw)
  if (aNumber !== null && bNumber !== null) return aNumber - bNumber
  const aDate = toDate(aRaw)
  const bDate = toDate(bRaw)
  if (aDate && bDate) return aDate.getTime() - bDate.getTime()
  if (isPlainObject(aRaw) && isPlainObject(bRaw) && "$oid" in aRaw && "$oid" in bRaw) {
    return String(aRaw.$oid).localeCompare(String(bRaw.$oid))
  }
  return aLabel.localeCompare(bLabel)
}

/** Categories with a natural order (numbers, dates, ObjectIds). */
function isOrderableCategory(raw: unknown): boolean {
  return (
    toNumeric(raw) !== null ||
    toDate(raw) !== null ||
    (isPlainObject(raw) && "$oid" in raw)
  )
}

/** Sort, limit and optionally merge the tail into an "Other" category. */
function finalizeChartData(
  categories: string[],
  series: ChartSeries[],
  rawCategories: unknown[],
  ranges: (Bucket | undefined)[] | undefined,
  config: ChartConfig,
  othersLabel: string,
): ChartData {
  let order = categories.map((_, index) => index)
  if (ranges && config.timeBucket !== "none") {
    order = order.sort((a, b) => {
      const ra = ranges[a]
      const rb = ranges[b]
      if (!ra || !rb) return a - b
      return ra.start.getTime() - rb.start.getTime() || a - b
    })
  } else if (config.sort === "none") {
    // The table is commonly sorted by _id descending; charts should not
    // inherit that. Numbers, dates and ObjectIds are ordered ascending, while
    // arbitrary labels keep their natural encounter order.
    if (rawCategories.every(isOrderableCategory)) {
      order = order.sort((a, b) =>
        compareCategoryValues(rawCategories[a], rawCategories[b], categories[a], categories[b]),
      )
    }
  } else if (series.length > 0) {
    const totals = categories.map((_, index) =>
      series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0),
    )
    order = order.sort((a, b) =>
      config.sort === "asc" ? totals[a] - totals[b] : totals[b] - totals[a],
    )
  }

  let ordered = order
  const cap = Math.max(1, config.limit)
  let merged: number[] = []
  if (order.length > cap) {
    ordered = order.slice(0, cap)
    merged = order.slice(cap)
  }

  const mergedValues = series.map((item) =>
    merged.reduce((sum, index) => sum + (item.values[index] ?? 0), 0),
  )
  const outCategories = ordered.map((index) => categories[index])
  const outRaw = ordered.map((index) => rawCategories[index])
  let outRanges = ranges ? ordered.map((index) => ranges[index]) : undefined
  let outSeries = series.map((item) => ({
    name: item.name,
    values: ordered.map((index) => item.values[index] ?? 0),
  }))

  if (merged.length > 0 && config.others) {
    outCategories.push(othersLabel)
    outRaw.push(undefined)
    if (outRanges) outRanges = [...outRanges, undefined]
    outSeries = outSeries.map((item, index) => ({
      name: item.name,
      values: [...item.values, mergedValues[index] ?? 0],
    }))
  }

  return {
    categories: outCategories,
    series: outSeries,
    rawCategories: outRaw,
    ranges: outRanges?.map((bucket) =>
      bucket ? { start: bucket.start.toISOString(), end: bucket.end.toISOString() } : undefined,
    ),
  }
}

/**
 * Turns a list of documents plus a chart config into plot-ready categories and
 * series. `count` ignores the y fields; every other aggregate groups by x.
 */
export function buildChartData(
  documents: MongoDocument[],
  config: ChartConfig,
  othersLabel = "Other",
): ChartData {
  const { x, y, aggregate, group, type } = config
  const temporal = isTemporalColumn(documents, x)
  const bucket = temporal && aggregate !== "none" ? config.timeBucket : "none"
  // A pie slice is already a category, so a second grouping dimension does not
  // apply; scatter is handled separately.
  const groupField = type === "pie" || type === "scatter" ? "" : group

  const labels: string[] = []
  const raws: unknown[] = []
  const ranges: (Bucket | undefined)[] = []
  const indexByLabel = new Map<string, number>()
  let hasRanges = false

  const categoryFor = (doc: MongoDocument): { label: string; raw: unknown; bucket?: Bucket } => {
    const value = x ? doc[x] : undefined
    if (bucket !== "none") {
      const entry = bucketOf(value, bucket, config.timeZone)
      if (entry) return { label: entry.label, raw: entry.start, bucket: entry }
    }
    return { label: formatCategory(value), raw: value }
  }

  const addCategory = (entry: { label: string; raw: unknown; bucket?: Bucket }): number => {
    const existing = indexByLabel.get(entry.label)
    if (existing !== undefined) return existing
    const index = labels.length
    labels.push(entry.label)
    raws.push(entry.raw)
    ranges.push(entry.bucket)
    if (entry.bucket) hasRanges = true
    indexByLabel.set(entry.label, index)
    return index
  }

  let series: ChartSeries[] = []

  if (groupField) {
    // group value -> category index -> documents
    const groups = new Map<string, Map<number, MongoDocument[]>>()
    for (const doc of documents) {
      const index = addCategory(categoryFor(doc))
      const groupKey = formatCategory(doc[groupField])
      let byCategory = groups.get(groupKey)
      if (!byCategory) {
        byCategory = new Map()
        groups.set(groupKey, byCategory)
      }
      const bucketDocs = byCategory.get(index)
      if (bucketDocs) bucketDocs.push(doc)
      else byCategory.set(index, [doc])
    }

    const measure = (docs: MongoDocument[]): number => {
      if (aggregate === "count" || y.length === 0) return docs.length
      const numbers = docs
        .map((doc) => toNumeric(doc[y[0]]))
        .filter((value): value is number => value !== null)
      if (numbers.length === 0) return 0
      return aggregateValues(numbers, aggregate)
    }

    series = [...groups.entries()]
      .map(([name, byCategory]) => ({
        name,
        byCategory,
        total: [...byCategory.values()].reduce((sum, docs) => sum + measure(docs), 0),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, MAX_GROUP_SERIES)
      .map(({ name, byCategory }) => ({
        name,
        values: labels.map((_, index) => measure(byCategory.get(index) ?? [])),
      }))
  } else {
    const groups = new Map<number, MongoDocument[]>()

    for (const doc of documents) {
      const index = addCategory(categoryFor(doc))
      const bucketDocs = groups.get(index)
      if (bucketDocs) bucketDocs.push(doc)
      else groups.set(index, [doc])
    }

    if (aggregate === "none") {
      // Raw: one point per document, capped by "Max points". Keep document
      // order rather than the label map so repeated labels stay aligned.
      const rawPoints = documents.slice(0, Math.max(1, config.limit))
      const orderedPoints = rawPoints.every((doc) => isOrderableCategory(x ? doc[x] : undefined))
        ? [...rawPoints].sort((a, b) =>
            compareCategoryValues(
              x ? a[x] : undefined,
              x ? b[x] : undefined,
              formatCategory(x ? a[x] : undefined),
              formatCategory(x ? b[x] : undefined),
            ),
          )
        : rawPoints
      const points = orderedPoints
      series = y.map((field) => ({
        name: field,
        values: points.map((doc) => toNumeric(doc[field]) ?? 0),
      }))
      if (series.length === 0 && points.length > 0) {
        series = [{ name: "count", values: points.map(() => 1) }]
      }
      return {
        categories: points.map((doc) => formatCategory(x ? doc[x] : undefined)),
        series,
        rawCategories: points.map((doc) => (x ? doc[x] : undefined)),
        ranges: undefined,
      }
    }

    if (aggregate === "count" || y.length === 0) {
      series = [
        {
          name: "count",
          values: labels.map((_, index) => groups.get(index)?.length ?? 0),
        },
      ]
    } else {
      series = y.map((field) => ({
        name: field,
        values: labels.map((_, index) => {
          const numbers = (groups.get(index) ?? [])
            .map((doc) => toNumeric(doc[field]))
            .filter((value): value is number => value !== null)
          return numbers.length === 0 ? 0 : aggregateValues(numbers, aggregate)
        }),
      }))
    }
  }

  return finalizeChartData(
    labels,
    series,
    raws,
    hasRanges ? ranges : undefined,
    config,
    othersLabel,
  )
}

/** Formats one X-axis category using the configured display format. */
export function formatXAxisLabel(
  raw: unknown,
  fallback: string,
  format: ChartXAxisFormat,
  locale: string,
  timeZone: ChartTimeZone,
): string {
  if (format === "auto") return fallback
  const tag = locale === "zh" ? "zh-CN" : "en-US"
  if (format === "date" || format === "datetime" || format === "year" || format === "month") {
    const date = toDate(raw)
    if (!date) return fallback
    const options: Intl.DateTimeFormatOptions = {
      ...(timeZone === "utc" ? { timeZone: "UTC" } : {}),
    }
    if (format === "year") options.year = "numeric"
    else if (format === "month") {
      options.year = "numeric"
      options.month = "2-digit"
    } else {
      options.year = "numeric"
      options.month = "2-digit"
      options.day = "2-digit"
      if (format === "datetime") {
        options.hour = "2-digit"
        options.minute = "2-digit"
      }
    }
    try {
      return new Intl.DateTimeFormat(tag, options).format(date)
    } catch {
      return fallback
    }
  }
  const numeric = toNumeric(raw)
  if (numeric === null) return fallback
  if (format === "percent") return `${(numeric * 100).toFixed(1)}%`
  if (format === "compact") return formatNumber(numeric)
  return numeric.toLocaleString(tag)
}

/** Applies the X-axis label format without touching raw values used for filters. */
export function applyXAxisFormat(
  data: ChartData,
  config: ChartConfig,
  locale: string,
): ChartData {
  if (config.xAxisFormat === "auto") return data
  return {
    ...data,
    categories: data.categories.map((label, index) =>
      formatXAxisLabel(
        data.rawCategories[index],
        label,
        config.xAxisFormat,
        locale,
        config.timeZone,
      ),
    ),
  }
}

/** Adds a moving "last N minutes" condition on a temporal X field. */
export function withLiveWindow(
  filter: unknown,
  field: string,
  minutes: number,
  now: number = Date.now(),
): unknown {
  if (!field || minutes <= 0) return filter ?? {}
  const since = new Date(now - minutes * 60_000).toISOString()
  const window = { [field]: { $gte: { $date: since } } }
  if (!filter || typeof filter !== "object" || Object.keys(filter as object).length === 0) {
    return window
  }
  return { $and: [filter, window] }
}

/** The time zone used by the server-side date expressions. */
export function chartTimeZone(config: ChartConfig): string {
  return config.timeZone === "local"
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    : "UTC"
}

/**
 * True when an aggregation error looks like a server that predates
 * `$dateTrunc` (MongoDB < 5.0 and API-compatible engines). The caller retries
 * with {@link buildChartPipeline}'s legacy date mode once.
 */
export function isDateOperatorUnsupported(message: string): boolean {
  return /\$dateTrunc/i.test(message) || /Unrecognized expression/i.test(message)
}

/**
 * `$dateTrunc` equivalent that only uses operators available since MongoDB
 * 3.6: `$convert`, `$dateFromParts`, `$year`/`$month`/`$dayOfMonth` and
 * `$subtract`. It returns the exact bucket start, so one grouped row still maps
 * to exactly one chart category.
 */
function legacyDateTrunc(x: string, unit: ChartTimeBucket, timeZoned: string): unknown {
  // $convert tolerates BSON dates, ISO strings and epoch numbers.
  const date = {
    $convert: { input: `$${x}`, to: "date", onError: null, onNull: null },
  }
  const parts = { date, timezone: timeZoned }
  const midnight = (year: unknown, month: unknown, day: unknown) => ({
    $dateFromParts: { year, month, day, timezone: timeZoned },
  })
  switch (unit) {
    case "week": {
      // Shift back to the Monday of the week, then rebuild that day at local
      // midnight so every document in a week shares one grouping key.
      // $dayOfWeek is 1 (Sunday) .. 7 (Saturday); Monday needs a 0-day shift.
      const sinceMonday = { $mod: [{ $add: [{ $dayOfWeek: parts }, 5] }, 7] }
      const monday = { $subtract: [date, { $multiply: [sinceMonday, 86_400_000] }] }
      const shifted = { date: monday, timezone: timeZoned }
      return midnight(
        { $year: shifted },
        { $month: shifted },
        { $dayOfMonth: shifted },
      )
    }
    case "quarter": {
      const month = { $month: parts }
      const start = {
        $add: [
          { $multiply: [{ $floor: { $divide: [{ $subtract: [month, 1] }, 3] } }, 3] },
          1,
        ],
      }
      return midnight({ $year: parts }, start, 1)
    }
    case "month":
      return midnight({ $year: parts }, { $month: parts }, 1)
    case "year":
      return midnight({ $year: parts }, 1, 1)
    default:
      return midnight({ $year: parts }, { $month: parts }, { $dayOfMonth: parts })
  }
}

/** Aggregation pipeline that produces the same shape as buildChartData remotely. */
export function buildChartPipeline(
  config: ChartConfig,
  filter: unknown,
  temporal: boolean,
  options: { legacyDates?: boolean } = {},
): unknown[] {
  const { x, y, aggregate, group, type } = config
  const unit = temporal && config.timeBucket !== "none" && aggregate !== "none"
    ? config.timeBucket
    : "none"
  const groupField = type === "pie" || type === "scatter" ? "" : group
  const timeZone = chartTimeZone(config)
  const xExpr =
    unit === "none"
      ? `$${x}`
      : options.legacyDates
        ? legacyDateTrunc(x, unit, timeZone)
        : {
            $dateTrunc: {
              // $convert tolerates BSON dates, ISO strings and epoch numbers; a
              // plain field reference would fail for string timestamps.
              date: { $convert: { input: `$${x}`, to: "date", onError: null, onNull: null } },
              unit,
              startOfWeek: "monday",
              timezone: timeZone,
            },
          }
  const accumulators: Record<string, unknown> = {}
  if (aggregate === "count" || y.length === 0) {
    accumulators.v0 = { $sum: 1 }
  } else {
    const fields = groupField ? y.slice(0, 1) : y
    fields.forEach((field, index) => {
      const op =
        aggregate === "sum"
          ? "$sum"
          : aggregate === "avg"
            ? "$avg"
            : aggregate === "min"
              ? "$min"
              : aggregate === "max"
                ? "$max"
                : "$sum"
      accumulators[`v${index}`] = { [op]: `$${field}` }
    })
  }

  const stages: unknown[] = []
  if (filter && typeof filter === "object" && Object.keys(filter as object).length > 0) {
    stages.push({ $match: filter })
  }
  stages.push({
    $group: {
      _id: { x: xExpr, g: groupField ? `$${groupField}` : null },
      ...accumulators,
    },
  })
  stages.push({ $sort: { "_id.x": 1, "_id.g": 1 } })
  return stages
}

/** Maps aggregation rows (as returned by /aggregate) back to chart data. */
export function chartDataFromRows(
  rows: MongoDocument[],
  config: ChartConfig,
  othersLabel = "Other",
): ChartData {
  const { y, aggregate, group, type } = config
  const temporal = config.timeBucket !== "none"
  const groupField = type === "pie" || type === "scatter" ? "" : group

  const labels: string[] = []
  const raws: unknown[] = []
  const ranges: (Bucket | undefined)[] = []
  const indexByLabel = new Map<string, number>()
  const seriesMaps = new Map<string, Map<number, number>>()

  for (const row of rows) {
    const id = (row._id ?? {}) as Record<string, unknown>
    const rawX = id.x
    const bucket = temporal ? bucketOf(rawX, config.timeBucket, config.timeZone) : null
    const label = bucket ? bucket.label : formatCategory(rawX)
    let index = indexByLabel.get(label)
    if (index === undefined) {
      index = labels.length
      indexByLabel.set(label, index)
      labels.push(label)
      raws.push(bucket ? bucket.start : rawX)
      ranges.push(bucket ?? undefined)
    }

    const fields = groupField ? [groupField] : aggregate === "count" || y.length === 0 ? [] : y
    if (groupField) {
      const name = formatCategory(id.g)
      let values = seriesMaps.get(name)
      if (!values) {
        values = new Map()
        seriesMaps.set(name, values)
      }
      values.set(index, toNumeric(row.v0) ?? 0)
    } else if (fields.length === 0) {
      let values = seriesMaps.get("count")
      if (!values) {
        values = new Map()
        seriesMaps.set("count", values)
      }
      values.set(index, toNumeric(row.v0) ?? 0)
    } else {
      fields.forEach((field, fieldIndex) => {
        let values = seriesMaps.get(field)
        if (!values) {
          values = new Map()
          seriesMaps.set(field, values)
        }
        values.set(index, toNumeric(row[`v${fieldIndex}`]) ?? 0)
      })
    }
  }

  const series = [...seriesMaps.entries()].map(([name, values]) => ({
    name,
    values: labels.map((_, index) => values.get(index) ?? 0),
  }))

  return finalizeChartData(
    labels,
    series,
    raws,
    ranges.some(Boolean) ? ranges : undefined,
    config,
    othersLabel,
  )
}

/**
 * Largest-Triangle-Three-Buckets downsampling for dense line/area charts. The
 * category order and both endpoints are preserved so trends keep their shape.
 */
export function downsampleChartData(data: ChartData, maxPoints: number): ChartData {
  const n = data.categories.length
  if (n <= maxPoints || maxPoints < 3 || data.series.length === 0) return data

  const totals = data.categories.map((_, index) =>
    data.series.reduce((sum, series) => sum + Math.abs(series.values[index] ?? 0), 0),
  )
  const sampled: number[] = [0]
  const bucketSize = (n - 2) / (maxPoints - 2)
  let anchor = 0

  for (let i = 0; i < maxPoints - 2; i++) {
    const start = Math.floor(i * bucketSize) + 1
    const end = Math.min(n, Math.floor((i + 1) * bucketSize) + 1)
    const nextStart = Math.floor((i + 1) * bucketSize) + 1
    const nextEnd = Math.min(n, Math.floor((i + 2) * bucketSize) + 1)

    let avgX = 0
    let avgY = 0
    let count = 0
    for (let j = nextStart; j < nextEnd; j++) {
      avgX += j
      avgY += totals[j]
      count++
    }
    if (count === 0) {
      avgX = n - 1
      avgY = totals[n - 1]
      count = 1
    }
    avgX /= count
    avgY /= count

    let bestArea = -1
    let best = start
    for (let j = start; j < end; j++) {
      const area = Math.abs(
        (anchor - avgX) * (totals[j] - totals[anchor]) -
          (anchor - j) * (avgY - totals[anchor]),
      )
      if (area > bestArea) {
        bestArea = area
        best = j
      }
    }
    sampled.push(best)
    anchor = best
  }
  sampled.push(n - 1)

  return {
    categories: sampled.map((index) => data.categories[index]),
    series: data.series.map((series) => ({
      name: series.name,
      values: sampled.map((index) => series.values[index] ?? 0),
    })),
    rawCategories: sampled.map((index) => data.rawCategories[index]),
    ranges: data.ranges ? sampled.map((index) => data.ranges![index]) : undefined,
  }
}

/** Scatter points from raw documents (x and the first y field must be numeric). */
export function buildScatterData(
  documents: MongoDocument[],
  config: ChartConfig,
): { points: ScatterPoint[]; xField: string; yField: string } {
  const xField = config.x
  const yField = config.y[0] ?? ""
  const points: ScatterPoint[] = []
  for (const doc of documents) {
    const x = toNumeric(doc[xField])
    const y = toNumeric(doc[yField])
    if (x === null || y === null) continue
    points.push({
      x,
      y,
      label: formatCategory(doc._id ?? `${x}, ${y}`),
      group: config.group ? formatCategory(doc[config.group]) : "",
    })
    if (points.length >= 1200) break
  }
  return { points, xField, yField }
}
