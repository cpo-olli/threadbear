// A pretend api.sprites.dev, as its docs and flyctl's source have it: which
// key may do what, and what each says of itself. Nothing here is a real key.
import crypto from 'node:crypto';
import { SPRITE_ACTIONS } from '../../src/sprites-scope.ts';

export const SPRITES = 'https://api.sprites.dev/v1';
type Caveat = { type: string; body: unknown };
type Key = { id: string; root: string; description?: string; prefix?: string; caveats: Caveat[]; expiresAt?: number; format: 'macaroon' | 'opaque'; mintTtl: number; admin: boolean; revoked?: boolean };
type Over = {
  enabled?: boolean;
  // An organization still on the first Sprites.
  opaque?: boolean;
  // What Fly makes of a child, when it isn't what was asked for.
  child?: (k: Key) => void;
  // The login it stops taking children of, once that login ends.
  diesWithLogin?: () => boolean;
  now?: () => number;
  // Fly turns every end of a key down, or says it's done and does nothing.
  stay?: boolean | 'silent';
  // It does what it was asked, and its answer is lost.
  lose?: (method: string, path: string) => boolean;
  status?: (method: string, path: string) => number | undefined;
  // When the keys made with the login end, though those made from them say otherwise.
  rootEnds?: () => number;
  // What making a Sprite of another name is told.
  otherName?: { status: number; body?: object };
};

