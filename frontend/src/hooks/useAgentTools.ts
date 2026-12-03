import { useEffect } from "react"

import { installAgentTools, useAgentEnabled } from "@/lib/browserAgent"

/**
 * Exposes mongoUI's agent tools on `window.mongouiAgent` only while the user
 * has explicitly enabled "allow browser agent" (off by default). Turning the
 * switch off removes the global immediately.
 */
export function useAgentTools() {
  const enabled = useAgentEnabled()
  useEffect(() => {
    if (!enabled) return
    return installAgentTools()
  }, [enabled])
}
