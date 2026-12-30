import { Loader2, Trash2 } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useI18n } from "@/lib/i18n"
import type { AIProfile } from "@/lib/types"

interface AIProfilesSectionProps {
  profiles: AIProfile[]
  activeProfileId: string
  profileName: string
  onProfileNameChange: (value: string) => void
  profileBusy: boolean
  provider: string
  onSave: () => void
  onSelect: (id: string) => void
  onDelete: (id: string) => void
}

/** Named encrypted BYOK profile list/management block for AI settings. */
export function AIProfilesSection({
  profiles,
  activeProfileId,
  profileName,
  onProfileNameChange,
  profileBusy,
  provider,
  onSave,
  onSelect,
  onDelete,
}: AIProfilesSectionProps) {
  const { t } = useI18n()
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <div className="space-y-1">
        <Label>{t("ai.profilesTitle")}</Label>
        <p className="text-muted-foreground text-xs">{t("ai.profilesHint")}</p>
      </div>
      {profiles.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t("ai.profilesEmpty")}</p>
      ) : (
        <div className="space-y-1.5">
          {profiles.map((profile) => {
            const active = profile.id === activeProfileId
            const masked = profile.apiKeyMasked || profile.adkTokenMasked
            return (
              <div
                key={profile.id}
                className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5 text-xs"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {profile.name}
                  <span className="text-muted-foreground ml-1 font-normal">
                    {profile.provider}
                    {profile.model ? ` / ${profile.model}` : ""}
                  </span>
                </span>
                {masked ? (
                  <span className="text-muted-foreground font-mono text-[10px]">{masked}</span>
                ) : null}
                {active ? (
                  <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                    {t("ai.activeProfile")}
                  </Badge>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={profileBusy}
                    onClick={() => onSelect(profile.id)}
                  >
                    {t("ai.useProfile")}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="h-6 w-6"
                  disabled={profileBusy}
                  onClick={() => onDelete(profile.id)}
                  title={t("ai.deleteProfile")}
                  aria-label={t("ai.deleteProfile")}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            )
          })}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          value={profileName}
          onChange={(event) => onProfileNameChange(event.target.value)}
          placeholder={t("ai.profilePlaceholder")}
          className="max-w-xs"
        />
        <Button
          type="button"
          variant="outline"
          onClick={onSave}
          disabled={!profileName.trim() || !provider || profileBusy}
        >
          {profileBusy ? <Loader2 className="animate-spin" /> : null}
          {t("ai.saveProfile")}
        </Button>
      </div>
    </div>
  )
}
