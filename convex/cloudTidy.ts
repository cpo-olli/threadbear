// Tidying a Cloud thread (docs/cloud-runner.md, "Tidying while it's asleep"):
// archiving, hibernating to a time, starring, renaming and marking seen are only
// bookkeeping, so they don't start a paid machine. They wait for Cloud as any
// `update` command does, and until it has done them the backend shows them over
// what Cloud last sent.
//
// A thread tidied so has one cloudTidies row: Cloud's own values for its two
// rows (threads and threadIndex), and the changes over them, in the order they
// were asked for. What's on the rows is always `fold` of the two. Cloud's rows
// only ever change its own values, and a change goes only when Cloud says it's
// in the rows it has sent (finishCommand's `rowsSent`), never by when a row or a
// take came. A command shown this way is marked `kept`: the apps are told it's
// done, and it waits for Cloud however long that takes (commandMachine.ts).
//
// Only what somebody asked for is shown so. A hibernation that runs out is
// Cloud's to end, by its own rules, so then Cloud is started (cloudRunner.ts due).
import { type Infer, v } from 'convex/values';
import { inWords } from '../runner/src/in-words';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { cloudPlace } from './cloudControl';
import { senderGone } from './commandSender';
import { command } from './machines';
import { scrubDoc } from './redaction';
import { cutBytes } from './runnerAccess';
import type { tidiedFields, tidyChange, views } from './schema';
import { CLEAR_WITHIN_MS, moveView, PUSH_COOLDOWN_MS, pushAllowed, refill, roomInView } from './threadRows';

type Fields = Infer<typeof tidiedFields>;
type Change = Infer<typeof tidyChange>;
type Tidy = Omit<Doc<'cloudTidies'>, '_id' | '_creationTime'> & { _id?: Doc<'cloudTidies'>['_id'] };
type View = (typeof views)[number];

const INDEX_FIELDS = ['title', 'archivedAt', 'starredAt', 'snoozedUntil', 'unread', 'needsYou', 'waitState', 'lastActivityAt'] as const;
const THREAD_FIELDS = [...INDEX_FIELDS, 'snoozedUntilRestart', 'wakeNote', 'wakeWhen', 'woke', 'newsAt'] as const;

// A hibernation until Cloud next starts, as its own rows have it (runner/src/place.ts FAR_OFF).
const FAR_OFF = '9999-12-31T00:00:00.000Z';
// A Cloud from before API 199 doesn't say its rows have gone: they usually have by now.
const SHIELD_MS = 15_000;
const TITLE_CHARS = 200; // the runner's own cut (runner.ts update)
const TITLE_BYTES = 300;

// ------------------------------------------------------------ what a change does

/** What an `update` changes on the thread's rows, for those that are only bookkeeping. */
function changeOf(raw: unknown, at: number): Change | undefined {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (a.archive === true) return { op: 'archive', at };
  if (a.unarchive === true) return { op: 'unarchive', at };
  if (a.wake === true) return { op: 'wake', at };
  if (a.markSeen === true) return { op: 'seen', at };
  if (typeof a.star === 'boolean') return { op: 'star', on: a.star, at };
  if (typeof a.title === 'string') {
    // Cut as the runner and its row are (sync.ts fitThread), which keep the old name for a blank one.
    const title = cutBytes(scrubDoc(a.title.trim()).slice(0, TITLE_CHARS).replace(/[\uD800-\uDBFF]$/, '').trimEnd(), TITLE_BYTES);
    return title ? { op: 'title', title, at } : undefined;
  }
  if (a.snooze && typeof a.snooze === 'object') {
    if (inWords(a.snooze)) return undefined;
    const { until, untilRestart } = a.snooze as { until?: unknown; untilRestart?: unknown };
    if (untilRestart) return { op: 'snooze', until: FAR_OFF, at };
    if (until === undefined) return { op: 'wake', at };
    const time = Date.parse(String(until));
    return Number.isNaN(time) ? undefined : { op: 'snooze', until: new Date(time).toISOString(), at };
  }
  return undefined;
}

