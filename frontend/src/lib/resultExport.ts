import { csvField, csvSafe } from "@/lib/csv"
import type { MongoDocument } from "@/lib/types"

function safeCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export function resultToJSON(documents: MongoDocument[]): string {
  return JSON.stringify(documents, null, 2)
}

export function resultToCSV(documents: MongoDocument[]): string {
  const seen = new Set<string>()
  const headers: string[] = []
  for (const doc of documents) {
    for (const key of Object.keys(doc)) {
      if (seen.has(key)) continue
      seen.add(key)
      headers.push(key)
    }
  }
  if (headers.includes("_id")) {
    headers.splice(headers.indexOf("_id"), 1)
    headers.unshift("_id")
  }
  const lines = [headers.map((header) => csvField(csvSafe(header))).join(",")]
  for (const doc of documents) {
    lines.push(
      headers
        .map((header) => csvField(csvSafe(safeCell(doc[header]))))
        .join(","),
    )
  }
  return `${lines.join("\n")}\n`
}

export function resultExportName(storageKey: string, extension: string): string {
  const base = storageKey.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
  return `${base || "query-result"}.${extension}`
}