export function pretendSprites(login: (auth: string) => boolean, over: Over = {}) {
  const keys = new Map<string, Key>();
  const sprites = new Set<string>();
  const seen: { method: string; path: string; auth: string; version: string | null }[] = [];
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const add = (k: Partial<Key>) => {
    const token = (over.opaque ? 'sam/' : 'fm2_') + crypto.randomBytes(12).toString('hex');
    const id = crypto.randomUUID();
    keys.set(token, { id, root: id, caveats: [], format: over.opaque ? 'opaque' : 'macaroon', mintTtl: 31_536_000, admin: true, ...k });
    return token;
  };
  // A root by its id takes every key made from it; a child goes alone (tokens_revoke-a-token).
  const end = (id: string) => {
    if (over.stay === 'silent') return;
    for (const k of keys.values()) if (k.id === id || k.root === id) k.revoked = true;
  };
  // A key narrowed from another as asked, or from a root of its own.
  const narrow = (body: Record<string, never>, me?: Key, token = 'fm2_' + crypto.randomBytes(12).toString('hex')) => {
    const from = me ?? keys.get(add({}))!;
    const child: Key = {
      id: crypto.randomUUID(), root: from.root, description: body.description, prefix: body.name_prefix, format: 'macaroon', mintTtl: body.mint_ttl ?? 0,
      admin: !body.sprites && !body.name_prefix, expiresAt: (over.now?.() ?? Date.now()) + Number(body.ttl) * 1000,
      caveats: [{ type: 'ValidityWindow', body: {} }, { type: 'NamePrefix', body: { prefix: body.name_prefix } }, { type: 'Sprites', body: { sprites: body.sprites } }, { type: 'TokenMint', body: { max_ttl: body.mint_ttl ?? 0 } }],
    };
    if (me) over.child?.(child);
    keys.set(token, child);
    return { token, child };
  };
  /** One a Cloud has had since before: as asked for, under that name. */
  const had = (prefix: string, token: string) => narrow({ name_prefix: prefix, ttl: 365 * 86_400, sprites: { '*': [...SPRITE_ACTIONS] } } as never, undefined, token).child;
  const answer = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const r = await handle(url, init);
    if (over.lose?.(init.method ?? 'GET', new URL(url).pathname.replace('/v1', ''))) throw new TypeError('socket hang up');
    return r;
  };
  const handle = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const path = u.pathname.replace('/v1', '');
    const method = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('authorization') ?? '';
    seen.push({ method, path: path + u.search, auth, version: new Headers(init.headers).get('sprites-api-version') });
    const forced = over.status?.(method, path);
    if (forced) return json(forced, { error: `no, ${auth}` });
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, never>) : {};
    const org = /^\/organizations\/([^/]+)(\/tokens)?$/.exec(path);
    if (org) {
      if (!auth.startsWith('FlyV1 ') || !login(auth.slice(6))) return json(401);
      // A sign-in isn't told true even where Sprites 2 is on (seen 30 Dec 2026), so nothing may go by it.
      if (!org[2]) return json(200, { organization: { slug: org[1] } });
      if (over.enabled === false) return json(403, { error: 'sprites_not_enabled' });
      if (method === 'POST') return json(201, { token: add({ description: body.description, ...(over.rootEnds ? { expiresAt: over.rootEnds() } : {}) }) });
      if (over.stay === true) return json(500);
      // Only that one: "Children minted from it keep working" (tokens_revoke-an-organization-token).
      const k = keys.get(body.token);
      if (k && !over.stay) k.revoked = true;
      return json(k ? 204 : 404);
    }
    const me = keys.get(auth.replace('Bearer ', ''));
    if (!me || me.revoked || (me.id !== me.root && over.diesWithLogin?.())) return json(401);
    if (path === '/tokens/self') {
      return json(200, { id: me.id, format: me.format, max_child_ttl: me.mintTtl, expires_at: me.expiresAt ? new Date(me.expiresAt).toISOString() : null, caveats: me.caveats });
    }
    if (path.startsWith('/tokens')) {
      if (!me.admin) return json(403, { error: 'resource_unspecified' });
      if (path === '/tokens' && method === 'GET') return json(200, { tokens: [...keys.values()].filter((k) => k.id === k.root).map((k) => ({ id: k.id, description: k.description ?? null, revoked_at_ms: k.revoked ? 1 : null })) });
      if (path === '/tokens/revoke' || method === 'DELETE') {
        if (over.stay === true) return json(500);
        const id = method === 'DELETE' ? decodeURIComponent(path.slice('/tokens/'.length)) : keys.get(body.token)?.id;
        if (![...keys.values()].some((k) => k.id === id)) return json(404);
        end(id!);
        return json(204);
      }
      if (me.format === 'opaque') return json(400);
      const { token, child } = narrow(body, me);
      return json(201, { token, id: child.id, expires_at: new Date(child.expiresAt!).toISOString() });
    }
    // (docs.fly.io/sprites/sprites-2/scoped-tokens, "Actions".)
    const may = (action: string) => me.admin || (me.caveats.find((c) => c.type === 'Sprites')?.body as { sprites?: Record<string, string[]> } | undefined)?.sprites?.['*']?.includes(action);
    const needs = method === 'POST' ? 'create' : method === 'DELETE' ? 'destroy' : 'read';
    if (!may(needs)) return json(403, { error: `token does not allow this request: sprite_action_not_allowed (:${needs})` });
    if (path === '/sprites' && method === 'POST') {
      if ('labels' in body && !me.admin) return json(403, { error: 'token does not allow this request: resource_unspecified' });
      if (over.otherName) return json(over.otherName.status, over.otherName.body);
      if (!String(body.name).startsWith(me.prefix ?? '')) return json(403, { error: 'token does not allow this request: sprite_name_prefix' });
      sprites.add(body.name);
      return json(201, { name: body.name });
    }
    if (path === '/sprites') {
      const names = [...sprites].filter((n) => n.startsWith(me.prefix ?? '') && n.startsWith(u.searchParams.get('prefix') ?? '')).sort();
      const from = Number(u.searchParams.get('continuation_token') ?? 0);
      const max = Number(u.searchParams.get('max_results') ?? 50);
      const more = names.length > from + max;
      return json(200, { sprites: names.slice(from, from + max).map((name) => ({ name, status: 'cold' })), has_more: more, next_continuation_token: more ? String(from + max) : null });
    }
    const name = decodeURIComponent(path.slice('/sprites/'.length));
    if (method !== 'DELETE' || !name.startsWith(me.prefix ?? '')) return json(403);
    return json(sprites.delete(name) ? 204 : 404);
  };
  return { answer, had, keys, sprites, seen, live: () => [...keys.values()].filter((k) => !k.revoked), kill: (token: string) => { keys.get(token)!.revoked = true; }, add };
}
