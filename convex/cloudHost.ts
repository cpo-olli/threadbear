// The owner's cloud runner on Fly, from the app (docs/cloud-runner.md):
// setting it up, handing its runner its keys, moving it and deleting it. Its
// lifecycle is cloudHostMachine.ts, what's asked of Fly is cloudFly.ts and
// cloudSprites.ts, and waking it for a message is cloudRunner.ts.
//
// The app's Fly key can make, wake and delete machines in that one app and
// reach nothing else in the account. The Sprites key reaches only the Sprites
// named for this Cloud. They're sealed on the row, opened only in these
// actions, and never in a log, an error or a job's args. The one answer
// either is in is spritesKey's, to the cloud runner itself.
import { ConvexError, v, type Infer } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx } from './_generated/server';
import { cloudPlace, isChanging, movable, requestsCompute, type CloudGrant, type CloudTarget } from './cloudControl';
import { hostSizeV, UPDATE_EVERY_MS } from './cloudHostStates';
import { backOnFly, destroy as destroyOnFly, DiskGone, diskOf, FlyRefusal, moveOnFly, provision as provisionOnFly, putOnRelease, tidyOnFly, type HostSpec, type Left, type Move, type Moved, type Moving, type Spare } from './cloudFly';
import { checkSpritesKey, dropSprites, spriteNames } from './cloudSprites';
import { actionAuth, checkRunnerId, runnerAuth, sha256 } from './lib';
import { cloudHost as host, machines } from './machines';
import { seal, sealKey, unseal } from './sealing';
import { canWake, endRunnerKey, putRunnerKey, runnerKeysFull } from './sync';

const BOOT_TOKEN = /^tbc_[0-9a-f]{64}$/;
const bad = (message: string) => new ConvexError({ kind: 'badArgs', message });
const conflict = (message: string) => new ConvexError({ kind: 'conflict', message });
const refused = () => new ConvexError({ kind: 'auth', message: 'That boot token is no good any more.' });
// Bound into the seal, so one runner's secrets can't be opened as another's.
const purpose = (runnerId: string) => `cloudHost:${runnerId}`;
type Secrets = { fly: string; boot: string; sprites?: string };
const sealSecrets = async (secrets: Secrets, runnerId: string) => seal(await sealKey(), new TextEncoder().encode(JSON.stringify(secrets)), purpose(runnerId));

// The key for its threads' own Sprites, as runner/src/sprites-mint.ts makes
// and checks it. `root`: Fly's id for the key it was made from.
const spritesRowV = v.object({ prefix: v.string(), expiresAt: v.number(), org: v.string(), root: v.string() });
type SpritesRow = Infer<typeof spritesRowV>;
const spritesV = v.object({ token: v.string(), prefix: v.string(), expiresAt: v.number(), org: v.string(), root: v.string() });
// What the row has of one, once Fly has said it's the narrow one. Cloud works without, so that's no reason to turn down the rest.
async function spritesRow(s: SpritesRow & { token: string } | undefined): Promise<{ sprites?: SpritesRow; problem?: string }> {
  const said = s && await checkSpritesKey(s);
  if (!s || !said) return {};
  return 'problem' in said ? { problem: said.problem } : { sprites: { prefix: s.prefix, expiresAt: said.expiresAt, org: s.org, root: s.root } };
}
function checkKeys(k: { runnerId: string; flyKey: string; keyExpiresAt: number; sprites?: SpritesRow & { token: string } }): void {
  if (!/^FlyV1 fm2_\S{1,8000}$/.test(k.flyKey)) throw bad("That isn't a Fly key for a cloud runner.");
  const soon = (at: number) => !Number.isSafeInteger(at) || at < Date.now() + 86_400_000;
  if (soon(k.keyExpiresAt)) throw bad('That Fly key runs out too soon.');
  const s = k.sprites;
  if (!s) return;
  // Its own names only: another Cloud in that organization has others.
  const prefix = /^cloud-([0-9a-f]{8})$/.exec(k.runnerId)?.[1];
  if (!prefix || s.prefix !== `tb-${prefix}-` || !/^fm2_\S{1,8000}$/.test(s.token) || !/^[a-z0-9][a-z0-9-]{0,99}$/i.test(s.org) || !/^\S{1,200}$/.test(s.root)) throw bad("That isn't a Sprites key for this cloud runner.");
  if (soon(s.expiresAt)) throw bad('That Sprites key runs out too soon.');
}

const setup = {
  runnerId: v.string(), name: v.string(), ownerRunnerId: v.string(),
  app: v.string(), org: v.string(), region: v.string(), commit: v.string(), keyExpiresAt: v.number(),
  size: v.optional(hostSizeV),
};

