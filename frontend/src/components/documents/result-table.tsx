import * as React from "react"
import { Columns3, Pin, PinOff } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
import { useFrozenColumns } from "@/hooks/useFrozenColumns"
import { useProgressiveRows } from "@/hooks/useProgressiveRows"
import { useColumnDrag } from "@/hooks/useColumnDrag"
import { columnColorRule, columnColorStyle } from "@/lib/columnColors"
import { useI18n } from "@/lib/i18n"
import {
  readResultTablePrefs,
  resultTablePrefsKey,
  writeResultTablePrefs,
  type ResultTablePrefs,
} from "@/lib/resultTablePrefs"
import { cn } from "@/lib/utils"
import {
  columnPinSide,
  columnRenderMode,
  reorderVisibleColumns,
  type ColumnColorRules,
  type ColumnDictionaries,
  type ColumnDropPosition,
  type ColumnRenderers,
  type ColumnSubqueries,
} from "@/lib/columnPrefs"
import type { MongoDocument } from "@/lib/types"
import {
  CellValue,
  cellValueOverflows,
  isPreviewableValue,
} from "@/components/documents/cell"
import { CellValueDialog } from "@/components/documents/cell-value-dialog"

/** Inset shadow marking the right edge of the frozen left region once scrolled. */
const PINNED_EDGE_SHADOW = "cell-frozen-edge"
/** Inset shadow marking the left edge of the frozen right region while scrollable. */
const PINNED_LEFT_EDGE_SHADOW = "cell-frozen-edge-start"

/** Apply a saved order to the columns present in this result. */
function orderColumns(columns: string[], order: string[]): string[] {
  const present = new Set(columns)
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const column of order) {
    if (present.has(column) && !seen.has(column)) {
      ordered.push(column)
      seen.add(column)
    }
  }
  for (const column of columns) {
    if (!seen.has(column)) {
      ordered.push(column)
      seen.add(column)
    }
  }
  return ordered
}

interface ResultTableProps {
  documents: MongoDocument[]
  columns: string[]
  /** localStorage scope for the pinned-column choice, e.g. `sql:conn:db:col`. */
  storageKey: string
  /** Optional row selection used by the query result toolbar. */
  selectable?: boolean
  selected?: Set<number>
  onSelectedChange?: (next: Set<number>) => void
  /** Optional raw-value → display-label mappings from the collection prefs. */
  dictionaries?: ColumnDictionaries
  renderers?: ColumnRenderers
  subqueries?: ColumnSubqueries
  colors?: ColumnColorRules
  connectionId?: string
  database?: string
}

/**
 * Read-only result grid shared by the SQL, aggregation and script views.
 * Columns can be dragged into a new order and pinned to either edge so they
 * stay visible while scrolling horizontally; the choices are remembered per
 * `storageKey`.
 */
const EMPTY_SELECTION = new Set<number>()

