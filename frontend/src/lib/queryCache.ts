/** Small TTL cache with in-flight request deduplication. */
export interface QueryCache<T> {
  fetch: (key: string, loader: () => Promise<T>, options?: { fresh?: boolean }) => Promise<T>
  peek: (key: string) => T | undefined
  set: (key: string, value: T) => void
  invalidate: (prefix?: string) => void
  clear: () => void
}

export function createQueryCache<T>(
  ttlMs = 30_000,
  maxEntries = 100,
): QueryCache<T> {
  const entries = new Map<string, { value: T; expires: number }>()
  const inflight = new Map<string, Promise<T>>()

  const invalidate = (prefix?: string) => {
    if (!prefix) {
      entries.clear()
      return
    }
    for (const key of entries.keys()) {
      if (key.startsWith(prefix)) entries.delete(key)
    }
  }

  return {
    fetch(key, loader, options) {
      if (!options?.fresh) {
        const hit = entries.get(key)
        if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value)
        const pending = inflight.get(key)
        if (pending) return pending
      }
      const promise = loader()
        .then((value) => {
          entries.set(key, { value, expires: Date.now() + ttlMs })
          if (entries.size > maxEntries) {
            const oldest = entries.keys().next().value
            if (oldest !== undefined) entries.delete(oldest)
          }
          return value
        })
        .finally(() => {
          inflight.delete(key)
        })
      inflight.set(key, promise)
      return promise
    },
    peek(key) {
      const hit = entries.get(key)
      if (!hit || hit.expires <= Date.now()) return undefined
      return hit.value
    },
    set(key, value) {
      entries.set(key, { value, expires: Date.now() + ttlMs })
      if (entries.size > maxEntries) {
        const oldest = entries.keys().next().value
        if (oldest !== undefined) entries.delete(oldest)
      }
    },
    invalidate,
    clear() {
      entries.clear()
      inflight.clear()
    },
  }
}
