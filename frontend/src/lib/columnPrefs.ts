/**
 * Per-collection table column preferences (order, visibility, widths, pinned),
 * persisted in localStorage so a collection looks the same on the next visit.
 */
import { storageGet, storageSet } from "@/lib/storage"

export interface ColumnDictionaryEntry {
  value: string
  label: string
}

export type ColumnDictionaries = Record<string, ColumnDictionaryEntry[]>

export type ColumnRender =
  | "default"
  | "dictionary"
  | "checkbox"
  | "switch"
  | "date"
  | "duration"
  | "link"
  | "image"
  | "html"
  | "qrcode"
  | "subquery"

export const COLUMN_RENDERERS: ColumnRender[] = [
  "default",
  "dictionary",
  "checkbox",
  "switch",
  "date",
  "duration",
  "link",
  "image",
  "html",
  "qrcode",
  "subquery",
]

export type ColumnRenderers = Record<string, ColumnRender>

/** Hover subquery config: look up documents whose `field` matches the cell value. */
export interface ColumnSubqueryConfig {
  /** Empty means the current database. */
  database: string
  collection: string
  field: string
  limit: number
}

export type ColumnSubqueries = Record<string, ColumnSubqueryConfig>

export const SUBQUERY_DEFAULT_LIMIT = 5
export const SUBQUERY_MAX_LIMIT = 20

export function normalizeSubqueryConfig(value: unknown): ColumnSubqueryConfig | null {
  if (typeof value !== "object" || value === null) return null
  const raw = value as Partial<ColumnSubqueryConfig>
  const collection = typeof raw.collection === "string" ? raw.collection.trim() : ""
  if (!collection) return null
  const database = typeof raw.database === "string" ? raw.database.trim() : ""
  const field =
    typeof raw.field === "string" && raw.field.trim() ? raw.field.trim() : "_id"
  // Avoid operator injection through a top-level `$` filter key.
  if (field.startsWith("$")) return null
  const parsedLimit =
    typeof raw.limit === "number" && Number.isFinite(raw.limit)
      ? Math.round(raw.limit)
      : SUBQUERY_DEFAULT_LIMIT
  const limit = Math.min(SUBQUERY_MAX_LIMIT, Math.max(1, parsedLimit))
  return { database, collection, field, limit }
}

export type ColumnColorOperator =
  | "eq"
  | "neq"
  | "contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "empty"
  | "notEmpty"

export type ColumnColorStyle = "text" | "background"

export interface ColumnColorRule {
  id: string
  operator: ColumnColorOperator
  value: string
  color: string
  style: ColumnColorStyle
}

export type ColumnColorRules = Record<string, ColumnColorRule[]>

export const COLUMN_COLOR_OPERATORS: ColumnColorOperator[] = [
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "empty",
  "notEmpty",
]

export const COLUMN_COLOR_STYLES: ColumnColorStyle[] = ["text", "background"]

const COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

function normalizeHexColor(value: string): string | null {
  const match = COLOR_PATTERN.exec(value.trim())
  if (!match) return null
  const hex = match[0].slice(1)
  const expanded =
    hex.length === 3
      ? hex
          .split("")
          .map((char) => char + char)
          .join("")
      : hex
  return `#${expanded.toLowerCase()}`
}

export interface ColumnPrefs {
  /** Explicit column order; unknown/new columns are appended after it. */
  order: string[]
  hidden: string[]
  widths: Record<string, number>
  /** Fields frozen to the left edge so they stay visible while scrolling. */
  pinned: string[]
  /** Fields frozen to the right edge so they stay visible while scrolling. */
  pinnedRight: string[]
  /** Optional raw-value → display-label mappings per column. */
  dictionaries: ColumnDictionaries
  /** Optional renderer choice per column. */
  renderers: ColumnRenderers
  /** Optional hover subquery lookup per column. */
  subqueries: ColumnSubqueries
  /** Conditional color rules per column; the first matching rule wins. */
  colors: ColumnColorRules
}

export const COLUMN_MIN_WIDTH = 80
export const COLUMN_MAX_WIDTH = 800

export type ColumnDropPosition = "before" | "after"
export type ColumnPinSide = "left" | "right"

/** Which frozen region a column belongs to (left takes precedence on overlap). */
export function columnPinSide(
  column: string,
  pinnedLeft: readonly string[],
  pinnedRight: readonly string[] = [],
): ColumnPinSide | null {
  if (pinnedLeft.includes(column)) return "left"
  if (pinnedRight.includes(column)) return "right"
  return null
}

/**
 * Reorder `source` next to `target` and return the new explicit column order.
 * Pinned and unpinned columns form independent groups (pinned columns always
 * render first), so a drop across the boundary is ignored. Hidden or unknown
 * columns keep their previous tail position.
 */
export function reorderVisibleColumns(
  order: string[],
  visible: string[],
  all: string[],
  pinned: readonly string[],
  source: string,
  target: string,
  position: ColumnDropPosition,
  pinnedRight: readonly string[] = [],
): string[] {
  if (source === target) return order
  const sideOf = (column: string): ColumnPinSide | null =>
    columnPinSide(column, pinned, pinnedRight)
  const sourceSide = sideOf(source)
  if (sourceSide !== sideOf(target)) return order

  const group = visible.filter((column) => sideOf(column) === sourceSide)
  const from = group.indexOf(source)
  if (from < 0 || group.indexOf(target) < 0) return order

  const next = group.slice()
  next.splice(from, 1)
  const targetIndex = next.indexOf(target)
  next.splice(targetIndex + (position === "after" ? 1 : 0), 0, source)

  const leftOrder = sourceSide === "left" ? next : visible.filter((column) => sideOf(column) === "left")
  const middleOrder =
    sourceSide === null ? next : visible.filter((column) => sideOf(column) === null)
  const rightOrder =
    sourceSide === "right" ? next : visible.filter((column) => sideOf(column) === "right")
  const ordered = [...leftOrder, ...middleOrder, ...rightOrder]
  const seen = new Set(ordered)
  const rest: string[] = []
  for (const column of [...order, ...all]) {
    if (seen.has(column)) continue
    seen.add(column)
    rest.push(column)
  }
  return [...ordered, ...rest]
}

