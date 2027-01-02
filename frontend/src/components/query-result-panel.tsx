import * as React from "react"

import {
  Ban,
  BarChart3,
  Braces,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  Table2,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ChartView } from "@/components/chart-view"
import { ResultTable } from "@/components/documents/result-table"
import { JsonView } from "@/components/json-view"
import { QueryDuration } from "@/components/query-duration"
import { copyToClipboard } from "@/lib/clipboard"
import { downloadText } from "@/lib/download"
import { resultExportName, resultToCSV, resultToJSON } from "@/lib/resultExport"
import type {
  ColumnColorRules,
  ColumnDictionaries,
  ColumnRenderers,
  ColumnSubqueries,
} from "@/lib/columnPrefs"
import { useI18n } from "@/lib/i18n"
import { formatBytes, jsonSizeBytes } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

export type QueryResultView = "table" | "json" | "chart"

interface QueryResultPanelProps {
  ran: boolean
  view: QueryResultView
  onViewChange: (view: QueryResultView) => void
  documents: MongoDocument[]
  columns: string[]
  /** Per-surface key for pinned columns and chart config. */
  storageKey: string
  count: number
  /** Total matching rows when the query reports more than the page. */
  total?: number
  durationMs?: number
  notRunText: string
  emptyText: string
  loading?: boolean
  onCancel?: () => void
  pagination?: {
    skip: number
    count: number
    hasMore: boolean
    onPrev: () => void
    onNext: () => void
  }
  dictionaries?: ColumnDictionaries
  renderers?: ColumnRenderers
  subqueries?: ColumnSubqueries
  colors?: ColumnColorRules
  connectionId?: string
  database?: string
}

/**
 * Shared result toolbar + table/JSON/chart body for SQL and aggregation.
 * The editors differ; the way their result sets are inspected should not.
 */
export function QueryResultPanel({
  ran,
  view,
  onViewChange,
  documents,
  columns,
  storageKey,
  count,
  total,
  durationMs,
  notRunText,
  emptyText,
  loading = false,
  onCancel,
  pagination,
  dictionaries,
  renderers,
  subqueries,
  colors,
  connectionId,
  database,
}: QueryResultPanelProps) {
  const { t } = useI18n()
  const [selected, setSelected] = React.useState<Set<number>>(new Set())
  const selectedDocuments = React.useMemo(
    () => documents.filter((_, index) => selected.has(index)),
    [documents, selected],
  )
  const exportDocuments = selected.size > 0 ? selectedDocuments : documents
  const canExport = ran && exportDocuments.length > 0
  const resultSizeBytes = React.useMemo(() => jsonSizeBytes(documents), [documents])

  React.useEffect(() => {
    setSelected(new Set())
  }, [documents])

  const copyResults = async () => {
    const ok = await copyToClipboard(resultToJSON(exportDocuments))
    if (ok) toast.success(t("common.copied"))
    else toast.error(t("common.copyFailed"))
  }

  const exportResults = (format: "json" | "csv") => {
    const content =
      format === "csv" ? resultToCSV(exportDocuments) : resultToJSON(exportDocuments)
    downloadText(
      resultExportName(storageKey, format),
      content,
      format === "csv" ? "text/csv;charset=utf-8" : "application/json",
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <Button
          variant={view === "table" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => onViewChange("table")}
        >
          <Table2 /> {t("result.table")}
        </Button>
        <Button
          variant={view === "json" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => onViewChange("json")}
        >
          <Braces /> {t("result.json")}
        </Button>
        <Button
          variant={view === "chart" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => onViewChange("chart")}
          disabled={!ran}
        >
          <BarChart3 /> {t("result.chart")}
        </Button>
        {selected.size > 0 ? (
          <span className="text-muted-foreground text-[11px]">
            {t("result.selected", { count: selected.size })}
          </span>
        ) : null}
        {pagination && ran && pagination.count > 0 ? (
          <div className="flex items-center gap-0.5" data-testid="query-pagination">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={pagination.onPrev}
              disabled={pagination.skip <= 0 || loading}
              title={t("docs.prev")}
              aria-label={t("docs.prev")}
              data-testid="query-prev"
            >
              <ChevronLeft />
            </Button>
            <span className="text-muted-foreground min-w-16 text-center text-[11px] tabular-nums">
              {pagination.skip + 1}–{pagination.skip + pagination.count}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={pagination.onNext}
              disabled={!pagination.hasMore || loading}
              title={t("docs.next")}
              aria-label={t("docs.next")}
              data-testid="query-next"
            >
              <ChevronRight />
            </Button>
          </div>
        ) : null}
        <span className="bg-border mx-1 h-5 w-px" />
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void copyResults()}
          disabled={!canExport}
          title={t("result.copy")}
          aria-label={t("result.copy")}
          data-testid="query-copy"
        >
          <Copy />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={!canExport}
              title={t("result.export")}
              aria-label={t("result.export")}
              data-testid="query-export"
            >
              <Download />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => exportResults("json")}>
              <FileJson /> {t("result.exportJson")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportResults("csv")}>
              <FileSpreadsheet /> {t("result.exportCsv")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {loading && onCancel ? (
          <Button variant="outline" size="sm" onClick={onCancel} data-testid="query-cancel">
            <Ban /> {t("result.cancel")}
          </Button>
        ) : null}
        <span className="text-muted-foreground ml-auto flex items-center gap-2 text-xs">
          <span>
            {ran
              ? t(count === 1 ? "sql.rows" : "sql.rows_plural", { count }) +
                (total !== undefined && total > count
                  ? t("sql.ofMatching", { total })
                  : "")
              : notRunText}
          </span>
          {ran && resultSizeBytes > 0 ? (
            <span
              className="text-muted-foreground text-[11px] tabular-nums"
              title={t("docs.resultSizeHint")}
              data-testid="query-result-size"
            >
              {t("docs.resultSize", { size: formatBytes(resultSizeBytes) })}
            </span>
          ) : null}
          {ran ? <QueryDuration ms={durationMs} /> : null}
        </span>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col" aria-busy={loading}>
        {loading && documents.length > 0 ? (
          <div className="bg-primary/60 pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 animate-pulse" />
        ) : null}
        {ran && view === "chart" ? (
        <ChartView
          className="min-h-0 flex-1"
          documents={documents}
          columns={columns}
          storageKey={storageKey}
        />
      ) : documents.length > 0 && view === "table" ? (
        // The result grid owns its own scroller so sticky columns can pin to it.
        <ResultTable
          documents={documents}
          columns={columns}
          storageKey={storageKey}
          selectable={ran}
          selected={selected}
          onSelectedChange={setSelected}
          dictionaries={dictionaries}
          renderers={renderers}
          subqueries={subqueries}
          colors={colors}
          connectionId={connectionId}
          database={database}
        />
      ) : (
        <div className="scrollbar-thin min-h-0 flex-1 overflow-auto p-3">
          {!ran ? (
            <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
              {notRunText}
            </div>
          ) : view === "json" ? (
            <JsonView value={documents} maxHeight="none" />
          ) : (
            <div className="text-muted-foreground flex h-32 items-center justify-center text-sm">
              {emptyText}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  )
}
