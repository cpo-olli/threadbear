// What a write to a thread's row brings with it, whoever writes it (sync.ts for
// its runner, cloudTidy.ts for a Cloud that's asleep): its runner's count of
// each list, the room a runner key has in them, and its pushes.
import type { MutationCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import type { views } from './schema';

// A push goes out when a thread starts needing Mike (needsYou goes from
// false to true), at most one per thread this often, so a status that
// flaps doesn't ring his phone over and over.
export const PUSH_COOLDOWN_MS = 30_000;
export const CLEAR_WITHIN_MS = 24 * 60 * 60_000;

export const THREADS_IN_VIEW = 300;
export const PUSHES_PER_MINUTE = 10;

// A runner key's pushes: at most PUSHES_PER_MINUTE a minute, so flipping
// threads to "needs you" can't flood the phone.
export async function pushAllowed(ctx: MutationCtx, runnerId: string, now: number): Promise<boolean> {
  const minute = Math.floor(now / 60_000);
  const usage = await ctx.db.query('runnerStorage').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  const pushes = usage?.pushMinute === minute ? (usage.pushes ?? 0) : 0;
  if (pushes >= PUSHES_PER_MINUTE) return false;
  if (usage) await ctx.db.patch("runnerStorage", usage._id, { pushMinute: minute, pushes: pushes + 1 });
  else await ctx.db.insert('runnerStorage', { runnerId, bytes: 0, pushMinute: minute, pushes: 1 });
  return true;
}

type View = (typeof views)[number];

// Counts a runner's threads from scratch: its first count, and each prune.
export async function recountViews(ctx: MutationCtx, runnerId: string): Promise<void> {
  const counts = { hibernating: 0, den: 0, inbox: 0, overflow: 0, total: 0 };
  for await (const t of ctx.db.query('threads').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId))) {
    counts[t.view]++;
    counts.total++;
  }
  const row = await ctx.db.query('viewCounts').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  if (row) await ctx.db.patch("viewCounts", row._id, counts);
  else await ctx.db.insert('viewCounts', { runnerId, ...counts });
}

// A runner's counts, counted from scratch the first time (or for a row from
// before inbox, overflow and total were kept).
export async function viewCountsOf(ctx: MutationCtx, runnerId: string) {
  let row = await ctx.db.query('viewCounts').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  if (!row || row.inbox === undefined || row.overflow === undefined || row.total === undefined) {
    await recountViews(ctx, runnerId);
    row = await ctx.db.query('viewCounts').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  }
  return row!;
}

// A thread written or deleted: called after the write, so a runner with no
// count yet is counted from what's there now, this write included.
export async function moveView(ctx: MutationCtx, runnerId: string, from: View | 'overflow' | undefined, to: View | 'overflow' | undefined): Promise<void> {
  if (from === to) return;
  const row = await ctx.db.query('viewCounts').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  if (!row || row.inbox === undefined || row.overflow === undefined || row.total === undefined) return recountViews(ctx, runnerId);
  const next = { hibernating: row.hibernating, den: row.den, inbox: row.inbox, overflow: row.overflow, total: row.total };
  if (from) next[from] = Math.max(0, next[from] - 1);
  else next.total++;
  if (to) next[to]++;
  else next.total = Math.max(0, next.total - 1);
  await ctx.db.patch("viewCounts", row._id, next);
}

// A list (inbox or hibernating) with room again: its most recent
// overflowed thread comes back to it, without waiting for its next write.
export async function refill(ctx: MutationCtx, runnerId: string, view: View | 'overflow' | undefined): Promise<void> {
  if (view !== 'inbox' && view !== 'hibernating') return;
  const back = await ctx.db.query('threads').withIndex('by_runner_want', (q) => q.eq('runnerId', runnerId).eq('wantView', view)).order('desc').first();
  if (!back || back.view !== 'overflow') return;
  await ctx.db.patch("threads", back._id, { view, wantView: undefined, updatedMs: Date.now() });
  await moveView(ctx, runnerId, 'overflow', view);
}

export type Room = { view: Doc<'threads'>['view']; wantView?: View };

/** Where a runner key's thread going into `view` is stored: there, or in the overflow if that list is full and it's the oldest. */
export async function roomInView(ctx: MutationCtx, t: { runnerId: string; view: View; lastActivityMs: number }, existing: { view: Doc<'threads'>['view'] } | null): Promise<Room> {
  if ((t.view !== 'inbox' && t.view !== 'hibernating') || existing?.view === t.view || ((await viewCountsOf(ctx, t.runnerId))[t.view] ?? 0) < THREADS_IN_VIEW) return { view: t.view };
  const oldest = await ctx.db.query('threads').withIndex('by_runner_view', (q) => q.eq('runnerId', t.runnerId).eq('view', t.view)).first();
  if (!oldest || (oldest.lastActivityMs ?? 0) >= (t.lastActivityMs ?? 0)) return { view: 'overflow', wantView: t.view };
  await ctx.db.patch("threads", oldest._id, { view: 'overflow', wantView: t.view, updatedMs: Date.now() });
  await moveView(ctx, t.runnerId, t.view, 'overflow');
  return { view: t.view };
}
