import { BarChart3, Database, Eye, EyeOff, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import type { Connection } from "@/lib/types"

interface DashboardNoChartsProps {
  connections: Connection[]
  firstConnection?: Connection
  onOpenConnection?: (connectionId: string) => void
  onNewConnection?: () => void
}

/** Empty-state guidance when the user has no pinned charts yet. */
export function DashboardNoCharts({
  connections,
  firstConnection,
  onOpenConnection,
  onNewConnection,
}: DashboardNoChartsProps) {
  const { t } = useI18n()
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-16 text-center">
      <BarChart3 className="text-muted-foreground size-10" />
      <h2 className="text-base font-semibold">{t("dashboard.emptyTitle")}</h2>
      <p className="text-muted-foreground text-sm">
        {connections.length === 0 ? t("dashboard.noConnections") : t("dashboard.empty")}
      </p>
      <ol className="mt-2 w-full space-y-2 text-left text-sm">
        {[1, 2, 3].map((step) => (
          <li key={step} className="flex items-start gap-2">
            <span className="bg-muted text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium">
              {step}
            </span>
            <span>{t(`dashboard.emptyStep${step}`)}</span>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {firstConnection && onOpenConnection ? (
          <Button onClick={() => onOpenConnection(firstConnection.id)}>
            <Database /> {t("dashboard.openConnection", { name: firstConnection.name })}
          </Button>
        ) : null}
        {connections.length === 0 && onNewConnection ? (
          <Button onClick={onNewConnection}>
            <Plus /> {t("dashboard.newConnection")}
          </Button>
        ) : null}
      </div>
      {firstConnection && !firstConnection.connected ? (
        <p className="text-muted-foreground text-xs">{t("dashboard.connectHint")}</p>
      ) : null}
    </div>
  )
}

interface DashboardAllHiddenProps {
  onShowAll: () => void
}

/** Empty-state branch when every pinned card is hidden by the layout. */
export function DashboardAllHidden({ onShowAll }: DashboardAllHiddenProps) {
  const { t } = useI18n()
  return (
    <div className="text-muted-foreground flex h-64 flex-col items-center justify-center gap-3 text-sm">
      <EyeOff className="size-8" />
      <p>{t("dashboard.allHidden")}</p>
      <Button variant="outline" size="sm" onClick={onShowAll}>
        <Eye /> {t("dashboard.showAll")}
      </Button>
    </div>
  )
}
