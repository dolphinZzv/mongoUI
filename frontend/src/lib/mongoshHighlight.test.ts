import { describe, expect, it } from "vitest"

import { highlightMongosh } from "@/lib/mongoshHighlight"

describe("highlightMongosh", () => {
  it("highlights keywords, strings, comments, methods and escapes HTML", () => {
    const html = highlightMongosh('for (const doc of db.users.find({ name: "<x>" })) { print(doc.name) }')
    expect(html).toContain('class="text-violet-600 dark:text-violet-400 font-medium"')
    expect(html).toContain('class="text-cyan-700 dark:text-cyan-300">find</span>')
    expect(html).toContain("&lt;x&gt;")
    expect(highlightMongosh("// note\nprint(1)")).toContain("text-muted-foreground italic")
  })
})