/** Asks for a cloud runner. Answers once it's under way: `cloud` says how it's going. Why its Sprites key wasn't kept, if it wasn't. */
export const setUpCloud = action({
  args: { key: v.string(), flyKey: v.string(), sprites: v.optional(spritesV), ...setup },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { key, flyKey, sprites, ...s }): Promise<string | null> => {
    await actionAuth(ctx, key, 'setUpCloud');
    const url = process.env.CONVEX_CLOUD_URL ?? '';
    checkRunnerId(s.runnerId);
    // Fly's own shapes, as the values go into its paths; the runner id is its machine's name.
    if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(s.runnerId) || !/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(s.app) || !/^[a-z0-9]{3}$/.test(s.region)
      || !/^[0-9a-f]{40}$/.test(s.commit) || !s.org.trim() || s.org.length > 200) throw bad("Those details don't look right for a cloud runner on Fly.");
    checkKeys({ runnerId: s.runnerId, flyKey, keyExpiresAt: s.keyExpiresAt, sprites });
    // The machine has to reach it from Fly.
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]+(?::\d+)?$/.test(url)) throw new ConvexError({ kind: 'config', message: 'A cloud runner needs a backend it can reach over https.' });
    const boot = 'tbc_' + Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    const kept = await spritesRow(sprites);
    const sealed = await sealSecrets({ fly: flyKey, boot, ...(sprites && kept.sprites ? { sprites: sprites.token } : {}) }, s.runnerId);
    await ctx.runMutation(internal.cloudHost.add, {
      ...s, ...(kept.sprites ? { sprites: kept.sprites } : {}), url, sealed, bootTokenHash: await sha256(boot),
      disk: 'tb_' + (await sha256(JSON.stringify([s.app, s.runnerId, url]))).slice(0, 20),
    });
    return kept.problem ?? null;
  },
});

export const add = machines.internalMutation({
  args: { ...setup, sprites: v.optional(spritesRowV), url: v.string(), disk: v.string(), sealed: v.string(), bootTokenHash: v.string() },
  returns: v.null(),
  handler: async (ctx, row) => {
    const had = await ctx.db.query('cloudHosts').first();
    if (had && !['failed', 'removed'].includes(had.hostState.kind)) throw conflict(had.hostState.kind === 'removing' ? 'The last cloud runner is still being deleted. Try again in a minute.' : 'There is a cloud runner already.');
    if (had) {
      if (had.hostState.kind === 'failed') await host.send(ctx, had._id, { type: 'REMOVE' });
      await host.purge(ctx, had._id);
    }
    // Its place among the runner keys now, with a hash nothing has: a runner
    // id that's taken or no room for another key is said here, not found out
    // by a machine as it boots.
    const keyId = await putRunnerKey(ctx as unknown as MutationCtx, row.runnerId, row.name, row.ownerRunnerId, false, `unclaimed:${row.bootTokenHash}`);
    const r = await host.create(ctx, { ...row, keyId, busyUntil: 0, createdAt: Date.now() } as never, { type: 'CREATE' });
    if (r.status !== 'done') throw conflict(`The cloud runner couldn't be set up: ${r.reasons.join(' ')}`);
    await ctx.scheduler.runAfter(0, internal.cloudHost.provision, { hostId: r.id as Id<'cloudHosts'> });
    return null;
  },
});

/**
 * Deletes the owner's cloud runner, with everything on its disk. False:
 * there isn't one. `gone`: the owner has deleted its app on fly.io
 * themselves (or its Sprites), which only counts once Fly won't take the key for
 * them. Its Sprites are still deleted first when only the app's key is refused.
 */
export const removeCloud = mutation({
  args: { key: v.string(), runnerId: v.string(), gone: v.optional(v.literal(true)) },
  returns: v.boolean(),
  handler: async (ctx, { key, runnerId, gone }) => {
    await runnerAuth(ctx, key, 'removeCloud');
    const row = await ctx.db.query('cloudHosts').first();
    if (row?.runnerId !== runnerId) return false;
    let r = await host.send(ctx, row._id, { type: 'REMOVE' });
    // A copy of the data on another deployment only lets go of it: the machine is the original's.
    const over = r.status === 'done' && r.to === 'removed';
    if (!over && (gone || row.url !== process.env.CONVEX_CLOUD_URL)) r = await host.send(ctx, row._id, { type: 'FORGET' });
    if (r.status === 'done' && r.to === 'removed') await ctx.scheduler.runAfter(0, internal.cloudHost.forget, { hostId: row._id });
    return true;
  },
});

// A `removed` row goes, and its place is free for another.
export const forget = machines.internalMutation({
  args: { hostId: v.id('cloudHosts') },
  returns: v.null(),
  handler: async (ctx, { hostId }) => {
    if ((await ctx.db.get('cloudHosts', hostId))?.hostState.kind === 'removed') await host.purge(ctx, hostId);
    return null;
  },
});

/** Which deployment this is and whether it can seal, for the Mac that deploys to it (cloud-runner.ts setSealKey). */
export const sealing = internalQuery({
  args: {},
  returns: v.object({ url: v.string(), canSeal: v.boolean() }),
  handler: async () => ({ url: process.env.CONVEX_CLOUD_URL ?? '', canSeal: Boolean(process.env.BOX_SEAL_KEY) }),
});

