// Personal Fly runner: what its
// machine must look like, and waking it. Its Fly key is sealed on its
// cloudHosts row, and only an action opens it (cloudHost.ts).
import { inWords } from '../runner/src/in-words';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { MOVE_WAIT_MS, UPDATE_WAIT_MS } from './cloudHostStates';

export type CloudTarget = { app: string; runnerId: string; url: string; machineId: string; disk: string; keyId: string };
/**
 * `expiresAt`: when its Fly key does. `updating`: it's changing release or
 * moving, so nothing else starts it, and a message waits `holdMs` at most.
 * `problem`: why it can't be used just now, when it couldn't be put back as it
 * was. `since`: when it was last free to be started.
 */
export type CloudPlace = CloudTarget & { expiresAt: number; updating: boolean; holdMs: number; problem?: string; since: number };
export type CloudGrant = CloudPlace & { token: string };

/** What a cloud runner on that commit calls its release in its heartbeats (runner/src/main.ts), in the form the apps shorten. */
export const releaseName = (commit: string) => `cloud-${commit.slice(0, 12)}`;

/** The cloud runner messages can wake, once it has checked in. There's one at most. */
export async function cloudPlace(ctx: QueryCtx): Promise<CloudPlace | null> {
  return placeOf(await ctx.db.query('cloudHosts').first());
}

/** The same, from its row already read. */
export function placeOf(row: Doc<'cloudHosts'> | null): CloudPlace | null {
  // Its own deployment only: a copy of the data restored elsewhere has no say over the machine.
  if (!row || row.url !== process.env.CONVEX_CLOUD_URL) return null;
  const state = row.hostState;
  if (state.kind !== 'ready' && !isChanging(state)) return null;
  return {
    app: row.app, runnerId: row.runnerId, url: row.url, disk: row.disk, keyId: row.keyId, expiresAt: row.keyExpiresAt,
    machineId: state.machineId, updating: state.kind !== 'ready', holdMs: state.kind === 'moving' || state.kind === 'movingBack' ? MOVE_WAIT_MS : UPDATE_WAIT_MS,
    ...('error' in state && state.error ? { problem: state.error } : {}), since: state.kind === 'ready' ? state.at : 0,
  };
}

/** Changing release, or moving: its machine isn't settled. */
export function isChanging<S extends { kind: string }>(state: S): state is Extract<S, { kind: 'updating' | 'reverting' | 'moving' | 'movingBack' }> {
  return ['updating', 'reverting', 'moving', 'movingBack'].includes(state.kind);
}

/** The owner wants it elsewhere, and it hasn't been tried since they said so. */
export const movable = (row: Doc<'cloudHosts'>) => row.move !== undefined && !row.move.error && row.hostState.kind === 'ready';

/**
 * Whether that key's runner is a cloud runner that's changing release or
 * moving: until it has checked in as it's to be, it may yet be stopped, so it
 * takes nothing.
 */
export async function changingRelease(ctx: QueryCtx, keyId: string | undefined): Promise<boolean> {
  const row = keyId ? await ctx.db.query('cloudHosts').first() : null;
  return !!row && row.keyId === keyId && isChanging(row.hostState);
}

// The calls that set a thread up there (docs/protocol/cloud-start.md). A
// check of the GitHub or Codex sign-in isn't one: it keeps the runner up while it waits.
const WAKING_CALLS = new Set(['cloud.prepare', 'cloud.thread', 'logins.sealKey', 'logins.share']);

export function requestsCompute(kind: string, args: unknown): boolean {
  const { by, method, params, snooze, keepWaiting } = (args ?? {}) as { by?: unknown; method?: unknown; params?: { action?: unknown }; snooze?: unknown; keepWaiting?: unknown };
  if (kind === 'call') return WAKING_CALLS.has(String(method)) || ((method === 'github.signIn' || method === 'codex.signIn') && params?.action === 'start');
  // Tidying waits for it to be up anyway (cloudTidy.ts), but for the two only it can do:
  // hibernating until something said in words, which its model reads, and turning one of
  // those away ("Not it, keep waiting").
  const onlyThere = kind === 'update' && (inWords(snooze) !== undefined || keepWaiting !== undefined);
  return (onlyThere || ['create', 'send', 'respond', 'press', 'respondReview', 'outside'].includes(kind)) && by !== 'runner' && by !== 'agent';
}

/** How long after its last heartbeat a cloud runner still counts as up. It says when it stops (sync.ts bye), which makes it 0. */
const UP_MS = 70_000;
export async function cloudUp(ctx: QueryCtx, runnerId: string): Promise<boolean> {
  const runner = await ctx.db.query('runners').withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId)).unique();
  return !!runner && Date.now() - runner.lastSeenAt < UP_MS;
}

