import type { AuthUser, Connection } from "@/lib/types"

export type MatrixRole = "none" | "readonly" | "readwrite"
export type PermissionMatrix = Record<string, Record<string, MatrixRole>>

export function defaultConnectionRole(user: Pick<AuthUser, "role">): "readonly" | "readwrite" {
  return user.role === "readonly" ? "readonly" : "readwrite"
}

export function initialPermissionMatrix(
  users: AuthUser[],
  connections: Connection[],
): PermissionMatrix {
  const matrix: PermissionMatrix = {}
  for (const user of users) {
    if (user.role === "admin") continue
    const fallback = defaultConnectionRole(user)
    const row: Record<string, MatrixRole> = {}
    if (user.connectionRoles && Object.keys(user.connectionRoles).length > 0) {
      for (const connection of connections) {
        row[connection.id] = user.connectionRoles[connection.id] ?? "none"
      }
    } else if (user.connectionIds && user.connectionIds.length > 0) {
      for (const connection of connections) {
        row[connection.id] = user.connectionIds.includes(connection.id) ? fallback : "none"
      }
    } else {
      for (const connection of connections) row[connection.id] = fallback
    }
    matrix[user.id] = row
  }
  return matrix
}

/** Convert one matrix row into the API payload; null means no connection allowed. */
export function matrixRowPayload(
  user: Pick<AuthUser, "role">,
  connections: Connection[],
  row: Record<string, MatrixRole>,
): Record<string, "readonly" | "readwrite"> | null {
  if (user.role === "admin") return null
  const fallback = defaultConnectionRole(user)
  const allowed: Record<string, "readonly" | "readwrite"> = {}
  let allAllowed = true
  let allDefault = true
  for (const connection of connections) {
    const value = row[connection.id] ?? "none"
    if (value === "none") {
      allAllowed = false
      continue
    }
    allowed[connection.id] = value
    if (value !== fallback) allDefault = false
  }
  if (!allAllowed && Object.keys(allowed).length === 0) return null
  if (allAllowed && allDefault) return {}
  return allowed
}
