// The key a cloud runner makes its threads' Sprites with (docs/cloud-runner.md,
// "The Sprites key"), made in the same Fly approval as its app's key
// (fly-connect.ts).
//
// Fly gives a login only a key for everything in the organization, so one of
// those is made first (the root), and the key that's kept from it: only
// Sprites whose names start with this Cloud's prefix, only what SPRITE_ACTIONS
// says, for a year, and no keys of its own (sprites-scope.ts). Ending the root
// by its id ends the kept key too, so it stays listed on fly.io under a name
// that says what it is, and its value is forgotten here once `settle` has run.
// The kept key can end nothing: that takes a sign-in.
//
// An answer from Fly can be lost after it made a key, so nothing is taken as
// ended until Fly turns the key itself down or stops listing it, and whatever
// an approval left is ended by the next, once that has one of its own stored.
//
// No key is ever in an error, and Fly's own words aren't either: what it
// answered is said by its dates and shapes (sprites-scope.ts).
import crypto from 'node:crypto';
import type { SpritesAccess } from './sprites-access.ts';
import { DAY, endOf, KEY_SECONDS, SPRITE_ACTIONS, SPRITES_API, SPRITES_API_VERSION, shape, tooWide, when } from './sprites-scope.ts';

/** `org`: the organization as fly.io's addresses have it. `root`: the id of the key it was made from, which is no secret. */
export type SpritesKey = SpritesAccess & { org: string; root: string };
/**
 * Said once it's known whether it was stored. If it was, `kept` asks whether
 * it's still the one Cloud has, just before every key made for this Cloud
 * before it is ended: nothing is, if it isn't or that can't be told. Without
 * `kept`, this one is ended. What Fly still has that it shouldn't, and where to
 * remove it, or nothing.
 */
export type Settle = (kept?: () => Promise<boolean>) => Promise<string | undefined>;
/** `left`: what Fly may have made on the way that this isn't, known whether or not it's stored. `settle` says it too. */
export type MintedSpritesKey = { key: SpritesKey; left?: string; settle: Settle };

/** `why`: what went wrong alone. `left`: what Fly still has because of it, for someone who has stopped asking about the rest. */
export class LeftOnFly extends Error {
  left?: string;
  why: string;
  constructor(why: string, left?: string) {
    super(left ? `${why} ${left}` : why);
    this.why = why;
    if (left) this.left = left;
  }
}

export type SpritesOrg = { slug: string; name: string };

/** Every name of this Cloud's Sprites starts with it: from its runner id, cloud-<8 hex>. */
export function spritesPrefix(runnerId: string): string | undefined {
  const id = /^cloud-([0-9a-f]{8})$/.exec(runnerId)?.[1];
  return id && `tb-${id}-`;
}

// What a root is listed as on fly.io. `slot` is this Mac's one Cloud in that
// organization, whatever prefix it has had, and the end tells two apart.
const rootName = (prefix: string, slot: string) => `Threadbear Cloud ${prefix} (${slot}-${crypto.randomBytes(4).toString('hex')})`;
const isRootOf = (slot: string, name: unknown) => typeof name === 'string' && /^Threadbear Cloud tb-[0-9a-z]{8}- \(([0-9a-f]+)-[0-9a-f]{8}\)$/.exec(name)?.[1] === slot;
const listed = (names: string[]) => names.map((n) => `“${n}”`).join(' and ');

/** Only the parts of a Fly login that other parts of Fly take: an older token in the same login gets the whole of it turned down. */
export function macaroonsOf(token: string): string | undefined {
  const parts = token.replace(/^(?:FlyV1|Bearer)\s+/i, '').split(',').map((p) => p.trim()).filter((p) => /^fm(?:1r|1a|2)_\S+$/.test(p));
  return parts.length ? parts.join(',') : undefined;
}

type Answer = { status: number; json: Record<string, unknown> };
type Ask = (token: string, method: string, path: string, body?: object) => Promise<Answer>;

function asking(request: typeof fetch): Ask {
  return async (token, method, path, body) => {
    let r: Response;
    try {
      r = await request(SPRITES_API + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: token, 'Content-Type': 'application/json', 'Sprites-Api-Version': SPRITES_API_VERSION },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new Error("Couldn't reach Fly's Sprites. Check your connection and try again.");
    }
    const json = r.status === 204 ? null : await r.json().catch(() => null);
    return { status: r.status, json: (json && typeof json === 'object' ? json : {}) as Record<string, unknown> };
  };
}

