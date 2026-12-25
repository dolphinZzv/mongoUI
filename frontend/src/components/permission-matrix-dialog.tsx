import * as React from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import {
  initialPermissionMatrix,
  matrixRowPayload,
  type MatrixRole,
  type PermissionMatrix,
} from "@/lib/permissionMatrix"
import type { AuthUser, Connection } from "@/lib/types"

interface PermissionMatrixDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  users: AuthUser[]
  connections: Connection[]
  onSaved: () => void | Promise<void>
}

/** Bulk per-user / per-connection role matrix for administrators. */
export function PermissionMatrixDialog({
  open,
  onOpenChange,
  users,
  connections,
  onSaved,
}: PermissionMatrixDialogProps) {
  const { t } = useI18n()
  const [matrix, setMatrix] = React.useState<PermissionMatrix>({})
  const [dirty, setDirty] = React.useState<Set<string>>(new Set())
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    setMatrix(initialPermissionMatrix(users, connections))
    setDirty(new Set())
  }, [open, users, connections])

  const setCell = (userId: string, connectionId: string, role: MatrixRole) => {
    setMatrix((prev) => ({
      ...prev,
      [userId]: { ...(prev[userId] ?? {}), [connectionId]: role },
    }))
    setDirty((prev) => new Set(prev).add(userId))
  }

  const save = async () => {
    setBusy(true)
    try {
      for (const userId of dirty) {
        const user = users.find((item) => item.id === userId)
        if (!user || user.role === "admin") continue
        const payload = matrixRowPayload(user, connections, matrix[userId] ?? {})
        if (payload === null) {
          toast.error(t("users.matrixNoAccess", { name: user.username }))
          setBusy(false)
          return
        }
        await api.updateAuthUserConnectionRoles(user.id, payload)
      }
      toast.success(t("users.matrixSaved"))
      await onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("users.failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("users.matrixTitle")}</DialogTitle>
          <DialogDescription>{t("users.matrixDesc")}</DialogDescription>
        </DialogHeader>

        <div className="scrollbar-thin min-h-0 flex-1 overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 sticky top-0 z-10">
              <tr>
                <th className="bg-muted/90 sticky left-0 z-20 min-w-40 px-3 py-2 text-left font-medium">
                  {t("users.username")}
                </th>
                {connections.map((connection) => (
                  <th key={connection.id} className="min-w-40 px-3 py-2 text-left font-medium">
                    <span className="block truncate">{connection.name}</span>
                    {connection.readOnly ? (
                      <span className="text-muted-foreground text-[10px] font-normal">
                        {t("overview.readOnly")}
                      </span>
                    ) : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-t">
                  <td className="bg-background sticky left-0 z-10 px-3 py-2 font-medium">
                    <span className="block truncate">{user.username}</span>
                    <span className="text-muted-foreground text-[10px]">
                      {t(`users.role.${user.role}`)}
                    </span>
                  </td>
                  {connections.map((connection) => (
                    <td key={connection.id} className="px-3 py-2">
                      {user.role === "admin" ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {t("users.matrixAdmin")}
                        </Badge>
                      ) : (
                        <Select
                          value={matrix[user.id]?.[connection.id] ?? "none"}
                          onValueChange={(value) =>
                            setCell(user.id, connection.id, value as MatrixRole)
                          }
                        >
                          <SelectTrigger
                            size="sm"
                            className="h-7 w-full min-w-28"
                            aria-label={`${user.username} / ${connection.name}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">{t("users.matrixNone")}</SelectItem>
                            <SelectItem value="readonly">{t("users.role.readonly")}</SelectItem>
                            <SelectItem value="readwrite">{t("users.role.readwrite")}</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={busy || dirty.size === 0}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
