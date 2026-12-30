/**
 * Semantic client-side command registry for the built-in AI agent.
 *
 * The backend agent can request a whitelisted UI command over SSE; the dock
 * executes the registered handler in the browser and posts the result back.
 * Never eval arbitrary scripts or shell commands here.
 *
 * Registrations are resolved by explicit scope (global < page < panel <
 * dialog), then explicit priority. Handlers with the same logical owner
 * replace each other safely, and ambiguous ties are resolved only by an
 * explicitly activated owner — never by registration/mount order.
 */

export type AgentCommandHandler = (
  args: Record<string, unknown>,
) => unknown | Promise<unknown>

export type AgentCommandScope = "global" | "page" | "panel" | "dialog"

export interface AgentCommandOptions {
  /** UI scope tier; defaults to "global". */
  scope?: AgentCommandScope
  /** Stable logical owner. Re-registering the same command + owner replaces it. */
  owner?: string
  /** Explicit tie-breaker within the same scope (higher wins, default 0). */
  priority?: number
}

const SCOPE_RANK: Record<AgentCommandScope, number> = {
  global: 0,
  page: 1,
  panel: 2,
  dialog: 3,
}

interface AgentCommandRegistration {
  name: string
  handler: AgentCommandHandler
  scope: AgentCommandScope
  owner: string
  priority: number
  token: symbol
}

const registrations = new Map<string, Map<string, AgentCommandRegistration>>()
const activeOwners: string[] = []
let anonymousSeq = 0

/** Mark a component/page owner as the active context for tie-breaking. */
export function activateAgentCommandOwner(owner: string): void {
  if (!owner) return
  const index = activeOwners.indexOf(owner)
  if (index >= 0) activeOwners.splice(index, 1)
  activeOwners.push(owner)
  if (activeOwners.length > 64) activeOwners.shift()
}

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
  options: AgentCommandOptions = {},
): () => void {
  const scope = options.scope ?? "global"
  const owner = options.owner ?? `anonymous:${++anonymousSeq}`
  const priority = options.priority ?? 0
  let byOwner = registrations.get(name)
  if (!byOwner) {
    byOwner = new Map()
    registrations.set(name, byOwner)
  }
  const registration: AgentCommandRegistration = {
    name,
    handler,
    scope,
    owner,
    priority,
    token: Symbol(`${name}:${owner}`),
  }
  // Replacing by (command, owner) makes remounts/rerenders deterministic and
  // prevents an older cleanup from removing the newer handler.
  byOwner.set(owner, registration)
  return () => {
    const current = registrations.get(name)
    if (!current || current.get(owner)?.token !== registration.token) return
    current.delete(owner)
    if (current.size === 0) registrations.delete(name)
    // Drop the owner from activation history when no commands remain for it.
    const stillOwned = [...registrations.values()].some((entries) => entries.has(owner))
    if (!stillOwned) {
      const index = activeOwners.indexOf(owner)
      if (index >= 0) activeOwners.splice(index, 1)
    }
  }
}

export function listAgentCommands(): string[] {
  return [...registrations.keys()].sort()
}

export function hasAgentCommand(name: string): boolean {
  return (registrations.get(name)?.size ?? 0) > 0
}

function rankKey(registration: AgentCommandRegistration): string {
  return `${SCOPE_RANK[registration.scope]}:${registration.priority}`
}

function resolveHandler(name: string): AgentCommandHandler | null {
  const byOwner = registrations.get(name)
  if (!byOwner || byOwner.size === 0) return null
  const candidates = [...byOwner.values()]
  let topScope = -1
  let topPriority = -Infinity
  for (const candidate of candidates) {
    const scopeRank = SCOPE_RANK[candidate.scope]
    if (
      scopeRank > topScope ||
      (scopeRank === topScope && candidate.priority > topPriority)
    ) {
      topScope = scopeRank
      topPriority = candidate.priority
    }
  }
  const top = candidates.filter(
    (candidate) =>
      SCOPE_RANK[candidate.scope] === topScope && candidate.priority === topPriority,
  )
  if (top.length === 1) return top[0].handler

  // Same explicit rank: prefer the owner the user most recently interacted
  // with. If no owner is active (or activation does not distinguish them),
  // fail loudly instead of silently depending on mount/registration order.
  const active = top
    .map((candidate) => ({ candidate, index: activeOwners.lastIndexOf(candidate.owner) }))
    .filter((entry) => entry.index >= 0)
    .sort((a, b) => b.index - a.index)
  if (
    active.length > 0 &&
    (active.length === 1 || active[0].index !== active[1].index)
  ) {
    return active[0].candidate.handler
  }
  const owners = top.map((candidate) => candidate.owner).join(", ")
  throw new Error(
    `Command "${name}" is ambiguous at scope ${rankKey(top[0])}; activate one owner (${owners})`,
  )
}

export async function executeAgentCommand(
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const handler = resolveHandler(name)
  if (!handler) {
    throw new Error(`Command is not available on the current page: ${name}`)
  }
  return await handler(args)
}
