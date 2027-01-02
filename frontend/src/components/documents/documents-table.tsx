import * as React from "react"
import { toast } from "sonner"
import {
  Eye,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  Code2,
  Columns3,
  Copy,
  Image,
  LineChart,
  Link2,
  Palette,
  QrCode,
  Pencil,
  Pin,
  PinOff,
  Rows3,
  Search,
  SlidersHorizontal,
  Timer,
  ToggleLeft,
  Trash2,
} from "lucide-react"

import { DocumentsTableStates } from "@/components/documents/documents-table-states"
import {
  CellValue,
  InlineCellEditor,
  cellValueOverflows,
  isPreviewableValue,
} from "@/components/documents/cell"
import { useDocumentsTable } from "@/components/documents/documents-table-context"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useColumnDrag } from "@/hooks/useColumnDrag"
import { useProgressiveRows } from "@/hooks/useProgressiveRows"
import { useI18n } from "@/lib/i18n"
import { columnRenderMode } from "@/lib/columnPrefs"
import { columnColorRule, columnColorStyle } from "@/lib/columnColors"
import { documentId, prettyJSON } from "@/lib/mongo"
import { cn } from "@/lib/utils"

/** Inset shadow marking the right edge of the frozen left region once scrolled. */
const PINNED_EDGE_SHADOW = "cell-frozen-edge"
/** Inset shadow marking the left edge of the frozen right region while scrollable. */
const PINNED_LEFT_EDGE_SHADOW = "cell-frozen-edge-start"