/** How the cloud runner is, for the app. `canSeal` false: BOX_SEAL_KEY has to be set before one can be made. `full`: there's no room for its runner key. */
export const cloud = query({
  args: { key: v.string() },
  returns: v.object({
    canSeal: v.boolean(),
    full: v.boolean(),
    runner: v.optional(v.object({
      runnerId: v.string(), name: v.string(), org: v.string(), region: v.string(), createdAt: v.number(), keyExpiresAt: v.number(),
      app: v.string(), size: hostSizeV, commit: v.string(), failedCommit: v.optional(v.string()), state: v.string(), updating: v.optional(v.literal(true)), error: v.optional(v.string()), refused: v.optional(v.literal(true)),
      // API 200. The key for its threads' own Sprites, but never the key:
      // the names it reaches, when it runs out, and whose they are. Where it's
      // being moved, if it is (`again`: it can't be put back, and can be moved
      // from there all the same). The disks a move left, until they're deleted.
      // `spritesRefused`: all but its Sprites have gone.
      sprites: v.optional(v.object({ prefix: v.string(), expiresAt: v.number(), org: v.string() })),
      move: v.optional(v.object({ to: v.string(), step: v.union(v.literal('waiting'), v.literal('moving'), v.literal('failed')), error: v.optional(v.string()), again: v.optional(v.literal(true)) })),
      kept: v.optional(v.array(v.object({ region: v.string(), until: v.number() }))),
      spritesRefused: v.optional(v.literal(true)),
    })),
  }),
  handler: async (ctx, { key }) => {
    await runnerAuth(ctx, key, 'cloud');
    const canSeal = Boolean(process.env.BOX_SEAL_KEY);
    const full = await runnerKeysFull(ctx);
    const row = await ctx.db.query('cloudHosts').first();
    if (!row) return { canSeal, full };
    // Changing release or moving: to the apps it's in use, and `updating` until it's done or `error` says why it can't be.
    const state = row.hostState;
    const changing = isChanging(state);
    const error = 'error' in state ? state.error : undefined;
    const kept = (row.left ?? []).filter((l) => l.until > Date.now()).map(({ region, until }) => ({ region, until }));
    const step = state.kind === 'moving' || state.kind === 'movingBack' ? 'moving' as const : row.move?.error ? 'failed' as const : 'waiting' as const;
    const refused = 'refused' in state ? state.refused : undefined;
    return { canSeal, full, runner: {
      runnerId: row.runnerId, name: row.name, org: row.org, region: row.region, createdAt: row.createdAt, keyExpiresAt: row.keyExpiresAt, app: row.app, size: row.size ?? 'small',
      commit: row.commit, ...(row.release?.failed ? { failedCommit: row.release.failed } : {}), state: changing ? 'ready' : state.kind,
      ...(changing && !error ? { updating: true as const } : {}), ...(error ? { error } : {}), ...(refused ? { refused: true as const } : {}), ...(refused === 'sprites' ? { spritesRefused: true as const } : {}),
      ...(row.sprites ? { sprites: { prefix: row.sprites.prefix, expiresAt: row.sprites.expiresAt, org: row.sprites.org } } : {}), ...(row.move ? { move: { to: row.move.to, step, ...(step === 'failed' ? { error: row.move.error } : {}), ...(state.kind === 'movingBack' && state.error && state.volume ? { again: true as const } : {}) } } : {}), ...(kept.length ? { kept } : {}),
    } };
  },
});

/**
 * A new machine's first call (fly-runner.sh): its boot token, and the hash
 * of the runner key it made, which never leaves its disk. The first hash is
 * the only one, so asking again after a lost answer changes nothing. The
 * token stops working once the runner has checked in.
 */
export const exchange = mutation({
  args: { bootToken: v.string(), keyHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { bootToken, keyHash }) => {
    if (!BOOT_TOKEN.test(bootToken) || !/^[0-9a-f]{64}$/.test(keyHash)) throw refused();
    const hash = await sha256(bootToken);
    const row = await ctx.db.query('cloudHosts').withIndex('by_bootTokenHash', (q) => q.eq('bootTokenHash', hash)).unique();
    if (!row || !['creating', 'booting'].includes(row.hostState.kind)) throw refused();
    // The place kept for it (add), which goes if the runner is revoked first.
    const place = await ctx.db.get('runnerKeys', row.keyId);
    if (!place || place.revokedAt || ![keyHash, `unclaimed:${hash}`].includes(place.keyHash)) throw refused();
    await ctx.db.patch('runnerKeys', row.keyId, { keyHash });
    return null;
  },
});

// ------------------------------------------------------------ the steps on Fly

// One step at a time for a runner, whichever it is and however late it
// starts: longer than any step takes (cloudFly.ts, CALL_MS a call).
const STEP_MS = 180_000;
const specOf = (row: Doc<'cloudHosts'>): HostSpec => ({ app: row.app, region: row.region, runnerId: row.runnerId, url: row.url, commit: row.commit, disk: row.disk, size: row.size });
const spec = v.object({ app: v.string(), region: v.string(), runnerId: v.string(), url: v.string(), commit: v.string(), disk: v.string(), left: v.array(v.string()), size: v.optional(hostSizeV) });
export const begin = internalMutation({
  args: { hostId: v.id('cloudHosts'), state: v.union(v.literal('creating'), v.literal('removing')) },
  returns: v.union(v.null(), v.object({ sealed: v.string(), spec, sprites: v.optional(v.string()), appGone: v.boolean(), lease: v.number() })),
  handler: async (ctx, { hostId, state }) => {
    const row = await ctx.db.get('cloudHosts', hostId);
    if (row?.hostState.kind !== state || row.busyUntil > Date.now() || row.url !== process.env.CONVEX_CLOUD_URL) return null;
    const lease = Date.now() + STEP_MS;
    await ctx.db.patch('cloudHosts', hostId, { busyUntil: lease });
    // One that never came up had no threads, so no Sprites.
    const sprites = 'error' in row.hostState && row.hostState.error ? undefined : row.sprites?.prefix;
    return { lease, sealed: row.sealed, sprites, appGone: 'appGone' in row.hostState && row.hostState.appGone === true, spec: { ...specOf(row), left: (row.left ?? []).map((l) => l.disk) } };
  },
});

async function open(sealed: string, runnerId: string): Promise<Secrets> {
  return JSON.parse(new TextDecoder().decode(await unseal(await sealKey(), sealed, purpose(runnerId)))) as Secrets;
}

