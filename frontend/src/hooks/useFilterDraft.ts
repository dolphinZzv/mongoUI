import * as React from "react"
import { toast } from "sonner"

import { useI18n } from "@/lib/i18n"
import { jsonObjectError } from "@/lib/jsonText"

interface UseFilterDraftOptions {
  /** The applied filter, mirrored from the query hook. */
  value: string
  /** Sort/projection errors from the query hook; filter errors are local. */
  queryError: string | null
  /** Restored draft, e.g. when returning to a collection tab. */
  initialDraft?: string
  /** localStorage scope for the unapplied MQL draft. */
  draftStorageKey?: string
  /** Report whether the draft differs from the applied filter. */
  onDirtyChange?: (dirty: boolean) => void
  onApply: (filter: string) => void
  /** Ask the configured BYOK model to repair an invalid MQL draft. */
  onFixWithAI: (query: string, error: string) => Promise<string>
}

export interface FilterDraft {
  draft: string
  setDraft: React.Dispatch<React.SetStateAction<string>>
  draftError: string | null
  /** Draft error or a sort/projection error from the query hook. */
  error: string | null
  dirty: boolean
  fixing: boolean
  apply: () => void
  format: () => void
  clear: () => void
  fixWithAI: () => Promise<void>
}

/**
 * Owns the draft MQL filter text and its local persistence, keeping typing out
 * of the documents table. The draft is applied with Run, Ctrl/Cmd+Enter or a
 * plain Enter in the editor.
 */
export function useFilterDraft({
  value,
  queryError,
  initialDraft,
  draftStorageKey,
  onDirtyChange,
  onApply,
  onFixWithAI,
}: UseFilterDraftOptions): FilterDraft {
  const { t } = useI18n()
  const [draft, setDraft] = React.useState(initialDraft ?? value)
  const lastValueRef = React.useRef(value)
  const [fixing, setFixing] = React.useState(false)

  // Only re-seed from the applied filter when it actually changes. This keeps
  // a restored draft intact when the collection tab is remounted.
  React.useEffect(() => {
    if (value === lastValueRef.current) return
    lastValueRef.current = value
    setDraft(value)
  }, [value])

  React.useEffect(() => {
    if (draftStorageKey) {
      try {
        if (draft.trim() === value.trim()) localStorage.removeItem(draftStorageKey)
        else localStorage.setItem(draftStorageKey, draft)
      } catch {
        /* storage may be unavailable */
      }
    }
    onDirtyChange?.(draft.trim() !== value.trim())
  }, [draft, value, draftStorageKey, onDirtyChange])

  const draftError = React.useMemo(() => jsonObjectError(draft), [draft])
  const error = draftError ?? queryError
  const dirty = draft.trim() !== value.trim()

  const apply = React.useCallback(() => {
    if (draftError) return
    onApply(draft)
  }, [draft, draftError, onApply])

  const format = React.useCallback(() => {
    if (draftError) return
    try {
      setDraft(JSON.stringify(JSON.parse(draft.trim() || "{}"), null, 2))
    } catch {
      /* the inline error already explains the problem */
    }
  }, [draft, draftError])

  // Clearing should also discard an unapplied draft, not just reset the filter
  // that is currently applied.
  const clear = React.useCallback(() => {
    setDraft("{}")
    onApply("{}")
  }, [onApply])

  const fixWithAI = React.useCallback(async () => {
    if (!draftError || fixing) return
    setFixing(true)
    try {
      const fixed = await onFixWithAI(draft, draftError)
      setDraft(fixed)
      toast.success(t("mql.fixApplied"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("mql.fixFailed"))
    } finally {
      setFixing(false)
    }
  }, [draft, draftError, fixing, onFixWithAI, t])

  return {
    draft,
    setDraft,
    draftError,
    error,
    dirty,
    fixing,
    apply,
    format,
    clear,
    fixWithAI,
  }
}