export function ResultTable({
  documents,
  columns,
  storageKey,
  selectable = false,
  selected = EMPTY_SELECTION,
  onSelectedChange,
  dictionaries,
  renderers,
  subqueries,
  colors,
  connectionId,
  database,
}: ResultTableProps) {
  const { t } = useI18n()
  const progressive = useProgressiveRows(documents.length)
  const prefsKey = resultTablePrefsKey(storageKey)
  const [prefs, setPrefs] = React.useState<ResultTablePrefs>(() =>
    readResultTablePrefs(prefsKey),
  )
  const [valuePreview, setValuePreview] = React.useState<{
    column: string
    value: unknown
  } | null>(null)

  // Reload the stored choice when the caller switches collection/tab.
  React.useEffect(() => {
    setPrefs(readResultTablePrefs(prefsKey))
  }, [prefsKey])

  React.useEffect(() => {
    writeResultTablePrefs(prefsKey, prefs)
  }, [prefsKey, prefs])

  const orderedColumns = React.useMemo(
    () => orderColumns(columns, prefs.order),
    [columns, prefs.order],
  )
  // Only pin columns that are actually present in this result.
  const hiddenSet = React.useMemo(() => new Set(prefs.hidden), [prefs.hidden])
  const pinnedColumns = React.useMemo(
    () =>
      orderedColumns.filter(
        (column) => prefs.pinned.includes(column) && !hiddenSet.has(column),
      ),
    [orderedColumns, prefs.pinned, hiddenSet],
  )
  const pinnedRightColumns = React.useMemo(
    () =>
      orderedColumns.filter(
        (column) =>
          prefs.pinnedRight.includes(column) &&
          !prefs.pinned.includes(column) &&
          !hiddenSet.has(column),
      ),
    [orderedColumns, prefs.pinned, prefs.pinnedRight, hiddenSet],
  )
  const pinnedSet = React.useMemo(() => new Set(pinnedColumns), [pinnedColumns])
  const pinnedRightSet = React.useMemo(
    () => new Set(pinnedRightColumns),
    [pinnedRightColumns],
  )
  const visibleColumns = React.useMemo(
    () => orderedColumns.filter((column) => !hiddenSet.has(column)),
    [orderedColumns, hiddenSet],
  )
  const displayColumns = React.useMemo(
    () => [
      ...pinnedColumns,
      ...visibleColumns.filter(
        (column) => !pinnedSet.has(column) && !pinnedRightSet.has(column),
      ),
      ...pinnedRightColumns,
    ],
    [pinnedColumns, pinnedRightColumns, pinnedRightSet, pinnedSet, visibleColumns],
  )
  const allSelected = documents.length > 0 && documents.every((_, index) => selected.has(index))
  const someSelected = documents.some((_, index) => selected.has(index))

  const toggleAll = (checked: boolean) => {
    if (!onSelectedChange) return
    onSelectedChange(checked ? new Set(documents.map((_, index) => index)) : new Set())
  }

  const toggleRow = (index: number, checked: boolean) => {
    if (!onSelectedChange) return
    const next = new Set(selected)
    if (checked) next.add(index)
    else next.delete(index)
    onSelectedChange(next)
  }

  const toggleColumn = (column: string, visible: boolean) => {
    setPrefs((prev) => ({
      ...prev,
      hidden: visible
        ? prev.hidden.filter((item) => item !== column)
        : [...new Set([...prev.hidden, column])],
    }))
  }

  const frozen = useFrozenColumns(
    pinnedColumns,
    selectable ? 40 : 0,
    pinnedRightColumns,
  )

  const setPinned = (column: string, side: "left" | "right") => {
    setPrefs((prev) => {
      const current = columnPinSide(column, prev.pinned, prev.pinnedRight)
      const next = current === side ? null : side
      const pinned = prev.pinned.filter((item) => item !== column)
      const pinnedRight = prev.pinnedRight.filter((item) => item !== column)
      if (next === "left") pinned.push(column)
      else if (next === "right") pinnedRight.push(column)
      return { ...prev, pinned, pinnedRight }
    })
  }

  const canDropColumn = React.useCallback(
    (source: string, target: string) =>
      source !== target &&
      columnPinSide(source, pinnedColumns, pinnedRightColumns) ===
        columnPinSide(target, pinnedColumns, pinnedRightColumns),
    [pinnedColumns, pinnedRightColumns],
  )
  const reorderColumn = React.useCallback(
    (source: string, target: string, position: ColumnDropPosition) => {
      setPrefs((prev) => {
        const order = reorderVisibleColumns(
          prev.order,
          displayColumns,
          orderedColumns,
          prev.pinned,
          source,
          target,
          position,
          prev.pinnedRight,
        )
        return order === prev.order ? prev : { ...prev, order }
      })
    },
    [displayColumns, orderedColumns],
  )
  const { dragSource, dropTarget, headerProps } = useColumnDrag({
    canDrop: canDropColumn,
    onDrop: reorderColumn,
  })

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="bg-background flex shrink-0 items-center justify-end gap-1 border-b px-2 py-1">
          {selectable && selected.size > 0 ? (
            <span className="text-muted-foreground mr-auto text-[11px]">{selected.size}</span>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                title={t("result.columns")}
                aria-label={t("result.columns")}
                data-testid="query-columns"
              >
                <Columns3 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-auto">
              <DropdownMenuLabel>{t("result.columns")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {orderedColumns.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column}
                  checked={!hiddenSet.has(column)}
                  onCheckedChange={(checked) => toggleColumn(column, Boolean(checked))}
                  onSelect={(event) => event.preventDefault()}
                  className="font-mono text-xs"
                >
                  {column}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setPrefs((prev) => ({ ...prev, hidden: [] }))}
              >
                {t("result.showAllColumns")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div
          ref={frozen.scrollRef}
          onScroll={frozen.onScroll}
          className="scrollbar-thin min-h-0 flex-1 overflow-auto"
        >
          <Table>
          <TableHeader className="bg-background sticky top-0 z-20">
            <TableRow className="hover:bg-transparent">
              {selectable ? (
                <TableHead
                  data-sticky-checkbox
                  className="cell-frozen sticky left-0 z-30 w-10"
                >
                  <Checkbox
                    checked={allSelected ? true : someSelected ? "indeterminate" : false}
                    onCheckedChange={(checked) => toggleAll(Boolean(checked))}
                    aria-label={t("result.selectAll")}
                  />
                </TableHead>
              ) : null}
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
                return (
                  <TableHead
                    key={column}
                    data-column={column}
                    data-dragging={dragSource === column ? "true" : undefined}
                    scope="col"
                    title={t("docs.dragColumn")}
                    {...headerProps(column)}
                    className={cn(
                      "group cursor-grab font-mono text-xs active:cursor-grabbing",
                      isPinned ? "cell-frozen sticky z-30" : "relative",
                      isLastLeftPinned && frozen.scrolled && PINNED_EDGE_SHADOW,
                      isFirstRightPinned && frozen.scrolledRight && PINNED_LEFT_EDGE_SHADOW,
                      dragSource === column && "opacity-50",
                    )}
                    style={{
                      ...(isLeftPinned && left !== undefined ? { left } : {}),
                      ...(isRightPinned && right !== undefined ? { right } : {}),
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span className="truncate">{column}</span>
                      <button
                        type="button"
                        onClick={() => setPinned(column, "left")}
                        title={
                          isLeftPinned ? t("docs.unpinColumn") : t("docs.pinColumn")
                        }
                        aria-label={
                          isLeftPinned ? t("docs.unpinColumn") : t("docs.pinColumn")
                        }
                        aria-pressed={isLeftPinned}
                        className={cn(
                          "shrink-0 rounded p-0.5 transition-opacity",
                          isLeftPinned
                            ? "text-primary opacity-100"
                            : "text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                        )}
                      >
                        {isLeftPinned ? (
                          <PinOff className="size-3" />
                        ) : (
                          <Pin className="size-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPinned(column, "right")}
                        title={
                          isRightPinned ? t("docs.unpinColumn") : t("docs.pinColumnRight")
                        }
                        aria-label={
                          isRightPinned ? t("docs.unpinColumn") : t("docs.pinColumnRight")
                        }
                        aria-pressed={isRightPinned}
                        className={cn(
                          "shrink-0 rounded p-0.5 transition-opacity",
                          isRightPinned
                            ? "text-primary opacity-100"
                            : "text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                        )}
                      >
                        {isRightPinned ? (
                          <PinOff className="size-3" />
                        ) : (
                          <Pin className="size-3 rotate-90" />
                        )}
                      </button>
                    </div>
                    {dropTarget?.column === column && dragSource ? (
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {documents.slice(0, progressive.visibleCount).map((doc, index) => (
              <TableRow
                key={index}
                data-selected={selectable && selected.has(index) ? "true" : undefined}
                className={selectable && selected.has(index) ? "bg-primary/5" : undefined}
                style={{ contentVisibility: "auto", containIntrinsicSize: "auto 2rem" }}
              >
                {selectable ? (
                  <TableCell
                    data-sticky-checkbox
                    className="cell-frozen sticky left-0 z-10 w-10"
                  >
                    <Checkbox
                      checked={selected.has(index)}
                      onCheckedChange={(checked) => toggleRow(index, Boolean(checked))}
                      aria-label={t("result.selectRow", { row: index + 1 })}
                    />
                  </TableCell>
                ) : null}
                {displayColumns.map((column) => {
                  const value = doc[column]
                  const isLeftPinned = pinnedSet.has(column)
                  const isRightPinned = pinnedRightSet.has(column)
                  const isPinned = isLeftPinned || isRightPinned
                  const left = frozen.offsets[column]
                  const right = frozen.rightOffsets[column]
                  const isLastLeftPinned =
                    isLeftPinned && pinnedColumns[pinnedColumns.length - 1] === column
                  const isFirstRightPinned =
                    isRightPinned && pinnedRightColumns[0] === column
                  const previewable = isPreviewableValue(value)
                  const colorRule = columnColorRule(colors, column, value)
                  return (
                    <TableCell
                      key={column}
                      data-column={column}
                      className={cn(
                        "max-w-[320px] truncate",
                        previewable && "cursor-pointer",
                        isPinned && "cell-frozen sticky z-10",
                        isLastLeftPinned && frozen.scrolled && PINNED_EDGE_SHADOW,
                        isFirstRightPinned && frozen.scrolledRight && PINNED_LEFT_EDGE_SHADOW,
                      )}
                      style={{
                        ...(isLeftPinned && left !== undefined ? { left } : undefined),
                        ...(isRightPinned && right !== undefined ? { right } : undefined),
                        ...(columnColorStyle(colorRule, "background") ?? {}),
                      }}
                      onClick={(event) => {
                        if (!cellValueOverflows(event.currentTarget)) return
                        setValuePreview({ column, value })
                      }}
                    >
                      <CellValue
                        value={value}
                        colorStyle={columnColorStyle(colorRule, "text")}
                        dictionary={dictionaries?.[column]}
                        subquery={subqueries?.[column]}
                        connectionId={connectionId}
                        database={database}
                        renderer={columnRenderMode(renderers, dictionaries, column)}
                        onExpand={() => setValuePreview({ column, value })}
                      />
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
            {progressive.hasMore ? (
              <tr ref={progressive.sentinelRef as React.RefObject<HTMLTableRowElement>} aria-hidden>
                <td
                  colSpan={displayColumns.length + (selectable ? 1 : 0)}
                  className="text-muted-foreground h-8 text-center text-xs"
                >
                  {t("common.loading")}
                </td>
              </tr>
            ) : null}
          </TableBody>
          </Table>
        </div>
      </div>
      <CellValueDialog
        open={valuePreview !== null}
        onOpenChange={(open) => {
          if (!open) setValuePreview(null)
        }}
        column={valuePreview?.column ?? ""}
        value={valuePreview?.value}
        renderer={
          valuePreview
            ? columnRenderMode(renderers, dictionaries, valuePreview.column)
            : "default"
        }
      />
    </>
  )
}
