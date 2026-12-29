/** Lightweight mongosh/JavaScript syntax highlighter for the script console. */

const KEYWORDS = new Set([
  "const", "let", "var", "if", "else", "for", "of", "while", "break", "continue",
  "use", "new", "typeof", "true", "false", "null", "undefined", "return", "in",
])
const BUILTINS = new Set([
  "db", "print", "printjson", "ObjectId", "ObjectID", "ISODate", "Date", "NumberLong",
  "NumberInt", "NumberDecimal", "Timestamp", "UUID", "BinData", "MinKey", "MaxKey",
  "RegExp", "parseInt", "parseFloat", "Number", "String", "Boolean", "isNaN", "JSON",
  "Math", "Object", "Array", "Infinity", "NaN",
])

const CLS = {
  keyword: "text-violet-600 dark:text-violet-400 font-medium",
  builtin: "text-sky-700 dark:text-sky-300",
  method: "text-cyan-700 dark:text-cyan-300",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-amber-600 dark:text-amber-400",
  comment: "text-muted-foreground italic",
  operator: "text-rose-600 dark:text-rose-400",
  punct: "text-muted-foreground",
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function highlightMongosh(input: string): string {
  const out: string[] = []
  const n = input.length
  let i = 0
  let previous = ""
  const push = (text: string, cls: string) => {
    out.push(cls ? `<span class="${cls}">${escapeHtml(text)}</span>` : escapeHtml(text))
  }
  while (i < n) {
    const c = input[i]
    if (c === "/" && input[i + 1] === "/") {
      let j = i
      while (j < n && input[j] !== "\n") j++
      push(input.slice(i, j), CLS.comment)
      i = j
      continue
    }
    if (c === "/" && input[i + 1] === "*") {
      let j = i + 2
      while (j + 1 < n && !(input[j] === "*" && input[j + 1] === "/")) j++
      j = Math.min(n, j + 2)
      push(input.slice(i, j), CLS.comment)
      i = j
      continue
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1
      while (j < n) {
        if (input[j] === "\\") {
          j += 2
          continue
        }
        if (input[j] === c) {
          j++
          break
        }
        if (input[j] === "\n" && c !== "`") break
        j++
      }
      push(input.slice(i, j), CLS.string)
      previous = "string"
      i = j
      continue
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1
      while (j < n && /[0-9eE+\-.]/.test(input[j])) j++
      push(input.slice(i, j), CLS.number)
      previous = "number"
      i = j
      continue
    }
    if (/[A-Za-z_$]/.test(c) || c.charCodeAt(0) > 127) {
      let j = i + 1
      while (j < n && /[A-Za-z0-9_$]/.test(input[j])) j++
      const word = input.slice(i, j)
      let cls = ""
      if (previous === ".") cls = CLS.method
      else if (KEYWORDS.has(word)) cls = CLS.keyword
      else if (BUILTINS.has(word)) cls = CLS.builtin
      push(word, cls)
      previous = "ident"
      i = j
      continue
    }
    if (/\s/.test(c)) {
      let j = i + 1
      while (j < n && /\s/.test(input[j])) j++
      push(input.slice(i, j), "")
      i = j
      continue
    }
    if ("=!<>+-*/%&|?".includes(c)) {
      let j = i + 1
      while (j < n && "=!<>+-*/%&|?".includes(input[j])) j++
      const op = input.slice(i, j)
      push(op, CLS.operator)
      previous = op
      i = j
      continue
    }
    if ("{}[](),:;.".includes(c)) {
      push(c, CLS.punct)
      previous = c
      i++
      continue
    }
    push(c, "")
    previous = c
    i++
  }
  return out.join("")
}
