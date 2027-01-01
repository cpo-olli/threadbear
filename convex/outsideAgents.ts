// Whether agents outside Threadbear, connected over MCP (mcp.ts), are let in
// at all, and whether one connection still is. An experiment, off unless the
// user turns it on at a computer (runner/src/experiments/outsideAgents.md):
// each runner's heartbeat says how it has it (`outsideAgents`, API 203), and
// one from before it says nothing, so nothing of theirs is ever handed to it.
//
// The main Mac's is the switch for all of them. A computer with its own key
// has its own as well, for its own threads. What's asked here is asked again
// on every call, before a command is handed out (commandSender.ts), and by
// the runner itself (runner/src/outside-agents.ts), so off is off at once.
//
// Nothing here imports sync.ts or phone.ts: commandSender.ts imports this.
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { mainOwnerRunner } from './lib';
import { agentName, type ConnectedAgent } from '../runner/src/connected-agent';

const WHERE = "Settings > Advanced > Experiments, on the main computer";
export const AGENTS_OFF = `Agents outside Threadbear are switched off, so none can connect or do anything. "Agents outside Threadbear" is the switch, in Threadbear's ${WHERE}.`;
export const AGENTS_TOO_OLD = "The main computer's Threadbear is from before agents outside Threadbear could connect. Update it first.";
export const THERE_OFF = 'Agents outside Threadbear are switched off on the computer that thread is on.';
export const THERE_TOO_OLD = "The computer that thread is on has a Threadbear from before agents outside Threadbear could connect, so it can't be reached until it's updated.";
export const SIGN_IN_ENDED = "The Threadbear sign-in this connection was allowed with has ended. Connect again from the Threadbear website's Connected agents page.";
export const DISCONNECTED = "This connection was disconnected in Threadbear. Connect again from the Threadbear website's Connected agents page.";

type Ctx = QueryCtx | MutationCtx;

/** The main Mac's runner, asleep or not. */
export async function mainRow(ctx: Ctx): Promise<Doc<'runners'> | null> {
  const runners = [];
  for await (const r of ctx.db.query('runners')) runners.push(r);
  const main = await mainOwnerRunner(ctx, runners, false);
  return runners.find((r) => r.runnerId === main) ?? null;
}

/** Why agents outside Threadbear can't be used just now, or undefined when they can. */
export async function agentsOff(ctx: Ctx): Promise<string | undefined> {
  const main = await mainRow(ctx);
  return main?.outsideAgents === 'on' ? undefined : main && main.outsideAgents === undefined ? AGENTS_TOO_OLD : AGENTS_OFF;
}

/** The same for one computer's threads, once agentsOff has said nothing. */
export function runnerOff(r: Doc<'runners'> | null): string | undefined {
  return r?.outsideAgents === 'on' ? undefined : r?.outsideAgents === undefined ? THERE_TOO_OLD : THERE_OFF;
}

export async function runnerRow(ctx: Ctx, runnerId: string): Promise<Doc<'runners'> | null> {
  return ctx.db.query('runners').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
}

/** Whether a runner knows outside content marked `mcp` stays held whatever its email switch says. */
export const keepsAgentsHeld = (r: Doc<'runners'> | null): boolean => r?.outsideAgents !== undefined;

/** Which connection is asking: the sign-in that allowed it, and its own id. */
export const whoArgs = { tokenId: v.string(), connectionId: v.string() };
export type Who = { tokenId: string; connectionId: string };

/** The sign-in a connection was allowed with, while it's good: revoking that browser, or its running out, ends the connection too. */
async function liveSignIn(ctx: Ctx, tokenId: string): Promise<Id<'tokens'> | undefined> {
  const id = ctx.db.normalizeId('tokens', tokenId);
  const row = id ? await ctx.db.get('tokens', id) : null;
  return row && !row.revokedAt && row.expiresAt >= Date.now() ? row._id : undefined;
}

/** A connection that sign-in allowed, while it's still there. The component's list is per sign-in, so another's is never found. */
async function liveConnection(ctx: Ctx, who: Who) {
  return (await ctx.runQuery(components.mcp.grants.list, { userId: who.tokenId })).find((g) => g._id === who.connectionId);
}

/**
 * What every tool asks first, and again each time it looks: that agents are
 * switched on, that the sign-in and the connection are still good, and that
 * the connection may do this. Throws what to tell the agent.
 */
export async function requireConnection(ctx: Ctx, who: Who, scope: string): Promise<{ signIn: Id<'tokens'>; agent: ConnectedAgent; scopes: string[] }> {
  const off = await agentsOff(ctx);
  if (off) throw new ConvexError(off);
  const signIn = await liveSignIn(ctx, who.tokenId);
  if (!signIn) throw new ConvexError(SIGN_IN_ENDED);
  const grant = await liveConnection(ctx, who);
  if (!grant) throw new ConvexError(DISCONNECTED);
  // The component checks the token's own scopes before it runs a tool.
  if (!grant.scopes.includes(scope)) throw new ConvexError("This connection isn't allowed to do that. Connect again and allow it.");
  return { signIn, agent: { id: grant._id, name: agentName(grant.name) }, scopes: grant.scopes };
}

