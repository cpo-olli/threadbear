// A personal cloud runner's machine on Fly as a state machine
// (docs/cloud-runner.md, docs/lifecycles.md): made once, woken for each
// message after that (cloudRunner.ts), put on newer releases and moved to
// another region while it's asleep, and deleted. Whatever goes wrong
// before its runner checks in ends in `removing`, so a setup that failed
// never leaves a machine or disk being billed.
//
// Each step on Fly is an action (cloudHost.ts) that looks at what's there
// before it does anything, so one run twice changes nothing. The owner's
// calls carry the owner key in their args, and cloudHost.ts checks it
// before it sends.
import { defineMachine } from '@convex-dev/state-machines';
import { v } from 'convex/values';
import { appSchema } from './schema';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { sha256 } from './lib';
import { BACK_MAX_MS, CREATE_MS, HOST_BOOT_MS, MOVE_MS, OLD_DISK_MS, REMOVE_MAX_MS, SPRITES_LATE_MS, TRY_MS, UPDATE_MS } from './cloudHostStates';

// Its key stops working at once. A try at making it that's still out there
// (or was late to start) is over by `settledAt`. The first look at Fly is now, and it's
// looked at again until nothing's left and nothing could still be made.
async function remove(ctx: MutationCtx, row: { _id: Id<'cloudHosts'>; runnerId: string; keyId: Id<'runnerKeys'> }, settledAt: number, error?: string) {
  await ctx.scheduler.runAfter(0, internal.cloudHost.dropKey, { runnerId: row.runnerId, keyId: row.keyId });
  await ctx.scheduler.runAfter(0, internal.cloudHost.destroy, { hostId: row._id });
  return { kind: 'removing' as const, settledAt, retryAt: Date.now() + TRY_MS, tries: 0, ...(error ? { error } : {}) };
}

// Where a move leaves a disk it isn't using: `until` it's deleted (cloudHost.ts tidy).
const leaving = (row: Doc<'cloudHosts'>, disk: string, region: string, until: number, used: { used?: true; volume?: string } = {}) => [...(row.left ?? []).filter((l) => l.disk !== disk), { disk, region, until, ...used }];

// A move makes disks from its start until it has arrived or given up on that
// place, and no others are its to delete (cloudFly.ts tidyOnFly).
const movesFrom = (row: Doc<'cloudHosts'>) => [...(row.moves ?? []).slice(-9), { from: Date.now() }];
const movesOver = (row: Doc<'cloudHosts'>) => (row.moves ? { moves: row.moves.map((m) => ({ ...m, to: m.to ?? Date.now() })) } : {});

// In use where it was. What the move made goes, and `error` is kept for the
// owner. Without one it's tried again another time.
async function stayed(ctx: MutationCtx, row: Doc<'cloudHosts'>, state: { machineId: string; to: string; disk?: string }, error?: string) {
  const had = !state.disk || row.left?.some((l) => l.disk === state.disk);
  await ctx.db.patch('cloudHosts', row._id, { ...movesOver(row), ...(error ? { move: { to: state.to, error } } : {}), ...(had ? {} : { left: leaving(row, state.disk!, state.to, Date.now()) }) });
  await ctx.scheduler.runAfter(0, internal.cloudHost.tidy, {});
  return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
}

// To the next step of a move, which looks up where it's got to.
async function step<S extends { retryAt: number }>(ctx: MutationCtx, id: Id<'cloudHosts'>, state: S): Promise<S> {
  await ctx.scheduler.runAfter(0, internal.cloudHost.moveStep, { hostId: id });
  return { ...state, retryAt: Date.now() + TRY_MS };
}

type Moving = Extract<Doc<'cloudHosts'>['hostState'], { kind: 'moving' }>;
async function goBack(ctx: MutationCtx, row: Doc<'cloudHosts'>, { machineId, to, volume, disk }: Moving, why: string) {
  await ctx.db.patch('cloudHosts', row._id, movesOver(row));
  return step(ctx, row._id, { kind: 'movingBack' as const, machineId, to, volume, ...(disk ? { disk } : {}), why, retryAt: 0, tries: 0 });
}

const backOff = (tries: number) => Math.min(TRY_MS * 2 ** Math.min(tries, 10), REMOVE_MAX_MS);

