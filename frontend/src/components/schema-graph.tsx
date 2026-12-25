import * as React from "react"
import { Loader2, Network } from "lucide-react"
import { toast } from "sonner"

import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { inferSchemaRelations } from "@/lib/schemaGraph"

interface SchemaGraphProps {
  connectionId: string
  database: string
  collection: string
  fields: string[]
}

const MAX_TARGETS = 8

function clip(value: string, max = 26) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/** Lightweight inferred relationships graph for the current collection schema. */
export function SchemaGraph({ connectionId, database, collection, fields }: SchemaGraphProps) {
  const { t } = useI18n()
  const [collections, setCollections] = React.useState<string[]>([])
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    setLoading(true)
    void api
      .listCollections(connectionId, database)
      .then((items) => {
        if (!cancelled) setCollections(items.map((item) => item.name))
      })
      .catch((err) => {
        if (!cancelled) toast.error(err instanceof Error ? err.message : t("schema.failed"))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [connectionId, database, t])

  const relations = React.useMemo(
    () => inferSchemaRelations(collection, fields, collections),
    [collection, fields, collections],
  )
  const shown = relations.slice(0, MAX_TARGETS)
  const height = Math.max(240, shown.length * 74 + 80)
  const centerY = height / 2

  if (loading) {
    return (
      <div className="text-muted-foreground flex h-40 items-center justify-center gap-2 text-xs">
        <Loader2 className="size-4 animate-spin" /> {t("common.loading")}
      </div>
    )
  }

  if (relations.length === 0) {
    return (
      <div className="text-muted-foreground flex h-64 flex-col items-center justify-center gap-2 px-6 text-center text-xs">
        <Network className="size-6" />
        <p>{t("schema.graphEmpty")}</p>
        <p className="max-w-md text-[11px] opacity-80">{t("schema.graphHint")}</p>
      </div>
    )
  }

  return (
    <div className="scrollbar-thin h-full overflow-auto p-4">
      <p className="text-muted-foreground mb-3 text-xs">{t("schema.graphDesc")}</p>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 760 ${height}`}
          role="img"
          aria-label={t("schema.graphTitle")}
          className="h-auto w-full min-w-[620px]"
          style={{ maxHeight: height }}
        >
          {shown.map((relation, index) => {
            const y = 40 + index * 74 + 27
            const midX = 350
            return (
              <g key={relation.collection}>
                <path
                  d={`M 280 ${centerY} C ${midX} ${centerY}, ${midX} ${y}, 440 ${y}`}
                  fill="none"
                  stroke="var(--border)"
                  strokeWidth="1.5"
                />
                <text
                  x={midX}
                  y={(centerY + y) / 2 - 5}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--muted-foreground)"
                  className="font-mono"
                >
                  {clip(relation.fields.join(", "), 30)}
                </text>
                <rect
                  x="440"
                  y={y - 25}
                  width="260"
                  height="50"
                  rx="8"
                  fill="var(--card)"
                  stroke="var(--border)"
                />
                <text x="456" y={y - 5} fontSize="12" fontWeight="600" fill="var(--foreground)">
                  {clip(relation.collection, 30)}
                </text>
                <text x="456" y={y + 13} fontSize="10" fill="var(--muted-foreground)" className="font-mono">
                  {t("schema.graphFields", { count: relation.fields.length })}
                </text>
              </g>
            )
          })}
          <rect
            x="20"
            y={centerY - 36}
            width="260"
            height="72"
            rx="10"
            fill="var(--primary)"
            fillOpacity="0.08"
            stroke="var(--primary)"
            strokeOpacity="0.45"
          />
          <text x="40" y={centerY - 10} fontSize="12" fontWeight="600" fill="var(--foreground)">
            {clip(collection, 30)}
          </text>
          <text x="40" y={centerY + 10} fontSize="10" fill="var(--muted-foreground)">
            {t("schema.graphCurrent")}
          </text>
          <text x="40" y={centerY + 25} fontSize="10" fill="var(--muted-foreground)">
            {t("schema.graphFields", { count: fields.length })}
          </text>
        </svg>
      </div>
      {relations.length > MAX_TARGETS ? (
        <p className="text-muted-foreground mt-2 text-[11px]">
          {t("schema.graphMore", { count: relations.length - MAX_TARGETS })}
        </p>
      ) : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {relations.map((relation) => (
          <div key={relation.collection} className="rounded-md border px-3 py-2 text-xs">
            <p className="font-medium">{relation.collection}</p>
            <p className="text-muted-foreground mt-1 font-mono text-[10px]">
              {relation.fields.join(", ")}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
