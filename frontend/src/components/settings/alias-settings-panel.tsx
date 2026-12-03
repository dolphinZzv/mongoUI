import { CheckIcon, Loader2, MonitorIcon, Users } from "lucide-react"

import { Panel } from "@/components/settings/panel"
import { Button } from "@/components/ui/button"
import { refreshTeamAliases, setAliasMode, useAliasStore } from "@/lib/aliases"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** Settings → Aliases: choose browser-local or team-shared display names. */
export function AliasSettingsPanel() {
  const { t } = useI18n()
  const aliasStore = useAliasStore()
  const options = [
    {
      id: "local" as const,
      title: t("alias.modeLocal"),
      description: t("alias.modeLocalDesc"),
      icon: <MonitorIcon />,
    },
    {
      id: "team" as const,
      title: t("alias.modeTeam"),
      description: t("alias.modeTeamDesc"),
      icon: <Users />,
    },
  ]

  return (
    <Panel title={t("alias.settingsTitle")} description={t("alias.settingsDesc")}>
      <div className="grid gap-3 sm:grid-cols-2">
        {options.map((option) => {
          const active = aliasStore.mode === option.id
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setAliasMode(option.id)}
              aria-pressed={active}
              className={cn(
                "flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors",
                active
                  ? "border-primary bg-primary/5"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className="[&_svg]:size-4">{option.icon}</span>
                <span className="flex-1">{option.title}</span>
                {active ? <CheckIcon className="text-primary size-4" /> : null}
              </span>
              <span className="text-xs leading-relaxed">{option.description}</span>
            </button>
          )
        })}
      </div>

      {aliasStore.mode === "team" ? (
        <div className="space-y-2 rounded-lg border p-4 text-sm">
          {aliasStore.teamLoading ? (
            <p className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" />
              {t("alias.teamLoading")}
            </p>
          ) : aliasStore.teamError ? (
            <>
              <p className="text-destructive text-xs">
                {t("alias.teamError")}: {aliasStore.teamError}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshTeamAliases().catch(() => undefined)}
              >
                {t("common.retry")}
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground text-xs">{t("alias.teamWriteHint")}</p>
          )}
        </div>
      ) : null}
    </Panel>
  )
}
