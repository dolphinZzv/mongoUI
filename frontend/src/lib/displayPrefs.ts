import { storageGetNumber, storageSetNumber } from "@/lib/storage"

export const PAGE_SIZE_OPTIONS = [25, 50, 100, 250] as const
const DEFAULT_PAGE_SIZE_KEY = "mongoui-default-page-size"
const FALLBACK_PAGE_SIZE = 50

export function readDefaultPageSize(): number {
  const raw = storageGetNumber(DEFAULT_PAGE_SIZE_KEY, FALLBACK_PAGE_SIZE)
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(raw) ? raw : FALLBACK_PAGE_SIZE
}

export function writeDefaultPageSize(value: number) {
  const next = (PAGE_SIZE_OPTIONS as readonly number[]).includes(value)
    ? value
    : FALLBACK_PAGE_SIZE
  storageSetNumber(DEFAULT_PAGE_SIZE_KEY, next)
}
