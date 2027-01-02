import * as React from "react"
import { AlertCircle, History, Loader2, Trash2 } from "lucide-react"

import { AgentStepsView } from "@/components/agent-chat-parts"
import { Button } from "@/components/ui/button"
import type { AgentConversationSummary, AIProposal } from "@/lib/types"
import type { ChatMessage } from "@/lib/agentChatTypes"
import { useI18n } from "@/lib/i18n"
import { renderMarkdown } from "@/lib/markdown"
import { cn } from "@/lib/utils"

function lastToolName(steps?: ChatMessage["steps"]): string | undefined {
  return [...(steps ?? [])].reverse().find((step) => step.kind === "tool" && step.name)?.name
}

const MARKDOWN_CLASS =
  "break-words [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground [&_code]:bg-background/70 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_h1]:mb-1 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_hr]:my-2 [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_pre]:my-1.5 [&_pre]:max-h-48 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-background/70 [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-[10px] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-1.5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[11px] [&_td]:border [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:border [&_th]:px-1.5 [&_th]:py-0.5 [&_th]:text-left [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4"

interface MarkdownMessageProps {
  content: string
  toolName?: string
}

/**
 * Memoized Markdown renderer. Streaming updates replace only the trailing
 * assistant message, so previously completed messages skip Markdown parsing,
 * highlighting and QR generation on every token.
 */
const MarkdownMessage = React.memo(function MarkdownMessage({
  content,
  toolName,
}: MarkdownMessageProps) {
  const html = React.useMemo(
    () => renderMarkdown(content, { toolName }),
    [content, toolName],
  )
  return <div className={MARKDOWN_CLASS} dangerouslySetInnerHTML={{ __html: html }} />
})

interface AgentHistoryMenuProps {
  open: boolean
  conversations: AgentConversationSummary[]
  onToggle: () => void
  onSelect: (id: string) => void
  onDelete: (id: string) => void
}

/** Server conversation-history button and dropdown. */
export function AgentHistoryMenu({
  open,
  conversations,
  onToggle,
  onSelect,
  onDelete,
}: AgentHistoryMenuProps) {
  const { t } = useI18n()
  return (
    <span className="relative">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onToggle}
        title={t("agentDock.history")}
        aria-label={t("agentDock.history")}
      >
        <History />
      </Button>
      {open ? (
        <div className="bg-popover text-popover-foreground absolute top-full right-0 z-50 mt-1 max-h-72 w-72 overflow-auto rounded-md border p-1 shadow-lg">
          <div className="text-muted-foreground px-2 py-1 text-[11px] font-medium">
            {t("agentDock.history")}
          </div>
          {conversations.length === 0 ? (
            <p className="text-muted-foreground px-2 py-3 text-xs">{t("agentDock.historyEmpty")}</p>
          ) : null}
          {conversations.map((item) => (
            <div
              key={item.id}
              className="hover:bg-accent/50 flex items-center gap-1 rounded"
              style={{ contentVisibility: "auto", containIntrinsicSize: "auto 3rem" }}
            >
              <button
                type="button"
                onClick={() => onSelect(item.id)}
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
                onClick={() => onDelete(item.id)}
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
  )
}

interface ChatMessageRowProps {
  message: ChatMessage
  busy: boolean
  statusText: string
  busyProposal: string | null
  onProposalAction: (proposal: AIProposal, action: "approve" | "reject" | "apply" | "rollback") => void
}

const ChatMessageRow = React.memo(function ChatMessageRow({
  message,
  busy,
  statusText,
  busyProposal,
  onProposalAction,
}: ChatMessageRowProps) {
  const { t } = useI18n()
  return (
    <div
      className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "max-w-[92%] space-y-2 rounded-lg px-3 py-2 text-xs",
          message.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted/40 border",
        )}
      >
        {message.role === "assistant" && message.steps && message.steps.length > 0 ? (
          <AgentStepsView
            steps={message.steps}
            onProposalAction={onProposalAction}
            busyProposal={busyProposal}
          />
        ) : null}
        {message.content ? (
          message.role === "assistant" ? (
            <MarkdownMessage
              content={message.content}
              toolName={lastToolName(message.steps)}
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
  )
})

interface AgentMessageListProps {
  listRef: React.RefObject<HTMLDivElement | null>
  messages: ChatMessage[]
  busy: boolean
  statusText: string
  busyProposal: string | null
  aiConfigured: boolean | null
  agentSupported: boolean
  onProposalAction: (proposal: AIProposal, action: "approve" | "reject" | "apply" | "rollback") => void
  onPrompt: (text: string) => void
}

/** Scrollable message transcript for the chat dock. */
export function AgentMessageList({
  listRef,
  messages,
  busy,
  statusText,
  busyProposal,
  aiConfigured,
  agentSupported,
  onProposalAction,
  onPrompt,
}: AgentMessageListProps) {
  const { t } = useI18n()
  return (
    <div ref={listRef} className="scrollbar-thin min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      {aiConfigured === false ? (
        <p className="bg-muted/40 rounded-md border px-3 py-2 text-xs">{t("agentDock.notConfigured")}</p>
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
                    onClick={() => onPrompt(t(key))}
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
        <ChatMessageRow
          key={message.id}
          message={message}
          busy={busy}
          statusText={statusText}
          busyProposal={busyProposal}
          onProposalAction={onProposalAction}
        />
      ))}
    </div>
  )
}
