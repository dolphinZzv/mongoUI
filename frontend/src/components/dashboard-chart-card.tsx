import * as React from "react"
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Database,
  Eye,
  EyeOff,
  GripVertical,
} from "lucide-react"

import { ChartView } from "@/components/chart-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { collectionLabel, databaseLabel, useAliases } from "@/lib/aliases"
import {
  DASHBOARD_ROW_GAP,
  DASHBOARD_ROW_HEIGHT,
  dashboardChartRows,
  dashboardChartSpan,
  isDashboardChartHidden,
  type DashboardChartRowSpan,
  type DashboardChartSpan,
  type DashboardLayout,
} from "@/lib/dashboardLayout"
import { useInView } from "@/hooks/useInView"
import { mergeFilters, type DashboardChart } from "@/lib/dashboardViewHelpers"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { MongoDocument, Selection } from "@/lib/types"

const EMPTY_DOCUMENTS: MongoDocument[] = []
const EMPTY_COLUMNS: string[] = []

interface DashboardChartCardProps {
  chart: DashboardChart
  chartKey: string
  index: number
  total: number
  layout: DashboardLayout
  columns: number
  editing: boolean
  parsedFilter: unknown
  filterValid: boolean
  refreshSignal: number
  range: number | null
  onMove: (key: string, delta: number) => void
  onReorder: (sourceKey: string, targetKey: string, position: "before" | "after") => void
  onChangeSize: (key: string, span: DashboardChartSpan, rows: DashboardChartRowSpan) => void
  onToggleHidden: (key: string) => void
  onOpenChart: (selection: Selection, chart: DashboardChart["view"]) => void
  onEditSource: (chart: DashboardChart) => void
}

