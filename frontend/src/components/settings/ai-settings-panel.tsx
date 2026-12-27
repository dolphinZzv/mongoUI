import * as React from "react"
import { Loader2, RefreshCw, Trash2, TriangleAlert } from "lucide-react"
import { toast } from "sonner"

import { Panel } from "@/components/settings/panel"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"
import { AI_PROVIDER_PRESETS, newOpenCodeSessionId } from "@/lib/aiProviderPresets"
import { useI18n } from "@/lib/i18n"
import type {
  AIModel,
  AIProfile,
  AIProvider,
  AISettings,
  AISettingsInput,
  OpenAIAPIMode,
} from "@/lib/types"

interface AIFormState {
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  openCodeSessionID: string
  systemPrompt: string
  chatHistoryMode: "local" | "server"
  allowAgentJS: boolean
  allowAgentScript: boolean
  handoffMode: "auto" | "manual"
  handoffMessageThreshold: number
  handoffTokenThreshold: number
  handoffCharThreshold: number
  handoffPrompt: string
  agentMaxSteps: number
  agentTurnTimeoutSeconds: number
  agentCommandWaitSeconds: number
  agentScriptTimeoutSeconds: number
  agentToolResultMaxChars: number
  handoffTimeoutSeconds: number
  handoffTranscriptMaxChars: number
  handoffSummaryMaxChars: number
  aiRequestTimeoutSeconds: number
}

const EMPTY_FORM: AIFormState = {
  provider: "",
  baseURL: "",
  model: "",
  apiMode: "",
  adkEndpoint: "",
  adkAppName: "",
  adkUserID: "",
  openCodeSessionID: "",
  systemPrompt: "",
  chatHistoryMode: "local",
  allowAgentJS: false,
  allowAgentScript: false,
  handoffMode: "auto",
  handoffMessageThreshold: 32,
  handoffTokenThreshold: 20000,
  handoffCharThreshold: 80000,
  handoffPrompt: "",
  agentMaxSteps: 12,
  agentTurnTimeoutSeconds: 180,
  agentCommandWaitSeconds: 45,
  agentScriptTimeoutSeconds: 60,
  agentToolResultMaxChars: 24000,
  handoffTimeoutSeconds: 60,
  handoffTranscriptMaxChars: 60000,
  handoffSummaryMaxChars: 12000,
  aiRequestTimeoutSeconds: 90,
}

function formFromSettings(settings: AISettings): AIFormState {
  return {
    provider: settings.provider,
    baseURL: settings.baseURL,
    model: settings.model,
    apiMode: settings.apiMode || (settings.provider === "openai" ? "chat" : ""),
    adkEndpoint: settings.adkEndpoint,
    adkAppName: settings.adkAppName,
    adkUserID: settings.adkUserID,
    openCodeSessionID: settings.openCodeSessionID ?? "",
    systemPrompt: settings.systemPrompt ?? "",
    chatHistoryMode: settings.chatHistoryMode === "server" ? "server" : "local",
    allowAgentJS: Boolean(settings.allowAgentJS),
    allowAgentScript: Boolean(settings.allowAgentScript),
    handoffMode: settings.handoffMode === "manual" ? "manual" : "auto",
    handoffMessageThreshold: settings.handoffMessageThreshold || 32,
    handoffTokenThreshold: settings.handoffTokenThreshold || 20000,
    handoffCharThreshold: settings.handoffCharThreshold || 80000,
    handoffPrompt: settings.handoffPrompt ?? "",
    agentMaxSteps: settings.agentMaxSteps ?? 12,
    agentTurnTimeoutSeconds: settings.agentTurnTimeoutSeconds || 180,
    agentCommandWaitSeconds: settings.agentCommandWaitSeconds || 45,
    agentScriptTimeoutSeconds: settings.agentScriptTimeoutSeconds || 60,
    agentToolResultMaxChars: settings.agentToolResultMaxChars || 24000,
    handoffTimeoutSeconds: settings.handoffTimeoutSeconds || 60,
    handoffTranscriptMaxChars: settings.handoffTranscriptMaxChars || 60000,
    handoffSummaryMaxChars: settings.handoffSummaryMaxChars || 12000,
    aiRequestTimeoutSeconds: settings.aiRequestTimeoutSeconds || 90,
  }
}

