import * as React from "react"
import { GitMerge } from "lucide-react"

import { api } from "@/lib/api"
import {
  MAX_CROSS_SOURCE_ROWS,
  combineCrossSource,
  crossSourceCellText,
  type CrossSourceMode,
  type CrossSourceResult,
} from "@/lib/crossSource"
import { useI18n } from "@/lib/i18n"
import type { Connection } from "@/lib/types"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DashboardSourcePicker,
  type DashboardSourceValue,
} from "@/components/dashboard-source-picker"

const SOURCE_LIMIT = 500

interface DashboardCrossSourceDialogProps {
  open: boolean
  connections: Connection[]
  onOpenChange: (open: boolean) => void
}

/** Read-only client-side join/union of two MongoDB sources. */
export function DashboardCrossSourceDialog({
  open,
  connections,
  onOpenChange,
}: DashboardCrossSourceDialogProps) {
  const { t } = useI18n()
  const [mode, setMode] = React.useState<CrossSourceMode>("join")
  const [left, setLeft] = React.useState<DashboardSourceValue>({
    connectionId: "",
    database: "",
    collection: "",
  })
  const [right, setRight] = React.useState<DashboardSourceValue>({
    connectionId: "",
    database: "",
    collection: "",
  })
  const [leftField, setLeftField] = React.useState("")
  const [rightField, setRightField] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState("")
  const [result, setResult] = React.useState<CrossSourceResult | null>(null)

  React.useEffect(() => {
    if (!open) return
    const connectionId = connections[0]?.id ?? ""
    setMode("join")
    setLeft({ connectionId, database: "", collection: "" })
    setRight({ connectionId, database: "", collection: "" })
    setLeftField("")
    setRightField("")
    setError("")
    setResult(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const sourcesReady =
    Boolean(left.connectionId && left.database && left.collection) &&
    Boolean(right.connectionId && right.database && right.collection)
  const fieldsReady = mode === "union" || Boolean(leftField.trim() && rightField.trim())
  const canRun = sourcesReady && fieldsReady && !loading

  const run = async () => {
    if (!canRun) return
    setLoading(true)
    setError("")
    setResult(null)
    try {
      const request = {
        filter: {},
        skip: 0,
        limit: SOURCE_LIMIT,
        includeTotal: false,
      }
      const [leftResult, rightResult] = await Promise.all([
        api.find(left.connectionId, left.database, left.collection, request),
        api.find(right.connectionId, right.database, right.collection, request),
      ])
      setResult(
        combineCrossSource(
          leftResult.documents ?? [],
          rightResult.documents ?? [],
          mode,
          leftField,
          rightField,
        ),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : t("dashboard.analysisFailed"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0 overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("dashboard.analysisTitle")}</DialogTitle>
          <DialogDescription>{t("dashboard.analysisDesc")}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium">{t("dashboard.analysisMode")}</span>
            <Select
              value={mode}
              onValueChange={(value) => {
                setMode(value as CrossSourceMode)
                setResult(null)
              }}
            >
              <SelectTrigger
                data-testid="cross-source-mode"
                aria-label={t("dashboard.analysisMode")}
                className="h-8 w-56 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="join">{t("dashboard.analysisJoin")}</SelectItem>
                <SelectItem value="union">{t("dashboard.analysisUnion")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <span className="text-xs font-medium">{t("dashboard.analysisSourceA")}</span>
              <DashboardSourcePicker
                connections={connections}
                value={left}
                onChange={setLeft}
                disabled={loading}
                testIdPrefix="cross-source-a"
              />
              {mode === "join" ? (
                <Input
                  data-testid="cross-source-left-field"
                  value={leftField}
                  onChange={(event) => setLeftField(event.target.value)}
                  placeholder={t("dashboard.analysisLeftField")}
                  spellCheck={false}
                  className="h-8 font-mono text-xs"
                />
              ) : null}
            </div>
            <div className="space-y-2">
              <span className="text-xs font-medium">{t("dashboard.analysisSourceB")}</span>
              <DashboardSourcePicker
                connections={connections}
                value={right}
                onChange={setRight}
                disabled={loading}
                testIdPrefix="cross-source-b"
              />
              {mode === "join" ? (
                <Input
                  data-testid="cross-source-right-field"
                  value={rightField}
                  onChange={(event) => setRightField(event.target.value)}
                  placeholder={t("dashboard.analysisRightField")}
                  spellCheck={false}
                  className="h-8 font-mono text-xs"
                />
              ) : null}
            </div>
          </div>
          {error ? <p className="text-destructive text-xs break-words">{error}</p> : null}
          {result ? (
            <>
              <p
                data-testid="cross-source-summary"
                className="text-muted-foreground text-[11px]"
              >
                {t("dashboard.analysisSummary", {
                  left: result.leftCount,
                  right: result.rightCount,
                  rows: result.rows.length,
                })}
              </p>
              {result.truncated ? (
                <p
                  data-testid="cross-source-truncated"
                  className="text-[11px] text-amber-600 dark:text-amber-400"
                >
                  {t("dashboard.analysisTruncated", { count: MAX_CROSS_SOURCE_ROWS })}
                </p>
              ) : null}
              {result.rows.length === 0 ? (
                <p className="text-muted-foreground text-xs">{t("dashboard.analysisEmpty")}</p>
              ) : (
                <div
                  data-testid="cross-source-result"
                  className="scrollbar-thin max-h-[46vh] w-full max-w-full min-w-0 overflow-auto rounded border"
                >
                  <Table className="w-max min-w-full text-[11px]">
                    <TableHeader className="bg-background sticky top-0 z-10">
                      <TableRow className="hover:bg-transparent">
                        {result.columns.map((column) => (
                          <TableHead key={column} className="h-7 px-2 font-mono text-[10px]">
                            {column}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.rows.map((row, index) => (
                        <TableRow
                          key={index}
                          style={{ contentVisibility: "auto", containIntrinsicSize: "auto 1.5rem" }}
                        >
                          {result.columns.map((column) => {
                            const text = crossSourceCellText(row[column])
                            return (
                              <TableCell
                                key={column}
                                className="max-w-[220px] truncate p-1.5 font-mono"
                                title={text}
                              >
                                {text}
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            {t("common.cancel")}
          </Button>
          <Button
            data-testid="cross-source-run"
            onClick={() => void run()}
            disabled={!canRun}
          >
            <GitMerge /> {loading ? t("common.loading") : t("dashboard.analysisRun")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
