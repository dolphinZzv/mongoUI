import * as React from "react"
import { ChevronLeft, ChevronRight, Copy, Pencil, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { JsonView } from "@/components/json-view"
import { copyToClipboard } from "@/lib/clipboard"
import { useI18n } from "@/lib/i18n"
import { prettyJSON } from "@/lib/mongo"
import type { MongoDocument } from "@/lib/types"

interface DocumentDetailDrawerProps {
  doc: MongoDocument | null
  index: number
  total: number
  readOnly: boolean
  onClose: () => void
  onPrev: () => void
  onNext: () => void
  onEdit: (doc: MongoDocument) => void
  onDelete: (doc: MongoDocument) => void
}

/** Right-side read-only detail drawer for one document in the current page. */
export function DocumentDetailDrawer({
  doc,
  index,
  total,
  readOnly,
  onClose,
  onPrev,
  onNext,
  onEdit,
  onDelete,
}: DocumentDetailDrawerProps) {
  const { t } = useI18n()
  const id = React.useMemo(() => {
    if (!doc || !("_id" in doc)) return null
    const raw = doc._id
    if (typeof raw === "string") return raw
    if (raw && typeof raw === "object" && "$oid" in raw) {
      return String((raw as { $oid: unknown }).$oid)
    }
    return JSON.stringify(raw)
  }, [doc])
  return (
    <Dialog open={doc !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent
        showCloseButton={false}
        className="fixed inset-y-0 top-0 right-0 left-auto flex h-full max-h-none w-full max-w-xl translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-l p-0 sm:max-w-xl"
      >
        {doc ? (
          <>
            <DialogHeader className="flex-row items-start gap-3 border-b px-4 py-3 text-left">
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-sm">{t("docs.detailTitle")}</DialogTitle>
                <DialogDescription className="mt-1 truncate font-mono text-[11px]">
                  {id ?? "—"} · {t("docs.detailPosition", { index: index + 1, total })}
                </DialogDescription>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={onPrev}
                  disabled={index <= 0}
                  title={t("docs.prevDocument")}
                  aria-label={t("docs.prevDocument")}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={onNext}
                  disabled={index >= total - 1}
                  title={t("docs.nextDocument")}
                  aria-label={t("docs.nextDocument")}
                >
                  <ChevronRight />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    void copyToClipboard(prettyJSON(doc)).then((ok) =>
                      ok
                        ? toast.success(t("docs.copyOk"))
                        : toast.error(t("common.copyFailed")),
                    )
                  }}
                  title={t("docs.copyJson")}
                  aria-label={t("docs.copyJson")}
                >
                  <Copy />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly}
                  onClick={() => onEdit(doc)}
                  title={t("docs.editDocument")}
                  aria-label={t("docs.editDocument")}
                >
                  <Pencil />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly || !id}
                  onClick={() => onDelete(doc)}
                  title={t("common.delete")}
                  aria-label={t("common.delete")}
                >
                  <Trash2 />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={onClose}
                  title={t("common.close")}
                  aria-label={t("common.close")}
                >
                  <X />
                </Button>
              </div>
            </DialogHeader>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-auto p-4">
              <JsonView value={doc} maxHeight="none" />
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
