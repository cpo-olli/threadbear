// Wake one ordinary runner on a private Fly Machine (docs/cloud-runner.md).
// Queued commands, and threads due back from hibernating, are the source of
// truth. Neither an external request nor the scheduled job alone can start a machine.
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { type CloudPlace, cloudPlace, cloudUp, readIntervals, requestsCompute, startIfNeeded } from './cloudControl';
import { openGrant } from './cloudHost';
import { dueOf, lastTry, lookAgain, nextTry, tidyingFirst } from './cloudTidy';
import { senderGone } from './commandSender';
import { command, machines } from './machines';
import { canWake, cleanUntaken, failUntaken } from './sync';

const identity = { keyId: v.string(), machineId: v.string() };
const work = { commandId: v.id('commands'), ...identity };
type Work = { commandId: Id<'commands'>; keyId: string; machineId: string };
const delays = [3_000, 5_000, 7_000, 9_000, 12_000, 15_000, 15_000, 14_000];
const failed = 'The cloud runner could not be reached. Check its connection and try again.';

async function problem(ctx: QueryCtx, c: Doc<'commands'>, job: Work) {
  const gone = await senderGone(ctx, c);
  if (gone) return { type: 'SENDER_GONE', note: gone } as const;
  if (c.threadId) {
    const thread = await ctx.db.query('threads').withIndex('by_threadId', (q) => q.eq('threadId', c.threadId!)).unique();
    if (thread?.runnerId !== c.runnerId) return { type: 'THREAD_ELSEWHERE', note: thread ? 'That thread is on another runner now.' : 'That thread has gone.' } as const;
  }
  const g = await cloudPlace(ctx);
  if (g?.problem) return { type: 'WAKE_FAILED', note: `Cloud can't be used just now. ${g.problem}` } as const;
  if (!g || g.runnerId !== c.runnerId || g.machineId !== job.machineId || g.keyId !== job.keyId || !await canWake(ctx, g)) {
    return { type: 'WAKE_FAILED', note: failed } as const;
  }
  return null;
}

export const pending = internalQuery({
  args: work,
  returns: v.boolean(),
  handler: async (ctx, job) => {
    const c = await ctx.db.get('commands', job.commandId);
    return !!c && c.state === 'pending' && requestsCompute(c.kind, c.args) && !(await cloudPlace(ctx))?.updating && !(await problem(ctx, c, job));
  },
});

// Arm the next check in the same transaction as each attempt. If an action
// drops out after asking Fly to start, the command still has its next check.
export const dispatch = machines.internalMutation({
  args: { ...work, attempt: v.number(), refusedUntil: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { attempt, refusedUntil, ...asked }) => {
    const c = await ctx.db.get('commands', asked.commandId);
    if (!c || c.state !== 'pending' || !requestsCompute(c.kind, c.args)) return null;
    const place = await cloudPlace(ctx);
    // It may have moved to another machine since: the same runner, by its key.
    const job = place?.keyId === asked.keyId ? { ...asked, machineId: place.machineId } : asked;
    // A no for another key, or a machine it no longer has: the next check is armed, and asks of this one.
    if (refusedUntil !== undefined && (place?.expiresAt !== refusedUntil || (place.keyId === asked.keyId && place.machineId !== asked.machineId))) return null;
    const why = await problem(ctx, c, job);
    if (!why && place?.updating && Date.now() - c.createdAt < place.holdMs) {
      // From the first attempt again once that's over. (A refusal has its next check armed.)
      if (refusedUntil === undefined) await ctx.scheduler.runAfter(5_000, internal.cloudRunner.dispatch, { ...job, attempt: 0 });
      return null;
    }
    const delay = delays[attempt];
    // A message that waited for an update has its time to wake it from then.
    const waited = Date.now() - Math.max(c.createdAt, place?.since ?? 0);
    // Cloud is up, and still at what was asked of the thread before it (sync.ts takeCommand): it's next.
    if (!why && refusedUntil === undefined && (delay === undefined || waited > 90_000) && await cloudUp(ctx, c.runnerId) && await tidyingFirst(ctx as unknown as MutationCtx, c)) {
      await ctx.scheduler.runAfter(15_000, internal.cloudRunner.dispatch, { ...job, attempt });
      return null;
    }
    if (why || refusedUntil !== undefined || delay === undefined || waited > 90_000) {
      // Fly permission isn't needed to accept work on an already running
      // host. Give a busy runner time to take it. A refusal from the action
      // already has its next check armed.
      if ((!why || why.type === 'WAKE_FAILED') && delay !== undefined && waited < 90_000) {
        const keyId = ctx.db.normalizeId('runnerKeys', job.keyId);
        const key = keyId ? await ctx.db.get('runnerKeys', keyId) : null;
        if (await cloudUp(ctx, c.runnerId) && key?.runnerId === c.runnerId && key.revokedAt === undefined) {
          if (refusedUntil === undefined) await ctx.scheduler.runAfter(delay, internal.cloudRunner.dispatch, { ...job, attempt: attempt + 1 });
          return null;
        }
      }
      if ((await command.send(ctx, c._id, { type: why?.type ?? 'WAKE_FAILED' })).status === 'done') {
        await cleanUntaken(ctx as unknown as MutationCtx, c, why?.note ?? failed);
      }
    } else {
      await ctx.scheduler.runAfter(delay, internal.cloudRunner.dispatch, { ...job, attempt: attempt + 1 });
      await ctx.scheduler.runAfter(0, internal.cloudRunner.wake, job);
    }
    return null;
  },
});

