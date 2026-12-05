import * as React from "react"
import {
  AlertCircle,
  Database,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import type { Connection, DatabaseUser, DatabaseUserRole } from "@/lib/types"

interface DatabaseUsersDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connection: Connection
  /** Pre-fill the scope when opened from a database node. */
  initialScope?: string
}

// Built-in roles offered by the "add a common role" menu. Cluster-wide roles
// are defined in the admin database, so they are pre-filled with db=admin.
const COMMON_ROLES = [
  "read",
  "readWrite",
  "dbAdmin",
  "dbOwner",
  "userAdmin",
  "clusterMonitor",
  "clusterManager",
  "clusterAdmin",
  "hostManager",
  "backup",
  "restore",
  "readAnyDatabase",
  "readWriteAnyDatabase",
  "userAdminAnyDatabase",
  "dbAdminAnyDatabase",
  "root",
] as const

const CLUSTER_WIDE_ROLES = new Set<string>([
  "readAnyDatabase",
  "readWriteAnyDatabase",
  "userAdminAnyDatabase",
  "dbAdminAnyDatabase",
  "clusterAdmin",
  "clusterManager",
  "clusterMonitor",
  "hostManager",
  "backup",
  "restore",
  "root",
  "__system",
])

interface RoleDraft {
  role: string
  db: string
}

