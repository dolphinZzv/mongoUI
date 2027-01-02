import { AlertCircle, Pencil, Trash2 } from "lucide-react"

import { DocumentsCardList } from "@/components/documents/documents-card-list"
import { DocumentsTable } from "@/components/documents/documents-table"
import {
  DocumentsTableProvider,
  type DocumentsTableModel,
} from "@/components/documents/documents-table-context"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** Mobile cards + desktop table, including the floating selection bar. */
export function DocumentsResults(props: DocumentsTableModel) {
  const {
    loading,
    error,
    total,
    documents,
    columns,
    prefs,
    frozen,
    dragging,
    selected,
    allMatching,
    filterActive,
    readOnly,
    copyText,
    load,
    clearFilter,
    setEditing,
    setTransfer,
    setInlineEdit,
    setValuePreview,
    setSelected,
    setAllMatching,
    setConfirm,
    toggleOne,
    openUpdateDialog,
    onOpenDetail,
  } = props
  const { t } = useI18n()

  return (
    <div className="relative min-h-0 flex-1" aria-busy={loading}>
      {loading && documents.length > 0 ? (
        <div className="bg-primary/60 pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 animate-pulse" />
      ) : null}
      <div className="sr-only" role="status" aria-live="polite">
        {loading
          ? t("docs.loading")
          : error
            ? t("docs.queryFailed")
            : t("docs.resultsSummary", { count: total })}
      </div>
      {error && documents.length > 0 ? (
        <div className="border-destructive/40 bg-destructive/5 text-destructive flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
          <AlertCircle className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={error}>
            {error}
          </span>
          <Button variant="outline" size="sm" onClick={() => copyText(error)}>
            {t("common.copyDetails")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void load({})}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      <div
        ref={frozen.scrollRef}
        onScroll={frozen.onScroll}
        className={cn("scrollbar-thin h-full overflow-auto", dragging && "select-none")}
      >
        <div className="md:hidden">
          <DocumentsCardList
            connectionId={props.connectionId}
            database={props.database}
            subqueries={prefs.subqueries}
            loading={loading}
            error={error}
            documents={documents}
            columns={columns}
            dictionaries={prefs.dictionaries}
            renderers={prefs.renderers}
            colors={prefs.colors}
            selected={selected}
            readOnly={readOnly}
            filterActive={filterActive}
            onRetry={() => void load({})}
            onCopyError={copyText}
            onClearFilter={clearFilter}
            onInsert={() => setEditing({ mode: "insert" })}
            onImport={() => setTransfer("import")}
            onToggleOne={toggleOne}
            onEdit={(doc) => {
              setInlineEdit(null)
              setEditing({ mode: "edit", document: doc })
            }}
            onViewDetails={onOpenDetail}
            onPreview={
              readOnly ? (column, value) => setValuePreview({ column, value }) : undefined
            }
          />
        </div>
        <div className="hidden md:block">
          <DocumentsTableProvider value={props}>
            <DocumentsTable />
          </DocumentsTableProvider>
        </div>
      </div>

      {selected.size > 0 || allMatching ? (
        <div className="bg-background/95 absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap shadow-lg backdrop-blur">
          <span className="text-muted-foreground">
            {allMatching
              ? t("docs.selectedAllMatching", { count: total })
              : t("docs.selected", { count: selected.size })}
          </span>
          {!allMatching && total > documents.length && selected.size === documents.length ? (
            <Button variant="outline" size="sm" onClick={() => setAllMatching(true)}>
              {t("docs.selectAllMatching", { count: total })}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" disabled={readOnly} onClick={openUpdateDialog}>
            <Pencil /> {t("docs.updateSelected")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={readOnly}
            onClick={() => setConfirm({ type: "bulk" })}
          >
            <Trash2 /> {t("docs.deleteSelected")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelected(new Set())
              setAllMatching(false)
            }}
          >
            {t("docs.clear")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
