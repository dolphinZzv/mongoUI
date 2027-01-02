import * as React from "react"

import type { FrozenColumns } from "@/hooks/useFrozenColumns"
import type {
  ColumnDropPosition,
  ColumnPinSide,
  ColumnPrefs,
  ColumnRender,
} from "@/lib/columnPrefs"
import type { FindResult, MongoDocument } from "@/lib/types"

/** State and actions shared by the documents table and its toolbar/menus. */
export interface DocumentsTableModel {
  connectionId: string
  database: string
  loading: boolean
  error: string | null
  total: number
  documents: MongoDocument[]
  columns: string[]
  displayColumns: string[]
  prefs: ColumnPrefs
  pinnedRows: string[]
  sortSpec: { column: string; direction: 1 | -1 } | null
  pinnedSet: Set<string>
  pinnedColumns: string[]
  pinnedRightSet: Set<string>
  pinnedRightColumns: string[]
  frozen: FrozenColumns
  dragging: boolean
  selected: Set<string>
  selectedColumns: Set<string>
  allMatching: boolean
  allSelected: boolean
  filterActive: boolean
  readOnly: boolean
  activeRow: number | null
  activeCell: { row: number; column: string } | null
  inlineEdit: { row: number; column: string } | null
  inlineBusy: boolean

  copyText: (text: string) => void
  load: (opts?: {
    skip?: number
    limit?: number
    filter?: string
    sort?: string
    projection?: string
  }) => Promise<FindResult | null>
  clearFilter: () => void

  setEditing: React.Dispatch<
    React.SetStateAction<{ mode: "insert" | "edit"; document?: MongoDocument } | null>
  >
  setTransfer: React.Dispatch<React.SetStateAction<"import" | "export" | null>>
  setInlineEdit: React.Dispatch<React.SetStateAction<{ row: number; column: string } | null>>
  setValuePreview: React.Dispatch<
    React.SetStateAction<{ column: string; value: unknown } | null>
  >
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
  setAllMatching: React.Dispatch<React.SetStateAction<boolean>>
  setCellMenu: React.Dispatch<
    React.SetStateAction<{ x: number; y: number; row: number; column: string } | null>
  >
  setConfirm: React.Dispatch<
    React.SetStateAction<
      { type: "one"; document: MongoDocument } | { type: "bulk" } | { type: "filter" } | null
    >
  >
  setSort: React.Dispatch<React.SetStateAction<string>>
  setDictionaryColumn: React.Dispatch<React.SetStateAction<string | null>>
  setSubqueryColumn: React.Dispatch<React.SetStateAction<string | null>>
  setColumnRenderer: (column: string, renderer: ColumnRender) => void
  setActiveCell: React.Dispatch<React.SetStateAction<{ row: number; column: string } | null>>

  toggleOne: (id: string, checked: boolean) => void
  toggleAll: (checked: boolean) => void
  toggleSort: (column: string) => void
  startResize: (column: string, event: React.MouseEvent) => void
  moveColumn: (column: string, delta: 1 | -1) => void
  reorderColumn: (source: string, target: string, position: ColumnDropPosition) => void
  setColumnPin: (column: string, side: ColumnPinSide | null) => void
  togglePinnedRow: (id: string) => void
  toggleColumnPinned: (column: string) => void
  setColumnHidden: (column: string, hidden: boolean) => void
  onSelectColumn: (column: string, additive: boolean) => void
  onVisualizeColumn: (column: string) => void
  onEditColumnColors: (column: string) => void
  showOnlyColumn: (column: string) => void
  resetColumns: () => void
  copyToClipboard: (text: string) => Promise<boolean>

  beginInlineEdit: (row: number, column: string) => void
  saveInlineEdit: (row: number, column: string, value: unknown) => Promise<boolean>
  canEditCell: (row: number, column: string) => boolean
  onRowMouseDown: (index: number, event: React.MouseEvent<HTMLTableRowElement>) => void
  onRowMouseEnter: (index: number) => void
  onRowMouseUp: (event: React.MouseEvent<HTMLElement>) => void
  dragMovedRef: React.MutableRefObject<boolean>
  openUpdateDialog: () => void
  onOpenDetail: (index: number) => void
}

const DocumentsTableContext = React.createContext<DocumentsTableModel | null>(null)

export function DocumentsTableProvider({
  value,
  children,
}: {
  value: DocumentsTableModel
  children: React.ReactNode
}) {
  return <DocumentsTableContext.Provider value={value}>{children}</DocumentsTableContext.Provider>
}

export function useDocumentsTable(): DocumentsTableModel {
  const value = React.useContext(DocumentsTableContext)
  if (!value) throw new Error("useDocumentsTable must be used inside DocumentsTableProvider")
  return value
}
