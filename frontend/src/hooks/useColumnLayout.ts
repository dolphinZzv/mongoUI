import * as React from "react"

import {
  COLUMN_MAX_WIDTH,
  COLUMN_MIN_WIDTH,
  DEFAULT_PINNED_COLUMNS,
  columnPinSide,
  reorderVisibleColumns,
  type ColumnColorRule,
  type ColumnDropPosition,
  type ColumnPinSide,
  type ColumnPrefs,
  type ColumnRender,
} from "@/lib/columnPrefs"

interface UseColumnLayoutOptions {
  prefs: ColumnPrefs
  setPrefs: React.Dispatch<React.SetStateAction<ColumnPrefs>>
  /** All column names present on the current page, in first-seen order. */
  allColumns: string[]
}

/**
 * Derives the visible/pinned column layout and owns column mutations (hide,
 * reorder, resize, pin, renderer, colors). The persisted preference state itself
 * stays with the caller so it can also be passed to the documents query hook.
 */
export function useColumnLayout({ prefs, setPrefs, allColumns }: UseColumnLayoutOptions) {
  const resizeCleanupRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => () => resizeCleanupRef.current?.(), [])

  const hiddenSet = React.useMemo(() => new Set(prefs.hidden), [prefs.hidden])
  const pinnedSet = React.useMemo(() => new Set(prefs.pinned), [prefs.pinned])
  const pinnedRightSet = React.useMemo(() => new Set(prefs.pinnedRight), [prefs.pinnedRight])
  // Visible columns, ordered by the saved preference (new columns appended).
  const columns = React.useMemo(() => {
    const present = allColumns.filter((column) => !hiddenSet.has(column))
    const presentSet = new Set(present)
    const ordered: string[] = []
    const seen = new Set<string>()
    for (const column of prefs.order) {
      if (presentSet.has(column) && !seen.has(column)) {
        ordered.push(column)
        seen.add(column)
      }
    }
    for (const column of present) {
      if (!seen.has(column)) {
        ordered.push(column)
        seen.add(column)
      }
    }
    return ordered
  }, [allColumns, hiddenSet, prefs.order])
  // Pinned columns render at the left and right edges; the middle columns stay
  // in their saved order between the two frozen regions.
  const pinnedColumns = React.useMemo(
    () => columns.filter((column) => pinnedSet.has(column)),
    [columns, pinnedSet],
  )
  const pinnedRightColumns = React.useMemo(
    () => columns.filter((column) => pinnedRightSet.has(column) && !pinnedSet.has(column)),
    [columns, pinnedRightSet, pinnedSet],
  )
  const displayColumns = React.useMemo(() => {
    const leftSet = pinnedSet
    const rightSet = new Set(pinnedRightColumns)
    return [
      ...pinnedColumns,
      ...columns.filter((column) => !leftSet.has(column) && !rightSet.has(column)),
      ...pinnedRightColumns,
    ]
  }, [columns, pinnedColumns, pinnedRightColumns, pinnedSet])

  const setColumnHidden = React.useCallback((column: string, hidden: boolean) => {
    setPrefs((prev) => ({
      ...prev,
      hidden: hidden
        ? Array.from(new Set([...prev.hidden, column]))
        : prev.hidden.filter((candidate) => candidate !== column),
    }))
  }, [])

  const showOnlyColumn = React.useCallback(
    (column: string) => {
      setPrefs((prev) => ({
        ...prev,
        hidden: allColumns.filter((candidate) => candidate !== column),
      }))
    },
    [allColumns],
  )

  const resetColumns = React.useCallback(() => {
    setPrefs((prev) => ({
      order: [],
      hidden: [],
      widths: {},
      pinned: [...DEFAULT_PINNED_COLUMNS],
      pinnedRight: [],
      dictionaries: prev.dictionaries,
      renderers: prev.renderers,
      subqueries: prev.subqueries,
      colors: prev.colors,
    }))
  }, [])

  const setColumnColors = React.useCallback((column: string, rules: ColumnColorRule[]) => {
    setPrefs((prev) => {
      const colors = { ...prev.colors }
      if (rules.length > 0) colors[column] = rules
      else delete colors[column]
      return { ...prev, colors }
    })
  }, [])

  const setColumnRenderer = React.useCallback((column: string, renderer: ColumnRender) => {
    setPrefs((prev) => {
      const renderers = { ...prev.renderers }
      if (renderer === "default") delete renderers[column]
      else renderers[column] = renderer
      return { ...prev, renderers }
    })
  }, [])

  const setColumnPin = React.useCallback((column: string, side: ColumnPinSide | null) => {
    setPrefs((prev) => {
      const pinned = prev.pinned.filter((candidate) => candidate !== column)
      const pinnedRight = prev.pinnedRight.filter((candidate) => candidate !== column)
      if (side === "left") pinned.push(column)
      else if (side === "right") pinnedRight.push(column)
      const sameLeft =
        pinned.length === prev.pinned.length &&
        pinned.every((candidate, index) => candidate === prev.pinned[index])
      const sameRight =
        pinnedRight.length === prev.pinnedRight.length &&
        pinnedRight.every((candidate, index) => candidate === prev.pinnedRight[index])
      if (sameLeft && sameRight) return prev
      return { ...prev, pinned, pinnedRight }
    })
  }, [])

  const toggleColumnPinned = React.useCallback(
    (column: string) => {
      setColumnPin(column, pinnedSet.has(column) ? null : "left")
    },
    [pinnedSet, setColumnPin],
  )

  const moveColumn = React.useCallback(
    (column: string, direction: -1 | 1) => {
      setPrefs((prev) => {
        // Reorder only within the same pin group (left / middle / right),
        // otherwise a move would be invisible across frozen boundaries.
        const sideOf = (candidate: string) =>
          columnPinSide(candidate, prev.pinned, prev.pinnedRight)
        const side = sideOf(column)
        const group = columns.filter((candidate) => sideOf(candidate) === side)
        const index = group.indexOf(column)
        const target = index + direction
        if (index < 0 || target < 0 || target >= group.length) return prev
        const next = group.slice()
        ;[next[index], next[target]] = [next[target], next[index]]
        const leftOrder =
          side === "left" ? next : columns.filter((c) => sideOf(c) === "left")
        const middleOrder =
          side === null ? next : columns.filter((c) => sideOf(c) === null)
        const rightOrder =
          side === "right" ? next : columns.filter((c) => sideOf(c) === "right")
        const ordered = [...leftOrder, ...middleOrder, ...rightOrder]
        const rest = allColumns.filter((candidate) => !ordered.includes(candidate))
        return { ...prev, order: [...ordered, ...rest] }
      })
    },
    [columns, allColumns],
  )

  const reorderColumn = React.useCallback(
    (source: string, target: string, position: ColumnDropPosition) => {
      setPrefs((prev) => {
        const order = reorderVisibleColumns(
          prev.order,
          displayColumns,
          allColumns,
          prev.pinned,
          source,
          target,
          position,
          prev.pinnedRight,
        )
        return order === prev.order ? prev : { ...prev, order }
      })
    },
    [allColumns, displayColumns],
  )

  const startResize = React.useCallback((column: string, event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const header = (event.currentTarget as HTMLElement).closest("th")
    const startWidth = header?.getBoundingClientRect().width ?? 160
    const startX = event.clientX
    const onMove = (moveEvent: MouseEvent) => {
      const width = Math.min(
        COLUMN_MAX_WIDTH,
        Math.max(COLUMN_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
      )
      setPrefs((prev) => ({ ...prev, widths: { ...prev.widths, [column]: Math.round(width) } }))
    }
    const cleanup = () => {
      document.removeEventListener("mousemove", onMove)
      document.removeEventListener("mouseup", onUp)
      document.body.style.userSelect = ""
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null
    }
    const onUp = () => cleanup()
    // A second drag, or an unmount while the pointer is down, must not leave
    // global listeners behind or keep the page unselectable.
    resizeCleanupRef.current?.()
    resizeCleanupRef.current = cleanup
    document.body.style.userSelect = "none"
    document.addEventListener("mousemove", onMove)
    document.addEventListener("mouseup", onUp)
  }, [])

  return {
    prefs,
    setPrefs,
    hiddenSet,
    pinnedSet,
    pinnedRightSet,
    columns,
    pinnedColumns,
    pinnedRightColumns,
    displayColumns,
    setColumnHidden,
    showOnlyColumn,
    resetColumns,
    setColumnColors,
    setColumnRenderer,
    setColumnPin,
    toggleColumnPinned,
    moveColumn,
    reorderColumn,
    startResize,
  }
}
