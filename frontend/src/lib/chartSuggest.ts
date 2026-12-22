import type { MongoDocument } from "@/lib/types"

import {
  formatCategory,
  toNumeric,
  type ChartAggregate,
  type ChartConfig,
  type ChartTimeBucket,
} from "./chartConfig"
import { isTemporalColumn } from "./chartDate"

/** Heuristics used to pick sensible defaults for a fresh result set. */
export function suggestChartConfig(
  documents: MongoDocument[],
  columns: string[],
  previous?: ChartConfig | null,
): ChartConfig {
  const sample = documents.slice(0, 200)
  const distinct = new Map<string, number>()
  const numericRatio = new Map<string, number>()

  for (const column of columns) {
    const seen = new Set<string>()
    let numeric = 0
    let present = 0
    for (const doc of sample) {
      const value = doc[column]
      if (value === undefined) continue
      present++
      if (toNumeric(value) !== null) numeric++
      if (seen.size < 1000) seen.add(formatCategory(value))
    }
    distinct.set(column, seen.size)
    numericRatio.set(column, present === 0 ? 0 : numeric / present)
  }

  const isNumericColumn = (column: string) => (numericRatio.get(column) ?? 0) >= 0.6

  // Prefer a categorical (non-numeric, low cardinality) column for the x axis.
  let x = previous?.x && columns.includes(previous.x) ? previous.x : ""
  if (!x) {
    let best: string | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const column of columns) {
      if (column === "_id" || isNumericColumn(column)) continue
      const score = distinct.get(column) ?? Number.POSITIVE_INFINITY
      if (score < bestScore) {
        best = column
        bestScore = score
      }
    }
    x = best ?? columns.find((column) => column !== "_id") ?? columns[0] ?? ""
  }

  const temporalColumns = new Set(
    columns.filter((column) => isTemporalColumn(documents, column)),
  )
  const numericColumns = columns.filter(isNumericColumn)
  let y =
    previous?.y && previous.y.length > 0 && previous.y.every((field) => columns.includes(field))
      ? previous.y
      : numericColumns.slice(0, 2)

  // Raw is the default so the chart starts from the actual documents rather
  // than silently summing numeric fields. Count remains the fallback when the
  // page has no numeric column to plot.
  let aggregate: ChartAggregate = previous?.aggregate ?? (y.length > 0 ? "none" : "count")
  if (y.length === 0) {
    aggregate = "count"
    y = []
  }

  const group =
    previous?.group && previous.group !== x && columns.includes(previous.group)
      ? previous.group
      : ""

  const temporal = temporalColumns.has(x)
  const timeBucket: ChartTimeBucket = temporal
    ? previous?.timeBucket ?? "auto"
    : "none"

  return {
    type: previous?.type ?? "line",
    x,
    y,
    aggregate,
    sort: previous?.sort ?? "none",
    limit: previous?.limit ?? 20,
    group,
    stacked: previous?.stacked ?? false,
    timeBucket,
    others: previous?.others ?? true,
    showValues: previous?.showValues ?? false,
    numberFormat: previous?.numberFormat ?? "auto",
    unit: previous?.unit ?? "",
    decimals: previous?.decimals ?? null,
    title: previous?.title ?? "",
    percentStacked: previous?.percentStacked ?? false,
    referenceLine: previous?.referenceLine ?? null,
    timeZone: previous?.timeZone ?? "utc",
    yAxisScale: previous?.yAxisScale ?? "none",
    xAxisFormat: previous?.xAxisFormat ?? "auto",
    refreshInterval: previous?.refreshInterval ?? 0,
    liveWindowMinutes: previous?.liveWindowMinutes ?? 0,
    alertOperator: previous?.alertOperator ?? "off",
    alertThreshold: previous?.alertThreshold ?? null,
  }
}

/** A "nice" axis scale with rounded tick values. */
export interface Scale {
  min: number
  max: number
  ticks: number[]
}

function niceNum(range: number, round: boolean): number {
  const exponent = Math.floor(Math.log10(range || 1))
  const fraction = (range || 1) / Math.pow(10, exponent)
  let nice: number
  if (round) {
    if (fraction < 1.5) nice = 1
    else if (fraction < 3) nice = 2
    else if (fraction < 7) nice = 5
    else nice = 10
  } else {
    if (fraction <= 1) nice = 1
    else if (fraction <= 2) nice = 2
    else if (fraction <= 5) nice = 5
    else nice = 10
  }
  return nice * Math.pow(10, exponent)
}

export function niceScale(min: number, max: number, tickCount = 5): Scale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0
    max = 1
  }
  if (min === max) {
    if (min === 0) max = 1
    else {
      min = Math.min(0, min)
      max = Math.max(0, max)
    }
  }
  const range = niceNum(max - min || 1, false)
  const step = niceNum(range / Math.max(1, tickCount - 1), true)
  const niceMin = Math.floor(min / step) * step
  const niceMax = Math.ceil(max / step) * step

  const ticks: number[] = []
  for (let value = niceMin; value <= niceMax + step / 2; value += step) {
    ticks.push(Number(value.toFixed(10)))
  }
  if (ticks.length < 2) ticks.push(niceMax + step)
  return { min: niceMin, max: niceMax, ticks }
}