// By its own short name for why, if it gave one, or its shape if it wasn't a no.
const answered = ({ status, json }: Answer) => {
  const why = reasons(json);
  return new Error(status < 300 ? `Fly's Sprites gave an answer that isn't understood: ${shape(json)}.` : `Fly's Sprites answered ${status}${why.length ? ` (${why.join(', ')})` : ''}. Try again in a minute.`);
};
const sprites2 = (org: SpritesOrg) => new Error(`Sprites 2 isn't turned on for ${org.name} on Fly. Someone who runs that organization can turn it on in its Settings on fly.io.`);

/**
 * Makes it, checks it and gives it back. `logins`: what to show Sprites as the
 * Fly login, best first (fly-connect.ts). A key that isn't right is ended
 * before this throws, in words for the person setting it up. No other is
 * touched until it's stored: the one Cloud has now is among them.
 */
export async function mintSpritesKey(o: { logins: string[]; org: SpritesOrg; prefix: string; slot: string; now(): number; fetch?: typeof fetch; pauseMs?: number }): Promise<MintedSpritesKey> {
  const ask = asking(o.fetch ?? fetch);
  const at = `/organizations/${encodeURIComponent(o.org.slug)}`;
  const remove = (names: string[]) => `remove ${listed(names)} in ${o.org.name}'s Sprites tokens on fly.io.`;
  const mayHave = (names: string[]) => (names.length ? `Fly may still have made ${names.length > 1 ? "keys for it: if they're" : "a key for it: if it's"} there, ${remove(names)}` : undefined);
  const more = [...o.logins];
  let login = more.shift();
  if (!login) throw new Error("Fly's sign-in can't be used for Sprites.");
  const no = (a: Answer) => [401, 403, 404].includes(a.status);

  // Asked for straight away, as flyctl does. Fly's answer about the
  // organization has a sprites_enabled, but for one with Sprites 2 on it
  // didn't say true to a sign-in (30 Dec 2026), so it isn't gone by.
  //
  // One whose answer was lost may be there all the same, and only another can
  // list it, so that's made.
  const lost: string[] = [];
  // All it answered, as the last is often not the one that says why.
  const told: string[] = [];
  let parent: string | undefined;
  let name = '';
  while (!parent) {
    name = rootName(o.prefix, o.slot);
    const made = await ask(`FlyV1 ${login}`, 'POST', `${at}/tokens`, { description: name }).catch(() => undefined);
    if (made && made.status < 300 && typeof made.json.token === 'string' && made.json.token) {
      parent = made.json.token;
      break;
    }
    told.push(!made ? 'nothing' : made.status < 300 ? `something that isn't understood (${shape(made.json)})` : [made.status, ...reasons(made.json).map((r) => `(${r})`)].join(' '));
    // One can be let look at an organization and not make keys for it.
    if (made && no(made) && more.length) {
      login = more.shift()!;
      continue;
    }
    const refused = made !== undefined && made.status >= 400 && made.status < 500;
    if (!refused) lost.push(name);
    // Told it's made, and not what it is: another would go the same way.
    if (!refused && lost.length < 2 && !(made && made.status < 300)) continue;
    throw new LeftOnFly(
      `Fly didn't make a Sprites key for ${o.org.name} that can be used: it ${told.some((x) => x !== 'nothing') ? `answered ${told.join(', then ')}` : "didn't answer"}. ${refused && no(made) ? 'If Sprites is off for it in its Settings on fly.io, turn it on and try again.' : 'Try again in a minute.'}`,
      mayHave(lost));
  }
  const root = `Bearer ${parent}`;
  let rootId: string | undefined;
  // `asked`: Fly may have made one, whatever it answered.
  const child: { asked: boolean; token?: string; id?: string } = { asked: false };

  const pause = () => new Promise((resolve) => setTimeout(resolve, o.pauseMs ?? 1000));

  // Its own id first, then the root's, which takes every key made from it with
  // it. The sign-in's way of ending a root leaves those working, so that's
  // only for a root Fly never gave the id of.
  const endThese = async (): Promise<boolean> => {
    const dead = async (token: string) => (await ask(`Bearer ${token}`, 'GET', '/tokens/self').catch(() => undefined))?.status === 401;
    let whole = false;
    for (let n = 0; n < 3; n++) {
      // Another of Fly's servers can take one for a moment after it's ended.
      if (n) await pause();
      if (child.id) await ask(root, 'DELETE', `/tokens/${encodeURIComponent(child.id)}`).catch(() => {});
      rootId ??= (await selfOf(ask, root).catch(() => undefined))?.id;
      const ended = rootId
        ? await ask(root, 'DELETE', `/tokens/${encodeURIComponent(rootId)}`).catch(() => undefined)
        : await ask(`FlyV1 ${login}`, 'DELETE', `${at}/tokens`, { token: parent }).catch(() => undefined);
      whole ||= Boolean(rootId && ended && ended.status < 300);
      if (await dead(parent) && (child.token ? await dead(child.token) : !child.asked || whole)) return true;
    }
    return false;
  };

  // The ones whose answers were lost, by the names only they have: ended, or
  // still in `lost` if that isn't known. Fly's list can be behind what it has made.
  const endLost = async () => {
    for (let n = 0; n < 3 && lost.length; n++) {
      if (n) await pause();
      const there = ((await rootsOf(ask, root).catch(() => undefined)) ?? []).filter((r) => lost.includes(r.name));
      const left = there.length ? await endRoots(ask, root, there) : [];
      for (const r of there) if (!left.includes(r.name)) lost.splice(lost.indexOf(r.name), 1);
    }
  };
  // They're listed with this one's root, so it goes last.
  const unended = async () => {
    await endLost();
    const left = [...lost, ...((await endThese()) ? [] : [name])];
    return left.length ? `Fly may still have what was made: ${remove(left)}` : undefined;
  };

  try {
    const from = await selfOf(ask, root);
    rootId = from.id;
    // An organization still on the first Sprites gives a kind of key nothing narrower can be made from.
    if (!/^fm(?:1r|1a|2)_/.test(parent)) throw sprites2(o.org);
    // Every other root of this Cloud's that Fly has now: the one in use, and any
    // an approval left when it was cut short. One made after this is a later approval's.
    const roots = await rootsOf(ask, root);
    const before = roots.filter((r) => r.id !== rootId && isRootOf(o.slot, r.name) && !lost.includes(r.name));

    child.asked = true;
    const made = await ask(root, 'POST', '/tokens', {
      description: name, ttl: KEY_SECONDS, name_prefix: o.prefix, mint_ttl: 0, sprites: { '*': [...SPRITE_ACTIONS] },
    });
    if (typeof made.json.id === 'string') child.id = made.json.id;
    const token = made.json.token;
    if (typeof token === 'string' && token) child.token = token;
    if ((made.status !== 200 && made.status !== 201) || !child.token || !/^fm2_\S+$/.test(child.token)) throw answered(made);
    const self = await ask(`Bearer ${child.token}`, 'GET', '/tokens/self');
    if (self.status !== 200) throw answered(self);
    if (typeof self.json.id === 'string') child.id ??= self.json.id;
    const why = tooWide(self.json, o.prefix, o.now());
    if (why) throw new Error(`The Sprites key Fly made isn't the narrow one asked for (${why}), so it wasn't kept. The key it was made from ends ${when(from.ends)}.`);
    // And as Fly acts, not only as it says.
    const tokens = await ask(`Bearer ${child.token}`, 'GET', '/tokens');
    if (tokens.status < 300) throw new Error("The Sprites key Fly made can see the organization's other keys, so it wasn't kept.");
    if (tokens.status !== 403) throw answered(tokens);
    // It stops when the one it was made from does, though it goes on saying otherwise (docs.fly.io/sprites/sprites-2/scoped-tokens).
    const expiresAt = Date.parse(String(self.json.expires_at));
    const ends = [from.ends, roots.find((r) => r.id === rootId)?.ends].find((e) => e !== undefined && !(e >= expiresAt - DAY));
    if (ends !== undefined) throw new Error(`The Sprites key Fly made says it ends ${when(expiresAt)}, but the key it was made from ends ${when(ends)} and takes it along, so it wasn't kept.`);
    await heldToItsNames(ask, root, child.token);
    const key = { token: child.token, prefix: o.prefix, expiresAt, org: o.org.slug, root: rootId };
    // Now, as there may be no word later on whether this one was stored.
    await endLost();
    const stray = mayHave(lost);
    return { key, ...(stray ? { left: stray } : {}), settle: async (kept) => {
      if (!kept) return unended();
      const mine = await kept().catch(() => undefined);
      const left = mine ? await endRoots(ask, root, before) : [];
      const later = mine === undefined && before.length > 0 && "Cloud's older Sprites keys couldn't be ended just now. They are the next time you allow it.";
      return [stray, left.length && `Fly didn't end an older Sprites key: ${remove(left)}`, later].filter(Boolean).join(' ') || undefined;
    } };
  } catch (e) {
    throw new LeftOnFly(e instanceof Error ? e.message : "The Sprites key couldn't be made.", await unended());
  }
}

