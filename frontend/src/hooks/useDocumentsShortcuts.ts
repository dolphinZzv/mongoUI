import * as React from "react"

import type { DeleteConfirm, EditingState } from "@/components/documents/documents-dialogs"
import { documentId, formatValue, prettyJSON } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

export interface CellPreview {
  column: string
  value: unknown
}

export interface InlineEditTarget {
  row: number
  column: string
}

interface UseDocumentsShortcutsOptions {
  activeRow: number | null
  activeCell: InlineEditTarget | null
  setActiveRow: React.Dispatch<React.SetStateAction<number | null>>
  setActiveCell: React.Dispatch<React.SetStateAction<InlineEditTarget | null>>
  documents: MongoDocument[]
  readOnly: boolean
  selected: Set<string>
  toggleOne: (id: string, checked: boolean) => void
  copyText: (text: string) => void
  openChart: () => void
  focusRow: (index: number | null) => void
  moveActiveCell: (rowDelta: number, columnDelta: number) => void
  setValuePreview: React.Dispatch<React.SetStateAction<CellPreview | null>>
  setInlineEdit: React.Dispatch<React.SetStateAction<InlineEditTarget | null>>
  setEditing: React.Dispatch<React.SetStateAction<EditingState | null>>
  setConfirm: React.Dispatch<React.SetStateAction<DeleteConfirm | null>>
}

/**
 * Global documents-table shortcuts: j/k move rows, h/l and arrows move cells,
 * Enter edits, Space selects, and single letters copy the active cell.
 */
export function useDocumentsShortcuts({
  activeRow,
  activeCell,
  setActiveRow,
  setActiveCell,
  documents,
  readOnly,
  selected,
  toggleOne,
  copyText,
  openChart,
  focusRow,
  moveActiveCell,
  setValuePreview,
  setInlineEdit,
  setEditing,
  setConfirm,
}: UseDocumentsShortcutsOptions) {
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.code === "KeyG") {
        event.preventDefault()
        openChart()
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement
      if (
        target.isContentEditable ||
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [data-cell-menu]',
        )
      ) {
        return
      }
      switch (event.key) {
        case "/":
          event.preventDefault()
          document
            .querySelector<HTMLTextAreaElement>('[data-testid="mongo-filter-editor"]')
            ?.focus()
          break
        case "j":
          event.preventDefault()
          focusRow(activeRow === null ? 0 : activeRow + 1)
          break
        case "k":
          event.preventDefault()
          focusRow(activeRow === null ? 0 : activeRow - 1)
          break
        case "h":
        case "ArrowLeft":
          if (!activeCell) return
          event.preventDefault()
          moveActiveCell(0, -1)
          break
        case "l":
        case "ArrowRight":
          if (!activeCell) return
          event.preventDefault()
          moveActiveCell(0, 1)
          break
        case "ArrowDown":
          if (!activeCell) return
          event.preventDefault()
          moveActiveCell(1, 0)
          break
        case "ArrowUp":
          if (!activeCell) return
          event.preventDefault()
          moveActiveCell(-1, 0)
          break
        case "Enter": {
          if (!activeCell) return
          const doc = documents[activeCell.row]
          if (!doc) return
          event.preventDefault()
          if (readOnly) {
            setValuePreview({ column: activeCell.column, value: doc[activeCell.column] })
          } else if (activeCell.column !== "_id" && "_id" in doc) {
            setInlineEdit({ row: activeCell.row, column: activeCell.column })
          }
          break
        }
        case "y": {
          if (!activeCell) return
          const doc = documents[activeCell.row]
          if (!doc) return
          event.preventDefault()
          copyText(formatValue(doc[activeCell.column]))
          break
        }
        case "f":
          if (!activeCell) return
          event.preventDefault()
          copyText(activeCell.column)
          break
        case "i": {
          if (!activeCell) return
          const doc = documents[activeCell.row]
          if (!doc || !("_id" in doc)) return
          event.preventDefault()
          copyText(prettyJSON(doc._id))
          break
        }
        case "c": {
          if (!activeCell) return
          const doc = documents[activeCell.row]
          if (!doc) return
          event.preventDefault()
          copyText(prettyJSON({ $set: { [activeCell.column]: doc[activeCell.column] } }))
          break
        }
        case "o": {
          if (!activeCell) return
          const doc = documents[activeCell.row]
          if (!doc) return
          event.preventDefault()
          setValuePreview({ column: activeCell.column, value: doc[activeCell.column] })
          break
        }
        case " ": {
          if (activeRow === null) return
          const doc = documents[activeRow]
          const id = doc ? documentId(doc) : null
          if (!id) return
          event.preventDefault()
          toggleOne(id, !selected.has(id))
          break
        }
        case "e": {
          if (activeRow === null || readOnly) return
          const doc = documents[activeRow]
          if (!doc) return
          event.preventDefault()
          setEditing({ mode: "edit", document: doc })
          break
        }
        case "Delete":
        case "Backspace":
          if (selected.size === 0 || readOnly) return
          event.preventDefault()
          setConfirm({ type: "bulk" })
          break
        case "Escape":
          setActiveRow(null)
          setActiveCell(null)
          break
        default:
          break
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    activeCell,
    activeRow,
    copyText,
    documents,
    focusRow,
    moveActiveCell,
    openChart,
    readOnly,
    selected,
    setActiveCell,
    setActiveRow,
    setConfirm,
    setEditing,
    setInlineEdit,
    setValuePreview,
    toggleOne,
  ])
}
