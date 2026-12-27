import * as React from "react"
import { Loader2 } from "lucide-react"

import { Panel } from "@/components/settings/panel"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import type { ChangelogResult } from "@/lib/types"

const KIND_STYLES: Record<string, string> = {
  feature: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  improvement: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  fix: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  breaking: "bg-destructive/15 text-destructive",
}

export function ChangelogPanel() {
  const { t } = useI18n()
  const [data, setData] = React.useState<ChangelogResult | null>(null)
  const [error, setError] = React.useState("")
  React.useEffect(() => {
    let cancelled = false
    void api
      .getChangelog(20)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t("changelog.loadFailed"))
      })
    return () => {
      cancelled = true
    }
  }, [t])
  return (
    <Panel title={t("changelog.title")} description={t("settings.changelogDesc")}>
      {!data && !error ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3.5 animate-spin" /> {t("common.loading")}
        </p>
      ) : null}
      {error ? <p className="text-destructive text-xs">{error}</p> : null}
      {data ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("changelog.currentVersion")}</span>
            <Badge variant="secondary" className="font-mono">
              v{String(data.currentVersion ?? "").replace(/^v/, "")}
            </Badge>
          </div>
          {data.entries.length === 0 ? (
            <p className="text-muted-foreground text-xs">{t("changelog.empty")}</p>
          ) : null}
          <div className="space-y-3">
            {data.entries.map((entry) => (
              <div key={entry.version} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono">
                    v{entry.version.replace(/^v/, "")}
                  </Badge>
                  <span className="text-sm font-medium">{entry.title}</span>
                  <span className="text-muted-foreground ml-auto text-[11px]">{entry.date}</span>
                </div>
                <ul className="mt-2 space-y-1.5">
                  {entry.changes.map((change, index) => (
                    <li key={index} className="flex items-start gap-2 text-xs">
                      <span
                        className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${KIND_STYLES[change.kind] ?? "bg-muted text-muted-foreground"}`}
                      >
                        {t(`changelog.kind.${change.kind}`)}
                      </span>
                      <span className="min-w-0 break-words">{change.text}</span>
                    </li>
                  ))}
                </ul>
                {entry.screenshots && entry.screenshots.length > 0 ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {entry.screenshots.map((shot) => (
                      <figure key={shot.url} className="overflow-hidden rounded-md border">
                        <img
                          src={shot.url}
                          alt={shot.alt}
                          loading="lazy"
                          className="bg-muted max-h-64 w-full object-cover"
                        />
                        {shot.caption ? (
                          <figcaption className="text-muted-foreground border-t px-2 py-1 text-[10px]">
                            {shot.caption}
                          </figcaption>
                        ) : null}
                      </figure>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Panel>
  )
}
