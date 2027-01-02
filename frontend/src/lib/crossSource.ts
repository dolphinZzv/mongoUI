import { formatValue } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

export type CrossSourceMode = "join" | "union"
export const MAX_CROSS_SOURCE_ROWS = 1000

export interface CrossSourceResult {
  columns: string[]
  rows: MongoDocument[]
  leftCount: number
  rightCount: number
  truncated: boolean
}

function keyOf(value: unknown): string {
  return JSON.stringify(value ?? null)
}

function columnsOf(docs: MongoDocument[]): string[] {
  const seen = new Set<string>()
  const columns: string[] = []
  for (const doc of docs) {
    for (const key of Object.keys(doc)) {
      if (!seen.has(key)) {
        seen.add(key)
        columns.push(key)
      }
    }
  }
  return columns
}

/** Pure in-browser join/union over two read-only document sets. */
export function combineCrossSource(
  left: MongoDocument[],
  right: MongoDocument[],
  mode: CrossSourceMode,
  leftField = "",
  rightField = "",
): CrossSourceResult {
  if (mode === "union") {
    const columns = ["_source", ...Array.from(new Set([...columnsOf(left), ...columnsOf(right)]))]
    const allRows = [
      ...left.map((doc) => ({ _source: "A", ...doc })),
      ...right.map((doc) => ({ _source: "B", ...doc })),
    ]
    return {
      columns,
      rows: allRows.slice(0, MAX_CROSS_SOURCE_ROWS),
      leftCount: left.length,
      rightCount: right.length,
      truncated: allRows.length > MAX_CROSS_SOURCE_ROWS,
    }
  }
  const leftColumns = columnsOf(left)
  const rightColumns = columnsOf(right)
  const columns = [
    ...leftColumns.map((column) => `A.${column}`),
    ...rightColumns.map((column) => `B.${column}`),
  ]
  const index = new Map<string, MongoDocument[]>()
  if (rightField.trim()) {
    for (const doc of right) {
      const key = keyOf(doc[rightField.trim()])
      if (key === "null" || key === "undefined") continue
      const bucket = index.get(key)
      if (bucket) bucket.push(doc)
      else index.set(key, [doc])
    }
  }
  const rows: MongoDocument[] = []
  let truncated = false
  outer: for (const leftDoc of left) {
    const key = leftField.trim() ? keyOf(leftDoc[leftField.trim()]) : "null"
    const matches =
      leftField.trim() && key !== "null" && key !== "undefined" ? index.get(key) ?? [] : []
    if (matches.length === 0) {
      // Left join keeps unmatched left rows with empty right columns.
      const row: MongoDocument = {}
      for (const column of leftColumns) row[`A.${column}`] = leftDoc[column]
      for (const column of rightColumns) row[`B.${column}`] = null
      if (rows.length >= MAX_CROSS_SOURCE_ROWS) {
        truncated = true
        break
      }
      rows.push(row)
      continue
    }
    for (const rightDoc of matches) {
      if (rows.length >= MAX_CROSS_SOURCE_ROWS) {
        truncated = true
        break outer
      }
      const row: MongoDocument = {}
      for (const column of leftColumns) row[`A.${column}`] = leftDoc[column]
      for (const column of rightColumns) row[`B.${column}`] = rightDoc[column]
      rows.push(row)
    }
  }
  return { columns, rows, leftCount: left.length, rightCount: right.length, truncated }
}

/** Short scalar preview for cross-source result cells. */
export function crossSourceCellText(value: unknown): string {
  return value === undefined ? "" : formatValue(value)
}
