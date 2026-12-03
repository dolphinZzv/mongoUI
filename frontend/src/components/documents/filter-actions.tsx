import * as React from "react"

export interface FilterActions {
  /** Format the draft filter (and, when wired, the applied sort/projection). */
  format: () => void
  /** Clear the draft and apply the match-all filter. */
  clear: () => void
}

const FilterActionsContext = React.createContext<FilterActions | null>(null)

export function FilterActionsProvider({
  value,
  children,
}: {
  value: FilterActions
  children: React.ReactNode
}) {
  return <FilterActionsContext.Provider value={value}>{children}</FilterActionsContext.Provider>
}

/** Actions from the enclosing documents toolbar, or null outside it. */
export function useFilterActions(): FilterActions | null {
  return React.useContext(FilterActionsContext)
}
