import {
  LockKeyhole,
  Menu,
  PanelLeft,
  PanelLeftClose,
  ScanSearch,
  Search,
  SquareTerminal,
  X,
} from "lucide-react"

import { useAuth } from "@/components/auth-gate"
import { ConnectionStatus } from "@/components/connection-status"
import { HeaderSearch } from "@/components/header-search"
import { SettingsDialog } from "@/components/settings-dialog"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { prefetchSettingsChunks } from "@/lib/prefetch"
import type { CollectionTab } from "@/lib/collectionTabs"
import type { Connection, Selection } from "@/lib/types"

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

interface AppHeaderProps {
  selection: Selection
  selectedConnection?: Connection
  connections: Connection[]
  tabs: CollectionTab[]
  isDesktop: boolean
  sidebarCollapsed: boolean
  sidebarOpen: boolean
  scriptOpen: boolean
  authEnabled: boolean
  onToggleSidebar: () => void
  onToggleScript: () => void
  onSelect: (selection: Selection) => void
  onOpenQuery: (selection: Selection, filter: string) => void
  onOpenGlobalSearch: (term?: string) => void
  onOpenPalette: () => void
  onReconnect: () => void
  onFeedback: () => void
}

/** Top bar: sidebar toggle, current scope, search, connection health and tools. */
export function AppHeader({
  selection,
  selectedConnection,
  connections,
  tabs,
  isDesktop,
  sidebarCollapsed,
  sidebarOpen,
  scriptOpen,
  authEnabled,
  onToggleSidebar,
  onToggleScript,
  onSelect,
  onOpenQuery,
  onOpenGlobalSearch,
  onOpenPalette,
  onReconnect,
  onFeedback,
}: AppHeaderProps) {
  const { t } = useI18n()
  const { lock } = useAuth()

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onToggleSidebar}
        title={t("sidebar.toggle")}
        aria-label={t("sidebar.toggle")}
      >
        {isDesktop ? (
          sidebarCollapsed ? (
            <PanelLeft />
          ) : (
            <PanelLeftClose />
          )
        ) : sidebarOpen ? (
          <X />
        ) : (
          <Menu />
        )}
      </Button>
      <div className="min-w-0 truncate text-sm">
        {/* The collection view already renders its own db/collection path,
            so the top bar only shows the connection (scope) instead of
            repeating it. */}
        {selection.kind === "dashboard" ? (
          <span className="font-medium">{t("dashboard.title")}</span>
        ) : selection.kind !== "welcome" && selectedConnection ? (
          <span className="font-medium">{selectedConnection.name}</span>
        ) : (
          <span className="font-medium md:hidden">MongoUI</span>
        )}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <HeaderSearch
          connections={connections}
          tabs={tabs}
          onSelect={onSelect}
          onOpenQuery={onOpenQuery}
          onOpenGlobalSearch={onOpenGlobalSearch}
          onOpenPalette={onOpenPalette}
        />
        {selectedConnection ? (
          <ConnectionStatus connection={selectedConnection} onReconnect={onReconnect} />
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => onOpenGlobalSearch()}
          onMouseEnter={prefetchSettingsChunks}
          onFocus={prefetchSettingsChunks}
          title={t("search.globalTitle")}
          aria-label={t("search.globalTitle")}
        >
          <ScanSearch />
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenPalette}
          onMouseEnter={prefetchSettingsChunks}
          onFocus={prefetchSettingsChunks}
          title={t("palette.open")}
          className="text-muted-foreground gap-2 lg:hidden"
        >
          <Search className="size-3.5" />
          <kbd className="hidden font-mono text-[10px] sm:inline">
            {IS_MAC ? "⌘K" : "Ctrl K"}
          </kbd>
        </Button>
        <Button
          variant={scriptOpen ? "secondary" : "ghost"}
          size="icon-sm"
          onClick={onToggleScript}
          disabled={selection.kind !== "collection"}
          title={t("script.toggle")}
          aria-label={t("script.toggle")}
        >
          <SquareTerminal />
        </Button>
        {authEnabled ? (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void lock()}
            title={t("lock.action")}
            aria-label={t("lock.action")}
          >
            <LockKeyhole />
          </Button>
        ) : null}
        <SettingsDialog authEnabled={authEnabled} onFeedback={onFeedback} />
      </div>
    </header>
  )
}