export const provision = internalAction({
  args: { hostId: v.id('cloudHosts') },
  returns: v.null(),
  handler: async (ctx, { hostId }) => {
    const s = await ctx.runMutation(internal.cloudHost.begin, { hostId, state: 'creating' });
    if (!s) return null;
    try {
      const { fly, boot } = await open(s.sealed, s.spec.runnerId);
      const made = await provisionOnFly(s.spec, fly, boot);
      await ctx.runMutation(internal.cloudHost.report, { hostId, lease: s.lease, event: { type: 'CREATED', ...made } });
    } catch (e) {
      // Anything else (no answer, Fly busy) is tried again by the machine's timer.
      await ctx.runMutation(internal.cloudHost.report, { hostId, lease: s.lease, ...(e instanceof FlyRefusal && !e.passing ? { event: { type: 'FAILED' as const, error: e.message } } : {}) });
    }
    return null;
  },
});

export const destroy = internalAction({
  args: { hostId: v.id('cloudHosts') },
  returns: v.null(),
  handler: async (ctx, { hostId }) => {
    const s = await ctx.runMutation(internal.cloudHost.begin, { hostId, state: 'removing' });
    if (!s) return null;
    let event: { type: 'GONE' } | { type: 'REFUSED' } | { type: 'SPRITES_REFUSED' } | undefined;
    // A seal key that was changed leaves the app's key as lost as one Fly turns down.
    const secrets = await open(s.sealed, s.spec.runnerId).catch(() => undefined);
    let app: 'gone' | 'clear' | 'refused' | undefined = s.appGone ? 'gone' : secrets ? undefined : 'refused';
    if (!app && secrets) {
      try {
        app = await destroyOnFly(s.spec, secrets.fly);
      } catch (e) {
        // Anything else is asked again by the machine's timer: only Fly's own list says it's gone.
        if (e instanceof FlyRefusal && e.key) app = 'refused';
      }
    }
    // Its threads' Sprites once its machine has gone, as that can't make another
    // then. One that can't be reached doesn't keep them, as its runner key is dead.
    let sprites: 'gone' | 'refused' | undefined = !s.sprites ? 'gone' : secrets?.sprites ? undefined : 'refused';
    if (app && !sprites) {
      try {
        if (await allSpritesGone({ token: secrets!.sprites!, prefix: s.sprites! })) sprites = 'gone';
      } catch (e) {
        if (e instanceof FlyRefusal && e.key) sprites = 'refused';
      }
    }
    if (app === 'refused') event = { type: 'REFUSED' };
    else if (app && sprites) event = { type: sprites === 'gone' ? 'GONE' : 'SPRITES_REFUSED' };
    await ctx.runMutation(internal.cloudHost.report, { hostId, lease: s.lease, ...(app === 'gone' ? { appGone: true } : {}), ...(event ? { event } : {}) });
    return null;
  },
});

// A few pages at a time, with a last look at an empty list.
async function allSpritesGone(sprites: { token: string; prefix: string }): Promise<boolean> {
  for (let n = 0; n < 3; n++) if (await dropSprites(sprites)) return true;
  return false;
}

// A step is over, with what came of it if that changes anything.
export const report = machines.internalMutation({
  args: { hostId: v.id('cloudHosts'), lease: v.number(), appGone: v.optional(v.boolean()), event: v.optional(v.union(v.object({ type: v.literal('CREATED'), machineId: v.string() }), v.object({ type: v.literal('FAILED'), error: v.string() }), v.object({ type: v.literal('GONE') }), v.object({ type: v.literal('REFUSED') }), v.object({ type: v.literal('AWAKE') }), v.object({ type: v.literal('STARTED') }), v.object({ type: v.literal('REVERTED') }), v.object({ type: v.literal('STUCK'), error: v.string() }), v.object({ type: v.literal('ASLEEP'), volume: v.string() }), v.object({ type: v.literal('CLEARED') }), v.object({ type: v.literal('MADE'), machineId: v.string() }), v.object({ type: v.literal('RETURNED'), machineId: v.string() }), v.object({ type: v.literal('SPRITES_REFUSED') }))) },
  returns: v.null(),
  handler: async (ctx, { hostId, lease, appGone, event }) => {
    const row = await ctx.db.get('cloudHosts', hostId);
    if (!row) return null;
    // One that overran has no say any more: the next has looked at Fly since.
    if (row.busyUntil !== lease) return null;
    await ctx.db.patch('cloudHosts', hostId, { busyUntil: 0 });
    if (appGone) await host.send(ctx, hostId, { type: 'APP_GONE' });
    if (!event) return null;
    const r = await host.send(ctx, hostId, event);
    if (r.status === 'done' && r.to === 'removed') await host.purge(ctx, hostId);
    return null;
  },
});

// By its key, not its row, which may have gone by the time this runs. A key
// that's over already may have been replaced, and the new one isn't touched.
export const dropKey = internalMutation({
  args: { runnerId: v.string(), keyId: v.id('runnerKeys') },
  returns: v.null(),
  handler: async (ctx, { runnerId, keyId }) => {
    const key = await ctx.db.get('runnerKeys', keyId);
    if (key && !key.revokedAt) await endRunnerKey(ctx, runnerId);
    await ctx.scheduler.runAfter(0, internal.cloudTidy.forgetAll, { runnerId });
    return null;
  },
});

// ------------------------------------------------------------ keeping it current

/**
 * The release the main Mac runs, for the cloud runner to move to
 * (cloud-runner.ts, which checks it's on the public main). Only noted here:
 * it changes while the runner is asleep, about once a day at most.
 */
