import { describe, expect, it } from "vitest"

import { initialPermissionMatrix, matrixRowPayload } from "@/lib/permissionMatrix"
import type { AuthUser, Connection } from "@/lib/types"

const connections = [{ id: "c1" }, { id: "c2" }] as Connection[]

describe("permission matrix", () => {
  it("initializes explicit roles, legacy connection ids and unrestricted users", () => {
    const users: AuthUser[] = [
      { id: "admin", username: "a", role: "admin", createdAt: "" },
      {
        id: "u1",
        username: "u1",
        role: "readwrite",
        createdAt: "",
        connectionRoles: { c1: "readonly" },
      },
      {
        id: "u2",
        username: "u2",
        role: "readonly",
        createdAt: "",
        connectionIds: ["c2"],
      },
      { id: "u3", username: "u3", role: "readwrite", createdAt: "" },
    ]
    const matrix = initialPermissionMatrix(users, connections)
    expect(matrix.admin).toBeUndefined()
    expect(matrix.u1).toEqual({ c1: "readonly", c2: "none" })
    expect(matrix.u2).toEqual({ c1: "none", c2: "readonly" })
    expect(matrix.u3).toEqual({ c1: "readwrite", c2: "readwrite" })
  })

  it("builds API payloads and rejects no-access rows", () => {
    const user = { role: "readwrite" as const }
    expect(matrixRowPayload(user, connections, { c1: "readwrite", c2: "readwrite" })).toEqual({})
    expect(matrixRowPayload(user, connections, { c1: "readonly", c2: "none" })).toEqual({
      c1: "readonly",
    })
    expect(matrixRowPayload(user, connections, { c1: "none", c2: "none" })).toBeNull()
  })
})
