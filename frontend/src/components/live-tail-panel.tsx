import * as React from "react"
import { Loader2, Play, Radio, Square, Trash2, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { JsonEditor } from "@/components/json-editor"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { highlightJson } from "@/lib/jsonHighlight"
import { prettyJSON } from "@/lib/mongo"

interface LiveTailPanelProps {
  connectionId: string
  database: string
  collection: string
  initialFilter?: string
  width: number
  onResizeStart: (event: React.PointerEvent) => void
  onClose: () => void
}

interface TailEvent {
  at: string
  payload: unknown
}

/** Above this many characters highlighting is skipped (plain text instead). */
const HIGHLIGHT_LIMIT = 200_000

/** One event in the stream, pretty-printed with JSON syntax highlighting. */
const TailEventRow = React.memo(function TailEventRow({ entry }: { entry: TailEvent }) {
  const text = React.useMemo(() => prettyJSON(entry.payload), [entry.payload])
  const html = React.useMemo(() => {
    if (text.length > HIGHLIGHT_LIMIT) return null
    const trimmed = text.trimStart()
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[") && !trimmed.startsWith('"')) {
      return null
    }
    return highlightJson(text)
  }, [text])

  return (
    <div className="p-2">
      <div className="text-muted-foreground mb-1 font-mono text-[10px]">{entry.at}</div>
      <pre className="scrollbar-thin max-h-40 overflow-auto text-[11px] leading-relaxed">
        {html === null ? text : <code dangerouslySetInnerHTML={{ __html: html }} />}
      </pre>
    </div>
  )
})

/** Resizable right-hand panel streaming a collection's change events over SSE. */
export function LiveTailPanel({
  connectionId,
  database,
  collection,
  initialFilter,
  width,
  onResizeStart,
  onClose,
}: LiveTailPanelProps) {
  const { t } = useI18n()
  const [filterText, setFilterText] = React.useState(initialFilter ?? "{}")
  const [running, setRunning] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [events, setEvents] = React.useState<TailEvent[]>([])
  const sourceRef = React.useRef<EventSource | null>(null)

  const stop = React.useCallback(() => {
    sourceRef.current?.close()
    sourceRef.current = null
    setRunning(false)
  }, [])

  React.useEffect(() => () => stop(), [stop])

  const start = () => {
    let parsed: unknown
    try {
      parsed = JSON.parse(filterText.trim() || "{}")
    } catch {
      setError(t("docs.invalidJson"))
      return
    }
    stop()
    setEvents([])
    setError(null)
    const source = new EventSource(
      api.watchUrl(connectionId, database, collection, JSON.stringify(parsed)),
    )
    sourceRef.current = source
    setRunning(true)
    source.onopen = () => setError(null)
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as unknown
        setEvents((prev) => [
          { at: new Date().toLocaleTimeString(), payload },
          ...prev,
        ].slice(0, 200))
      } catch {
        /* ignore malformed frames */
      }
    }
    source.addEventListener("error", () => {
      setError(t("live.error"))
    })
  }

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        title={t("docs.dragToResize")}
        onPointerDown={onResizeStart}
        className="bg-border hover:bg-primary/40 hidden w-1 shrink-0 cursor-col-resize lg:block"
      />
      <aside
        className="bg-background absolute inset-0 z-30 flex w-full flex-col border-l lg:static lg:z-auto lg:w-[var(--live-pane-width)] lg:min-w-[320px] lg:max-w-[70%]"
        style={{ "--live-pane-width": `${width}px` } as React.CSSProperties}
      >
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <Radio className="text-primary size-4 shrink-0" />
          <span className="shrink-0 text-sm font-medium" title={t("live.desc")}>
            {t("live.title")}
          </span>
          <span
            className="text-muted-foreground min-w-0 truncate text-[11px]"
            title={`${database}.${collection}`}
          >
            {database} / {collection}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto shrink-0"
            onClick={onClose}
            title={t("common.close")}
            aria-label={t("common.close")}
          >
            <X />
          </Button>
        </div>

        <div className="shrink-0 space-y-2 border-b p-3">
          <p className="text-muted-foreground text-xs">{t("live.filter")}</p>
          <JsonEditor
            value={filterText}
            onChange={setFilterText}
            rows={2}
            className="min-h-[4rem]"
            placeholder='{ "operationType": "insert" }'
          />

          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              <Button variant="outline" size="sm" onClick={stop}>
                <Square /> {t("live.stop")}
              </Button>
            ) : (
              <Button size="sm" onClick={start}>
                <Play /> {t("live.start")}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEvents([])}
              disabled={events.length === 0}
            >
              <Trash2 /> {t("live.clear")}
            </Button>
            <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
              {running ? (
                <>
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                  {t("live.connected")}
                </>
              ) : (
                t("live.waiting")
              )}
            </span>
          </div>
          {error ? <p className="text-destructive text-xs">{error}</p> : null}
        </div>

        <div className="scrollbar-thin min-h-0 flex-1 overflow-auto">
          {events.length === 0 ? (
            <div className="text-muted-foreground flex h-32 items-center justify-center gap-2 text-xs">
              {running ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("live.waiting")}
            </div>
          ) : (
            <div className="divide-y">
              {events.map((entry, index) => (
                <TailEventRow key={`${entry.at}-${index}`} entry={entry} />
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
