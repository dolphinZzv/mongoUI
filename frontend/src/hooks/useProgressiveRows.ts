import * as React from "react"

/** Render large row/card lists in viewport-driven chunks instead of all at once. */
export function useProgressiveRows(
  total: number,
  options: { initial?: number; step?: number } = {},
) {
  const initial = options.initial ?? 80
  const step = options.step ?? 120
  const [count, setCount] = React.useState(initial)
  const sentinelRef = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    setCount(initial)
  }, [total, initial])

  const hasMore = count < total

  React.useEffect(() => {
    if (!hasMore) return
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setCount((prev) => Math.min(total, prev + step))
        }
      },
      { rootMargin: "320px" },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, total, step, count])

  return {
    visibleCount: Math.min(count, total),
    hasMore,
    sentinelRef,
  }
}
