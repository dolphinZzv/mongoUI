import * as React from "react"

import { DocumentsFilterBar } from "@/components/documents/documents-filter-bar"
import {
  FilterActionsProvider,
  type FilterActions,
} from "@/components/documents/filter-actions"
import { useFilterDraft } from "@/hooks/useFilterDraft"
import { shouldIgnoreGlobalShortcut } from "@/lib/keyboard"

interface DocumentsToolbarProps {
  /** The applied filter, mirrored from the query hook. */
  value: string
  onApply: (filter: string) => void
  onRefresh: () => void
  loading: boolean
  onCancel: () => void
  readOnly: boolean
  onInsert: () => void
  /** Sort/projection errors from the query hook; filter errors are local. */
  queryError: string | null
  suggestions: string[]
  /** Restored draft, e.g. when returning to a collection tab. */
  initialDraft?: string
  /** localStorage scope for the unapplied MQL draft. */
  draftStorageKey?: string
  /** Report whether the draft differs from the applied filter. */
  onDirtyChange?: (dirty: boolean) => void
  /** Ask the configured BYOK model to repair an invalid MQL draft. */
  onFixWithAI: (query: string, error: string) => Promise<string>
  /** Format the applied sort/projection together with the filter draft. */
  onFormatApplied?: () => void
  /** Recently applied filters for ArrowUp/ArrowDown recall. */
  history?: string[]
  /** Secondary tools rendered in the same wrapping row. */
  children?: React.ReactNode
}

/**
 * Query toolbar: owns the draft filter so typing does not re-render the table,
 * and provides the format/clear actions to the overflow menu via context.
 */
export function DocumentsToolbar({
  value,
  onApply,
  onRefresh,
  loading,
  onCancel,
  readOnly,
  onInsert,
  queryError,
  suggestions,
  initialDraft,
  draftStorageKey,
  onDirtyChange,
  onFixWithAI,
  onFormatApplied,
  history,
  children,
}: DocumentsToolbarProps) {
  const filterDraft = useFilterDraft({
    value,
    queryError,
    initialDraft,
    draftStorageKey,
    onDirtyChange,
    onApply,
    onFixWithAI,
  })

  const formatAll = React.useCallback(() => {
    filterDraft.format()
    onFormatApplied?.()
  }, [filterDraft.format, onFormatApplied])

  // Keep the shortcut in the toolbar so it matches the overflow-menu action.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.code !== "KeyF") return
      if (shouldIgnoreGlobalShortcut(event)) return
      event.preventDefault()
      formatAll()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [formatAll])

  const actions = React.useMemo<FilterActions>(
    () => ({ format: formatAll, clear: filterDraft.clear }),
    [filterDraft.clear, formatAll],
  )

  return (
    <FilterActionsProvider value={actions}>
      <div className="flex flex-wrap items-center gap-2">
        <DocumentsFilterBar
          draft={filterDraft.draft}
          onChange={filterDraft.setDraft}
          onApply={filterDraft.apply}
          onRefresh={onRefresh}
          loading={loading}
          onCancel={onCancel}
          readOnly={readOnly}
          onInsert={onInsert}
          suggestions={suggestions}
          error={filterDraft.error}
          draftError={filterDraft.draftError}
          fixing={filterDraft.fixing}
          onFixWithAI={() => void filterDraft.fixWithAI()}
          history={history}
        />
        {children}
      </div>
    </FilterActionsProvider>
  )
}