export const crashPolicy = { policy: 'on-failure', max_retries: 3 } as const;

export function restartsAfterCrash(restart?: { policy: string; max_retries?: number }): boolean {
  return restart?.policy === crashPolicy.policy && restart.max_retries === crashPolicy.max_retries;
}

type Machine = {
  name: string; id: string; state: string; instance_id?: string;
  config?: { metadata?: Record<string, string>; env?: Record<string, string>; mounts?: { volume: string; path: string }[]; services?: unknown[]; restart?: { policy: string; max_retries?: number } };
};

// Not its volume's id: Fly gives the disk a new one when it moves the machine to
// another host. One made by a move has more after its name (cloudFly.ts).
export function matchesMachine(g: CloudTarget, raw: unknown): boolean {
  const m = raw as Machine | null;
  const config = m?.config;
  return m?.id === g.machineId && (m.name === g.runnerId || m.name.startsWith(g.runnerId + '-')) && config?.metadata?.tb_runner === g.disk
    && config?.env?.RUNNER_ID === g.runnerId && config.env.SYNC_URL === g.url && !config.services?.length && restartsAfterCrash(config.restart)
    && config.mounts?.length === 1 && config.mounts[0]?.path === '/data';
}

export function machineUrl(g: CloudTarget): string {
  return 'https://api.machines.dev/v1/apps/' + g.app + '/machines/' + g.machineId;
}

type Interval = { from: number; until: number; running: boolean };

// A probe never starts a machine. Retain only adjacent completed periods,
// not Fly's full response (which can include configuration and request data).
export async function readIntervals(g: CloudGrant, request = fetch): Promise<Interval[]> {
  if (g.expiresAt <= Date.now()) return [];
  try {
    const r = await request(machineUrl(g), {
      headers: { Authorization: 'Bearer ' + g.token }, redirect: 'error', signal: AbortSignal.timeout(6_000),
    });
    if (!r.ok) return [];
    const m = await r.json() as Machine & { events?: { type?: string; status: string; timestamp: number }[] };
    if (!matchesMachine(g, m) || !Array.isArray(m.events)) return [];
    // A config update can repeat the existing status. A second actual
    // start with no intervening exit, on the other hand, is a gap.
    const events = m.events.filter(e => e.type !== 'update' && (e.status === 'started' || e.status === 'stopped')).sort((a, b) => a.timestamp - b.timestamp);
    if (events.some(e => !Number.isSafeInteger(e.timestamp) || e.timestamp <= 0)) return [];
    const intervals: Interval[] = [];
    for (let i = 1; i < events.length; i++) {
      const prev = events[i - 1]!;
      const next = events[i]!;
      if (prev.status !== next.status && prev.timestamp < next.timestamp) {
        intervals.push({ from: prev.timestamp, until: next.timestamp, running: prev.status === 'started' });
      }
    }
    return intervals.slice(-10);
  } catch {
    return [];
  }
}

// 'started': Fly took it, or may have. A start is never a delivery receipt. Check the command again while the
// runner is booting and during the race between the final idle check and exit.
export async function startIfNeeded(g: CloudGrant, pending: () => Promise<boolean>, request = fetch): Promise<'skip' | 'wait' | 'refused' | 'started'> {
  if (g.expiresAt <= Date.now()) return 'refused';
  const url = machineUrl(g);
  const options = { headers: { Authorization: 'Bearer ' + g.token, 'Content-Type': 'application/json' }, redirect: 'error' as const };
  const retry = (r: Response) => [401, 403, 404].includes(r.status) ? 'refused' : 'wait';
  let asked = false;
  try {
    const read = await request(url, { ...options, signal: AbortSignal.timeout(6_000) });
    if (!read.ok) return retry(read);
    const m = await read.json() as Machine;
    if (!matchesMachine(g, m)) return 'refused';
    // `created`: made by a move that came back, and never started.
    if (m.state !== 'stopped' && m.state !== 'created') return 'wait';
    if (!(await pending()) || g.expiresAt <= Date.now()) return 'skip';
    asked = true;
    const r = await request(url + '/start', { ...options, method: 'POST', body: '{}', signal: AbortSignal.timeout(8_000) });
    return r.ok || r.status === 502 || r.status === 504 ? 'started' : retry(r);
  } catch {
    // A timeout can mean Fly took the request. The next attempt reads first.
    return asked ? 'started' : 'wait';
  }
}
