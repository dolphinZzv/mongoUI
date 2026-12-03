/** Clone the rendered SVG with inline presentation attributes for export. */
export function inlineSVG(source: SVGSVGElement, width: number, height: number): SVGSVGElement {
  const clone = source.cloneNode(true) as SVGSVGElement
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  clone.setAttribute("width", String(width))
  clone.setAttribute("height", String(height))
  const sourceNodes = [source, ...Array.from(source.querySelectorAll("*"))]
  const cloneNodes = [clone, ...Array.from(clone.querySelectorAll("*"))]
  sourceNodes.forEach((node, index) => {
    const target = cloneNodes[index] as SVGElement | undefined
    if (!target) return
    const style = window.getComputedStyle(node)
    if (style.fill && style.fill !== "none") target.setAttribute("fill", style.fill)
    if (style.stroke && style.stroke !== "none") target.setAttribute("stroke", style.stroke)
    if (node instanceof SVGTextElement) {
      target.setAttribute("font-family", style.fontFamily)
      target.setAttribute("font-size", style.fontSize)
    }
    target.removeAttribute("class")
  })
  return clone
}
