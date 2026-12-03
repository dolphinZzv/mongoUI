import * as React from "react"
import { toast } from "sonner"

import { SettingRow } from "@/components/settings/rows"
import { Switch } from "@/components/ui/switch"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"

/**
 * Catch error-tracking switch. The setting is fetched when the admin panel is
 * mounted and toggling reloads the page because the SDK loads at startup.
 */
export function ErrorTrackingRow() {
  const { t } = useI18n()
  const [enabled, setEnabled] = React.useState<boolean | null>(null)
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    void api
      .telemetrySettings()
      .then((value) => {
        if (!cancelled) setEnabled(value.errorTracking)
      })
      .catch(() => {
        if (!cancelled) setEnabled(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async (next: boolean) => {
    setSaving(true)
    try {
      const value = await api.updateTelemetrySettings(next)
      setEnabled(value.errorTracking)
      window.setTimeout(() => window.location.reload(), 250)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("settings.errorTrackingFailed"),
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingRow
      title={t("settings.errorTracking")}
      description={t("settings.errorTrackingDesc")}
      control={
        <Switch
          checked={enabled ?? false}
          disabled={saving}
          onCheckedChange={(value) => void toggle(value)}
        />
      }
    />
  )
}
