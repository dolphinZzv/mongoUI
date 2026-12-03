import * as React from "react"

import { documentId } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

interface UseRowRangeSelectionOptions {
  documents: MongoDocument[]
  selected: Set<string>
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
}

/**
 * Modifier-drag row selection. A plain drag keeps native text selection; hold
 * Cmd/Ctrl (or Shift) to select a range/add rows, then release to finish.
 */
export function useRowRangeSelection({
  documents,
  selected,
  setSelected,
}: UseRowRangeSelectionOptions) {
  const [dragging, setDragging] = React.useState(false)
  const draggingRef = React.useRef(false)
  const dragAnchorRef = React.useRef<number | null>(null)
  const dragBaseRef = React.useRef<Set<string>>(new Set())
  const dragMovedRef = React.useRef(false)
  const dragHoverRef = React.useRef<number | null>(null)

  const idsInRange = React.useCallback(
    (a: number, b: number) => {
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const ids: string[] = []
      for (let i = lo; i <= hi; i++) {
        const doc = documents[i]
        const id = doc ? documentId(doc) : null
        if (id) ids.push(id)
      }
      return ids
    },
    [documents],
  )

  React.useEffect(() => {
    const onUp = () => {
      if (!draggingRef.current) return
      draggingRef.current = false
      setDragging(false)
    }
    document.addEventListener("mouseup", onUp)
    return () => document.removeEventListener("mouseup", onUp)
  }, [])

  const onRowMouseDown = (index: number, event: React.MouseEvent) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (
      target.closest(
        'button, a, input, [role="checkbox"], [data-slot="checkbox"], [role="switch"], [data-slot="switch"], [role="menuitem"]',
      )
    ) {
      return
    }
    const additive = event.metaKey || event.ctrlKey
    const range = event.shiftKey

    // A plain drag keeps the browser's native text selection so text can be
    // selected and copied. Hold Ctrl/Cmd (or Shift) to drag-select rows.
    if (!additive && !range) {
      dragAnchorRef.current = index
      dragBaseRef.current = new Set(selected)
      dragMovedRef.current = false
      return
    }

    event.preventDefault()
    dragMovedRef.current = false
    dragHoverRef.current = index

    if (range && dragAnchorRef.current !== null) {
      setSelected(new Set([...dragBaseRef.current, ...idsInRange(dragAnchorRef.current, index)]))
    } else {
      const base = additive ? new Set(selected) : new Set<string>()
      const id = documents[index] ? documentId(documents[index]) : null
      if (id) base.add(id)
      dragBaseRef.current = base
      dragAnchorRef.current = index
      setSelected(base)
    }
    draggingRef.current = true
    setDragging(true)
  }

  const onRowMouseEnter = (index: number) => {
    if (!draggingRef.current || dragAnchorRef.current === null) return
    if (dragHoverRef.current === index) return
    dragHoverRef.current = index
    dragMovedRef.current = true
    setSelected(new Set([...dragBaseRef.current, ...idsInRange(dragAnchorRef.current, index)]))
  }

  /** Finalize on the row under the pointer; the last mousemove can be coalesced. */
  const onRowMouseUp = (event: React.MouseEvent<HTMLElement>) => {
    if (!draggingRef.current || dragAnchorRef.current === null) return
    const tr = (event.target as HTMLElement).closest("tr")
    const raw = tr?.getAttribute("data-row-index")
    if (raw === null || raw === undefined) return
    const index = Number(raw)
    dragHoverRef.current = index
    setSelected(new Set([...dragBaseRef.current, ...idsInRange(dragAnchorRef.current, index)]))
  }

  return { dragging, dragMovedRef, onRowMouseDown, onRowMouseEnter, onRowMouseUp }
}
