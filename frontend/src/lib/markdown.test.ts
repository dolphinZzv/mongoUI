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
    expect(html).toContain('<pre><code>{&quot;a&quot;:1}</code></pre>')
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