export function DashboardChartCard({
  chart,
  chartKey,
  index,
  total,
  layout,
  columns,
  editing,
  parsedFilter,
  filterValid,
  refreshSignal,
  range,
  onMove,
  onReorder,
  onChangeSize,
  onToggleHidden,
  onOpenChart,
  onEditSource,
}: DashboardChartCardProps) {
  const { t } = useI18n()
  const aliases = useAliases()
  const { ref: chartRef, inView, visible } = useInView<HTMLDivElement>()
  const [dropPosition, setDropPosition] = React.useState<"before" | "after" | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const [resizeSpan, setResizeSpan] = React.useState<DashboardChartSpan | null>(null)
  const [resizeRows, setResizeRows] = React.useState<DashboardChartRowSpan | null>(null)
  const { connection, scope, view } = chart
  const [, database, collection] = scope.split("::")
  if (!database || !collection) return null
  const span = dashboardChartSpan(layout, chartKey)
  const rowSpan = dashboardChartRows(layout, chartKey)
  const maxColumns = columns > 0 ? columns : 3
  const shownSpan = Math.min(resizeSpan ?? span, maxColumns) as DashboardChartSpan
  const shownRows = Math.min(resizeRows ?? rowSpan, 6) as DashboardChartRowSpan
  const chartHeight = Math.max(
    60,
    shownRows * DASHBOARD_ROW_HEIGHT + (shownRows - 1) * DASHBOARD_ROW_GAP - 52,
  )
  const hidden = isDashboardChartHidden(layout, chartKey)
  const filter = React.useMemo(
    () => mergeFilters(view.filter, parsedFilter),
    [view.filter, parsedFilter],
  )
  const widthOptions = columns > 0 ? Array.from({ length: columns }, (_, index) => index + 1) : [1, 2, 3]
  const widthLabel = (value: number) => {
    const full = columns > 0 ? columns > 1 && value >= columns : value >= 3
    if (full) return t("dashboard.width3")
    if (value === 1) return t("dashboard.width1")
    if (value === 2) return t("dashboard.width2")
    return t("dashboard.columnsCount", { count: value })
  }
  const startResize = (event: React.PointerEvent) => {
    if (!editing) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startSpan = shownSpan
    const startRows = shownRows
    const grid = (event.currentTarget as HTMLElement).closest(".grid") as HTMLElement | null
    const gridColumns =
      columns > 0
        ? columns
        : window.matchMedia("(min-width: 1536px)").matches
          ? 3
          : window.matchMedia("(min-width: 1024px)").matches
            ? 2
            : 1
    const columnWidth = Math.max(120, (grid?.clientWidth ?? 720) / gridColumns)
    const rowHeight = DASHBOARD_ROW_HEIGHT + DASHBOARD_ROW_GAP
    let nextSpan: DashboardChartSpan = startSpan
    let nextRows: DashboardChartRowSpan = startRows
    const onMove = (moveEvent: PointerEvent) => {
      const delta = Math.round((moveEvent.clientX - startX) / columnWidth)
      nextSpan = Math.max(1, Math.min(maxColumns, startSpan + delta)) as DashboardChartSpan
      const rowDelta = Math.round((moveEvent.clientY - startY) / rowHeight)
      nextRows = Math.max(1, Math.min(6, startRows + rowDelta)) as DashboardChartRowSpan
      setResizeSpan(nextSpan)
      setResizeRows(nextRows)
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      setResizeSpan(null)
      setResizeRows(null)
      if (nextSpan !== startSpan || nextRows !== startRows) {
        onChangeSize(chartKey, nextSpan, nextRows)
      }
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp, { once: true })
  }
  return (
    <div
      data-dashboard-card={chartKey}
      draggable={editing}
      onDragStart={(event) => {
        if (!editing) return
        setDragging(true)
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", chartKey)
      }}
      onDragEnd={() => {
        setDragging(false)
        setDropPosition(null)
      }}
      onDragOver={(event) => {
        if (!editing) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        const rect = event.currentTarget.getBoundingClientRect()
        const horizontal =
          columns > 1 ||
          (columns === 0 && window.matchMedia("(min-width: 1024px)").matches)
        const after = horizontal
          ? event.clientX > rect.left + rect.width / 2
          : event.clientY > rect.top + rect.height / 2
        setDropPosition(after ? "after" : "before")
      }}
      onDragLeave={() => setDropPosition(null)}
      onDrop={(event) => {
        if (!editing) return
        event.preventDefault()
        const source = event.dataTransfer.getData("text/plain")
        const position = dropPosition ?? "before"
        setDropPosition(null)
        setDragging(false)
        if (source && source !== chartKey) onReorder(source, chartKey, position)
      }}
      style={
        {
          "--dashboard-row-span": shownRows,
          ...(columns > 0 ? { "--dashboard-span": shownSpan } : {}),
        } as React.CSSProperties
      }
      className={cn(
        "relative flex min-h-0 flex-col overflow-hidden rounded-lg border p-2 transition-all hover:border-primary/40 hover:shadow-sm",
        hidden && "opacity-60",
        editing && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
        dropPosition && "border-primary ring-primary/30 ring-2",
        columns === 0 &&
          (shownSpan >= 3
            ? "lg:col-span-2 2xl:col-span-3"
            : shownSpan === 2
              ? "lg:col-span-2 2xl:col-span-2"
              : ""),
      )}
    >
      {dropPosition ? (
        <span
          aria-hidden
          data-drop-indicator={dropPosition}
          className={cn(
            "bg-primary pointer-events-none absolute top-1 bottom-1 z-20 w-0.5 rounded",
            dropPosition === "after" ? "right-0" : "left-0",
          )}
        />
      ) : null}
      <div className="mb-1 flex flex-wrap items-center gap-1.5 px-1">
        {editing ? (
          <GripVertical
            className="text-muted-foreground size-4 shrink-0"
            aria-label={t("dashboard.dragCard")}
          />
        ) : null}
        <BarChart3 className="text-muted-foreground size-4 shrink-0" />
        <span className="min-w-0 max-w-full truncate text-sm font-medium">{view.name}</span>
        {hidden ? (
          <Badge variant="outline" className="px-1 py-0 text-[9px]">
            {t("dashboard.hidden")}
          </Badge>
        ) : null}
        <span className="text-muted-foreground hidden max-w-48 truncate text-xs sm:block">
          {connection.name} · {databaseLabel(aliases, connection.id, database)}.
          {collectionLabel(aliases, connection.id, database, collection)}
        </span>
        {editing ? (
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={index === 0}
              onClick={() => onMove(chartKey, -1)}
              title={t("dashboard.moveUp")}
              aria-label={t("dashboard.moveUp")}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={index === total - 1}
              onClick={() => onMove(chartKey, 1)}
              title={t("dashboard.moveDown")}
              aria-label={t("dashboard.moveDown")}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onEditSource(chart)}
              title={t("dashboard.editSource")}
              aria-label={t("dashboard.editSource")}
            >
              <Database />
            </Button>
            <Select
              value={String(shownSpan)}
              onValueChange={(value) =>
                onChangeSize(chartKey, Number(value) as DashboardChartSpan, shownRows)
              }
            >
              <SelectTrigger size="sm" className="h-7 w-28 text-[11px]" aria-label={t("dashboard.width")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {widthOptions.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {widthLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onToggleHidden(chartKey)}
              title={hidden ? t("dashboard.showChart") : t("dashboard.hideChart")}
              aria-label={hidden ? t("dashboard.showChart") : t("dashboard.hideChart")}
            >
              {hidden ? <Eye /> : <EyeOff />}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-6 px-2 text-[11px]"
            onClick={() =>
              onOpenChart(
                { kind: "collection", connectionId: connection.id, database, collection },
                view,
              )
            }
          >
            {t("chart.openShort")}
          </Button>
        )}
      </div>
      {editing ? (
        <button
          type="button"
          onPointerDown={startResize}
          title={t("dashboard.resizeCard")}
          aria-label={t("dashboard.resizeCard")}
          className="text-muted-foreground hover:text-foreground absolute right-1 bottom-1 z-10 cursor-nwse-resize touch-none rounded p-1"
        >
          <GripVertical className="size-3.5 rotate-45" />
        </button>
      ) : null}
      <div ref={chartRef} className="min-h-0 flex-1 overflow-hidden">
        {inView ? (
          <ChartView
            compact
            documents={EMPTY_DOCUMENTS}
            columns={EMPTY_COLUMNS}
            connectionId={connection.id}
            database={database}
            collection={collection}
            filter={filter}
            filterValid={filterValid}
            initialConfig={view.config}
            refreshSignal={refreshSignal}
            liveWindowOverride={range}
            active={visible}
            height={chartHeight}
          />
        ) : (
          <div className="bg-muted/30 flex h-full min-h-24 items-center justify-center rounded-md text-xs text-muted-foreground">
            {t("common.loading")}
          </div>
        )}
      </div>
    </div>
  )
}