/** `_id` is frozen to the left by default. */
export const DEFAULT_PINNED_COLUMNS = ["_id"]

const PREFIX = "mongoui-columns:"

export function columnPrefsKey(connectionId: string, database: string, collection: string): string {
  return `${PREFIX}${connectionId}:${database}:${collection}`
}

function emptyPrefs(): ColumnPrefs {
  return {
    order: [],
    hidden: [],
    widths: {},
    pinned: [...DEFAULT_PINNED_COLUMNS],
    pinnedRight: [],
    dictionaries: {},
    renderers: {},
    subqueries: {},
    colors: {},
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function dictionaryMap(value: unknown): ColumnDictionaries {
  if (typeof value !== "object" || value === null) return {}
  const result: ColumnDictionaries = {}
  for (const [column, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(raw)) continue
    const entries: ColumnDictionaryEntry[] = []
    for (const item of raw) {
      if (!item || typeof item !== "object") continue
      const entry = item as Partial<ColumnDictionaryEntry>
      if (typeof entry.value !== "string" || typeof entry.label !== "string") continue
      const value = entry.value.trim()
      const label = entry.label.trim()
      if (value && label) entries.push({ value, label })
    }
    if (entries.length > 0) result[column] = entries
  }
  return result
}

function rendererMap(value: unknown): ColumnRenderers {
  if (typeof value !== "object" || value === null) return {}
  const result: ColumnRenderers = {}
  const allowed = new Set<ColumnRender>(COLUMN_RENDERERS)
  for (const [column, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === "string" && allowed.has(raw as ColumnRender)) {
      result[column] = raw as ColumnRender
    }
  }
  return result
}

/** Effective renderer, falling back to dictionary when mappings exist. */
export function columnRenderMode(
  renderers: ColumnRenderers | undefined,
  dictionaries: ColumnDictionaries | undefined,
  column: string,
): ColumnRender {
  return (
    renderers?.[column] ??
    ((dictionaries?.[column]?.length ?? 0) > 0 ? "dictionary" : "default")
  )
}

function subqueryMap(value: unknown): ColumnSubqueries {
  if (typeof value !== "object" || value === null) return {}
  const result: ColumnSubqueries = {}
  for (const [column, raw] of Object.entries(value as Record<string, unknown>)) {
    const config = normalizeSubqueryConfig(raw)
    if (config) result[column] = config
  }
  return result
}

function colorRulesMap(value: unknown): ColumnColorRules {
  if (typeof value !== "object" || value === null) return {}
  const result: ColumnColorRules = {}
  for (const [column, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(raw)) continue
    const seen = new Set<string>()
    const rules: ColumnColorRule[] = []
    raw.forEach((item, index) => {
      if (!item || typeof item !== "object") return
      const rule = item as Partial<ColumnColorRule>
      const operator = COLUMN_COLOR_OPERATORS.includes(rule.operator as ColumnColorOperator)
        ? (rule.operator as ColumnColorOperator)
        : null
      if (!operator) return
      const style = COLUMN_COLOR_STYLES.includes(rule.style as ColumnColorStyle)
        ? (rule.style as ColumnColorStyle)
        : "text"
      const color =
        typeof rule.color === "string" ? normalizeHexColor(rule.color) ?? "#ef4444" : "#ef4444"
      let id = typeof rule.id === "string" && rule.id.trim() ? rule.id.trim() : ""
      if (!id || seen.has(id)) id = `${column}-${index}`
      seen.add(id)
      rules.push({
        id,
        operator,
        value: typeof rule.value === "string" ? rule.value : "",
        color,
        style,
      })
    })
    if (rules.length > 0) result[column] = rules
  }
  return result
}

function widthMap(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null) return {}
  const result: Record<string, number> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue
    result[key] = Math.min(COLUMN_MAX_WIDTH, Math.max(COLUMN_MIN_WIDTH, Math.round(raw)))
  }
  return result
}

export function readColumnPrefs(key: string): ColumnPrefs {
  try {
    const raw = storageGet(key)
    if (!raw) return emptyPrefs()
    const parsed = JSON.parse(raw) as Partial<ColumnPrefs>
    // Older stored prefs have no `pinned` key; fall back to the default.
    // An explicit empty array means the user un-pinned everything.
    const pinned = Array.isArray(parsed.pinned)
      ? stringList(parsed.pinned)
      : [...DEFAULT_PINNED_COLUMNS]
    const pinnedSet = new Set(pinned)
    return {
      order: stringList(parsed.order),
      hidden: stringList(parsed.hidden),
      widths: widthMap(parsed.widths),
      pinned,
      pinnedRight: Array.from(new Set(stringList(parsed.pinnedRight))).filter(
        (column) => !pinnedSet.has(column),
      ),
      dictionaries: dictionaryMap(parsed.dictionaries),
      renderers: rendererMap(parsed.renderers),
      subqueries: subqueryMap(parsed.subqueries),
      colors: colorRulesMap(parsed.colors),
    }
  } catch {
    return emptyPrefs()
  }
}

export function writeColumnPrefs(key: string, prefs: ColumnPrefs): void {
  storageSet(key, JSON.stringify(prefs))
}
