import { ArrowDown, ArrowUp, BarChart3, Eye, EyeOff } from "lucide-react"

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
import { dashboardChartSpan, isDashboardChartHidden, type DashboardLayout } from "@/lib/dashboardLayout"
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
  onChangeSpan,
  onToggleHidden,
  onOpenChart,
}: DashboardChartCardProps) {
  const { t } = useI18n()
  const aliases = useAliases()
  const { ref: chartRef, inView, visible } = useInView<HTMLDivElement>()
  const { connection, scope, view } = chart
  const [, database, collection] = scope.split("::")
  if (!database || !collection) return null
  const span = dashboardChartSpan(layout, chartKey)
  const hidden = isDashboardChartHidden(layout, chartKey)
  return (
    <div
      className={cn(
        "rounded-lg border p-2 transition-opacity",
        hidden && "opacity-60",
        span === 3
          ? "lg:col-span-2 2xl:col-span-3"
          : span === 2
            ? "lg:col-span-2 2xl:col-span-2"
            : "",
      )}
    >
      <div className="mb-1 flex flex-wrap items-center gap-1.5 px-1">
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