// Of one group, only the last counts.
const GROUP = { archive: 'archive', unarchive: 'archive', snooze: 'snooze', wake: 'snooze', star: 'star', title: 'title', seen: 'seen' } as const;
const sameGroup = (a: Change, b: Change) => GROUP[a.op] === GROUP[b.op];

const asleep = (f: Fields) => !!f.snoozedUntil && Date.parse(f.snoozedUntil) > Date.now();

// As the runner does each (runner/src/place.ts movePlace, runner.ts markSeen).
// What an app works out from the rest without `waitState` goes, rather than be guessed here.
function fold(tidy: Tidy, own: Fields, t: Pick<Doc<'threads'>, 'status' | 'pendingReviews' | 'needs' | 'asks'>, changes = tidy.changes): Fields {
  const f = { ...own };
  // Something may have come since it was looked at: that's still unread.
  const newest = Math.max(...[tidy.thread.lastActivityAt, tidy.index?.lastActivityAt, tidy.thread.woke?.at, tidy.thread.newsAt].map((x) => (x ? Date.parse(x) : 0)));
  const endSleep = () => {
    for (const k of ['snoozedUntil', 'snoozedUntilRestart', 'wakeNote', 'wakeWhen', 'waitState'] as const) delete f[k];
  };
  for (const c of changes) {
    switch (c.op) {
      case 'archive':
        f.archivedAt ??= new Date(c.at).toISOString();
        delete f.waitState;
        break;
      case 'unarchive':
        delete f.archivedAt;
        // A hibernation that ran out in the archive is over, with nothing said (runner/src/sync.ts apply).
        if (f.snoozedUntil && Date.parse(f.snoozedUntil) <= c.at) endSleep();
        break;
      case 'snooze':
        endSleep();
        delete f.woke;
        f.snoozedUntil = c.until!;
        if (c.until === FAR_OFF) f.snoozedUntilRestart = true;
        break;
      case 'wake':
        endSleep();
        delete f.woke;
        break;
      case 'star':
        if (c.on) f.starredAt ??= new Date(c.at).toISOString();
        else delete f.starredAt;
        break;
      case 'title':
        f.title = c.title!;
        break;
      case 'seen': {
        if (newest > c.at) break;
        f.unread = false;
        delete f.woke;
        f.needsYou = f.needsYou && (t.status === 'waiting' || (t.pendingReviews ?? 0) > 0);
        const asks = t.needs === 'you' && t.asks?.some((a) => !a.ticked);
        if (f.waitState === 'needsYou' && !f.needsYou && !asks) delete f.waitState;
        break;
      }
    }
  }
  return f;
}

// Cloud's threads row says a thread put away doesn't need Mike, whatever it
// waits on. Its sidebar row says how it really is. Its time may have passed since.
function foldThread(tidy: Tidy, t: Parameters<typeof fold>[2]): Fields {
  const own = tidy.thread.archivedAt || tidy.thread.snoozedUntil ? { ...tidy.thread, needsYou: tidy.index?.needsYou ?? tidy.thread.needsYou } : tidy.thread;
  const f = fold(tidy, own, t);
  return f.archivedAt || asleep(f) ? { ...f, needsYou: false } : f;
}

// As the runner's threadView (runner/src/sync.ts).
function viewOf(f: Fields): View {
  if (f.archivedAt) return 'den';
  if (f.starredAt || ['onThreads', 'landing', 'appRestart'].includes(f.waitState ?? '')) return 'inbox';
  return f.waitState === 'hibernating' || asleep(f) ? 'hibernating' : 'inbox';
}

function pick(doc: Partial<Fields>, keys: readonly (keyof Fields)[]): Fields {
  return Object.fromEntries(keys.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]])) as Fields;
}

/** The fields as a patch: the ones they lack taken off. */
const patchOf = (f: Fields, keys: readonly (keyof Fields)[]) => Object.fromEntries(keys.map((k) => [k, f[k]])) as Partial<Fields>;
const same = (a: Fields, b: Fields) => JSON.stringify(THREAD_FIELDS.map((k) => a[k])) === JSON.stringify(THREAD_FIELDS.map((k) => b[k]));