export const offerRelease = mutation({
  args: { key: v.string(), commit: v.string() },
  returns: v.null(),
  handler: async (ctx, { key, commit }) => {
    await runnerAuth(ctx, key, 'offerRelease');
    if (!/^[0-9a-f]{40}$/.test(commit)) throw bad("That isn't a release.");
    const row = await ctx.db.query('cloudHosts').first();
    if (!row || ['removing', 'failed', 'removed'].includes(row.hostState.kind)) return null;
    if (row.release?.wanted !== commit) await ctx.db.patch('cloudHosts', row._id, { release: { ...row.release, wanted: commit } });
    await ctx.scheduler.runAfter(0, internal.cloudHost.considerUpdate, {});
    return null;
  },
});

// Whether to move it where the owner wants it, or else to the release wanted
// now: asked when either is, and just after it falls asleep. Never as it's
// woken: a message would have to wait for that.
export const considerUpdate = machines.internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const row = await ctx.db.query('cloudHosts').first();
    const place = await cloudPlace(ctx);
    const { wanted, failed, triedAt = 0 } = row?.release ?? {};
    if (!row || !place || place.updating) return null;
    const to = movable(row) ? row.move!.to : undefined;
    const commit = wanted && wanted !== row.commit && wanted !== failed && Date.now() - triedAt >= UPDATE_EVERY_MS ? wanted : undefined;
    if (!(to || commit) || !await canWake(ctx, place)) return null;
    // Asleep: it said goodbye, or hasn't been heard from for three heartbeats. Fly is asked too.
    const runner = await ctx.db.query('runners').withIndex('by_runnerId', (q) => q.eq('runnerId', row.runnerId)).unique();
    if (runner && Date.now() - runner.lastSeenAt < 3 * 60_000) return null;
    for await (const c of ctx.db.query('commands').withIndex('by_runner_state', (q) => q.eq('runnerId', row.runnerId).eq('state', 'pending'))) if (requestsCompute(c.kind, c.args)) return null;
    if (to) await host.send(ctx, row._id, { type: 'MOVE', region: to });
    else await host.send(ctx, row._id, { type: 'UPDATE', commit: commit! });
    return null;
  },
});

// `back`, `commit`: the state it was asked for in. One that starts late, once
// that's over, does nothing.
const releaseStep = { hostId: v.id('cloudHosts'), back: v.boolean(), commit: v.string() };
export const beginRelease = machines.internalMutation({
  args: releaseStep,
  returns: v.any(),
  handler: async (ctx, { hostId, back, commit }) => {
    const row = await ctx.db.get('cloudHosts', hostId);
    const state = row?.hostState;
    if (!row || state?.kind !== (back ? 'reverting' : 'updating') || state.commit !== commit || row.busyUntil > Date.now() || row.url !== process.env.CONVEX_CLOUD_URL) return null;
    const lease = Date.now() + STEP_MS;
    await ctx.db.patch('cloudHosts', hostId, { busyUntil: lease });
    // Saved before the first call to Fly, whose answer may be lost.
    if (back) await host.send(ctx, hostId, { type: 'ASKING' });
    const target = targetOf(row, state.machineId);
    return { lease, sealed: row.sealed, target, to: back ? { commit: row.commit, start: false } : { commit: state.commit, previous: row.commit, start: true } };
  },
});

export const changeRelease = internalAction({
  args: releaseStep,
  returns: v.null(),
  handler: async (ctx, { hostId, back, commit }) => {
    const s = (await ctx.runMutation(internal.cloudHost.beginRelease, { hostId, back, commit })) as { lease: number; sealed: string; target: CloudTarget; to: { commit: string; previous?: string; start: boolean } } | null;
    if (!s) return null;
    const no = (error: string) => (back ? { type: 'STUCK' as const, error } : { type: 'FAILED' as const, error });
    let event: ReturnType<typeof no> | { type: 'AWAKE' } | { type: 'STARTED' } | { type: 'REVERTED' } | undefined;
    const fly = await open(s.sealed, s.target.runnerId).then((x) => x.fly, () => undefined);
    if (!fly) event = no("Your backend can't open the key for Cloud's Fly app: its BOX_SEAL_KEY is missing or has changed.");
    else {
      try {
        const went = await putOnRelease(s.target, fly, s.to);
        event = { type: back ? 'REVERTED' : went === 'awake' ? 'AWAKE' : 'STARTED' };
      } catch (e) {
        // Anything passing is tried again by the machine's timer.
        if (e instanceof FlyRefusal && !e.passing) event = no(e.message);
      }
    }
    await ctx.runMutation(internal.cloudHost.report, { hostId, lease: s.lease, ...(event ? { event } : {}) });
    return null;
  },
});

// ------------------------------------------------------------ moving it

/**
 * The owner wants it in another region, or (no `to`) has changed their mind.
 * It's moved once it's asleep, with everything on its disk. False: there's
 * nothing to do, or it's too late to call off. One that can't be put back on
 * the disk it has, where there's no room, is moved from there at once.
 */
