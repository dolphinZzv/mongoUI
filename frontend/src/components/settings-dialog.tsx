import * as React from "react"
import {
  BotIcon,
  Brain,
  DatabaseBackup,
  History,
  KeyRound,
  LockKeyhole,
  LogOut,
  MessageSquare,
  Palette,
  RefreshCw,
  Server,
  Settings2Icon,
  ShieldCheck,
  ShieldOff,
  Search,
  Sparkles,
  Tag,
  Workflow,
  Ticket,
  UserRound,
  Users,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { AgentPanel } from "@/components/settings/agent-panel"
import { AISettingsPanel } from "@/components/settings/ai-settings-panel"
import { AliasSettingsPanel } from "@/components/settings/alias-settings-panel"
import { AppearancePanel } from "@/components/settings/appearance-panel"
import { AutoLockRow } from "@/components/settings/auto-lock-row"
import { ErrorTrackingRow } from "@/components/settings/error-tracking-row"
import { AutomationPanel } from "@/components/settings/automation-panel"
import { Input } from "@/components/ui/input"
import { Panel } from "@/components/settings/panel"
import { ActionRow } from "@/components/settings/rows"
import { MCPSettingsPanel } from "@/components/settings/mcp-panel"
import { UpdatesPanel } from "@/components/settings/updates-panel"
import { ChangelogPanel } from "@/components/settings/changelog-panel"
import { MemoryPanel } from "@/components/settings/memory-panel"
import { useAuth } from "@/components/auth-gate"
import { LazyMount } from "@/components/lazy-mount"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"

const UsersDialog = React.lazy(() =>
  import("@/components/users-dialog").then((m) => ({ default: m.UsersDialog })),
)
const BackupsDialog = React.lazy(() =>
  import("@/components/backups-dialog").then((m) => ({ default: m.BackupsDialog })),
)
const AIProposalsDialog = React.lazy(() =>
  import("@/components/ai-proposals-dialog").then((m) => ({ default: m.AIProposalsDialog })),
)
const OIDCDialog = React.lazy(() =>
  import("@/components/oidc-dialog").then((m) => ({ default: m.OIDCDialog })),
)
const TokensDialog = React.lazy(() =>
  import("@/components/tokens-dialog").then((m) => ({ default: m.TokensDialog })),
)
const PasswordDialog = React.lazy(() =>
  import("@/components/password-dialog").then((m) => ({ default: m.PasswordDialog })),
)

type SettingsSectionId =
  | "account"
  | "appearance"
  | "aliases"
  | "agent"
  | "mcp"
  | "updates"
  | "changelog"
  | "memory"
  | "ai"
  | "automation"
  | "admin"
  | "feedback"

interface SettingsDialogProps {
  authEnabled: boolean
  onFeedback: () => void
}

/**
 * Grouped settings dialog. Account, appearance, integrations, server
 * administration and feedback live in separate sections instead of one long
 * dropdown menu.
 */
export function SettingsDialog({ authEnabled, onFeedback }: SettingsDialogProps) {
  const { t } = useI18n()
  const { role, username, source, lock } = useAuth()
  const [open, setOpen] = React.useState(false)
  const [section, setSection] = React.useState<SettingsSectionId>(() =>
    authEnabled && username ? "account" : "appearance",
  )
  const [sectionSearch, setSectionSearch] = React.useState("")
  const [usersOpen, setUsersOpen] = React.useState(false)
  const [backupsOpen, setBackupsOpen] = React.useState(false)
  const [aiProposalsOpen, setAiProposalsOpen] = React.useState(false)
  const [oidcOpen, setOidcOpen] = React.useState(false)
  const [tokensOpen, setTokensOpen] = React.useState(false)
  const [passwordOpen, setPasswordOpen] = React.useState(false)

  const isAdmin = !authEnabled || role === "admin"
  const sections = React.useMemo(() => {
    const items: { id: SettingsSectionId; label: string; icon: React.ReactNode }[] = []
    if (authEnabled && username) {
      items.push({ id: "account", label: t("settings.section.account"), icon: <UserRound /> })
    }
    items.push(
      { id: "appearance", label: t("settings.section.appearance"), icon: <Palette /> },
      { id: "aliases", label: t("alias.settingsTitle"), icon: <Tag /> },
      { id: "agent", label: t("settings.section.agent"), icon: <BotIcon /> },
      // AI settings are per account, so every signed-in user can manage their
      // own BYOK profile.
      { id: "ai", label: t("settings.section.ai"), icon: <Sparkles /> },
      { id: "changelog", label: t("settings.section.changelog"), icon: <History /> },
      { id: "memory", label: t("settings.section.memory"), icon: <Brain /> },
    )
    if (isAdmin) {
      items.push(
        { id: "mcp", label: t("settings.section.mcp"), icon: <Server /> },
        { id: "updates", label: t("settings.section.updates"), icon: <RefreshCw /> },
        { id: "automation", label: t("settings.section.automation"), icon: <Workflow /> },
      )
    }
    if (isAdmin) {
      items.push({ id: "admin", label: t("settings.section.admin"), icon: <ShieldCheck /> })
    }
    items.push({ id: "feedback", label: t("settings.section.feedback"), icon: <MessageSquare /> })
    return items
  }, [authEnabled, username, isAdmin, role, t])

  const visibleSections = React.useMemo(() => {
    const needle = sectionSearch.trim().toLowerCase()
    if (!needle) return sections
    return sections.filter((item) => item.label.toLowerCase().includes(needle))
  }, [sections, sectionSearch])

  React.useEffect(() => {
    if (sections.some((item) => item.id === section)) return
    setSection(sections[0]?.id ?? "appearance")
  }, [sections, section])

  React.useEffect(() => {
    if (open) setSectionSearch("")
  }, [open])

  React.useEffect(() => {
    if (!sectionSearch.trim() || visibleSections.length === 0) return
    if (visibleSections.some((item) => item.id === section)) return
    setSection(visibleSections[0].id)
  }, [sectionSearch, visibleSections, section])

  const launch = (setter: React.Dispatch<React.SetStateAction<boolean>>) => {
    setOpen(false)
    setter(true)
  }

  const openFeedback = () => {
    setOpen(false)
    onFeedback()
  }

  const sourceLabel =
    source === "oidc"
      ? t("users.source.oidc")
      : source === "password"
        ? t("users.source.password")
        : t("users.source.totp")

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        title={t("settings.title")}
        aria-label={t("settings.title")}
      >
        <Settings2Icon />
        <span className="hidden sm:inline">{t("settings.button")}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl lg:max-w-4xl">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle>{t("settings.title")}</DialogTitle>
            <DialogDescription>{t("settings.desc")}</DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <div className="border-b p-3 sm:hidden">
              <div className="relative mb-2">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
                <Input
                  value={sectionSearch}
                  onChange={(event) => setSectionSearch(event.target.value)}
                  placeholder={t("settings.searchPlaceholder")}
                  aria-label={t("settings.searchPlaceholder")}
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <Select
                value={section}
                onValueChange={(value) => setSection(value as SettingsSectionId)}
              >
                <SelectTrigger className="w-full" aria-label={t("settings.title")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {visibleSections.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <nav
              aria-label={t("settings.title")}
              className="scrollbar-thin hidden gap-1 overflow-y-auto border-r p-3 sm:flex sm:w-52 sm:shrink-0 sm:flex-col"
            >
              <div className="relative mb-2 hidden shrink-0 sm:block">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
                <Input
                  value={sectionSearch}
                  onChange={(event) => setSectionSearch(event.target.value)}
                  placeholder={t("settings.searchPlaceholder")}
                  aria-label={t("settings.searchPlaceholder")}
                  className="h-8 pl-8 text-xs"
                />
              </div>
              {visibleSections.length === 0 ? (
                <p className="text-muted-foreground px-2 py-3 text-xs">{t("settings.noMatches")}</p>
              ) : null}
              {visibleSections.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  aria-current={section === item.id ? "page" : undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors sm:w-full",
                    section === item.id
                      ? "bg-accent text-accent-foreground font-medium"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <span className="[&_svg]:size-4">{item.icon}</span>
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              ))}
            </nav>

            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-5">
              {section === "account" && authEnabled && username ? (
                <Panel title={t("settings.section.account")} description={t("settings.accountDesc")}>
                  <div className="flex items-center gap-3 rounded-lg border p-4">
                    <div className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-full">
                      <UserRound className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{username}</p>
                      <p className="text-muted-foreground text-xs">
                        {sourceLabel}
                        {role ? ` · ${t(`users.role.${role}`)}` : ""}
                      </p>
                    </div>
                    {role ? <Badge variant="secondary">{t(`users.role.${role}`)}</Badge> : null}
                  </div>

                  <div className="divide-y rounded-lg border">
                    <AutoLockRow />
                  </div>

                  <div className="divide-y rounded-lg border">
                    <ActionRow
                      icon={<LockKeyhole />}
                      title={t("lock.action")}
                      description={t("lock.manualDesc")}
                      onClick={() => {
                        setOpen(false)
                        void lock()
                      }}
                    />
                    {source !== "oidc" ? (
                      <ActionRow
                        icon={<LockKeyhole />}
                        title={t("auth.changePassword")}
                        description={t("settings.passwordDesc")}
                        onClick={() => launch(setPasswordOpen)}
                      />
                    ) : null}
                    <ActionRow
                      icon={<Ticket />}
                      title={t("tokens.title")}
                      description={t("settings.tokensDesc")}
                      onClick={() => launch(setTokensOpen)}
                    />
                    <ActionRow
                      icon={<ShieldOff />}
                      title={t("auth.signOutAll")}
                      description={t("settings.signOutAllDesc")}
                      destructive
                      onClick={() => {
                        setOpen(false)
                        void api.authLogout(true).then(() => window.location.reload())
                      }}
                    />
                    <ActionRow
                      icon={<LogOut />}
                      title={t("auth.signOut")}
                      description={t("settings.signOutDesc")}
                      destructive
                      onClick={() => {
                        setOpen(false)
                        void api.authLogout().then(() => window.location.reload())
                      }}
                    />
                  </div>
                </Panel>
              ) : null}

              {section === "appearance" ? <AppearancePanel /> : null}

              {section === "aliases" ? <AliasSettingsPanel /> : null}

              {section === "agent" ? <AgentPanel /> : null}

              {section === "mcp" && isAdmin ? <MCPSettingsPanel /> : null}

              {section === "updates" && isAdmin ? <UpdatesPanel /> : null}
              {section === "changelog" ? <ChangelogPanel /> : null}
              {section === "memory" ? <MemoryPanel /> : null}

              {section === "ai" ? <AISettingsPanel /> : null}

              {section === "automation" && isAdmin ? <AutomationPanel /> : null}

              {section === "admin" && isAdmin ? (
                <Panel title={t("settings.section.admin")} description={t("settings.adminDesc")}>
                  <div className="divide-y rounded-lg border">
                    {authEnabled && role === "admin" ? (
                      <>
                        <ActionRow
                          icon={<Users />}
                          title={t("users.title")}
                          description={t("settings.usersDesc")}
                          onClick={() => launch(setUsersOpen)}
                        />
                        <ActionRow
                          icon={<DatabaseBackup />}
                          title={t("backups.title")}
                          description={t("settings.backupsDesc")}
                          onClick={() => launch(setBackupsOpen)}
                        />
                        <ActionRow
                          icon={<KeyRound />}
                          title={t("oidc.title")}
                          description={t("settings.oidcDesc")}
                          onClick={() => launch(setOidcOpen)}
                        />
                      </>
                    ) : null}
                    <ErrorTrackingRow />
                    <ActionRow
                      icon={<ShieldCheck />}
                      title={t("aiApprovals.title")}
                      description={t("settings.aiApprovalsDesc")}
                      onClick={() => launch(setAiProposalsOpen)}
                    />
                  </div>
                </Panel>
              ) : null}

              {section === "feedback" ? (
                <Panel
                  title={t("settings.section.feedback")}
                  description={t("settings.feedbackDesc")}
                >
                  <div className="space-y-3 rounded-lg border p-4">
                    <p className="text-muted-foreground text-sm">{t("feedback.contextHint")}</p>
                    <Button onClick={openFeedback}>
                      <MessageSquare /> {t("feedback.button")}
                    </Button>
                  </div>
                </Panel>
              ) : null}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <LazyMount active={usersOpen}>
        <UsersDialog open={usersOpen} onOpenChange={setUsersOpen} />
      </LazyMount>
      <LazyMount active={backupsOpen}>
        <BackupsDialog open={backupsOpen} onOpenChange={setBackupsOpen} />
      </LazyMount>
      <LazyMount active={aiProposalsOpen}>
        <AIProposalsDialog open={aiProposalsOpen} onOpenChange={setAiProposalsOpen} />
      </LazyMount>
      <LazyMount active={oidcOpen}>
        <OIDCDialog open={oidcOpen} onOpenChange={setOidcOpen} />
      </LazyMount>
      <LazyMount active={tokensOpen}>
        <TokensDialog open={tokensOpen} onOpenChange={setTokensOpen} />
      </LazyMount>
      <LazyMount active={passwordOpen}>
        <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
      </LazyMount>
    </>
  )
}
