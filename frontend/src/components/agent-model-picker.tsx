import * as React from "react"
import { Check, ChevronDown, Cpu, Loader2, RefreshCw } from "lucide-react"

import { useI18n } from "@/lib/i18n"
import type { AIModel, AIProfile, AIProvider } from "@/lib/types"
import { cn } from "@/lib/utils"

interface AgentModelPickerProps {
  provider: AIProvider | ""
  model: string
  profiles: AIProfile[]
  activeProfileId: string
  models: AIModel[]
  loadingModels: boolean
  modelsError: string
  switching: boolean
  busy: boolean
  onOpen: () => void
  onRefreshModels: () => void
  onSelectProfile: (id: string) => void
  onSelectModel: (model: string) => void
}

/** Header model/BYOK switcher for the floating AI chat dock. */
export function AgentModelPicker({
  provider,
  model,
  profiles,
  activeProfileId,
  models,
  loadingModels,
  modelsError,
  switching,
  busy,
  onOpen,
  onRefreshModels,
  onSelectProfile,
  onSelectModel,
}: AgentModelPickerProps) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [customModel, setCustomModel] = React.useState("")
  const rootRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [open])

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId)
  const label = model || activeProfile?.model || provider || t("agentDock.model")
  const title = activeProfile
    ? `${activeProfile.name}: ${provider} / ${model}`
    : `${provider} / ${model}`

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next) {
      setQuery("")
      setCustomModel("")
      onOpen()
    }
  }

  const filteredModels = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return models
    return models.filter((item) =>
      `${item.id} ${item.name ?? ""}`.toLowerCase().includes(needle),
    )
  }, [models, query])

  const chooseProfile = (id: string) => {
    onSelectProfile(id)
    setOpen(false)
  }

  const chooseModel = (next: string) => {
    const value = next.trim()
    if (!value) return
    onSelectModel(value)
    setOpen(false)
  }

  const disabled = switching || busy

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        disabled={switching}
        title={title}
        aria-label={t("agentDock.modelPicker")}
        aria-expanded={open}
        data-testid="agent-model-picker"
        className="bg-muted text-muted-foreground hover:text-foreground flex max-w-[150px] items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]"
      >
        {switching ? (
          <Loader2 className="size-3 shrink-0 animate-spin" />
        ) : (
          <Cpu className="size-3 shrink-0" />
        )}
        <span className="truncate">{label}</span>
        <ChevronDown className="size-2.5 shrink-0" />
      </button>

      {open ? (
        <div className="bg-popover text-popover-foreground absolute top-full right-0 z-50 mt-1 max-h-[min(70vh,420px)] w-80 overflow-y-auto rounded-md border p-2 text-xs shadow-lg">
          {profiles.length > 0 ? (
            <section className="space-y-1">
              <div className="text-muted-foreground px-1 text-[10px] font-medium tracking-wide uppercase">
                {t("agentDock.byokProfiles")}
              </div>
              {profiles.map((profile) => {
                const active = profile.id === activeProfileId
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => chooseProfile(profile.id)}
                    data-testid={`agent-profile-option-${profile.id}`}
                    className={cn(
                      "hover:bg-accent flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left disabled:opacity-50",
                      active && "bg-accent/60",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">
                        {profile.name}
                      </span>
                      <span className="text-muted-foreground block truncate font-mono text-[10px]">
                        {profile.provider}
                        {profile.model ? ` / ${profile.model}` : ""}
                      </span>
                    </span>
                    {active ? <Check className="text-primary size-3.5 shrink-0" /> : null}
                  </button>
                )
              })}
            </section>
          ) : null}

          {provider === "adk" ? (
            <p className="text-muted-foreground px-1 py-2 text-[11px]">
              {t("agentDock.adkModelHint")}
            </p>
          ) : (
            <section className={cn("space-y-1", profiles.length > 0 && "mt-2 border-t pt-2")}>
              <div className="flex items-center justify-between px-1">
                <span className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">
                  {t("agentDock.models")}
                </span>
                <button
                  type="button"
                  onClick={onRefreshModels}
                  disabled={loadingModels || switching}
                  title={t("agentDock.refreshModels")}
                  aria-label={t("agentDock.refreshModels")}
                  className="text-muted-foreground hover:text-foreground rounded p-0.5 disabled:opacity-50"
                >
                  <RefreshCw className={cn("size-3", loadingModels && "animate-spin")} />
                </button>
              </div>
              {models.length > 8 ? (
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("agentDock.modelFilterPlaceholder")}
                  className="border-input bg-background w-full rounded border px-2 py-1 text-[11px] outline-none"
                />
              ) : null}
              {loadingModels ? (
                <p className="text-muted-foreground flex items-center gap-1.5 px-1 py-1.5 text-[11px]">
                  <Loader2 className="size-3 animate-spin" /> {t("agentDock.modelsLoading")}
                </p>
              ) : modelsError ? (
                <p className="text-destructive px-1 py-1.5 text-[11px] break-words">
                  {modelsError}
                </p>
              ) : filteredModels.length === 0 ? (
                <p className="text-muted-foreground px-1 py-1.5 text-[11px]">
                  {t("agentDock.modelsEmpty")}
                </p>
              ) : (
                <div className="scrollbar-thin max-h-44 space-y-0.5 overflow-y-auto">
                  {filteredModels.map((item) => {
                    const active = item.id === model
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => chooseModel(item.id)}
                        data-testid={`agent-model-option-${item.id}`}
                        className={cn(
                          "hover:bg-accent flex w-full items-center gap-1.5 rounded px-2 py-1 text-left disabled:opacity-50",
                          active && "bg-accent/60",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[11px]">{item.id}</span>
                          {item.name && item.name !== item.id ? (
                            <span className="text-muted-foreground block truncate text-[10px]">
                              {item.name}
                            </span>
                          ) : null}
                        </span>
                        {active ? <Check className="text-primary size-3.5 shrink-0" /> : null}
                      </button>
                    )
                  })}
                </div>
              )}
              <form
                className="flex gap-1 border-t pt-1.5"
                onSubmit={(event) => {
                  event.preventDefault()
                  chooseModel(customModel)
                }}
              >
                <input
                  value={customModel}
                  onChange={(event) => setCustomModel(event.target.value)}
                  placeholder={t("agentDock.customModel")}
                  className="border-input bg-background min-w-0 flex-1 rounded border px-2 py-1 font-mono text-[11px] outline-none"
                />
                <button
                  type="submit"
                  disabled={disabled || !customModel.trim()}
                  className="bg-primary text-primary-foreground rounded px-2 py-1 text-[11px] disabled:opacity-50"
                >
                  {t("agentDock.applyModel")}
                </button>
              </form>
            </section>
          )}
        </div>
      ) : null}
    </div>
  )
}
