import * as React from "react"

import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import type { Connection } from "@/lib/types"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export interface DashboardSourceValue {
  connectionId: string
  database: string
  collection: string
}

interface DashboardSourcePickerProps {
  connections: Connection[]
  value: DashboardSourceValue
  onChange: (value: DashboardSourceValue) => void
  disabled?: boolean
  /** Prefix for stable data-testid attributes. */
  testIdPrefix?: string
}

/** Reusable connection/database/collection selector for dashboard analysis. */
export function DashboardSourcePicker({
  connections,
  value,
  onChange,
  disabled = false,
  testIdPrefix = "dashboard-source",
}: DashboardSourcePickerProps) {
  const { t } = useI18n()
  const [databases, setDatabases] = React.useState<string[]>([])
  const [collections, setCollections] = React.useState<string[]>([])
  const [loadingDatabases, setLoadingDatabases] = React.useState(false)
  const [loadingCollections, setLoadingCollections] = React.useState(false)

  React.useEffect(() => {
    if (!value.connectionId) {
      setDatabases([])
      return
    }
    let cancelled = false
    setLoadingDatabases(true)
    void api
      .listDatabases(value.connectionId)
      .then((result) => {
        if (!cancelled) setDatabases(result.databases.map((item) => item.name))
      })
      .catch(() => {
        if (!cancelled) setDatabases([])
      })
      .finally(() => {
        if (!cancelled) setLoadingDatabases(false)
      })
    return () => {
      cancelled = true
    }
  }, [value.connectionId])

  React.useEffect(() => {
    if (!value.connectionId || !value.database) {
      setCollections([])
      return
    }
    let cancelled = false
    setLoadingCollections(true)
    void api
      .listCollections(value.connectionId, value.database)
      .then((items) => {
        if (!cancelled) setCollections(items.map((item) => item.name))
      })
      .catch(() => {
        if (!cancelled) setCollections([])
      })
      .finally(() => {
        if (!cancelled) setLoadingCollections(false)
      })
    return () => {
      cancelled = true
    }
  }, [value.connectionId, value.database])

  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-muted-foreground text-[11px]">
          {t("dashboard.sourceConnection")}
        </span>
        <Select
            value={value.connectionId}
          onValueChange={(connectionId) =>
            onChange({ connectionId, database: "", collection: "" })
          }
          disabled={disabled}
        >
        <SelectTrigger
          data-testid={`${testIdPrefix}-connection`}
          aria-label={t("dashboard.sourceConnection")}
          className="w-full"
        >
          <SelectValue placeholder={t("dashboard.sourceSelect")} />
        </SelectTrigger>
          <SelectContent>
            {connections.map((connection) => (
              <SelectItem key={connection.id} value={connection.id}>
                {connection.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="block space-y-1">
        <span className="text-muted-foreground text-[11px]">
          {t("dashboard.sourceDatabase")}
        </span>
      <Select
        value={value.database}
        onValueChange={(database) => onChange({ ...value, database, collection: "" })}
        disabled={disabled || !value.connectionId || loadingDatabases}
      >
        <SelectTrigger
          data-testid={`${testIdPrefix}-database`}
          aria-label={t("dashboard.sourceDatabase")}
          className="w-full"
        >
          <SelectValue placeholder={t("dashboard.sourceSelect")} />
        </SelectTrigger>
        <SelectContent>
          {databases.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      </label>
      <label className="block space-y-1">
        <span className="text-muted-foreground text-[11px]">
          {t("dashboard.sourceCollection")}
        </span>
      <Select
        value={value.collection}
        onValueChange={(collection) => onChange({ ...value, collection })}
        disabled={disabled || !value.database || loadingCollections}
      >
        <SelectTrigger
          data-testid={`${testIdPrefix}-collection`}
          aria-label={t("dashboard.sourceCollection")}
          className="w-full"
        >
          <SelectValue placeholder={t("dashboard.sourceSelect")} />
        </SelectTrigger>
        <SelectContent>
          {collections.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      </label>
    </div>
  )
}