// ------------------------------------------------------------ the rows

const rowOf = (ctx: MutationCtx, threadId: string) => ctx.db.query('threads').withIndex('by_threadId', (q) => q.eq('threadId', threadId)).unique();
const tidyOf = (ctx: MutationCtx, threadId: string) => ctx.db.query('cloudTidies').withIndex('by_threadId', (q) => q.eq('threadId', threadId)).unique();
const indexOf = (ctx: MutationCtx, runnerId: string, threadId: string) => ctx.db.query('threadIndex').withIndex('by_runner_thread', (q) => q.eq('runnerId', runnerId).eq('threadId', threadId)).unique();

async function save(ctx: MutationCtx, { _id, ...tidy }: Tidy): Promise<void> {
  if (!tidy.changes.length) {
    if (_id) await ctx.db.delete('cloudTidies', _id);
  } else if (_id) await ctx.db.patch('cloudTidies', _id, tidy);
  else await ctx.db.insert('cloudTidies', tidy);
}

/** Writes a thread's rows as Cloud's own values and the changes over them have them. */
async function show(ctx: MutationCtx, tidy: Tidy): Promise<void> {
  const t = await rowOf(ctx, tidy.threadId);
  // Deleted, or moved to another computer.
  if (!t || t.runnerId !== tidy.runnerId) return forgetTidying(ctx, tidy.threadId);
  await save(ctx, tidy);
  const now = Date.now();
  const f = foldThread(tidy, t);
  const view = viewOf(f);
  const { view: from, wantView } = t;
  const was = from === 'overflow' ? wantView : from;
  if (!same(f, t) || view !== was) {
    const room = view === was ? { view: from, wantView } : await roomInView(ctx, { runnerId: t.runnerId, view, lastActivityMs: t.lastActivityMs }, t);
    // The phones' notifications, as for a row its runner writes (sync.ts upsertThreads).
    const push = f.needsYou && !t.needsYou && (t.pushedAt ?? 0) < now - PUSH_COOLDOWN_MS;
    const down = t.needsYou && !f.needsYou && (t.alertedAt ?? 0) > now - CLEAR_WITHIN_MS && (await pushAllowed(ctx, t.runnerId, now));
    await noteSleep(ctx, { ...waitFields(t), threadId: t.threadId, archivedAt: f.archivedAt, snoozedUntil: f.snoozedUntil }, t);
    await ctx.db.patch("threads", t._id, { ...patchOf(f, THREAD_FIELDS), wantView: undefined, ...room, updatedMs: now, ...(push ? { pushedAt: now } : {}), ...(f.needsYou ? {} : { pushHeldAt: undefined }), ...(down ? { alertedAt: undefined } : {}) });
    await moveView(ctx, t.runnerId, from, room.view);
    if (from !== room.view) await refill(ctx, t.runnerId, from);
    if (push && (await pushAllowed(ctx, t.runnerId, now))) await ctx.scheduler.runAfter(0, internal.push.notify, { threadId: t.threadId });
    if (down) await ctx.scheduler.runAfter(0, internal.push.clear, { threadId: t.threadId });
  }
  if (!tidy.index) return;
  const row = await indexOf(ctx, tidy.runnerId, tidy.threadId);
  const g = pick(fold(tidy, tidy.index, t), INDEX_FIELDS);
  if (!row || row.deleted || same(g, row)) return;
  // One stamped just before another that lands first is still heard (runner/src/since-settle.ts).
  await ctx.db.patch("threadIndex", row._id, { ...patchOf(g, INDEX_FIELDS), updatedMs: now });
}

