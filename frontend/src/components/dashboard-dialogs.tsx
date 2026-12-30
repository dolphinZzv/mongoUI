import * as React from "react"
import { Check, Plus } from "lucide-react"

import { ConfirmDialog } from "@/components/confirm-dialog"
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
import { useI18n } from "@/lib/i18n"

interface DashboardNameDialogProps {
  dialog: { mode: "create" | "rename"; value: string } | null
  onOpenChange: (open: boolean) => void
  onValueChange: (value: string) => void
  onSubmit: (event: React.FormEvent) => void
}

/** Create/rename dialog for named dashboards. */
export function DashboardNameDialog({
  dialog,
  onOpenChange,
  onValueChange,
  onSubmit,
}: DashboardNameDialogProps) {
  const { t } = useI18n()
  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {dialog?.mode === "rename" ? t("dashboard.renameTitle") : t("dashboard.newTitle")}
          </DialogTitle>
          <DialogDescription>{t("dashboard.nameDesc")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="dashboard-name">{t("dashboard.nameLabel")}</Label>
            <Input
              id="dashboard-name"
              value={dialog?.value ?? ""}
              onChange={(event) => onValueChange(event.target.value)}
              placeholder={t("dashboard.namePlaceholder")}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!dialog?.value.trim()}>
              {dialog?.mode === "rename" ? <Check /> : <Plus />}
              {dialog?.mode === "rename" ? t("common.save") : t("common.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface DashboardDeleteConfirmProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  name: string
  onConfirm: () => void
}

/** Confirmation dialog for deleting the active dashboard. */
export function DashboardDeleteConfirm({
  open,
  onOpenChange,
  name,
  onConfirm,
}: DashboardDeleteConfirmProps) {
  const { t } = useI18n()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("dashboard.deleteTitle", { name })}
      description={t("dashboard.deleteDesc")}
      confirmLabel={t("common.delete")}
      confirmText={name}
      onConfirm={onConfirm}
    />
  )
}
