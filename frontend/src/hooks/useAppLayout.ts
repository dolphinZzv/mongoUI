import * as React from "react"

import {
  storageGetBool,
  storageGetNumber,
  storageSetBool,
  storageSetNumber,
} from "@/lib/storage"

export const SIDEBAR_KEY = "mongoui-sidebar-width"
const SIDEBAR_COLLAPSED_KEY = "mongoui-sidebar-collapsed"
export const SIDEBAR_DEFAULT = 288
export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 520

const SCRIPT_OPEN_KEY = "mongoui-script-open"
const SCRIPT_WIDTH_KEY = "mongoui-script-width"
export const SCRIPT_DEFAULT = 420
export const SCRIPT_MIN = 320
export const SCRIPT_MAX = 760

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches,
  )
  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)")
    const onChange = () => setIsDesktop(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return isDesktop
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/** Sidebar/script-panel layout state persisted through the storage helper. */
export function useAppLayout(hasCollectionSelection: boolean) {
  const isDesktop = useIsDesktop()
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(() =>
    storageGetBool(SIDEBAR_COLLAPSED_KEY),
  )
  const [sidebarWidth, setSidebarWidth] = React.useState(() => {
    const raw = storageGetNumber(SIDEBAR_KEY, SIDEBAR_DEFAULT)
    return raw >= SIDEBAR_MIN && raw <= SIDEBAR_MAX ? raw : SIDEBAR_DEFAULT
  })
  const sidebarRef = React.useRef<HTMLDivElement>(null)
  const [scriptOpen, setScriptOpen] = React.useState(() => storageGetBool(SCRIPT_OPEN_KEY))
  const [scriptWidth, setScriptWidth] = React.useState(() => {
    const raw = storageGetNumber(SCRIPT_WIDTH_KEY, SCRIPT_DEFAULT)
    return raw >= SCRIPT_MIN && raw <= SCRIPT_MAX ? raw : SCRIPT_DEFAULT
  })

  React.useEffect(() => storageSetBool(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed), [sidebarCollapsed])
  React.useEffect(() => storageSetNumber(SIDEBAR_KEY, sidebarWidth), [sidebarWidth])
  React.useEffect(() => storageSetBool(SCRIPT_OPEN_KEY, scriptOpen), [scriptOpen])
  React.useEffect(() => storageSetNumber(SCRIPT_WIDTH_KEY, scriptWidth), [scriptWidth])

  // The script console is bound to a collection; close it when there is none.
  React.useEffect(() => {
    if (!hasCollectionSelection) setScriptOpen(false)
  }, [hasCollectionSelection])

  const toggleSidebar = () => {
    if (isDesktop) setSidebarCollapsed((prev) => !prev)
    else setSidebarOpen((prev) => !prev)
  }

  const clampSidebarWidth = (value: number) =>
    clamp(value, SIDEBAR_MIN, SIDEBAR_MAX)
  const clampScriptWidth = (value: number) =>
    clamp(value, SCRIPT_MIN, SCRIPT_MAX)

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault()
    const onMove = (e: MouseEvent) => {
      const left = sidebarRef.current?.getBoundingClientRect().left ?? 0
      setSidebarWidth(clamp(e.clientX - left, SIDEBAR_MIN, SIDEBAR_MAX))
    }
    const onUp = () => {
      document.removeEventListener("mousemove", onMove)
      document.removeEventListener("mouseup", onUp)
      document.body.style.userSelect = ""
    }
    document.body.style.userSelect = "none"
    document.addEventListener("mousemove", onMove)
    document.addEventListener("mouseup", onUp)
  }

  const startScriptResize = (event: React.MouseEvent) => {
    event.preventDefault()
    const onMove = (e: MouseEvent) => {
      // The panel is anchored to the right edge, so its width is the distance
      // from the pointer to the viewport's right edge.
      setScriptWidth(clamp(window.innerWidth - e.clientX, SCRIPT_MIN, SCRIPT_MAX))
    }
    const onUp = () => {
      document.removeEventListener("mousemove", onMove)
      document.removeEventListener("mouseup", onUp)
      document.body.style.userSelect = ""
    }
    document.body.style.userSelect = "none"
    document.addEventListener("mousemove", onMove)
    document.addEventListener("mouseup", onUp)
  }

  return {
    isDesktop,
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    sidebarWidth,
    setSidebarWidth,
    sidebarRef,
    scriptOpen,
    setScriptOpen,
    scriptWidth,
    setScriptWidth,
    toggleSidebar,
    clampSidebarWidth,
    clampScriptWidth,
    startResize,
    startScriptResize,
  }
}
