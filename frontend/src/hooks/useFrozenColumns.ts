import * as React from "react"

/**
 * Horizontal frozen-column support for a scrollable table.
 *
 * Sticky cells need an explicit `left`/`right` offset for every column in the
 * frozen regions, and those offsets depend on measured widths (the optional
 * leading checkbox gutter, each left-pinned column, the trailing actions
 * column and each right-pinned column). Widths can change at any time:
 * column resize, font load, viewport changes. A `ResizeObserver` measures the
 * headers instead of trusting saved width values.
 *
 * Only the pinned headers (and edge gutter cells) are observed, keeping the
 * observer cheap on tables with hundreds of columns.
 */
export interface FrozenColumns {
  /** Attach to the element that owns `overflow: auto`. */
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** Measured `left` offset per left-pinned column, in px. */
  offsets: Record<string, number>
  /** Measured `right` offset per right-pinned column, in px. */
  rightOffsets: Record<string, number>
  /** True once the container has been scrolled horizontally from the start. */
  scrolled: boolean
  /** True while there is still content hidden past the right edge. */
  scrolledRight: boolean
  /** True while at least one column is pinned to either edge. */
  active: boolean
  /** Attach to the scroll container's `onScroll`. */
  onScroll: (event: React.UIEvent<HTMLDivElement>) => void
}

export function useFrozenColumns(
  pinned: string[],
  /** Width of the leading (non-data) cell, e.g. a row-select checkbox. */
  leadingWidth = 0,
  pinnedRight: string[] = [],
  /** Width of the trailing (non-data) cell, e.g. row actions. */
  trailingWidth = 0,
): FrozenColumns {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [offsets, setOffsets] = React.useState<Record<string, number>>({})
  const [rightOffsets, setRightOffsets] = React.useState<Record<string, number>>({})
  const [scrolled, setScrolled] = React.useState(false)
  const [scrolledRight, setScrolledRight] = React.useState(false)
  // Refs let the scroll handler bail out before scheduling a render.
  const scrolledRef = React.useRef(false)
  const scrolledRightRef = React.useRef(false)

  // `pinned`/`pinnedRight` are rebuilt on every render by callers; key the
  // effect on their contents so the observer is not torn down on unrelated
  // state changes.
  const pinnedKey = pinned.join("\u0000")
  const pinnedRightKey = pinnedRight.join("\u0000")

  const updateScrollState = React.useCallback((element: HTMLElement) => {
    const nextLeft = element.scrollLeft > 0
    const nextRight =
      element.scrollLeft + element.clientWidth < element.scrollWidth - 1
    if (scrolledRef.current !== nextLeft) {
      scrolledRef.current = nextLeft
      setScrolled(nextLeft)
    }
    if (scrolledRightRef.current !== nextRight) {
      scrolledRightRef.current = nextRight
      setScrolledRight(nextRight)
    }
  }, [])

  React.useLayoutEffect(() => {
    const root = scrollRef.current
    if (!root) return
    // Nothing frozen: no offsets to compute and no observer to keep alive.
    if (pinned.length === 0 && pinnedRight.length === 0) {
      setOffsets((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      setRightOffsets((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }

    const leftSet = new Set(pinned)
    const rightSet = new Set(pinnedRight)
    let frame = 0

    const measure = () => {
      frame = 0
      // The leading/trailing gutters are laid out by the table, so their real
      // width can differ from the nominal classes; measure them or the first
      // pinned header can sit underneath a gutter cell.
      const leadingCell = root.querySelector<HTMLElement>("th[data-sticky-checkbox]")
      const measuredLeading = leadingCell?.getBoundingClientRect().width ?? 0
      const leading = measuredLeading > 0 ? Math.ceil(measuredLeading) : leadingWidth
      const trailingCell = root.querySelector<HTMLElement>("th[data-sticky-actions]")
      const measuredTrailing = trailingCell?.getBoundingClientRect().width ?? 0
      const trailing = measuredTrailing > 0 ? Math.ceil(measuredTrailing) : trailingWidth

      const widthByColumn = new Map<string, number>()
      root.querySelectorAll<HTMLElement>("th[data-column]").forEach((th) => {
        const column = th.dataset.column
        if (!column || (!leftSet.has(column) && !rightSet.has(column))) return
        const width = Math.round(th.getBoundingClientRect().width)
        // 0 means the table is `display: none` (responsive layout). Keeping the
        // previous offsets is better than collapsing them; a resize re-runs us.
        if (width > 0) widthByColumn.set(column, width)
      })
      if (widthByColumn.size > 0) {
        const next: Record<string, number> = {}
        let left = leading
        for (const column of pinned) {
          const width = widthByColumn.get(column)
          if (width === undefined) continue
          next[column] = left
          left += width
        }
        const nextRight: Record<string, number> = {}
        let right = trailing
        for (let index = pinnedRight.length - 1; index >= 0; index--) {
          const column = pinnedRight[index]
          const width = widthByColumn.get(column)
          if (width === undefined) continue
          nextRight[column] = right
          right += width
        }
        // Skip renders when nothing actually moved.
        setOffsets((prev) => sameOffsets(prev, next))
        setRightOffsets((prev) => sameOffsets(prev, nextRight))
      }
      updateScrollState(root)
    }

    // ResizeObserver can fire in bursts (e.g. while dragging a column edge);
    // coalesce them into a single measurement per frame.
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(measure)
    }

    measure()
    const observer = new ResizeObserver(schedule)
    observer.observe(root)
    root
      .querySelectorAll<HTMLElement>("th[data-sticky-checkbox], th[data-sticky-actions]")
      .forEach((th) => observer.observe(th))
    root.querySelectorAll<HTMLElement>("th[data-column]").forEach((th) => {
      const column = th.dataset.column
      if (column && (leftSet.has(column) || rightSet.has(column))) observer.observe(th)
    })
    // Leaving `display: none` does not resize the container, so also listen for
    // viewport changes (mobile/desktop switch).
    window.addEventListener("resize", schedule)

    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("resize", schedule)
      observer.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keys encode arrays
  }, [pinnedKey, pinnedRightKey, leadingWidth, trailingWidth, updateScrollState])

  const onScroll = React.useCallback(
    (event: React.UIEvent<HTMLDivElement>) => updateScrollState(event.currentTarget),
    [updateScrollState],
  )

  return {
    scrollRef,
    offsets,
    rightOffsets,
    scrolled,
    scrolledRight,
    active: pinned.length > 0 || pinnedRight.length > 0,
    onScroll,
  }
}

function sameOffsets(prev: Record<string, number>, next: Record<string, number>) {
  const keys = Object.keys(next)
  if (keys.length !== Object.keys(prev).length) return next
  return keys.every((key) => prev[key] === next[key]) ? prev : next
}