export const moveCloud = mutation({
  args: { key: v.string(), runnerId: v.string(), to: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { key, runnerId, to }) => {
    await runnerAuth(ctx, key, 'moveCloud');
    if (to !== undefined && !/^[a-z0-9]{3}$/.test(to)) throw bad("That isn't a Fly region.");
    const row = await ctx.db.query('cloudHosts').first();
    if (row?.runnerId !== runnerId || row.url !== process.env.CONVEX_CLOUD_URL) return false;
    const state = row.hostState;
    if (state.kind !== 'ready' && !isChanging(state)) throw conflict("Cloud can't be moved just now.");
    if (state.kind === 'moving') return state.to === to;
    if (state.kind === 'movingBack') {
      if (to === undefined || to === row.region) return false;
      if ((await host.send(ctx, row._id, { type: 'MOVE_ANYWAY', region: to })).status !== 'done') return false;
      await ctx.db.patch('cloudHosts', row._id, { move: { to } });
      return true;
    }
    if (to === undefined || to === row.region) {
      const wanted = row.move !== undefined;
      if (wanted) await ctx.db.patch('cloudHosts', row._id, { move: undefined });
      return wanted;
    }
    await ctx.db.patch('cloudHosts', row._id, { move: { to } });
    await ctx.scheduler.runAfter(0, internal.cloudHost.considerUpdate, {});
    return true;
  },
});

// A move's next step, whatever that is by the time this runs: one that starts
// late does what's left to do, or nothing once it's over.
export const beginMove = internalMutation({
  args: { hostId: v.id('cloudHosts') },
  returns: v.any(),
  handler: async (ctx, { hostId }) => {
    const row = await ctx.db.get('cloudHosts', hostId);
    const state = row?.hostState;
    if (!row || (state?.kind !== 'moving' && state?.kind !== 'movingBack') || row.busyUntil > Date.now() || row.url !== process.env.CONVEX_CLOUD_URL) return null;
    const lease = Date.now() + STEP_MS;
    await ctx.db.patch('cloudHosts', hostId, { busyUntil: lease });
    return { lease, sealed: row.sealed, spec: specOf(row), state: { ...state, left: (row.left ?? []).map((l) => l.disk) } };
  },
});
const targetOf = (row: Doc<'cloudHosts'>, machineId: string): CloudTarget => ({ app: row.app, runnerId: row.runnerId, url: row.url, disk: row.disk, keyId: row.keyId, machineId });

export const moveStep = internalAction({
  args: { hostId: v.id('cloudHosts') },
  returns: v.null(),
  handler: async (ctx, { hostId }) => {
    const s = (await ctx.runMutation(internal.cloudHost.beginMove, { hostId })) as { lease: number; sealed: string; spec: HostSpec; state: Move & { kind: 'moving' | 'movingBack' } } | null;
    if (!s) return null;
    const back = s.state.kind === 'movingBack';
    const no = (error: string, safe = 'Its disk is safe, and this goes on trying.') => (back ? { type: 'STUCK' as const, error: `${error} Cloud can't start until it's back where it was. ${safe}` } : { type: 'FAILED' as const, error });
    let event: ReturnType<typeof no> | Moved | { type: 'RETURNED'; machineId: string } | undefined;
    const fly = await open(s.sealed, s.spec.runnerId).then((x) => x.fly, () => undefined);
    if (!fly) event = no("Your backend can't open the key for Cloud's Fly app: its BOX_SEAL_KEY is missing or has changed.");
    else {
      try {
        if (back) {
          const machineId = await backOnFly(s.spec, fly, { machineId: s.state.machineId, volume: s.state.volume, drop: s.state.disk });
          event = machineId ? { type: 'RETURNED', machineId } : undefined;
        } else event = await moveOnFly(s.spec, fly, s.state);
      } catch (e) {
        // Anything passing is tried again by the machine's timer.
        if (e instanceof FlyRefusal && !e.passing) event = no(e.message, e instanceof DiskGone ? 'Nothing was deleted, and this goes on looking for it.' : undefined);
      }
    }
    await ctx.runMutation(internal.cloudHost.report, { hostId, lease: s.lease, ...(event ? { event } : {}) });
    return null;
  },
});

/**
 * By hand (`npx convex run cloudHost:useOldDisk`), when Cloud's disk in the
 * place it was moved to turns out bad: back on the one it had, while that's
 * kept. What it did since is only on the other, which is kept two weeks more.
 * Nothing changes unless Fly still has that disk.
 */
export const useOldDisk = internalAction({
  args: {},
  returns: v.string(),
  handler: async (ctx): Promise<string> => {
    const old: { app: string; disk: string; region: string; runnerId: string; sealed: string; settled: boolean } | null = await ctx.runQuery(internal.cloudHost.olderDisk, {});
    if (!old) return 'Cloud has no older disk.';
    const busy = "Cloud isn't settled just now. Try again when it has finished what it's doing.";
    if (!old.settled) return busy;
    try {
      const { fly } = await open(old.sealed, old.runnerId);
      await diskOf(old, fly, undefined);
    } catch (e) {
      return `Nothing was changed: the disk Cloud had in ${old.region} couldn't be found. ${e instanceof FlyRefusal ? e.message : "Fly couldn't be asked."}`;
    }
    return await ctx.runMutation(internal.cloudHost.goToOldDisk, { disk: old.disk }) ? `Cloud is going back to the disk it had in ${old.region}. The app says when it's there.` : busy;
  },
});

export const olderDisk = internalQuery({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const row = await ctx.db.query('cloudHosts').first();
    // The last move's: any before it was left by that too.
    const old = row?.left?.filter((l) => l.until > Date.now()).at(-1);
    return row && old ? { app: row.app, disk: old.disk, region: old.region, runnerId: row.runnerId, sealed: row.sealed, settled: row.hostState.kind === 'ready' && row.url === process.env.CONVEX_CLOUD_URL } : null;
  },
});

export const goToOldDisk = machines.internalMutation({
  args: { disk: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { disk }) => {
    const row = await ctx.db.query('cloudHosts').first();
    return row !== null && (await host.send(ctx, row._id, { type: 'USE_OLD_DISK', disk })).status === 'done';
  },
});

