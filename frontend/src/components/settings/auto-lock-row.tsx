import * as React from "react"

import { useAuth } from "@/components/auth-gate"
import { SettingRow } from "@/components/settings/rows"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useI18n } from "@/lib/i18n"

const DEFAULT_ON_SECONDS = 60
const MIN_SECONDS = 5
const MAX_SECONDS = 24 * 60 * 60

/**
 * Idle auto-lock control. Disabled by default; when enabled the user can enter
 * any timeout in seconds (minimum 5) instead of choosing from fixed presets.
 */
export function AutoLockRow() {
  const { t } = useI18n()
  const { autoLockSeconds, setAutoLockSeconds } = useAuth()
  const enabled = autoLockSeconds > 0
  const lastEnabled = React.useRef(autoLockSeconds > 0 ? autoLockSeconds : DEFAULT_ON_SECONDS)
  const [draft, setDraft] = React.useState(String(lastEnabled.current))

  React.useEffect(() => {
    if (autoLockSeconds > 0) {
      lastEnabled.current = autoLockSeconds
      setDraft(String(autoLockSeconds))
    }
  }, [autoLockSeconds])

  const commit = () => {
    const value = Math.floor(Number(draft))
    if (!Number.isFinite(value) || value < MIN_SECONDS) {
      setDraft(String(enabled ? autoLockSeconds : lastEnabled.current))
      return
    }
    const next = Math.min(MAX_SECONDS, value)
    setAutoLockSeconds(next)
    setDraft(String(next))
  }

  return (
    <SettingRow
      title={t("lock.autoTitle")}
      description={t("lock.autoDesc")}
      control={
        <div className="flex items-center gap-2">
          <Switch
            checked={enabled}
            onCheckedChange={(checked) =>
              setAutoLockSeconds(checked ? lastEnabled.current : 0)
            }
            aria-label={t("lock.autoTitle")}
          />
          <Input
            type="number"
            min={MIN_SECONDS}
            max={MAX_SECONDS}
            step={1}
            value={draft}
            disabled={!enabled}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                commit()
              }
            }}
            className="h-8 w-20 text-right"
            aria-label={t("lock.autoSeconds")}
          />
          <span className="text-muted-foreground text-xs">{t("lock.seconds")}</span>
        </div>
      }
    />
  )
}
