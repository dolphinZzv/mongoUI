import * as React from "react"
import { QrCode } from "lucide-react"

import { MongoFilterEditor } from "@/components/mongo-filter-editor"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { excludeValue, filterByField, filterByValue } from "@/lib/cellQuery"
import { findDictionaryEntry } from "@/lib/columnDictionary"
import { formatDateValue, formatDurationValue, safeImageSrc, safeLinkHref } from "@/lib/columnRender"
import { useDateTimeZone } from "@/lib/dateTime"
import type {
  ColumnDictionaryEntry,
  ColumnRender,
  ColumnSubqueryConfig,
} from "@/lib/columnPrefs"
import { sanitizeHtml } from "@/lib/htmlSanitize"
import { inlineDraft, parseInlineDraft } from "@/lib/inlineEdit"
import { parseSubqueryFilter, querySubquery } from "@/lib/columnSubquery"
import { qrCodeData } from "@/lib/qr"
import { toInsertJS, toInsertManyJS } from "@/lib/queryText"
import {
  classForType,
  collectColumns,
  formatValue,
  prettyJSON,
  valueType,
} from "@/lib/mongo"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { MongoDocument } from "@/lib/types"

/** Values longer than this are truncated in the grid and can be previewed. */
export const CELL_PREVIEW_LENGTH = 90

const previewableCache = new WeakMap<object, boolean>()

/** Whether a value is too large to show in a single table cell. */
export function isPreviewableValue(value: unknown): boolean {
  const cacheable = typeof value === "object" && value !== null
  if (cacheable) {
    const cached = previewableCache.get(value)
    if (cached !== undefined) return cached
  }
  const text = formatValue(value)
  const result =
    text.length > CELL_PREVIEW_LENGTH || text.includes("\n") || valueType(value) === "object"
  if (cacheable) previewableCache.set(value, result)
  return result
}

/** True when the rendered cell value is clipped by its column. */
export function cellValueOverflows(container: HTMLElement | null): boolean {
  const value = container?.querySelector<HTMLElement>("[data-cell-value]")
  return Boolean(value && value.scrollWidth > value.clientWidth + 1)
}

interface CellValueProps {
  value: unknown
  /** Enables a click-through preview for values that do not fit in the cell. */
  onExpand?: () => void
  /** Optional raw-value → display-label mapping for this column. */
  dictionary?: ColumnDictionaryEntry[]
  /** Optional column renderer (checkbox / switch / dictionary / template / default). */
  renderer?: ColumnRender
  /** When provided, boolean checkbox/switch cells become editable. */
  onToggle?: (next: boolean) => void
  toggleDisabled?: boolean
  /** Inline style for a matching conditional-color text rule. */
  colorStyle?: React.CSSProperties
  /** Precomputed previewability from the table to avoid formatting twice. */
  previewable?: boolean
  /** Hover subquery renderer target. */
  subquery?: ColumnSubqueryConfig
  connectionId?: string
  database?: string
}

