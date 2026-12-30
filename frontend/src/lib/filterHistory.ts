/**
 * Pure state machine for ArrowUp/ArrowDown MQL history recall.
 *
 * `history` is newest-first (matching recent queries storage). `index === null`
 * means the user is editing their draft; pressing up stashes that draft and
 * enters history. Pressing down past the newest entry restores the stash.
 */
export interface FilterHistoryCursor {
  index: number | null
  stash: string
}

export interface FilterHistoryConditions {
  hasSelection: boolean
  onFirstLine: boolean
  onLastLine: boolean
  completionOpen: boolean
}

export interface FilterHistoryResult {
  handled: boolean
  value: string
  cursor: FilterHistoryCursor
}

export function navigateFilterHistory(
  history: string[],
  value: string,
  cursor: FilterHistoryCursor,
  direction: "up" | "down",
  conditions: FilterHistoryConditions,
): FilterHistoryResult {
  const unchanged: FilterHistoryResult = { handled: false, value, cursor }
  if (history.length === 0 || conditions.hasSelection) return unchanged

  if (direction === "up") {
    const canRecall =
      conditions.onFirstLine &&
      (value === "" || !conditions.completionOpen)
    if (!canRecall) return unchanged
    if (cursor.index === null) {
      return {
        handled: true,
        value: history[0],
        cursor: { index: 0, stash: value },
      }
    }
    if (cursor.index < history.length - 1) {
      const nextIndex = cursor.index + 1
      return {
        handled: true,
        value: history[nextIndex],
        cursor: { index: nextIndex, stash: cursor.stash },
      }
    }
    return { handled: true, value, cursor }
  }

  // Down only navigates history after the user has entered it with ArrowUp.
  if (!conditions.onLastLine || cursor.index === null) return unchanged
  if (cursor.index <= 0) {
    return {
      handled: true,
      value: cursor.stash,
      cursor: { index: null, stash: "" },
    }
  }
  const nextIndex = cursor.index - 1
  return {
    handled: true,
    value: history[nextIndex],
    cursor: { index: nextIndex, stash: cursor.stash },
  }
}
