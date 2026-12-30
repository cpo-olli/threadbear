// What a cloud runner's Sprites key may do, and whether one is that
// (docs/cloud-runner.md, "The Sprites key"). Checked where the key is made
// (sprites-mint.ts) and again by the backend before it keeps one
// (convex/cloudSprites.ts), so no imports.

export const SPRITES_API = 'https://api.sprites.dev/v1';
export const SPRITES_API_VERSION = '2026-12-01';
/** All a kept key may do, to Sprites under its prefix. */
export const SPRITE_ACTIONS = ['read', 'create', 'exec', 'fs', 'start', 'stop', 'destroy', 'checkpoint', 'fork'] as const;
/** The longest Fly allows, and as long as the app's key, so one approval renews both. */
export const KEY_SECONDS = 365 * 86_400;
export const DAY = 86_400_000;
/** How the backend asks Fly about a key before it keeps one (convex/cloudSprites.ts), and the longest that keeping new keys can take it. */
export const CHECKS = 2;
export const CHECK_MS = 10_000;
export const KEEP_MS = 60_000;

type Caveat = { type?: unknown; body?: unknown };

/**
 * Why a key isn't the one asked for, from what Fly says of it
 * (GET /v1/tokens/self). Nothing: it can do exactly what was asked, to those
 * names, for no longer than a year. Anything that isn't understood is a no.
 */
export function tooWide(self: Record<string, unknown>, prefix: string, now: number): string | undefined {
  if (self.format !== 'macaroon') return `it isn't one of Fly's narrowed keys: its format is ${shape(self.format, prefix)}`;
  if (self.max_child_ttl !== 0) return `it can make other keys: its max_child_ttl is ${shape(self.max_child_ttl, prefix)}`;
  const year = now + KEY_SECONDS * 1000;
  const ends = endOf(self.expires_at);
  if (ends === undefined || Number.isNaN(ends) || ends > year + DAY || ends < year - DAY) return `it doesn't run out in a year: it ends ${when(ends)}`;
  const limits = ` Its limits: ${shape(self.caveats, prefix)}`;
  const caveats = Array.isArray(self.caveats) ? (self.caveats as Caveat[]) : [];
  // Every limit counts, so what it can do is what all of them allow.
  let can: string[] | undefined;
  for (const c of caveats) {
    if (c?.type !== 'Sprites') continue;
    const on = (c.body as { sprites?: unknown } | null)?.sprites;
    const actions = on && typeof on === 'object' ? (on as Record<string, unknown>)['*'] : undefined;
    if (!Array.isArray(actions) || Object.keys(on as object).length !== 1) return `what it can do isn't clear.${limits}`;
    can = can ? can.filter((a) => actions.includes(a)) : actions.map(String);
  }
  if (!can) return `it can do anything.${limits}`;
  const more = can.filter((a) => !(SPRITE_ACTIONS as readonly string[]).includes(a));
  if (more.length) return `it can also ${more.map(word).join(', ')}`;
  const less = SPRITE_ACTIONS.filter((a) => !can.includes(a));
  if (less.length) return `it can't do all that was asked for (${less.join(', ')})`;
  if (!caveats.some((c) => c?.type === 'NamePrefix' && only(c.body) === prefix)) return `it isn't held to Cloud's own Sprites.${limits}`;
  return undefined;
}

// The one thing a limit says. How Fly names it isn't written down, so one that says more isn't guessed at.
function only(body: unknown): unknown {
  const said = body && typeof body === 'object' && !Array.isArray(body) ? Object.values(body) : [];
  return said.length === 1 ? said[0] : undefined;
}

/** When a key ends, from the date Fly gives: undefined is never, and NaN one that isn't clear. */
export function endOf(date: unknown): number | undefined {
  return date === null || date === undefined ? undefined : typeof date === 'string' ? Date.parse(date) : NaN;
}
/** That in words. */
export const when = (ends: number | undefined) => (ends === undefined ? 'never' : Number.isNaN(ends) ? "at a time that isn't clear" : `at ${new Date(ends).toISOString()}`);

// A name of Fly's, or that there's something else where one should be.
const word = (x: unknown) => (typeof x === 'string' && /^(?:\*|[A-Za-z][A-Za-z_-]{0,40})$/.test(x) ? x : '(not a name)');

/**
 * What Fly answered as names and kinds alone, never a value but for whether
 * it's the prefix that was asked for: enough to put the checks here right from.
 */
export function shape(x: unknown, prefix?: string, deep = 0): string {
  if (typeof x === 'string') return prefix === undefined || !x.startsWith(prefix) ? 'text' : x === prefix ? 'the names asked for' : `the names asked for and ${x.length - prefix.length} more`;
  if (x === null || typeof x !== 'object') return x === null ? 'null' : typeof x;
  if (deep > 6) return '…';
  const inside = (y: unknown) => shape(y, prefix, deep + 1);
  if (Array.isArray(x)) return `[${x.length} of ${[...new Set(x.slice(0, 30).map(inside))].join(', ')}]`;
  const { type, body, ...rest } = x as Record<string, unknown>;
  // One of its limits.
  if (type !== undefined && !Object.keys(rest).length) return word(type) + (body !== null && typeof body === 'object' ? '' : ' ') + inside(body);
  return `{${Object.entries(x).slice(0, 12).map(([k, y]) => `${word(k)}: ${inside(y)}`).join(', ')}}`;
}
