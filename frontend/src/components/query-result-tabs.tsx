import { X } from "lucide-react"

import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface QueryResultTabItem {
  id: string
  label: string
  hint?: string
  count?: number
}

interface QueryResultTabsProps {
  tabs: QueryResultTabItem[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
}

/** Result history strip: each run keeps its own result until closed. */
export function QueryResultTabs({ tabs, activeId, onSelect, onClose }: QueryResultTabsProps) {
  const { t } = useI18n()
  if (tabs.length === 0) return null
  return (
    <div
      role="tablist"
      aria-label={t("query.resultTabs")}
      data-testid="query-result-tabs"
      className="scrollbar-thin bg-muted/20 flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId
        return (
          <div
            key={tab.id}
            className={cn(
              "flex shrink-0 items-center rounded-md border text-xs transition-colors",
              active
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground border-transparent",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              title={tab.hint}
              onClick={() => onSelect(tab.id)}
              className="px-2 py-1 whitespace-nowrap"
            >
              {tab.label}
              {tab.count !== undefined ? (
                <span className="text-muted-foreground ml-1.5 font-mono text-[10px]">
                  {tab.count}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => onClose(tab.id)}
              title={t("query.closeResultTab")}
              aria-label={t("query.closeResultTab")}
              className="text-muted-foreground hover:text-foreground mr-1 rounded p-0.5"
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