// One more change over a thread's rows, where it falls by when it was asked. With none yet, the rows are Cloud's own.
async function add(ctx: MutationCtx, t: Doc<'threads'>, change: Change): Promise<void> {
  let tidy: Tidy | null = await tidyOf(ctx, t.threadId);
  if (!tidy) {
    const index = await indexOf(ctx, t.runnerId, t.threadId);
    tidy = { threadId: t.threadId, runnerId: t.runnerId, changes: [], thread: pick(t, THREAD_FIELDS), ...(index && !index.deleted ? { index: pick(index, INDEX_FIELDS) } : {}) };
  }
  // Its own sender's last word on that thing takes over at once, if Cloud hasn't got
  // to it. Another sender's stays under it until Cloud has done this one (landed): signed
  // out before that, this one goes and the one before it stands again.
  const c = await commandOf(ctx, change);
  const before: Change[] = [];
  for (const x of tidy.changes.filter((y) => y.at <= change.at)) {
    const its = sameGroup(x, change) ? await commandOf(ctx, x) : null;
    if (its?.state === 'pending' && its.issuerTokenId === c?.issuerTokenId && its.issuerOwnerHash === c?.issuerOwnerHash) await command.send(ctx, its._id, { type: 'REPLACED' });
    else before.push(x);
  }
  await show(ctx, { ...tidy, changes: [...before, change, ...tidy.changes.filter((x) => x.at > change.at)] });
}

const commandOf = async (ctx: MutationCtx, { commandId }: Change) => (commandId ? await ctx.db.get('commands', commandId) : null);

// Cloud's own values have this change in them now. Any of its group before it are over too: Cloud
// did them first (tidyingFirst), or whoever asked was signed out.
const landed = (changes: Change[], change: Change) => changes.filter((x, i) => i > changes.indexOf(change) || !sameGroup(x, change));

/** A threads row as Cloud sends it, with what's kept over it. */
export async function overThread<T extends Pick<Doc<'threads'>, 'threadId' | 'runnerId' | 'status'> & Fields & { view: View }>(ctx: MutationCtx, t: T): Promise<T> {
  const had = await tidyOf(ctx, t.threadId);
  if (!had || had.runnerId !== t.runnerId) return t;
  const tidy = { ...had, thread: pick(t, THREAD_FIELDS) };
  await save(ctx, tidy);
  await letGone(ctx, tidy);
  const f = foldThread(tidy, t);
  return { ...without(t, THREAD_FIELDS), ...f, view: viewOf(f) };
}

/** A sidebar row as Cloud sends it, likewise. */
export async function overIndex<T extends { threadId: string } & Fields>(ctx: MutationCtx, runnerId: string, row: T): Promise<T> {
  const had = await tidyOf(ctx, row.threadId);
  const t = had && (await rowOf(ctx, row.threadId));
  if (!t || had.runnerId !== runnerId) return row;
  const index = pick(row, INDEX_FIELDS);
  const tidy = { ...had, index };
  await save(ctx, tidy);
  return { ...without(row, INDEX_FIELDS), ...pick(fold(tidy, index, t), INDEX_FIELDS) };
}

function without<T extends object>(doc: T, keys: readonly string[]): T {
  return Object.fromEntries(Object.entries(doc).filter(([k]) => !keys.includes(k))) as T;
}

/** The thread is gone, or another computer's: it stays as it's shown, and what waited ends as any command does. */
export async function forgetTidying(ctx: MutationCtx, threadId: string): Promise<void> {
  const tidy = await tidyOf(ctx, threadId);
  if (!tidy) return;
  for (const { commandId } of tidy.changes) if (commandId && (await ctx.db.get('commands', commandId))) await ctx.db.patch('commands', commandId, { kept: undefined });
  await ctx.db.delete('cloudTidies', tidy._id);
}

// ------------------------------------------------------------ its commands

/** A command just queued: if it's only tidying a thread of Cloud's, shown at once, whatever Cloud is doing. */
export async function tidied(ctx: MutationCtx, commandId: Id<'commands'>): Promise<void> {
  const c = await ctx.db.get('commands', commandId);
  const change = c?.kind === 'update' && c.threadId ? changeOf(c.args, c.createdAt) : undefined;
  if (!c || !change || (await cloudPlace(ctx))?.runnerId !== c.runnerId) return;
  const t = await rowOf(ctx, c.threadId!);
  if (t?.runnerId !== c.runnerId) return;
  await ctx.db.patch("commands", commandId, { kept: true });
  await add(ctx, t, { ...change, commandId });
}

