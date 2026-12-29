import * as React from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { Panel } from "@/components/settings/panel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import type { MemoryState } from "@/lib/types"

/** View and edit the persistent memory.md file read by the AI assistant. */
export function MemoryPanel() {
  const { t } = useI18n()
  const [data, setData] = React.useState<MemoryState | null>(null)
  const [content, setContent] = React.useState("")
  const [enabled, setEnabled] = React.useState(true)
  const [path, setPath] = React.useState("memory.md")
  const [maxChars, setMaxChars] = React.useState(24000)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)

  const apply = React.useCallback((next: MemoryState) => {
    setData(next)
    setContent(next.content ?? "")
    setEnabled(Boolean(next.settings?.enabled))
    setPath(next.settings?.path ?? "memory.md")
    setMaxChars(next.settings?.maxChars ?? 24000)
  }, [])

  React.useEffect(() => {
    let cancelled = false
    void api
      .getMemory()
      .then((next) => {
        if (!cancelled) apply(next)
      })
      .catch((err) => {
        if (!cancelled) toast.error(err instanceof Error ? err.message : t("memory.loadFailed"))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [apply, t])

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const next = await api.updateMemory({ content, enabled, path, maxChars })
      apply(next)
      toast.success(t("memory.saved"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("memory.saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const clear = async () => {
    if (saving) return
    setSaving(true)
    try {
      const next = await api.updateMemory({ content: "" })
      apply(next)
      toast.success(t("memory.cleared"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("memory.saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel title={t("memory.title")} description={t("memory.desc")}>
      {loading ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3.5 animate-spin" /> {t("common.loading")}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="space-y-1">
              <Label htmlFor="memory-enabled">{t("memory.enabled")}</Label>
              <p className="text-muted-foreground text-xs">{t("memory.enabledHint")}</p>
            </div>
            <Switch id="memory-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="memory-path">{t("memory.path")}</Label>
              <Input
                id="memory-path"
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="memory.md"
                className="font-mono text-xs"
              />
              <p className="text-muted-foreground text-xs">{t("memory.pathHint")}</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="memory-max">{t("memory.maxChars")}</Label>
              <Input
                id="memory-max"
                type="number"
                min={500}
                max={200000}
                value={maxChars}
                onChange={(event) => setMaxChars(Number(event.target.value) || 24000)}
              />
              <p className="text-muted-foreground text-xs">{t("memory.maxCharsHint")}</p>
            </div>
          </div>
          {data?.path ? (
            <p className="text-muted-foreground break-all font-mono text-[11px]">
              {t("memory.resolvedPath", { path: data.path })}
            </p>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="memory-content">{t("memory.content")}</Label>
            <Textarea
              id="memory-content"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={t("memory.contentPlaceholder")}
              className="min-h-56 font-mono text-xs"
              disabled={!enabled}
            />
            <p className="text-muted-foreground text-xs">
              {t("memory.chars", { count: content.length, max: maxChars })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {t("common.save")}
            </Button>
            <Button type="button" variant="outline" onClick={() => void clear()} disabled={saving || !content}>
              {t("memory.clear")}
            </Button>
          </div>
        </div>
      )}
    </Panel>
  )
}
