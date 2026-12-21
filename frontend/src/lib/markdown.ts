import { safeLinkHref } from "@/lib/columnRender"

/**
 * Small, dependency-free Markdown renderer for assistant chat messages.
 *
 * All input text is HTML-escaped before tags are emitted, and link URLs go
 * through the same safe-scheme validation as the link cell renderer, so the
 * returned HTML can be safely passed to dangerouslySetInnerHTML.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function renderInline(text: string): string {
  const parts = text.split(/(`[^`\n]+`)/g)
  return parts
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`
      }
      let html = escapeHtml(part)
      html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
        const safe = safeLinkHref(url.replace(/&amp;/g, "&"))
        if (!safe) return label
        const href = escapeHtml(safe)
        return `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`
      })
      html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      html = html.replace(/__([^_]+)__/g, "<strong>$1</strong>")
      html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>")
      html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      return html
    })
    .join("")
}

function splitTableRow(line: string): string[] {
  let row = line.trim()
  if (row.startsWith("|")) row = row.slice(1)
  if (row.endsWith("|")) row = row.slice(0, -1)
  return row.split("|").map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function renderTable(lines: string[]): string {
  const header = splitTableRow(lines[0])
  const aligns = splitTableRow(lines[1]).map((cell) => {
    const left = cell.startsWith(":")
    const right = cell.endsWith(":")
    if (left && right) return "center"
    if (right) return "right"
    return "left"
  })
  const alignAttr = (index: number) =>
    aligns[index] && aligns[index] !== "left" ? ` style="text-align:${aligns[index]}"` : ""
  const rows = lines.slice(2).map(splitTableRow)
  const head = header
    .map((cell, index) => `<th${alignAttr(index)}>${renderInline(cell)}</th>`)
    .join("")
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, index) => `<td${alignAttr(index)}>${renderInline(cell)}</td>`)
          .join("")}</tr>`,
    )
    .join("")
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

const BLOCK_START = /^(#{1,4}\s|```|>\s?|\s*[-*+]\s|\s*\d+\.\s|\|)/

export function renderMarkdown(input: string): string {
  if (!input.trim()) return ""
  const lines = input.replace(/\r\n?/g, "\n").split("\n")
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = /^```([^\s`]*)\s*$/.exec(line)
    if (fence) {
      i++
      const code: string[] = []
      while (i < lines.length && !lines[i].startsWith("```")) {
        code.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`)
      continue
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      i++
      continue
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push("<hr>")
      i++
      continue
    }
    if (line.trimStart().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const tableLines = [line, lines[i + 1]]
      i += 2
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i])
        i++
      }
      out.push(renderTable(tableLines))
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""))
        i++
      }
      out.push(`<blockquote>${quote.map(renderInline).join("<br>")}</blockquote>`)
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""))
        i++
      }
      out.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`)
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""))
        i++
      }
      out.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ol>`)
      continue
    }
    const paragraph: string[] = [line]
    i++
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i])) {
      paragraph.push(lines[i])
      i++
    }
    out.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`)
  }
  return out.join("")
}
