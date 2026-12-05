import * as React from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { GroupEditor } from "@/components/query-builder/group-editor"
import {
  buildFilter,
  emptyRoot,
  parseFilter,
  type GroupNode,
} from "@/components/query-builder/model"
import { jsonObjectError } from "@/lib/jsonText"
import { useI18n } from "@/lib/i18n"

interface DashboardFilterBuilderProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Current global MQL filter used to seed the builder. */
  value: string
  /** Field names suggested by the pinned charts. */
  fields: string[]
  onApply: (filter: string) => void
}

const EMPTY_FIELD_TYPES: Record<string, string> = {}

/**
 * Full visual MQL builder for the dashboard's global filter. It supports nested
 * AND / OR groups and round-trips simple existing filters back into the editor.
 * Field types are intentionally unknown because one dashboard spans connections.
 */
export function DashboardFilterBuilder({
  open,
  onOpenChange,
  value,
  fields,
  onApply,
}: DashboardFilterBuilderProps) {
  const { t } = useI18n()
  const valueRef = React.useRef(value)
  valueRef.current = value
  const [root, setRoot] = React.useState<GroupNode>(emptyRoot)
  const [sourceError, setSourceError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setRoot(parseFilter(valueRef.current))
    setSourceError(jsonObjectError(valueRef.current))
    // Seed only when the dialog opens so live editing is not overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const preview = React.useMemo(() => JSON.stringify(buildFilter(root), null, 2), [root])

  const apply = () => {
    onApply(preview)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("dashboard.builderTitle")}</DialogTitle>
          <DialogDescription>{t("dashboard.builderDesc")}</DialogDescription>
        </DialogHeader>

        <div className="scrollbar-thin min-h-0 flex-1 space-y-3 overflow-auto pr-1">
          {sourceError ? (
            <div className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 rounded-md border px-3 py-2 text-xs">
              {t("dashboard.builderInvalid")}
            </div>
          ) : null}

          <GroupEditor
            group={root}
            depth={0}
            fields={fields}
            fieldTypes={EMPTY_FIELD_TYPES}
            onChange={setRoot}
          />

          <div className="space-y-1">
            <Label className="text-xs">{t("dashboard.builderPreview")}</Label>
            <pre className="bg-muted/40 max-h-56 overflow-auto rounded-md border p-3 font-mono text-xs whitespace-pre-wrap">
              {preview}
            </pre>
          </div>
        </div>

        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setRoot(emptyRoot())}
          >
            {t("common.clear")}
          </Button>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={apply}>
            {t("filter.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
