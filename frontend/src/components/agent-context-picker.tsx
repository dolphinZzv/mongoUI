import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

interface AgentContextPickerProps {
  open: boolean
  loading: boolean
  connections: { id: string; name: string }[]
  databases: string[]
  collections: string[]
  scopeConnection: string
  scopeDatabase: string
  scopeCollection: string
  onConnectionChange: (id: string) => void
  onDatabaseChange: (database: string) => void
  onCollectionChange: (collection: string) => void
  onClose: () => void
  onOpen: () => void
}

export function AgentContextPicker({
  open,
  loading,
  connections,
  databases,
  collections,
  scopeConnection,
  scopeDatabase,
  scopeCollection,
  onConnectionChange,
  onDatabaseChange,
  onCollectionChange,
  onClose,
  onOpen,
}: AgentContextPickerProps) {
  const { t } = useI18n()
  if (!open) return null
  return (
    <div className="bg-popover text-popover-foreground absolute bottom-full left-0 z-50 mb-1 w-72 space-y-2 rounded-md border p-3 shadow-lg">
      <div className="text-xs font-medium">{t("agentDock.selectContext")}</div>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.connection")}</span>
        <select
          value={scopeConnection}
          onChange={(event) => onConnectionChange(event.target.value)}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {connections.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {connection.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.database")}</span>
        <select
          value={scopeDatabase}
          disabled={!scopeConnection || loading}
          onChange={(event) => onDatabaseChange(event.target.value)}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {databases.map((database) => (
            <option key={database} value={database}>
              {database}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.collection")}</span>
        <select
          value={scopeCollection}
          disabled={!scopeDatabase || loading}
          onChange={(event) => onCollectionChange(event.target.value)}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {collections.map((collection) => (
            <option key={collection} value={collection}>
              {collection}
            </option>
          ))}
        </select>
      </label>
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={!scopeConnection || loading}
          onClick={onOpen}
        >
          {t("agentDock.open")}
        </Button>
      </div>
    </div>
  )
}
