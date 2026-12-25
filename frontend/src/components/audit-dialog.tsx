import * as React from "react"
import { Download, Loader2, RefreshCw, ScrollText, Search, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useProgressiveRows } from "@/hooks/useProgressiveRows"
import { api } from "@/lib/api"
import { downloadBlob } from "@/lib/download"
import { useI18n } from "@/lib/i18n"
import type { AuditEntry, Connection } from "@/lib/types"

interface AuditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connections: Connection[]
}

const ALL = "__all__"

/** A view of the server-side write and security audit log. */
export function AuditDialog({ open, onOpenChange, connections }: AuditDialogProps) {
  const { t } = useI18n()
  const [connectionId, setConnectionId] = React.useState<string>(ALL)
  const [entries, setEntries] = React.useState<AuditEntry[]>([])
  const [loading, setLoading] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const filteredEntries = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return entries
    return entries.filter((entry) =>
      [
        entry.actor,
        entry.operation,
        entry.method,
        entry.path,
        entry.connectionId,
        entry.database,
        entry.collection,
        entry.ip,
        String(entry.status),
        entry.error,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    )
  }, [entries, query])
  const progressive = useProgressiveRows(filteredEntries.length, { initial: 60, step: 80 })

  const load = React.useCallback(
    async (id: string) => {
      setLoading(true)
      try {
        const res = await api.listAudit({ connectionId: id === ALL ? undefined : id, limit: 200 })
        setEntries(res.entries)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("audit.failed"))
      } finally {
        setLoading(false)
      }
    },
    [t],
  )

  React.useEffect(() => {
    if (open) void load(connectionId)
  }, [open, connectionId, load])

  const connectionName = (id?: string) =>
    id ? (connections.find((c) => c.id === id)?.name ?? id) : "—"

  const exportAudit = async () => {
    setExporting(true)
    try {
      const file = await api.exportAudit({
        connectionId: connectionId === ALL ? undefined : connectionId,
        limit: 1000,
      })
      downloadBlob(file.filename, file.blob)
      toast.success(t("audit.exported"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("audit.exportFailed"))
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("audit.title")}</DialogTitle>
          <DialogDescription>{t("audit.desc")}</DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Select value={connectionId} onValueChange={setConnectionId}>
            <SelectTrigger size="sm" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("audit.allConnections")}</SelectItem>
              {connections.map((connection) => (
                <SelectItem key={connection.id} value={connection.id}>
                  {connection.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(connectionId)}
            disabled={loading}
          >
            {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} {t("common.refresh")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportAudit()} disabled={exporting}>
            {exporting ? <Loader2 className="animate-spin" /> : <Download />} {t("audit.export")}
          </Button>
          <div className="relative min-w-40 flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("audit.filterPlaceholder")}
              aria-label={t("audit.filterPlaceholder")}
              className="h-8 pr-7 pl-8 text-xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t("common.clear")}
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        {entries.length > 0 ? (
          <p className="text-muted-foreground shrink-0 text-[11px]">
            {query.trim()
              ? t("audit.filteredCount", { shown: filteredEntries.length, total: entries.length })
              : t("audit.count", { count: entries.length })}
          </p>
        ) : null}

        <div className="scrollbar-thin min-h-0 flex-1 overflow-auto rounded-md border">
          {filteredEntries.length === 0 && !loading ? (
            <p className="text-muted-foreground p-8 text-center text-sm">
              {entries.length === 0 ? t("audit.empty") : t("audit.noMatches")}
            </p>
          ) : null}
          {filteredEntries.length > 0 ? (
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-muted-foreground sticky top-0 text-left">
                <tr>
                  <th className="px-2 py-1.5 font-medium">{t("audit.time")}</th>
                  <th className="px-2 py-1.5 font-medium">{t("audit.actor")}</th>
                  <th className="px-2 py-1.5 font-medium">{t("audit.operation")}</th>
                  <th className="px-2 py-1.5 font-medium">{t("audit.target")}</th>
                  <th className="px-2 py-1.5 font-medium">{t("audit.ip")}</th>
                  <th className="px-2 py-1.5 font-medium">{t("audit.status")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEntries.slice(0, progressive.visibleCount).map((entry, index) => (
                  <tr
                    key={`${entry.time}-${index}`}
                    className="border-t"
                    style={{ contentVisibility: "auto", containIntrinsicSize: "auto 2.5rem" }}
                  >
                    <td className="px-2 py-1 font-mono whitespace-nowrap">
                      {new Date(entry.time).toLocaleString()}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {entry.actor || "—"}
                      {entry.tokenId ? (
                        <span className="text-muted-foreground block font-mono text-[10px]">
                          PAT {entry.tokenId.slice(0, 8)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1">
                      <span className="font-mono">{entry.method}</span> {entry.operation}
                    </td>
                    <td className="px-2 py-1">
                      <span className="text-muted-foreground">
                        {connectionName(entry.connectionId)}
                      </span>
                      {entry.database
                        ? ` / ${entry.database}${entry.collection ? ` / ${entry.collection}` : ""}`
                        : null}
                    </td>
                    <td className="px-2 py-1 font-mono">{entry.ip || "—"}</td>
                    <td className="px-2 py-1 font-mono" title={entry.error}>
                      {entry.status}
                    </td>
                  </tr>
                ))}
                {progressive.hasMore ? (
                  <tr ref={progressive.sentinelRef as React.RefObject<HTMLTableRowElement>} aria-hidden>
                    <td colSpan={6} className="text-muted-foreground h-8 text-center text-xs">
                      {t("common.loading")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          ) : null}
        </div>

        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          <ScrollText className="size-3.5" /> {t("audit.storage")}
        </div>
      </DialogContent>
    </Dialog>
  )
}