// A key as Fly says it is, asked with itself.
async function selfOf(ask: Ask, auth: string): Promise<{ id: string; ends?: number }> {
  const said = await ask(auth, 'GET', '/tokens/self');
  const { status, json } = said;
  if (status !== 200 || typeof json.id !== 'string' || !json.id) throw answered(said);
  return { id: json.id, ends: endOf(json.expires_at) };
}

type Root = { id: string; name: string; ends?: number };

// Fly lists an organization's roots alone, and never their values.
async function rootsOf(ask: Ask, root: string): Promise<Root[]> {
  const said = await ask(root, 'GET', '/tokens');
  const { status, json } = said;
  if (status !== 200 || !Array.isArray(json.tokens)) throw answered(said);
  return (json.tokens as { id?: unknown; description?: unknown; revoked_at_ms?: unknown; policy?: { expires_at?: unknown } | null }[])
    .flatMap((t) => (typeof t.id === 'string' && !t.revoked_at_ms ? [{ id: t.id, name: String(t.description), ends: endOf(t.policy?.expires_at) }] : []));
}

// Each with every key made from it. The names of those Fly still lists after.
async function endRoots(ask: Ask, root: string, those: Root[]): Promise<string[]> {
  let left = those;
  for (let n = 0; n < 2 && left.length; n++) {
    for (const r of left) await ask(root, 'DELETE', `/tokens/${encodeURIComponent(r.id)}`).catch(() => {});
    const now = await rootsOf(ask, root).catch(() => undefined);
    if (now) left = left.filter((r) => now.some((x) => x.id === r.id));
  }
  return left.map((r) => r.name);
}

