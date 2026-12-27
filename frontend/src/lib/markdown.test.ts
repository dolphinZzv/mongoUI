import { describe, expect, it } from "vitest"

import { renderMarkdown } from "@/lib/markdown"

describe("renderMarkdown", () => {
  it("renders bold, inline code, links and code blocks", () => {
    const html = renderMarkdown(
      "**hello** `code` [site](https://example.com)\n\n```json\n{\"a\":1}\n```",
    )
    expect(html).toContain("<strong>hello</strong>")
    expect(html).toContain("<code>code</code>")
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain("<pre><code>")
    expect(html).toContain('<span class="text-sky-700 dark:text-sky-300">"a"</span>')
    expect(html).toContain('<span class="text-amber-600 dark:text-amber-400">1</span>')
  })

  it("highlights SQL fences and infers syntax from the active tool", () => {
    const sql = renderMarkdown("```sql\nSELECT COUNT(*) FROM orders WHERE status = 'open'\n```")
    expect(sql).toContain('class="text-violet-600 dark:text-violet-400 font-medium"')
    expect(sql).toContain("SELECT")
    const inferred = renderMarkdown("```\nSELECT * FROM users\n```", { toolName: "mongoui_sql" })
    expect(inferred).toContain('class="text-violet-600 dark:text-violet-400 font-medium"')
    const mongo = renderMarkdown('```json\n[{"$match": {"status": "open"}}]\n```', {
      toolName: "mongoui_aggregate",
    })
    expect(mongo).toContain('class="text-violet-600 dark:text-violet-400 font-medium"')
  })

  it("auto-renders QR codes for URLs in plain assistant messages", () => {
    const html = renderMarkdown("打开链接：https://example.com/qr-auto")
    expect(html).toContain('data-qr-block="true"')
    expect(html).toContain("<svg")
    expect(html).toContain("https://example.com/qr-auto")
  })

  it("renders QR fenced blocks and QR image syntax", () => {
    const fenced = renderMarkdown("```qrcode\nhttps://example.com/a\n```")
    expect(fenced).toContain('data-qr-block="true"')
    expect(fenced).toContain("<svg")
    expect(fenced).toContain('aria-label="QR code"')
    const image = renderMarkdown("![qr](https://example.com/b)")
    expect(image).toContain('data-qr="true"')
    expect(image).toContain("<svg")
  })

  it("renders lists, tables and headings", () => {
    const html = renderMarkdown(
      "## Stats\n\n| region | count |\n| --- | ---: |\n| EMEA | 1 |\n\n- one\n- two\n\n1. first\n2. second",
    )
    expect(html).toContain("<h2>Stats</h2>")
    expect(html).toContain("<table><thead><tr><th>region</th><th style=\"text-align:right\">count</th></tr></thead>")
    expect(html).toContain("<td>EMEA</td>")
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>")
    expect(html).toContain("<ol><li>first</li><li>second</li></ol>")
  })

  it("escapes raw HTML and rejects unsafe links", () => {
    const html = renderMarkdown(
      '<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com)',
    )
    expect(html).not.toContain("<script>")
    expect(html).not.toContain("javascript:")
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("bad")
    expect(html).toContain('href="https://example.com"')
  })
})
