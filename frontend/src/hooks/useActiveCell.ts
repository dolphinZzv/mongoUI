import * as React from "react"

export interface ActiveCell {
  row: number
  column: string
}

interface UseActiveCellOptions {
  documents: readonly unknown[]
  displayColumns: string[]
}

/**
 * Keyboard cursor for the documents table: row + column, scrolling the active
 * cell into view and keeping the row highlight in sync.
 */
export function useActiveCell({ documents, displayColumns }: UseActiveCellOptions) {
  const [activeRow, setActiveRow] = React.useState<number | null>(null)
  const [activeCell, setActiveCell] = React.useState<ActiveCell | null>(null)

  const focusRow = React.useCallback(
    (index: number | null) => {
      if (index === null || documents.length === 0) {
        setActiveRow(null)
        setActiveCell(null)
        return
      }
      const clamped = Math.max(0, Math.min(index, documents.length - 1))
      setActiveRow(clamped)
      setActiveCell((prev) => {
        const column =
          prev?.column && displayColumns.includes(prev.column)
            ? prev.column
            : displayColumns[0]
        return column ? { row: clamped, column } : null
      })
    },
    [documents.length, displayColumns],
  )

  const moveActiveCell = React.useCallback(
    (rowDelta: number, columnDelta: number) => {
      if (documents.length === 0 || displayColumns.length === 0) return
      setActiveCell((prev) => {
        const baseRow = prev?.row ?? activeRow ?? 0
        const columnIndex = prev ? Math.max(0, displayColumns.indexOf(prev.column)) : 0
        const row = Math.max(0, Math.min(baseRow + rowDelta, documents.length - 1))
        const column = Math.max(
          0,
          Math.min(columnIndex + columnDelta, displayColumns.length - 1),
        )
        return { row, column: displayColumns[column] }
      })
    },
    [activeRow, displayColumns, documents.length],
  )

  React.useEffect(() => {
    if (activeCell) setActiveRow(activeCell.row)
  }, [activeCell])

  // Keep the focused cell visible without moving the whole page.
  React.useEffect(() => {
    if (!activeCell) return
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-row-index="${activeCell.row}"] [data-column="${CSS.escape(activeCell.column)}"]`,
        )
        ?.scrollIntoView({ block: "nearest", inline: "nearest" })
    })
  }, [activeCell])

  return {
    activeRow,
    setActiveRow,
    activeCell,
    setActiveCell,
    focusRow,
    moveActiveCell,
  }
}
