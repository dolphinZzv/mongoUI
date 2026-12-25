/** Shared guards for global keyboard shortcuts. */

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown } | null
  if (!element || typeof element !== "object") return false
  return (
    element.isContentEditable === true ||
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  )
}

export function hasOpenModal(): boolean {
  return Boolean(
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]',
    ),
  )
}

export function shouldIgnoreGlobalShortcut(
  event: KeyboardEvent,
  options: { allowEditable?: boolean; allowModal?: boolean } = {},
): boolean {
  if (event.defaultPrevented) return true
  if (!options.allowModal && hasOpenModal()) return true
  if (!options.allowEditable && isEditableTarget(event.target)) return true
  return false
}
