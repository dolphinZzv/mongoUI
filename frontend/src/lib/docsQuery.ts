import { DOCS_QUERY_DEFAULTS, type DocsQueryState } from "@/lib/router"

/** Signature of the parts that only change when the user runs a query. */
export function appliedQueryKey(filter: string, sort: string, projection: string): string {
  return [filter, sort, projection].map((part) => part.trim()).join("\u0000")
}

/** Canonical JSON for comparing a sort/projection against the defaults. */
export function normalizedJSON(value: string): string {
  const text = value.trim()
  if (!text) return ""
  try {
    return JSON.stringify(JSON.parse(text))
  } catch {
    return text
  }
}

/** Compact signature used to tell our own URL writes apart from back/forward. */
export function docsQuerySignature(docs?: DocsQueryState): string {
  const value = docs ?? DOCS_QUERY_DEFAULTS
  const pinned = value.pinned === undefined ? "local" : value.pinned.join("\u0001")
  const chart = value.chart ? JSON.stringify(value.chart) : ""
  return `${value.filter}\u0000${value.sort}\u0000${value.projection}\u0000${value.limit}\u0000${value.skip}\u0000${pinned}\u0000${chart}`
}
