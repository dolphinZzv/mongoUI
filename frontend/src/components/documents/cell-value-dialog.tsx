import { Copy, Filter, Plus } from "lucide-react"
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
import { filterByValue, subdocumentFields } from "@/lib/cellQuery"
import { copyToClipboard } from "@/lib/clipboard"
import { useI18n } from "@/lib/i18n"
import { highlightJson } from "@/lib/jsonHighlight"
import { prettyJSONString } from "@/lib/jsonText"
import { classForType, formatValue, prettyJSON, valueType } from "@/lib/mongo"
import { cn } from "@/lib/utils"

interface CellValueDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  column: string
  value: unknown
  /** Apply a nested subdocument field condition to the documents filter. */
  onQuery?: (condition: Record<string, unknown>, mode: "add" | "only") => void
}

/** Above this many characters highlighting is skipped (plain text instead). */
const HIGHLIGHT_LIMIT = 200_000

interface FullValue {
  text: string
  /** Pretty-printed JSON that should be highlighted. */
  json: boolean
}

/** Render the complete value, pretty-printing strings that embed JSON. */
function fullValue(value: unknown): FullValue {
  if (typeof value === "string") {
    const pretty = prettyJSONString(value)
    return pretty === null ? { text: value, json: false } : { text: pretty, json: true }
  }
  if (value === null || value === undefined) return { text: "null", json: false }
  if (typeof value === "object") return { text: prettyJSON(value), json: true }
  return { text: formatValue(value), json: false }
}

/** Read-only preview for table cells whose content does not fit in the grid. */
export function CellValueDialog({
  open,
  onOpenChange,
  column,
  value,
  onQuery,
}: CellValueDialogProps) {
  const { t } = useI18n()
  const type = valueType(value)
  const { text, json } = fullValue(value)
  const html = json && text.length <= HIGHLIGHT_LIMIT ? highlightJson(text) : null
  const subFields = onQuery ? subdocumentFields(column, value) : []

  const copy = async () => {
    const ok = await copyToClipboard(text)
    if (ok) toast.success(t("common.copied"))
    else toast.error(t("common.copyFailed"))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 font-mono text-base">{column}</DialogTitle>
          <DialogDescription>
            {t("docs.valuePreviewDesc", { type, count: text.length })}
          </DialogDescription>
        </DialogHeader>
        <pre
          className={cn(
            "scrollbar-thin bg-muted/30 max-h-[60vh] overflow-auto rounded-md border p-3",
            "font-mono text-xs break-words whitespace-pre-wrap",
            !json && classForType(type),
          )}
        >
          {html === null ? text : <code dangerouslySetInnerHTML={{ __html: html }} />}
        </pre>
        {subFields.length > 0 && onQuery ? (
          <div className="space-y-1.5">
            <p className="text-muted-foreground text-xs font-medium">{t("docs.subdocumentFields")}</p>
            <div className="scrollbar-thin max-h-48 space-y-1 overflow-auto rounded-md border p-1.5">
              {subFields.map((field) => (
                <div
                  key={field.path}
                  className="flex flex-wrap items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-muted/50"
                >
                  <span className="min-w-0 shrink font-mono font-medium break-all">
                    {field.path}
                  </span>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[11px]">
                    {formatValue(field.value)}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      onOpenChange(false)
                      onQuery(filterByValue(field.path, field.value), "add")
                    }}
                  >
                    <Plus /> {t("docs.appendFilter")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      onOpenChange(false)
                      onQuery(filterByValue(field.path, field.value), "only")
                    }}
                  >
                    <Filter /> {t("docs.onlyThisValue")}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            <Copy /> {t("docs.copyValue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
