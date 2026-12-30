// A personal cloud runner's machine on Fly as its state machine holds it
// (cloudHostMachine.ts, docs/cloud-runner.md, docs/lifecycles.md): one
// member per state, each with only its own data.
import { v } from 'convex/values';

// One try at making the disk and machine, which asks Fly a few things of up
// to 20 seconds each (cloudFly.ts). One that's slower holds the next back
// (cloudHost.ts begin).
export const TRY_MS = 90_000;
// Tries go on for this long, then what was made is deleted.
export const CREATE_MS = 10 * 60_000;
// From the machine being made to its runner's first heartbeat: the first
// boot downloads the release, its packages and the CLIs.
export const HOST_BOOT_MS = 15 * 60_000;
// Deleting never gives up, as what's left is billed: from a try's length
// up to an hour apart.
export const REMOVE_MAX_MS = 60 * 60_000;
// A Sprite asked for as Cloud's machine went can be listed after it has: they're
// looked for again this long after, before the key for them is let go of.
export const SPRITES_LATE_MS = 5 * 60_000;
// Coming back from a move never gives up either, and Cloud can't be used until it has.
export const BACK_MAX_MS = 10 * 60_000;
// From an update being asked for to its runner's first heartbeat on the new
// release: it downloads the release and its packages, but has the CLIs.
export const UPDATE_MS = 10 * 60_000;
// It's paid for while it updates, and the Mac can have many releases a day.
export const UPDATE_EVERY_MS = 20 * 60 * 60_000;

// While it changes release a message for it waits: for the new one to come
// up, or for the last to be put back.
export const UPDATE_WAIT_MS = UPDATE_MS + 5 * 60_000;
// From a move being begun to its runner's first heartbeat in the new place:
// Fly copies the disk there, then it boots as after any sleep.
export const MOVE_MS = 20 * 60_000;
// The same for a move, with time to come back from one.
export const MOVE_WAIT_MS = MOVE_MS + 10 * 60_000;
// The disk it had before a move is kept this long, in case.
export const OLD_DISK_MS = 14 * 86_400_000;

/** How big its machine is: cloudFly.ts GUESTS has what each is on Fly. */
export const hostSizeV = v.union(v.literal('small'), v.literal('medium'), v.literal('large'));

export const hostStateV = v.union(
  // `retryAt`: when the next try starts if this one hasn't answered.
  v.object({ kind: v.literal('creating'), retryAt: v.number(), giveUpAt: v.number() }),
  v.object({ kind: v.literal('booting'), machineId: v.string(), giveUpAt: v.number() }),
  v.object({ kind: v.literal('ready'), machineId: v.string(), at: v.number() }),
  // It was asleep, and is being started on another release (`commit`). The
  // row's own commit is the last that worked, until this one checks in.
  // `started`: Fly said it started it.
  v.object({ kind: v.literal('updating'), machineId: v.string(), commit: v.string(), retryAt: v.number(), giveUpAt: v.number(), tries: v.number(), started: v.optional(v.boolean()) }),
  // That one (`commit`) isn't there: the row's own is being put back.
  // `blame`: it was started and never checked in, so it isn't tried again.
  // `asked`: Fly may have been asked for the old one, so nothing but its
  // being back ends this. `error`: why it isn't so far, for the owner.
  v.object({ kind: v.literal('reverting'), machineId: v.string(), commit: v.string(), retryAt: v.number(), tries: v.number(), blame: v.boolean(), asked: v.optional(v.boolean()), error: v.optional(v.string()) }),
  // It was asleep, and is being moved to region `to`. `machineId`: the one it
  // had. `volume`: that one's disk, by Fly's id, kept before the machine is
  // asked to go, so from then on there may be none. `disk`: the name for the
  // disk's copy, not chosen until Fly has said the machine is gone, so
  // nothing with that name was copied while the disk could still change.
  // `made`: the new machine, kept before it's started.
  v.object({ kind: v.literal('moving'), machineId: v.string(), to: v.string(), volume: v.optional(v.string()), disk: v.optional(v.string()), made: v.optional(v.string()), retryAt: v.number(), giveUpAt: v.number() }),
  // It didn't come up there (`why`), or the owner wants its older disk back:
  // whatever is on `disk` is deleted, and it's put on the row's own again
  // (`volume`, by Fly's id if that's known). Until it is, none is on.
  v.object({ kind: v.literal('movingBack'), machineId: v.string(), to: v.string(), volume: v.optional(v.string()), disk: v.optional(v.string()), why: v.optional(v.string()), retryAt: v.number(), tries: v.number(), error: v.optional(v.string()) }),
  // Its machine, disk and app are being deleted, whether the owner asked or
  // it never came up (`error`). `settledAt`: when no earlier try can still
  // be making something. `refused`: Fly won't take the app's key any more
  // (or, with the app gone, the key for its Sprites), so only the owner can
  // say it's gone. `appGone`: they've said the app is, or Fly has, which leaves
  // its Sprites. `goneAt`: when nothing was first left of either.
  v.object({ kind: v.literal('removing'), settledAt: v.number(), retryAt: v.number(), tries: v.number(), error: v.optional(v.string()), refused: v.optional(v.union(v.boolean(), v.literal('sprites'))), appGone: v.optional(v.boolean()), goneAt: v.optional(v.number()) }),
  // It never came up, and nothing of it is left on Fly.
  v.object({ kind: v.literal('failed'), error: v.string(), at: v.number() }),
  v.object({ kind: v.literal('removed'), at: v.number() }),
);