function SubqueryValue({
  value,
  text,
  connectionId,
  database,
  config,
  colorStyle,
  expandable,
}: {
  value: unknown
  text: string
  connectionId: string
  database: string
  config: ColumnSubqueryConfig
  colorStyle?: React.CSSProperties
  expandable?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [documents, setDocuments] = React.useState<MongoDocument[] | null>(null)
  const [total, setTotal] = React.useState(0)
  const [page, setPage] = React.useState(0)
  const [filterText, setFilterText] = React.useState("")
  const [appliedFilter, setAppliedFilter] = React.useState<Record<string, unknown> | null>(null)
  const [filterError, setFilterError] = React.useState(false)
  const [error, setError] = React.useState("")
  const openTimerRef = React.useRef<number | null>(null)
  const closeTimerRef = React.useRef<number | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const requestSeqRef = React.useRef(0)
  const resultColumns = React.useMemo(() => collectColumns(documents ?? []), [documents])

  const clearTimers = React.useCallback(() => {
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current)
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    openTimerRef.current = null
    closeTimerRef.current = null
  }, [])

  const cancelClose = React.useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const run = React.useCallback(
    (nextPage: number, filter: Record<string, unknown> | null) => {
      const seq = ++requestSeqRef.current
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setLoading(true)
      setError("")
      void querySubquery(connectionId, database, config, value, {
        page: nextPage,
        filter,
        signal: controller.signal,
      })
        .then((result) => {
          if (seq !== requestSeqRef.current) return
          setDocuments(result.documents)
          setTotal(result.total)
          setLoading(false)
        })
        .catch((err) => {
          if (seq !== requestSeqRef.current) return
          setLoading(false)
          setError(err instanceof Error ? err.message : t("subquery.error"))
        })
    },
    [config, connectionId, database, t, value],
  )

  React.useEffect(() => {
    clearTimers()
    requestSeqRef.current += 1
    abortRef.current?.abort()
    setOpen(false)
    setLoading(false)
    setDocuments(null)
    setTotal(0)
    setPage(0)
    setFilterText("")
    setAppliedFilter(null)
    setFilterError(false)
    setError("")
  }, [clearTimers, config, connectionId, database, value])

  React.useEffect(() => () => {
    clearTimers()
    requestSeqRef.current += 1
    abortRef.current?.abort()
  }, [clearTimers])

  const closeNow = React.useCallback(() => {
    clearTimers()
    setOpen(false)
    requestSeqRef.current += 1
    abortRef.current?.abort()
  }, [clearTimers])

  const openNow = () => {
    clearTimers()
    setOpen(true)
    run(page, appliedFilter)
  }

  const scheduleOpen = () => {
    cancelClose()
    if (open) return
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current)
    openTimerRef.current = window.setTimeout(openNow, 120)
  }

  const scheduleClose = () => {
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current)
    cancelClose()
    closeTimerRef.current = window.setTimeout(closeNow, 150)
  }

  const applyFilter = () => {
    const parsed = parseSubqueryFilter(filterText)
    if (parsed.invalid) {
      setFilterError(true)
      return
    }
    setFilterError(false)
    setAppliedFilter(parsed.filter)
    setPage(0)
    run(0, parsed.filter)
  }

  const goPage = (nextPage: number) => {
    setPage(nextPage)
    run(nextPage, appliedFilter)
  }

  const totalPages = Math.max(1, Math.ceil(total / config.limit))

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : closeNow())}>
      <PopoverAnchor asChild>
        <span
          data-cell-value
          data-subquery-trigger
          tabIndex={0}
          title={t("subquery.hoverHint")}
          style={colorStyle}
          className={cn(
            "block max-w-full cursor-help truncate text-xs underline decoration-dotted underline-offset-2",
            expandable && "hover:decoration-solid",
          )}
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
          onFocus={openNow}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              if (open) closeNow()
              else openNow()
            }
          }}
        >
          {text}
        </span>
      </PopoverAnchor>
      <PopoverContent
        data-testid="subquery-popover"
        align="start"
        side="bottom"
        sideOffset={8}
        collisionPadding={16}
        className="w-[44rem] max-w-[calc(100vw-2rem)] space-y-2 p-3"
        onMouseEnter={cancelClose}
        onMouseLeave={scheduleClose}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="text-muted-foreground flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate font-mono">
            {config.database || database} / {config.collection} · {config.field}
          </span>
          <span className="shrink-0">
            {loading ? t("subquery.loading") : documents ? t("subquery.matches", { count: total }) : ""}
          </span>
        </div>
        <div className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1">
            <MongoFilterEditor
              id="subquery-filter"
              value={filterText}
              onChange={setFilterText}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey) return
                event.preventDefault()
                applyFilter()
              }}
              placeholder={t("subquery.filterPlaceholder")}
              suggestions={resultColumns}
              hideTemplates
              className="[&_pre]:text-[11px] [&_textarea]:py-1 [&_textarea]:text-[11px]"
            />
          </div>
          <Button
            data-testid="subquery-apply-filter"
            variant="outline"
            size="sm"
            className="h-9 shrink-0 px-2 text-[11px]"
            onClick={applyFilter}
            disabled={loading}
          >
            {t("subquery.applyFilter")}
          </Button>
        </div>
        {filterError ? (
          <p className="text-destructive text-[11px]">{t("subquery.invalidFilter")}</p>
        ) : null}
        {error ? (
          <p className="text-destructive text-[11px] break-words">
            {t("subquery.error")}: {error}
          </p>
        ) : documents && documents.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("subquery.empty")}</p>
        ) : documents ? (
          <div
            data-testid="subquery-table"
            className="scrollbar-thin h-44 overflow-auto rounded border"
          >
            <Table className="w-max min-w-full text-[11px]">
              <TableHeader className="bg-background sticky top-0 z-10">
                <TableRow className="hover:bg-transparent">
                  {resultColumns.map((column) => (
                    <TableHead key={column} className="h-7 px-2 font-mono text-[10px]">
                      {column}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map((doc, index) => (
                  <TableRow key={index}>
                    {resultColumns.map((column) => (
                      <TableCell key={column} className="max-w-[220px] truncate p-1.5">
                        <CellValue value={doc[column]} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : loading ? (
          <p className="text-muted-foreground text-xs">{t("subquery.loading")}</p>
        ) : null}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span data-testid="subquery-page">
            {t("subquery.page", { page: page + 1, pages: totalPages })}
          </span>
          <div className="flex gap-1">
            <Button
              data-testid="subquery-prev"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={page <= 0 || loading}
              onClick={() => goPage(page - 1)}
            >
              {t("subquery.prev")}
            </Button>
            <Button
              data-testid="subquery-next"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={page + 1 >= totalPages || loading}
              onClick={() => goPage(page + 1)}
            >
              {t("subquery.next")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** A single BSON value rendered as a type-colored, truncated monospace cell. */
export function CellValue({
  value,
  onExpand,
  dictionary,
  renderer = "default",
  onToggle,
  toggleDisabled = false,
  colorStyle,
  previewable: previewableProp,
  subquery,
  connectionId,
  database,
}: CellValueProps) {
  const { t, locale } = useI18n()
  const timeZone = useDateTimeZone()
  const type = React.useMemo(() => valueType(value), [value])
  const text = React.useMemo(() => formatValue(value), [value])
  const display =
    text.length > CELL_PREVIEW_LENGTH ? `${text.slice(0, CELL_PREVIEW_LENGTH)}…` : text
  const previewable =
    previewableProp ??
    (text.length > CELL_PREVIEW_LENGTH || text.includes("\n") || type === "object")
  const expandable = Boolean(onExpand) && previewable
  const handleExpand = onExpand
    ? (event: React.MouseEvent<HTMLSpanElement>) => {
        // A shorter value can still be clipped by a narrow column.
        if (!previewable && !cellValueOverflows(event.currentTarget)) {
          return
        }
        event.stopPropagation()
        onExpand()
      }
    : undefined
  const linkHref = renderer === "link" ? safeLinkHref(value) : null
  const imageSrc = renderer === "image" ? safeImageSrc(value) : null
  const [imageFailed, setImageFailed] = React.useState(false)
  React.useEffect(() => setImageFailed(false), [imageSrc, value])
  const html = React.useMemo(
    () => (renderer === "html" && typeof value === "string" ? sanitizeHtml(value) : ""),
    [renderer, value],
  )
  const qr = React.useMemo(
    () =>
      renderer === "qrcode" && value !== null && value !== undefined
        ? qrCodeData(text)
        : null,
    [renderer, text, value],
  )
  const [qrOpen, setQrOpen] = React.useState(false)
  const qrCloseTimerRef = React.useRef<number | null>(null)
  const cancelQrClose = React.useCallback(() => {
    if (qrCloseTimerRef.current !== null) {
      window.clearTimeout(qrCloseTimerRef.current)
      qrCloseTimerRef.current = null
    }
  }, [])
  const openQr = React.useCallback(() => {
    cancelQrClose()
    setQrOpen(true)
  }, [cancelQrClose])
  const scheduleQrClose = React.useCallback(() => {
    cancelQrClose()
    qrCloseTimerRef.current = window.setTimeout(() => {
      qrCloseTimerRef.current = null
      setQrOpen(false)
    }, 120)
  }, [cancelQrClose])
  React.useEffect(() => () => cancelQrClose(), [cancelQrClose])
  React.useEffect(() => {
    setQrOpen(false)
  }, [value, renderer])
  if (renderer === "subquery" && subquery && connectionId && value !== undefined) {
    return (
      <SubqueryValue
        value={value}
        text={text}
        connectionId={connectionId}
        database={database ?? ""}
        config={subquery}
        colorStyle={colorStyle}
        expandable={expandable}
      />
    )
  }
  if (renderer === "date") {
    const formatted = formatDateValue(value, locale, timeZone)
    if (formatted) {
      return (
        <span
          data-cell-value
          className={cn(
            "block max-w-full truncate text-xs tabular-nums",
            expandable &&
              "cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-2",
          )}
          style={colorStyle}
          title={text}
          onClick={handleExpand}
        >
          {formatted}
        </span>
      )
    }
  }
  if (renderer === "duration") {
    const formatted = formatDurationValue(value)
    if (formatted) {
      return (
        <span
          data-cell-value
          className={cn(
            "block max-w-full truncate text-xs tabular-nums",
            expandable &&
              "cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-2",
          )}
          style={colorStyle}
          title={text}
          onClick={handleExpand}
        >
          {formatted}
        </span>
      )
    }
  }
  if ((renderer === "checkbox" || renderer === "switch") && typeof value === "boolean") {
    const interactive = Boolean(onToggle) && !toggleDisabled
    const control =
      renderer === "switch" ? (
        <Switch
          checked={value}
          disabled={!interactive}
          onCheckedChange={(checked) => onToggle?.(checked)}
          aria-label={t("docs.toggleValue")}
        />
      ) : (
        <Checkbox
          checked={value}
          disabled={!interactive}
          onCheckedChange={(checked) => onToggle?.(checked === true)}
          aria-label={t("docs.toggleValue")}
        />
      )
    return (
      <span
        data-cell-value
        className="inline-flex items-center"
        style={colorStyle}
        title={text}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {control}
      </span>
    )
  }
  if (renderer === "link" && linkHref) {
    return (
      <a
        data-cell-value
        href={linkHref}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="text-primary block max-w-full truncate text-xs underline underline-offset-2 hover:decoration-dotted"
        style={colorStyle}
        title={text}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          if (onExpand) {
            event.preventDefault()
            onExpand()
          }
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {display}
      </a>
    )
  }
  if (renderer === "image" && imageSrc && !imageFailed) {
    return (
      <span
        data-cell-value
        className="inline-flex max-w-full items-center"
        style={colorStyle}
        title={text}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onExpand?.()
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <img
          src={imageSrc}
          alt={text}
          loading="lazy"
          className="h-9 max-w-[160px] rounded object-contain"
          onError={() => setImageFailed(true)}
        />
      </span>
    )
  }
  if (renderer === "html" && html) {
    return (
      <span
        data-cell-value
        className="block max-w-full truncate text-xs [&_a]:text-primary [&_a]:underline [&_img]:inline-block [&_img]:max-h-4 [&_img]:max-w-24 [&_img]:align-middle"
        style={colorStyle}
        title={text}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) {
            event.stopPropagation()
            return
          }
          if (onExpand) {
            event.stopPropagation()
            onExpand()
          }
        }}
        onDoubleClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) event.stopPropagation()
        }}
      >
        <span dangerouslySetInnerHTML={{ __html: html }} />
      </span>
    )
  }
  if (renderer === "qrcode" && !qr && value !== null && value !== undefined) {
    return (
      <span
        data-cell-value
        className={cn(
          "block max-w-full truncate font-mono text-xs",
          classForType(type),
          expandable &&
            "cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-2",
        )}
        style={colorStyle}
        title={t("docs.render.qrcodeUnavailable")}
        onClick={handleExpand}
      >
        {display}
      </span>
    )
  }
  if (renderer === "qrcode" && qr) {
    const quiet = 4
    const extent = qr.size + quiet * 2
    const qrSvg = (className: string) => (
      <svg
        viewBox={`${-quiet} ${-quiet} ${extent} ${extent}`}
        className={className}
        role="img"
        aria-label={t("docs.render.qrcode")}
        shapeRendering="crispEdges"
      >
        <rect x={-quiet} y={-quiet} width={extent} height={extent} fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
    )
    return (
      <Popover
        open={qrOpen}
        onOpenChange={(next) => {
          if (!next) setQrOpen(false)
        }}
      >
        <PopoverAnchor asChild>
          <button
            type="button"
            data-cell-value
            data-qr-trigger
            className="text-primary border-border/70 bg-background hover:bg-accent focus-visible:ring-ring inline-flex size-8 items-center justify-center rounded border transition-colors focus-visible:ring-2 focus-visible:outline-none"
            style={colorStyle}
            title={text}
            aria-label={t("docs.render.qrcode")}
            onMouseEnter={openQr}
            onMouseLeave={scheduleQrClose}
            onFocus={openQr}
            onBlur={scheduleQrClose}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              setQrOpen(false)
              onExpand?.()
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <QrCode className="size-4" />
          </button>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          side="right"
          sideOffset={8}
          className="w-auto p-3"
          onMouseEnter={cancelQrClose}
          onMouseLeave={scheduleQrClose}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              className="rounded bg-white focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
              onClick={() => {
                setQrOpen(false)
                onExpand?.()
              }}
              aria-label={t("docs.render.qrcode")}
            >
              {qrSvg("size-52 rounded bg-white")}
            </button>
            <span className="text-muted-foreground max-w-56 truncate font-mono text-[11px]">
              {text}
            </span>
          </div>
        </PopoverContent>
      </Popover>
    )
  }
  const mapped = findDictionaryEntry(dictionary, value)
  if (mapped) {
    return (
      <span
        data-cell-value
        className={cn(
          "bg-muted/70 inline-flex max-w-full items-center truncate rounded px-1.5 py-0.5 text-xs font-medium",
          expandable &&
            "cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-2",
        )}
        title={`${mapped.label} · ${text}`}
        onClick={handleExpand}
      >
        {mapped.label}
      </span>
    )
  }
  if (value === null || value === undefined) {
    return (
      <span className="text-muted-foreground font-mono text-xs italic" style={colorStyle}>
        null
      </span>
    )
  }
  return (
    <span
      data-cell-value
      className={cn(
        "block max-w-full truncate font-mono text-xs",
        classForType(type),
        expandable &&
          "cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-2",
      )}
      style={colorStyle}
      title={expandable ? t("docs.viewFullValueHint") : text}
      onClick={handleExpand}
    >
      {display}
    </span>
  )
}

interface InlineCellEditorProps {
  value: unknown
  busy: boolean
  onSave: (value: unknown) => Promise<boolean>
  onCancel: () => void
}

/**
 * In-place editor for a table cell. Enter or blur saves, Escape cancels.
 * Single-line strings are edited as plain text and keep their type; other
 * values are edited as JSON so BSON types round-trip.
 */
export function InlineCellEditor({ value, busy, onSave, onCancel }: InlineCellEditorProps) {
  const { t } = useI18n()
  const [draft, setDraft] = React.useState(() => inlineDraft(value))
  const [error, setError] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const committingRef = React.useRef(false)
  const cancelledRef = React.useRef(false)

  React.useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])

  const commit = React.useCallback(async () => {
    if (busy || committingRef.current || cancelledRef.current) return
    committingRef.current = true
    try {
      const parsed = parseInlineDraft(draft, value)
      if (!parsed.ok) {
        setError(t("docs.inlineInvalid"))
        inputRef.current?.focus()
        return
      }
      setError(null)
      const saved = await onSave(parsed.value)
      if (!saved) inputRef.current?.focus()
    } finally {
      committingRef.current = false
    }
  }, [busy, draft, onSave, t, value])

  return (
    <div
      className="min-w-0"
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <Input
        ref={inputRef}
        value={draft}
        disabled={busy}
        spellCheck={false}
        autoComplete="off"
        aria-label={t("docs.editValue")}
        aria-invalid={error !== null}
        title={t("docs.inlineEditHint")}
        onChange={(event) => {
          setDraft(event.target.value)
          if (error) setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            void commit()
          } else if (event.key === "Escape") {
            event.preventDefault()
            cancelledRef.current = true
            onCancel()
          }
        }}
        onBlur={() => void commit()}
        className={cn(
          "h-7 min-w-0 px-1.5 py-0 font-mono text-xs",
          error ? "border-destructive focus-visible:ring-destructive/30" : "",
        )}
      />
      {error ? <p className="text-destructive mt-0.5 text-[10px]">{error}</p> : null}
    </div>
  )
}

