import * as React from "react"
import { ArrowDown, ArrowUp, BarChart3, Eye, EyeOff, GripVertical } from "lucide-react"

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
  dashboardChartSpan,
  isDashboardChartHidden,
  type DashboardChartSpan,
  type DashboardLayout,
} from "@/lib/dashboardLayout"
import { useInView } from "@/hooks/useInView"
import { mergeFilters, type DashboardChart } from "@/lib/dashboardViewHelpers"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { Selection } from "@/lib/types"

interface DashboardChartCardProps {
  chart: DashboardChart
  chartKey: string
  index: number
  total: number
  layout: DashboardLayout
  editing: boolean
  parsedFilter: unknown
  filterValid: boolean
  refreshSignal: number
  range: number | null
  onMove: (key: string, delta: number) => void
  onReorder: (sourceKey: string, targetKey: string) => void
  onChangeSpan: (key: string, value: string) => void
  onToggleHidden: (key: string) => void
  onOpenChart: (selection: Selection, chart: DashboardChart["view"]) => void
}

export function DashboardChartCard({
  chart,
  chartKey,
  index,
  total,
  layout,
  editing,
  parsedFilter,
  filterValid,
  refreshSignal,
  range,
  onMove,
  onReorder,
  onChangeSpan,
  onToggleHidden,
  onOpenChart,
}: DashboardChartCardProps) {
  const { t } = useI18n()
  const aliases = useAliases()
  const { ref: chartRef, inView, visible } = useInView<HTMLDivElement>()
  const [dragOver, setDragOver] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const [resizeSpan, setResizeSpan] = React.useState<DashboardChartSpan | null>(null)
  const { connection, scope, view } = chart
  const [, database, collection] = scope.split("::")
  if (!database || !collection) return null
  const span = dashboardChartSpan(layout, chartKey)
  const shownSpan = resizeSpan ?? span
  const hidden = isDashboardChartHidden(layout, chartKey)
  const startResize = (event: React.PointerEvent) => {
    if (!editing) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startSpan = span
    const grid = (event.currentTarget as HTMLElement).closest(".grid") as HTMLElement | null
    const columns = window.matchMedia("(min-width: 1536px)").matches
      ? 3
      : window.matchMedia("(min-width: 1024px)").matches
        ? 2
        : 1
    const columnWidth = Math.max(120, (grid?.clientWidth ?? 720) / columns)
    let nextSpan: DashboardChartSpan = startSpan
    const onMove = (moveEvent: PointerEvent) => {
      const delta = Math.round((moveEvent.clientX - startX) / columnWidth)
      nextSpan = Math.max(1, Math.min(3, startSpan + delta)) as DashboardChartSpan
      setResizeSpan(nextSpan)
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      setResizeSpan(null)
      if (nextSpan !== startSpan) onChangeSpan(chartKey, String(nextSpan))
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp, { once: true })
  }
  return (
    <div
      draggable={editing}
      onDragStart={(event) => {
        if (!editing) return
        setDragging(true)
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", chartKey)
      }}
      onDragEnd={() => {
        setDragging(false)
        setDragOver(false)
      }}
      onDragOver={(event) => {
        if (!editing) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (!editing) return
        event.preventDefault()
        const source = event.dataTransfer.getData("text/plain")
        setDragOver(false)
        setDragging(false)
        if (source && source !== chartKey) onReorder(source, chartKey)
      }}
      className={cn(
        "relative rounded-lg border p-2 transition-all hover:border-primary/40 hover:shadow-sm",
        hidden && "opacity-60",
        editing && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
        dragOver && "border-primary ring-primary/30 ring-2",
        shownSpan === 3
          ? "lg:col-span-2 2xl:col-span-3"
          : shownSpan === 2
            ? "lg:col-span-2 2xl:col-span-2"
            : "",
      )}
    >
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
            <Select value={String(span)} onValueChange={(value) => onChangeSpan(chartKey, value)}>
              <SelectTrigger size="sm" className="h-7 w-20 text-[11px]" aria-label={t("dashboard.width")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">{t("dashboard.width1")}</SelectItem>
                <SelectItem value="2">{t("dashboard.width2")}</SelectItem>
                <SelectItem value="3">{t("dashboard.width3")}</SelectItem>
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
      <div ref={chartRef} style={{ minHeight: 220 }}>
        {inView ? (
          <ChartView
            compact
            documents={[]}
            columns={[]}
            connectionId={connection.id}
            database={database}
            collection={collection}
            filter={mergeFilters(view.filter, parsedFilter)}
            filterValid={filterValid}
            initialConfig={view.config}
            refreshSignal={refreshSignal}
            liveWindowOverride={range}
            active={visible}
            height={220}
          />
        ) : (
          <div className="bg-muted/30 flex h-[220px] items-center justify-center rounded-md text-xs text-muted-foreground">
            {t("common.loading")}
          </div>
        )}
      </div>
    </div>
  )
}
