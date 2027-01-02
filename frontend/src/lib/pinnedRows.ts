import { storageGet, storageSet } from "@/lib/storage"

const PREFIX = "mongoui-pinned-rows:"

export function pinnedRowsKey(
  connectionId: string,
  database: string,
  collection: string,
): string {
  return `${PREFIX}${connectionId}:${database}:${collection}`
}

/** Pinned rows are stored by stable document-id JSON (`_id`). */
export function readPinnedRows(key: string): string[] {
  try {
    const raw = storageGet(key)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(parsed)) return []
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === "string")))
  } catch {
    return []
  }
}

export function writePinnedRows(key: string, ids: string[]): void {
  storageSet(key, JSON.stringify(ids))
}
