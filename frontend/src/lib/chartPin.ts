import { normalizeChartConfig, type ChartConfig, type SavedChartView } from "@/lib/chart"

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key])
    }
    return out
  }
  return value
}

/** Compare filters semantically so whitespace/key order does not create duplicates. */
export function canonicalFilter(filter?: string): string {
  const text = (filter ?? "{}").trim() || "{}"
  try {
    return JSON.stringify(canonicalize(JSON.parse(text)))
  } catch {
    return text
  }
}

/** Stable, short key used by the one-click dashboard pin action. */
export function quickPinViewId(scope: string, config: ChartConfig, filter?: string): string {
  const input = `${scope}\u0000${JSON.stringify(normalizeChartConfig(config))}\u0000${canonicalFilter(filter)}`
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `pin-${(hash >>> 0).toString(36)}`
}

/** A human-readable default name for a quick-pinned chart. */
export function quickPinViewName(
  config: ChartConfig,
  collection: string | undefined,
  fallback: string,
): string {
  const parts = [collection, config.x, config.y.join(" + ")].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  )
  const base = config.title.trim() || parts.join(" · ") || fallback
  return base.slice(0, 80)
}

/** True when a saved team view represents the same chart config and filter. */
export function chartViewMatches(
  view: SavedChartView,
  config: ChartConfig,
  filter?: string,
): boolean {
  if (!view.pinned) return false
  if (canonicalFilter(view.filter) !== canonicalFilter(filter)) return false
  return (
    JSON.stringify(normalizeChartConfig(view.config)) ===
    JSON.stringify(normalizeChartConfig(config))
  )
}
