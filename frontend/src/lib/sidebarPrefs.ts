/**
 * Sidebar persistence and ordering helpers. Kept separate from the component
 * so the tree UI does not also own localStorage concerns.
 */

import {
  storageGet,
  storageGetBool,
  storageSet,
  storageSetBool,
} from "@/lib/storage"

export const dbKey = (connectionId: string, database: string) =>
  `${connectionId}::${database}`

// --- expansion state ---------------------------------------------------------

const EXPANDED_KEY = "mongoui-sidebar-expanded"

export interface ExpandedState {
  conns: Record<string, boolean>
  dbs: Record<string, boolean>
}

export function readExpanded(): ExpandedState {
  const raw = storageGet(EXPANDED_KEY)
  if (!raw) return { conns: {}, dbs: {} }
  try {
    const parsed = JSON.parse(raw) as Partial<ExpandedState>
    return { conns: parsed.conns ?? {}, dbs: parsed.dbs ?? {} }
  } catch {
    return { conns: {}, dbs: {} }
  }
}

export function writeExpanded(state: ExpandedState): void {
  storageSet(EXPANDED_KEY, JSON.stringify(state))
}

// --- system databases / collections ------------------------------------------

const SHOW_SYSTEM_COLLECTIONS_KEY = "mongoui-sidebar-show-system"
const SHOW_SYSTEM_DATABASES_KEY = "mongoui-sidebar-show-system-databases"

/** MongoDB's internal collections all live under the `system.` namespace. */
export const isSystemCollection = (name: string) => name.startsWith("system.")

/** MongoDB ships with these administrative databases on every deployment. */
const SYSTEM_DATABASES = new Set(["admin", "config", "local"])

export const isSystemDatabase = (name: string) =>
  SYSTEM_DATABASES.has(name.trim().toLowerCase())

export function readShowSystemCollections(): boolean {
  return storageGetBool(SHOW_SYSTEM_COLLECTIONS_KEY)
}

export function writeShowSystemCollections(show: boolean): void {
  storageSetBool(SHOW_SYSTEM_COLLECTIONS_KEY, show)
}

export function readShowSystemDatabases(): boolean {
  return storageGetBool(SHOW_SYSTEM_DATABASES_KEY)
}

export function writeShowSystemDatabases(show: boolean): void {
  storageSetBool(SHOW_SYSTEM_DATABASES_KEY, show)
}

// --- pinned connections / databases / collections ---------------------------

const PINNED_KEY = "mongoui-sidebar-pinned"

export const connPin = (id: string) => `c:${id}`
export const dbPin = (connectionId: string, database: string) =>
  `d:${connectionId}::${database}`
export const colPin = (connectionId: string, database: string, collection: string) =>
  `x:${connectionId}::${database}::${collection}`

export function readPinned(): Set<string> {
  const raw = storageGet(PINNED_KEY)
  if (!raw) return new Set()
  try {
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? (parsed as string[]) : [])
  } catch {
    return new Set()
  }
}

export function writePinned(pinned: Set<string>): void {
  storageSet(PINNED_KEY, JSON.stringify([...pinned]))
}

/** Stable sort that floats pinned keys to the top. */
export function pinnedFirst<T>(items: T[], pinned: Set<string>, key: (item: T) => string): T[] {
  return [...items].sort((a, b) => {
    const pa = pinned.has(key(a)) ? 0 : 1
    const pb = pinned.has(key(b)) ? 0 : 1
    return pa - pb
  })
}
