/**
 * Lightweight SQL syntax highlighter shared by the SQL editor and the AI chat
 * code blocks/tool previews. No external highlighter dependency is added.
 */

const KEYWORDS = [
  "SELECT", "DISTINCT", "FROM", "WHERE", "GROUP", "BY", "HAVING", "ORDER",
  "ASC", "DESC", "LIMIT", "OFFSET", "AND", "OR", "NOT", "IN", "LIKE", "IS",
  "NULL", "TRUE", "FALSE", "AS", "JOIN", "INNER", "LEFT", "OUTER", "ON",
]

const FUNCTIONS = ["COUNT", "SUM", "AVG", "MIN", "MAX"]

const KEYWORD_SET = new Set(KEYWORDS)
const FUNCTION_SET = new Set(FUNCTIONS)

const CLS = {
  keyword: "text-violet-600 dark:text-violet-400 font-medium",
  function: "text-amber-600 dark:text-amber-400",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-sky-600 dark:text-sky-400",
  comment: "text-muted-foreground italic",
  operator: "text-rose-600 dark:text-rose-400",
  ident: "text-cyan-700 dark:text-cyan-300",
  punct: "text-muted-foreground",
}

interface Token {
  text: string
  cls: string
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r"
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9"
}

function isIdentStart(c: string): boolean {
  return /[A-Za-z_$]/.test(c)
}

function isIdentPart(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c)
}

function tokenize(sql: string): Token[] {
  const tokens: Token[] = []
  const n = sql.length
  let i = 0

  const push = (text: string, cls: string) => tokens.push({ text, cls })

  while (i < n) {
    const c = sql[i]

    if (isSpace(c)) {
      let j = i
      while (j < n && isSpace(sql[j])) j++
      push(sql.slice(i, j), "")
      i = j
      continue
    }

    if (c === "-" && sql[i + 1] === "-") {
      let j = i
      while (j < n && sql[j] !== "\n") j++
      push(sql.slice(i, j), CLS.comment)
      i = j
      continue
    }

    if (c === "/" && sql[i + 1] === "*") {
      let j = i + 2
      while (j < n && !(sql[j] === "*" && sql[j + 1] === "/")) j++
      j = Math.min(n, j + 2)
      push(sql.slice(i, j), CLS.comment)
      i = j
      continue
    }

    if (c === "'" || c === '"') {
      let j = i + 1
      while (j < n) {
        if (sql[j] === "\\") {
          j += 2
          continue
        }
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2
            continue
          }
          j++
          break
        }
        j++
      }
      push(sql.slice(i, j), CLS.string)
      i = j
      continue
    }

    if (c === "`") {
      let j = i + 1
      while (j < n && sql[j] !== "`") j++
      j = Math.min(n, j + 1)
      push(sql.slice(i, j), CLS.ident)
      i = j
      continue
    }

    if (isDigit(c) || (c === "." && isDigit(sql[i + 1] ?? ""))) {
      let j = i
      while (j < n && (isDigit(sql[j]) || sql[j] === ".")) j++
      if (sql[j] === "e" || sql[j] === "E") {
        j++
        if (sql[j] === "+" || sql[j] === "-") j++
        while (j < n && isDigit(sql[j])) j++
      }
      push(sql.slice(i, j), CLS.number)
      i = j
      continue
    }

    if (isIdentStart(c)) {
      let j = i
      while (j < n && isIdentPart(sql[j])) j++
      const word = sql.slice(i, j)
      const upper = word.toUpperCase()
      let k = j
      while (k < n && isSpace(sql[k])) k++
      if (FUNCTION_SET.has(upper)) {
        push(word, CLS.function)
      } else if (KEYWORD_SET.has(upper)) {
        push(word, CLS.keyword)
      } else if (sql[k] === "(") {
        push(word, CLS.function)
      } else {
        push(word, CLS.ident)
      }
      i = j
      continue
    }

    if ("=<>!".includes(c)) {
      let j = i + 1
      if ("=<>".includes(sql[j] ?? "")) j++
      push(sql.slice(i, j), CLS.operator)
      i = j
      continue
    }

    push(c, CLS.punct)
    i++
  }

  return tokens
}

/** Renders SQL to highlighted HTML. */
export function highlightSql(sql: string): string {
  return tokenize(sql)
    .map((token) =>
      token.cls ? `<span class="${token.cls}">${escapeHtml(token.text)}</span>` : escapeHtml(token.text),
    )
    .join("")
}