export const beginTidy = internalMutation({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const row = await ctx.db.query('cloudHosts').first();
    if (row?.hostState.kind !== 'ready' || row.busyUntil > Date.now() || row.url !== process.env.CONVEX_CLOUD_URL) return null;
    const lease = Date.now() + STEP_MS;
    await ctx.db.patch('cloudHosts', row._id, { busyUntil: lease });
    return { hostId: row._id, lease, sealed: row.sealed, target: targetOf(row, row.hostState.machineId), left: row.left ?? [], spare: row.spare ?? [], moves: row.moves ?? [] };
  },
});

/** Deletes what's left on Fly: a machine a move no longer uses at once, its disk when it's due, and any other disk a move made that nothing uses. Asked as a move ends, and hourly. */
export const tidy = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const s = (await ctx.runMutation(internal.cloudHost.beginTidy, {})) as { hostId: Id<'cloudHosts'>; lease: number; sealed: string; target: CloudTarget; left: Left[]; spare: Spare[]; moves: Moving[] } | null;
    if (!s) return null;
    // Whatever goes wrong, it's looked at again within the hour.
    const { gone, spare } = await open(s.sealed, s.target.runnerId).then(({ fly }) => tidyOnFly(s.target, fly, s, Date.now())).catch(() => ({ gone: [], spare: s.spare }));
    await ctx.runMutation(internal.cloudHost.tidied, { hostId: s.hostId, lease: s.lease, gone, spare });
    return null;
  },
});

export const tidied = internalMutation({
  args: { hostId: v.id('cloudHosts'), lease: v.number(), gone: v.array(v.string()), spare: v.array(v.object({ id: v.string(), at: v.number() })) },
  returns: v.null(),
  handler: async (ctx, { hostId, lease, gone, spare }) => {
    const row = await ctx.db.get('cloudHosts', hostId);
    if (row?.busyUntil === lease) await ctx.db.patch('cloudHosts', hostId, { busyUntil: 0, left: (row.left ?? []).filter((l) => !gone.includes(l.disk)), spare: spare.length ? spare : undefined });
    return null;
  },
});

// ------------------------------------------------------------ its keys

// Longer than an approval's calls to Fly take.
const TURN_MS = 10 * 60_000;

/**
 * The one approval that may put new keys on it for now (cloud-runner.ts
 * finishAllow), asked again before it ends any others on Fly: they could be
 * another's by then. `done`: it's over, and nothing is stored in it after this.
 * `there`: that runner has a place here. `root`: what the Sprites key it has
 * now was made from, for an approval that never heard whether it was stored.
 */
export const keysTurn = mutation({
  args: { key: v.string(), runnerId: v.string(), app: v.string(), attempt: v.string(), done: v.optional(v.literal(true)) },
  returns: v.object({ there: v.boolean(), root: v.optional(v.string()) }),
  handler: async (ctx, { key, runnerId, app, attempt, done }) => {
    await runnerAuth(ctx, key, 'keysTurn');
    if (!/^[0-9a-f]{32}$/.test(attempt)) throw bad("That isn't an approval.");
    const row = await ctx.db.query('cloudHosts').first();
    const has = row?.runnerId === runnerId ? { there: true, ...(row.sprites && row.sealed ? { root: row.sprites.root } : {}) } : { there: false };
    if (done) {
      if (row?.approval?.attempt === attempt) await ctx.db.patch('cloudHosts', row._id, { approval: undefined });
      return has;
    }
    if (!usable(row, runnerId) || row.app !== app) throw conflict('That cloud runner has gone, or is being deleted.');
    if (row.approval && row.approval.attempt !== attempt && row.approval.until > Date.now()) throw conflict('Cloud is being allowed already. Try again in 10 minutes.');
    await ctx.db.patch('cloudHosts', row._id, { approval: { attempt, until: Date.now() + TURN_MS } });
    return has;
  },
});

/**
 * New keys for the cloud runner that's there, from another Fly approval
 * (cloud-runner.ts), in its turn (keysTurn): before the old ones run out, and
 * to let one from before Sprites use them. Without `sprites`, or with one that
 * isn't kept, the one it had stays. Why it wasn't, if so.
 */
export const renewCloudKeys = action({
  args: { key: v.string(), runnerId: v.string(), app: v.string(), attempt: v.string(), flyKey: v.string(), keyExpiresAt: v.number(), sprites: v.optional(spritesV) },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { key, runnerId, app, attempt, flyKey, keyExpiresAt, sprites }): Promise<string | null> => {
    await actionAuth(ctx, key, 'renewCloudKeys');
    checkKeys({ runnerId, flyKey, keyExpiresAt, sprites });
    const kept = await spritesRow(sprites);
    const was: string | null = await ctx.runQuery(internal.cloudHost.sealedFor, { runnerId, app });
    if (!was) throw conflict('That cloud runner has gone, or is being deleted.');
    // One that can't be opened any more is replaced whole: its boot token was spent on its first day.
    const old = await open(was, runnerId).catch((): Secrets => ({ fly: '', boot: '' }));
    const token = kept.sprites ? sprites!.token : old.sprites;
    const sealed = await sealSecrets({ fly: flyKey, boot: old.boot, ...(token ? { sprites: token } : {}) }, runnerId);
    await ctx.runMutation(internal.cloudHost.putKeys, { runnerId, attempt, was, sealed, keyExpiresAt, ...(kept.sprites ? { sprites: kept.sprites } : {}) });
    return kept.problem ?? null;
  },
});

