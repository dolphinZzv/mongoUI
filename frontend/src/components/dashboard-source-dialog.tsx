import * as React from "react"

import { useI18n } from "@/lib/i18n"
import type { Connection } from "@/lib/types"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DashboardSourcePicker,
  type DashboardSourceValue,
} from "@/components/dashboard-source-picker"
import type { DashboardChart } from "@/lib/dashboardViewHelpers"

interface DashboardSourceDialogProps {
  open: boolean
  chart: DashboardChart | null
  connections: Connection[]
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (connectionId: string, database: string, collection: string) => void
}

/** Change a pinned chart panel's connection/database/collection source. */
export function DashboardSourceDialog({
  open,
  chart,
  connections,
  saving,
  onOpenChange,
  onSave,
}: DashboardSourceDialogProps) {
  const { t } = useI18n()
  const [value, setValue] = React.useState<DashboardSourceValue>({
    connectionId: "",
    database: "",
    collection: "",
  })

  React.useEffect(() => {
    if (!open || !chart) return
    const [scopeConnection, scopeDatabase, scopeCollection] = chart.scope.split("::")
    setValue({
      connectionId: chart.connection.id || scopeConnection,
      database: scopeDatabase,
      collection: scopeCollection,
    })
  }, [open, chart])

  const canSave =
    Boolean(value.connectionId) &&
    Boolean(value.database) &&
    Boolean(value.collection) &&
    !saving

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("dashboard.sourceTitle")}</DialogTitle>
          <DialogDescription>{t("dashboard.sourceDesc")}</DialogDescription>
        </DialogHeader>
        <DashboardSourcePicker
          connections={connections}
          value={value}
          onChange={setValue}
          disabled={saving}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("common.cancel")}
          </Button>
          <Button
            data-testid="dashboard-source-save"
            disabled={!canSave}
            onClick={() => onSave(value.connectionId, value.database, value.collection)}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
