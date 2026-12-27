import { describe, expect, it } from "vitest"

import { agentToolLanguage, highlightAgentCode, highlightAgentFence } from "@/lib/agentCodeHighlight"

describe("agent code highlighting", () => {
  it("maps tool names to query languages", () => {
    expect(agentToolLanguage("mongoui_sql")).toBe("sql")
    expect(agentToolLanguage("mongoui_aggregate")).toBe("mongo")
    expect(agentToolLanguage("mongoui_find")).toBe("mongo")
    expect(agentToolLanguage("mongoui_update")).toBe("mongo")
    expect(agentToolLanguage("mongoui_insert")).toBe("mongo")
    expect(agentToolLanguage("mongoui_list_connections")).toBeNull()
  })

  it("highlights SQL and MongoDB snippets", () => {
    expect(highlightAgentCode("SELECT * FROM t", "sql")).toContain(
      'class="text-violet-600 dark:text-violet-400 font-medium"',
    )
    expect(highlightAgentCode('{"$match": {"a": 1}}', "mongo")).toContain(
      'class="text-violet-600 dark:text-violet-400 font-medium"',
    )
    expect(highlightAgentFence("[{$group: {_id: '$x'}}]", "", "mongoui_aggregate")).toContain(
      "<span",
    )
    expect(highlightAgentFence("SELECT 1", "", "mongoui_sql")).toContain("<span")
  })
})