/**
 * Why a waiting `outside` command won't be handed to its runner any more, or
 * undefined while it may be. Its sign-in has been checked by then (commandSender.ts).
 */
export async function outsideGone(ctx: Ctx, c: Doc<'commands'>): Promise<string | undefined> {
  const off = (await agentsOff(ctx)) ?? runnerOff(await runnerRow(ctx, c.runnerId));
  if (off) return off;
  const agent = (c.args as { agent?: { id?: unknown } } | undefined)?.agent?.id;
  const live = c.issuerTokenId !== undefined && typeof agent === 'string' && (await liveConnection(ctx, { tokenId: c.issuerTokenId, connectionId: agent }));
  return live ? undefined : 'The agent that sent it was disconnected before its runner took it.';
}

// Connecting an agent starts from Threadbear, on the website's Connected
// agents page, and stays open for this long. Anyone can make a request with an
// agent of their own and send its /connect link on, so outside that time no
// request is made and none can be allowed, and one from before it opened never
// can: the page a sent link shows is what might have made the user open it.
const CONNECT_MS = 10 * 60_000;
// More than anyone needs who has another go, and room for a list in one row.
const REQUESTS_MAX = 200;

/** The open window, if there is one: its time isn't up, and the browser that opened it is still signed in. */
export async function openWindow(ctx: Ctx): Promise<Doc<'connectWindows'> | undefined> {
  const w = await ctx.db.query('connectWindows').first();
  return w && w.until > Date.now() && (await liveSignIn(ctx, w.openedBy)) ? w : undefined;
}

/** Opens it for ten minutes, or leaves one that's open as it is. When it closes. */
export async function openConnectWindow(ctx: MutationCtx, openedBy: Id<'tokens'>): Promise<number> {
  const open = await openWindow(ctx);
  if (open) return open.until;
  await closeConnectWindow(ctx);
  const until = Date.now() + CONNECT_MS;
  await ctx.db.insert('connectWindows', { until, openedBy, requests: [] });
  return until;
}

export async function closeConnectWindow(ctx: MutationCtx): Promise<void> {
  for await (const w of ctx.db.query('connectWindows')) await ctx.db.delete('connectWindows', w._id);
}

/** The window an agent may start connecting in now, if there is one, for http.ts as its browser arrives. */
export const connecting = internalQuery({
  args: {},
  returns: v.union(v.id('connectWindows'), v.null()),
  handler: async (ctx) => (await openWindow(ctx))?._id ?? null,
});

/** One did, and this is its request: that window's from here on. Not another's, opened while it was being made. */
export const noteRequest = internalMutation({
  args: { requestId: v.string(), windowId: v.id('connectWindows') },
  returns: v.null(),
  handler: async (ctx, { requestId, windowId }) => {
    const w = await openWindow(ctx);
    if (w?._id === windowId && w.requests.length < REQUESTS_MAX) await ctx.db.patch('connectWindows', w._id, { requests: [...w.requests, requestId] });
    return null;
  },
});

// How many of a sign-in's connections one pass takes out: each has a token for every time it was refreshed.
const DROP_AT_ONCE = 10;
/**
 * A sign-in that's over (revoked: tokens.ts; run out: sync.ts
 * dropExpiredSenders) takes the connections it allowed with it. The tools ask
 * about it each time all the same, but the component answers a refresh, a
 * hello and the list of tools by its own tokens alone, and Connected agents
 * no longer shows them.
 */
export const dropConnections = internalMutation({
  args: { tokenId: v.id('tokens'), last: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { tokenId, last }): Promise<null> => {
    if (await liveSignIn(ctx, tokenId)) return null;
    const grants = await ctx.runQuery(components.mcp.grants.list, { userId: tokenId });
    for (const g of grants.slice(0, DROP_AT_ONCE)) await ctx.runMutation(components.mcp.grants.revoke, { userId: tokenId, grantId: g._id });
    if (grants.length > DROP_AT_ONCE) await ctx.scheduler.runAfter(0, internal.outsideAgents.dropConnections, { tokenId, ...(last ? { last } : {}) });
    // One allowed just before it ended has a minute to become a connection.
    else if (!last) await ctx.scheduler.runAfter(5 * 60_000, internal.outsideAgents.dropConnections, { tokenId, last: true });
    return null;
  },
});

/** agentsOff for http.ts, which answers for the MCP routes before the component does. */
export const off = internalQuery({
  args: {},
  returns: v.union(v.null(), v.string()),
  handler: async (ctx) => (await agentsOff(ctx)) ?? null,
});
