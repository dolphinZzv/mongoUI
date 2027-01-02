import * as React from "react"
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Filter,
  Plus,
} from "lucide-react"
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
import { filterByValue } from "@/lib/cellQuery"
import { copyToClipboard } from "@/lib/clipboard"
import {
  formatDateValue,
  formatDurationValue,
  safeImageSrc,
  safeLinkHref,
} from "@/lib/columnRender"
import type { ColumnRender } from "@/lib/columnPrefs"
import { downloadText } from "@/lib/download"
import { sanitizeHtml } from "@/lib/htmlSanitize"
import { useDateTimeZone } from "@/lib/dateTime"
import { useI18n } from "@/lib/i18n"
import { highlightJson } from "@/lib/jsonHighlight"
import { prettyJSONString } from "@/lib/jsonText"
import { classForType, formatValue, prettyJSON, valueType } from "@/lib/mongo"
import { qrCodeData, qrSvgMarkup } from "@/lib/qr"
import { cn } from "@/lib/utils"

interface CellValueDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  column: string
  value: unknown
  /** Column renderer so rich link/image/QR/HTML previews match the grid. */
  renderer?: ColumnRender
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

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return Array.isArray(value) || valueType(value) === "object"
}

interface JsonTreeNodeProps {
  label: string
  path: string
  value: unknown
  depth: number
  onCopy: (text: string) => void
  onQuery?: (condition: Record<string, unknown>, mode: "add" | "only") => void
  onClose: () => void
}

