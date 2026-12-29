import * as React from "react"
import { Check, Copy, FileDiff } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { copyToClipboard } from "@/lib/clipboard"
import { useI18n } from "@/lib/i18n"
import { prettyJSON } from "@/lib/mongo"
import { lineDiff, proposalOperation, updateSampleDiff } from "@/lib/proposalDiff"
import { cn } from "@/lib/utils"
import type { AIProposal } from "@/lib/types"

interface AIProposalPreviewProps {
  proposal: AIProposal
  compact?: boolean
}

/** Structured preview for AI/MCP write proposals, including update diffs. */
export function AIProposalPreview({ proposal, compact = false }: AIProposalPreviewProps) {
  const { t } = useI18n()
  const [copied, setCopied] = React.useState(false)
  const preview =
    proposal.preview && typeof proposal.preview === "object" && !Array.isArray(proposal.preview)
      ? (proposal.preview as Record<string, unknown>)
      : null
  const operation = proposalOperation(proposal.preview, proposal.operation)
  const sample = Array.isArray(preview?.sample)
    ? preview?.sample
    : Array.isArray(preview?.documents)
      ? preview?.documents
      : []
  const updateDiff = React.useMemo(() => updateSampleDiff(proposal.preview), [proposal.preview])
  const diffLines = React.useMemo(() => {
    if (!updateDiff) return []
    return lineDiff(prettyJSON(updateDiff.before), prettyJSON(updateDiff.after))
  }, [updateDiff])

  const feedbackTitle =
    operation === "feedback" && typeof preview?.title === "string" ? preview.title : ""
  const feedbackBody =
    operation === "feedback" && typeof preview?.body === "string" ? preview.body : ""
  const memoryContent =
    operation === "memory_update" && typeof preview?.content === "string" ? preview.content : ""
  const memoryPrevious =
    operation === "memory_update" && typeof preview?.previous === "string" ? preview.previous : ""
  const memoryDiff = React.useMemo(() => {
    if (operation !== "memory_update") return []
    return lineDiff(memoryPrevious, memoryContent)
  }, [operation, memoryPrevious, memoryContent])

  const copyText = prettyJSON(proposal.preview ?? {})
  const copy = async () => {
    if (await copyToClipboard(copyText)) {
      setCopied(true)
      toast.success(t("common.copied"))
      window.setTimeout(() => setCopied(false), 1500)
    } else {
      toast.error(t("common.copyFailed"))
    }
  }

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="font-mono text-[9px] uppercase">
          {operation}
        </Badge>
        {proposal.count > 0 ? (
          <span className="text-muted-foreground text-[11px]">
            {t("agentDock.matches", { count: proposal.count })}
          </span>
        ) : null}
        {proposal.rollbackable ? (
          <Badge variant="outline" className="text-[9px]">
            {t("aiApprovals.rollbackable")}
          </Badge>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto h-6 w-6"
          onClick={() => void copy()}
          title={t("aiApprovals.copyPreview")}
          aria-label={t("aiApprovals.copyPreview")}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
      </div>

      {operation === "feedback" ? (
        <div className="bg-background space-y-2 rounded border p-2">
          <p className="text-[11px] font-medium">{feedbackTitle}</p>
          <p className="text-muted-foreground text-[10px]">{t("aiApprovals.feedbackTarget")}</p>
          <pre className="scrollbar-thin bg-muted/30 max-h-48 overflow-auto rounded p-2 font-mono text-[10px] whitespace-pre-wrap">
            {feedbackBody}
          </pre>
        </div>
      ) : operation === "memory_update" ? (
        <div className="bg-background space-y-2 rounded border p-2">
          <p className="text-muted-foreground text-[10px]">{String(preview?.path ?? "memory.md")}</p>
          {memoryDiff.length > 0 ? (
            <div className="scrollbar-thin max-h-56 overflow-auto rounded font-mono text-[10px] whitespace-pre">
              {memoryDiff.map((line, index) => (
                <div
                  key={index}
                  className={cn(
                    "px-1",
                    line.type === "add" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                    line.type === "del" && "bg-destructive/10 text-destructive",
                  )}
                >
                  {line.type === "add" ? "+ " : line.type === "del" ? "- " : "  "}
                  {line.text}
                </div>
              ))}
            </div>
          ) : (
            <pre className="scrollbar-thin bg-muted/30 max-h-48 overflow-auto rounded p-2 font-mono text-[10px] whitespace-pre-wrap">
              {memoryContent}
            </pre>
          )}
        </div>
      ) : updateDiff ? (
        <>
          <div className={cn("grid gap-2", !compact && "md:grid-cols-2")}>
            <div>
              <p className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">
                {t("aiApprovals.before")}
              </p>
              <pre className="scrollbar-thin bg-destructive/5 border-destructive/20 max-h-44 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
                {prettyJSON(updateDiff.before)}
              </pre>
            </div>
            <div>
              <p className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">
                {t("aiApprovals.after")}
              </p>
              <pre className="scrollbar-thin border-emerald-500/20 bg-emerald-500/5 max-h-44 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
                {prettyJSON(updateDiff.after)}
              </pre>
            </div>
          </div>
          <div>
            <p className="text-muted-foreground mb-1 flex items-center gap-1 text-[10px] font-medium uppercase">
              <FileDiff className="size-3" /> {t("aiApprovals.diff")}
            </p>
            <div className="scrollbar-thin bg-background max-h-40 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre">
              {diffLines.map((line, index) => (
                <div
                  key={index}
                  className={cn(
                    "px-1",
                    line.type === "add" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                    line.type === "del" && "bg-destructive/10 text-destructive",
                  )}
                >
                  {line.type === "add" ? "+ " : line.type === "del" ? "- " : "  "}
                  {line.text}
                </div>
              ))}
            </div>
          </div>
        </>
      ) : sample.length > 0 && ["insert", "delete", "drop_collection"].includes(operation) ? (
        <div>
          <p className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">
            {operation === "insert" ? t("aiApprovals.documents") : t("aiApprovals.sample")} ({sample.length})
          </p>
          <pre className="scrollbar-thin bg-background max-h-56 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
            {prettyJSON(sample)}
          </pre>
          {typeof preview?.filter !== "undefined" ? (
            <p className="text-muted-foreground mt-1 font-mono text-[10px]">
              filter: {prettyJSON(preview.filter)}
            </p>
          ) : null}
        </div>
      ) : (
        <pre className="scrollbar-thin bg-background max-h-56 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
          {prettyJSON(proposal.preview)}
        </pre>
      )}
    </div>
  )
}
