import * as React from "react"

import { POSITION_KEY, loadPosition, type DockPosition } from "@/lib/agentChatStorage"

/** Draggable floating dock position with localStorage persistence and clamping. */
export function useAgentDockDrag(open: boolean) {
  const [position, setPosition] = React.useState<DockPosition | null>(loadPosition)
  const dockRef = React.useRef<HTMLDivElement>(null)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    try {
      if (position) localStorage.setItem(POSITION_KEY, JSON.stringify(position))
      else localStorage.removeItem(POSITION_KEY)
    } catch {
      /* storage may be unavailable */
    }
  }, [position])

  React.useEffect(() => () => dragCleanupRef.current?.(), [])

  React.useLayoutEffect(() => {
    if (!position) return
    const dock = dockRef.current
    if (!dock) return
    const clamp = (prev: DockPosition | null) => {
      if (!prev) return prev
      const maxX = Math.max(8, window.innerWidth - dock.offsetWidth - 8)
      const maxY = Math.max(8, window.innerHeight - dock.offsetHeight - 8)
      const x = Math.min(Math.max(8, prev.x), maxX)
      const y = Math.min(Math.max(8, prev.y), maxY)
      return x === prev.x && y === prev.y ? prev : { x, y }
    }
    setPosition(clamp)
  }, [open, position])

  React.useEffect(() => {
    const onResize = () => {
      const dock = dockRef.current
      if (!dock) return
      setPosition((prev) => {
        if (!prev) return prev
        const maxX = Math.max(8, window.innerWidth - dock.offsetWidth - 8)
        const maxY = Math.max(8, window.innerHeight - dock.offsetHeight - 8)
        const x = Math.min(Math.max(8, prev.x), maxX)
        const y = Math.min(Math.max(8, prev.y), maxY)
        return x === prev.x && y === prev.y ? prev : { x, y }
      })
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const dock = dockRef.current
    if (!dock) return
    event.preventDefault()
    event.stopPropagation()
    const rect = dock.getBoundingClientRect()
    const offsetX = event.clientX - rect.left
    const offsetY = event.clientY - rect.top
    const move = (moveEvent: PointerEvent) => {
      const width = dock.offsetWidth
      const height = dock.offsetHeight
      const maxX = Math.max(8, window.innerWidth - width - 8)
      const maxY = Math.max(8, window.innerHeight - height - 8)
      setPosition({
        x: Math.min(Math.max(8, moveEvent.clientX - offsetX), maxX),
        y: Math.min(Math.max(8, moveEvent.clientY - offsetY), maxY),
      })
    }
    const stop = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      window.removeEventListener("pointercancel", stop)
      if (dragCleanupRef.current === stop) dragCleanupRef.current = null
    }
    dragCleanupRef.current?.()
    dragCleanupRef.current = stop
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    window.addEventListener("pointercancel", stop)
  }

  const resetPosition = () => setPosition(null)

  return { position, dockRef, startDrag, resetPosition }
}