function JsonTreeNode({
  label,
  path,
  value,
  depth,
  onCopy,
  onQuery,
  onClose,
}: JsonTreeNodeProps) {
  const { t } = useI18n()
  const container = isContainer(value)
  const [expanded, setExpanded] = React.useState(depth < 1)
  const entries = React.useMemo(() => {
    if (Array.isArray(value)) return value.map((item, index) => [String(index), item] as const)
    if (container) return Object.entries(value)
    return []
  }, [container, value])

  const apply = (mode: "add" | "only") => {
    onClose()
    onQuery?.(filterByValue(path, value), mode)
  }

  const iconButton =
    "text-muted-foreground hover:text-foreground hover:bg-accent shrink-0 rounded p-0.5"

  if (container) {
    return (
      <div>
        <div
          className="hover:bg-muted/50 flex items-center gap-1 rounded py-0.5 pr-1"
          style={{ paddingLeft: depth * 14 + 4 }}
        >
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            className="text-muted-foreground hover:text-foreground shrink-0"
            aria-label={expanded ? t("common.collapse") : t("common.expand")}
            title={expanded ? t("common.collapse") : t("common.expand")}
          >
            {expanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            className="min-w-0 truncate font-mono text-xs font-medium"
          >
            {label}
          </button>
          <span className="text-muted-foreground shrink-0 text-[10px]">
            {Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}
          </span>
          <button
            type="button"
            className={cn(iconButton, "ml-auto")}
            title={t("docs.copyFieldPath")}
            aria-label={`${t("docs.copyFieldPath")} ${path}`}
            onClick={() => onCopy(path)}
          >
            <Copy className="size-3" />
          </button>
        </div>
        {expanded
          ? entries.map(([key, child]) => (
              <JsonTreeNode
                key={key}
                label={key}
                path={`${path}.${key}`}
                value={child}
                depth={depth + 1}
                onCopy={onCopy}
                onQuery={onQuery}
                onClose={onClose}
              />
            ))
          : null}
      </div>
    )
  }

  const type = valueType(value)
  const valueText = formatValue(value)
  return (
    <div
      className="group hover:bg-muted/50 flex items-center gap-1 rounded py-0.5 pr-1"
      style={{ paddingLeft: depth * 14 + 22 }}
    >
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground min-w-0 shrink font-mono text-xs"
        title={onQuery ? `${t("docs.appendFilter")} ${path}` : path}
        onClick={() => {
          if (onQuery) apply("add")
          else onCopy(path)
        }}
      >
        {label}
      </button>
      <span
        className={cn("min-w-0 flex-1 truncate font-mono text-xs", classForType(type))}
        title={valueText}
      >
        {valueText}
      </span>
      {onQuery ? (
        <>
          <button
            type="button"
            className={iconButton}
            title={t("docs.appendFilter")}
            aria-label={`${t("docs.appendFilter")} ${path}`}
            onClick={() => apply("add")}
          >
            <Plus className="size-3" />
          </button>
          <button
            type="button"
            className={iconButton}
            title={t("docs.onlyThisValue")}
            aria-label={`${t("docs.onlyThisValue")} ${path}`}
            onClick={() => apply("only")}
          >
            <Filter className="size-3" />
          </button>
        </>
      ) : null}
      <button
        type="button"
        className={iconButton}
        title={t("docs.copyFieldPath")}
        aria-label={`${t("docs.copyFieldPath")} ${path}`}
        onClick={() => onCopy(path)}
      >
        <Copy className="size-3" />
      </button>
    </div>
  )
}

/** Read-only preview for table cells whose content does not fit in the grid. */
export function CellValueDialog({
  open,
  onOpenChange,
  column,
  value,
  renderer = "default",
  onQuery,
}: CellValueDialogProps) {
  const { t, locale } = useI18n()
  const timeZone = useDateTimeZone()
  const type = valueType(value)
  const { text, json } = fullValue(value)
  const html = json && text.length <= HIGHLIGHT_LIMIT ? highlightJson(text) : null

  const linkHref = renderer === "link" ? safeLinkHref(value) : null
  const imageSrc = renderer === "image" ? safeImageSrc(value) : null
  const qrValue = value === null || value === undefined ? "" : formatValue(value)
  const qr = renderer === "qrcode" ? qrCodeData(qrValue) : null
  const dateValue = renderer === "date" ? formatDateValue(value, locale, timeZone) : null
  const durationValue = renderer === "duration" ? formatDurationValue(value) : null
  const htmlContent =
    renderer === "html" && typeof value === "string" ? sanitizeHtml(value) : ""
  const structured = isContainer(value)

  const copyText = React.useCallback(
    async (content: string) => {
      const ok = await copyToClipboard(content)
      if (ok) toast.success(t("common.copied"))
      else toast.error(t("common.copyFailed"))
    },
    [t],
  )

  const downloadQr = () => {
    const markup = qrSvgMarkup(qrValue)
    if (!markup) return
    const safeName = column.replace(/[^a-zA-Z0-9._-]+/g, "_") || "qr"
    downloadText(`${safeName}.svg`, markup, "image/svg+xml")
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

        {renderer === "date" && dateValue ? (
          <div className="bg-muted/30 rounded-md border p-3 font-mono text-sm">
            {dateValue}
          </div>
        ) : renderer === "duration" && durationValue ? (
          <div className="bg-muted/30 rounded-md border p-3 font-mono text-sm">
            {durationValue}
          </div>
        ) : renderer === "qrcode" && qr ? (
          <div className="flex flex-col items-center gap-3">
            <svg
              viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
              className="size-56 max-w-full rounded bg-white p-2"
              role="img"
              aria-label={t("docs.render.qrcode")}
              shapeRendering="crispEdges"
            >
              <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#fff" />
              <path d={qr.path} fill="#000" />
            </svg>
            <Button variant="outline" size="sm" onClick={downloadQr}>
              <Download /> {t("docs.downloadSvg")}
            </Button>
          </div>
        ) : renderer === "image" && imageSrc ? (
          <div className="flex flex-col items-center gap-3">
            <img
              src={imageSrc}
              alt={column}
              className="max-h-[55vh] max-w-full rounded-md border object-contain"
            />
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={imageSrc} target="_blank" rel="noopener noreferrer">
                  <ExternalLink /> {t("docs.openImage")}
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a href={imageSrc} download target="_blank" rel="noopener noreferrer">
                  <Download /> {t("docs.downloadImage")}
                </a>
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copyText(imageSrc)}>
                <Copy /> {t("docs.copyLink")}
              </Button>
            </div>
          </div>
        ) : renderer === "link" && linkHref ? (
          <div className="space-y-3">
            <div className="bg-muted/30 rounded-md border p-3 font-mono text-xs break-all">
              {linkHref}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={linkHref} target="_blank" rel="noopener noreferrer">
                  <ExternalLink /> {t("docs.openLink")}
                </a>
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copyText(linkHref)}>
                <Copy /> {t("docs.copyLink")}
              </Button>
            </div>
          </div>
        ) : renderer === "html" && htmlContent ? (
          <div
            className="scrollbar-thin bg-muted/20 max-h-[55vh] overflow-auto rounded-md border p-3 text-sm break-words [&_a]:text-primary [&_a]:underline [&_img]:max-w-full"
            dangerouslySetInnerHTML={{ __html: htmlContent }}
          />
        ) : structured ? (
          <div className="scrollbar-thin bg-muted/20 max-h-[55vh] overflow-auto rounded-md border p-1.5">
            <JsonTreeNode
              label={column}
              path={column}
              value={value}
              depth={0}
              onCopy={(content) => void copyText(content)}
              onQuery={onQuery}
              onClose={() => onOpenChange(false)}
            />
          </div>
        ) : (
          <pre
            className={cn(
              "scrollbar-thin bg-muted/30 max-h-[60vh] overflow-auto rounded-md border p-3",
              "font-mono text-xs break-words whitespace-pre-wrap",
              !json && classForType(type),
            )}
          >
            {html === null ? text : <code dangerouslySetInnerHTML={{ __html: html }} />}
          </pre>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => void copyText(text)}>
            <Copy /> {t("docs.copyValue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