interface CellContextMenuProps {
  x: number
  y: number
  column: string
  value: unknown
  document: MongoDocument
  /** Collection name used by the copy-as-insert snippet. */
  collection: string
  /** Selected documents when the right-clicked row belongs to a multi-selection. */
  selectedDocuments?: MongoDocument[]
  onCopy: (text: string) => void
  onEdit?: () => void
  /** Hide this column from the table (restore from the columns picker). */
  onHide?: () => void
  /** Apply a filter derived from this cell; `only` replaces the filter. */
  onQuery?: (condition: Record<string, unknown>, mode: "add" | "only") => void
}

/** Right-click menu for a table cell: filter, hide, copy, edit. */
export function CellContextMenu({
  x,
  y,
  column,
  value,
  document,
  collection,
  selectedDocuments,
  onCopy,
  onEdit,
  onHide,
  onQuery,
}: CellContextMenuProps) {
  const { t } = useI18n()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const [position, setPosition] = React.useState({ top: y, left: x })

  // Keep the menu inside the viewport when the user right-clicks near an edge.
  React.useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const margin = 8
    const rect = menu.getBoundingClientRect()
    setPosition({
      top: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
      left: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
    })
  }, [column, value, x, y])

  const item =
    "hover:bg-accent/50 flex w-full items-center rounded px-2 py-1.5 text-left text-sm"
  const batchDocuments =
    selectedDocuments &&
    selectedDocuments.length > 1 &&
    selectedDocuments.includes(document)
      ? selectedDocuments
      : []

  return (
    <div
      ref={menuRef}
      data-cell-menu
      style={{ top: position.top, left: position.left }}
      className="bg-popover text-popover-foreground fixed z-50 min-w-56 max-w-80 rounded-md border p-1 shadow-md"
    >
      {batchDocuments.length > 1 ? (
        <>
          <div className="text-muted-foreground px-2 py-1 text-[11px] font-medium">
            {t("docs.batchActions", { count: batchDocuments.length })}
          </div>
          <button
            type="button"
            onClick={() => onCopy(toInsertManyJS(collection, batchDocuments))}
            className={item}
          >
            {t("docs.copySelectedInsertMany")}
          </button>
          <button
            type="button"
            onClick={() =>
              onCopy(prettyJSON(batchDocuments.filter((doc) => "_id" in doc).map((doc) => doc._id)))
            }
            className={item}
          >
            {t("docs.copySelectedIds")}
          </button>
          <button
            type="button"
            onClick={() => onCopy(prettyJSON(batchDocuments.map((doc) => doc[column])))}
            className={item}
          >
            {t("docs.copySelectedColumn")}
          </button>
          <div className="bg-border -mx-1 my-1 h-px" />
        </>
      ) : null}
      {onQuery ? (
        <>
          <button
            type="button"
            onClick={() => onQuery(filterByValue(column, value), "add")}
            className={item}
          >
            {t("docs.filterByValue")}
          </button>
          <button
            type="button"
            onClick={() => onQuery(filterByValue(column, value), "only")}
            className={item}
          >
            {t("docs.onlyThisValue")}
          </button>
          <button
            type="button"
            onClick={() => onQuery(excludeValue(column, value), "add")}
            className={item}
          >
            {t("docs.excludeThisValue")}
          </button>
          <button
            type="button"
            onClick={() => onQuery(filterByField(column), "add")}
            className={item}
          >
            {t("docs.filterByField")}
          </button>
        </>
      ) : null}
      {onHide ? (
        <button type="button" onClick={onHide} className={item}>
          {t("docs.hideColumn")}
        </button>
      ) : null}
      {onQuery || onHide ? <div className="bg-border -mx-1 my-1 h-px" /> : null}
      {onEdit ? (
        <>
          <button type="button" onClick={onEdit} className={item}>
            {t("docs.editValue")}
          </button>
          <div className="bg-border -mx-1 my-1 h-px" />
        </>
      ) : null}
      <button type="button" onClick={() => onCopy(formatValue(value))} className={item}>
        {t("docs.copyValue")}
      </button>
      <button
        type="button"
        onClick={() => onCopy(JSON.stringify(value, null, 2))}
        className={item}
      >
        {t("docs.copyValueJson")}
      </button>
      <button type="button" onClick={() => onCopy(column)} className={item}>
        {t("docs.copyField")}
      </button>
      <div className="bg-border -mx-1 my-1 h-px" />
      {"_id" in document ? (
        <button type="button" onClick={() => onCopy(prettyJSON(document._id))} className={item}>
          {t("docs.copyId")}
        </button>
      ) : null}
      <button type="button" onClick={() => onCopy(prettyJSON(document))} className={item}>
        {t("docs.copyDocument")}
      </button>
      <button
        type="button"
        onClick={() => onCopy(toInsertJS(collection, document))}
        className={item}
      >
        {t("docs.copyAsInsert")}
      </button>
      <div className="bg-border -mx-1 my-1 h-px" />
      <button
        type="button"
        onClick={() => onCopy(prettyJSON({ $set: { [column]: value } }))}
        className={item}
      >
        {t("docs.copyAsSet")}
      </button>
    </div>
  )
}
