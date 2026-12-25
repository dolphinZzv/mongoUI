import { describe, expect, it } from "vitest"

import { inferSchemaRelations } from "@/lib/schemaGraph"

describe("schema relationship inference", () => {
  it("matches camelCase, snake_case and collection plural names", () => {
    const relations = inferSchemaRelations(
      "orders",
      ["_id", "userId", "customer_id", "order_item_ids", "profile.companyId", "region"],
      ["users", "customers", "companies", "order_items", "orders"],
    )
    expect(relations).toEqual([
      { collection: "companies", fields: ["profile.companyId"] },
      { collection: "customers", fields: ["customer_id"] },
      { collection: "order_items", fields: ["order_item_ids"] },
      { collection: "users", fields: ["userId"] },
    ])
  })

  it("returns no relations for unrelated fields", () => {
    expect(inferSchemaRelations("orders", ["amount", "status"], ["users"])).toEqual([])
  })
})
