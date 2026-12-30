// The Sprites key on the cloud machine (docs/cloud-runner.md, "The Sprites
// key"): asked of the backend on this runner's own key when it's needed, kept
// in memory for a minute, and never on the disk, where a thread's agent could
// read it.
import type { Clock } from './clock.ts';
import type { SpritesAccess, AskSpritesKey } from './sprites-access.ts';

// New keys can replace it at any time (cloud-runner.ts allow), and the one before then stops working.
const FRESH_MS = 60_000;
// The backend not answering for a while doesn't stop a thread that's at work.
const STALE_MS = 60 * 60_000;

/**
 * `ask`: cloudHost:spritesKey, or undefined from a backend that has none.
 * The answer: undefined when this Cloud has no key, so its threads share the
 * machine. They do on one that has run out too, which they say. It throws when the backend couldn't be asked, or wouldn't say, which
 * isn't that.
 */
export function spritesAccess(deps: { ask(): Promise<unknown> | undefined; clock: Clock }): AskSpritesKey {
  let had: { at: number; access: SpritesAccess | undefined } | undefined;
  let asking: Promise<SpritesAccess | undefined> | undefined;
  const live = (a: SpritesAccess | undefined) => (a && a.expiresAt <= deps.clock.now() ? { ...a, expired: true as const } : a);
  const ask = async () => {
    try {
      const access = accessFrom(await deps.ask());
      had = { at: deps.clock.now(), access };
      return live(access);
    } catch (e) {
      // It answered, and gives this Cloud none now: it's being deleted, or put back on its old disk.
      if (typeof (e as { data?: { kind?: unknown } } | null)?.data?.kind === 'string') had = undefined;
      if (had && deps.clock.now() - had.at < STALE_MS) return live(had.access);
      // Never the error itself, whose words aren't this file's to vouch for.
      // (The main Mac asks again on these: cloud-starts.ts AWAY.)
      throw new Error("Cloud couldn't reach your backend for its Sprites key. Try again in a minute.");
    } finally {
      asking = undefined;
    }
  };
  // One Fly turns down may have been renewed since: then the backend has another.
  return async (refused) => (had && deps.clock.now() - had.at < FRESH_MS && (refused === undefined || had.access?.token !== refused) ? live(had.access) : (asking ??= ask()));
}

function accessFrom(x: unknown): SpritesAccess | undefined {
  if (x === null || x === undefined) return undefined;
  const { token, prefix, expiresAt } = x as Partial<Record<keyof SpritesAccess, unknown>>;
  if (typeof token !== 'string' || !/^fm2_\S+$/.test(token) || typeof prefix !== 'string' || !/^tb-[0-9a-z]{8}-$/.test(prefix) || typeof expiresAt !== 'number') throw new Error('not a Sprites key');
  return { token, prefix, expiresAt };
}
