import { isPlainObject } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

import type { ChartTimeBucket, ChartTimeZone } from "./chartConfig"

/** True for values that represent a point in time (Date, BSON $date or ISO string). */
export function isDateLike(value: unknown): boolean {
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}([T ]|$)/.test(value.trim())
  return isPlainObject(value) && "$date" in value
}

/** Whether a column looks temporal based on the currently loaded sample. */
export function isTemporalColumn(documents: MongoDocument[], column: string): boolean {
  if (!column) return false
  for (const doc of documents) {
    const value = doc[column]
    if (value === undefined || value === null) continue
    return isDateLike(value)
  }
  return false
}

/** Converts Dates, epoch numbers, ISO strings and BSON $date values to a Date. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === "number" && Number.isFinite(value)) {
    // Mongo stores milliseconds; tolerate seconds for hand-written charts.
    const ms = Math.abs(value) < 1e11 ? value * 1000 : value
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (typeof value === "string") {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (isPlainObject(value)) {
    if ("$date" in value) return toDate(value.$date)
    if ("$numberLong" in value) return toDate(Number(value.$numberLong))
  }
  return null
}

/** Start of the bucket containing date, in UTC or the local time zone. */
export function timeBucketStart(
  date: Date,
  unit: ChartTimeBucket,
  timeZone: ChartTimeZone = "utc",
): Date {
  const local = timeZone === "local"
  const year = local ? date.getFullYear() : date.getUTCFullYear()
  const month = local ? date.getMonth() : date.getUTCMonth()
  const day = local ? date.getDate() : date.getUTCDate()
  const make = (y: number, m: number, d: number) =>
    local ? new Date(y, m, d) : new Date(Date.UTC(y, m, d))
  const d = make(year, month, day)
  switch (unit) {
    case "week": {
      const offset = ((local ? d.getDay() : d.getUTCDay()) + 6) % 7
      if (local) d.setDate(d.getDate() - offset)
      else d.setUTCDate(d.getUTCDate() - offset)
      return d
    }
    case "month":
      return make(year, month, 1)
    case "quarter":
      return make(year, Math.floor(month / 3) * 3, 1)
    case "year":
      return make(year, 0, 1)
    default:
      return d
  }
}

/** End (exclusive) of a bucket started at `start`. */
export function timeBucketEnd(
  start: Date,
  unit: ChartTimeBucket,
  timeZone: ChartTimeZone = "utc",
): Date {
  const local = timeZone === "local"
  const end = new Date(start)
  const addDays = (days: number) =>
    local ? end.setDate(end.getDate() + days) : end.setUTCDate(end.getUTCDate() + days)
  const addMonths = (months: number) =>
    local ? end.setMonth(end.getMonth() + months) : end.setUTCMonth(end.getUTCMonth() + months)
  switch (unit) {
    case "week":
      addDays(7)
      break
    case "month":
      addMonths(1)
      break
    case "quarter":
      addMonths(3)
      break
    case "year":
      local ? end.setFullYear(end.getFullYear() + 1) : end.setUTCFullYear(end.getUTCFullYear() + 1)
      break
    default:
      addDays(1)
  }
  return end
}

export function timeBucketLabel(
  start: Date,
  unit: ChartTimeBucket,
  timeZone: ChartTimeZone = "utc",
): string {
  const local = timeZone === "local"
  const y = local ? start.getFullYear() : start.getUTCFullYear()
  const m = String((local ? start.getMonth() : start.getUTCMonth()) + 1).padStart(2, "0")
  const d = String((local ? start.getDate() : start.getUTCDate())).padStart(2, "0")
  switch (unit) {
    case "month":
      return `${y}-${m}`
    case "quarter":
      return `${y} Q${Math.floor((local ? start.getMonth() : start.getUTCMonth()) / 3) + 1}`
    case "year":
      return String(y)
    default:
      return `${y}-${m}-${d}`
  }
}
