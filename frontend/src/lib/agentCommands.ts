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

const handlers = new Map<string, AgentCommandHandler>()

export const AGENT_CLIENT_COMMANDS = [
  "context.get",
  "filter.apply",
  "filter.append",
  "query.run",
  "chart.open",
  "view.save",
  "selection.get",
] as const

export function registerAgentCommand(
  name: string,
  handler: AgentCommandHandler,
): () => void {
  handlers.set(name, handler)
  return () => {
    if (handlers.get(name) === handler) handlers.delete(name)
  }
}

export function hasAgentCommand(name: string): boolean {
  return handlers.has(name)
}

export async function executeAgentCommand(
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const handler = handlers.get(name)
  if (!handler) {
    throw new Error(`Command is not available on the current page: ${name}`)
  }
  return await handler(args)
}