/**
 * Per-account BYOK configuration. Self-contained: it loads the signed-in
 * account's profile on mount, so the settings dialog only has to render it.
 */
export function AISettingsPanel() {
  const { t } = useI18n()
  const [ai, setAI] = React.useState<AISettings | null>(null)
  const [form, setForm] = React.useState<AIFormState>(EMPTY_FORM)
  const [apiKey, setAPIKey] = React.useState("")
  const [adkToken, setADKToken] = React.useState("")
  const [clearAPIKey, setClearAPIKey] = React.useState(false)
  const [clearADKToken, setClearADKToken] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [models, setModels] = React.useState<AIModel[]>([])
  const [loadingModels, setLoadingModels] = React.useState(false)
  const [presetId, setPresetId] = React.useState("")
  const autoFetchedModels = React.useRef("")
  const [pendingDanger, setPendingDanger] = React.useState<"js" | "script" | null>(null)
  const [profiles, setProfiles] = React.useState<AIProfile[]>([])
  const [activeProfileId, setActiveProfileId] = React.useState("")
  const [profileName, setProfileName] = React.useState("")
  const [profileBusy, setProfileBusy] = React.useState(false)

  const apply = React.useCallback((settings: AISettings) => {
    setAI(settings)
    setForm(formFromSettings(settings))
    setPresetId("")
    setAPIKey("")
    setADKToken("")
    setClearAPIKey(false)
    setClearADKToken(false)
  }, [])

  const refresh = React.useCallback(async () => {
    try {
      apply(await api.getAISettings())
    } catch {
      toast.error(t("ai.loadFailed"))
    }
  }, [apply, t])

  const refreshProfiles = React.useCallback(async () => {
    try {
      const result = await api.listAIProfiles()
      setProfiles(Array.isArray(result.profiles) ? result.profiles : [])
      setActiveProfileId(result.activeProfileId ?? "")
    } catch {
      /* profiles are optional and should not block the AI settings form */
    }
  }, [])

  React.useEffect(() => {
    void refresh()
    void refreshProfiles()
  }, [refresh, refreshProfiles])

  const input = (): AISettingsInput => ({
    provider: form.provider,
    baseURL: form.baseURL,
    model: form.model,
    apiMode: form.apiMode,
    apiKey: apiKey.trim() || undefined,
    clearAPIKey,
    adkEndpoint: form.adkEndpoint,
    adkAppName: form.adkAppName,
    adkUserID: form.adkUserID,
    adkToken: adkToken.trim() || undefined,
    clearADKToken,
    openCodeSessionID: form.openCodeSessionID,
    systemPrompt: form.systemPrompt,
    chatHistoryMode: form.chatHistoryMode,
    allowAgentJS: form.allowAgentJS,
    allowAgentScript: form.allowAgentScript,
    handoffMode: form.handoffMode,
    handoffMessageThreshold: form.handoffMessageThreshold,
    handoffTokenThreshold: form.handoffTokenThreshold,
    handoffCharThreshold: form.handoffCharThreshold,
    handoffPrompt: form.handoffPrompt,
    agentMaxSteps: form.agentMaxSteps,
    agentTurnTimeoutSeconds: form.agentTurnTimeoutSeconds,
    agentCommandWaitSeconds: form.agentCommandWaitSeconds,
    agentScriptTimeoutSeconds: form.agentScriptTimeoutSeconds,
    agentToolResultMaxChars: form.agentToolResultMaxChars,
    handoffTimeoutSeconds: form.handoffTimeoutSeconds,
    handoffTranscriptMaxChars: form.handoffTranscriptMaxChars,
    handoffSummaryMaxChars: form.handoffSummaryMaxChars,
    aiRequestTimeoutSeconds: form.aiRequestTimeoutSeconds,
  })

  const fetchModels = async (silent = false) => {
    if (!form.provider || form.provider === "adk" || loadingModels) return
    setLoadingModels(true)
    try {
      const result = await api.listAIModels(input())
      setModels(result.models)
      if (result.models.length === 0) {
        if (!silent) toast.info(t("ai.modelsEmpty"))
      } else {
        if (!silent) toast.success(t("ai.modelsLoaded", { count: result.models.length }))
        setForm((prev) =>
          prev.model ? prev : { ...prev, model: result.models[0].id },
        )
      }
    } catch (err) {
      // Auto-load on settings open stays quiet; the Load models button reports errors.
      if (!silent) toast.error(err instanceof Error ? err.message : t("ai.modelsFailed"))
    } finally {
      setLoadingModels(false)
    }
  }

  React.useEffect(() => {
    if (!ai?.hasAPIKey || !form.provider || form.provider === "adk") return
    const key = `${ai.provider}|${ai.baseURL}|${ai.model}`
    if (autoFetchedModels.current === key) return
    autoFetchedModels.current = key
    void fetchModels(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai])

  const test = async () => {
    if (!form.provider || testing) return
    setTesting(true)
    try {
      const result = await api.testAISettings(input())
      const label = result.model ? `${result.provider} / ${result.model}` : result.provider
      toast.success(t("ai.testOk", { provider: label }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("ai.testFailed"))
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    if (!form.provider || saving) return
    const wasAllowJS = Boolean(ai?.allowAgentJS)
    const wasAllowScript = Boolean(ai?.allowAgentScript)
    setSaving(true)
    try {
      apply(await api.updateAISettings(input()))
      const warnings: string[] = []
      if (form.allowAgentJS && !wasAllowJS) warnings.push(t("ai.allowAgentJSEnabledWarning"))
      if (form.allowAgentScript && !wasAllowScript) {
        warnings.push(t("ai.allowAgentScriptEnabledWarning"))
      }
      if (warnings.length > 0) {
        toast.warning(warnings.join(" "))
      } else {
        toast.success(t("ai.saved"))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("ai.saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const applyPreset = (value: string) => {
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === value)
    if (!preset) {
      setPresetId("")
      return
    }
    setPresetId(preset.id)
    setModels([])
    autoFetchedModels.current = ""
    const openCode = preset.baseURL.includes("opencode.ai")
    setForm((prev) => ({
      ...prev,
      provider: preset.provider,
      baseURL: preset.baseURL,
      model: preset.model,
      apiMode: preset.provider === "openai" || preset.provider === "opencode" ? "chat" : "",
      openCodeSessionID: openCode ? prev.openCodeSessionID || newOpenCodeSessionId() : "",
    }))
  }

  const saveCurrentProfile = async () => {
    const name = profileName.trim()
    if (!name || !form.provider || profileBusy) return
    setProfileBusy(true)
    try {
      await api.saveAIProfile({
        name,
        provider: form.provider,
        baseURL: form.baseURL,
        model: form.model,
        apiMode: form.apiMode,
        apiKey: apiKey.trim() || undefined,
        adkEndpoint: form.adkEndpoint,
        adkAppName: form.adkAppName,
        adkUserID: form.adkUserID,
        adkToken: adkToken.trim() || undefined,
        openCodeSessionID: form.openCodeSessionID,
      })
      setProfileName("")
      await refreshProfiles()
      toast.success(t("ai.profileSaved"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("ai.profileSaveFailed"))
    } finally {
      setProfileBusy(false)
    }
  }

  const selectProfile = async (id: string) => {
    if (profileBusy) return
    setProfileBusy(true)
    try {
      const result = await api.selectAIProfile(id)
      apply(result.settings)
      await refreshProfiles()
      toast.success(t("ai.profileSelected"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("ai.profileSelectFailed"))
    } finally {
      setProfileBusy(false)
    }
  }

  const removeProfile = async (id: string) => {
    if (profileBusy) return
    setProfileBusy(true)
    try {
      await api.deleteAIProfile(id)
      await refreshProfiles()
      toast.success(t("ai.profileDeleted"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("ai.profileDeleteFailed"))
    } finally {
      setProfileBusy(false)
    }
  }

  return (
    <Panel title={t("settings.section.ai")} description={t("ai.desc")}>
      {ai === null ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3.5 animate-spin" /> {t("common.loading")}
        </p>
      ) : (
        <div className="space-y-4">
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
                          onClick={() => void selectProfile(profile.id)}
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
                        onClick={() => void removeProfile(profile.id)}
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
                onChange={(event) => setProfileName(event.target.value)}
                placeholder={t("ai.profilePlaceholder")}
                className="max-w-xs"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void saveCurrentProfile()}
                disabled={!profileName.trim() || !form.provider || profileBusy}
              >
                {profileBusy ? <Loader2 className="animate-spin" /> : null}
                {t("ai.saveProfile")}
              </Button>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>{t("ai.providerPreset")}</Label>
            <Select value={presetId || "custom"} onValueChange={applyPreset}>
              <SelectTrigger className="w-full sm:w-96">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="custom">{t("ai.providerPreset.custom")}</SelectItem>
                {AI_PROVIDER_PRESETS.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">{t("ai.providerPresetHint")}</p>
          </div>

          <div className="grid gap-1.5">
            <Label>{t("ai.provider")}</Label>
            <Select
              value={form.provider || undefined}
              onValueChange={(value) => {
                setModels([])
                setPresetId("")
                autoFetchedModels.current = ""
                setForm((prev) => ({
                  ...prev,
                  provider: value as AIProvider,
                  baseURL: "",
                  model: "",
                  apiMode: value === "openai" || value === "opencode" ? "chat" : "",
                  openCodeSessionID: "",
                }))
              }}
            >
              <SelectTrigger className="w-full sm:w-72">
                <SelectValue placeholder={t("ai.provider")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai">{t("ai.provider.openai")}</SelectItem>
                <SelectItem value="gemini">{t("ai.provider.gemini")}</SelectItem>
                <SelectItem value="anthropic">{t("ai.provider.anthropic")}</SelectItem>
                <SelectItem value="opencode">{t("ai.provider.opencode")}</SelectItem>
                <SelectItem value="adk">{t("ai.provider.adk")}</SelectItem>
              </SelectContent>
            </Select>
            {form.provider === "adk" ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                {t("ai.adkAgentUnsupported")}
              </p>
            ) : null}
          </div>

          {form.provider === "adk" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="ai-adk-endpoint">{t("ai.adkEndpoint")}</Label>
                <Input
                  id="ai-adk-endpoint"
                  value={form.adkEndpoint}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, adkEndpoint: event.target.value }))
                  }
                  placeholder="http://127.0.0.1:8000"
                  className="font-mono text-xs"
                />
                <p className="text-muted-foreground text-xs">{t("ai.adkEndpointHint")}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="ai-adk-app">{t("ai.adkAppName")}</Label>
                  <Input
                    id="ai-adk-app"
                    value={form.adkAppName}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, adkAppName: event.target.value }))
                    }
                    placeholder="mongoui"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ai-adk-user">{t("ai.adkUserID")}</Label>
                  <Input
                    id="ai-adk-user"
                    value={form.adkUserID}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, adkUserID: event.target.value }))
                    }
                    placeholder="mongoui"
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <Label htmlFor="ai-adk-token">{t("ai.adkToken")}</Label>
                  {ai.hasADKToken ? (
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      {t("ai.keyStored")}
                    </Badge>
                  ) : null}
                </div>
                <Input
                  id="ai-adk-token"
                  type="password"
                  value={adkToken}
                  onChange={(event) => setADKToken(event.target.value)}
                  placeholder={ai.hasADKToken ? "••••••••" : t("ai.adkToken")}
                  autoComplete="off"
                />
                <p className="text-muted-foreground text-xs">{t("ai.adkTokenHint")}</p>
                {ai.hasADKToken ? (
                  <label className="flex items-center gap-2 text-xs">
                    <Switch checked={clearADKToken} onCheckedChange={setClearADKToken} />
                    {t("ai.clearToken")}
                  </label>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="ai-base-url">{t("ai.baseURL")}</Label>
                <Input
                  id="ai-base-url"
                  value={form.baseURL}
                  onChange={(event) => {
                    setPresetId("")
                    setForm((prev) => ({ ...prev, baseURL: event.target.value }))
                  }}
                  placeholder={
                    form.provider === "gemini"
                      ? "https://generativelanguage.googleapis.com/v1beta"
                      : form.provider === "anthropic"
                        ? "https://api.anthropic.com/v1"
                        : form.provider === "opencode"
                          ? "https://opencode.ai/inference/openai/v1"
                          : "https://api.openai.com/v1"
                  }
                  className="font-mono text-xs"
                />
                <p className="text-muted-foreground text-xs">{t("ai.baseURLHint")}</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ai-model">{t("ai.model")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="ai-model"
                    list="ai-model-options"
                    value={form.model}
                    onChange={(event) => {
                      setPresetId("")
                      setForm((prev) => ({ ...prev, model: event.target.value }))
                    }}
                    placeholder={
                      form.provider === "gemini"
                        ? "gemini-2.5-flash"
                        : form.provider === "anthropic"
                          ? "claude-sonnet-4-5"
                          : form.provider === "opencode"
                            ? "big-pickle"
                            : "gpt-4o-mini"
                    }
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void fetchModels()}
                    disabled={loadingModels}
                  >
                    {loadingModels ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <RefreshCw />
                    )}
                    {t("ai.fetchModels")}
                  </Button>
                </div>
                <datalist id="ai-model-options">
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name && model.name !== model.id ? model.name : undefined}
                    </option>
                  ))}
                </datalist>
                <p className="text-muted-foreground text-xs">{t("ai.modelHint")}</p>
              </div>
              {form.provider === "openai" ? (
                <div className="grid gap-1.5">
                  <Label>{t("ai.apiMode")}</Label>
                  <Select
                    value={form.apiMode || "chat"}
                    onValueChange={(value) =>
                      setForm((prev) => ({ ...prev, apiMode: value as OpenAIAPIMode }))
                    }
                  >
                    <SelectTrigger className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="chat">{t("ai.apiMode.chat")}</SelectItem>
                      <SelectItem value="responses">{t("ai.apiMode.responses")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-muted-foreground text-xs">{t("ai.apiModeHint")}</p>
                </div>
              ) : null}

              <div className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <Label htmlFor="ai-api-key">{t("ai.apiKey")}</Label>
                  {ai.hasAPIKey ? (
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      {t("ai.keyStored")}
                    </Badge>
                  ) : null}
                </div>
                <Input
                  id="ai-api-key"
                  type="password"
                  value={apiKey}
                  onChange={(event) => setAPIKey(event.target.value)}
                  placeholder={
                    ai.hasAPIKey
                      ? "••••••••"
                      : form.provider === "anthropic"
                        ? "sk-ant-..."
                        : form.provider === "opencode"
                          ? "OPENCODE_API_KEY"
                          : "sk-..."
                  }
                  autoComplete="off"
                />
                <p className="text-muted-foreground text-xs">{t("ai.apiKeyHint")}</p>
                {ai.hasAPIKey ? (
                  <label className="flex items-center gap-2 text-xs">
                    <Switch checked={clearAPIKey} onCheckedChange={setClearAPIKey} />
                    {t("ai.clearKey")}
                  </label>
                ) : null}
              </div>
              {form.provider === "opencode" || form.baseURL.includes("opencode.ai") ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="ai-opencode-session">{t("ai.openCodeSessionID")}</Label>
                  <div className="flex gap-2">
                    <Input
                      id="ai-opencode-session"
                      value={form.openCodeSessionID}
                      onChange={(event) => {
                        setPresetId("")
                        setForm((prev) => ({
                          ...prev,
                          openCodeSessionID: event.target.value,
                        }))
                      }}
                      placeholder="ses_..."
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          openCodeSessionID: newOpenCodeSessionId(),
                        }))
                      }
                    >
                      {t("ai.generateSessionID")}
                    </Button>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {t("ai.openCodeSessionIDHint")}
                  </p>
                </div>
              ) : null}
            </>
          )}

          <div className="grid gap-1.5">
            <Label>{t("ai.chatHistoryMode")}</Label>
            <Select
              value={form.chatHistoryMode}
              onValueChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  chatHistoryMode: value as "local" | "server",
                }))
              }
            >
              <SelectTrigger className="w-full sm:w-72">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">{t("ai.chatHistoryMode.local")}</SelectItem>
                <SelectItem value="server">{t("ai.chatHistoryMode.server")}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">{t("ai.chatHistoryModeHint")}</p>
          </div>

          <div className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="ai-handoff-mode">{t("ai.handoffTitle")}</Label>
                <p className="text-muted-foreground text-xs">{t("ai.handoffModeHint")}</p>
              </div>
              <Select
                value={form.handoffMode}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    handoffMode: value as "auto" | "manual",
                  }))
                }
              >
                <SelectTrigger id="ai-handoff-mode" className="w-48 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t("ai.handoffMode.auto")}</SelectItem>
                  <SelectItem value="manual">{t("ai.handoffMode.manual")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="ai-handoff-messages">{t("ai.handoffMessageThreshold")}</Label>
                <Input
                  id="ai-handoff-messages"
                  type="number"
                  min={4}
                  max={500}
                  value={form.handoffMessageThreshold}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      handoffMessageThreshold:
                        event.target.value === "" ? 0 : Number(event.target.value),
                    }))
                  }
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ai-handoff-tokens">{t("ai.handoffTokenThreshold")}</Label>
                <Input
                  id="ai-handoff-tokens"
                  type="number"
                  min={1000}
                  max={500000}
                  step={1000}
                  value={form.handoffTokenThreshold}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      handoffTokenThreshold:
                        event.target.value === "" ? 0 : Number(event.target.value),
                    }))
                  }
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ai-handoff-chars">{t("ai.handoffCharThreshold")}</Label>
                <Input
                  id="ai-handoff-chars"
                  type="number"
                  min={4000}
                  max={2000000}
                  step={1000}
                  value={form.handoffCharThreshold}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      handoffCharThreshold:
                        event.target.value === "" ? 0 : Number(event.target.value),
                    }))
                  }
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">{t("ai.handoffThresholdHint")}</p>
            <div className="grid gap-1.5">
              <Label htmlFor="ai-handoff-prompt">{t("ai.handoffPrompt")}</Label>
              <Textarea
                id="ai-handoff-prompt"
                value={form.handoffPrompt}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, handoffPrompt: event.target.value }))
                }
                placeholder={t("ai.handoffPromptPlaceholder")}
                className="min-h-20 font-mono text-xs"
                maxLength={8000}
              />
              <p className="text-muted-foreground text-xs">{t("ai.handoffPromptHint")}</p>
            </div>
          </div>

          <div className="grid gap-3 rounded-lg border p-3">
            <div className="space-y-1">
              <Label>{t("ai.limitsTitle")}</Label>
              <p className="text-muted-foreground text-xs">{t("ai.limitsHint")}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { key: "agentMaxSteps", label: t("ai.agentMaxSteps"), min: 0, max: 100, step: 1 },
                { key: "agentTurnTimeoutSeconds", label: t("ai.agentTurnTimeoutSeconds"), min: 10, max: 3600, step: 10 },
                { key: "agentCommandWaitSeconds", label: t("ai.agentCommandWaitSeconds"), min: 5, max: 300, step: 5 },
                { key: "aiRequestTimeoutSeconds", label: t("ai.aiRequestTimeoutSeconds"), min: 10, max: 600, step: 10 },
                { key: "agentScriptTimeoutSeconds", label: t("ai.agentScriptTimeoutSeconds"), min: 5, max: 3600, step: 10 },
                { key: "agentToolResultMaxChars", label: t("ai.agentToolResultMaxChars"), min: 1000, max: 200000, step: 1000 },
                { key: "handoffTimeoutSeconds", label: t("ai.handoffTimeoutSeconds"), min: 10, max: 3600, step: 10 },
                { key: "handoffTranscriptMaxChars", label: t("ai.handoffTranscriptMaxChars"), min: 2000, max: 500000, step: 1000 },
                { key: "handoffSummaryMaxChars", label: t("ai.handoffSummaryMaxChars"), min: 500, max: 100000, step: 500 },
              ].map((field) => (
                <div key={field.key} className="grid gap-1.5">
                  <Label htmlFor={`ai-${field.key}`}>{field.label}</Label>
                  <Input
                    id={`ai-${field.key}`}
                    type="number"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={form[field.key as keyof typeof form] as number}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        [field.key]: event.target.value === "" ? 0 : Number(event.target.value),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="ai-allow-agent-js" className="flex items-center gap-1.5">
                  <TriangleAlert className="size-3.5 text-amber-500" />
                  {t("ai.allowAgentJS")}
                </Label>
                <p className="text-muted-foreground text-xs">{t("ai.allowAgentJSHint")}</p>
              </div>
              <Switch
                id="ai-allow-agent-js"
                checked={form.allowAgentJS}
                onCheckedChange={(checked) => {
                  if (checked) {
                    setPendingDanger("js")
                  } else {
                    setForm((prev) => ({ ...prev, allowAgentJS: false }))
                  }
                }}
              />
            </div>
            {form.allowAgentJS ? (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{t("ai.allowAgentJSActive")}</span>
              </div>
            ) : null}
          </div>

          <div className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="ai-allow-agent-script" className="flex items-center gap-1.5">
                  <TriangleAlert className="size-3.5 text-amber-500" />
                  {t("ai.allowAgentScript")}
                </Label>
                <p className="text-muted-foreground text-xs">{t("ai.allowAgentScriptHint")}</p>
              </div>
              <Switch
                id="ai-allow-agent-script"
                checked={form.allowAgentScript}
                onCheckedChange={(checked) => {
                  if (checked) {
                    setPendingDanger("script")
                  } else {
                    setForm((prev) => ({ ...prev, allowAgentScript: false }))
                  }
                }}
              />
            </div>
            {form.allowAgentScript ? (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{t("ai.allowAgentScriptActive")}</span>
              </div>
            ) : null}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="ai-system-prompt">{t("ai.systemPrompt")}</Label>
            <Textarea
              id="ai-system-prompt"
              value={form.systemPrompt}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, systemPrompt: event.target.value }))
              }
              placeholder={t("ai.systemPromptPlaceholder")}
              className="min-h-24 font-mono text-xs"
              maxLength={8000}
            />
            <p className="text-muted-foreground text-xs">{t("ai.systemPromptHint")}</p>
          </div>

          <p className="text-muted-foreground rounded-lg border p-3 text-xs leading-relaxed">
            {t("ai.note")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void save()} disabled={saving || !form.provider}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {t("ai.save")}
            </Button>
            <Button
              variant="outline"
              onClick={() => void test()}
              disabled={testing || saving || !form.provider}
            >
              {testing ? <Loader2 className="animate-spin" /> : null}
              {testing ? t("ai.testing") : t("ai.test")}
            </Button>
          </div>
        </div>
      )}
      <AlertDialog
        open={pendingDanger !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDanger(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <TriangleAlert className="size-4 text-amber-500" />
              {pendingDanger === "script"
                ? t("ai.allowAgentScriptWarningTitle")
                : t("ai.allowAgentJSWarningTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDanger === "script"
                ? t("ai.allowAgentScriptWarningDesc")
                : t("ai.allowAgentJSWarningDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("ai.allowAgentJSCancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                setForm((prev) => ({
                  ...prev,
                  allowAgentJS: pendingDanger === "js" ? true : prev.allowAgentJS,
                  allowAgentScript: pendingDanger === "script" ? true : prev.allowAgentScript,
                }))
                setPendingDanger(null)
              }}
            >
              {t("ai.allowAgentJSConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  )
}