/** Desktop documents table, reading shared state from DocumentsTableContext. */
export function DocumentsTable() {
  const { t } = useI18n()
  const {
    connectionId,
    database,
    loading,
    error,
    documents,
    columns,
    displayColumns,
    prefs,
    pinnedRows,
    sortSpec,
    pinnedSet,
    pinnedColumns,
    pinnedRightSet,
    pinnedRightColumns,
    frozen,
    selected,
    selectedColumns,
    allSelected,
    allMatching,
    filterActive,
    readOnly,
    activeRow,
    activeCell,
    inlineEdit,
    inlineBusy,
    copyText,
    load,
    clearFilter,
    setEditing,
    setTransfer,
    setInlineEdit,
    setValuePreview,
    setCellMenu,
    setConfirm,
    setSort,
    setDictionaryColumn,
    setSubqueryColumn,
    setColumnRenderer,
    setActiveCell,
    toggleOne,
    toggleAll,
    toggleSort,
    startResize,
    moveColumn,
    reorderColumn,
    setColumnPin,
    togglePinnedRow,
    setColumnHidden,
    onSelectColumn,
    onVisualizeColumn,
    onEditColumnColors,
    showOnlyColumn,
    resetColumns,
    copyToClipboard,
    beginInlineEdit,
    saveInlineEdit,
    canEditCell,
    onRowMouseDown,
    onRowMouseEnter,
    onRowMouseUp,
    dragMovedRef,
    onOpenDetail,
  } = useDocumentsTable()
  const progressive = useProgressiveRows(documents.length)

  const sideOf = React.useCallback(
    (column: string): "left" | "right" | null =>
      pinnedSet.has(column) ? "left" : pinnedRightSet.has(column) ? "right" : null,
    [pinnedRightSet, pinnedSet],
  )
  const canDropColumn = React.useCallback(
    (source: string, target: string) => source !== target && sideOf(source) === sideOf(target),
    [sideOf],
  )
  const { dragSource: dragColumn, dropTarget, headerProps } = useColumnDrag({
    canDrop: canDropColumn,
    onDrop: reorderColumn,
  })

  // Hiding the active column must also drop its keyboard cursor/editor.
  const hideColumn = React.useCallback(
    (column: string) => {
      setColumnHidden(column, true)
      setActiveCell((current) => (current?.column === column ? null : current))
      setInlineEdit((current) => (current?.column === column ? null : current))
    },
    [setActiveCell, setColumnHidden, setInlineEdit],
  )
  const showOnly = React.useCallback(
    (column: string) => {
      showOnlyColumn(column)
      setActiveCell((current) => (current && current.column !== column ? null : current))
      setInlineEdit((current) => (current && current.column !== column ? null : current))
    },
    [setActiveCell, setInlineEdit, showOnlyColumn],
  )

  const tableId = React.useId()
  const visibleRows = React.useMemo(
    () =>
      documents.slice(0, progressive.visibleCount).map((doc, index) => ({
        doc,
        index,
        id: documentId(doc),
      })),
    [documents, progressive.visibleCount],
  )
  const pinnedVisible = React.useMemo(() => {
    const byId = new Map<string, (typeof visibleRows)[number]>()
    for (const row of visibleRows) if (row.id !== null) byId.set(row.id, row)
    return pinnedRows
      .map((id) => byId.get(id))
      .filter((row): row is (typeof visibleRows)[number] => row !== undefined)
  }, [pinnedRows, visibleRows])
  const pinnedVisibleIds = React.useMemo(
    () => new Set(pinnedVisible.map((row) => row.id as string)),
    [pinnedVisible],
  )
  const normalRows = React.useMemo(
    () => visibleRows.filter((row) => row.id === null || !pinnedVisibleIds.has(row.id)),
    [pinnedVisibleIds, visibleRows],
  )
  const [pinnedTops, setPinnedTops] = React.useState<Record<string, number>>({})
  const pinnedSignature = pinnedVisible.map((row) => row.id).join("|")
  React.useLayoutEffect(() => {
    const table = document.querySelector(`table[data-docs-table="${tableId}"]`)
    const heights = new Map<string, number>()
    table
      ?.querySelectorAll<HTMLTableRowElement>("tr[data-pin-id]")
      .forEach((row) => {
        const id = row.dataset.pinId
        if (id) heights.set(id, row.getBoundingClientRect().height)
      })
    const next: Record<string, number> = {}
    let top = 0
    for (const row of pinnedVisible) {
      if (!row.id) continue
      next[row.id] = top
      top += heights.get(row.id) ?? 33
    }
    setPinnedTops((prev) => {
      const prevKeys = Object.keys(prev)
      const nextKeys = Object.keys(next)
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((key) => prev[key] === next[key])
      ) {
        return prev
      }
      return next
    })
  }, [pinnedSignature, pinnedVisible, displayColumns.length, tableId])

  const renderRow = (
    doc: (typeof documents)[number],
    index: number,
    isPinnedRow: boolean,
    pinnedTop = 0,
  ) => {
    const id = documentId(doc)
    const isSelected = id !== null && selected.has(id)
    return (
      <TableRow
        key={id ?? index}
        data-row-index={index}
        data-pinned={isPinnedRow ? "true" : undefined}
        data-pin-id={isPinnedRow && id ? id : undefined}
        data-state={isSelected ? "selected" : undefined}
        data-active={activeRow === index ? "true" : undefined}
        className={cn(
          "group",
          isPinnedRow && "sticky z-[15] bg-muted hover:bg-muted",
          !isPinnedRow && activeRow === index && "bg-accent/40 hover:bg-accent/40",
        )}
        style={
          isPinnedRow
            ? { top: `calc(2.5rem + ${pinnedTop}px)` }
            : { contentVisibility: "auto", containIntrinsicSize: "auto 2rem" }
        }
        onMouseDown={(event) => onRowMouseDown(index, event)}
        onDoubleClick={() => {
          if (dragMovedRef.current) {
            dragMovedRef.current = false
            return
          }
          setInlineEdit(null)
          if (!readOnly) setEditing({ mode: "edit", document: doc })
        }}
      >
        <TableCell
          data-sticky-checkbox
          className="cell-frozen sticky left-0 z-10 w-10"
        >
          <Checkbox
            checked={isSelected}
            disabled={id === null}
            onCheckedChange={(checked) => id && toggleOne(id, checked === true)}
            aria-label={t("docs.selectRow")}
          />
        </TableCell>
        {displayColumns.map((column) => {
          const isLeftPinned = pinnedSet.has(column)
          const isRightPinned = pinnedRightSet.has(column)
          const isPinned = isLeftPinned || isRightPinned
          const left = frozen.offsets[column]
          const right = frozen.rightOffsets[column]
          const isLastLeftPinned =
            isLeftPinned && pinnedColumns[pinnedColumns.length - 1] === column
          const isFirstRightPinned =
            isRightPinned && pinnedRightColumns[0] === column
          const isColumnSelected = selectedColumns.has(column)
          const isEditing = inlineEdit?.row === index && inlineEdit.column === column
          const isActiveCell =
            activeCell?.row === index && activeCell.column === column
          const previewable = readOnly && isPreviewableValue(doc[column])
          const colorRule = columnColorRule(prefs.colors, column, doc[column])
          return (
            <TableCell
              key={column}
              data-column={column}
              data-active-cell={isActiveCell ? "true" : undefined}
              className={cn(
                "max-w-[320px]",
                !isEditing && "truncate",
                previewable && "cursor-pointer",
                isColumnSelected && "bg-primary/5",
                isActiveCell && "bg-primary/10 ring-primary/60 ring-1 ring-inset",
                isPinned && "cell-frozen sticky z-10",
                isLastLeftPinned && frozen.scrolled && PINNED_EDGE_SHADOW,
                isFirstRightPinned && frozen.scrolledRight && PINNED_LEFT_EDGE_SHADOW,
              )}
              style={{
                ...(prefs.widths[column]
                  ? {
                      width: prefs.widths[column],
                      minWidth: prefs.widths[column],
                      maxWidth: prefs.widths[column],
                    }
                  : {}),
                ...(isLeftPinned && left !== undefined ? { left } : {}),
                ...(isRightPinned && right !== undefined ? { right } : {}),
                ...(columnColorStyle(colorRule, "background") ?? {}),
              }}
              onClick={
                readOnly
                  ? (event) => {
                      setActiveCell({ row: index, column })
                      if (!cellValueOverflows(event.currentTarget)) return
                      setValuePreview({ column, value: doc[column] })
                    }
                  : () => setActiveCell({ row: index, column })
              }
              onDoubleClick={(event) => {
                if (!canEditCell(index, column)) return
                event.stopPropagation()
                beginInlineEdit(index, column)
              }}
            >
              {isEditing ? (
                <InlineCellEditor
                  value={doc[column]}
                  busy={inlineBusy}
                  onSave={(value) => saveInlineEdit(index, column, value)}
                  onCancel={() => setInlineEdit(null)}
                />
              ) : (
                <CellValue
                  value={doc[column]}
                  previewable={previewable}
                  colorStyle={columnColorStyle(colorRule, "text")}
                  dictionary={prefs.dictionaries[column]}
                  subquery={prefs.subqueries[column]}
                  connectionId={connectionId}
                  database={database}
                  renderer={columnRenderMode(prefs.renderers, prefs.dictionaries, column)}
                  toggleDisabled={inlineBusy}
                  onToggle={
                    canEditCell(index, column) &&
                    (prefs.renderers[column] === "checkbox" ||
                      prefs.renderers[column] === "switch")
                      ? (next) => void saveInlineEdit(index, column, next)
                      : undefined
                  }
                  onExpand={
                    readOnly ? () => setValuePreview({ column, value: doc[column] }) : undefined
                  }
                />
              )}
            </TableCell>
          )
        })}
        <TableCell data-sticky-actions className="cell-frozen sticky right-0 z-10 w-12">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className={isPinnedRow ? "text-primary" : undefined}
                aria-label={t("docs.rowActions")}
              >
                {isPinnedRow ? <Pin className="fill-current" /> : <Rows3 />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                onSelect={() => {
                  setInlineEdit(null)
                  onOpenDetail(index)
                }}
              >
                <Eye /> {t("docs.viewDetails")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={readOnly}
                onSelect={() => {
                  setInlineEdit(null)
                  setEditing({ mode: "edit", document: doc })
                }}
              >
                <Pencil /> {t("docs.editDocument")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!id}
                onSelect={() => id && togglePinnedRow(id)}
              >
                {isPinnedRow ? <PinOff /> : <Pin />}{" "}
                {isPinnedRow ? t("docs.unpinRow") : t("docs.pinRow")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  void copyToClipboard(prettyJSON(doc)).then((ok) =>
                    ok
                      ? toast.success(t("docs.copyOk"))
                      : toast.error(t("common.copyFailed")),
                  )
                }}
              >
                <Copy /> {t("docs.copyJson")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={readOnly || !id}
                onSelect={() => setConfirm({ type: "one", document: doc })}
              >
                <Trash2 /> {t("common.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </TableCell>
      </TableRow>
    )
  }

  return (
        <Table data-docs-table={tableId} className="min-w-[720px]">
          <TableHeader className="bg-background sticky top-0 z-20">
            <TableRow className="hover:bg-transparent">
              <TableHead
                data-sticky-checkbox
                className="cell-frozen sticky left-0 z-30 w-10"
              >
                <Checkbox
                  checked={allSelected || allMatching}
                  onCheckedChange={(checked) => toggleAll(checked === true)}
                  aria-label={t("docs.selectAll")}
                />
              </TableHead>
              {displayColumns.map((column) => {
                const direction = sortSpec?.column === column ? sortSpec.direction : undefined
                const width = prefs.widths[column]
                const isLeftPinned = pinnedSet.has(column)
                const isRightPinned = pinnedRightSet.has(column)
                const isPinned = isLeftPinned || isRightPinned
                const left = frozen.offsets[column]
                const right = frozen.rightOffsets[column]
                const isLastLeftPinned =
                  isLeftPinned && pinnedColumns[pinnedColumns.length - 1] === column
                const isFirstRightPinned =
                  isRightPinned && pinnedRightColumns[0] === column
                const isColumnSelected = selectedColumns.has(column)
                const renderMode = columnRenderMode(
                  prefs.renderers,
                  prefs.dictionaries,
                  column,
                )
                const hasColorRules = (prefs.colors[column]?.length ?? 0) > 0
                return (
                  <TableHead
                    key={column}
                    data-column={column}
                    data-dragging={dragColumn === column ? "true" : undefined}
                    scope="col"
                    title={t("docs.dragColumn")}
                    {...headerProps(column)}
                    className={cn(
                      "group cursor-grab font-mono text-xs active:cursor-grabbing",
                      isPinned ? "cell-frozen sticky z-30" : "relative",
                      isLastLeftPinned && frozen.scrolled && PINNED_EDGE_SHADOW,
                      isFirstRightPinned && frozen.scrolledRight && PINNED_LEFT_EDGE_SHADOW,
                      isColumnSelected && "bg-primary/10 text-foreground",
                      dragColumn === column && "opacity-50",
                    )}
                    style={{
                      ...(width ? { width, minWidth: width, maxWidth: width } : {}),
                      ...(isLeftPinned && left !== undefined ? { left } : {}),
                      ...(isRightPinned && right !== undefined ? { right } : {}),
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(event) => {
                          if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
                            event.preventDefault()
                            onSelectColumn(
                              column,
                              event.metaKey || event.ctrlKey || event.shiftKey,
                            )
                            return
                          }
                          toggleSort(column)
                        }}
                        title={
                          direction
                            ? direction === 1
                              ? t("docs.sortedAsc")
                              : t("docs.sortedDesc")
                            : t("docs.sortBy", { column })
                        }
                        aria-pressed={isColumnSelected}
                        className={cn(
                          "hover:text-foreground flex min-w-0 flex-1 items-center gap-1 rounded",
                          isColumnSelected && "text-primary",
                        )}
                      >
                        <span className="truncate">{column}</span>
                        {isColumnSelected ? (
                          <Columns3 className="text-primary size-3 shrink-0" />
                        ) : null}
                        {renderMode === "dictionary" ? (
                          <BookOpen className="text-primary size-3 shrink-0" />
                        ) : renderMode === "checkbox" ? (
                          <CheckSquare className="text-primary size-3 shrink-0" />
                        ) : renderMode === "switch" ? (
                          <ToggleLeft className="text-primary size-3 shrink-0" />
                        ) : renderMode === "date" ? (
                          <CalendarDays className="text-primary size-3 shrink-0" />
                        ) : renderMode === "link" ? (
                          <Link2 className="text-primary size-3 shrink-0" />
                        ) : renderMode === "image" ? (
                          <Image className="text-primary size-3 shrink-0" />
                        ) : renderMode === "html" ? (
                          <Code2 className="text-primary size-3 shrink-0" />
                        ) : renderMode === "qrcode" ? (
                          <QrCode className="text-primary size-3 shrink-0" />
                        ) : null}
                        {hasColorRules ? (
                          <Palette className="text-primary size-3 shrink-0" />
                        ) : null}
                        {direction === 1 ? (
                          <ArrowUp className="size-3 shrink-0" />
                        ) : direction === -1 ? (
                          <ArrowDown className="size-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="size-3 shrink-0 opacity-0 group-hover:opacity-60" />
                        )}
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            title={t("docs.columnActions")}
                            aria-label={t("docs.columnActions")}
                            className="text-muted-foreground hover:text-foreground shrink-0 rounded p-0.5 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
                          >
                            <ChevronDown className="size-3" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-52">
                          <DropdownMenuItem onSelect={() => onSelectColumn(column, true)}>
                            <Columns3 />{" "}
                            {isColumnSelected
                              ? t("docs.deselectColumn")
                              : t("docs.selectColumn")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onVisualizeColumn(column)}>
                            <LineChart /> {t("docs.visualizeColumn")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => toggleSort(column)}>
                            {direction === 1 ? t("docs.sortDesc") : t("docs.sortAsc")}
                          </DropdownMenuItem>
                          {direction ? (
                            <DropdownMenuItem
                              onSelect={() => {
                                setSort("")
                                void load({ skip: 0, sort: "" })
                              }}
                            >
                              {t("docs.clearSort")}
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              <SlidersHorizontal /> {t("docs.renderAs")}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="w-48">
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "default")}>
                                <Rows3 /> {t("docs.render.default")}
                                {renderMode === "default" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setDictionaryColumn(column)}>
                                <BookOpen /> {t("docs.render.dictionary")}
                                {renderMode === "dictionary" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setSubqueryColumn(column)}>
                                <Search /> {t("docs.render.subquery")}
                                {renderMode === "subquery" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "checkbox")}>
                                <CheckSquare /> {t("docs.render.checkbox")}
                                {renderMode === "checkbox" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "switch")}>
                                <ToggleLeft /> {t("docs.render.switch")}
                                {renderMode === "switch" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "date")}>
                                <CalendarDays /> {t("docs.render.date")}
                                {renderMode === "date" ? <Check className="ml-auto size-4" /> : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setColumnRenderer(column, "duration")}
                              >
                                <Timer /> {t("docs.render.duration")}
                                {renderMode === "duration" ? (
                                  <Check className="ml-auto size-4" />
                                ) : null}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "link")}>
                                <Link2 /> {t("docs.render.link")}
                                {renderMode === "link" ? (
                                  <Check className="ml-auto size-4" />
                                ) : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "image")}>
                                <Image /> {t("docs.render.image")}
                                {renderMode === "image" ? (
                                  <Check className="ml-auto size-4" />
                                ) : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "html")}>
                                <Code2 /> {t("docs.render.html")}
                                {renderMode === "html" ? (
                                  <Check className="ml-auto size-4" />
                                ) : null}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setColumnRenderer(column, "qrcode")}>
                                <QrCode /> {t("docs.render.qrcode")}
                                {renderMode === "qrcode" ? (
                                  <Check className="ml-auto size-4" />
                                ) : null}
                              </DropdownMenuItem>
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuItem onSelect={() => onEditColumnColors(column)}>
                            <Palette /> {t("docs.conditionalColors")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() =>
                              void copyToClipboard(column).then((ok) =>
                                ok
                                  ? toast.success(t("common.copied"))
                                  : toast.error(t("common.copyFailed")),
                              )
                            }
                          >
                            <Copy /> {t("docs.copyField")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => moveColumn(column, -1)}>
                            <ArrowLeft /> {t("docs.moveLeft")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => moveColumn(column, 1)}>
                            <ArrowRight /> {t("docs.moveRight")}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {isLeftPinned ? (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, "right")}
                              >
                                <Pin className="rotate-90" /> {t("docs.pinColumnRight")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, null)}
                              >
                                <PinOff /> {t("docs.unpinColumn")}
                              </DropdownMenuItem>
                            </>
                          ) : isRightPinned ? (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, "left")}
                              >
                                <Pin /> {t("docs.pinColumn")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, null)}
                              >
                                <PinOff /> {t("docs.unpinColumn")}
                              </DropdownMenuItem>
                            </>
                          ) : (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, "left")}
                              >
                                <Pin /> {t("docs.pinColumn")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setColumnPin(column, "right")}
                              >
                                <Pin className="rotate-90" /> {t("docs.pinColumnRight")}
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => hideColumn(column)}>
                            {t("docs.hideColumn")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => showOnly(column)}>
                            {t("docs.showOnly")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={resetColumns}>
                            {t("docs.resetColumns")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      data-column-resize
                      onMouseDown={(event) => startResize(column, event)}
                      className="hover:bg-primary/40 absolute inset-y-0 right-0 w-1 cursor-col-resize"
                    />
                    {dropTarget?.column === column && dragColumn ? (
                      <span
                        aria-hidden
                        className={cn(
                          "bg-primary pointer-events-none absolute inset-y-0 z-40 w-0.5",
                          dropTarget.position === "before" ? "left-0" : "right-0",
                        )}
                      />
                    ) : null}
                  </TableHead>
                )
              })}
              <TableHead
                data-sticky-actions
                className="cell-frozen sticky right-0 z-30 w-12"
              />
            </TableRow>
          </TableHeader>
          <TableBody
            onContextMenu={(event) => {
              const td = (event.target as HTMLElement).closest("td[data-column]")
              const tr = (event.target as HTMLElement).closest("tr[data-row-index]")
              const column = td?.getAttribute("data-column")
              const raw = tr?.getAttribute("data-row-index")
              if (!column || raw === null || raw === undefined) return
              event.preventDefault()
              setCellMenu({ x: event.clientX, y: event.clientY, row: Number(raw), column })
            }}
            onMouseMove={(event) => {
              const tr = (event.target as HTMLElement).closest("tr")
              const raw = tr?.getAttribute("data-row-index")
              if (raw !== null && raw !== undefined) onRowMouseEnter(Number(raw))
            }}
            onMouseUp={onRowMouseUp}
          >
            <DocumentsTableStates
              loading={loading}
              error={error}
              hasDocuments={documents.length > 0}
              columnCount={columns.length}
              filterActive={filterActive}
              readOnly={readOnly}
              onRetry={() => void load({})}
              onCopyError={copyText}
              onClearFilter={clearFilter}
              onInsert={() => setEditing({ mode: "insert" })}
              onImport={() => setTransfer("import")}
            />
            {pinnedVisible.map((row) =>
              renderRow(
                row.doc,
                row.index,
                true,
                row.id ? pinnedTops[row.id] ?? 0 : 0,
              ),
            )}
            {normalRows.map((row) => renderRow(row.doc, row.index, false))}
            {progressive.hasMore ? (
              <tr ref={progressive.sentinelRef as React.RefObject<HTMLTableRowElement>} aria-hidden>
                <td
                  colSpan={displayColumns.length + 2}
                  className="text-muted-foreground h-8 text-center text-xs"
                >
                  {t("common.loading")}
                </td>
              </tr>
            ) : null}
          </TableBody>
        </Table>  )
}