export const wake = internalAction({
  args: work,
  returns: v.null(),
  handler: async (ctx, job) => {
    const grant = await openGrant(ctx);
    if (!grant || grant.machineId !== job.machineId || grant.keyId !== job.keyId) return null;
    const needed = async (): Promise<boolean> => ctx.runQuery(internal.cloudRunner.pending, job);
    if (await needed() && await startIfNeeded(grant, needed) === 'refused') {
      await ctx.runMutation(internal.cloudRunner.dispatch, { ...job, attempt: 0, refusedUntil: grant.expiresAt });
    }
    return null;
  },
});

// A hibernation until a set time has run out (cloudTidy.ts noteSleep), or the limit a
// thread waits for has reset: with Cloud asleep it's started, and does the rest itself.
// So too each time a thread waiting for a connection (`since`) is to try again, which
// books the next, but for one try at new keys (`once`). Cloud tries for them all
// whenever it starts, so any start in the hour before is this one's try, and the
// next comes an hour after that: threads that began apart soon share one. Each thread's time has its own
// look, which is nothing once the row says otherwise or Cloud has started since. However
// many are due, they share a start and what's left of them: each counts for everything
// that was due by then, whether Cloud was heard from after it or not.
const HOUR = 60 * 60_000;
const DUE_STARTS = 3;
const DUE_TRIES = delays.length + 24; // as a message's, then hourly for a day: after that it waits for Cloud's next start
const START_MS = 90_000; // how long a start has before there's another
const sleep = { threadId: v.string(), until: v.string(), since: v.optional(v.string()), once: v.optional(v.boolean()) };
type Due = { threadId: string; until: string; since?: string; once?: boolean };

async function stillWaits(ctx: QueryCtx, { threadId, until, since }: Due): Promise<CloudPlace | null> {
  const g = await cloudPlace(ctx);
  const t = g && await ctx.db.query('threads').withIndex('by_threadId', (q) => q.eq('threadId', threadId)).unique();
  if (!g || t?.runnerId !== g.runnerId) return null;
  const now = dueOf(t);
  return (since ? now.since === since : now.until === until) ? g : null;
}

async function overdue(ctx: QueryCtx, of: Due): Promise<CloudPlace | null> {
  const g = await stillWaits(ctx, of);
  return g && await startedAt(ctx, g) >= startsFrom(of) ? null : g;
}

async function startedAt(ctx: QueryCtx, g: CloudPlace): Promise<number> {
  const runner = await ctx.db.query('runners').withIndex('by_runnerId', (q) => q.eq('runnerId', g.runnerId)).unique();
  return runner ? Date.parse(runner.startedAt) : -Infinity;
}

// Cloud having started since then is as good as starting it now. The last try is
// for the thread to say its day is over, so it has to be.
function startsFrom({ until, since, once }: Due): number {
  const at = Date.parse(until);
  if (!since || once) return at;
  return at < lastTry(since) ? at - HOUR + 1 : lastTry(since) - HOUR / 2 + 1;
}

export const due = internalMutation({
  args: { ...sleep, attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { attempt, ...of }) => {
    const g = await overdue(ctx, of);
    const [now, at] = [Date.now(), Date.parse(of.until)];
    if (g && (at > now || (g.updating && !g.problem))) {
      await lookAgain(ctx, { ...of, attempt }, at > now ? at - now : 60_000);
      return null;
    }
    // Whatever comes of this try.
    const place = of.since && !of.once && attempt === 0 ? await stillWaits(ctx, of) : null;
    if (place && at < lastTry(of.since!)) {
      const next = g ? Date.parse(nextTry(of.since!) ?? '') || lastTry(of.since!) : Math.min(await startedAt(ctx, place) + HOUR, lastTry(of.since!));
      await lookAgain(ctx, { ...of, until: new Date(next).toISOString(), attempt }, next - now);
    }
    const host = g && await ctx.db.query('cloudHosts').first();
    if (!host) return null;
    const starts = host.dueStarts ?? [];
    if (attempt >= (of.since ? delays.length : DUE_TRIES) || starts.filter((x) => x >= at).length >= DUE_STARTS) return null;
    await lookAgain(ctx, { ...of, attempt: attempt + 1 }, delays[attempt] ?? HOUR);
    // Up, it ends it itself, unless it was just going.
    if (g.problem || (starts.at(-1) ?? 0) > now - START_MS || await cloudUp(ctx, g.runnerId) || !await canWake(ctx, g)) return null;
    // Counted before it's asked for, in case nothing's heard of it after.
    await ctx.db.patch('cloudHosts', host._id, { dueStarts: [...starts, now].slice(-DUE_STARTS - 1) });
    await ctx.scheduler.runAfter(0, internal.cloudRunner.startDue, { ...of, machineId: g.machineId, keyId: g.keyId, at: now });
    return null;
  },
});

