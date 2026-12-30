import { X } from "lucide-react"

import { AsyncProgress } from "@/components/async-progress"
import { useI18n } from "@/lib/i18n"

/** A compact, dismissible summary of one active query part. */
export function QueryChip({
  label,
  value,
  clearLabel,
  onClear,
}: {
  label: string
  value: string
  clearLabel: string
  onClear: () => void
}) {
  return (
    <span className="bg-muted/60 inline-flex max-w-[26rem] items-center gap-1 rounded-full border py-0.5 pr-0.5 pl-2 text-[11px]">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="truncate font-mono" title={value}>
        {value}
      </span>
      <button
        type="button"
        onClick={onClear}
        aria-label={clearLabel}
        title={clearLabel}
        className="hover:bg-background focus-visible:ring-ring rounded-full p-1 focus-visible:ring-1"
      >
        <X className="size-3" />
      </button>
    </span>
  )
}

interface DocumentsQueryStatusProps {
  filter: string
  sort: string
  projection: string
  filterActive: boolean
  sortActive: boolean
  projectionActive: boolean
  queryDirty: boolean
  loading: boolean
  onClearFilter: () => void
  onClearSort: () => void
  onClearProjection: () => void
}

/** Applied query chips, unapplied-draft hint and loading progress line. */
export function DocumentsQueryStatus({
  filter,
  sort,
  projection,
  filterActive,
  sortActive,
  projectionActive,
  queryDirty,
  loading,
  onClearFilter,
  onClearSort,
  onClearProjection,
}: DocumentsQueryStatusProps) {
  const { t } = useI18n()
  return (
    <>
      {filterActive || sortActive || projectionActive || queryDirty ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {filterActive ? (
            <QueryChip
              label={t("docs.filterChip")}
              value={filter}
              clearLabel={t("docs.clearChip", { name: t("docs.filterChip") })}
              onClear={onClearFilter}
            />
          ) : null}
          {sortActive ? (
            <QueryChip
              label={t("docs.sortChip")}
              value={sort}
              clearLabel={t("docs.clearChip", { name: t("docs.sortChip") })}
              onClear={onClearSort}
            />
          ) : null}
          {projectionActive ? (
            <QueryChip
              label={t("docs.projectionChip")}
              value={projection}
              clearLabel={t("docs.clearChip", { name: t("docs.projectionChip") })}
              onClear={onClearProjection}
            />
          ) : null}
          {queryDirty ? (
            <span
              className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300"
              title={t("docs.unappliedHint")}
            >
              {t("docs.unapplied")}
            </span>
          ) : null}
        </div>
      ) : null}
      {loading ? <AsyncProgress active label={t("docs.loading")} className="mt-2" /> : null}
    </>
  )
}