const usable = (row: Doc<'cloudHosts'> | null, runnerId?: string): row is Doc<'cloudHosts'> =>
  !!row && (runnerId === undefined || row.runnerId === runnerId) && row.url === process.env.CONVEX_CLOUD_URL && (row.hostState.kind === 'ready' || isChanging(row.hostState));

export const sealedFor = internalQuery({
  args: { runnerId: v.string(), app: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { runnerId, app }) => {
    const row = await ctx.db.query('cloudHosts').first();
    return usable(row, runnerId) && row.app === app ? row.sealed : null;
  },
});

export const putKeys = internalMutation({
  args: { runnerId: v.string(), attempt: v.string(), was: v.string(), sealed: v.string(), keyExpiresAt: v.number(), sprites: v.optional(spritesRowV) },
  returns: v.null(),
  handler: async (ctx, { runnerId, attempt, was, sealed, keyExpiresAt, sprites }) => {
    const row = await ctx.db.query('cloudHosts').first();
    // Its keys are only ever changed in a turn, so while it's still this one's they're the ones it started from.
    if (!usable(row, runnerId) || row.sealed !== was || row.approval?.attempt !== attempt || row.approval.until <= Date.now()) throw conflict("Cloud changed while its new keys were being made, so they weren't kept. Try again.");
    await ctx.db.patch('cloudHosts', row._id, { sealed, keyExpiresAt, ...(sprites ? { sprites } : {}) });
    if (sprites) await ctx.scheduler.runAfter(0, internal.cloudTidy.wakeWaiting, { runnerId });
    return null;
  },
});

/** The key for its threads' own Sprites, for the cloud runner itself (runner/src/sprites-key.ts), on its own key alone. Null: it has none. One that has run out is given all the same, as that isn't having none: `expiresAt` says so. */
export const spritesKey = action({
  args: { key: v.string() },
  returns: v.union(v.null(), v.object({ token: v.string(), prefix: v.string(), expiresAt: v.number() })),
  handler: async (ctx, { key }): Promise<{ token: string; prefix: string; expiresAt: number } | null> => {
    await actionAuth(ctx, key, 'spritesKey');
    const row: { sealed: string; runnerId: string; prefix: string; expiresAt: number } | null = await ctx.runQuery(internal.cloudHost.spritesFor, { key });
    if (!row) return null;
    const token = (await open(row.sealed, row.runnerId)).sprites;
    return token ? { token, prefix: row.prefix, expiresAt: row.expiresAt } : null;
  },
});

export const spritesFor = internalQuery({
  args: { key: v.string() },
  returns: v.union(v.null(), v.object({ sealed: v.string(), runnerId: v.string(), prefix: v.string(), expiresAt: v.number() })),
  handler: async (ctx, { key }) => {
    const caller = await runnerAuth(ctx, key, 'spritesKey');
    const row = await ctx.db.query('cloudHosts').first();
    if (caller.owner || !row || row.keyId !== caller.keyId || !row.sprites) return null;
    // Not "it has none", which has its next thread share the machine: one being
    // set up asks again, and one on its way back may be about to be deleted, so
    // it starts nothing new.
    if (!usable(row) || row.hostState.kind === 'movingBack') throw conflict("Cloud can't have its Sprites key just now.");
    return { sealed: row.sealed, runnerId: row.runnerId, prefix: row.sprites.prefix, expiresAt: row.sprites.expiresAt };
  },
});

/** The Sprites its threads have now, by name, for the owner to be asked about before it's deleted. Null: it has no key for any. */
export const cloudSprites = action({
  args: { key: v.string(), runnerId: v.string() },
  returns: v.union(v.null(), v.object({ prefix: v.string(), names: v.array(v.string()) })),
  handler: async (ctx, { key, runnerId }): Promise<{ prefix: string; names: string[] } | null> => {
    await actionAuth(ctx, key, 'cloudSprites');
    const row: { sealed: string; prefix: string } | null = await ctx.runQuery(internal.cloudHost.spritesOf, { runnerId });
    if (!row) return null;
    const token = (await open(row.sealed, runnerId)).sprites;
    if (!token) return null;
    try {
      return { prefix: row.prefix, names: await spriteNames({ token, prefix: row.prefix }) };
    } catch (e) {
      throw new ConvexError({ kind: 'fly', message: e instanceof FlyRefusal ? e.message : "Couldn't reach Fly's Sprites." });
    }
  },
});

export const spritesOf = internalQuery({
  args: { runnerId: v.string() },
  returns: v.union(v.null(), v.object({ sealed: v.string(), prefix: v.string() })),
  handler: async (ctx, { runnerId }) => {
    const row = await ctx.db.query('cloudHosts').first();
    return usable(row, runnerId) && row.sprites ? { sealed: row.sealed, prefix: row.sprites.prefix } : null;
  },
});

// ------------------------------------------------------------ waking it

export const waking = internalQuery({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const place = await cloudPlace(ctx);
    if (!place || !await canWake(ctx, place)) return null;
    return { place, sealed: (await ctx.db.query('cloudHosts').first())!.sealed };
  },
});

/** The cloud runner to wake, with its Fly key: for cloudRunner.ts's actions alone. */
export async function openGrant(ctx: ActionCtx): Promise<CloudGrant | null> {
  const w = (await ctx.runQuery(internal.cloudHost.waking, {})) as { place: Omit<CloudGrant, 'token'>; sealed: string } | null;
  return w && { ...w.place, token: (await open(w.sealed, w.place.runnerId)).fly };
}