export const stillDue = internalQuery({
  args: { ...sleep, ...identity },
  returns: v.boolean(),
  handler: async (ctx, { machineId, keyId, ...of }) => {
    const g = await overdue(ctx, of);
    return !!g && !g.updating && g.machineId === machineId && g.keyId === keyId && await canWake(ctx, g);
  },
});

export const startDue = internalAction({
  args: { ...sleep, ...identity, at: v.number() },
  returns: v.null(),
  handler: async (ctx, { at, ...job }) => {
    const grant = await openGrant(ctx);
    const needed = async (): Promise<boolean> => ctx.runQuery(internal.cloudRunner.stillDue, job);
    const how = grant && grant.machineId === job.machineId && grant.keyId === job.keyId && await needed() ? await startIfNeeded(grant, needed) : 'skip';
    if (how !== 'started') await ctx.runMutation(internal.cloudRunner.notStarted, { at });
    return null;
  },
});

/** Fly wasn't asked to start it, or said no: that one doesn't count. */
export const notStarted = internalMutation({
  args: { at: v.number() },
  returns: v.null(),
  handler: async (ctx, { at }) => {
    const host = await ctx.db.query('cloudHosts').first();
    if (host?.dueStarts) await ctx.db.patch('cloudHosts', host._id, { dueStarts: host.dueStarts.filter((x) => x !== at) });
    return null;
  },
});

// A sign-in's call there (GitHub's or Codex's), once the Mac has stopped
// waiting for its answer: the answer goes, with its one-time code or email,
// and one a sleeping Cloud never took fails, so it can't start or stop a
// later sign-in when it wakes.
export const tidySignIn = machines.internalMutation({
  args: { commandId: v.id('commands') },
  returns: v.null(),
  handler: async (ctx, { commandId }) => {
    const c = await ctx.db.get('commands', commandId);
    if (c?.state === 'pending') await failUntaken(ctx as unknown as MutationCtx, c, 'TOO_LATE', "Cloud hasn't answered yet: it may be asleep.");
    else if (c?.state === 'taken') await ctx.scheduler.runAfter(10 * 60_000, internal.cloudRunner.tidySignIn, { commandId });
    else if (c?.result !== undefined) await ctx.db.patch('commands', commandId, { result: undefined });
    return null;
  },
});

export const sample = internalAction({
  args: identity,
  returns: v.null(),
  handler: async (ctx, job) => {
    const g = await openGrant(ctx);
    if (!g || g.machineId !== job.machineId || g.keyId !== job.keyId || g.expiresAt <= Date.now()) return null;
    const intervals = await readIntervals(g);
    if (intervals.length) await ctx.runMutation(internal.cloudRunner.record, { ...job, intervals });
    return null;
  },
});

export const record = internalMutation({
  args: { ...identity, intervals: v.array(v.object({ from: v.number(), until: v.number(), running: v.boolean() })) },
  returns: v.null(),
  handler: async (ctx, { machineId, keyId, intervals }) => {
    const g = await cloudPlace(ctx);
    if (!g || g.machineId !== machineId || g.keyId !== keyId || !await canWake(ctx, g)) return null;
    for (const interval of intervals) {
      const known = await ctx.db.query('cloudIntervals').withIndex('by_machine_until', q => q.eq('machineId', machineId).eq('until', interval.until)).first();
      if (!known) await ctx.db.insert('cloudIntervals', { machineId, ...interval });
    }
    return null;
  },
});

// The operator supplies regional prices for 30 days. Never extrapolate CPU
// usage beyond observed pairs or charge compute for a gap between pages.
export const usage = internalQuery({
  args: { machineId: v.string(), computeUsd30Days: v.number(), volumeUsd30Days: v.number() },
  returns: v.union(v.null(), v.object({
    from: v.number(), until: v.number(), runningMs: v.number(), stoppedMs: v.number(), unknownMs: v.number(),
    computeUsd: v.number(), volumeUsd: v.number(), more: v.boolean(),
  })),
  handler: async (ctx, { machineId, computeUsd30Days, volumeUsd30Days }) => {
    const rows = await ctx.db.query('cloudIntervals').withIndex('by_machine_until', q => q.eq('machineId', machineId)).order('desc').take(513);
    if (!rows.length) return null;
    const more = rows.length > 512;
    if (more) rows.pop();
    const from = rows[rows.length - 1]!.from;
    const until = rows[0]!.until;
    let runningMs = 0;
    let stoppedMs = 0;
    for (const row of rows) {
      if (row.running) runningMs += row.until - row.from;
      else stoppedMs += row.until - row.from;
    }
    const cost = (ms: number, price: number) => ms * price / (30 * 86_400_000);
    return {
      from, until, runningMs, stoppedMs, unknownMs: until - from - runningMs - stoppedMs, more,
      computeUsd: cost(runningMs, computeUsd30Days), volumeUsd: cost(until - from, volumeUsd30Days),
    };
  },
});
