import { storageGetBool, storageRemove, storageSetBool } from "@/lib/storage"
import { useEffect, useState } from "react"

import { agentTools, callAgentTool } from "@/lib/agentTools"

/**
 * Browser agent bridge.
 *
 * Once the user opts in, `window.mongouiAgent` lets browser extensions,
 * bookmarklets and the console call the same tools as the UI. Nothing is
 * exposed before the switch is turned on; turning it off removes the global
 * immediately.
 *
 * Tools are OFF by default: a user must explicitly allow a browser agent before
 * anything is registered.
 */

declare global {
  interface Window {
    mongouiAgent?: {
      version: string
      tools: { name: string; description: string }[]
      call: (name: string, args?: Record<string, unknown>) => Promise<unknown>
    }
  }
}

// --- opt-in gate ------------------------------------------------------------

const PREF_KEY = "mongoui-agent-enabled"
let agentEnabled = readPref()
const prefListeners = new Set<(v: boolean) => void>()

function readPref(): boolean {
  return storageGetBool(PREF_KEY)
}

export function setAgentEnabled(value: boolean): void {
  if (agentEnabled === value) return
  agentEnabled = value
  if (value) storageSetBool(PREF_KEY, true)
  else storageRemove(PREF_KEY)
  for (const listener of prefListeners) listener(value)
}

/** Reactive boolean for the opt-in switch. */
export function useAgentEnabled(): boolean {
  const [value, setValue] = useState(agentEnabled)
  useEffect(() => {
    prefListeners.add(setValue)
    setValue(agentEnabled)
    return () => {
      prefListeners.delete(setValue)
    }
  }, [])
  return value
}

/** The tools exposed to agents, for display in the UI. */
export function agentToolList(): { name: string; description: string }[] {
  return agentTools.map((t) => ({ name: t.name, description: t.description }))
}

export function installAgentTools(): () => void {
  window.mongouiAgent = {
    version: "1",
    tools: agentToolList(),
    call: (name, args) => callAgentTool(name, args),
  }

  return () => {
    try {
      delete window.mongouiAgent
    } catch {
      /* ignore */
    }
  }
}