/** What an app waiting on a command is told: tidying its thread shows already is done, whenever Cloud gets to it. */
export function stateFor(c: Doc<'commands'>): Doc<'commands'>['state'] {
  return c.kept && (c.state === 'pending' || c.state === 'taken') ? 'done' : c.state;
}

/**
 * Whether Cloud has some tidying to do, or to finish, before it takes this. A message brings
 * back a thread archived before it was sent, but not one archived after.
 */
export async function tidyingFirst(ctx: MutationCtx, c: Doc<'commands'>): Promise<boolean> {
  const tidy = c.threadId && (await cloudPlace(ctx))?.runnerId === c.runnerId ? await tidyOf(ctx, c.threadId) : null;
  if (!tidy) return false;
  const gone = await letGone(ctx, tidy);
  for (const change of tidy.changes) {
    const its = await commandOf(ctx, change);
    if (its && its._creationTime < c._creationTime && (its.state === 'taken' || its.state === 'pending') && !gone.some((x) => x._id === its._id)) return true;
  }
  return false;
}

/** What of a thread's tidying nobody will do, as whoever asked was signed out, or their owner key retired, before Cloud took it: it ends there and then (sync.ts endGone), and hides nothing new. */
async function letGone(ctx: MutationCtx, tidy: Tidy): Promise<Doc<'commands'>[]> {
  const gone: Doc<'commands'>[] = [];
  for (const change of tidy.changes) {
    const c = await commandOf(ctx, change);
    if (c?.state === 'pending' && (await senderGone(ctx, c))) gone.push(c);
  }
  if (gone.length) await ctx.scheduler.runAfter(0, internal.sync.endGone, { commandIds: gone.map((c) => c._id) });
  return gone;
}

/**
 * One of a thread's commands is over. `rowsSent`: Cloud had sent the thread's
 * rows, as it left them, before it said so; false, that one was left out (too
 * big), so the old ones have the change put to them until one goes. `ok` false: it wouldn't, or the
 * command never got to it, so the thread is as Cloud has it.
 */
export async function tidyingFinished(ctx: MutationCtx, c: Doc<'commands'>, ok: boolean, rowsSent?: boolean): Promise<void> {
  const tidy = c.kept && c.threadId ? await tidyOf(ctx, c.threadId) : null;
  const change = tidy?.changes.find((x) => x.commandId === c._id);
  const t = change && (await rowOf(ctx, c.threadId!));
  if (!tidy || !change || !t) return;
  if (!ok) return show(ctx, { ...tidy, changes: tidy.changes.filter((x) => x !== change) });
  if (rowsSent === undefined) {
    await show(ctx, { ...tidy, changes: tidy.changes.map((x) => (x === change ? { ...x, doneAt: Date.now() } : x)) });
    return void (await ctx.scheduler.runAfter(SHIELD_MS, internal.cloudTidy.settle, { threadId: tidy.threadId }));
  }
  const own = rowsSent ? {} : { thread: fold(tidy, tidy.thread, t, [change]), ...(tidy.index ? { index: fold(tidy, tidy.index, t, [change]) } : {}) };
  await show(ctx, { ...tidy, ...own, changes: landed(tidy.changes, change) });
}

/** Lets go of what a Cloud from before API 199 did a while ago. */
export const settle = internalMutation({
  args: { threadId: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const tidy = await tidyOf(ctx, threadId);
    let changes = tidy?.changes ?? [];
    for (const c of changes) if (c.doneAt !== undefined && c.doneAt <= Date.now() - SHIELD_MS) changes = landed(changes, c);
    if (tidy) await show(ctx, { ...tidy, changes });
    return null;
  },
});

const PAGE = 100;
const pageOf = (ctx: MutationCtx, runnerId: string, cursor: string | null) =>
  ctx.db.query('cloudTidies').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).paginate({ numItems: PAGE, cursor });

