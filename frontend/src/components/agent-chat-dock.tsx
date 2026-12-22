import * as React from "react"
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GripHorizontal,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Send,
  Square,
  Trash2,
  TriangleAlert,
  Wrench,
} from "lucide-react"
import { toast } from "sonner"

import { MangoIcon } from "@/components/mango-icon"
import { Button } from "@/components/ui/button"
import {
  handoffAgentChat,
  postAgentCommandResult,
  streamAgentChat,
  type AgentStreamEvent,
} from "@/lib/agentChat"
import { executeAgentCommand, registerAgentCommand } from "@/lib/agentCommands"
import { ApiError, api, isAbortError } from "@/lib/api"
import { executeBrowserJS } from "@/lib/browserEval"
import { useI18n } from "@/lib/i18n"
import { renderMarkdown } from "@/lib/markdown"
import type { AIProposal, AgentConversationSummary } from "@/lib/types"
import { cn } from "@/lib/utils"

interface AgentChatDockProps {
  contextLabel: string
  routeContext: Record<string, unknown>
}

type StepStatus = "running" | "ok" | "error"

interface AgentStep {
  id: string
  kind: "tool" | "client" | "proposal" | "handoff"
  name?: string
  command?: string
  args?: unknown
  result?: string
  error?: string
  status: StepStatus
  proposal?: AIProposal
  summary?: string
  reason?: string
  fallback?: boolean
}

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  steps?: AgentStep[]
  error?: string
}

interface PersistedState {
  conversationId: string | null
  messages: ChatMessage[]
}

const STORAGE_KEY = "mongoui-agent-chat"
const POSITION_KEY = "mongoui-agent-dock-position"
const MAX_STORED_MESSAGES = 24
const MAX_SERVER_MESSAGES = 100

interface DockPosition {
  x: number
  y: number
}

function loadPosition(): DockPosition | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DockPosition>
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null
    return { x: parsed.x, y: parsed.y }
  } catch {
    return null
  }
}

function uid(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function loadPersisted(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { conversationId: null, messages: [] }
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    return {
      conversationId: typeof parsed.conversationId === "string" ? parsed.conversationId : null,
      messages: Array.isArray(parsed.messages) ? (parsed.messages as ChatMessage[]) : [],
    }
  } catch {
    return { conversationId: null, messages: [] }
  }
}

function sanitizePersistedMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.slice(-MAX_STORED_MESSAGES).map((message) => ({
    ...message,
    steps: message.steps?.map((step) => ({
      id: step.id,
      kind: step.kind,
      name: step.name,
      command: step.command,
      status: step.status,
      error: step.error,
      summary: step.summary,
      reason: step.reason,
      fallback: step.fallback,
      proposal: step.proposal
        ? {
            id: step.proposal.id,
            tool: step.proposal.tool,
            operation: step.proposal.operation,
            connectionId: step.proposal.connectionId,
            database: step.proposal.database,
            collection: step.proposal.collection,
            summary: step.proposal.summary,
            count: step.proposal.count,
            rollbackable: step.proposal.rollbackable,
            preview: null,
            status: step.proposal.status,
            createdBy: step.proposal.createdBy,
            createdAt: step.proposal.createdAt,
            updatedAt: step.proposal.updatedAt,
          }
        : undefined,
    })),
  }))
}

function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function prettyResult(text?: string): string {
  if (!text) return ""
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin" />
  if (status === "error") return <AlertCircle className="text-destructive size-3.5" />
  return <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
}

