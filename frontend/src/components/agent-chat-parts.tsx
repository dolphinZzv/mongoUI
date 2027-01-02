import * as React from "react"
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Wrench,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { renderMarkdown } from "@/lib/markdown"
import { agentToolLanguage, highlightAgentCode } from "@/lib/agentCodeHighlight"
import { groupAgentSteps } from "@/lib/agentChatSteps"
import type { AgentStep, StepStatus } from "@/lib/agentChatTypes"
import { AIProposalPreview } from "@/components/ai-proposal-preview"
import type { AIProposal } from "@/lib/types"

export function prettyResult(text?: string): string {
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

export const AgentStepView = React.memo(function AgentStepView({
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
              <pre
                className="scrollbar-thin bg-background/70 max-h-32 overflow-auto rounded p-1.5 font-mono text-[10px] whitespace-pre-wrap"
                dangerouslySetInnerHTML={{
                  __html: (() => {
                    const args = step.args as Record<string, unknown>
                    if (step.kind === "tool" && step.name === "mongoui_sql" && typeof args?.query === "string" && args.query.trim()) {
                      return highlightAgentCode(args.query, "sql")
                    }
                    const text = prettyResult(JSON.stringify(args))
                    const language = agentToolLanguage(step.name) ?? "json"
                    return highlightAgentCode(text, language)
                  })(),
                }}
              />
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
                {proposal.operation === "feedback"
                  ? t("aiApprovals.feedbackTargetShort")
                  : proposal.operation === "memory_update"
                    ? t("aiApprovals.memoryTargetShort")
                    : `${proposal.connectionId} / ${proposal.database} / ${proposal.collection}`}
              </div>
              {proposal.count > 0 ? (
                <div className="text-muted-foreground">
                  {t("agentDock.matches", { count: proposal.count })}
                </div>
              ) : null}
              <AIProposalPreview proposal={proposal} compact />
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
})

const AgentStepGroup = React.memo(function AgentStepGroup({
  steps,
  onProposalAction,
  busyProposal,
}: {
  steps: AgentStep[]
  onProposalAction: (proposal: AIProposal, action: "approve" | "reject" | "apply" | "rollback") => void
  busyProposal: string | null
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const status: StepStatus = steps.some((step) => step.status === "running")
    ? "running"
    : steps.some((step) => step.status === "error")
      ? "error"
      : "ok"
  return (
    <div className="bg-muted/20 rounded-md border text-xs">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
      >
        {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <Wrench className="text-muted-foreground size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {t("agentDock.toolCallsCount", { count: steps.length })}
        </span>
        <StepIcon status={status} />
      </button>
      {open ? (
        <div className="space-y-1.5 border-t px-2 py-2">
          {steps.map((step) => (
            <AgentStepView
              key={step.id}
              step={step}
              onProposalAction={onProposalAction}
              busyProposal={busyProposal}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
})

export const AgentStepsView = React.memo(function AgentStepsView({
  steps,
  onProposalAction,
  busyProposal,
}: {
  steps: AgentStep[]
  onProposalAction: (proposal: AIProposal, action: "approve" | "reject" | "apply" | "rollback") => void
  busyProposal: string | null
}) {
  const segments = React.useMemo(() => groupAgentSteps(steps), [steps])
  return (
    <div className="space-y-1.5">
      {segments.map((segment) => {
        if (segment.type === "single") {
          return (
            <AgentStepView
              key={segment.step.id}
              step={segment.step}
              onProposalAction={onProposalAction}
              busyProposal={busyProposal}
            />
          )
        }
        if (segment.steps.length === 1) {
          const step = segment.steps[0]
          return (
            <AgentStepView
              key={step.id}
              step={step}
              onProposalAction={onProposalAction}
              busyProposal={busyProposal}
            />
          )
        }
        return (
          <AgentStepGroup
            key={segment.id}
            steps={segment.steps}
            onProposalAction={onProposalAction}
            busyProposal={busyProposal}
          />
        )
      })}
    </div>
  )})