/**
 * Cloud has started again: tidying it had taken by `before` and never said it did waits for it
 * once more. Until the last page of it (`askingAgain` on its host's row), Cloud is told it
 * hasn't been given all there is (sync.ts heartbeat), so it ends no hibernation yet.
 */
export async function askAgain(ctx: MutationCtx, before: number, cursor?: string): Promise<void> {
  const host = await ctx.db.query('cloudHosts').first();
  // Started again since: that one's at it.
  if (!host || (cursor !== undefined && host.askingAgain !== before)) return;
  const { page, isDone, continueCursor } = await pageOf(ctx, host.runnerId, cursor ?? null);
  for (const tidy of page) {
    for (const change of tidy.changes) {
      const c = await commandOf(ctx, change);
      // Not for one whose sender has been signed out since.
      if (c?.state === 'taken' && (c.takenAt ?? 0) <= before && (await command.send(ctx, c._id, { type: 'RESTARTED' })).status !== 'done') await tidyingFinished(ctx, c, false);
    }
    await letGone(ctx, tidy);
  }
  const askingAgain = isDone ? undefined : before;
  if (host.askingAgain !== askingAgain) await ctx.db.patch('cloudHosts', host._id, { askingAgain });
  if (!isDone) await ctx.scheduler.runAfter(0, internal.cloudTidy.askOn, { before, cursor: continueCursor });
}

export const askOn = internalMutation({
  args: { before: v.number(), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, { before, cursor }) => {
    await askAgain(ctx, before, cursor);
    return null;
  },
});

/** Cloud is being deleted: its threads stay as they're shown. */
export const forgetAll = internalMutation({
  args: { runnerId: v.string() },
  returns: v.null(),
  handler: async (ctx, { runnerId }) => {
    const { page, isDone } = await pageOf(ctx, runnerId, null);
    for (const { threadId } of page) await forgetTidying(ctx, threadId);
    if (!isDone) await ctx.scheduler.runAfter(0, internal.cloudTidy.forgetAll, { runnerId });
    return null;
  },
});

// ------------------------------------------------------------ hibernations and waits that run out

const HOUR = 60 * 60_000;
const LONGEST_MS = 30 * 24 * 60 * 60_000;

type Sleep = Pick<Doc<'threads'>, 'archivedAt' | 'snoozedUntil' | 'waitingForRoom' | 'waitingForNetwork'>;
export const waitFields = (t: Sleep): Sleep => ({ archivedAt: t.archivedAt, snoozedUntil: t.snoozedUntil, waitingForRoom: t.waitingForRoom, waitingForNetwork: t.waitingForNetwork });

/** A thread waiting for the network, or a key: Cloud stays up for it for half an hour (runner/src/runner/network.ts waitingLately), then is started every hour for a day, and once more for the thread to say it has stopped trying. The next of those. */
export function nextTry(since: string, now = Date.now()): string | undefined {
  const last = lastTry(since);
  const at = last - Math.min(23, Math.ceil((last - now) / HOUR) - 1) * HOUR;
  return at <= last ? new Date(at).toISOString() : undefined;
}

/** Half an hour past the day a runner waits (net-wait.ts), so it's over by then. */
export const lastTry = (since: string) => Date.parse(since) + 24.5 * HOUR;

/** What a thread is due back for by itself, if anything: its time to come back from hibernating, its login's limit resetting, or a connection (`since`). */
export function dueOf(t: Sleep): { until?: string; since?: string } {
  if (t.archivedAt) return {};
  if (t.snoozedUntil) return t.snoozedUntil < FAR_OFF ? { until: t.snoozedUntil } : {};
  return t.waitingForRoom ? { until: t.waitingForRoom.until } : { since: t.waitingForNetwork?.since };
}

