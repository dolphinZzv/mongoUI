import { CheckCircle2, Circle } from "lucide-react"

import { dismissOnboarding, useOnboarding, type OnboardingStep } from "@/lib/onboarding"
import { useI18n } from "@/lib/i18n"
import { Button } from "@/components/ui/button"

const STEP_KEYS: Record<OnboardingStep, { title: string; desc: string }> = {
  connection: { title: "onboarding.check.connection", desc: "onboarding.check.connectionDesc" },
  collection: { title: "onboarding.check.collection", desc: "onboarding.check.collectionDesc" },
  query: { title: "onboarding.check.query", desc: "onboarding.check.queryDesc" },
  chart: { title: "onboarding.check.chart", desc: "onboarding.check.chartDesc" },
}

/** Four-step first-run checklist with persisted progress. */
export function OnboardingChecklist() {
  const { t } = useI18n()
  const { steps, completed, total, allDone, dismissed } = useOnboarding()
  if (dismissed || allDone) return null
  return (
    <div className="bg-card mt-8 w-full rounded-2xl border p-6 text-left shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t("onboarding.checkTitle")}</h2>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">
          {t("onboarding.checkProgress", { done: completed, total })}
        </span>
      </div>
      <p className="text-muted-foreground mt-1 text-sm">{t("onboarding.checkDesc")}</p>
      <ol className="mt-5 space-y-3">
        {Object.entries(STEP_KEYS).map(([step, keys]) => {
          const done = steps[step as OnboardingStep]
          return (
            <li key={step} className="flex gap-3">
              {done ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Circle className="text-muted-foreground mt-0.5 size-5 shrink-0" />
              )}
              <div className="min-w-0">
                <p className={done ? "text-muted-foreground text-sm line-through" : "text-sm font-medium"}>
                  {t(keys.title)}
                </p>
                <p className="text-muted-foreground text-xs">{t(keys.desc)}</p>
              </div>
            </li>
          )
        })}
      </ol>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent("mongoui-open-connection"))}>
          {t("app.newConnection")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => window.dispatchEvent(new CustomEvent("mongoui-open-palette"))}
        >
          {t("palette.open")}
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={dismissOnboarding}>
          {t("onboarding.dismiss")}
        </Button>
      </div>
    </div>
  )
}
