/**
 * Semantic client-side command registry for the built-in AI agent.
 *
 * The backend agent can request a whitelisted UI command over SSE; the dock
 * executes the registered handler in the browser and posts the result back.
 * Never eval arbitrary scripts or shell commands here.
 */

export type AgentCommandHandler = (
  args: Record<string, unknown>,
) => unknown | Promise<unknown>

const handlers = new Map<string, AgentCommandHandler[]>()

export const AGENT_CLIENT_COMMANDS = [
  "context.get",
  "navigate.open",
  "filter.apply",
  "filter.append",
  "query.run",
  "chart.open",
  "chart.update",
  "chart.get",
  "chart.close",
  "chart.refresh",
  "chart.drilldown",
  "chart.pin",
  "chart.unpin",
  "dashboard.list",
  "dashboard.get",
  "dashboard.charts",
  "dashboard.reorder",
  "dashboard.resize",
  "session.list",
  "session.new",
  "session.switch",
  "session.rename",
  "session.delete",
  "session.export",
  "changelog.list",
  "changelog.latest",
  "byok.list",
  "byok.add",
  "byok.remove",
  "byok.select",
  "view.save",
  "selection.get",
  "js.eval",
] as const

export function registerAgentCommand(
  name: string,
  handler: AgentCommandHandler,
): () => void {
  const stack = handlers.get(name) ?? []
  stack.push(handler)
  handlers.set(name, stack)
  return () => {
    const current = handlers.get(name)
    if (!current) return
    const index = current.lastIndexOf(handler)
    if (index >= 0) current.splice(index, 1)
    if (current.length === 0) handlers.delete(name)
  }
}

export function listAgentCommands(): string[] {
  return [...handlers.keys()].sort()
}

export function hasAgentCommand(name: string): boolean {
  return (handlers.get(name)?.length ?? 0) > 0
}

export async function executeAgentCommand(
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const stack = handlers.get(name)
  const handler = stack?.[stack.length - 1]
  if (!handler) {
    throw new Error(`Command is not available on the current page: ${name}`)
  }
  return await handler(args)
}
