import type { AgentStep } from "@/lib/agentChatTypes"

export type AgentStepSegment =
  | { type: "single"; step: AgentStep }
  | { type: "group"; id: string; steps: AgentStep[] }

/** Groups consecutive tool/client calls so the dock can collapse them to a count. */
export function groupAgentSteps(steps: AgentStep[]): AgentStepSegment[] {
  const segments: AgentStepSegment[] = []
  let currentGroup: AgentStep[] = []

  const flushGroup = () => {
    if (currentGroup.length === 0) return
    segments.push({
      type: "group",
      id: `group-${currentGroup[0].id}`,
      steps: currentGroup,
    })
    currentGroup = []
  }

  for (const step of steps) {
    if (step.kind === "tool" || step.kind === "client") {
      currentGroup.push(step)
    } else {
      flushGroup()
      segments.push({ type: "single", step })
    }
  }
  flushGroup()
  return segments
}
