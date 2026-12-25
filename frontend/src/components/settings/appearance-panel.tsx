import * as React from "react"
import { Clock, Languages, MonitorIcon, MoonIcon, Rows3, SunIcon } from "lucide-react"

import { Panel } from "@/components/settings/panel"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  LOCAL_TIME_ZONE,
  UTC_TIME_ZONE,
  supportedTimeZones,
  useDateTimeZone,
  writeDateTimeZone,
} from "@/lib/dateTime"
import { readDefaultPageSize, writeDefaultPageSize, PAGE_SIZE_OPTIONS } from "@/lib/displayPrefs"
import { LOCALES, useI18n } from "@/lib/i18n"
import { useTheme, type Theme } from "@/lib/theme"
import { cn } from "@/lib/utils"

const THEME_OPTIONS: { value: Theme; labelKey: string; icon: React.ReactNode }[] = [
  { value: "light", labelKey: "theme.light", icon: <SunIcon /> },
  { value: "dark", labelKey: "theme.dark", icon: <MoonIcon /> },
  { value: "system", labelKey: "theme.system", icon: <MonitorIcon /> },
]

/** Settings → Appearance: theme, language and date/time zone. */
export function AppearancePanel() {
  const { t, locale, setLocale } = useI18n()
  const { theme, setTheme } = useTheme()
  const timeZones = React.useMemo(() => supportedTimeZones(), [])
  const dateTimeZone = useDateTimeZone()
  const [pageSize, setPageSize] = React.useState(() => readDefaultPageSize())

  return (
    <Panel title={t("settings.section.appearance")} description={t("settings.appearanceDesc")}>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("theme.title")}</p>
        <div className="grid grid-cols-3 gap-2">
          {THEME_OPTIONS.map((option) => {
            const active = theme === option.value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setTheme(option.value)}
                aria-pressed={active}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-lg border p-3 text-sm transition-colors",
                  active
                    ? "border-primary bg-primary/5 text-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <span className="[&_svg]:size-5">{option.icon}</span>
                <span>{t(option.labelKey)}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Languages className="size-4" /> {t("lang.label")}
        </p>
        <Select value={locale} onValueChange={(value) => setLocale(value as typeof locale)}>
          <SelectTrigger className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCALES.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4" /> {t("settings.dateTimeZone")}
        </p>
        <Select value={dateTimeZone} onValueChange={writeDateTimeZone}>
          <SelectTrigger className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value={LOCAL_TIME_ZONE}>{t("dateTime.local")}</SelectItem>
            <SelectItem value={UTC_TIME_ZONE}>{t("dateTime.utc")}</SelectItem>
            {timeZones
              .filter((zone) => zone !== "UTC")
              .map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {zone}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">{t("settings.dateTimeZoneHint")}</p>
      </div>

      <div className="grid gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Rows3 className="size-4" /> {t("settings.defaultPageSize")}
        </p>
        <Select
          value={String(pageSize)}
          onValueChange={(value) => {
            const next = Number(value)
            setPageSize(next)
            writeDefaultPageSize(next)
          }}
        >
          <SelectTrigger className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZE_OPTIONS.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {t("settings.pageSizeOption", { count: size })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">{t("settings.defaultPageSizeHint")}</p>
      </div>
    </Panel>
  )
}
