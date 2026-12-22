import * as React from "react"
import {
  BarChart3,
  Columns3,
  LineChart,
  Pin,
  PinOff,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { QueryLibrary } from "@/components/query-library"
import { RecentQueries } from "@/components/recent-queries"
import { AsyncProgress } from "@/components/async-progress"
import { ColumnsPicker } from "@/components/documents/columns-picker"
import { DocumentsPagination } from "@/components/documents/documents-pagination"
import { CellContextMenu } from "@/components/documents/cell"
import { DocumentsDialogs, type DeleteConfirm, type EditingState } from "@/components/documents/documents-dialogs"
import { DocumentsToolbar } from "@/components/documents/documents-toolbar"
import { ColumnColorsDialog } from "@/components/documents/column-colors-dialog"
import { DocumentsChartPane } from "@/components/documents/documents-chart-pane"
import { LiveTailPanel } from "@/components/live-tail-panel"
import { DocumentsResults } from "@/components/documents/documents-results"
import { DocumentsMoreMenu } from "@/components/documents/documents-more-menu"
import { SortProjectionDialog } from "@/components/documents/sort-projection-dialog"
import { ViewsMenu } from "@/components/documents/views-menu"
import { api } from "@/lib/api"
import { listAgentCommands, registerAgentCommand } from "@/lib/agentCommands"
import { mergeFilterText } from "@/lib/filterMerge"
import { useRecentQueries } from "@/hooks/useRecentQueries"
import { useDocumentsQuery } from "@/hooks/useDocumentsQuery"
import { useFrozenColumns } from "@/hooks/useFrozenColumns"
import { useColumnLayout } from "@/hooks/useColumnLayout"
import { useActiveCell } from "@/hooks/useActiveCell"
import { useRowRangeSelection } from "@/hooks/useRowRangeSelection"
import { useDocumentsShortcuts } from "@/hooks/useDocumentsShortcuts"
import { togglePinnedQuery, usePinnedQueries } from "@/lib/pinnedQueries"
import {
  columnPrefsKey,
  columnRenderMode,
  readColumnPrefs,
  writeColumnPrefs,
  type ColumnPrefs,
} from "@/lib/columnPrefs"
import { newViewId, readViews, viewsKey, writeViews, type SavedView } from "@/lib/savedViews"
import { toFindJS, toSQL } from "@/lib/queryText"
import { useI18n } from "@/lib/i18n"
import { copyToClipboard } from "@/lib/clipboard"
import {
  collectColumns,
  collectFieldTypes,
  documentId,
  jsonSizeBytes,
  prettyJSON,
} from "@/lib/mongo"
import type { ChartShareState, DocsQueryState } from "@/lib/router"
import {
  isTemporalColumn,
  normalizeChartConfig,
  suggestChartConfig,
  toNumeric,
  type ChartConfig,
} from "@/lib/chart"
import type { ExplainRequest, MongoDocument } from "@/lib/types"

/** Fallback width of the leading row-select column (Tailwind `w-10`). */
const CHECKBOX_COLUMN_WIDTH = 40

interface DocumentsTabProps {
  connectionId: string
  database: string
  collection: string
  readOnly: boolean
  /** Query/pagination restored from the URL, if present. */
  initialDocs?: DocsQueryState
  /** Legacy `?tab=chart` links open the chart dialog on the documents tab. */
  initialChartOpen?: boolean
  /** Persist the current query/pagination so a refresh restores it. */
  onDocsChange?: (docs: DocsQueryState) => void
  /** Report an unapplied MQL draft for the collection tab marker. */
  onDirtyChange?: (dirty: boolean) => void
}



/** A compact, dismissible summary of one active query part. */
function QueryChip({
  label,
  value,
  clearLabel,
  onClear,
}: {
  label: string
  value: string
  clearLabel: string
  onClear: () => void
}) {
  return (
    <span className="bg-muted/60 inline-flex max-w-[26rem] items-center gap-1 rounded-full border py-0.5 pr-0.5 pl-2 text-[11px]">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="truncate font-mono" title={value}>
        {value}
      </span>
      <button
        type="button"
        onClick={onClear}
        aria-label={clearLabel}
        title={clearLabel}
        className="hover:bg-background focus-visible:ring-ring rounded-full p-1 focus-visible:ring-1"
      >
        <X className="size-3" />
      </button>
    </span>
  )
}

export function DocumentsTab({
  connectionId,
  database,
  collection,
  readOnly,
  initialDocs,
  initialChartOpen,
  onDocsChange,
  onDirtyChange,
}: DocumentsTabProps) {
  const { t } = useI18n()
  const [sortProjectionOpen, setSortProjectionOpen] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [editing, setEditing] = React.useState<EditingState | null>(null)
  const [confirm, setConfirm] = React.useState<DeleteConfirm | null>(null)
  const [transfer, setTransfer] = React.useState<"import" | "export" | null>(null)
  const [copyOpen, setCopyOpen] = React.useState(false)
  const [explainOpen, setExplainOpen] = React.useState(false)
  const [dictionaryColumn, setDictionaryColumn] = React.useState<string | null>(null)
  const [liveOpen, setLiveOpen] = React.useState(false)
  const [advisorOpen, setAdvisorOpen] = React.useState(false)
  const [qualityOpen, setQualityOpen] = React.useState(false)
  const [chartOpen, setChartOpen] = React.useState(
    Boolean(initialChartOpen) || Boolean(initialDocs?.chart),
  )
  const [chartConfig, setChartConfig] = React.useState<ChartConfig | undefined>(
    initialDocs?.chart?.config,
  )
  const [chartFilter, setChartFilter] = React.useState(
    initialDocs?.chart?.filter ?? initialDocs?.filter ?? "{}",
  )
  const [visualizeOpen, setVisualizeOpen] = React.useState(false)
  const [visualizeConfig, setVisualizeConfig] = React.useState<ChartConfig | undefined>()
  const [chartRefreshSignal, setChartRefreshSignal] = React.useState(0)
  const [selectedColumns, setSelectedColumns] = React.useState<Set<string>>(new Set())
  const [chartPaneWidth, setChartPaneWidth] = React.useState(600)
  const [livePaneWidth, setLivePaneWidth] = React.useState(460)
  const [colorColumn, setColorColumn] = React.useState<string | null>(null)
  const splitRef = React.useRef<HTMLDivElement>(null)
  const chartResizeCleanupRef = React.useRef<(() => void) | null>(null)
  const liveResizeCleanupRef = React.useRef<(() => void) | null>(null)
  const [builderOpen, setBuilderOpen] = React.useState(false)
  const [cellMenu, setCellMenu] = React.useState<{
    x: number
    y: number
    row: number
    column: string
  } | null>(null)
  const [valuePreview, setValuePreview] = React.useState<{
    column: string
    value: unknown
  } | null>(null)
  const [inlineEdit, setInlineEdit] = React.useState<{ row: number; column: string } | null>(null)
  const [inlineBusy, setInlineBusy] = React.useState(false)
  const [allMatching, setAllMatching] = React.useState(false)
  const [updateOpen, setUpdateOpen] = React.useState(false)
  const [updateValue, setUpdateValue] = React.useState('{\n  "$set": {\n    \n  }\n}')
  const prefsKey = columnPrefsKey(connectionId, database, collection)
  const [prefs, setPrefs] = React.useState<ColumnPrefs>(() => {
    const stored = readColumnPrefs(prefsKey)
    return initialDocs?.pinned !== undefined
      ? { ...stored, pinned: initialDocs.pinned }
      : stored
  })
  const prefsRef = React.useRef(prefs)
  prefsRef.current = prefs
  const prefsKeyRef = React.useRef(prefsKey)
  prefsKeyRef.current = prefsKey
  // The normal write is debounced because resizing changes widths on every
  // pointer move. Flush synchronously when the tab is hidden/unmounted so a
  // color/order change is not lost when the user navigates away immediately.
  React.useEffect(() => {
    const flush = () => writeColumnPrefs(prefsKeyRef.current, prefsRef.current)
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [])

  const viewsStoreKey = viewsKey(connectionId, database, collection)
  const [views, setViews] = React.useState<SavedView[]>(() => readViews(viewsStoreKey))
  const [viewDialogOpen, setViewDialogOpen] = React.useState(false)
  const [viewName, setViewName] = React.useState("")

  const {
    items: recentFilters,
    favorites: favoriteFilters,
    push: pushRecent,
    clear: clearRecent,
    toggleFavorite: toggleFavoriteFilter,
    removeFavorite: removeFavoriteFilter,
    metaFor: recentFilterMeta,
  } = useRecentQueries(`docs:${connectionId}:${database}:${collection}`)

  const pinnedQueries = usePinnedQueries()

  const readPinned = React.useCallback(() => readColumnPrefs(prefsKey).pinned, [prefsKey])
  const handlePinnedFromURL = React.useCallback((nextPinned: string[]) => {
    setPrefs((prev) => {
      const same =
        prev.pinned.length === nextPinned.length &&
        prev.pinned.every((column, index) => column === nextPinned[index])
      return same ? prev : { ...prev, pinned: nextPinned }
    })
  }, [])
  const handleBeforeLoad = React.useCallback(() => setInlineEdit(null), [])
  const handleChartFromURL = React.useCallback((next?: ChartShareState) => {
    if (!next) {
      setChartOpen(false)
      setChartConfig(undefined)
      return
    }
    setChartConfig(next.config)
    setChartFilter(next.filter)
    setChartOpen(true)
  }, [])
  const chartShare = React.useMemo<ChartShareState | undefined>(
    () => (chartOpen && chartConfig ? { config: chartConfig, filter: chartFilter } : undefined),
    [chartOpen, chartConfig, chartFilter],
  )
  const handleLoaded = React.useCallback(() => {
    setSelected(new Set())
    setAllMatching(false)
  }, [])

  const {
    filter,
    setFilter,
    sort,
    setSort,
    projection,
    setProjection,
    limit,
    setLimit,
    skip,
    result,
    setResult,
    documents,
    total,
    loading,
    error,
    page,
    pages,
    filterActive,
    sortActive,
    projectionActive,
    queryError,
    queryDirty,
    load,
    cancelLoad,
    clearFilter,
    clearSort,
    clearProjection,
    formatSortProjection,
  } = useDocumentsQuery({
    connectionId,
    database,
    collection,
    initialDocs,
    onDocsChange,
    chart: chartShare,
    onChartFromURL: handleChartFromURL,
    pinned: prefs.pinned,
    readPinned,
    onPinnedFromURL: handlePinnedFromURL,
    pushRecent,
    onBeforeLoad: handleBeforeLoad,
    onLoaded: handleLoaded,
  })

  const draftStorageKey = `mongoui-filter-draft:${connectionId}:${database}:${collection}`
  const [initialFilterDraft] = React.useState(() => {
    try {
      return localStorage.getItem(draftStorageKey) ?? filter
    } catch {
      return filter
    }
  })

  const openChart = React.useCallback(() => {
    setChartFilter(filter)
    setChartConfig(undefined)
    setChartOpen(true)
  }, [filter])

  const pinnedFilter = filter.trim() || "{}"
  const isFilterPinned = React.useMemo(
    () =>
      pinnedQueries.some(
        (query) =>
          query.connectionId === connectionId &&
          query.database === database &&
          query.collection === collection &&
          query.filter === pinnedFilter,
      ),
    [pinnedQueries, connectionId, database, collection, pinnedFilter],
  )

  // Cmd/Ctrl+S saves the current filter/sort/projection as a named view.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return
      if (document.querySelector('[role="dialog"][data-state="open"]')) return
      event.preventDefault()
      setViewName("")
      setViewDialogOpen(true)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const resultSizeBytes = React.useMemo(() => jsonSizeBytes(documents), [documents])
  const allColumns = React.useMemo(() => collectColumns(documents), [documents])
  const {
    pinnedSet,
    columns,
    pinnedColumns,
    displayColumns,
    setColumnHidden,
    showOnlyColumn,
    resetColumns,
    setColumnColors,
    setColumnRenderer,
    toggleColumnPinned,
    moveColumn,
    reorderColumn,
    startResize,
  } = useColumnLayout({ prefs, setPrefs, allColumns })

  const { activeRow, setActiveRow, activeCell, setActiveCell, focusRow, moveActiveCell } =
    useActiveCell({ documents, displayColumns })

  const { dragging, dragMovedRef, onRowMouseDown, onRowMouseEnter, onRowMouseUp } =
    useRowRangeSelection({ documents, selected, setSelected })

  // Infer BSON types for top-level and nested fields from the current page so
  // the query builder and MQL completion can offer typed subdocument paths.
  const fieldTypes = React.useMemo(() => collectFieldTypes(documents), [documents])

  // MQL completion should cover the whole collection, not only the current
  // page. Schema sampling is best-effort: a failure leaves page fields usable.
  const [schemaMQLFields, setSchemaMQLFields] = React.useState<string[]>([])
  const [schemaMQLTypes, setSchemaMQLTypes] = React.useState<Record<string, string>>({})
  React.useEffect(() => {
    let cancelled = false
    void api
      .collectionSchema(connectionId, database, collection)
      .then((schema) => {
        if (cancelled) return
        const fields: string[] = []
        const types: Record<string, string> = {}
        for (const field of schema.fields) {
          fields.push(field.name)
          const dominant = Object.entries(field.types).sort((a, b) => b[1] - a[1])[0]?.[0]
          if (dominant) types[field.name] = dominant
        }
        setSchemaMQLFields(fields)
        setSchemaMQLTypes(types)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [connectionId, database, collection])

  const mqlFields = React.useMemo(
    () => Array.from(new Set([...allColumns, ...Object.keys(fieldTypes), ...schemaMQLFields])),
    [allColumns, fieldTypes, schemaMQLFields],
  )
  const mqlFieldTypes = React.useMemo(
    () => ({ ...schemaMQLTypes, ...fieldTypes }),
    [schemaMQLTypes, fieldTypes],
  )

  const buildVisualizeConfig = React.useCallback(
    (selected: string[]): ChartConfig => {
      const base = suggestChartConfig(documents, allColumns)
      const fields = selected.filter((column) => allColumns.includes(column))
      const temporal = fields.find(
        (column) => isTemporalColumn(documents, column) || fieldTypes[column] === "date",
      )
      const numeric = fields.filter((column) =>
        documents.some((doc) => toNumeric(doc[column]) !== null),
      )
      if (temporal) {
        return {
          ...base,
          type: "line",
          x: temporal,
          y: numeric,
          aggregate: numeric.length > 0 ? "sum" : "count",
          timeBucket: "auto",
          sort: "asc",
          limit: 500,
          others: false,
          xAxisFormat: "date",
          title: fields.join(", "),
        }
      }
      const categorical = fields.filter(
        (column) => column !== temporal && !numeric.includes(column),
      )
      const timeField = allColumns.find(
        (column) => isTemporalColumn(documents, column) || fieldTypes[column] === "date",
      )
      const x =
        categorical[0] ??
        (numeric.length > 0 && timeField
          ? timeField
          : base.x && !fields.includes(base.x)
            ? base.x
            : allColumns.find((column) => !fields.includes(column) && column !== "_id") ?? "_id")
      const temporalX = isTemporalColumn(documents, x) || fieldTypes[x] === "date"
      return {
        ...base,
        type: "line",
        x,
        y: numeric,
        aggregate: numeric.length > 0 ? "sum" : "count",
        timeBucket: temporalX ? "auto" : "none",
        sort: temporalX ? "asc" : base.sort,
        limit: temporalX ? 500 : base.limit,
        others: temporalX ? false : base.others,
        xAxisFormat: temporalX ? "date" : base.xAxisFormat,
        title: fields.join(", "),
      }
    },
    [documents, allColumns, fieldTypes],
  )

  const showVisualization = React.useCallback(
    (columnsToPlot: string[]) => {
      setSelectedColumns(new Set(columnsToPlot))
      setVisualizeConfig(buildVisualizeConfig(columnsToPlot))
      setLiveOpen(false)
      setVisualizeOpen(true)
    },
    [buildVisualizeConfig],
  )

  const handleSelectColumn = React.useCallback(
    (column: string, additive: boolean) => {
      const next = new Set(additive ? selectedColumns : [])
      if (additive && next.has(column)) {
        next.delete(column)
      } else {
        next.add(column)
      }
      setSelectedColumns(next)
      if (next.size > 0) {
        setVisualizeConfig(buildVisualizeConfig([...next]))
        setLiveOpen(false)
        setVisualizeOpen(true)
      }
    },
    [selectedColumns, buildVisualizeConfig],
  )

  const handleVisualizeColumn = React.useCallback(
    (column: string) => showVisualization([column]),
    [showVisualization],
  )

  const openVisualize = React.useCallback(() => {
    if (visualizeOpen) {
      setVisualizeOpen(false)
      return
    }
    setLiveOpen(false)
    if (selectedColumns.size > 0) {
      setVisualizeConfig(buildVisualizeConfig([...selectedColumns]))
    } else if (activeCell?.column) {
      showVisualization([activeCell.column])
      return
    } else {
      setVisualizeConfig({ ...suggestChartConfig(documents, allColumns), type: "line" })
    }
    setVisualizeOpen(true)
  }, [activeCell, allColumns, buildVisualizeConfig, documents, selectedColumns, showVisualization, visualizeOpen])

  const openChartWithCurrent = React.useCallback(() => {
    setChartFilter(filter)
    setChartConfig(visualizeConfig)
    setChartOpen(true)
  }, [filter, visualizeConfig])

  const startChartResize = React.useCallback((event: React.PointerEvent) => {
    event.preventDefault()
    const container = splitRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const move = (next: PointerEvent) => {
      const width = Math.min(rect.width - 280, Math.max(320, rect.right - next.clientX))
      setChartPaneWidth(width)
    }
    const cleanup = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      if (chartResizeCleanupRef.current === cleanup) chartResizeCleanupRef.current = null
    }
    const stop = () => cleanup()
    chartResizeCleanupRef.current?.()
    chartResizeCleanupRef.current = cleanup
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
  }, [])

  const startLiveResize = React.useCallback((event: React.PointerEvent) => {
    event.preventDefault()
    const container = splitRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const move = (next: PointerEvent) => {
      const width = Math.min(rect.width - 280, Math.max(320, rect.right - next.clientX))
      setLivePaneWidth(width)
    }
    const cleanup = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      if (liveResizeCleanupRef.current === cleanup) liveResizeCleanupRef.current = null
    }
    const stop = () => cleanup()
    liveResizeCleanupRef.current?.()
    liveResizeCleanupRef.current = cleanup
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
  }, [])

  React.useEffect(() => {
    return () => {
      chartResizeCleanupRef.current?.()
      liveResizeCleanupRef.current?.()
    }
  }, [])

  React.useEffect(() => {
    setSelectedColumns((previous) => {
      if (previous.size === 0) return previous
      const next = new Set([...previous].filter((column) => allColumns.includes(column)))
      return next.size === previous.size ? previous : next
    })
  }, [allColumns])

  // Persist column preferences (debounced: widths change on every mousemove).
  React.useEffect(() => {
    const timer = window.setTimeout(() => writeColumnPrefs(prefsKey, prefs), 300)
    return () => window.clearTimeout(timer)
  }, [prefsKey, prefs])

  React.useEffect(() => {
    writeViews(viewsStoreKey, views)
  }, [viewsStoreKey, views])

  // Frozen columns: the hook measures the pinned header widths and hands back
  // the `left` offset for each one. The checkbox gutter is measured too, with
  // this value as the fallback while the table is hidden.
  const frozen = useFrozenColumns(pinnedColumns, CHECKBOX_COLUMN_WIDTH)

  // Close the cell context menu on outside click / Escape.
  React.useEffect(() => {
    if (!cellMenu) return
    const onDown = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest("[data-cell-menu]")) return
      setCellMenu(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCellMenu(null)
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [cellMenu])

  const copyCellMenu = React.useCallback(
    (text: string) => {
      setCellMenu(null)
      void copyToClipboard(text).then((ok) =>
        ok ? toast.success(t("common.copied")) : toast.error(t("common.copyFailed")),
      )
    },
    [t],
  )

  const applyCellQuery = React.useCallback(
    (condition: Record<string, unknown>, mode: "add" | "only") => {
      const next =
        mode === "only" ? JSON.stringify(condition, null, 2) : mergeFilterText(filter, condition)
      setCellMenu(null)
      setFilter(next)
      void load({ skip: 0, filter: next })
    },
    [filter, load, setFilter],
  )

  const copyText = React.useCallback(
    (text: string) => {
      void copyToClipboard(text).then((ok) =>
        ok ? toast.success(t("common.copied")) : toast.error(t("common.copyFailed")),
      )
    },
    [t],
  )

  const applyView = React.useCallback(
    (view: SavedView) => {
      setFilter(view.filter)
      setSort(view.sort)
      setProjection(view.projection)
      setLimit(view.limit)
      void load({
        skip: 0,
        filter: view.filter,
        sort: view.sort,
        projection: view.projection,
        limit: view.limit,
      })
    },
    [load],
  )

  const saveView = () => {
    const name = viewName.trim()
    if (!name) return
    setViews((prev) => [
      ...prev,
      {
        id: newViewId(),
        name,
        filter: filter.trim() || "{}",
        sort,
        projection,
        limit,
      },
    ])
    setViewName("")
    setViewDialogOpen(false)
    toast.success(t("views.saved", { name }))
  }

  const deleteView = (id: string) => {
    setViews((prev) => prev.filter((view) => view.id !== id))
  }

  const pinView = (view: SavedView) => {
    togglePinnedQuery({
      connectionId,
      database,
      collection,
      filter: view.filter.trim() || "{}",
    })
  }

  const runBulkUpdate = async () => {
    let updateObj: unknown
    try {
      updateObj = JSON.parse(updateValue.trim() || "{}")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("docs.invalidJson"))
      return
    }
    const ids = Array.from(selected).map((raw) => JSON.parse(raw))
    const filterObj = allMatching
      ? JSON.parse(filter.trim() || "{}")
      : { _id: { $in: ids } }
    // Keep the current page's originals so the update can be undone.
    const originals = allMatching
      ? []
      : documents.filter((doc) => {
          const id = documentId(doc)
          return id !== null && selected.has(id)
        })
    setUpdateOpen(false)
    try {
      const res = await api.update(connectionId, database, collection, {
        filter: filterObj,
        update: updateObj,
        many: true,
      })
      if (originals.length > 0) {
        toast.success(t("docs.updatedMany", { count: res.modifiedCount }), {
          action: { label: t("common.undo"), onClick: () => void restoreUpdates(originals) },
        })
      } else {
        toast.success(t("docs.updatedMany", { count: res.modifiedCount }))
      }
      setSelected(new Set())
      setAllMatching(false)
      await load({ skip: 0 })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("docs.updateFailed"))
    }
  }

  const restoreUpdates = React.useCallback(
    async (docs: MongoDocument[]) => {
      if (docs.length === 0) return
      try {
        for (const doc of docs) {
          await api.update(connectionId, database, collection, {
            filter: { _id: doc._id },
            update: doc,
          })
        }
        toast.success(t("docs.restored", { count: docs.length }))
        await load({})
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("docs.restoreFailed"))
      }
    },
    [connectionId, database, collection, load, t],
  )

  // Reflect the sort JSON in the table headers so columns can be toggled by
  // clicking. Only a single-key sort is represented in the header UI.
  const sortSpec = React.useMemo(() => {
    try {
      const parsed = sort.trim() ? JSON.parse(sort) : null
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed)
        if (keys.length === 1 && (parsed[keys[0]] === 1 || parsed[keys[0]] === -1)) {
          return { column: keys[0], direction: parsed[keys[0]] as 1 | -1 }
        }
      }
    } catch {
      /* ignore invalid JSON while the user is typing */
    }
    return null
  }, [sort])

  const toggleSort = (column: string) => {
    const direction: 1 | -1 =
      sortSpec?.column === column && sortSpec.direction === 1 ? -1 : 1
    const nextSort = JSON.stringify({ [column]: direction })
    setSort(nextSort)
    void load({ skip: 0, sort: nextSort })
  }

  const toggleAll = (checked: boolean) => {
    setAllMatching(false)
    if (!checked) {
      setSelected(new Set())
      return
    }
    const next = new Set<string>()
    for (const doc of documents) {
      const id = documentId(doc)
      if (id) next.add(id)
    }
    setSelected(next)
  }

  const toggleOne = (id: string, checked: boolean) => {
    setAllMatching(false)
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  useDocumentsShortcuts({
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
  })

  const handleInsert = async (value: unknown) => {
    const docs = Array.isArray(value) ? value : [value]
    const res = await api.insert(connectionId, database, collection, docs as MongoDocument[])
    toast.success(
      t(res.insertedCount === 1 ? "docs.insertedOne" : "docs.insertedMany", {
        count: res.insertedCount,
      }),
    )
    await load({ skip: 0 })
  }

  const handleUpdate = async (value: unknown) => {
    const doc = value as MongoDocument
    if (!editing?.document || !("_id" in editing.document)) {
      throw new Error(t("docs.noId"))
    }
    await api.update(connectionId, database, collection, {
      filter: { _id: editing.document._id },
      update: doc,
    })
    toast.success(t("docs.updated"))
    await load({})
  }

  const canEditCell = (row: number, column: string) => {
    if (readOnly || column === "_id") return false
    const doc = documents[row]
    return Boolean(doc && "_id" in doc)
  }

  const beginInlineEdit = (row: number, column: string) => {
    if (!canEditCell(row, column)) return
    setCellMenu(null)
    setActiveRow(row)
    setActiveCell({ row, column })
    setInlineEdit({ row, column })
  }

  // Only close the editor if the user is still on the cell that was saved;
  // clicking another cell while a save is in flight must not close the new one.
  const closeInlineEdit = (row: number, column: string) => {
    setInlineEdit((current) =>
      current && current.row === row && current.column === column ? null : current,
    )
  }

  const saveInlineEdit = async (
    row: number,
    column: string,
    value: unknown,
  ): Promise<boolean> => {
    const doc = documents[row]
    if (!doc || !("_id" in doc)) {
      toast.error(t("docs.noId"))
      return false
    }
    // No-op edits should just close the editor.
    if (JSON.stringify(doc[column]) === JSON.stringify(value)) {
      closeInlineEdit(row, column)
      return true
    }

    const targetId = documentId(doc)
    setInlineBusy(true)
    try {
      // Include the value we loaded in the filter so a concurrent edit of the
      // same cell is detected instead of silently overwriting it.
      const original = doc[column]
      const res = await api.update(connectionId, database, collection, {
        filter: {
          _id: doc._id,
          [column]: original === undefined ? { $exists: false } : original,
        },
        update:
          value === undefined
            ? { $unset: { [column]: "" } }
            : { $set: { [column]: value } },
      })
      if (res.matchedCount === 0) {
        toast.error(t("docs.editConflict"))
        await load({})
        return false
      }
      setResult((prev) => {
        if (!prev) return prev
        const nextDocuments = prev.documents.map((entry, index) => {
          const matches = targetId !== null ? documentId(entry) === targetId : index === row
          if (!matches) return entry
          const next = { ...entry }
          if (value === undefined) delete next[column]
          else next[column] = value
          return next
        })
        return { ...prev, documents: nextDocuments }
      })
      toast.success(t("docs.updated"))
      closeInlineEdit(row, column)
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("docs.updateFailed"))
      return false
    } finally {
      setInlineBusy(false)
    }
  }

  const restoreDocuments = React.useCallback(
    async (docs: MongoDocument[]) => {
      if (docs.length === 0) return
      try {
        await api.insert(connectionId, database, collection, docs)
        toast.success(t("docs.restored", { count: docs.length }))
        await load({})
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("docs.restoreFailed"))
      }
    },
    [connectionId, database, collection, load, t],
  )

  const runConfirm = async () => {
    if (!confirm) return
    try {
      if (confirm.type === "one") {
        const doc = confirm.document
        await api.remove(connectionId, database, collection, {
          filter: { _id: doc._id },
        })
        toast.success(t("docs.deleted"), {
          action: { label: t("common.undo"), onClick: () => void restoreDocuments([doc]) },
        })
      } else if (confirm.type === "bulk") {
        if (allMatching) {
          const parsed = JSON.parse(filter.trim() || "{}")
          const res = await api.remove(connectionId, database, collection, {
            filter: parsed,
            many: true,
          })
          toast.success(t("docs.deletedMany", { count: res.deletedCount }))
        } else {
          const docs = documents.filter((doc) => {
            const id = documentId(doc)
            return id !== null && selected.has(id)
          })
          const ids = Array.from(selected).map((raw) => JSON.parse(raw))
          await api.remove(connectionId, database, collection, {
            filter: { _id: { $in: ids } },
            many: true,
          })
          toast.success(t("docs.deletedMany", { count: ids.length }), {
            action: { label: t("common.undo"), onClick: () => void restoreDocuments(docs) },
          })
        }
      } else {
        const parsed = JSON.parse(filter.trim() || "{}")
        const res = await api.remove(connectionId, database, collection, {
          filter: parsed,
          many: true,
        })
        toast.success(t("docs.deletedMany", { count: res.deletedCount }))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("docs.deleteFailed"))
    } finally {
      await load({ skip: 0 })
    }
  }

  const chartFilterValue = React.useMemo<unknown>(() => {
    try {
      return JSON.parse(filter.trim() || "{}")
    } catch {
      return null
    }
  }, [filter])

  const explainRequest = React.useMemo<Omit<ExplainRequest, "verbosity"> | null>(() => {
    try {
      return {
        type: "find",
        filter: filter.trim() ? JSON.parse(filter) : {},
        sort: sort.trim() ? JSON.parse(sort) : undefined,
        projection: projection.trim() ? JSON.parse(projection) : undefined,
        limit,
      }
    } catch {
      return null
    }
  }, [filter, sort, projection, limit])

  const allSelected = documents.length > 0 && documents.every((doc) => {
    const id = documentId(doc)
    return id !== null && selected.has(id)
  })

  // Seed the bulk-update editor from the focused cell (or the single selected
  // row) so common edits do not start from an empty $set document.
  const openUpdateDialog = () => {
    const selectedDoc =
      selected.size === 1
        ? documents.find((doc) => documentId(doc) === Array.from(selected)[0])
        : undefined
    const seedDoc = activeCell ? documents[activeCell.row] : selectedDoc
    const seedColumn =
      activeCell?.column ??
      (seedDoc ? displayColumns.find((column) => column !== "_id") : undefined)
    setUpdateValue(
      prettyJSON({
        $set: seedDoc && seedColumn ? { [seedColumn]: seedDoc[seedColumn] } : {},
      }),
    )
    setUpdateOpen(true)
  }

  const selectedDocuments = React.useMemo(() => {
    if (selected.size === 0) return []
    return documents.filter((doc) => {
      const id = documentId(doc)
      return id !== null && selected.has(id)
    })
  }, [documents, selected])
  const cellDoc = cellMenu ? documents[cellMenu.row] : undefined
  const cellValue = cellDoc && cellMenu ? cellDoc[cellMenu.column] : undefined
  const valuePreviewRenderer = valuePreview
    ? columnRenderMode(prefs.renderers, prefs.dictionaries, valuePreview.column)
    : "default"

  // Expose semantic UI actions to the built-in agent (bottom chat dock).
  React.useEffect(() => {
    const applyFilter = async (next: string) => {
      setFilter(next)
      return await load({ skip: 0, filter: next })
    }
    const cleanups = [
      registerAgentCommand("context.get", () => ({
        connectionId,
        database,
        collection,
        commands: listAgentCommands(),
        tab: "documents",
        filter,
        sort,
        projection,
        limit,
        skip,
        readOnly,
        columns: allColumns,
        selectedIds: Array.from(selected).map((raw) => {
          try {
            return JSON.parse(raw)
          } catch {
            return raw
          }
        }),
      })),
      registerAgentCommand("filter.apply", async (args) => {
        const raw = args.filter
        const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? {}, null, 2)
        const parsed = JSON.parse(text.trim() || "{}")
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("filter must be a JSON object")
        }
        const next = JSON.stringify(parsed, null, 2)
        const result = await applyFilter(next)
        return {
          applied: true,
          filter: parsed,
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      registerAgentCommand("filter.append", async (args) => {
        const condition = args.filter ?? args.condition
        if (!condition || typeof condition !== "object" || Array.isArray(condition)) {
          throw new Error("condition must be a JSON object")
        }
        const next = mergeFilterText(filter, condition as Record<string, unknown>)
        const result = await applyFilter(next)
        return {
          applied: true,
          filter: JSON.parse(next),
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      registerAgentCommand("query.run", async (args) => {
        const nextFilter =
          typeof args.filter === "string"
            ? args.filter
            : args.filter && typeof args.filter === "object"
              ? JSON.stringify(args.filter, null, 2)
              : filter
        const nextSort =
          typeof args.sort === "string"
            ? args.sort
            : args.sort && typeof args.sort === "object"
              ? JSON.stringify(args.sort)
              : sort
        const nextProjection =
          typeof args.projection === "string"
            ? args.projection
            : args.projection && typeof args.projection === "object"
              ? JSON.stringify(args.projection)
              : projection
        const nextLimit =
          typeof args.limit === "number" ? Math.max(1, Math.floor(args.limit)) : limit
        const nextSkip =
          typeof args.skip === "number" ? Math.max(0, Math.floor(args.skip)) : 0
        setFilter(nextFilter)
        setSort(nextSort)
        setProjection(nextProjection)
        setLimit(nextLimit)
        const result = await load({
          filter: nextFilter,
          sort: nextSort,
          projection: nextProjection,
          limit: nextLimit,
          skip: nextSkip,
        })
        return {
          ran: true,
          filter: nextFilter,
          sort: nextSort,
          projection: nextProjection,
          limit: nextLimit,
          skip: nextSkip,
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      registerAgentCommand("chart.open", (args) => {
        const rawFilter = args.filter
        const nextFilter =
          typeof rawFilter === "string"
            ? rawFilter
            : rawFilter && typeof rawFilter === "object"
              ? JSON.stringify(rawFilter, null, 2)
              : chartOpen
                ? chartFilter
                : filter
        const base = chartConfig ?? suggestChartConfig(documents, allColumns)
        let nextConfig = base
        if (args.config !== undefined) {
          if (!args.config || typeof args.config !== "object" || Array.isArray(args.config)) {
            throw new Error("chart config must be an object")
          }
          nextConfig = normalizeChartConfig({
            ...base,
            ...(args.config as Partial<ChartConfig>),
          })
        }
        setChartFilter(nextFilter)
        setChartConfig(nextConfig)
        setChartOpen(true)
        return {
          opened: true,
          config: nextConfig,
          filter: nextFilter,
        }
      }),
      registerAgentCommand("chart.update", (args) => {
        if (args.config !== undefined && (!args.config || typeof args.config !== "object" || Array.isArray(args.config))) {
          throw new Error("chart config must be an object")
        }
        const base = chartConfig ?? suggestChartConfig(documents, allColumns)
        const nextConfig =
          args.config !== undefined
            ? normalizeChartConfig({ ...base, ...(args.config as Partial<ChartConfig>) })
            : base
        let nextFilter = chartOpen ? chartFilter : filter
        if (args.filter !== undefined) {
          nextFilter =
            typeof args.filter === "string"
              ? args.filter
              : JSON.stringify(args.filter ?? {}, null, 2)
        }
        setChartFilter(nextFilter)
        setChartConfig(nextConfig)
        setChartOpen(true)
        return { updated: true, open: true, config: nextConfig, filter: nextFilter }
      }),
      registerAgentCommand("chart.get", () => ({
        open: chartOpen || visualizeOpen,
        dialogOpen: chartOpen,
        panelOpen: visualizeOpen,
        config: chartConfig ?? visualizeConfig ?? suggestChartConfig(documents, allColumns),
        filter: chartOpen ? chartFilter : filter,
        columns: allColumns,
        selectedColumns: [...selectedColumns],
      })),
      registerAgentCommand("chart.close", () => {
        setChartOpen(false)
        setChartConfig(undefined)
        setVisualizeOpen(false)
        return { closed: true }
      }),
      registerAgentCommand("chart.refresh", () => {
        setChartRefreshSignal((value) => value + 1)
        return { refreshed: true, open: chartOpen || visualizeOpen }
      }),
      registerAgentCommand("chart.drilldown", (args) => {
        const condition = args.filter ?? args.condition
        if (!condition || typeof condition !== "object" || Array.isArray(condition)) {
          throw new Error("condition must be a JSON object")
        }
        const base = chartOpen ? chartFilter : filter
        const next = mergeFilterText(base, condition as Record<string, unknown>)
        setChartFilter(next)
        setChartOpen(true)
        return { applied: true, filter: JSON.parse(next) }
      }),
      registerAgentCommand("view.save", (args) => {
        const requested = typeof args.name === "string" ? args.name.trim() : ""
        const name = requested || `AI view ${new Date().toLocaleString()}`
        setViews((prev) => [
          ...prev,
          {
            id: newViewId(),
            name,
            filter: filter.trim() || "{}",
            sort,
            projection,
            limit,
          },
        ])
        toast.success(t("views.saved", { name }))
        return { saved: true, name }
      }),
      registerAgentCommand("selection.get", () => ({
        ids: Array.from(selected).map((raw) => {
          try {
            return JSON.parse(raw)
          } catch {
            return raw
          }
        }),
        count: selected.size,
      })),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [
    connectionId,
    database,
    collection,
    filter,
    sort,
    projection,
    limit,
    skip,
    readOnly,
    selected,
    allColumns,
    load,
    setFilter,
    setSort,
    setProjection,
    setLimit,
    setChartFilter,
    setChartConfig,
    setChartOpen,
    setViews,
    chartOpen,
    chartFilter,
    chartConfig,
    visualizeOpen,
    visualizeConfig,
    selectedColumns,
    t,
  ])

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      {/* Toolbar: query controls and secondary tools share one wrapping row so
          the table starts as high as possible. */}
      <div className="shrink-0 border-b px-3 py-2">
        <DocumentsToolbar
          value={filter}
          onApply={(next) => {
            setFilter(next)
            void load({ skip: 0, filter: next })
          }}
          onRefresh={() => void load({})}
          loading={loading}
          onCancel={cancelLoad}
          readOnly={readOnly}
          onInsert={() => setEditing({ mode: "insert" })}
          queryError={queryError}
          suggestions={mqlFields}
          initialDraft={initialFilterDraft}
          draftStorageKey={draftStorageKey}
          onDirtyChange={onDirtyChange}
          onFixWithAI={async (query, error) => {
            const result = await api.fixMQL({
              query,
              error,
              connectionId,
              database,
              collection,
              fields: mqlFields,
              fieldTypes: mqlFieldTypes,
            })
            return JSON.stringify(result.filter, null, 2)
          }}
          onFormatApplied={formatSortProjection}
        >
          {/* Secondary query tools, grouped and scrollable on narrow screens. */}
          <div className="scrollbar-thin flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto sm:border-l sm:pl-2">
            <RecentQueries
              items={recentFilters}
              favorites={favoriteFilters}
              onPick={(query) => {
                setFilter(query)
                void load({ skip: 0, filter: query })
              }}
              onClear={clearRecent}
              onToggleFavorite={toggleFavoriteFilter}
              onRemoveFavorite={removeFavoriteFilter}
              metaFor={recentFilterMeta}
            />
            <QueryLibrary
              scope={`${connectionId}::${database}::${collection}`}
              kind="mql"
              text={filter}
              onPick={(query) => {
                setFilter(query)
                void load({ skip: 0, filter: query })
              }}
            />
            <Button
              variant={isFilterPinned ? "secondary" : "outline"}
              size="sm"
              className="h-9"
              onClick={() =>
                togglePinnedQuery({ connectionId, database, collection, filter: pinnedFilter })
              }
              title={isFilterPinned ? t("filter.unpin") : t("filter.pin")}
              aria-label={isFilterPinned ? t("filter.unpin") : t("filter.pin")}
            >
              {isFilterPinned ? <PinOff /> : <Pin />}
              <span className="hidden sm:inline">
                {isFilterPinned ? t("filter.unpin") : t("filter.pin")}
              </span>
            </Button>
            <ColumnsPicker
              columns={allColumns}
              hidden={prefs.hidden}
              onHiddenChange={(hidden) => setPrefs((prev) => ({ ...prev, hidden }))}
              pinned={prefs.pinned}
              onTogglePinned={toggleColumnPinned}
              onReset={resetColumns}
            />
            <ViewsMenu
              views={views}
              onSaveCurrent={() => {
                setViewName("")
                setViewDialogOpen(true)
              }}
              onApply={applyView}
              onPin={pinView}
              onDelete={deleteView}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={openVisualize}
              title={visualizeOpen ? t("docs.closeVisualization") : t("chart.open")}
              aria-label={visualizeOpen ? t("docs.closeVisualization") : t("chart.open")}
            >
              <BarChart3 />
              <span className="hidden lg:inline">
                {visualizeOpen ? t("docs.closeVisualization") : t("chart.openShort")}
              </span>
            </Button>
            <div className="bg-border mx-1 h-5 w-px shrink-0" />
            <DocumentsMoreMenu
              readOnly={readOnly}
              hasDocuments={documents.length > 0}
              onImport={() => setTransfer("import")}
              onExport={() => setTransfer("export")}
              onExplain={() => {
                if (!explainRequest) {
                  toast.error(t("docs.invalidJson"))
                  return
                }
                setExplainOpen(true)
              }}
              onCopyCollection={() => setCopyOpen(true)}
              onOpenBuilder={() => setBuilderOpen(true)}
              onChart={openChart}
              onCopyMongo={() =>
                copyText(toFindJS(collection, { filter, sort, projection, skip, limit }))
              }
              onCopySql={() =>
                copyText(toSQL(collection, { filter, sort, projection, skip, limit }))
              }
              onLiveTail={() => {
                setVisualizeOpen(false)
                setLiveOpen(true)
              }}
              onIndexAdvisor={() => setAdvisorOpen(true)}
              onDataQuality={() => setQualityOpen(true)}
              onSortProjection={() => setSortProjectionOpen(true)}
              sortProjectionActive={sortActive || projectionActive}
            />
          </div>
        </DocumentsToolbar>

        {filterActive || sortActive || projectionActive || queryDirty ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {filterActive ? (
              <QueryChip
                label={t("docs.filterChip")}
                value={filter}
                clearLabel={t("docs.clearChip", { name: t("docs.filterChip") })}
                onClear={clearFilter}
              />
            ) : null}
            {sortActive ? (
              <QueryChip
                label={t("docs.sortChip")}
                value={sort}
                clearLabel={t("docs.clearChip", { name: t("docs.sortChip") })}
                onClear={clearSort}
              />
            ) : null}
            {projectionActive ? (
              <QueryChip
                label={t("docs.projectionChip")}
                value={projection}
                clearLabel={t("docs.clearChip", { name: t("docs.projectionChip") })}
                onClear={clearProjection}
              />
            ) : null}
            {queryDirty ? (
              <span
                className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300"
                title={t("docs.unappliedHint")}
              >
                {t("docs.unapplied")}
              </span>
            ) : null}
          </div>
        ) : null}

        {loading ? <AsyncProgress active label={t("docs.loading")} className="mt-2" /> : null}
      </div>

      <div ref={splitRef} className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {selectedColumns.size > 0 ? (
            <div className="bg-primary/5 flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
              <Columns3 className="text-primary size-3.5 shrink-0" />
              <span className="min-w-0 truncate">
                {t("docs.selectedColumns", { count: selectedColumns.size })}
                <span className="text-muted-foreground ml-1 font-mono">
                  {[...selectedColumns].join(", ")}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto h-6"
                onClick={() => showVisualization([...selectedColumns])}
              >
                <LineChart /> {t("docs.visualize")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6"
                onClick={() => setSelectedColumns(new Set())}
              >
                {t("docs.clearColumnSelection")}
              </Button>
            </div>
          ) : null}
          <DocumentsResults
            loading={loading}
        error={error}
        total={total}
        documents={documents}
        columns={columns}
        displayColumns={displayColumns}
        prefs={prefs}
        sortSpec={sortSpec}
        pinnedSet={pinnedSet}
        pinnedColumns={pinnedColumns}
        frozen={frozen}
        dragging={dragging}
        selected={selected}
        selectedColumns={selectedColumns}
        allMatching={allMatching}
        allSelected={allSelected}
        filterActive={filterActive}
        readOnly={readOnly}
        activeRow={activeRow}
        activeCell={activeCell}
        inlineEdit={inlineEdit}
        inlineBusy={inlineBusy}
        copyText={copyText}
        load={load}
        clearFilter={clearFilter}
        setEditing={setEditing}
        setTransfer={setTransfer}
        setInlineEdit={setInlineEdit}
        setValuePreview={setValuePreview}
        setSelected={setSelected}
        setAllMatching={setAllMatching}
        setCellMenu={setCellMenu}
        setConfirm={setConfirm}
        setSort={setSort}
        setDictionaryColumn={setDictionaryColumn}
        setColumnRenderer={setColumnRenderer}
        setActiveCell={setActiveCell}
        toggleOne={toggleOne}
        toggleAll={toggleAll}
        toggleSort={toggleSort}
        startResize={startResize}
        moveColumn={moveColumn}
        reorderColumn={reorderColumn}
        toggleColumnPinned={toggleColumnPinned}
        setColumnHidden={setColumnHidden}
        onSelectColumn={handleSelectColumn}
        onVisualizeColumn={handleVisualizeColumn}
        onEditColumnColors={setColorColumn}
        showOnlyColumn={showOnlyColumn}
        resetColumns={resetColumns}
        copyToClipboard={copyToClipboard}
        beginInlineEdit={beginInlineEdit}
        saveInlineEdit={saveInlineEdit}
        canEditCell={canEditCell}
        onRowMouseDown={onRowMouseDown}
        onRowMouseEnter={onRowMouseEnter}
        onRowMouseUp={onRowMouseUp}
        dragMovedRef={dragMovedRef}
        openUpdateDialog={openUpdateDialog}
      />

      {/* Pagination */}
      <DocumentsPagination
        total={total}
        skip={skip}
        limit={limit}
        durationMs={result?.durationMs}
        sizeBytes={resultSizeBytes}
        page={page}
        pages={pages}
        loading={loading}
        readOnly={readOnly}
        onLimitChange={(nextLimit) => {
          setLimit(nextLimit)
          void load({ skip: 0, limit: nextLimit })
        }}
        onPrev={() =>
          void load({
            skip: Math.max(0, skip - limit),
            before: result?.prevCursor,
            includeTotal: false,
          })
        }
        onNext={() =>
          void load({
            skip: skip + limit,
            after: result?.nextCursor,
            includeTotal: false,
          })
        }
        onGoToPage={(next) => void load({ skip: Math.max(0, (next - 1) * limit) })}
        onDeleteMatching={() => setConfirm({ type: "filter" })}
      />
        </div>

        {visualizeOpen ? (
          <DocumentsChartPane
            documents={documents}
            columns={allColumns}
            fieldTypes={fieldTypes}
            connectionId={connectionId}
            database={database}
            collection={collection}
            selectedColumns={selectedColumns}
            width={chartPaneWidth}
            currentFilter={filter}
            filter={chartFilterValue ?? {}}
            filterValid={chartFilterValue !== null}
            initialConfig={visualizeConfig}
            refreshSignal={chartRefreshSignal}
            onConfigChange={setVisualizeConfig}
            onResizeStart={startChartResize}
            onOpenChartDialog={openChartWithCurrent}
            onClose={() => setVisualizeOpen(false)}
            onDrilldown={(next) => {
              const text = JSON.stringify(next)
              setFilter(text)
              void load({ skip: 0, filter: text })
            }}
          />
        ) : null}

        {liveOpen ? (
          <LiveTailPanel
            connectionId={connectionId}
            database={database}
            collection={collection}
            initialFilter={filter}
            width={livePaneWidth}
            onResizeStart={startLiveResize}
            onClose={() => setLiveOpen(false)}
          />
        ) : null}
      </div>

      {cellMenu && cellDoc ? (
        <CellContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          column={cellMenu.column}
          value={cellValue}
          document={cellDoc}
          collection={collection}
          selectedDocuments={selectedDocuments}
          onCopy={copyCellMenu}
          onQuery={applyCellQuery}
          onHide={() => {
            const hidden = cellMenu.column
            setColumnHidden(hidden, true)
            setActiveCell((current) => (current?.column === hidden ? null : current))
            setInlineEdit((current) => (current?.column === hidden ? null : current))
            setCellMenu(null)
          }}
          onEdit={
            canEditCell(cellMenu.row, cellMenu.column)
              ? () => beginInlineEdit(cellMenu.row, cellMenu.column)
              : undefined
          }
        />
      ) : null}

      <ColumnColorsDialog
        open={colorColumn !== null}
        onOpenChange={(open) => {
          if (!open) setColorColumn(null)
        }}
        column={colorColumn ?? ""}
        rules={colorColumn ? prefs.colors[colorColumn] ?? [] : []}
        onSave={(rules) => {
          if (colorColumn) setColumnColors(colorColumn, rules)
          setColorColumn(null)
        }}
      />

      <DocumentsDialogs
        connectionId={connectionId}
        database={database}
        collection={collection}
        filter={filter}
        sort={sort}
        projection={projection}
        onReload={() => void load({ skip: 0 })}
        valuePreview={valuePreview}
        valuePreviewRenderer={valuePreviewRenderer}
        onValuePreviewChange={setValuePreview}
        onValuePreviewQuery={applyCellQuery}
        dictionaryColumn={dictionaryColumn}
        dictionaryEntries={dictionaryColumn ? prefs.dictionaries[dictionaryColumn] ?? [] : []}
        onDictionaryOpenChange={(open) => !open && setDictionaryColumn(null)}
        onDictionarySave={(entries) => {
          if (!dictionaryColumn) return
          setPrefs((prev) => {
            const dictionaries = { ...prev.dictionaries }
            const renderers = { ...prev.renderers }
            if (entries.length > 0) {
              dictionaries[dictionaryColumn] = entries
              renderers[dictionaryColumn] = "dictionary"
            } else {
              delete dictionaries[dictionaryColumn]
              if (renderers[dictionaryColumn] === "dictionary") {
                delete renderers[dictionaryColumn]
              }
            }
            return { ...prev, dictionaries, renderers }
          })
        }}
        viewOpen={viewDialogOpen}
        onViewOpenChange={setViewDialogOpen}
        viewName={viewName}
        onViewNameChange={setViewName}
        onSaveView={saveView}
        updateOpen={updateOpen}
        onUpdateOpenChange={setUpdateOpen}
        updateValue={updateValue}
        onUpdateValueChange={setUpdateValue}
        onRunBulkUpdate={() => void runBulkUpdate()}
        allMatching={allMatching}
        total={total}
        selectedCount={selected.size}
        editing={editing}
        onEditingChange={setEditing}
        onInsert={handleInsert}
        onUpdate={handleUpdate}
        confirm={confirm}
        onConfirmOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={() => void runConfirm()}
        transfer={transfer}
        onTransferChange={setTransfer}
        explainOpen={explainOpen}
        onExplainOpenChange={setExplainOpen}
        explainRequest={explainRequest}
        copyOpen={copyOpen}
        onCopyOpenChange={setCopyOpen}
        advisorOpen={advisorOpen}
        onAdvisorOpenChange={setAdvisorOpen}
        qualityOpen={qualityOpen}
        onQualityOpenChange={setQualityOpen}
        chartOpen={chartOpen}
        onChartOpenChange={(open) => {
          setChartOpen(open)
          if (!open) setChartConfig(undefined)
        }}
        chartConfig={chartConfig}
        chartFilter={chartFilter}
        chartRefreshSignal={chartRefreshSignal}
        onChartConfigChange={setChartConfig}
        onChartFilterChange={setChartFilter}
        documents={documents}
        columns={allColumns}
        builderOpen={builderOpen}
        onBuilderOpenChange={setBuilderOpen}
        fieldTypes={fieldTypes}
        mqlFields={mqlFields}
        mqlFieldTypes={mqlFieldTypes}
        onApplyBuilder={(nextFilter, nextProjection) => {
          setFilter(nextFilter)
          setProjection(nextProjection)
          void load({ skip: 0, filter: nextFilter, projection: nextProjection })
        }}
        onApplyChartFilter={(nextFilter) => {
          setFilter(nextFilter)
          setChartOpen(false)
          setChartConfig(undefined)
          void load({ skip: 0, filter: nextFilter })
        }}
      />

      <SortProjectionDialog
        open={sortProjectionOpen}
        onOpenChange={setSortProjectionOpen}
        sort={sort}
        projection={projection}
        onApply={(nextSort, nextProjection) => {
          setSort(nextSort)
          setProjection(nextProjection)
          void load({ skip: 0, sort: nextSort, projection: nextProjection })
        }}
      />
    </div>
  )
}
