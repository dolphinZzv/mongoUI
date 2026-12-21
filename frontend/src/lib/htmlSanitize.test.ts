import { describe, expect, it } from "vitest"

import { sanitizeHtml } from "@/lib/htmlSanitize"

describe("sanitizeHtml", () => {
  it("keeps safe formatting and safe links/images", () => {
    const result = sanitizeHtml(
      '<b>Hi</b> <a href="https://example.com" onclick="evil()">link</a> <img src="/a.png" onerror="evil()">',
    )
    expect(result).toContain("<b>Hi</b>")
    expect(result).toContain('href="https://example.com"')
    expect(result).toContain('target="_blank"')
    expect(result).toContain('rel="noopener noreferrer nofollow"')
    expect(result).toContain('src="/a.png"')
    expect(result).not.toContain("onclick")
    expect(result).not.toContain("onerror")
  })

  it("removes scripts, event handlers and unsafe href/src schemes", () => {
    const result = sanitizeHtml(
      '<script>alert(1)</script><img src="javascript:alert(1)" onerror="x"><a href="javascript:alert(1)">bad</a>',
    )
    expect(result).not.toContain("script")
    expect(result).not.toContain("alert(1)")
    expect(result).not.toContain("onerror")
    expect(result).not.toContain("javascript:")
    expect(result).toContain("bad")
  })

  it("drops comments and dangerous embedded elements", () => {
    const result = sanitizeHtml(
      '<!-- hi --><iframe src="https://evil"></iframe><p title="ok">text</p><svg><script>x</script></svg>',
    )
    expect(result).toBe('<p title="ok">text</p>')
  })
})
