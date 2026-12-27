import { highlightJson } from "@/lib/jsonHighlight"
import { highlightMongo } from "@/lib/mongoHighlight"
import { highlightSql } from "@/lib/sqlHighlight"

export type AgentCodeLanguage = "sql" | "mongo" | "json"

const MONGO_TOOLS = new Set([
  "mongoui_aggregate",
  "mongoui_find",
  "mongoui_count",
  "mongoui_update",
  "mongoui_insert",
  "mongoui_delete",
])

/** Maps a tool call name to the syntax used by its query/arguments. */
export function agentToolLanguage(toolName?: string): AgentCodeLanguage | null {
  const name = (toolName ?? "").trim()
  if (!name) return null
  if (name === "mongoui_sql") return "sql"
  if (MONGO_TOOLS.has(name)) return "mongo"
  return null
}

export function highlightAgentCode(text: string, language: AgentCodeLanguage): string {
  if (language === "sql") return highlightSql(text)
  if (language === "mongo") return highlightMongo(text)
  return highlightJson(text)
}

/** Highlights a markdown fenced code block, inferring the language from the tool when omitted. */
export function highlightAgentFence(
  code: string,
  language: string,
  toolName?: string,
): string | null {
  const lang = language.trim().toLowerCase()
  const toolLanguage = agentToolLanguage(toolName)
  if (lang === "sql") return highlightSql(code)
  if (lang === "json" || lang === "jsonc" || lang === "extended-json") {
    return toolLanguage === "mongo" ? highlightMongo(code) : highlightJson(code)
  }
  if (lang === "js" || lang === "javascript" || lang === "mongosh" || lang === "mongo" || lang === "mongodb") {
    return highlightMongo(code)
  }
  if (!lang) {
    if (toolLanguage === "sql") return highlightSql(code)
    if (toolLanguage === "mongo") return highlightMongo(code)
    if (/^\s*(?:select|with)\b/i.test(code)) return highlightSql(code)
    if (/^\s*[\[{]/.test(code)) return highlightMongo(code)
  }
  return null
}
