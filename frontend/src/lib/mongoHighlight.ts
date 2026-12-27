/**
 * Lightweight MongoDB filter/Extended JSON/pipeline highlighter shared by the
 * filter editor and the AI chat snippets. It highlights keys, query operators
 * ($in, $match, $group, ...), strings, numbers, literals and punctuation.
 */

const CLS = {
  key: "text-sky-700 dark:text-sky-300",
  operator: "text-violet-600 dark:text-violet-400 font-medium",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-amber-600 dark:text-amber-400",
  literal: "text-rose-600 dark:text-rose-400",
  punct: "text-muted-foreground",
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r"
}

interface Token {
  text: string
  cls: string
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  const n = input.length
  let i = 0
  const push = (text: string, cls: string) => tokens.push({ text, cls })

  while (i < n) {
    const c = input[i]

    if (isSpace(c)) {
      let j = i
      while (j < n && isSpace(input[j])) j++
      push(input.slice(i, j), "")
      i = j
      continue
    }

    if (c === '"') {
      let j = i + 1
      while (j < n) {
        if (input[j] === "\\") {
          j += 2
          continue
        }
        if (input[j] === '"') {
          j++
          break
        }
        j++
      }
      const text = input.slice(i, j)
      let k = j
      while (k < n && isSpace(input[k])) k++
      const inner = text.slice(1, -1)
      if (input[k] === ":") {
        push(text, inner.startsWith("$") ? CLS.operator : CLS.key)
      } else {
        push(text, CLS.string)
      }
      i = j
      continue
    }

    if ((c >= "0" && c <= "9") || (c === "-" && /[0-9]/.test(input[i + 1] ?? ""))) {
      let j = i + 1
      while (j < n && /[0-9eE+\-.]/.test(input[j])) j++
      push(input.slice(i, j), CLS.number)
      i = j
      continue
    }

    if (/[A-Za-z_$]/.test(c)) {
      let j = i
      while (j < n && /[A-Za-z0-9_$]/.test(input[j])) j++
      const word = input.slice(i, j)
      if (word.startsWith("$")) push(word, CLS.operator)
      else if (word === "true" || word === "false" || word === "null") push(word, CLS.literal)
      else push(word, CLS.key)
      i = j
      continue
    }

    if ("{}[],:".includes(c)) {
      push(c, CLS.punct)
      i++
      continue
    }

    push(c, "")
    i++
  }
  return tokens
}

export function highlightMongo(input: string): string {
  return tokenize(input)
    .map((t) => (t.cls ? `<span class="${t.cls}">${escapeHtml(t.text)}</span>` : escapeHtml(t.text)))
    .join("")
}
