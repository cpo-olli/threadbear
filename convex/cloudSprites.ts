// The Sprites a cloud runner's threads have (docs/cloud-runner.md, "The
// Sprites key"): checking the key they're made with, listing them, and deleting them with it. Its key reaches
// only names with its prefix, and the prefix is checked here too. No Convex
// imports: cloudHost.ts's actions run these.
import { CHECK_MS, CHECKS, SPRITES_API, SPRITES_API_VERSION, tooWide } from '../runner/src/sprites-scope';
import { CALL_MS, FlyRefusal } from './cloudFly';

const PAGE = 100;
type SpritesGrant = { token: string; prefix: string };

async function ask(s: SpritesGrant, method: string, path: string, request: typeof fetch, ms = CALL_MS): Promise<unknown> {
  const r = await request(SPRITES_API + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(ms),
    headers: { Authorization: 'Bearer ' + s.token, 'Sprites-Api-Version': SPRITES_API_VERSION },
  });
  if (r.status === 404) return null;
  // Its own words can quote what it was sent.
  if (r.status === 401 || r.status === 403) throw new FlyRefusal("Fly no longer accepts the key for Cloud's Sprites.", { key: true });
  if (!r.ok) throw new FlyRefusal(`Fly's Sprites answered ${r.status}.`, { passing: true });
  return r.status === 204 ? {} : await r.json().catch(() => null);
}

async function page(s: SpritesGrant, request: typeof fetch, from?: string): Promise<{ names: string[]; next?: string }> {
  const q = new URLSearchParams({ prefix: s.prefix, max_results: String(PAGE), ...(from ? { continuation_token: from } : {}) });
  const got = (await ask(s, 'GET', `/sprites?${q}`, request)) as { sprites?: { name?: unknown }[]; has_more?: unknown; next_continuation_token?: unknown } | null;
  // Not an empty list: nothing is taken as gone on an answer like that.
  if (!Array.isArray(got?.sprites)) throw new FlyRefusal("Fly's Sprites gave no list.", { passing: true });
  return {
    names: got.sprites.map((x) => String(x?.name)).filter((n) => n.startsWith(s.prefix)),
    ...(got.has_more === true && typeof got.next_continuation_token === 'string' ? { next: got.next_continuation_token } : {}),
  };
}

/**
 * Whether a key is the narrow one, by what Fly says of it, asked with the key
 * itself: whoever sent it could have said anything. Until when it works, or
 * why it isn't to be kept.
 */
export async function checkSpritesKey(s: SpritesGrant, request: typeof fetch = fetch): Promise<{ expiresAt: number } | { problem: string }> {
  for (let n = 0; n < CHECKS; n++) {
    try {
      const self = (await ask(s, 'GET', '/tokens/self', request, CHECK_MS)) as Record<string, unknown> | null;
      if (!self) continue;
      const why = tooWide(self, s.prefix, Date.now());
      return why ? { problem: `The Sprites key isn't a narrow one (${why}), so it wasn't kept.` } : { expiresAt: Date.parse(String(self.expires_at)) };
    } catch (e) {
      if (e instanceof FlyRefusal && e.key) return { problem: "Fly doesn't take the Sprites key that was made, so it wasn't kept." };
    }
  }
  return { problem: "Fly couldn't be asked about the Sprites key, so it wasn't kept. Allow it again in a few minutes." };
}

/** Their names, up to `max`. */
export async function spriteNames(s: SpritesGrant, max = 500, request: typeof fetch = fetch): Promise<string[]> {
  const names: string[] = [];
  for (let next: string | undefined, first = true; (first || next) && names.length < max; first = false) {
    const p = await page(s, request, next);
    names.push(...p.names);
    next = p.next;
  }
  return names.slice(0, max);
}

/** Deletes a page of them. True once none is listed. */
export async function dropSprites(s: SpritesGrant, request: typeof fetch = fetch): Promise<boolean> {
  const { names, next } = await page(s, request);
  await Promise.all(names.map((n) => ask(s, 'DELETE', `/sprites/${encodeURIComponent(n)}`, request)));
  return !names.length && !next;
}
