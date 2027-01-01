// A message from an agent outside Threadbear, connected over MCP
// (experiments/outsideAgents.md; docs/protocol/outside.md, "Agents connected
// over MCP"): its shape on the way from the backend, and the line it starts
// with in the thread. Pure and shared: the backend makes one
// (convex/mcpThreads.ts) and the runner reads it (outside-agents.ts,
// readAgentMessage).

/** The `outside` source of what such an agent sends (runner/outside.ts). */
export const MCP_SOURCE = 'mcp';

/** The command kind that carries one. A runner from before it knows no such command, so it can only refuse it. */
export const OUTSIDE_COMMAND = 'outside';

/**
 * How one starts in the thread: `[Sent by the connected agent "<name>"]`. The
 * name is the one on its connection, which the agent gave itself. The apps
 * draw it from this line, and the runner knows by it that it isn't the user.
 */
export const CONNECTED_AGENT_PREFIX = '[Sent by the connected agent "';

/** Whether a message is such an agent's own words, not a held thread's passed on under the same mark. */
export function fromConnectedAgent(m: { text: string; outside?: string }): boolean {
  return m.outside === MCP_SOURCE && m.text.startsWith(CONNECTED_AGENT_PREFIX);
}

/** The name in that line, or undefined for any other text. */
export function connectedAgentName(text: string): string | undefined {
  if (!text.startsWith(CONNECTED_AGENT_PREFIX)) return undefined;
  const end = text.indexOf('"]', CONNECTED_AGENT_PREFIX.length);
  return end < 0 ? undefined : text.slice(CONNECTED_AGENT_PREFIX.length, end);
}

export const AGENT_NAME_MAX = 60;
export const AGENT_TEXT_MAX = 20_000;
export const AGENT_TITLE_MAX = 100;

/**
 * An agent's name for itself, safe in that line and on the Allow page: no
 * line breaks, control or direction marks, quotes or square brackets, so it
 * can't end the line early or read as more than a name.
 */
export function agentName(raw: unknown): string {
  const plain = typeof raw === 'string' ? raw.replace(/[\p{C}\p{Z}\s]+/gu, ' ').replace(/["“”„‟″[\]]/g, '').replace(/ +/g, ' ').trim() : '';
  return [...plain].slice(0, AGENT_NAME_MAX).join('').trim() || 'An agent';
}

export function connectedHeader(name: string): string {
  return `${CONNECTED_AGENT_PREFIX}${agentName(name)}"]`;
}

/** What it said, without that line. Any other text comes back as it is. */
export function withoutConnectedHeader(text: string): string {
  if (!text.startsWith(CONNECTED_AGENT_PREFIX)) return text;
  const end = text.indexOf('\n');
  return end < 0 ? text : text.slice(end + 1).trimStart();
}

export type ConnectedAgent = { id: string; name: string };
/** Where a thread it starts goes: a folder or a project the runner itself lists, never a path of the agent's own. */
export type AgentPlace = { folder: string } | { projectId: string };
export type AgentMessage = { agent: ConnectedAgent; text: string; title?: string; place?: AgentPlace };