// How Fly words a limit on names isn't written down, so it's tried: a Sprite
// of another name, not started, has to be turned down for that alone.
async function heldToItsNames(ask: Ask, root: string, token: string): Promise<void> {
  const name = `tbx-${crypto.randomBytes(8).toString('hex')}`;
  const tried = await ask(`Bearer ${token}`, 'POST', '/sprites', { name, start: false }).catch((e: Error) => e);
  if (!(tried instanceof Error) && tried.status === 403) {
    const why = reasons(tried.json);
    if (why.includes('sprite_name_prefix')) return;
    throw new Error(`Fly turned the Sprites key down for ${why.length ? `another reason (${why.join(', ')})` : "a reason that isn't clear"} when asked to make a Sprite that isn't Cloud's, so it isn't known to be held to Cloud's own names and wasn't kept.`);
  }
  const unmade = !(tried instanceof Error) && tried.status >= 400 && tried.status < 500;
  let gone = unmade;
  for (let n = 0; n < 2 && !gone; n++) {
    const r = await ask(root, 'DELETE', `/sprites/${name}`).catch(() => undefined);
    gone = Boolean(r && (r.status < 300 || r.status === 404));
  }
  const left = gone ? '' : ` It may have made a Sprite called “${name}”: delete that on fly.io.`;
  if (tried instanceof Error) throw new Error(tried.message + left);
  if (tried.status >= 300) throw new Error(answered(tried).message + left);
  throw new Error(`The Sprites key Fly made could make a Sprite that isn't Cloud's, so it wasn't kept.${left}`);
}

// Fly's own short names for why it said no: a `code`, or the end of an `error`
// ("token does not allow this request: sprite_name_prefix"). Letters alone, so never a key.
function reasons(json: Record<string, unknown>): string[] {
  const inner = (json.error ?? {}) as Record<string, unknown>;
  const found = [json.code, json.error, json.message, inner.code, inner.message].flatMap((x) => (typeof x === 'string' ? (/(?:^|: )([a-z]+(?:_[a-z]+)+)(?: \(:[a-z_]+\))?$/.exec(x)?.[1] ?? []) : []));
  return [...new Set(found)];
}

/** Whether Fly still takes it, asked again once the login it was made with is over. */
export async function spritesKeyWorks(key: SpritesKey, now: number, request: typeof fetch = fetch): Promise<boolean> {
  const r = await asking(request)(`Bearer ${key.token}`, 'GET', '/tokens/self').catch(() => undefined);
  return r?.status === 200 && tooWide(r.json, key.prefix, now) === undefined;
}
