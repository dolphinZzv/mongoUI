import * as React from "react"

/** Returns a ref and whether the element has entered the viewport (once). */
export function useInView<T extends Element>(rootMargin = "300px") {
  const ref = React.useRef<T>(null)
  const [inView, setInView] = React.useState(false)
  const [visible, setVisible] = React.useState(false)

  React.useEffect(() => {
    const element = ref.current
    if (!element) return
    if (typeof IntersectionObserver === "undefined") {
      setInView(true)
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = entries.some((entry) => entry.isIntersecting)
        setVisible(intersecting)
        if (intersecting) setInView(true)
      },
      { rootMargin },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [rootMargin])

  return { ref, inView, visible }
}
