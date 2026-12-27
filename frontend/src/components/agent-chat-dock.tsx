import * as React from "react"
import {
  AlertCircle,
  ArrowRightLeft,
  ChevronDown,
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
import { AgentContextPicker } from "@/components/agent-context-picker"
import { AgentStepsView } from "@/components/agent-chat-parts"
import { useAgentDockDrag } from "@/hooks/useAgentDockDrag"
import type { AgentStep, ChatMessage } from "@/lib/agentChatTypes"
import {
  MAX_SERVER_MESSAGES,
  STORAGE_KEY,
  loadPersisted,
  sanitizePersistedMessages,
  stringifyResult,
  uid,
  type PersistedState,
} from "@/lib/agentChatStorage"
import { useI18n } from "@/lib/i18n"
import { renderMarkdown } from "@/lib/markdown"
import { markOnboardingStep } from "@/lib/onboarding"
import { hasOpenModal, shouldIgnoreGlobalShortcut } from "@/lib/keyboard"
import type { AIProposal, AgentConversationSummary } from "@/lib/types"
import { cn } from "@/lib/utils"

interface AgentChatDockProps {
  contextLabel: string
  routeContext: Record<string, unknown>
}

function lastToolName(steps?: ChatMessage["steps"]): string | undefined {
  return [...(steps ?? [])].reverse().find((step) => step.kind === "tool" && step.name)?.name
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
  const conversationTitleRef = React.useRef("")
  const saveConflictRef = React.useRef(false)
  const [historyMode, setHistoryMode] = React.useState<"local" | "server">("local")
  const [savedConversations, setSavedConversations] = React.useState<AgentConversationSummary[]>([])
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [busyProposal, setBusyProposal] = React.useState<string | null>(null)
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
      conversationTitleRef.current = conv.title ?? ""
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
        conversationTitleRef.current = conv.title ?? ""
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
      const title = conversationTitleRef.current || firstUser.slice(0, 60) || t("agentDock.title")
      void api
        .saveAgentConversation(conversationId, {
          title,
          messages: messages.slice(-MAX_SERVER_MESSAGES),
          revision: conversationRevisionRef.current,
        })
        .then((conv) => {
          conversationRevisionRef.current = conv.revision
          conversationTitleRef.current = conv.title ?? conversationTitleRef.current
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

  const { position, dockRef, startDrag, resetPosition } = useAgentDockDrag(open)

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
      if (event.defaultPrevented) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        if (shouldIgnoreGlobalShortcut(event)) return
        event.preventDefault()
        setOpen((value) => !value)
      } else if (event.key === "Escape" && open) {
        if (hasOpenModal()) return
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
        case "assistant_delta":
          updateAssistant(assistantId, (message) => ({
            ...message,
            content: `${message.content ?? ""}${event.content ?? ""}`,
            error: undefined,
          }))
          break
        case "assistant":
          updateAssistant(assistantId, (message) => ({
            ...message,
            content: event.content ?? "",
            error: undefined,
          }))
          break
        case "done":
          setBusy(false)
          setStatusText("")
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

  const send = async (override?: string) => {
    const text = (override ?? input).trim()
    if (!text || busy) return
    markOnboardingStep("chart")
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
    conversationTitleRef.current = ""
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

  const contextPicker = (
    <AgentContextPicker
      open={contextOpen}
      loading={contextLoading}
      connections={connections}
      databases={databases}
      collections={collections}
      scopeConnection={scopeConnection}
      scopeDatabase={scopeDatabase}
      scopeCollection={scopeCollection}
      onConnectionChange={(id) => {
        setScopeConnection(id)
        void loadDatabases(id)
      }}
      onDatabaseChange={(database) => {
        setScopeDatabase(database)
        void loadCollections(scopeConnection, database)
      }}
      onCollectionChange={setScopeCollection}
      onClose={() => setContextOpen(false)}
      onOpen={() => void openSelectedContext()}
    />
  )

  const onComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  React.useEffect(() => {
    const requireServer = () => {
      if (historyMode !== "server") {
        throw new Error("Session management requires server chat history mode (Settings → AI)")
      }
    }
    const findConversation = async (selector?: unknown) => {
      const query = typeof selector === "string" ? selector.trim() : ""
      const conversations = await refreshConversations()
      const match = query
        ? conversations.find((item) => item.id === query) ??
          conversations.find((item) => item.title.toLowerCase() === query.toLowerCase())
        : conversations.find((item) => item.id === conversationIdRef.current) ?? conversations[0]
      if (!match) throw new Error(query ? `Conversation not found: ${query}` : "No conversations available")
      return match
    }
    const cleanups = [
      registerAgentCommand("session.list", async () => {
        if (historyMode !== "server") {
          const firstUser = messages.find((message) => message.role === "user")?.content?.trim() ?? ""
          return {
            historyMode,
            activeConversationId: conversationIdRef.current,
            conversations: conversationIdRef.current
              ? [
                  {
                    id: conversationIdRef.current,
                    title: conversationTitleRef.current || firstUser.slice(0, 60) || t("agentDock.title"),
                    active: true,
                  },
                ]
              : [],
          }
        }
        const conversations = await refreshConversations()
        return {
          historyMode,
          activeConversationId: conversationIdRef.current,
          conversations: conversations.map((item) => ({
            ...item,
            active: item.id === conversationIdRef.current,
          })),
        }
      }),
      registerAgentCommand("session.new", () => {
        newChat()
        return { ok: true, created: true, activeConversationId: null }
      }),
      registerAgentCommand("session.switch", async (args) => {
        requireServer()
        const target = await findConversation(args.id ?? args.title ?? args.name)
        await openConversation(target.id)
        return { ok: true, switched: true, conversationId: target.id, title: target.title }
      }),
      registerAgentCommand("session.rename", async (args) => {
        requireServer()
        const title = typeof (args.title ?? args.name) === "string" ? String(args.title ?? args.name).trim() : ""
        if (!title) throw new Error("session.rename requires a title")
        const target = await findConversation(args.id ?? conversationIdRef.current)
        const conv = await api.getAgentConversation(target.id)
        const saved = await api.saveAgentConversation(target.id, {
          title: title.slice(0, 120),
          messages: Array.isArray(conv.messages) ? conv.messages : [],
          revision: conv.revision,
        })
        if (conversationIdRef.current === target.id) {
          conversationTitleRef.current = saved.title
          conversationRevisionRef.current = saved.revision
        }
        await refreshConversations()
        return { ok: true, conversationId: saved.id, title: saved.title }
      }),
      registerAgentCommand("session.delete", async (args) => {
        requireServer()
        const target = await findConversation(args.id ?? args.title ?? args.name)
        await removeConversation(target.id)
        return { ok: true, deleted: true, conversationId: target.id }
      }),
      registerAgentCommand("session.export", async (args) => {
        const format = String(args.format ?? "markdown").toLowerCase() === "json" ? "json" : "markdown"
        let id = typeof args.id === "string" ? args.id.trim() : conversationIdRef.current
        let title = conversationTitleRef.current
        let exportedMessages = messages
        if (historyMode === "server") {
          const target = await findConversation(id ?? undefined)
          const conv = await api.getAgentConversation(target.id)
          id = conv.id
          title = conv.title
          exportedMessages = Array.isArray(conv.messages) ? (conv.messages as ChatMessage[]) : []
        }
        if (!id && exportedMessages.length === 0) {
          throw new Error("There is no conversation to export")
        }
        const content =
          format === "json"
            ? JSON.stringify({ id, title: title || t("agentDock.title"), messages: exportedMessages }, null, 2)
            : exportedMessages
                .map((message) => {
                  const who = message.role === "user" ? "User" : "Assistant"
                  const body = message.content?.trim() || (message.error ? `Error: ${message.error}` : "")
                  return `## ${who}\n\n${body}`
                })
                .join("\n\n")
        return {
          ok: true,
          conversationId: id,
          title: title || t("agentDock.title"),
          format,
          content,
        }
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyMode, messages, t])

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
                            style={{ contentVisibility: "auto", containIntrinsicSize: "auto 3rem" }}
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
                <div className="py-8 text-center">
                  <p className="text-muted-foreground text-xs">{t("agentDock.empty")}</p>
                  {aiConfigured && agentSupported && !busy ? (
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      {["agentDock.promptSchema", "agentDock.promptAnomalies", "agentDock.promptChart"].map(
                        (key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => void send(t(key))}
                            className="hover:bg-accent rounded-full border px-2.5 py-1 text-[11px] transition-colors"
                          >
                            {t(key)}
                          </button>
                        ),
                      )}
                    </div>
                  ) : null}
                </div>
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
                      <AgentStepsView
                        steps={message.steps}
                        onProposalAction={(proposal, action) => void onProposalAction(proposal, action)}
                        busyProposal={busyProposal}
                      />
                    ) : null}
                    {message.content ? (
                      message.role === "assistant" ? (
                        <div
                          className="break-words [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground [&_code]:bg-background/70 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_h1]:mb-1 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_hr]:my-2 [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_pre]:my-1.5 [&_pre]:max-h-48 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-background/70 [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-[10px] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-1.5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[11px] [&_td]:border [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:border [&_th]:px-1.5 [&_th]:py-0.5 [&_th]:text-left [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4"
                          dangerouslySetInnerHTML={{
                            __html: renderMarkdown(message.content, {
                              toolName: lastToolName(message.steps),
                            }),
                          }}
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
