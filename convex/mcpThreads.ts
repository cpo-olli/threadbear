// What the MCP server's tools (mcp.ts) do to threads. All internal, so only
// mcp.ts reaches them, after the MCP component has checked the caller's token
// and its scope. Each takes who is asking (`tokenId`, the browser sign-in that
// allowed the connection, and `connectionId`) and asks outsideAgents.ts first,
// every time: agents switched on, and both still good.
//
// A thread is there for them only while its own runner says so (`offered` on
// its row), so one in a private folder is as good as not there. What they read
// is what a phone is sent (phone.ts stripThread and messagePage), and what they
// write goes to the runner as an `outside` command, which it holds as it does
// an email's (docs/protocol/outside.md, "Agents connected over MCP"): never as
// the user's own `send`.
//
// Results are shaped for a model to read: few fields, snake_case, and a cap
// on how much text one call returns.
import { ConvexError, v } from 'convex/values';
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { checkPhoneToken, pageLimit, sha256 } from './lib';
import { mainRow, requireConnection, runnerOff, runnerRow, whoArgs } from './outsideAgents';
import { countLimits, messagePage, projectOwners, queue, stripThread, withinLimits, type CountedLimit } from './phone';
import { AGENT_TEXT_MAX, AGENT_TITLE_MAX, connectedHeader, OUTSIDE_COMMAND, type AgentMessage, type AgentPlace } from '../runner/src/connected-agent';

export const READ = 'threads:read';
export const WRITE = 'threads:write';

// The tools' names for the lists they can see (schema.ts `views`). Archived
// threads aren't on offer.
const LISTS = { inbox: 'inbox', hibernating: 'hibernating' } as const;
type ListName = keyof typeof LISTS;
const listName = v.union(v.literal('inbox'), v.literal('hibernating'));

const LIST_DEFAULT = 20;
const LIST_MAX = 50;
// How many of a list's rows one call reads before it stops: a query has a
// read limit, and thread rows run to a few KB.
const LIST_SCAN = 600;
const QUERY_MAX = 200;
const READ_DEFAULT = 10;
const READ_MAX = 50;
// The most message text one read_thread or send_message answer carries. A
// mirrored message is up to 8,000 characters, so READ_MAX of them would be
// 400,000: more than a model should be handed in one tool result.
const TEXT_BUDGET = 60_000;
const LINE_MAX = 500;

// What one connection may do, and all of them together, in fixed windows
// (phone.ts withinLimits). Its messages count against its sign-in's own
// limits as well (phone.ts SEND_LIMITS).
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const AGENT_LIMITS = {
  calls: { one: [{ max: 60, windowMs: MINUTE }, { max: 1000, windowMs: 60 * MINUTE }], all: [{ max: 300, windowMs: MINUTE }] },
  sends: { one: [{ max: 20, windowMs: 10 * MINUTE }, { max: 100, windowMs: DAY }], all: [{ max: 60, windowMs: 10 * MINUTE }, { max: 300, windowMs: DAY }] },
  starts: { one: [{ max: 10, windowMs: 60 * MINUTE }, { max: 30, windowMs: DAY }], all: [{ max: 60, windowMs: DAY }] },
} as const;
// And how many of their messages may wait for one runner. A Mac asleep for a
// night still has room for the user's own (phone.ts WAITING_PER_RUNNER).
export const AGENTS_WAITING_MAX = 20;

function limitsOf(what: keyof typeof AGENT_LIMITS, connectionId: string): CountedLimit[] {
  const { one, all } = AGENT_LIMITS[what];
  return [
    ...one.map((l) => ({ key: `mcp:${what}:${connectionId}:${l.windowMs}`, max: l.max, windowMs: l.windowMs })),
    ...all.map((l) => ({ key: `mcp:${what}:everyone:${l.windowMs}`, max: l.max, windowMs: l.windowMs })),
  ];
}

