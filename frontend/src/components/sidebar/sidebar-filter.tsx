import { Search, SlidersHorizontal, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { useI18n } from "@/lib/i18n"

interface SidebarFilterProps {
  filter: string
  onFilterChange: (value: string) => void
  showSystemCollections: boolean
  onShowSystemCollectionsChange: (value: boolean) => void
  showSystemDatabases: boolean
  onShowSystemDatabasesChange: (value: boolean) => void
}

/** Sidebar search field and the system-database/collection visibility options. */
export function SidebarFilter({
  filter,
  onFilterChange,
  showSystemCollections,
  onShowSystemCollectionsChange,
  showSystemDatabases,
  onShowSystemDatabasesChange,
}: SidebarFilterProps) {
  const { t } = useI18n()

  return (
    <div className="flex shrink-0 items-center gap-1 border-b px-2 py-2">
      <div className="relative min-w-0 flex-1">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
        <Input
          value={filter}
          onChange={(event) => onFilterChange(event.target.value)}
          placeholder={t("sidebar.filter")}
          aria-label={t("sidebar.filterAria")}
          spellCheck={false}
          autoComplete="off"
          className="h-8 pr-7 pl-8 text-xs"
        />
        {filter ? (
          <button
            type="button"
            onClick={() => onFilterChange("")}
            aria-label={t("sidebar.clearFilter")}
            className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("sidebar.filterOptions")}
            aria-label={t("sidebar.filterOptions")}
          >
            <SlidersHorizontal />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 space-y-3">
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("sidebar.filterSyntaxTitle")}</p>
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              {t("sidebar.filterSyntax")}
            </p>
          </div>
          <div className="bg-border h-px" />
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="sidebar-show-system-collections" className="cursor-pointer text-xs">
              {t("sidebar.showSystemCollections")}
            </label>
            <Switch
              id="sidebar-show-system-collections"
              checked={showSystemCollections}
              onCheckedChange={onShowSystemCollectionsChange}
              aria-label={t("sidebar.showSystemCollections")}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="sidebar-show-system-databases" className="cursor-pointer text-xs">
              {t("sidebar.showSystemDatabases")}
            </label>
            <Switch
              id="sidebar-show-system-databases"
              checked={showSystemDatabases}
              onCheckedChange={onShowSystemDatabasesChange}
              aria-label={t("sidebar.showSystemDatabases")}
            />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
