/**
 * Centralized, versioned browser storage access.
 *
 * All UI preferences go through this module instead of calling `localStorage`
 * directly. Stored keys and raw values remain backwards compatible with older
 * releases (and existing E2E fixtures); a schema-version stamp lets future
 * releases migrate preferences in one place.
 */
export const STORAGE_VERSION = 1
const STORAGE_VERSION_KEY = "mongoui-storage-version"

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">

function getStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

/** Record/upgrade the preference schema version once per storage area. */
export function ensureStorageVersion(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const current = Number(storage.getItem(STORAGE_VERSION_KEY) ?? "0")
    if (!Number.isFinite(current) || current < STORAGE_VERSION) {
      storage.setItem(STORAGE_VERSION_KEY, String(STORAGE_VERSION))
    }
  } catch {
    /* storage may be unavailable or full */
  }
}

export function storageGet(key: string): string | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export function storageSet(key: string, value: string): void {
  const storage = getStorage()
  if (!storage) return
  ensureStorageVersion()
  try {
    storage.setItem(key, value)
  } catch {
    /* storage may be unavailable or full */
  }
}

export function storageRemove(key: string): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    /* storage may be unavailable */
  }
}

export function storageGetJSON<T>(key: string, fallback: T): T {
  const raw = storageGet(key)
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function storageSetJSON(key: string, value: unknown): void {
  storageSet(key, JSON.stringify(value))
}

export function storageGetBool(key: string): boolean {
  return storageGet(key) === "1"
}

export function storageSetBool(key: string, value: boolean): void {
  storageSet(key, value ? "1" : "0")
}

export function storageGetNumber(key: string, fallback: number): number {
  const raw = storageGet(key)
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

export function storageSetNumber(key: string, value: number): void {
  storageSet(key, String(value))
}
