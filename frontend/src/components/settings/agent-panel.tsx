import * as React from "react"

import { Panel } from "@/components/settings/panel"
import { SettingRow } from "@/components/settings/rows"
import { Switch } from "@/components/ui/switch"
import { agentToolList, setAgentEnabled, useAgentEnabled } from "@/lib/browserAgent"
import { useI18n } from "@/lib/i18n"

/** Settings → Browser agent: opt-in switch and the exposed tool names. */
export function AgentPanel() {
  const { t } = useI18n()
  const enabled = useAgentEnabled()
  const tools = React.useMemo(() => agentToolList(), [])

  return (
    <Panel title={t("settings.section.agent")} description={t("settings.agentDesc")}>
      <div className="divide-y rounded-lg border">
        <SettingRow
          title={t("agent.allow")}
          description={t("agent.hint")}
          control={<Switch checked={enabled} onCheckedChange={setAgentEnabled} />}
        />
      </div>
      {enabled ? (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">{t("agent.toolsHint")}</p>
          <div className="text-muted-foreground scrollbar-thin max-h-64 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
            {tools.map((tool) => (
              <div key={tool.name} className="truncate" title={tool.description}>
                {tool.name}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Panel>
  )
}
