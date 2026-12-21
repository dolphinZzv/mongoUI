import { safeImageSrc, safeLinkHref } from "@/lib/columnRender"

const ALLOWED_TAGS = new Set([
  "a",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "del",
  "ins",
  "code",
  "pre",
  "mark",
  "small",
  "span",
  "div",
  "p",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "kbd",
  "sub",
  "sup",
  "blockquote",
])

const VOID_TAGS = new Set(["br", "hr", "img"])

/** Elements whose contents must be discarded, not merely unwrapped. */
const DROP_WITH_CONTENT = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "template",
  "noscript",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "video",
  "audio",
  "source",
  "canvas",
  "link",
  "meta",
  "base",
  "title",
  "head",
])

const GLOBAL_ATTRS = new Set(["title"])

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title"]),
  img: new Set(["src", "alt", "title", "width", "height"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
}

const NUMERIC_ATTR = /^\d{1,4}$/
const SIZE_ATTR = /^(?:\d{1,4}(?:\.\d{1,2})?%?)$/

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ""
    })
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ""
    })
    .replace(/&(amp|lt|gt|quot|apos|colon|tab|newline|#39);/gi, (_, name: string) => {
      switch (name.toLowerCase()) {
        case "amp":
          return "&"
        case "lt":
          return "<"
        case "gt":
          return ">"
        case "quot":
          return '"'
        case "apos":
        case "#39":
          return "'"
        case "colon":
          return ":"
        case "tab":
          return "\t"
        case "newline":
          return "\n"
        default:
          return ""
      }
    })
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function attrAllowed(tag: string, name: string): boolean {
  return Boolean(GLOBAL_ATTRS.has(name) || TAG_ATTRS[tag]?.has(name))
}

function sanitizedAttrValue(name: string, value: string): string | null {
  const decoded = decodeEntities(value)
  if (name === "href") {
    const safe = safeLinkHref(decoded)
    return safe === null ? null : safe
  }
  if (name === "src") {
    const safe = safeImageSrc(decoded)
    return safe === null ? null : safe
  }
  if (name === "width" || name === "height") {
    return SIZE_ATTR.test(decoded.trim()) ? decoded.trim() : null
  }
  if (name === "colspan" || name === "rowspan") {
    const trimmed = decoded.trim()
    return NUMERIC_ATTR.test(trimmed) && Number(trimmed) > 0 ? trimmed : null
  }
  if (name === "scope") {
    const trimmed = decoded.trim().toLowerCase()
    return ["row", "col", "rowgroup", "colgroup"].includes(trimmed) ? trimmed : null
  }
  return decoded
}

function sanitizeWithDom(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const clean = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3) continue
      if (child.nodeType !== 1) {
        child.parentNode?.removeChild(child)
        continue
      }
      const element = child as Element
      const tag = element.tagName.toLowerCase()
      if (DROP_WITH_CONTENT.has(tag)) {
        element.remove()
        continue
      }
      clean(element)
      if (!ALLOWED_TAGS.has(tag)) {
        const fragment = doc.createDocumentFragment()
        while (element.firstChild) fragment.appendChild(element.firstChild)
        element.replaceWith(fragment)
        continue
      }
      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase()
        if (!attrAllowed(tag, name)) {
          element.removeAttribute(attribute.name)
          continue
        }
        const cleaned = sanitizedAttrValue(name, attribute.value)
        if (cleaned === null) element.removeAttribute(attribute.name)
        else element.setAttribute(attribute.name, cleaned)
      }
      if (tag === "a") {
        if (!element.getAttribute("href")) {
          const fragment = doc.createDocumentFragment()
          while (element.firstChild) fragment.appendChild(element.firstChild)
          element.replaceWith(fragment)
          continue
        }
        element.setAttribute("target", "_blank")
        element.setAttribute("rel", "noopener noreferrer nofollow")
      }
      if (tag === "img") {
        if (!element.getAttribute("src")) {
          element.remove()
          continue
        }
        element.setAttribute("loading", "lazy")
      }
    }
  }
  clean(doc.body)
  return doc.body.innerHTML
}

const TAG_PATTERN = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g
const ATTR_PATTERN = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

function sanitizeWithRegex(html: string): string {
  let out = html.replace(/<!--[\s\S]*?-->/g, "")
  // Remove dangerous containers with their contents (including nested ones
  // handled by repeating until stable, within a bounded number of passes).
  const dropPattern = new RegExp(
    `<(${Array.from(DROP_WITH_CONTENT).join("|")})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`,
    "gi",
  )
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(dropPattern, "")
    if (next === out) break
    out = next
  }
  // Self-closing / unclosed dangerous tags.
  out = out.replace(
    new RegExp(`<\\/?(?:${Array.from(DROP_WITH_CONTENT).join("|")})\\b[^>]*>`, "gi"),
    "",
  )

  return out.replace(TAG_PATTERN, (match, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase()
    const closing = match.startsWith("</")
    if (!ALLOWED_TAGS.has(tag)) return ""
    if (closing) return VOID_TAGS.has(tag) ? "" : `</${tag}>`

    const attrs: string[] = []
    const seen = new Set<string>()
    let attrMatch: RegExpExecArray | null
    ATTR_PATTERN.lastIndex = 0
    while ((attrMatch = ATTR_PATTERN.exec(rawAttrs)) !== null) {
      const name = attrMatch[1].toLowerCase()
      if (seen.has(name) || !attrAllowed(tag, name)) continue
      const value = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ""
      const cleaned = sanitizedAttrValue(name, value)
      if (cleaned === null) continue
      seen.add(name)
      attrs.push(`${name}="${escapeAttr(cleaned)}"`)
    }

    if (tag === "a") {
      if (!seen.has("href")) return ""
      attrs.push('target="_blank"', 'rel="noopener noreferrer nofollow"')
    }
    if (tag === "img") {
      if (!seen.has("src")) return ""
      attrs.push('loading="lazy"')
    }
    const selfClosing = VOID_TAGS.has(tag) || /\/\s*$/.test(rawAttrs)
    return `<${tag}${attrs.length > 0 ? ` ${attrs.join(" ")}` : ""}${selfClosing && !VOID_TAGS.has(tag) ? " /" : ""}>`
  })
}

/**
 * Sanitizes untrusted HTML for the HTML cell renderer. Only formatting tags
 * and safe link/image URLs survive; scripts, event handlers and active content
 * are stripped. Uses the browser DOM when available for robust parsing.
 */
export function sanitizeHtml(html: string): string {
  if (!html) return ""
  if (typeof DOMParser !== "undefined") return sanitizeWithDom(html)
  return sanitizeWithRegex(html)
}