function AgentStepView({
  step,
  onProposalAction,
  busyProposal,
}: {
  step: AgentStep
  onProposalAction: (proposal: AIProposal, action: "approve" | "reject" | "apply" | "rollback") => void
  busyProposal: string | null
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(
    step.kind === "proposal" || step.kind === "handoff" || step.status === "error",
  )
  const proposal = step.proposal
  if (step.kind === "handoff") {
    return (
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 text-xs">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
          <ArrowRightLeft className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="min-w-0 flex-1 truncate font-medium">
            {step.reason?.startsWith("auto") ? t("agentDock.handoffAuto") : t("agentDock.handoffManual")}
          </span>
          <StepIcon status={step.status} />
        </button>
        {open ? (
          <div className="space-y-1 border-t px-2 py-2">
            {step.fallback ? (
              <p className="text-amber-600 dark:text-amber-400">{t("agentDock.handoffFallback")}</p>
            ) : null}
            <div
              className="scrollbar-thin max-h-64 overflow-auto break-words [&_code]:bg-background/70 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[10px] [&_h1]:mb-1 [&_h1]:text-xs [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-[11px] [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_pre]:my-1 [&_pre]:max-h-32 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-background/70 [&_pre]:p-1.5 [&_pre]:font-mono [&_pre]:text-[10px] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(step.summary ?? "") }}
            />
          </div>
        ) : null}
      </div>
    )
  }
  const label =
    step.kind === "client"
      ? `${t("agentDock.clientCommand")}: ${step.command ?? ""}`
      : step.kind === "proposal"
        ? t("agentDock.proposal")
        : `${t("agentDock.toolCall")}: ${step.name ?? ""}`
  return (
    <div className="bg-muted/30 rounded-md border text-xs">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
      >
        {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <Wrench className="text-muted-foreground size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{label}</span>
        <StepIcon status={step.status} />
      </button>
      {open ? (
        <div className="space-y-2 border-t px-2 py-2">
          {step.args && Object.keys(step.args as Record<string, unknown>).length > 0 ? (
            <div>
              <div className="text-muted-foreground mb-1 text-[10px] uppercase">
                {t("agentDock.args")}
              </div>
              <pre className="scrollbar-thin bg-background/70 max-h-32 overflow-auto rounded p-1.5 font-mono text-[10px] whitespace-pre-wrap">
                {prettyResult(JSON.stringify(step.args))}
              </pre>
            </div>
          ) : null}
          {step.error ? (
            <p className="text-destructive break-words">{step.error}</p>
          ) : step.result ? (
            <div>
              <div className="text-muted-foreground mb-1 text-[10px] uppercase">
                {t("agentDock.result")}
              </div>
              <pre className="scrollbar-thin bg-background/70 max-h-44 overflow-auto rounded p-1.5 font-mono text-[10px] whitespace-pre-wrap">
                {prettyResult(step.result)}
              </pre>
            </div>
          ) : null}
          {proposal ? (
            <div className="space-y-2 rounded border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{proposal.summary}</span>
                <span className="text-muted-foreground font-mono text-[10px]">
                  {proposal.status}
                </span>
              </div>
              <div className="text-muted-foreground font-mono text-[10px]">
                {proposal.connectionId} / {proposal.database} / {proposal.collection}
              </div>
              {proposal.count > 0 ? (
                <div className="text-muted-foreground">
                  {t("agentDock.matches", { count: proposal.count })}
                </div>
              ) : null}
              <pre className="scrollbar-thin bg-background/70 max-h-40 overflow-auto rounded p-1.5 font-mono text-[10px] whitespace-pre-wrap">
                {prettyResult(JSON.stringify(proposal.preview))}
              </pre>
              <div className="flex flex-wrap gap-1.5">
                {proposal.status === "pending" ? (
                  <>
                    <Button
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      disabled={busyProposal === proposal.id}
                      onClick={() => onProposalAction(proposal, "approve")}
                    >
                      {t("agentDock.approve")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      disabled={busyProposal === proposal.id}
                      onClick={() => onProposalAction(proposal, "reject")}
                    >
                      {t("agentDock.reject")}
                    </Button>
                  </>
                ) : null}
                {proposal.status === "approved" ? (
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={busyProposal === proposal.id}
                    onClick={() => onProposalAction(proposal, "apply")}
                  >
                    {t("agentDock.apply")}
                  </Button>
                ) : null}
                {proposal.status === "applied" && proposal.rollbackable ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={busyProposal === proposal.id}
                    onClick={() => onProposalAction(proposal, "rollback")}
                  >
                    {t("agentDock.rollback")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Bottom floating chat dock for the built-in MongoUI AI agent. */
export function AgentChatDock({ contextLabel, routeContext }: AgentChatDockProps) {
  const { t } = useI18n()
  const initial = React.useMemo(loadPersisted, [])
  const [open, setOpen] = React.useState(false)
  const [messages, setMessages] = React.useState<ChatMessage[]>(initial.messages)
  const [conversationId, setConversationId] = React.useState<string | null>(initial.conversationId)
  const conversationIdRef = React.useRef(conversationId)
  conversationIdRef.current = conversationId
  const [input, setInput] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [statusText, setStatusText] = React.useState("")
  const [aiConfigured, setAiConfigured] = React.useState<boolean | null>(null)
  const [agentSupported, setAgentSupported] = React.useState(true)
  const [allowAgentJS, setAllowAgentJS] = React.useState(false)
  const [allowAgentScript, setAllowAgentScript] = React.useState(false)
  const allowAgentJSRef = React.useRef(false)
  const conversationRevisionRef = React.useRef<number | undefined>(undefined)
  const saveConflictRef = React.useRef(false)
  const [historyMode, setHistoryMode] = React.useState<"local" | "server">("local")
  const [savedConversations, setSavedConversations] = React.useState<AgentConversationSummary[]>([])
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [busyProposal, setBusyProposal] = React.useState<string | null>(null)
  const [position, setPosition] = React.useState<DockPosition | null>(loadPosition)
  const dockRef = React.useRef<HTMLDivElement>(null)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const [contextOpen, setContextOpen] = React.useState(false)
  const [contextLoading, setContextLoading] = React.useState(false)
  const [connections, setConnections] = React.useState<{ id: string; name: string }[]>([])
  const [databases, setDatabases] = React.useState<string[]>([])
  const [collections, setCollections] = React.useState<string[]>([])
  const [scopeConnection, setScopeConnection] = React.useState("")
  const [scopeDatabase, setScopeDatabase] = React.useState("")
  const [scopeCollection, setScopeCollection] = React.useState("")
  const abortRef = React.useRef<AbortController | null>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const skipServerSaveRef = React.useRef(false)
  const routeContextRef = React.useRef(routeContext)
  routeContextRef.current = routeContext

  const refreshAISettings = React.useCallback(async () => {
    try {
      const cfg = await api.getAISettings()
      setAiConfigured(Boolean(cfg.provider))
      allowAgentJSRef.current = Boolean(cfg.allowAgentJS)
      setAllowAgentJS(Boolean(cfg.allowAgentJS))
      setAllowAgentScript(Boolean(cfg.allowAgentScript))
      setAgentSupported(cfg.agentSupported !== false)
      setHistoryMode(cfg.chatHistoryMode === "server" ? "server" : "local")
    } catch {
      /* keep the previous known state on a transient settings failure */
    }
  }, [])

  React.useEffect(() => {
    void refreshAISettings()
  }, [refreshAISettings])

  React.useEffect(() => {
    if (open) void refreshAISettings()
  }, [open, refreshAISettings])

  React.useEffect(() => {
    // Keep the handler registered so enabling the setting cannot race with an
    // in-flight turn; the backend guard and this ref both enforce the switch.
    return registerAgentCommand("js.eval", async (args) => {
      if (!allowAgentJSRef.current) {
        throw new Error(t("agentDock.jsDisabled"))
      }
      const code =
        typeof args.code === "string"
          ? args.code
          : typeof args.script === "string"
            ? args.script
            : ""
      return await executeBrowserJS(code, { ...routeContextRef.current })
    })
  }, [t])

  React.useEffect(() => {
    if (historyMode === "server") return
    try {
      const stored: PersistedState = {
        conversationId,
        messages: sanitizePersistedMessages(messages),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
    } catch {
      /* storage may be unavailable */
    }
  }, [historyMode, conversationId, messages])

  const refreshConversations = React.useCallback(async () => {
    try {
      const result = await api.listAgentConversations()
      setSavedConversations(result.conversations ?? [])
      return result.conversations ?? []
    } catch {
      return []
    }
  }, [])

  const openConversation = React.useCallback(async (id: string) => {
    try {
      const conv = await api.getAgentConversation(id)
      skipServerSaveRef.current = true
      conversationRevisionRef.current = conv.revision
      saveConflictRef.current = false
      conversationIdRef.current = conv.id
      setConversationId(conv.id)
      setMessages(Array.isArray(conv.messages) ? (conv.messages as ChatMessage[]) : [])
      setHistoryOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("agentDock.error"))
    }
  }, [t])

  const removeConversation = React.useCallback(
    async (id: string) => {
      try {
        await api.deleteAgentConversation(id)
        setSavedConversations((prev) => prev.filter((item) => item.id !== id))
        if (conversationIdRef.current === id) {
          conversationIdRef.current = null
          setConversationId(null)
          setMessages([])
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("agentDock.error"))
      }
    },
    [t],
  )

  React.useEffect(() => {
    if (historyMode !== "server") return
    let cancelled = false
    void (async () => {
      const conversations = await refreshConversations()
      if (cancelled) return
      const storedId = conversationIdRef.current
      const target =
        storedId && conversations.some((item) => item.id === storedId)
          ? storedId
          : conversations[0]?.id
      if (!target) {
        conversationIdRef.current = null
        setConversationId(null)
        setMessages([])
        return
      }
      try {
        const conv = await api.getAgentConversation(target)
        if (cancelled) return
        skipServerSaveRef.current = true
        conversationRevisionRef.current = conv.revision
        saveConflictRef.current = false
        conversationIdRef.current = conv.id
        setConversationId(conv.id)
        setMessages(Array.isArray(conv.messages) ? (conv.messages as ChatMessage[]) : [])
      } catch {
        /* ignore load failures; keep an empty conversation */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [historyMode, refreshConversations])

  React.useEffect(() => {
    if (historyMode !== "server" || !conversationId || messages.length === 0) return
    if (saveConflictRef.current) return
    if (skipServerSaveRef.current) {
      skipServerSaveRef.current = false
      return
    }
    const timer = window.setTimeout(() => {
      const firstUser = messages.find((message) => message.role === "user")?.content?.trim() ?? ""
      const title = firstUser.slice(0, 60) || t("agentDock.title")
      void api
        .saveAgentConversation(conversationId, {
          title,
          messages: messages.slice(-MAX_SERVER_MESSAGES),
          revision: conversationRevisionRef.current,
        })
        .then((conv) => {
          conversationRevisionRef.current = conv.revision
          setSavedConversations((prev) => {
            const summary: AgentConversationSummary = {
              id: conv.id,
              title: conv.title,
              createdAt: conv.createdAt,
              updatedAt: conv.updatedAt,
            }
            return [summary, ...prev.filter((item) => item.id !== conv.id)]
          })
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 409) {
            saveConflictRef.current = true
            toast.error(t("agentDock.conversationConflict"))
          }
        })
    }, 500)
    return () => window.clearTimeout(timer)
  }, [historyMode, conversationId, messages, t])

  React.useEffect(() => {
    try {
      if (position) localStorage.setItem(POSITION_KEY, JSON.stringify(position))
      else localStorage.removeItem(POSITION_KEY)
    } catch {
      /* storage may be unavailable */
    }
  }, [position])

  React.useEffect(() => () => dragCleanupRef.current?.(), [])

  React.useLayoutEffect(() => {
    if (!position) return
    const dock = dockRef.current
    if (!dock) return
    const clamp = (prev: DockPosition | null) => {
      if (!prev) return prev
      const maxX = Math.max(8, window.innerWidth - dock.offsetWidth - 8)
      const maxY = Math.max(8, window.innerHeight - dock.offsetHeight - 8)
      const x = Math.min(Math.max(8, prev.x), maxX)
      const y = Math.min(Math.max(8, prev.y), maxY)
      return x === prev.x && y === prev.y ? prev : { x, y }
    }
    setPosition(clamp)
  }, [open, position])

  React.useEffect(() => {
    const onResize = () => {
      const dock = dockRef.current
      if (!dock) return
      setPosition((prev) => {
        if (!prev) return prev
        const maxX = Math.max(8, window.innerWidth - dock.offsetWidth - 8)
        const maxY = Math.max(8, window.innerHeight - dock.offsetHeight - 8)
        const x = Math.min(Math.max(8, prev.x), maxX)
        const y = Math.min(Math.max(8, prev.y), maxY)
        return x === prev.x && y === prev.y ? prev : { x, y }
      })
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const dock = dockRef.current
    if (!dock) return
    event.preventDefault()
    event.stopPropagation()
    const rect = dock.getBoundingClientRect()
    const offsetX = event.clientX - rect.left
    const offsetY = event.clientY - rect.top
    const move = (moveEvent: PointerEvent) => {
      const width = dock.offsetWidth
      const height = dock.offsetHeight
      const maxX = Math.max(8, window.innerWidth - width - 8)
      const maxY = Math.max(8, window.innerHeight - height - 8)
      setPosition({
        x: Math.min(Math.max(8, moveEvent.clientX - offsetX), maxX),
        y: Math.min(Math.max(8, moveEvent.clientY - offsetY), maxY),
      })
    }
    const stop = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      window.removeEventListener("pointercancel", stop)
      if (dragCleanupRef.current === stop) dragCleanupRef.current = null
    }
    dragCleanupRef.current?.()
    dragCleanupRef.current = stop
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    window.addEventListener("pointercancel", stop)
  }

  const resetPosition = () => setPosition(null)

  const dragHandle = (
    <span
      className="text-muted-foreground hover:text-foreground shrink-0 cursor-grab touch-none active:cursor-grabbing"
      title={t("agentDock.drag")}
      onPointerDown={startDrag}
      onDoubleClick={resetPosition}
      role="button"
      tabIndex={-1}
      aria-label={t("agentDock.drag")}
    >
      <GripHorizontal className="size-4" />
    </span>
  )

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault()
        setOpen((value) => !value)
      } else if (event.key === "Escape" && open) {
        const target = event.target as HTMLElement | null
        if (
          target &&
          (target.tagName === "TEXTAREA" || target.tagName === "INPUT") &&
          target.closest("[data-agent-dock]")
        ) {
          return
        }
        setOpen(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open])

  React.useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [open, messages])

  React.useEffect(() => () => abortRef.current?.abort(), [])

  const updateAssistant = React.useCallback(
    (id: string, updater: (message: ChatMessage) => ChatMessage) => {
      setMessages((prev) => prev.map((message) => (message.id === id ? updater(message) : message)))
    },
    [],
  )

  const updateStep = React.useCallback(
    (assistantId: string, stepId: string, updater: (step: AgentStep) => AgentStep) => {
      updateAssistant(assistantId, (message) => ({
        ...message,
        steps: (message.steps ?? []).map((step) => (step.id === stepId ? updater(step) : step)),
      }))
    },
    [updateAssistant],
  )

  const executeClientCommand = React.useCallback(
    async (event: AgentStreamEvent, assistantId: string) => {
      const command = event.command ?? ""
      const args = event.args ?? {}
      const commandId = event.id ?? uid("cmd")
      const step: AgentStep = {
        id: commandId,
        kind: "client",
        command,
        args,
        status: "running",
      }
      updateAssistant(assistantId, (message) => ({
        ...message,
        steps: [...(message.steps ?? []), step],
      }))
      try {
        const result = await executeAgentCommand(command, args)
        const text = stringifyResult(result)
        updateStep(assistantId, commandId, (current) => ({
          ...current,
          status: "ok",
          result: text,
        }))
        if (conversationIdRef.current) {
          await postAgentCommandResult({
            conversationId: conversationIdRef.current,
            commandId,
            ok: true,
            result,
          })
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        updateStep(assistantId, commandId, (current) => ({
          ...current,
          status: "error",
          error: message,
        }))
        if (conversationIdRef.current) {
          await postAgentCommandResult({
            conversationId: conversationIdRef.current,
            commandId,
            ok: false,
            error: message,
          }).catch(() => undefined)
        }
      }
    },
    [updateAssistant, updateStep],
  )

  const handleEvent = React.useCallback(
    (event: AgentStreamEvent, assistantId: string) => {
      switch (event.type) {
        case "conversation":
          if (event.id) {
            conversationIdRef.current = event.id
            setConversationId(event.id)
          }
          break
        case "tool_call":
          if (!event.id) break
          updateAssistant(assistantId, (message) => ({
            ...message,
            steps: [
              ...(message.steps ?? []),
              {
                id: event.id!,
                kind: "tool",
                name: event.name,
                args: event.args,
                status: "running",
              },
            ],
          }))
          break
        case "tool_result":
          if (!event.id) break
          updateStep(assistantId, event.id, (step) => ({
            ...step,
            status: event.isError ? "error" : "ok",
            result: event.result,
            error: event.isError ? event.result : undefined,
          }))
          break
        case "client_command":
          if (!event.id) break
          void executeClientCommand(event, assistantId)
          break
        case "client_command_result":
          if (!event.id) break
          updateStep(assistantId, event.id, (step) => ({
            ...step,
            status: event.ok ? "ok" : "error",
            result: event.result ?? step.result,
            error: event.ok ? undefined : event.error,
          }))
          break
        case "proposal":
          if (!event.id || !event.proposal) break
          updateAssistant(assistantId, (message) => ({
            ...message,
            steps: [
              ...(message.steps ?? []),
              {
                id: `${event.id}-proposal`,
                kind: "proposal",
                status: "ok",
                proposal: event.proposal as AIProposal,
              },
            ],
          }))
          break
        case "status":
          if (event.status === "handoff") setStatusText(t("agentDock.handoffRunning"))
          else if (event.status === "thinking") setStatusText("")
          break
        case "notice":
          if (event.reason === "handoff_recommended") {
            toast.warning(t("agentDock.handoffRecommended"))
          }
          break
        case "handoff":
          updateAssistant(assistantId, (message) => ({
            ...message,
            steps: [
              ...(message.steps ?? []),
              {
                id: event.id ?? uid("handoff"),
                kind: "handoff",
                status: "ok",
                summary: event.content ?? "",
                reason: event.reason ?? "auto",
                fallback: Boolean(event.fallback),
              },
            ],
          }))
          break
        case "assistant":
          updateAssistant(assistantId, (message) => ({
            ...message,
            content: event.content ?? "",
            error: undefined,
          }))
          break
        case "error":
          updateAssistant(assistantId, (message) => ({
            ...message,
            error: event.error ?? t("agentDock.error"),
          }))
          break
        default:
          break
      }
    },
    [executeClientCommand, t, updateAssistant, updateStep],
  )

  const triggerHandoff = async () => {
    if (busy) return
    const id = conversationIdRef.current
    if (!id) {
      toast.error(t("agentDock.handoffEmpty"))
      return
    }
    setBusy(true)
    setStatusText(t("agentDock.handoffRunning"))
    try {
      const result = await handoffAgentChat({
        conversationId: id,
        context: { ...routeContextRef.current },
      })
      setMessages((prev) => [
        ...prev,
        {
          id: uid("handoff"),
          role: "assistant",
          content: "",
          steps: [
            {
              id: uid("handoff-step"),
              kind: "handoff",
              status: "ok",
              summary: result.summary,
              reason: "manual",
              fallback: result.fallback,
            },
          ],
        },
      ])
      if (result.fallback) toast.warning(t("agentDock.handoffFallback"))
      else toast.success(t("agentDock.handoffDone"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("agentDock.error"))
    } finally {
      setBusy(false)
      setStatusText("")
    }
  }

  const send = async () => {
    const text = input.trim()
    if (!text || busy) return
    const slash = text.toLowerCase()
    if (slash === "/handoff" || slash === "/compact" || text === "/交接") {
      setInput("")
      await triggerHandoff()
      return
    }
    setInput("")
    setOpen(true)
    const userMessage: ChatMessage = { id: uid("user"), role: "user", content: text }
    const assistantId = uid("assistant")
    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      steps: [],
    }
    setMessages((prev) => [...prev, userMessage, assistantMessage])
    setBusy(true)
    setStatusText("")
    const controller = new AbortController()
    abortRef.current = controller
    let context = routeContext
    try {
      const live = await executeAgentCommand("context.get", {})
      if (live && typeof live === "object") {
        context = { ...routeContext, ...(live as Record<string, unknown>) }
      }
    } catch {
      /* no live collection context on this page */
    }
    try {
      await refreshAISettings()
      await streamAgentChat(
        {
          conversationId: conversationIdRef.current ?? undefined,
          message: text,
          context,
        },
        {
          signal: controller.signal,
          onEvent: (event) => handleEvent(event, assistantId),
        },
      )
    } catch (err) {
      if (!isAbortError(err)) {
        updateAssistant(assistantId, (message) => ({
          ...message,
          error: err instanceof Error ? err.message : t("agentDock.error"),
        }))
      }
    } finally {
      setBusy(false)
      setStatusText("")
      abortRef.current = null
    }
  }

  const stop = () => {
    abortRef.current?.abort()
    setBusy(false)
    setStatusText("")
  }

  const newChat = () => {
    abortRef.current?.abort()
    setBusy(false)
    setMessages([])
    conversationIdRef.current = null
    conversationRevisionRef.current = undefined
    saveConflictRef.current = false
    setConversationId(null)
    setInput("")
    setStatusText("")
    setHistoryOpen(false)
  }

  const onProposalAction = async (
    proposal: AIProposal,
    action: "approve" | "reject" | "apply" | "rollback",
  ) => {
    setBusyProposal(proposal.id)
    try {
      if (action === "approve") await api.approveAIProposal(proposal.id)
      else if (action === "reject") await api.rejectAIProposal(proposal.id)
      else if (action === "apply") await api.applyAIProposal(proposal.id)
      else await api.rollbackAIProposal(proposal.id)
      const nextStatus =
        action === "approve"
          ? "approved"
          : action === "reject"
            ? "rejected"
            : action === "apply"
              ? "applied"
              : "rolled_back"
      setMessages((prev) =>
        prev.map((message) => ({
          ...message,
          steps: message.steps?.map((step) =>
            step.proposal?.id === proposal.id
              ? { ...step, proposal: { ...step.proposal, status: nextStatus } }
              : step,
          ),
        })),
      )
      toast.success(t("agentDock.proposalUpdated"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("agentDock.error"))
    } finally {
      setBusyProposal(null)
    }
  }

  const loadDatabases = React.useCallback(async (connectionId: string) => {
    setDatabases([])
    setCollections([])
    setScopeDatabase("")
    setScopeCollection("")
    if (!connectionId) return
    setContextLoading(true)
    try {
      const result = await api.listDatabases(connectionId)
      setDatabases(result.databases.map((db) => db.name))
    } catch {
      setDatabases([])
    } finally {
      setContextLoading(false)
    }
  }, [])

  const loadCollections = React.useCallback(async (connectionId: string, database: string) => {
    setCollections([])
    setScopeCollection("")
    if (!connectionId || !database) return
    setContextLoading(true)
    try {
      const result = await api.listCollections(connectionId, database)
      setCollections(result.map((collection) => collection.name))
    } catch {
      setCollections([])
    } finally {
      setContextLoading(false)
    }
  }, [])

  const toggleContextPicker = async () => {
    const next = !contextOpen
    setContextOpen(next)
    if (!next) return
    const currentConnection =
      typeof routeContext.connectionId === "string" ? routeContext.connectionId : ""
    const currentDatabase = typeof routeContext.database === "string" ? routeContext.database : ""
    const currentCollection =
      typeof routeContext.collection === "string" ? routeContext.collection : ""
    setScopeConnection(currentConnection)
    setScopeDatabase(currentDatabase)
    setScopeCollection(currentCollection)
    setContextLoading(true)
    try {
      const list = await api.listConnections()
      setConnections(list.map((item) => ({ id: item.id, name: item.name })))
    } catch {
      setConnections([])
    } finally {
      setContextLoading(false)
    }
    if (currentConnection) {
      await loadDatabases(currentConnection)
      if (currentDatabase) {
        await loadCollections(currentConnection, currentDatabase)
        setScopeDatabase(currentDatabase)
        setScopeCollection(currentCollection)
      }
    }
  }

  const openSelectedContext = async () => {
    if (!scopeConnection) return
    try {
      await executeAgentCommand("navigate.open", {
        connectionId: scopeConnection,
        ...(scopeDatabase ? { database: scopeDatabase } : {}),
        ...(scopeCollection ? { collection: scopeCollection } : {}),
      })
      setContextOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("agentDock.error"))
    }
  }

  const contextChip = (
    <button
      type="button"
      onClick={() => void toggleContextPicker()}
      className="bg-muted text-muted-foreground hover:text-foreground flex max-w-[240px] items-center gap-1 truncate rounded-full px-2 py-0.5 font-mono text-[10px]"
      title={t("agentDock.selectContext")}
    >
      <span className="truncate">{contextLabel}</span>
      <ChevronDown className="size-2.5 shrink-0" />
    </button>
  )

  const contextPicker = contextOpen ? (
    <div className="bg-popover text-popover-foreground absolute bottom-full left-0 z-50 mb-1 w-72 space-y-2 rounded-md border p-3 shadow-lg">
      <div className="text-xs font-medium">{t("agentDock.selectContext")}</div>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.connection")}</span>
        <select
          value={scopeConnection}
          onChange={(event) => {
            const id = event.target.value
            setScopeConnection(id)
            void loadDatabases(id)
          }}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {connections.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {connection.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.database")}</span>
        <select
          value={scopeDatabase}
          disabled={!scopeConnection || contextLoading}
          onChange={(event) => {
            const database = event.target.value
            setScopeDatabase(database)
            void loadCollections(scopeConnection, database)
          }}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {databases.map((database) => (
            <option key={database} value={database}>
              {database}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-[11px]">
        <span className="text-muted-foreground">{t("agentDock.collection")}</span>
        <select
          value={scopeCollection}
          disabled={!scopeDatabase || contextLoading}
          onChange={(event) => setScopeCollection(event.target.value)}
          className="border-input bg-background w-full rounded border px-2 py-1 text-xs"
        >
          <option value="">—</option>
          {collections.map((collection) => (
            <option key={collection} value={collection}>
              {collection}
            </option>
          ))}
        </select>
      </label>
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setContextOpen(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={!scopeConnection || contextLoading}
          onClick={() => void openSelectedContext()}
        >
          {t("agentDock.open")}
        </Button>
      </div>
    </div>
  ) : null

  const onComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  const dangerousTitle =
    allowAgentJS && allowAgentScript
      ? t("ai.dangerousActiveBoth")
      : allowAgentJS
        ? t("ai.allowAgentJSActive")
        : allowAgentScript
          ? t("ai.allowAgentScriptActive")
          : ""

  return (
    <div
      ref={dockRef}
      data-agent-dock
      style={position ? { left: position.x, top: position.y } : undefined}
      className={cn(
        "bg-popover text-popover-foreground pointer-events-auto fixed z-40 flex w-[min(760px,calc(100vw-1.5rem))] flex-col rounded-xl border shadow-xl",
        position
          ? ""
          : cn(
              "left-1/2 -translate-x-1/2",
              routeContext.page === "collection" ? "bottom-16" : "bottom-3",
            ),
        open && "max-h-[min(70vh,640px)]",
      )}
    >
        {open ? (
          <>
            <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
              {dragHandle}
              <MangoIcon className="size-4 shrink-0" />
              <span className="text-sm font-medium">{t("agentDock.title")}</span>
              {allowAgentJS || allowAgentScript ? (
                <span
                  className="text-amber-500"
                  title={dangerousTitle}
                  aria-label={dangerousTitle}
                >
                  <TriangleAlert className="size-3.5" />
                </span>
              ) : null}
              <span className="relative">
                {contextChip}
                {contextPicker}
              </span>
              <span className="ml-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void triggerHandoff()}
                  disabled={busy || !conversationId}
                  title={t("agentDock.handoff")}
                  aria-label={t("agentDock.handoff")}
                >
                  <ArrowRightLeft />
                </Button>
                {historyMode === "server" ? (
                  <span className="relative">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        const next = !historyOpen
                        setHistoryOpen(next)
                        if (next) void refreshConversations()
                      }}
                      title={t("agentDock.history")}
                      aria-label={t("agentDock.history")}
                    >
                      <History />
                    </Button>
                    {historyOpen ? (
                      <div className="bg-popover text-popover-foreground absolute top-full right-0 z-50 mt-1 max-h-72 w-72 overflow-auto rounded-md border p-1 shadow-lg">
                        <div className="text-muted-foreground px-2 py-1 text-[11px] font-medium">
                          {t("agentDock.history")}
                        </div>
                        {savedConversations.length === 0 ? (
                          <p className="text-muted-foreground px-2 py-3 text-xs">
                            {t("agentDock.historyEmpty")}
                          </p>
                        ) : null}
                        {savedConversations.map((item) => (
                          <div
                            key={item.id}
                            className="hover:bg-accent/50 flex items-center gap-1 rounded"
                          >
                            <button
                              type="button"
                              onClick={() => void openConversation(item.id)}
                              className="min-w-0 flex-1 px-2 py-1.5 text-left"
                            >
                              <div className="truncate text-xs font-medium">
                                {item.title || t("agentDock.title")}
                              </div>
                              <div className="text-muted-foreground font-mono text-[10px]">
                                {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : ""}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeConversation(item.id)}
                              title={t("agentDock.deleteConversation")}
                              aria-label={t("agentDock.deleteConversation")}
                              className="text-muted-foreground hover:text-destructive shrink-0 rounded p-1"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </span>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={newChat}
                  title={t("agentDock.newChat")}
                  aria-label={t("agentDock.newChat")}
                >
                  <Plus />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setOpen(false)}
                  title={t("agentDock.minimize")}
                  aria-label={t("agentDock.minimize")}
                >
                  <Minimize2 className="size-3.5" />
                  <span className="hidden sm:inline">{t("agentDock.minimize")}</span>
                </Button>
              </span>
            </div>

            <div ref={listRef} className="scrollbar-thin min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {aiConfigured === false ? (
                <p className="bg-muted/40 rounded-md border px-3 py-2 text-xs">
                  {t("agentDock.notConfigured")}
                </p>
              ) : null}
              {aiConfigured && !agentSupported ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  {t("agentDock.providerUnsupported")}
                </p>
              ) : null}
              {messages.length === 0 ? (
                <p className="text-muted-foreground py-8 text-center text-xs">
                  {t("agentDock.empty")}
                </p>
              ) : null}
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}
                >
                  <div
                    className={cn(
                      "max-w-[92%] space-y-2 rounded-lg px-3 py-2 text-xs",
                      message.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted/40 border",
                    )}
                  >
                    {message.role === "assistant" && message.steps && message.steps.length > 0 ? (
                      <div className="space-y-1.5">
                        {message.steps.map((step) => (
                          <AgentStepView
                            key={step.id}
                            step={step}
                            onProposalAction={(proposal, action) => void onProposalAction(proposal, action)}
                            busyProposal={busyProposal}
                          />
                        ))}
                      </div>
                    ) : null}
                    {message.content ? (
                      message.role === "assistant" ? (
                        <div
                          className="break-words [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground [&_code]:bg-background/70 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_h1]:mb-1 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_hr]:my-2 [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_pre]:my-1.5 [&_pre]:max-h-48 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-background/70 [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-[10px] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-1.5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[11px] [&_td]:border [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:border [&_th]:px-1.5 [&_th]:py-0.5 [&_th]:text-left [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4"
                          dangerouslySetInnerHTML={{ __html: renderMarkdown(message.content) }}
                        />
                      ) : (
                        <div className="break-words whitespace-pre-wrap">{message.content}</div>
                      )
                    ) : null}
                    {message.role === "assistant" && !message.content && !message.error && busy ? (
                      <span className="text-muted-foreground flex items-center gap-1.5">
                        <Loader2 className="size-3.5 animate-spin" /> {statusText || t("agentDock.thinking")}
                      </span>
                    ) : null}
                    {message.error ? (
                      <p className="text-destructive flex items-start gap-1.5 break-words">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                        {message.error}
                      </p>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <form
              className="flex shrink-0 items-end gap-2 border-t p-2"
              onSubmit={(event) => {
                event.preventDefault()
                void send()
              }}
            >
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onComposerKeyDown}
                rows={1}
                placeholder={t("agentDock.placeholder")}
                spellCheck={false}
                className="scrollbar-thin border-input bg-background focus-visible:ring-ring/50 max-h-28 min-h-9 flex-1 resize-none rounded-md border px-2.5 py-2 text-xs outline-none focus-visible:ring-[3px]"
              />
              {busy ? (
                <Button type="button" variant="outline" size="icon" onClick={stop} title={t("agentDock.stop")}>
                  <Square />
                </Button>
              ) : (
                <Button type="submit" size="icon" disabled={!input.trim()} title={t("agentDock.send")}>
                  <Send />
                </Button>
              )}
            </form>
          </>
        ) : (
          <form
            className="flex items-center gap-2 p-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              void send()
            }}
          >
            <span className="ml-1.5 flex shrink-0 items-center">{dragHandle}</span>
            {busy ? (
              <Loader2 className="text-primary size-4 shrink-0 animate-spin" />
            ) : (
              <MangoIcon className="size-4 shrink-0" />
            )}
            {allowAgentJS || allowAgentScript ? (
              <span
                className="text-amber-500"
                title={dangerousTitle}
                aria-label={dangerousTitle}
              >
                <TriangleAlert className="size-3.5 shrink-0" />
              </span>
            ) : null}
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={busy ? statusText || t("agentDock.running") : t("agentDock.placeholder")}
              aria-label={t("agentDock.placeholder")}
              spellCheck={false}
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent px-1 py-1.5 text-xs outline-none disabled:opacity-70"
            />
            <span className="relative">
              {contextChip}
              {contextPicker}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setOpen(true)}
              title={t("agentDock.expand")}
              aria-label={t("agentDock.expand")}
            >
              <Maximize2 />
            </Button>
            {busy ? (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                onClick={stop}
                title={t("agentDock.stop")}
                aria-label={t("agentDock.stop")}
              >
                <Square />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-sm"
                disabled={!input.trim()}
                title={t("agentDock.send")}
                aria-label={t("agentDock.send")}
              >
                <Send />
              </Button>
            )}
          </form>
        )}
    </div>
  )
}