export const cloudHost = defineMachine(
  appSchema,
  {
    name: 'cloudHost',
    table: 'cloudHosts',
    field: 'hostState',
    description: "The owner's cloud runner: one machine and disk in a Fly app of its own, made from the app, woken for messages, and deleted when the owner says or when it never came up.",
    callers: {
      owner: "Only the main Mac's runner makes, moves or deletes it.",
      runner: "Only the runner on the machine, on the key it traded its boot token for, says it's up.",
    },
    events: {
      owner: { CREATE: {}, REMOVE: {}, FORGET: {}, MOVE_ANYWAY: { region: v.string() } },
      runner: { READY: {}, BACK: {}, ARRIVED: {} },
      server: { CREATED: { machineId: v.string() }, FAILED: { error: v.string() }, GONE: {}, REFUSED: {}, UPDATE: { commit: v.string() }, AWAKE: {}, STARTED: {}, ASKING: {}, REVERTED: {}, STUCK: { error: v.string() }, MOVE: { region: v.string() }, ASLEEP: { volume: v.string() }, CLEARED: {}, MADE: { machineId: v.string() }, RETURNED: { machineId: v.string() }, USE_OLD_DISK: { disk: v.string() }, SPRITES_REFUSED: {}, APP_GONE: {} },
    },
    guards: {
      timeLeft: 'It has been tried for less than ten minutes.',
      notAskedYet: 'Fly has not been asked for the old release yet. From then on it can be on its way back whatever Fly answered.',
      notClearedYet: 'Fly has not been asked to delete its machine, which is as it was.',
      itIsMade: 'The new machine is made, so the old one has gone, and nothing else can be what is checking in.',
      stuckOnItsDisk: "Fly has said it can't be put back, and which disk it has is known.",
      isKept: 'A move left that disk, and it is not due to be deleted yet.',
      settled: 'No earlier try at making it can still be under way, nor one at making a Sprite, if it had any: nothing was left a few minutes ago either.',
      mayMakeSprites: 'It had a key for Sprites, and this is the first look that finds nothing left.',
      outOfReach: "Fly doesn't take the key for all that's left (the app when it has no Sprites, or its Sprites once the app has gone), or this is a copy of another deployment's data, so it can't be deleted from here.",
      appOutOfReach: "Fly doesn't take the app's key any more, but its Sprites may still be there.",
      appWasThere: "It has checked in from there, or no try at making it can still be under way: an app Fly doesn't know yet isn't one that has gone.",
      neverCameUp: 'It is being deleted because it never came up, not because the owner asked.',
    },
    states: {
      start: { on: { CREATE: { to: 'creating', effect: 'create', description: 'The owner has connected Fly and said who pays: its disk and machine are asked for.' } } },
      creating: {
        description: 'Fly is being asked for its disk and machine.',
        timers: { RETRY: { at: 'retryAt', description: "This try has had long enough, and hasn't said the machine is made." } },
        on: {
          CREATED: { to: 'booting', effect: 'created', description: 'The machine is made and is starting.' },
          FAILED: { to: 'removing', effect: 'failed', description: "Fly said no in a way that trying again won't change." },
          RETRY: [
            { guard: 'timeLeft', effect: 'createAgain', description: 'Another try, which finds whatever the last one made.' },
            { to: 'removing', effect: 'createTimeout', description: 'Ten minutes of trying: whatever was made is deleted.' },
          ],
          REMOVE: { to: 'removing', effect: 'cancel', description: 'The owner cancels: whatever was made is deleted.' },
        },
      },
      booting: {
        description: 'The machine is on, installing the runner and the CLIs. It checks in once they are there.',
        timers: { BOOT_TIMEOUT: { at: 'giveUpAt', description: "Fifteen minutes, and its runner hasn't checked in." } },
        on: {
          READY: { to: 'ready', effect: 'ready', description: "Its runner's first heartbeat. Its boot token stops working." },
          BOOT_TIMEOUT: { to: 'removing', effect: 'bootTimeout', description: 'It never came up, so it is deleted rather than left on.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner cancels.' },
        },
      },
      ready: {
        description: 'In use: asleep when idle, and woken by a message (cloudRunner.ts).',
        on: {
          UPDATE: { to: 'updating', effect: 'update', description: 'It is asleep with nothing waiting for it, and the main Mac runs another release: it is started on that one.' },
          MOVE: { to: 'moving', effect: 'move', description: 'The owner wants it in another region, and it is asleep with nothing waiting for it.' },
          USE_OLD_DISK: { to: 'movingBack', guard: 'isKept', effect: 'useOldDisk', description: 'By hand, when its disk in the new place turned out bad: the one it had before is the one in use, and the bad one is kept two weeks.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it, with everything on its disk.' },
        },
      },
      moving: {
        description: 'Its machine is deleted, then its disk is copied to another region and a machine made and started on that. Nothing can write to the disk once its machine has gone, so the copy has everything. Messages for it wait.',
        timers: { RETRY: { at: 'retryAt', description: "It hasn't checked in from there yet." } },
        on: {
          ASLEEP: { effect: 'asleep', description: 'Fly says its machine is off. Which disk it has is kept, and then the machine is asked to go.' },
          CLEARED: { effect: 'cleared', description: 'Fly lists that machine no more, and its disk is still there. Only now is the name chosen for the copy.' },
          MADE: { effect: 'made', description: 'The new machine is there, on the copy, not started. Which one it is is kept, and then it is started.' },
          ARRIVED: { to: 'ready', guard: 'itIsMade', effect: 'arrived', description: 'Its runner checks in, which only the new machine can: that is the one in use now. The old disk is deleted two weeks later.' },
          AWAKE: { to: 'ready', effect: 'putOff', description: 'Fly says its machine is on after all, so nothing was changed. It is moved another time.' },
          FAILED: [
            { to: 'ready', guard: 'notClearedYet', effect: 'moveFailed', description: "Fly said no in a way that trying again won't change. It stays where it was, and the owner is told why." },
            { to: 'movingBack', effect: 'moveRefused', description: 'Fly said no once its machine may have gone: one is made on the old disk.' },
          ],
          RETRY: [
            { guard: 'timeLeft', effect: 'moveAgain', description: 'Fly is looked at again, and what is left to do is done.' },
            { to: 'ready', guard: 'notClearedYet', effect: 'moveTimeout', description: 'Twenty minutes, and Fly never answered. It stays where it was.' },
            { to: 'movingBack', effect: 'neverArrived', description: 'Twenty minutes, and the new one never checked in.' },
          ],
          REMOVE: { to: 'removing', effect: 'removeMoving', description: 'The owner deletes it, with both disks.' },
        },
      },
      movingBack: {
        description: 'Whatever is on the disk it is not to use is deleted, then it is put on its own disk again where that is, on the machine it had or one made the same.',
        timers: { RETRY: { at: 'retryAt', description: "Fly hasn't said it's back." } },
        on: {
          RETURNED: { to: 'ready', effect: 'returned', description: 'Its machine is there on its own disk, asleep, and no other is left.' },
          STUCK: { effect: 'stuck', description: "Fly won't delete the one or make the other. The owner is told why, messages fail with that, and it goes on being tried. Its disk stays as it is." },
          RETRY: { effect: 'goBackAgain', description: 'Fly is asked again, up to ten minutes apart, for as long as it takes.' },
          MOVE_ANYWAY: { to: 'moving', guard: 'stuckOnItsDisk', effect: 'moveAnyway', description: "The owner would rather have it moved than wait for room where its disk is. The disk is copied again: what the first move made isn't used." },
          REMOVE: { to: 'removing', effect: 'removeMoving', description: 'The owner deletes it, with both disks.' },
        },
      },
      updating: {
        description: 'Being started on another release, which it downloads as it boots. Messages for it wait.',
        timers: { RETRY: { at: 'retryAt', description: "It hasn't checked in on that release yet." } },
        on: {
          READY: { to: 'ready', effect: 'updated', description: 'Its first heartbeat on the new release, which is now the one to go back to.' },
          AWAKE: { to: 'ready', effect: 'leftAlone', description: "Fly says it's on after all, so nothing was changed. It's updated another time." },
          STARTED: { effect: 'started', description: 'Fly has started it on that release. If it never checks in now, the release is why.' },
          FAILED: { to: 'reverting', effect: 'notItsFault', description: "Fly said no (its key, the money) in a way that trying again won't change. That says nothing of the release." },
          RETRY: [
            { guard: 'timeLeft', effect: 'updateAgain', description: 'Fly is looked at again, and started if it stopped.' },
            { to: 'reverting', effect: 'revert', description: 'Ten minutes, and the new release never checked in.' },
          ],
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it.' },
        },
      },
      reverting: {
        description: "The new release never came up: the last one that worked, still on its disk, is being put back. A release that was started and never checked in isn't tried again. No runner on it takes a message meanwhile.",
        timers: { RETRY: { at: 'retryAt', description: "Fly hasn't said the old release is back." } },
        on: {
          REVERTED: { to: 'ready', effect: 'reverted', description: 'Asleep on the release it had, and woken by the next message as before.' },
          READY: { to: 'ready', guard: 'notAskedYet', effect: 'updated', description: 'The new release came up late, before Fly was asked for the old one, so it is kept.' },
          ASKING: { effect: 'asking', description: 'Fly is about to be asked for the old release. From here this goes on until that one is back.' },
          BACK: { to: 'ready', effect: 'reverted', description: 'A heartbeat from a runner that says it is on the old release, however it was started: there is nothing to put back.' },
          STUCK: { effect: 'stuck', description: "Fly won't let it be put back. The owner is told why, messages fail with that, and it goes on being tried." },
          RETRY: { effect: 'revertAgain', description: 'Fly is asked again, up to an hour apart.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it.' },
        },
      },
      removing: {
        description: 'Its key is dead, and its machine, disk and app are being deleted. This goes on until Fly says they are gone.',
        timers: { RETRY: { at: 'retryAt', description: "Fly hasn't said it's all gone." } },
        on: {
          GONE: [
            { to: 'failed', guard: 'neverCameUp', effect: 'gone', description: 'Nothing is left on Fly. What went wrong is kept for the owner.' },
            { to: 'removed', guard: 'settled', effect: 'removed', description: 'Nothing is left on Fly, and the row goes in this step.' },
            { guard: 'mayMakeSprites', effect: 'goneOnce', description: 'Nothing is left, but a Sprite that was being made as its machine went may not be listed yet: they are looked for again a few minutes later.' },
          ],
          APP_GONE: { guard: 'appWasThere', effect: 'appHasGone', description: "Fly says the app has gone, whatever comes of its Sprites. Its key isn't used again, as it can stop working then." },
          SPRITES_REFUSED: { effect: 'spritesRefused', description: "Its machine, disk and app have gone, but its Sprites can't be deleted with the key for them: the owner is asked to delete those on fly.io. It goes on being tried." },
          REFUSED: { effect: 'refused', description: "Fly turned the app's key down: the owner is asked to delete the app on fly.io. Its Sprites are deleted all the same. It goes on being tried." },
          RETRY: { effect: 'removeAgain', description: 'Fly is asked again.' },
          FORGET: [
            { to: 'removed', guard: 'outOfReach', effect: 'removed', description: 'The owner says they have deleted what was left on fly.io themselves, or a copy of the data lets go of it.' },
            { guard: 'appOutOfReach', effect: 'appGone', description: 'The owner says they have deleted the app on fly.io themselves. Its Sprites are not in the app, so it is not let go of until Fly says they have gone too.' },
          ],
        },
      },
      failed: {
        description: "It never came up, and nothing of it is on Fly. The owner can see why, and set one up again.",
        on: { REMOVE: { to: 'removed', effect: 'removed', description: 'The owner puts it away, or sets up another.' } },
      },
      removed: { description: 'Gone: the row is deleted in the step that put it here.' },
    },
  },
  {
    callers: { owner: () => true, runner: () => true },
    guards: {
      timeLeft: (_ctx, { state }) => state.giveUpAt > Date.now(),
      notAskedYet: (_ctx, { state }) => state.asked !== true,
      notClearedYet: (_ctx, { state }) => state.volume === undefined,
      itIsMade: (_ctx, { state }) => state.made !== undefined,
      stuckOnItsDisk: (_ctx, { state }) => state.error !== undefined && state.volume !== undefined,
      isKept: (_ctx, { row, event }) => (row.left ?? []).some((l) => l.disk === event.disk && l.until > Date.now()),
      settled: (_ctx, { row, state }) => state.settledAt <= Date.now() && (!row.sprites || (state.goneAt !== undefined && state.goneAt + SPRITES_LATE_MS <= Date.now())),
      mayMakeSprites: (_ctx, { row, state }) => row.sprites !== undefined && state.error === undefined && state.goneAt === undefined,
      outOfReach: (_ctx, { row, state }) => state.refused === 'sprites' || (state.refused === true && (!row.sprites || state.error !== undefined)) || row.url !== process.env.CONVEX_CLOUD_URL,
      appOutOfReach: (_ctx, { state }) => state.refused === true,
      appWasThere: (_ctx, { row, state }) => row.bootTokenHash === '' || state.settledAt <= Date.now(),
      neverCameUp: (_ctx, { state }) => state.error !== undefined && state.settledAt <= Date.now(),
    },
    effects: {
      // cloudHost.ts add schedules the first try, as the row has no id yet.
      create: async () => ({ kind: 'creating' as const, retryAt: Date.now() + TRY_MS, giveUpAt: Date.now() + CREATE_MS }),
      createAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.provision, { hostId: id });
        return { ...state, retryAt: Date.now() + TRY_MS };
      },
      created: async (_ctx, { event }) => ({ kind: 'booting' as const, machineId: event.machineId, giveUpAt: Date.now() + HOST_BOOT_MS }),
      failed: async (ctx, { row, state, event }) => remove(ctx as unknown as MutationCtx, row, state.retryAt + TRY_MS, event.error),
      createTimeout: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now() + TRY_MS, "Fly couldn't make the machine. Try again in a while."),
      cancel: async (ctx, { row, state }) => remove(ctx as unknown as MutationCtx, row, state.retryAt + TRY_MS),
      ready: async (ctx, { id, state }) => {
        await ctx.db.patch('cloudHosts', id, { bootTokenHash: '' });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      bootTimeout: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now(), "The machine started, but its runner didn't check in within 15 minutes."),
      remove: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now()),
      // `triedAt` before anything is asked of Fly, so one that goes wrong isn't begun again at once.
      update: async (ctx, { id, row, state, event }) => {
        await ctx.db.patch('cloudHosts', id, { release: { ...row.release, triedAt: Date.now() } });
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: false, commit: event.commit });
        return { kind: 'updating' as const, machineId: state.machineId, commit: event.commit, retryAt: Date.now() + TRY_MS, giveUpAt: Date.now() + UPDATE_MS, tries: 0 };
      },
      updateAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: false, commit: state.commit });
        return { ...state, tries: state.tries + 1, retryAt: Date.now() + TRY_MS };
      },
      updated: async (ctx, { id, row, state }) => {
        const { failed: _failed, ...release } = row.release ?? {};
        await ctx.db.patch('cloudHosts', id, { commit: state.commit, release });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      leftAlone: async (ctx, { id, row, state }) => {
        const { triedAt: _triedAt, ...release } = row.release ?? {};
        await ctx.db.patch('cloudHosts', id, { release });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      revert: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        return { kind: 'reverting' as const, machineId: state.machineId, commit: state.commit, retryAt: Date.now() + TRY_MS, tries: 0, blame: state.started === true };
      },
      notItsFault: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        return { kind: 'reverting' as const, machineId: state.machineId, commit: state.commit, retryAt: Date.now() + TRY_MS, tries: 0, blame: false };
      },
      started: async (_ctx, { state }) => ({ ...state, started: true }),
      asking: async (_ctx, { state }) => ({ ...state, asked: true }),
      stuck: async (_ctx, { state, event }) => ({ ...state, error: event.error }),
      revertAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        // Fly not answering for minutes is as much a reason as its saying no.
        const error = state.error ?? (state.tries >= 2 ? "Fly isn't answering, so Cloud couldn't be put back on the release that worked. It goes on trying." : undefined);
        return { ...state, ...(error ? { error } : {}), tries: state.tries + 1, retryAt: Date.now() + backOff(state.tries) };
      },
      reverted: async (ctx, { id, row, state }) => {
        if (state.blame) await ctx.db.patch('cloudHosts', id, { release: { ...row.release, failed: state.commit } });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      move: async (ctx, { id, row, state, event }) => {
        await ctx.db.patch('cloudHosts', id, { moves: movesFrom(row as Doc<'cloudHosts'>) });
        return step(ctx as unknown as MutationCtx, id, { kind: 'moving' as const, machineId: state.machineId, to: event.region, retryAt: 0, giveUpAt: Date.now() + MOVE_MS });
      },
      moveAnyway: async (ctx, { id, row, state, event }) => {
        await ctx.db.patch('cloudHosts', id, { moves: movesFrom(row as Doc<'cloudHosts'>), ...(state.disk ? { left: leaving(row as Doc<'cloudHosts'>, state.disk, state.to, Date.now()) } : {}) });
        return step(ctx as unknown as MutationCtx, id, { kind: 'moving' as const, machineId: state.machineId, to: event.region, volume: state.volume!, retryAt: 0, giveUpAt: Date.now() + MOVE_MS });
      },
      moveAgain: async (ctx, { id, state }) => step(ctx as unknown as MutationCtx, id, state),
      asleep: async (ctx, { id, state, event }) => step(ctx as unknown as MutationCtx, id, { ...state, volume: event.volume }),
      // A name nothing on Fly has: one from before now would say nothing of when it was copied.
      cleared: async (ctx, { id, row, state }) => step(ctx as unknown as MutationCtx, id, { ...state, disk: 'tb_' + (await sha256(JSON.stringify([row.disk, state.to, Date.now()]))).slice(0, 20) }),
      made: async (ctx, { id, state, event }) => step(ctx as unknown as MutationCtx, id, { ...state, made: event.machineId }),
      arrived: async (ctx, { id, row, state }) => {
        await ctx.db.patch('cloudHosts', id, { ...movesOver(row as Doc<'cloudHosts'>), region: state.to, disk: state.disk!, move: undefined, left: leaving(row as Doc<'cloudHosts'>, row.disk, row.region, Date.now() + OLD_DISK_MS, { used: true, ...(state.volume ? { volume: state.volume } : {}) }) });
        return { kind: 'ready' as const, machineId: state.made!, at: Date.now() };
      },
      putOff: async (ctx, { row, state }) => stayed(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, state),
      moveFailed: async (ctx, { row, state, event }) => stayed(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, state, event.error),
      moveTimeout: async (ctx, { row, state }) => stayed(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, state, "Fly couldn't move it in 20 minutes."),
      moveRefused: async (ctx, { row, state, event }) => goBack(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, state, event.error),
      neverArrived: async (ctx, { row, state }) => goBack(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, state, "It didn't come up there within 20 minutes."),
      useOldDisk: async (ctx, { id, row, state, event }) => {
        const old = row.left!.find((l) => l.disk === event.disk)!;
        await ctx.db.patch('cloudHosts', id, { disk: old.disk, region: old.region, move: undefined, left: leaving(row as Doc<'cloudHosts'>, row.disk, row.region, Date.now() + OLD_DISK_MS, { used: true }).filter((l) => l.disk !== old.disk) });
        return step(ctx as unknown as MutationCtx, id, { kind: 'movingBack' as const, machineId: state.machineId, to: row.region, disk: row.disk, retryAt: 0, tries: 0 });
      },
      goBackAgain: async (ctx, { id, state }) => {
        const error = state.error ?? (state.tries >= 2 ? "Fly hasn't put Cloud back where it was yet, so it can't start. Its disk is safe, and this goes on trying." : undefined);
        return { ...await step(ctx as unknown as MutationCtx, id, state), ...(error ? { error } : {}), tries: state.tries + 1, retryAt: Date.now() + Math.min(backOff(state.tries), BACK_MAX_MS) };
      },
      returned: async (ctx, { row, state, event }) => stayed(ctx as unknown as MutationCtx, row as Doc<'cloudHosts'>, { ...state, machineId: event.machineId }, state.why),
      // Both disks go (cloudHost.ts begin).
      removeMoving: async (ctx, { id, row, state }) => {
        if (state.disk) await ctx.db.patch('cloudHosts', id, { left: leaving(row as Doc<'cloudHosts'>, state.disk, state.to, Date.now()) });
        return remove(ctx as unknown as MutationCtx, row, Date.now() + 2 * TRY_MS);
      },
      spritesRefused: async (_ctx, { state }) => ({ ...state, refused: 'sprites' as const }),
      refused: async (_ctx, { state }) => ({ ...state, refused: true }),
      appGone: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.destroy, { hostId: id });
        return { ...state, refused: false, appGone: true, tries: 0, retryAt: Date.now() + TRY_MS };
      },
      appHasGone: async (_ctx, { state }) => ({ ...state, appGone: true }),
      goneOnce: async (_ctx, { state }) => ({ ...state, goneAt: Date.now(), tries: 0, retryAt: Date.now() + SPRITES_LATE_MS }),
      removeAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.destroy, { hostId: id });
        return { ...state, tries: state.tries + 1, retryAt: Date.now() + backOff(state.tries) };
      },
      gone: async (ctx, { id, state }) => {
        // Nothing left for the key to reach.
        await ctx.db.patch('cloudHosts', id, { sealed: '', bootTokenHash: '' });
        return { kind: 'failed' as const, error: state.error ?? '', at: Date.now() };
      },
      removed: async () => ({ kind: 'removed' as const, at: Date.now() }),
    },
  },
);
