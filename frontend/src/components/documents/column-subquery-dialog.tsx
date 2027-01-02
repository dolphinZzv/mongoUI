import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useI18n } from "@/lib/i18n"
import {
  SUBQUERY_DEFAULT_LIMIT,
  SUBQUERY_MAX_LIMIT,
  normalizeSubqueryConfig,
  type ColumnSubqueryConfig,
} from "@/lib/columnPrefs"

interface ColumnSubqueryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  column: string
  database: string
  config?: ColumnSubqueryConfig
  onSave: (config: ColumnSubqueryConfig) => void
}

/** Editor for a column's hover subquery target (collection, field and limit). */
export function ColumnSubqueryDialog({
  open,
  onOpenChange,
  column,
  database,
  config,
  onSave,
}: ColumnSubqueryDialogProps) {
  const { t } = useI18n()
  const [targetDatabase, setTargetDatabase] = React.useState("")
  const [collection, setCollection] = React.useState("")
  const [field, setField] = React.useState("_id")
  const [limit, setLimit] = React.useState(String(SUBQUERY_DEFAULT_LIMIT))

  React.useEffect(() => {
    if (!open) return
    setTargetDatabase(config?.database ?? "")
    setCollection(config?.collection ?? "")
    setField(config?.field ?? "_id")
    setLimit(String(config?.limit ?? SUBQUERY_DEFAULT_LIMIT))
  }, [open, config])

  const normalized = normalizeSubqueryConfig({
    database: targetDatabase,
    collection,
    field,
    limit: Number(limit),
  })

  const save = () => {
    if (!normalized) return
    onSave(normalized)
    toast.success(t("subquery.saved"))
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("subquery.title")}</DialogTitle>
          <DialogDescription>{t("subquery.desc", { column })}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium">{t("subquery.database")}</span>
            <Input
              data-testid="subquery-database"
              value={targetDatabase}
              onChange={(event) => setTargetDatabase(event.target.value)}
              placeholder={t("subquery.databasePlaceholder", { database })}
              spellCheck={false}
              className="font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">{t("subquery.collection")}</span>
            <Input
              data-testid="subquery-collection"
              value={collection}
              onChange={(event) => setCollection(event.target.value)}
              placeholder={t("subquery.collectionPlaceholder")}
              spellCheck={false}
              className="font-mono text-xs"
            />
          </label>
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">{t("subquery.field")}</span>
              <Input
                data-testid="subquery-field"
                value={field}
                onChange={(event) => setField(event.target.value)}
                placeholder={t("subquery.fieldPlaceholder")}
                spellCheck={false}
                className="font-mono text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">{t("subquery.limit")}</span>
              <Input
                data-testid="subquery-limit"
                type="number"
                min={1}
                max={SUBQUERY_MAX_LIMIT}
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                className="text-xs"
              />
            </label>
          </div>
          <p className="text-muted-foreground text-[11px]">{t("subquery.hint")}</p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button data-testid="subquery-save" onClick={save} disabled={!normalized}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
