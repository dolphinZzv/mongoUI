import { intlTimeZone, LOCAL_TIME_ZONE } from "@/lib/dateTime"
import { formatDuration } from "@/lib/utils"

/** Convert integer/BSON numeric/date-like values into a Date for display. */
export function toDisplayDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    const raw = record.$date
    if (typeof raw === "string" || typeof raw === "number") {
      const date = new Date(raw)
      if (!Number.isNaN(date.getTime())) return date
    }
    if (raw && typeof raw === "object") {
      const nested = raw as Record<string, unknown>
      if (typeof nested.$numberLong === "string") {
        const numeric = Number(nested.$numberLong)
        if (Number.isFinite(numeric)) {
          const date = new Date(numeric)
          if (!Number.isNaN(date.getTime())) return date
        }
      }
    }
  }

  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : value && typeof value === "object"
          ? numberFromExtendedJSON(value as Record<string, unknown>)
          : Number.NaN
  if (!Number.isFinite(numeric)) {
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = new Date(value)
      return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
  }

  // Unix timestamps are normally 10 digits (seconds) or 13 digits
  // (milliseconds); older millisecond dates still exceed 1e11.
  const millis = Math.abs(numeric) < 1e11 ? numeric * 1000 : numeric
  const date = new Date(millis)
  return Number.isNaN(date.getTime()) ? null : date
}

function numberFromExtendedJSON(record: Record<string, unknown>): number {
  for (const key of ["$numberLong", "$numberInt", "$numberDouble", "$numberDecimal"]) {
    const raw = record[key]
    if (typeof raw === "number") return raw
    if (typeof raw === "string" && raw.trim() !== "") {
      const parsed = Number(raw)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return Number.NaN
}

/** Convert numeric, numeric-string or BSON numeric values into milliseconds. */
export function durationMilliseconds(value: unknown): number | null {
  let numeric = Number.NaN
  if (typeof value === "number") {
    numeric = value
  } else if (typeof value === "string" && value.trim() !== "") {
    numeric = Number(value)
  } else if (value && typeof value === "object") {
    numeric = numberFromExtendedJSON(value as Record<string, unknown>)
  }
  return Number.isFinite(numeric) ? numeric : null
}

/** Render a millisecond duration as a compact, human-readable string. */
export function formatDurationValue(value: unknown): string | null {
  const ms = durationMilliseconds(value)
  if (ms === null) return null
  return ms < 0 ? `-${formatDuration(-ms)}` : formatDuration(ms)
}

/** Human-readable date/time for a timestamp or BSON date in the chosen zone. */
export function formatDateValue(
  value: unknown,
  locale: string,
  timeZone: string = LOCAL_TIME_ZONE,
): string | null {
  const date = toDisplayDate(value)
  if (!date) return null
  const tag = locale === "zh" ? "zh-CN" : "en-US"
  const zone = intlTimeZone(timeZone)
  try {
    return new Intl.DateTimeFormat(tag, {
      dateStyle: "medium",
      timeStyle: "medium",
      ...(zone ? { timeZone: zone } : {}),
    }).format(date)
  } catch {
    try {
      return new Intl.DateTimeFormat(tag, {
        dateStyle: "medium",
        timeStyle: "medium",
      }).format(date)
    } catch {
      return date.toLocaleString()
    }
  }
}

function cellText(value: unknown): string | null {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value)
  }
  return null
}

function protocolOf(raw: string): string | null {
  // Browsers ignore ASCII control characters and whitespace inside schemes,
  // so strip them before deciding whether a URL is safe.
  const compact = raw.replace(/[\u0000-\u0020]+/g, "")
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(compact)
  return match ? match[1].toLowerCase() : null
}

/** A safe href for the link renderer, or null when the value is not a URL. */
export function safeLinkHref(value: unknown): string | null {
  const raw = cellText(value)
  if (raw === null) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const protocol = protocolOf(trimmed)
  if (protocol && !["http", "https", "mailto", "tel"].includes(protocol)) return null
  return trimmed
}

/** A safe image src for the image renderer, or null when it is not usable. */
export function safeImageSrc(value: unknown): string | null {
  const raw = cellText(value)
  if (raw === null) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const protocol = protocolOf(trimmed)
  if (!protocol) return trimmed
  if (protocol === "http" || protocol === "https") return trimmed
  if (protocol === "data") {
    const compact = trimmed.replace(/[\u0000-\u0020]+/g, "")
    return /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(compact)
      ? trimmed
      : null
  }
  return null
}
