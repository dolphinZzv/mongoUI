import qrcode from "qrcode-generator"

/** Larger payloads produce dense, unusable QR codes in a table cell. */
export const MAX_QR_BYTES = 1500

export interface QrCodeData {
  /** Number of modules per side (without the quiet zone). */
  size: number
  /** SVG path for dark modules in module coordinates. */
  path: string
}

function utf8Bytes(text: string): number[] {
  return Array.from(new TextEncoder().encode(text))
}

// qrcode-generator defaults to truncating each UTF-16 code unit to one byte.
// Use UTF-8 so Chinese text and emoji scan correctly.
qrcode.stringToBytes = utf8Bytes

const cache = new Map<string, QrCodeData | null>()
const CACHE_LIMIT = 256

/** Builds a QR matrix path for a cell value, or null if it cannot be encoded. */
export function qrCodeData(value: unknown, errorCorrection: "L" | "M" | "Q" | "H" = "M"): QrCodeData | null {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    return null
  }
  const text = String(value).trim()
  if (!text) return null
  const key = `${errorCorrection}:${text}`
  if (cache.has(key)) return cache.get(key) ?? null

  let result: QrCodeData | null = null
  try {
    if (new TextEncoder().encode(text).length <= MAX_QR_BYTES) {
      const qr = qrcode(0, errorCorrection)
      qr.addData(text)
      qr.make()
      const size = qr.getModuleCount()
      const parts: string[] = []
      for (let row = 0; row < size; row += 1) {
        for (let col = 0; col < size; col += 1) {
          if (qr.isDark(row, col)) parts.push(`M${col} ${row}h1v1h-1z`)
        }
      }
      if (parts.length > 0) result = { size, path: parts.join("") }
    }
  } catch {
    result = null
  }

  if (cache.size >= CACHE_LIMIT) {
    const first = cache.keys().next().value
    if (first !== undefined) cache.delete(first)
  }
  cache.set(key, result)
  return result
}

/** Standalone SVG markup for downloading the QR code for a value. */
export function qrSvgMarkup(value: unknown): string | null {
  const qr = qrCodeData(value)
  if (!qr) return null
  const quiet = 4
  const extent = qr.size + quiet * 2
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-quiet} ${-quiet} ${extent} ${extent}" ` +
    `width="${extent * 4}" height="${extent * 4}" shape-rendering="crispEdges">` +
    `<rect x="${-quiet}" y="${-quiet}" width="${extent}" height="${extent}" fill="#fff"/>` +
    `<path d="${qr.path}" fill="#000"/></svg>`
  )
}
