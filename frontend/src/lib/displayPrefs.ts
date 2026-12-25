export const PAGE_SIZE_OPTIONS = [25, 50, 100, 250] as const
const DEFAULT_PAGE_SIZE_KEY = "mongoui-default-page-size"
const FALLBACK_PAGE_SIZE = 50

export function readDefaultPageSize(): number {
  try {
    if (typeof localStorage === "undefined") return FALLBACK_PAGE_SIZE
    const raw = Number(localStorage.getItem(DEFAULT_PAGE_SIZE_KEY))
    return (PAGE_SIZE_OPTIONS as readonly number[]).includes(raw) ? raw : FALLBACK_PAGE_SIZE
  } catch {
    return FALLBACK_PAGE_SIZE
  }
}

export function writeDefaultPageSize(value: number) {
  try {
    const next = (PAGE_SIZE_OPTIONS as readonly number[]).includes(value)
      ? value
      : FALLBACK_PAGE_SIZE
    localStorage.setItem(DEFAULT_PAGE_SIZE_KEY, String(next))
  } catch {
    /* storage may be unavailable */
  }
}