/** Admin-only MongoDB user management for one connection. */
export function DatabaseUsersDialog({
  open,
  onOpenChange,
  connection,
  initialScope,
}: DatabaseUsersDialogProps) {
  const { t } = useI18n()
  const listId = React.useId().replace(/:/g, "")
  const [users, setUsers] = React.useState<DatabaseUser[]>([])
  const [databases, setDatabases] = React.useState<string[]>([])
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [scope, setScope] = React.useState("")
  const [scopeInput, setScopeInput] = React.useState("")

  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<DatabaseUser | null>(null)
  const [formUser, setFormUser] = React.useState("")
  const [formPassword, setFormPassword] = React.useState("")
  const [formDatabase, setFormDatabase] = React.useState("admin")
  const [formRoles, setFormRoles] = React.useState<RoleDraft[]>([])
  const [formError, setFormError] = React.useState<string | null>(null)
  const [preset, setPreset] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [deleting, setDeleting] = React.useState<DatabaseUser | null>(null)

  const canWrite = connection.connected && !connection.readOnly

  const load = React.useCallback(
    async (value: string) => {
      if (!connection.connected) {
        setUsers([])
        setError(t("dbUsers.notConnected"))
        return
      }
      setLoading(true)
      setError(null)
      try {
        const result = await api.listDatabaseUsers(connection.id, value.trim() || undefined)
        setUsers(result.users ?? [])
      } catch (err) {
        setUsers([])
        setError(err instanceof Error ? err.message : t("dbUsers.loadFailed"))
      } finally {
        setLoading(false)
      }
    },
    [connection.connected, connection.id, t],
  )

  const loadDatabases = React.useCallback(async () => {
    if (!connection.connected) return
    try {
      const result = await api.listDatabases(connection.id)
      setDatabases(result.databases.map((database) => database.name))
    } catch {
      // The database list is only a convenience for the scope input; scoped
      // listing still works when the account cannot list every database.
    }
  }, [connection.connected, connection.id])

  React.useEffect(() => {
    if (!open) return
    const initial = initialScope?.trim() ?? ""
    setScope(initial)
    setScopeInput(initial)
    setFormOpen(false)
    setEditing(null)
    setFormError(null)
    setDeleting(null)
    void load(initial)
    void loadDatabases()
  }, [open, load, loadDatabases, initialScope])

  const applyScope = () => {
    const next = scopeInput.trim()
    if (next === scope) return
    setScope(next)
    void load(next)
  }

  const refresh = () => {
    const next = scopeInput.trim()
    setScope(next)
    void load(next)
  }

  const openCreate = () => {
    const database = scope || "admin"
    setEditing(null)
    setFormUser("")
    setFormPassword("")
    setFormDatabase(database)
    setFormRoles([{ role: "read", db: database }])
    setPreset("")
    setFormError(null)
    setFormOpen(true)
  }

  const openEdit = (user: DatabaseUser) => {
    setEditing(user)
    setFormUser(user.user)
    setFormPassword("")
    setFormDatabase(user.db)
    setFormRoles(
      (user.roles ?? []).map((role) => ({
        role: role.role ?? "",
        db: role.db ?? user.db,
      })),
    )
    setPreset("")
    setFormError(null)
    setFormOpen(true)
  }

  const changeDatabase = (value: string) => {
    const previous = formDatabase
    setFormDatabase(value)
    // Keep roles that still point at the previous target database in sync.
    // Cluster-wide roles always live in admin and are left untouched.
    setFormRoles((roles) =>
      roles.map((role) =>
        role.db === previous && !CLUSTER_WIDE_ROLES.has(role.role)
          ? { ...role, db: value }
          : role,
      ),
    )
  }

  const addPreset = (value: string) => {
    setPreset("")
    const database = formDatabase || "admin"
    const isCustom = value === "__custom__"
    const role = isCustom ? "" : value
    const db = isCustom ? database : CLUSTER_WIDE_ROLES.has(value) ? "admin" : database
    setFormRoles((roles) => {
      if (!isCustom && roles.some((entry) => entry.role === role && entry.db === db)) {
        return roles
      }
      return [...roles, { role, db }]
    })
  }

  const updateRole = (index: number, patch: Partial<RoleDraft>) => {
    setFormRoles((roles) =>
      roles.map((role, i) => (i === index ? { ...role, ...patch } : role)),
    )
  }

  const removeRole = (index: number) => {
    setFormRoles((roles) => roles.filter((_, i) => i !== index))
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    const user = formUser.trim()
    const database = formDatabase.trim() || "admin"
    if (!user) {
      setFormError(t("dbUsers.usernameRequired"))
      return
    }
    if (!editing && !formPassword) {
      setFormError(t("dbUsers.passwordRequired"))
      return
    }
    const roles: DatabaseUserRole[] = []
    for (const draft of formRoles) {
      const role = draft.role.trim()
      const roleDB = draft.db.trim() || database
      if (!role && !roleDB) continue
      if (!role) {
        setFormError(t("dbUsers.roleRequired"))
        return
      }
      roles.push({ role, db: roleDB })
    }

    setBusy(true)
    setFormError(null)
    try {
      if (editing) {
        await api.updateDatabaseUser(connection.id, editing.user, {
          database,
          roles,
          password: formPassword || undefined,
        })
        toast.success(t("dbUsers.updated", { name: user }))
      } else {
        await api.createDatabaseUser(connection.id, {
          user,
          password: formPassword,
          database,
          roles,
        })
        toast.success(t("dbUsers.created", { name: user }))
      }
      setFormOpen(false)
      setEditing(null)
      await load(scope)
      void loadDatabases()
    } catch (err) {
      const message = err instanceof Error ? err.message : t("dbUsers.saveFailed")
      setFormError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!deleting) return
    try {
      await api.deleteDatabaseUser(connection.id, deleting.user, deleting.db)
      toast.success(t("dbUsers.deleted", { name: deleting.user }))
      setDeleting(null)
      await load(scope)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("dbUsers.deleteFailed"))
      throw err
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="size-5" /> {t("dbUsers.title")}
            </DialogTitle>
            <DialogDescription>{t("dbUsers.desc")}</DialogDescription>
          </DialogHeader>

          <div className="flex shrink-0 items-end gap-2">
            <div className="grid min-w-0 flex-1 gap-1">
              <Label htmlFor={`${listId}-scope`} className="text-xs">
                {t("dbUsers.scope")}
              </Label>
              <Input
                id={`${listId}-scope`}
                value={scopeInput}
                list={`${listId}-databases`}
                placeholder={t("dbUsers.scopePlaceholder")}
                onChange={(event) => setScopeInput(event.target.value)}
                onBlur={applyScope}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault()
                    applyScope()
                  }
                }}
              />
            </div>
            <Button
              variant="outline"
              size="icon"
              onClick={refresh}
              disabled={loading}
              title={t("dbUsers.refresh")}
              aria-label={t("dbUsers.refresh")}
            >
              <RefreshCw className={loading ? "animate-spin" : ""} />
            </Button>
          </div>
          <p className="text-muted-foreground -mt-2 text-xs">{t("dbUsers.scopeHint")}</p>

          <div className="flex shrink-0 items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">
              {t("dbUsers.count", { count: users.length })}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={openCreate}
              disabled={!canWrite}
              title={!connection.connected ? t("dbUsers.notConnected") : !canWrite ? t("dbUsers.readOnly") : undefined}
            >
              <Plus /> {t("dbUsers.add")}
            </Button>
          </div>

          {!connection.connected ? (
            <p className="text-muted-foreground rounded-md border px-3 py-2 text-xs">
              {t("dbUsers.notConnected")}
            </p>
          ) : connection.readOnly ? (
            <p className="text-muted-foreground rounded-md border px-3 py-2 text-xs">
              {t("dbUsers.readOnly")}
            </p>
          ) : null}

          {error ? (
            <div className="border-destructive/40 bg-destructive/5 text-destructive flex shrink-0 items-start gap-2 rounded-md border px-3 py-2 text-xs">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{error}</span>
            </div>
          ) : null}
          {error?.toLowerCase().includes("auth") || error?.includes("权限") ? (
            <p className="text-muted-foreground -mt-2 text-xs">{t("dbUsers.permissionHint")}</p>
          ) : null}

          <div className="scrollbar-thin min-h-0 flex-1 space-y-2 overflow-auto">
            {loading && users.length === 0 ? (
              <div className="text-muted-foreground flex items-center justify-center gap-2 py-8 text-sm">
                <Loader2 className="size-4 animate-spin" /> {t("dbUsers.loading")}
              </div>
            ) : null}
            {!loading && users.length === 0 && !error ? (
              <div className="text-muted-foreground flex items-center justify-center py-8 text-sm">
                {t("dbUsers.empty")}
              </div>
            ) : null}
            {users.map((user) => (
              <div
                key={`${user.db}.${user.user}`}
                className="flex items-start gap-2 rounded-md border p-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-medium">{user.user}</p>
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      <Database className="size-3" /> {user.db}
                    </Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(user.roles ?? []).length > 0 ? (
                      (user.roles ?? []).map((role, index) => (
                        <Badge
                          key={`${role.role}-${role.db}-${index}`}
                          variant="outline"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {role.role}
                          {role.db !== user.db ? `@${role.db}` : ""}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground text-[11px]">
                        {t("dbUsers.noRoles")}
                      </span>
                    )}
                  </div>
                  {user.mechanisms?.length ? (
                    <p className="text-muted-foreground mt-1 text-[11px]">
                      {t("dbUsers.mechanisms")}: {user.mechanisms.join(", ")}
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => openEdit(user)}
                  disabled={!canWrite}
                  title={t("dbUsers.editTitle")}
                  aria-label={t("dbUsers.editTitle")}
                >
                  <Pencil />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setDeleting(user)}
                  disabled={!canWrite}
                  title={t("dbUsers.confirmDelete")}
                  aria-label={t("dbUsers.confirmDelete")}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>

          <div className="text-muted-foreground shrink-0 text-[11px]">{t("dbUsers.permissionHint")}</div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={formOpen}
        onOpenChange={(value) => {
          if (!value && !busy) {
            setFormOpen(false)
            setEditing(null)
          }
        }}
      >
        <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? t("dbUsers.editTitle") : t("dbUsers.addTitle")}</DialogTitle>
            <DialogDescription>
              {editing ? t("dbUsers.editHint") : t("dbUsers.databaseHint")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="scrollbar-thin min-h-0 flex-1 space-y-3 overflow-auto pr-1">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-1">
                  <Label htmlFor={`${listId}-user`} className="text-xs">
                    {t("dbUsers.username")}
                  </Label>
                  <Input
                    id={`${listId}-user`}
                    value={formUser}
                    onChange={(event) => setFormUser(event.target.value)}
                    disabled={Boolean(editing)}
                    autoFocus={!editing}
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`${listId}-database`} className="text-xs">
                    {t("dbUsers.database")}
                  </Label>
                  <Input
                    id={`${listId}-database`}
                    value={formDatabase}
                    list={`${listId}-databases`}
                    onChange={(event) => changeDatabase(event.target.value)}
                    disabled={Boolean(editing)}
                  />
                </div>
              </div>

              <div className="grid gap-1">
                <Label htmlFor={`${listId}-password`} className="text-xs">
                  {t("dbUsers.password")}
                </Label>
                <Input
                  id={`${listId}-password`}
                  type="password"
                  value={formPassword}
                  onChange={(event) => setFormPassword(event.target.value)}
                  placeholder={editing ? t("dbUsers.passwordKeep") : undefined}
                  autoComplete="new-password"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">{t("dbUsers.roles")}</Label>
                  <Select value={preset} onValueChange={addPreset}>
                    <SelectTrigger size="sm" className="w-48">
                      <SelectValue placeholder={t("dbUsers.rolePreset")} />
                    </SelectTrigger>
                    <SelectContent>
                      {COMMON_ROLES.map((role) => (
                        <SelectItem key={role} value={role}>
                          {role}
                        </SelectItem>
                      ))}
                      <SelectItem value="__custom__">{t("dbUsers.customRole")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {formRoles.length === 0 ? (
                  <p className="text-muted-foreground text-xs">{t("dbUsers.noRoles")}</p>
                ) : (
                  <div className="space-y-2">
                    {formRoles.map((role, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          value={role.role}
                          list={`${listId}-roles`}
                          placeholder={t("dbUsers.role")}
                          onChange={(event) => updateRole(index, { role: event.target.value })}
                          className="min-w-0 flex-1"
                        />
                        <Input
                          value={role.db}
                          list={`${listId}-databases`}
                          placeholder={t("dbUsers.roleDb")}
                          onChange={(event) => updateRole(index, { db: event.target.value })}
                          className="w-32"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => removeRole(index)}
                          title={t("dbUsers.removeRole")}
                          aria-label={t("dbUsers.removeRole")}
                        >
                          <X />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setFormRoles((roles) => [...roles, { role: "", db: formDatabase || "admin" }])}
                >
                  <Plus /> {t("dbUsers.addRole")}
                </Button>
              </div>

            </div>

            {formError ? (
              <div className="border-destructive/40 bg-destructive/5 text-destructive flex shrink-0 items-start gap-2 rounded-md border px-3 py-2 text-xs">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{formError}</span>
              </div>
            ) : null}

            <DialogFooter className="shrink-0">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setFormOpen(false)
                  setEditing(null)
                }}
                disabled={busy}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : editing ? <Pencil /> : <Plus />}
                {editing ? t("dbUsers.save") : t("dbUsers.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(value) => {
          if (!value) setDeleting(null)
        }}
        title={t("dbUsers.deleteTitle", { name: deleting?.user ?? "" })}
        description={t("dbUsers.deleteDesc")}
        confirmLabel={t("dbUsers.confirmDelete")}
        confirmText={deleting?.user}
        onConfirm={remove}
      />

      <datalist id={`${listId}-databases`}>
        {databases.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id={`${listId}-roles`}>
        {COMMON_ROLES.map((role) => (
          <option key={role} value={role} />
        ))}
      </datalist>
    </>
  )
}
