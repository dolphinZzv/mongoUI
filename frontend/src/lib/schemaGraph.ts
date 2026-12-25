export interface SchemaRelation {
  collection: string
  fields: string[]
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "")
}

function collectionAliases(name: string): string[] {
  const lower = name.toLowerCase()
  const aliases = new Set<string>([lower, normalizeName(lower)])
  const stripped = lower.replace(/_/g, " ").trim()
  aliases.add(stripped.replace(/\s+/g, ""))
  const singulars = new Set<string>()
  if (lower.endsWith("ies")) singulars.add(lower.slice(0, -3) + "y")
  if (lower.endsWith("ses") || lower.endsWith("xes") || lower.endsWith("zes") || lower.endsWith("ches") || lower.endsWith("shes")) {
    singulars.add(lower.slice(0, -2))
  }
  if (lower.endsWith("s") && !lower.endsWith("ss")) singulars.add(lower.slice(0, -1))
  for (const item of singulars) {
    aliases.add(item)
    aliases.add(normalizeName(item))
  }
  return [...aliases]
}

function fieldReferenceBase(field: string): string | null {
  const leaf = field.split(".").pop() ?? ""
  const lower = leaf.toLowerCase()
  if (!lower || lower === "_id") return null
  let base = lower
  if (/_ids?$/.test(lower)) base = lower.replace(/_ids?$/, "")
  else if (/ids?$/.test(lower)) base = lower.replace(/ids?$/, "")
  else return null
  const normalized = normalizeName(base)
  if (!normalized || normalized === "id") return null
  return normalized
}

/** Infer likely collection references from field names such as userId -> users. */
export function inferSchemaRelations(
  collection: string,
  fieldNames: string[],
  collections: string[],
): SchemaRelation[] {
  const self = normalizeName(collection)
  const targets = collections.filter((name) => normalizeName(name) !== self)
  const matched = new Map<string, Set<string>>()
  for (const field of fieldNames) {
    const base = fieldReferenceBase(field)
    if (!base) continue
    for (const target of targets) {
      const aliases = collectionAliases(target)
      if (!aliases.some((alias) => normalizeName(alias) === base)) continue
      const existing = matched.get(target) ?? new Set<string>()
      existing.add(field)
      matched.set(target, existing)
    }
  }
  return [...matched.entries()]
    .map(([target, fields]) => ({ collection: target, fields: [...fields].sort() }))
    .sort((a, b) => a.collection.localeCompare(b.collection))
}
