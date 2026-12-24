let collectionChunks: Promise<unknown> | null = null
let settingsChunks: Promise<unknown> | null = null

/** Warm the collection view + tab chunks on sidebar hover/focus. */
export function prefetchCollectionChunks() {
  if (collectionChunks) return
  collectionChunks = Promise.allSettled([
    import("@/components/collection-view"),
    import("@/components/query-tab"),
    import("@/components/indexes-tab"),
    import("@/components/schema-tab"),
    import("@/components/stats-tab"),
  ])
}

/** Warm heavier settings/audit/command chunks on hover or focus. */
export function prefetchSettingsChunks() {
  if (settingsChunks) return
  settingsChunks = Promise.allSettled([
    import("@/components/audit-dialog"),
    import("@/components/command-palette"),
  ])
}