const threadSummary = v.object({
  id: v.string(),
  title: v.string(),
  list: listName,
  // The runner's word for it: running, starting, idle, waiting (for an
  // approval or answer), error or stopped.
  status: v.string(),
  // Whose model it runs on: claude, codex or grok. Only Claude acts on what comes from here.
  runs_on: v.string(),
  needs_you: v.boolean(),
  unread: v.boolean(),
  folder: v.string(),
  last_activity_at: v.string(),
  preview: v.optional(v.string()),
  last_asked: v.optional(v.string()),
  projects: v.optional(v.array(v.string())),
  url: v.optional(v.string()),
});

const threadMessage = v.object({
  seq: v.number(),
  role: v.union(v.literal('user'), v.literal('assistant')),
  text: v.string(),
  at: v.string(),
  // The turn's reply, as end_turn wrote it (a `summary` row), rather than
  // something the agent said along the way.
  final_reply: v.optional(v.boolean()),
});

const line = (s: string) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX)}…` : s);

function threadUrl(threadId: string): { url?: string } {
  const site = process.env.CONVEX_SITE_URL;
  return site ? { url: `${site}/t/${encodeURIComponent(threadId)}` } : {};
}

// What the row says once it's stripped to what a phone is sent, projects included.
type Shown = Awaited<ReturnType<typeof stripThread>>;

function summaryOf(t: Shown) {
  return {
    id: t.threadId,
    title: line(t.title),
    list: (Object.keys(LISTS) as ListName[]).find((name) => LISTS[name] === t.view) ?? 'inbox',
    status: t.status,
    runs_on: t.provider,
    needs_you: t.needsYou,
    unread: t.unread,
    folder: t.cwd,
    last_activity_at: t.lastActivityAt,
    ...(t.preview ? { preview: line(t.preview) } : {}),
    ...(t.asked ? { last_asked: line(t.asked) } : {}),
    ...(t.projects?.length ? { projects: t.projects.map((p) => p.title) } : {}),
    ...threadUrl(t.threadId),
  };
}

// The id of a good phone or browser token, for mcp.ts's actions: the user id
// a connection allowed with it acts for.
export const tokenId = internalQuery({
  args: { token: v.string() },
  returns: v.id('tokens'),
  handler: async (ctx, { token }) => (await checkPhoneToken(ctx, token)).id,
});

// Every tool call's first step: whether this connection may make it at all,
// counted against how many it may make.
export const admit = internalMutation({
  args: { ...whoArgs, scope: v.string() },
  returns: v.null(),
  handler: async (ctx, { scope, ...who }) => {
    await requireConnection(ctx, who, scope);
    const limits = limitsOf('calls', who.connectionId);
    await withinLimits(ctx, limits, 'Too many calls from this connection');
    await countLimits(ctx, limits);
    return null;
  },
});

// What its own runner says of a thread, before whether that runner is on.
const isOffered = (t: Doc<'threads'>): boolean => Boolean(t.offered) && !t.archivedAt && t.view !== 'den';

// The runners whose threads are on offer: a heartbeat that says on.
function offering(ctx: QueryCtx): (t: Doc<'threads'>) => Promise<boolean> {
  const rows = new Map<string, Promise<boolean>>();
  return (t) => {
    if (!isOffered(t)) return Promise.resolve(false);
    let on = rows.get(t.runnerId);
    if (!on) rows.set(t.runnerId, (on = runnerRow(ctx, t.runnerId).then((r) => runnerOff(r) === undefined)));
    return on;
  };
}

// A thread these agents may reach. One they may not is answered as one that
// isn't there, whichever it is and however its computer is: that's off or
// behind only for one they could reach otherwise.
async function threadOnOffer(ctx: QueryCtx | MutationCtx, threadId: string): Promise<Doc<'threads'>> {
  const t = await ctx.db
    .query('threads')
    .withIndex('by_threadId', (q) => q.eq('threadId', threadId))
    .unique();
  if (t && isOffered(t)) {
    const why = runnerOff(await runnerRow(ctx, t.runnerId));
    if (why) throw new ConvexError(why);
    return t;
  }
  throw new ConvexError(`No thread with id "${threadId.slice(0, 80)}" that agents outside Threadbear can reach. Call list_threads to get thread ids.`);
}

// The words a search looks through: only what's shown.
const searchable = (t: Shown) => [t.title, t.preview, t.asked ?? '', t.cwd, ...(t.projects ?? []).map((p) => p.title)].join('\n').toLowerCase();

// The tools' results, which mcp.ts also gives the MCP component as each
// tool's `returns`: it publishes them as the tool's output schema and refuses
// a result that has any other field.
export const threadList = v.object({ threads: v.array(threadSummary), more: v.boolean() });

export const list = internalQuery({
  args: { ...whoArgs, list: v.optional(listName), query: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: threadList,
  handler: async (ctx, args) => {
    await requireConnection(ctx, args, READ);
    const want = pageLimit(args.limit, LIST_DEFAULT, LIST_MAX);
    const words = args.query?.trim().slice(0, QUERY_MAX).toLowerCase();
    const view = LISTS[args.list ?? 'inbox'];
    const owners = projectOwners(ctx);
    const on = offering(ctx);
    const threads = [];
    let read = 0;
    let more = false;
    for await (const doc of ctx.db.query('threads').withIndex('by_view_activity', (q) => q.eq('view', view)).order('desc')) {
      if (++read > LIST_SCAN) {
        more = true;
        break;
      }
      if (!(await on(doc))) continue;
      const t = await stripThread(doc, owners);
      if (words && !searchable(t).includes(words)) continue;
      if (threads.length >= want) {
        more = true;
        break;
      }
      threads.push(summaryOf(t));
    }
    return { threads, more };
  },
});

// The newest of `rows` (oldest first) whose text fits TEXT_BUDGET, always at
// least one, and whether any were left out.
function withinBudget<T extends { text: string }>(rows: T[]): { kept: T[]; cut: boolean } {
  let chars = 0;
  let from = rows.length;
  while (from > 0 && (from === rows.length || chars + rows[from - 1]!.text.length <= TEXT_BUDGET)) chars += rows[--from]!.text.length;
  return { kept: rows.slice(from).map((r) => (r.text.length > TEXT_BUDGET ? { ...r, text: `${r.text.slice(0, TEXT_BUDGET)}…` } : r)), cut: from > 0 };
}

type TextRow = { seq: number; role: 'user' | 'assistant'; text: string; at: string; final_reply?: boolean };

// A thread's user and assistant rows from messagePage (phone.ts), which
// already looks past tool rows and login notes, and the start of each one's
// turn's id, which isn't for the agent.
async function textRows(ctx: QueryCtx, threadId: string, limit: number, beforeSeq?: number): Promise<{ rows: TextRow[]; turns: Map<number, string>; hasMore: boolean }> {
  const page = await messagePage(ctx, { threadId, limit, noImages: true, ...(beforeSeq !== undefined ? { beforeSeq } : {}) });
  const rows: TextRow[] = [];
  const turns = new Map<number, string>();
  for (const m of page.messages) if (m.turn) turns.set(m.seq, m.turn);
  for (const m of page.messages) if (m.role === 'user' || m.role === 'assistant') rows.push({ seq: m.seq, role: m.role, text: m.text, at: m.at, ...(m.summary ? { final_reply: true } : {}) });
  return { rows, turns, hasMore: page.hasMore };
}

export const readResult = v.object({
  thread: v.object({
    ...threadSummary.fields,
    // The open card of asks from the agent's end_turn: what it is waiting
    // for the user to decide.
    questions: v.optional(v.array(v.object({ question: v.string(), options: v.optional(v.array(v.string())) }))),
  }),
  messages: v.array(threadMessage),
  has_more: v.boolean(),
});

export const read = internalQuery({
  args: { ...whoArgs, threadId: v.string(), limit: v.optional(v.number()), beforeSeq: v.optional(v.number()) },
  returns: readResult,
  handler: async (ctx, { threadId, limit, beforeSeq, ...who }) => {
    await requireConnection(ctx, who, READ);
    const t = await stripThread(await threadOnOffer(ctx, threadId), projectOwners(ctx));
    if (beforeSeq !== undefined && !Number.isFinite(beforeSeq)) throw new ConvexError('before_seq must be a number.');
    const { rows, hasMore } = await textRows(ctx, threadId, pageLimit(limit, READ_DEFAULT, READ_MAX), beforeSeq);
    const { kept, cut } = withinBudget(rows);
    const questions = (t.asks ?? []).filter((a) => !a.ticked).map((a) => ({ question: line(a.action), ...(a.options?.length ? { options: a.options.map(line) } : {}) }));
    return {
      thread: { ...summaryOf(t), ...(questions.length ? { questions } : {}) },
      messages: kept,
      has_more: hasMore || cut,
    };
  },
});

// Folders and projects a new thread can go in: the ones threads on offer are
// in. An id is a hash of the runner and the folder or project, so one made up,
// or for a folder that isn't on this list, is never found.
type Place = { id: string; kind: 'folder' | 'project'; name: string; path?: string; computer: string; runnerId: string; at: AgentPlace };

async function placesOf(ctx: QueryCtx | MutationCtx): Promise<Place[]> {
  const owners = projectOwners(ctx);
  const on = offering(ctx);
  const seen = new Map<string, Place>();
  const names = new Map<string, string>();
  const computer = async (runnerId: string) => {
    if (!names.has(runnerId)) names.set(runnerId, (await runnerRow(ctx, runnerId))?.name ?? 'A computer');
    return names.get(runnerId)!;
  };
  for (const view of Object.values(LISTS)) {
    for (const doc of await ctx.db.query('threads').withIndex('by_view_activity', (q) => q.eq('view', view)).order('desc').take(LIST_SCAN / 2)) {
      if (!doc.offered || !(await on(doc))) continue;
      const { folder } = doc.offered;
      const key = `folder\n${doc.runnerId}\n${folder}`;
      const had = seen.get(key);
      // The whole path only if a thread's own row shows it: a folder can be the
      // repo behind a worktree, which no phone is told.
      const path = folder === doc.cwd ? { path: folder } : {};
      if (had) Object.assign(had, path);
      else seen.set(key, { id: `folder_${(await sha256(key)).slice(0, 24)}`, kind: 'folder', name: folder.split(/[\\/]/).filter(Boolean).pop() ?? folder, ...path, computer: await computer(doc.runnerId), runnerId: doc.runnerId, at: { folder } });
      for (const p of (await stripThread(doc, owners)).projects ?? []) {
        const its = `project\n${doc.runnerId}\n${p.id}`;
        if (!seen.has(its)) seen.set(its, { id: `project_${(await sha256(its)).slice(0, 24)}`, kind: 'project', name: line(p.title), computer: await computer(doc.runnerId), runnerId: doc.runnerId, at: { projectId: p.id } });
      }
    }
  }
  return [...seen.values()];
}

export const placeList = v.object({
  places: v.array(v.object({ id: v.string(), kind: v.union(v.literal('folder'), v.literal('project')), name: v.string(), path: v.optional(v.string()), computer: v.string() })),
});

export const places = internalQuery({
  args: whoArgs,
  returns: placeList,
  handler: async (ctx, who) => {
    await requireConnection(ctx, who, READ);
    return { places: (await placesOf(ctx)).slice(0, 200).map(({ runnerId: _r, at: _a, ...p }) => p) };
  },
});

function messageText(raw: string): string {
  const text = raw.trim();
  if (!text) throw new ConvexError('The message is empty: say what to tell the thread.');
  if (text.length > AGENT_TEXT_MAX) throw new ConvexError(`The message is too long: at most ${AGENT_TEXT_MAX.toLocaleString('en-US')} characters.`);
  return text;
}

// The one way anything from these agents reaches a runner. `issuer` is the
// sign-in's, so it stops with that too (commandSender.ts).
async function queueOutside(ctx: MutationCtx, issuer: Id<'tokens'>, runnerId: string, threadId: string | undefined, message: AgentMessage, what: 'sends' | 'starts'): Promise<Id<'commands'>> {
  const limits = limitsOf(what, message.agent.id);
  await withinLimits(ctx, limits, what === 'sends' ? 'Too many messages from this connection' : 'Too many threads started from outside Threadbear');
  let waiting = 0;
  for await (const c of ctx.db.query('commands').withIndex('by_runner_state', (q) => q.eq('runnerId', runnerId).eq('state', 'pending'))) {
    if (c.kind === OUTSIDE_COMMAND && ++waiting >= AGENTS_WAITING_MAX) throw new ConvexError("Too much from outside Threadbear is waiting for that computer already. It's delivered when that computer next wakes.");
  }
  const commandId = await queue(ctx, issuer, runnerId, OUTSIDE_COMMAND, threadId, message);
  await countLimits(ctx, limits);
  return commandId;
}

export const send = internalMutation({
  args: { ...whoArgs, threadId: v.string(), text: v.string() },
  // afterSeq: the thread's newest message when this was queued, so `sent`
  // can tell what the thread said afterwards.
  returns: v.object({ commandId: v.id('commands'), afterSeq: v.number() }),
  handler: async (ctx, { threadId, text, ...who }) => {
    const { signIn, agent } = await requireConnection(ctx, who, WRITE);
    const t = await threadOnOffer(ctx, threadId);
    const newest = await ctx.db
      .query('messages')
      .withIndex('by_thread_seq', (q) => q.eq('threadId', threadId))
      .order('desc')
      .first();
    const commandId = await queueOutside(ctx, signIn, t.runnerId, threadId, { agent, text: messageText(text) }, 'sends');
    return { commandId, afterSeq: newest?.seq ?? 0 };
  },
});

const NOT_A_PLACE = "That isn't a place a thread can be started in. Call list_places to get place ids.";

export const start = internalMutation({
  args: { ...whoArgs, text: v.string(), title: v.optional(v.string()), placeId: v.optional(v.string()) },
  returns: v.object({ commandId: v.id('commands') }),
  handler: async (ctx, { text, title, placeId, ...who }) => {
    const { signIn, agent } = await requireConnection(ctx, who, WRITE);
    const words = messageText(text);
    if (title !== undefined && title.length > AGENT_TITLE_MAX) throw new ConvexError(`The title is too long: at most ${AGENT_TITLE_MAX} characters.`);
    const place = placeId === undefined ? undefined : (await placesOf(ctx)).find((p) => p.id === placeId);
    if (placeId !== undefined && !place) throw new ConvexError(NOT_A_PLACE);
    // Left out, it's the main Mac's, in the folder its new threads start in.
    const runner = place ? await runnerRow(ctx, place.runnerId) : await mainRow(ctx);
    const why = runnerOff(runner);
    if (!runner || why) throw new ConvexError(why ?? NOT_A_PLACE);
    return { commandId: await queueOutside(ctx, signIn, runner.runnerId, undefined, { agent, text: words, ...(title?.trim() ? { title: title.trim() } : {}), ...(place ? { place: place.at } : {}) }, 'starts') };
  },
});

// How many of the thread's newest text rows `sent` looks at for the reply.
const SENT_ROWS = 30;
const BUSY = new Set(['running', 'starting']);

const KEPT_NOTE = "It wasn't acted on. This thread doesn't run on Claude, and only Claude acts on a message from outside Threadbear, so it's kept in the thread and goes in with the next message the user writes there.";
const QUEUED_NOTE = "The thread was busy, so its agent gets this once it's done with what it's doing.";
const ASLEEP_NOTE = "The thread's computer hasn't taken it yet. If that computer is asleep, it's delivered when it wakes. Don't send it again.";

const delivery = v.union(v.literal('pending'), v.literal('delivered'), v.literal('kept'), v.literal('failed'));
type Delivery = typeof delivery.type;

// Where a command of theirs has got to, with what to say about it. The
// runner's answer is `{ state, turn }` (runner/src/outside-agents.ts, OutsideAnswer).
function answerOf(c: Doc<'commands'> | null): { state?: unknown; turn?: unknown } {
  try {
    return (JSON.parse(c?.result ?? '{}') as { state?: unknown; turn?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}
function deliveryOf(c: Doc<'commands'> | null): { delivery: Delivery; note?: string } {
  if (!c) return { delivery: 'delivered' };
  if (c.state === 'failed') return { delivery: 'failed', ...(c.note ? { note: line(c.note) } : {}) };
  if (c.state !== 'done') return { delivery: 'pending', note: ASLEEP_NOTE };
  const { state } = answerOf(c);
  return state === 'kept' ? { delivery: 'kept', note: KEPT_NOTE } : { delivery: 'delivered', ...(state === 'queued' ? { note: QUEUED_NOTE } : {}) };
}

// `delivery` is the message's: pending until the thread's computer has taken
// it, then delivered, or kept for the user (KEPT_NOTE), or failed with why.
// `replied` is true once the thread has answered and its turn is over;
// `messages` are the agent's words since the sent message.
export const sentResult = v.object({
  delivery,
  note: v.optional(v.string()),
  status: v.string(),
  replied: v.boolean(),
  messages: v.array(threadMessage),
});

export const sent = internalQuery({
  args: { ...whoArgs, threadId: v.string(), commandId: v.id('commands'), afterSeq: v.number() },
  returns: sentResult,
  handler: async (ctx, { threadId, commandId, afterSeq, ...who }) => {
    // Asked again at every look, so a disconnect or the switch ends the wait.
    const { agent, scopes } = await requireConnection(ctx, who, WRITE);
    const t = await threadOnOffer(ctx, threadId);
    const c = await ctx.db.get('commands', commandId);
    const got = deliveryOf(c);
    // One that may send but not read is told only where its message got to.
    const { rows, turns } = scopes.includes(READ) ? await textRows(ctx, threadId, SENT_ROWS) : { rows: [], turns: new Map<number, string>() };
    const since = rows.filter((m) => m.seq > afterSeq);
    // The sent message as the runner mirrored it back, when it has: replies
    // are what the agent said after it, not the end of a turn that was
    // still running when it arrived, nor in a later one. By the turn its
    // runner started for it, or, from one that doesn't say, by the agent's
    // name and up to the next message.
    const { turn } = answerOf(c);
    const mine = since.find((m) => m.role === 'user' && (typeof turn === 'string' ? turns.get(m.seq) === turn : m.text.startsWith(connectedHeader(agent.name))));
    const next = mine && typeof turn !== 'string' ? since.find((m) => m.role === 'user' && m.seq > mine.seq) : undefined;
    const replies = mine ? since.filter((m) => m.role === 'assistant' && m.seq > mine.seq && (typeof turn === 'string' ? turns.get(m.seq) === turn : !next || m.seq < next.seq)) : [];
    return {
      ...got,
      status: t.status,
      replied: got.delivery === 'delivered' && replies.length > 0 && !BUSY.has(t.status),
      messages: withinBudget(replies).kept,
    };
  },
});

export const startResult = v.object({
  // As sentResult's, but a new thread is never kept.
  delivery: v.union(v.literal('pending'), v.literal('delivered'), v.literal('failed')),
  note: v.optional(v.string()),
  thread_id: v.optional(v.string()),
  url: v.optional(v.string()),
});

export const started = internalQuery({
  args: { ...whoArgs, commandId: v.id('commands') },
  returns: startResult,
  handler: async (ctx, { commandId, ...who }) => {
    await requireConnection(ctx, who, WRITE);
    const c = await ctx.db.get('commands', commandId);
    const got = deliveryOf(c);
    if (got.delivery === 'pending') return { delivery: 'pending' as const, note: "The computer it starts on hasn't taken it yet, most likely as it's asleep. The thread starts when that computer wakes: find it with list_threads then. Don't start it again." };
    if (got.delivery === 'failed') return { delivery: 'failed' as const, ...(got.note ? { note: got.note } : {}) };
    return { delivery: 'delivered' as const, ...(c?.resultThreadId ? { thread_id: c.resultThreadId, ...threadUrl(c.resultThreadId) } : { note: 'It started. Find it with list_threads.' }) };
  },
});