/** A Cloud thread's row was written, `was` it before: with something new to come back for, that's looked at then (cloudRunner.ts due), as Cloud may be asleep. */
export async function noteSleep(ctx: MutationCtx, t: Sleep & { threadId: string }, was?: Sleep): Promise<void> {
  const [now, before] = [dueOf(t), was ? dueOf(was) : {}];
  if (now.until === before.until && now.since === before.since) return;
  const until = now.until ?? (now.since && nextTry(now.since));
  if (!until || !Number.isFinite(Date.parse(until))) return;
  await lookAgain(ctx, { threadId: t.threadId, until, ...(now.since ? { since: now.since } : {}), attempt: 0 }, Date.parse(until) - Date.now());
}

export const lookAgain = (ctx: MutationCtx, job: { threadId: string; until: string; since?: string; once?: boolean; attempt: number }, ms: number) => ctx.scheduler.runAfter(Math.min(Math.max(0, ms), LONGEST_MS), internal.cloudRunner.due, job);

/** Cloud has new keys (cloudHost.ts putKeys): if a thread waits for a connection, that's worth a try now. One start is every thread's. */
export const wakeWaiting = internalMutation({
  args: { runnerId: v.string(), cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { runnerId, cursor }) => {
    const page = await ctx.db.query('threads').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).paginate({ numItems: PAGE, cursor: cursor ?? null, maximumBytesRead: 4 * 1024 * 1024 });
    const t = page.page.find((x) => dueOf(x).since);
    if (t) await lookAgain(ctx, { threadId: t.threadId, until: new Date(Date.now()).toISOString(), since: dueOf(t).since!, once: true, attempt: 0 }, 0);
    else if (!page.isDone) await ctx.scheduler.runAfter(0, internal.cloudTidy.wakeWaiting, { runnerId, cursor: page.continueCursor });
    return null;
  },
});

// ------------------------------------------------------------ from before this

const ADOPTED = 'cloud-tidying-adopted';
const ADOPT_STALE_MS = 10 * 60_000;
const adopted = (ctx: MutationCtx) => ctx.db.query('backendMarks').withIndex('by_name', (q) => q.eq('name', ADOPTED)).first();

/** 29 Dec 2026: the tidying that was waiting for a sleeping Cloud already is shown, and its hibernations are looked at, once a deployment (sync.ts heartbeat). A pass that stopped goes on from where it got to. */
export async function adoptOnce(ctx: MutationCtx): Promise<void> {
  const mark = await adopted(ctx);
  if (mark?.cursor === 'done' || (mark?.at ?? 0) > Date.now() - ADOPT_STALE_MS) return;
  if (mark) await ctx.db.patch("backendMarks", mark._id, { at: Date.now() });
  else await ctx.db.insert('backendMarks', { name: ADOPTED, at: Date.now() });
  await ctx.scheduler.runAfter(0, internal.cloudTidy.adopt, {});
}

export const adopt = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const [mark, place] = [await adopted(ctx), await cloudPlace(ctx)];
    if (!mark || !place || mark.cursor === 'done') return null;
    const page = await ctx.db
      .query('commands')
      .withIndex('by_runner_state', (q) => q.eq('runnerId', place.runnerId).eq('state', 'pending'))
      .paginate({ numItems: 20, cursor: mark.cursor ?? null, maximumBytesRead: 4 * 1024 * 1024 });
    for (const c of page.page) if (!c.kept && !(await senderGone(ctx, c))) await tidied(ctx, c._id);
    await ctx.db.patch("backendMarks", mark._id, { at: Date.now(), cursor: page.isDone ? 'done' : page.continueCursor });
    await ctx.scheduler.runAfter(0, page.isDone ? internal.cloudTidy.adoptSleeps : internal.cloudTidy.adopt, {});
    return null;
  },
});

export const adoptSleeps = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const place = await cloudPlace(ctx);
    if (!place) return null;
    const page = await ctx.db.query('threads').withIndex('by_runnerId', (q) => q.eq('runnerId', place.runnerId)).paginate({ numItems: PAGE, cursor: cursor ?? null, maximumBytesRead: 4 * 1024 * 1024 });
    for (const t of page.page) await noteSleep(ctx, t);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.cloudTidy.adoptSleeps, { cursor: page.continueCursor });
    return null;
  },
});
