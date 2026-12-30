import * as React from "react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ChartFilterBox } from "@/components/chart-filter-box"
import { ChartView } from "@/components/chart-view"
import { useChartFilter } from "@/hooks/useChartFilter"
import { api } from "@/lib/api"
import { copyToClipboard } from "@/lib/clipboard"
import { mergeFilterText } from "@/lib/filterMerge"
import { useI18n } from "@/lib/i18n"
import { encodeChartParam } from "@/lib/router"
import { markOnboardingStep } from "@/lib/onboarding"
import type { ChartConfig } from "@/lib/chart"
import type { MongoDocument } from "@/lib/types"
import { toast } from "sonner"

interface ChartDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  documents: MongoDocument[]
  columns: string[]
  fieldTypes?: Record<string, string>
  connectionId?: string
  database?: string
  collection?: string
  /** Current documents filter; the chart can refine it without closing. */
  filter?: string
  /** Chart state restored from the URL. */
  initialConfig?: ChartConfig
  initialFilter?: string
  /** External refresh signal (used by AI chart.refresh). */
  refreshSignal?: number
  onConfigChange?: (config: ChartConfig) => void
  onFilterChange?: (filter: string) => void
  storageKey?: string
  /** Push the chart's filter back to the documents tab. */
  onApplyFilter?: (filter: string) => void
}

/**
 * A large dialog that plots the collection. It owns a filter editor so users can
 * refine the query and see the chart update in place instead of closing,
 * re-running the table and losing the chart configuration.
 */
export function ChartDialog({
  open,
  onOpenChange,
  documents,
  columns,
  fieldTypes,
  connectionId,
  database,
  collection,
  filter,
  initialConfig,
  initialFilter,
  refreshSignal = 0,
  onConfigChange,
  onFilterChange,
  storageKey,
  onApplyFilter,
}: ChartDialogProps) {
  const { t } = useI18n()
  const { filterText, setFilterText, debounced, setDebounced, parsed } = useChartFilter(
    initialFilter ?? filter ?? "{}",
  )

  // Start from the table's filter each time the dialog opens; edits made inside
  // the dialog stay local until the user applies them. Also adopt an external
  // filter update (e.g. AI chart.update) while the dialog is already open.
  React.useEffect(() => {
    if (!open) return
    markOnboardingStep("chart")
    const next = initialFilter ?? filter ?? "{}"
    setFilterText((prev) => (prev === next ? prev : next))
    setDebounced((prev) => (prev === next ? prev : next))
  }, [open, initialFilter, filter, setFilterText, setDebounced])

  React.useEffect(() => {
    onFilterChange?.(debounced)
  }, [debounced, onFilterChange])

  const drilldown = (extra: Record<string, unknown>) => {
    const text = mergeFilterText(filterText, extra)
    setFilterText(text)
    setDebounced(text)
  }

  const share = async (config: ChartConfig) => {
    const url = new URL(window.location.href)
    url.searchParams.set(
      "chart",
      encodeChartParam({ config, filter: filterText }),
    )
    const copied = await copyToClipboard(url.toString())
    if (copied) toast.success(t("chart.linkCopied"))
    else toast.error(t("chart.linkFailed"))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[88vh] max-h-[calc(100vh-2rem)] flex-col gap-3 overflow-hidden sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{t("chart.title")}</DialogTitle>
          <DialogDescription>{t("chart.desc")}</DialogDescription>
        </DialogHeader>

        <ChartFilterBox
          value={filterText}
          onChange={setFilterText}
          parsed={parsed}
          suggestions={columns}
          compareFilter={filter ?? "{}"}
          onReset={
            parsed === null
              ? undefined
              : () => {
                  setFilterText(filter ?? "{}")
                  setDebounced(filter ?? "{}")
                }
          }
          onApply={
            onApplyFilter
              ? () => {
                  onApplyFilter(filterText)
                  onOpenChange(false)
                }
              : undefined
          }
          onFixWithAI={
            connectionId && database && collection
              ? async (query, error) => {
                  const result = await api.fixMQL({
                    query,
                    error,
                    connectionId,
                    database,
                    collection,
                    fields: columns,
                    fieldTypes: fieldTypes ?? {},
                  })
                  return JSON.stringify(result.filter, null, 2)
                }
              : undefined
          }
        />

        <ChartView
          className="min-h-0 flex-1"
          documents={documents}
          columns={columns}
          fieldTypes={fieldTypes}
          connectionId={connectionId}
          database={database}
          collection={collection}
          filter={parsed ?? {}}
          filterValid={parsed !== null}
          initialConfig={initialConfig}
          refreshSignal={refreshSignal}
          onConfigChange={onConfigChange}
          scope={
            connectionId && database && collection
              ? `${connectionId}::${database}::${collection}`
              : undefined
          }
          agentCommandScope="dialog"
          agentCommandOwner="chart-dialog"
          currentFilter={filterText}
          onApplyFilterText={(next) => {
            setFilterText(next)
            setDebounced(next)
          }}
          onShare={share}
          storageKey={storageKey}
          height={420}
          onDrilldown={drilldown}
          onApplyFilter={
            onApplyFilter
              ? () => {
                  onApplyFilter(filterText)
                  onOpenChange(false)
                }
              : undefined
          }
        />
      </DialogContent>
    </Dialog>
  )
}
