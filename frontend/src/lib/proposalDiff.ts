export type OperationName =
  | "insert"
  | "update"
  | "delete"
  | "drop_collection"
  | "drop_database"
  | "create_collection"
  | "create_index"
  | "drop_index"
  | "aggregate"
  | "copy_collection"
  | string

export interface ProposalPreviewData {
  operation: OperationName
  count?: number
  matches?: number
  filter?: unknown
  update?: unknown
  documents?: unknown[]
  sample?: unknown[]
  [key: string]: unknown
}

function clone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

function setPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split(".")
  let current: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i]
    const next = current[part]
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      current[part] = {}
    }
    current = current[part] as Record<string, unknown>
  }
  current[parts[parts.length - 1]] = clone(value)
}

function deletePath(target: Record<string, unknown>, path: string) {
  const parts = path.split(".")
  let current: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = current[parts[i]]
    if (!next || typeof next !== "object" || Array.isArray(next)) return
    current = next as Record<string, unknown>
  }
  delete current[parts[parts.length - 1]]
}

/** Apply a MongoDB update document to a sampled document for previewing. */
export function applyUpdatePreview(
  document: Record<string, unknown>,
  update: unknown,
): Record<string, unknown> {
  const result = clone(document)
  if (!update || typeof update !== "object" || Array.isArray(update)) return result
  const ops = update as Record<string, unknown>
  const hasOperator = Object.keys(ops).some((key) => key.startsWith("$"))
  if (!hasOperator) {
    return { ...result, ...clone(ops) }
  }
  if (ops.$set && typeof ops.$set === "object" && !Array.isArray(ops.$set)) {
    for (const [key, value] of Object.entries(ops.$set as Record<string, unknown>)) {
      setPath(result, key, value)
    }
  }
  if (ops.$unset && typeof ops.$unset === "object" && !Array.isArray(ops.$unset)) {
    for (const key of Object.keys(ops.$unset as Record<string, unknown>)) {
      deletePath(result, key)
    }
  }
  if (ops.$inc && typeof ops.$inc === "object" && !Array.isArray(ops.$inc)) {
    for (const [key, value] of Object.entries(ops.$inc as Record<string, unknown>)) {
      const parts = key.split(".")
      let current: Record<string, unknown> = result
      for (let i = 0; i < parts.length - 1; i += 1) {
        const next = current[parts[i]]
        if (!next || typeof next !== "object" || Array.isArray(next)) {
          current[parts[i]] = {}
        }
        current = current[parts[i]] as Record<string, unknown>
      }
      const leaf = parts[parts.length - 1]
      const currentValue = Number(current[leaf] ?? 0)
      const delta = Number(value ?? 0)
      current[leaf] = (Number.isFinite(currentValue) ? currentValue : 0) + (Number.isFinite(delta) ? delta : 0)
    }
  }
  for (const op of ["$push", "$addToSet"] as const) {
    const spec = ops[op]
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) continue
    for (const [key, value] of Object.entries(spec as Record<string, unknown>)) {
      const existing = result[key]
      const list = Array.isArray(existing) ? [...existing] : []
      const items =
        value && typeof value === "object" && !Array.isArray(value) && "$each" in (value as Record<string, unknown>)
          ? ((value as Record<string, unknown>).$each as unknown[]) ?? []
          : [value]
      for (const item of items) {
        if (op === "$addToSet" && list.some((entry) => JSON.stringify(entry) === JSON.stringify(item))) continue
        list.push(clone(item))
      }
      result[key] = list
    }
  }
  if (ops.$pull && typeof ops.$pull === "object" && !Array.isArray(ops.$pull)) {
    for (const [key, value] of Object.entries(ops.$pull as Record<string, unknown>)) {
      const existing = result[key]
      if (!Array.isArray(existing)) continue
      result[key] = existing.filter((entry) => JSON.stringify(entry) !== JSON.stringify(value))
    }
  }
  return result
}

export interface DiffLine {
  type: "same" | "add" | "del"
  text: string
}

/** Simple LCS line diff for proposal previews. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n")
  const b = after.split("\n")
  const n = a.length
  const m = b.length
  if (n * m > 200_000) {
    return [
      ...a.map((text) => ({ type: "del" as const, text })),
      ...b.map((text) => ({ type: "add" as const, text })),
    ]
  }
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "del", text: a[i] })
      i += 1
    } else {
      out.push({ type: "add", text: b[j] })
      j += 1
    }
  }
  while (i < n) out.push({ type: "del", text: a[i++] })
  while (j < m) out.push({ type: "add", text: b[j++] })
  return out
}

export function proposalOperation(preview: unknown, fallback?: string): string {
  if (preview && typeof preview === "object" && !Array.isArray(preview)) {
    const operation = (preview as Record<string, unknown>).operation
    if (typeof operation === "string" && operation) return operation
  }
  return fallback ?? "unknown"
}

export function updateSampleDiff(preview: unknown): {
  before: Record<string, unknown>
  after: Record<string, unknown>
} | null {
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) return null
  const record = preview as Record<string, unknown>
  if (record.operation !== "update") return null
  if (!record.update) return null
  const sample = Array.isArray(record.sample) ? record.sample : []
  const first = sample[0]
  if (!first || typeof first !== "object" || Array.isArray(first)) return null
  const before = first as Record<string, unknown>
  return { before, after: applyUpdatePreview(before, record.update) }
}
