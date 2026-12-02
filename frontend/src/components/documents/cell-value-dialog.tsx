import { Copy } from "lucide-react"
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
export function CellValueDialog({ open, onOpenChange, column, value }: CellValueDialogProps) {
  const { t } = useI18n()
  const type = valueType(value)
  const { text, json } = fullValue(value)
  const html = json && text.length <= HIGHLIGHT_LIMIT ? highlightJson(text) : null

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
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            <Copy /> {t("docs.copyValue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
