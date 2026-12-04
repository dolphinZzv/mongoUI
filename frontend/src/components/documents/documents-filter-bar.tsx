import { AlertCircle, Ban, Play, Plus, RefreshCw, Sparkles } from "lucide-react"

import { MongoFilterEditor } from "@/components/mongo-filter-editor"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

interface DocumentsFilterBarProps {
  draft: string
  onChange: (value: string) => void
  onApply: () => void
  onRefresh: () => void
  loading: boolean
  onCancel: () => void
  readOnly: boolean
  onInsert: () => void
  suggestions: string[]
  /** Draft error or a sort/projection error from the query hook. */
  error: string | null
  /** Set only when the draft itself is invalid (enables AI repair). */
  draftError: string | null
  fixing: boolean
  onFixWithAI: () => void
}

/**
 * Presentational MQL editor and primary query actions. The draft state lives
 * in DocumentsToolbar so formatting/clearing can also be reached from its
 * overflow menu without an imperative bridge.
 */
export function DocumentsFilterBar({
  draft,
  onChange,
  onApply,
  onRefresh,
  loading,
  onCancel,
  readOnly,
  onInsert,
  suggestions,
  error,
  draftError,
  fixing,
  onFixWithAI,
}: DocumentsFilterBarProps) {
  const { t } = useI18n()

  return (
    <>
      <div
        className="relative min-w-[12rem] flex-1 basis-full sm:basis-auto"
        title={t("mql.entryHint")}
      >
        <MongoFilterEditor
          value={draft}
          onChange={onChange}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return
            event.preventDefault()
            onApply()
          }}
          placeholder={t("docs.filterPlaceholder")}
          suggestions={suggestions}
        />
        <span
          aria-hidden="true"
          className="text-muted-foreground bg-background/80 pointer-events-none absolute right-2 bottom-0.5 hidden rounded px-1 font-mono text-[9px] font-semibold tracking-wider sm:inline-block"
        >
          MQL
        </span>
      </div>
      {loading ? (
        <Button variant="outline" onClick={onCancel} title={t("docs.cancelQuery")}>
          <Ban /> {t("docs.cancelQuery")}
        </Button>
      ) : (
        <Button
          data-testid="documents-run"
          onClick={onApply}
          disabled={Boolean(error)}
          title={error ? `${t("docs.invalidJson")}: ${error}` : t("docs.runShortcut")}
        >
          <Play /> {t("common.run")}
        </Button>
      )}
      <Button
        variant="outline"
        size="icon"
        onClick={onRefresh}
        title={t("common.refresh")}
        aria-label={t("common.refresh")}
        data-testid="documents-refresh"
      >
        <RefreshCw className={cn(loading && "animate-spin")} />
      </Button>
      <Button
        onClick={onInsert}
        disabled={readOnly}
        title={readOnly ? t("docs.readonlyTip") : t("docs.insertTitle")}
      >
        <Plus /> {t("docs.insert")}
      </Button>

      {error ? (
        <div className="flex w-full flex-wrap items-start gap-2">
          <p className="text-destructive flex min-w-0 flex-1 items-start gap-1.5 text-xs" role="alert">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">
              {t("docs.invalidJson")}: {error}
            </span>
          </p>
          {draftError ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={onFixWithAI}
              disabled={fixing}
              title={t("mql.fixAIHint")}
              data-testid="mql-ai-fix"
            >
              {fixing ? <RefreshCw className="animate-spin" /> : <Sparkles />}
              {fixing ? t("mql.fixing") : t("mql.fixAI")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
