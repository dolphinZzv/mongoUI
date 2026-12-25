import { WifiOff } from "lucide-react"

import { useOnlineStatus } from "@/hooks/useOnlineStatus"
import { useI18n } from "@/lib/i18n"

/** Full-width status strip when the browser loses network connectivity. */
export function OfflineBanner() {
  const online = useOnlineStatus()
  const { t } = useI18n()
  if (online) return null
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300"
    >
      <WifiOff className="size-3.5" />
      {t("app.offlineHint")}
    </div>
  )
}
