import { Activity, BarChart3, Braces, Code2, Copy, Download, Ellipsis, Eraser, Lightbulb, ListFilter, Radio, Rows3, ShieldCheck, Upload } from "lucide-react"

import { useFilterActions } from "@/components/documents/filter-actions"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useI18n } from "@/lib/i18n"

interface DocumentsMoreMenuProps {
  readOnly: boolean
  hasDocuments: boolean
  onImport: () => void
  onExport: () => void
  onExplain: () => void
  onOpenBuilder: () => void
  onCopyCollection: () => void
  onChart: () => void
  onCopyMongo: () => void
  onCopySql: () => void
  onLiveTail: () => void
  onIndexAdvisor: () => void
  onDataQuality: () => void
  /** Open the sort & projection editor. */
  onSortProjection: () => void
  /** Highlight the entry when a custom sort or projection is active. */
  sortProjectionActive: boolean
}

/** The overflow menu of secondary document actions. */
export function DocumentsMoreMenu({
  readOnly,
  hasDocuments,
  onImport,
  onExport,
  onExplain,
  onOpenBuilder,
  onCopyCollection,
  onChart,
  onCopyMongo,
  onCopySql,
  onLiveTail,
  onIndexAdvisor,
  onDataQuality,
  onSortProjection,
  sortProjectionActive,
}: DocumentsMoreMenuProps) {
  const { t } = useI18n()
  const filterActions = useFilterActions()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" title={t("docs.more")} aria-label={t("docs.more")}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="scrollbar-thin max-h-[var(--radix-dropdown-menu-content-available-height)] w-56 overflow-y-auto">
        <DropdownMenuItem onSelect={onOpenBuilder}>
          <ListFilter /> {t("filter.builder")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!filterActions}
          title={t("docs.formatQuery")}
          onSelect={() => filterActions?.format()}
        >
          <Braces /> {t("docs.format")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!filterActions} onSelect={() => filterActions?.clear()}>
          <Eraser /> {t("mql.clear")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSortProjection}>
          <Rows3 /> {t("docs.sortProjection")}
          {sortProjectionActive ? (
            <span className="bg-primary ml-auto size-1.5 rounded-full" aria-hidden />
          ) : null}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={readOnly} onSelect={onImport}>
          <Upload /> {t("transfer.importAction")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onExport}>
          <Download /> {t("transfer.exportAction")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onExplain}>
          <Activity /> {t("explain.title")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={readOnly} onSelect={onCopyCollection}>
          <Copy /> {t("copy.action")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onLiveTail}>
          <Radio /> {t("docs.liveTail")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onIndexAdvisor}>
          <Lightbulb /> {t("advisor.open")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onDataQuality}>
          <ShieldCheck /> {t("docs.dataQuality")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasDocuments} onSelect={onChart}>
          <BarChart3 /> {t("chart.open")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onCopyMongo}>
          <Braces /> {t("docs.copyMongo")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onCopySql}>
          <Code2 /> {t("docs.copySql")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
