// What a plugin's script gets when it asks a site for something
// (docs/protocol/plugins.md, "Asking a site"). The script has no network of
// its own: it says what it wants, and the runner asks, once it has held the
// address to the hosts you allowed.
//
// A sign-in's key goes on here, after everything the script said has been
// looked at, and never comes back to it: what the site answers is cleared of it.
import { checkUrl, createGuardedFetch } from './connector-engine/src/ssrf.ts';
import { NOT_THEIR_HEADER, sitesOf, type PluginUi } from './plugin-ui.ts';

const FETCH_MS = 20_000;
const MAX_URL_CHARS = 4000;
const MAX_BODY_CHARS = 256 * 1024;
// With its headers and as JSON it still has to fit what the engine takes in.
const MAX_ANSWER_BYTES = 1024 * 1024;
const MAX_HEADERS = 40;
const MAX_HEADER_CHARS = 4000;
const MAX_HOPS = 5;
// A read asks what's there. POST is for a question asked that way (GraphQL).
const METHODS = new Set(['GET', 'HEAD', 'POST']);
const HEADER_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
const PLAIN_VALUE = /^[\t\x20-\x7e]*$/;

export type SiteAnswer = { status: number; url: string; headers: Record<string, string>; body: string };
/** Not signed in, or the site no longer takes it: what's being read offers to. */
export class NotSignedIn extends Error {
  override name = 'NotSignedIn';
}

/** A sign-in's key as it's sent. `secrets`: what no answer may have in it. */
export type HeldKey = {
  header: string;
  value: string;
  secrets: string[];
  /** Whether the site took it. */
  said(ok: boolean): void;
  /** Whether you're still signed in as you were, looked at before it's sent anywhere else. Without it, you are. */
  held?(): boolean;
};
/**
 * The key for one of a plugin's sign-ins, looked up now. Throws NotSignedIn.
 * `refused`: the one the site has just turned down, so another if there's a way to have one.
 */
export type SiteKeys = (name: string, refused?: HeldKey) => Promise<HeldKey>;
export type SiteSend = (url: URL, init: RequestInit) => Promise<Response>;

type Ask = { url: URL; method: string; headers: Map<string, string>; body?: string; signIn?: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The script's own words for what it wants, held to `ui`. */
function readAsk(ui: PluginUi, arg: string): Ask {
  let raw: unknown;
  try {
    raw = JSON.parse(arg);
  } catch {
    raw = undefined;
  }
  const [address, o = {}] = Array.isArray(raw) ? (raw as unknown[]) : [];
  if (typeof address !== 'string' || address.length > MAX_URL_CHARS || !isObject(o)) throw new Error('fetch takes an address, then an object with method, headers, body and signIn');
  const odd = Object.keys(o).find((k) => !['method', 'headers', 'body', 'signIn'].includes(k));
  if (odd) throw new Error(`fetch has no ${JSON.stringify(odd.slice(0, 40))}: it takes method, headers, body and signIn`);
  const url = siteIn(ui, address);
  const method = typeof o.method === 'string' ? o.method.toUpperCase() : o.method === undefined ? 'GET' : '';
  if (!METHODS.has(method)) throw new Error('fetch can GET, HEAD or POST');
  const headers = new Map<string, string>();
  if (o.headers !== undefined && !isObject(o.headers)) throw new Error("fetch's headers are an object of names and text");
  const given = Object.entries(o.headers ?? {});
  if (given.length > MAX_HEADERS) throw new Error(`fetch takes at most ${MAX_HEADERS} headers`);
  for (const [k, v] of given) {
    const name = k.toLowerCase();
    if (!HEADER_RE.test(name) || NOT_THEIR_HEADER.test(name)) throw new Error(`fetch can't send the header ${JSON.stringify(k.slice(0, 40))}`);
    if (typeof v !== 'string' || v.length > MAX_HEADER_CHARS || !PLAIN_VALUE.test(v)) throw new Error(`fetch's header ${JSON.stringify(name)} isn't one line of plain text`);
    headers.set(name, v);
  }
  if (o.body !== undefined && (typeof o.body !== 'string' || o.body.length > MAX_BODY_CHARS)) throw new Error(`fetch's body is text, at most ${MAX_BODY_CHARS / 1024} KB`);
  if (o.body !== undefined && method !== 'POST') throw new Error('Only a POST has a body');
  if (o.signIn !== undefined && (typeof o.signIn !== 'string' || !Object.hasOwn(ui.signIns, o.signIn))) throw new Error("fetch's signIn is the name of one in its reach");
  return { url, method, headers, ...(o.body === undefined ? {} : { body: o.body }), ...(o.signIn === undefined ? {} : { signIn: o.signIn }) };
}

// An address on one of the hosts you allowed, https at its usual port. The
// guard looks again as it connects: that name can lead to a computer of yours.
function siteIn(ui: PluginUi, address: string | URL): URL {
  if (!URL.canParse(String(address))) throw new Error("that isn't a whole address, like https://api.example.com/v1/items");
  const url = checkUrl(address);
  if (url.port || !sitesOf(ui).has(url.hostname)) throw new Error(`${url.host} isn't in its reach`);
  return url;
}

/**
 * As a script has it. Not being signed in is an answer of its own: an error
 * would reach it as words alone, and it may want to say something else then.
 */
export async function siteAnswer(...ask: Parameters<typeof askSite>): Promise<SiteAnswer | { signedOut: string }> {
  try {
    return await askSite(...ask);
  } catch (e) {
    if (e instanceof NotSignedIn) return { signedOut: e.message };
    throw e;
  }
}

export type AskOptions = {
  /** Without it, nothing is signed in to. */
  keys?: SiteKeys;
  signal: AbortSignal;
  /** Whether it may still ask, looked at before each thing that's sent. */
  still?: () => boolean;
  send?: SiteSend;
};
const noKeys: SiteKeys = () => Promise.reject(new NotSignedIn('nothing is signed in to here'));

export async function askSite(ui: PluginUi, arg: string, { keys = noKeys, signal, still, send: sends = guarded }: AskOptions): Promise<SiteAnswer> {
  const send: SiteSend = (url, init) => {
    if (still && !still()) throw new Error('it was turned off');
    return sends(url, init);
  };

  const ask = readAsk(ui, arg);
  const until = AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]);
  const hosts = ask.signIn === undefined ? [] : ui.signIns[ask.signIn]!.hosts;
  if (ask.signIn !== undefined && !hosts.includes(ask.url.hostname)) throw new Error(`“${ask.signIn}” isn't for ${ask.url.hostname}`);
  // `refused`: said no by a host that was sent the key, not one it was passed on to.
  const once = async (key?: HeldKey): Promise<SiteAnswer & { refused?: boolean }> => {
    const got = await follow(ui, ask, hosts, key, until, send);
    // Cut once it's cleared: half a key at the end of one wouldn't be known for it.
    const said = (v: string) => (key ? without(key, v) : v);
    return {
      status: got.status,
      url: said(got.url),
      headers: Object.fromEntries(Object.entries(got.headers).map(([k, v]) => [said(k), said(v).slice(0, MAX_HEADER_CHARS)])),
      body: said(got.body),
      ...(key ? { refused: got.status === 401 && hosts.includes(new URL(got.url).hostname) } : {}),
    };
  };
  let key: HeldKey | undefined;
  try {
    if (ask.signIn === undefined) return await once();
    key = await keys(ask.signIn);
    let { refused, ...got } = await once(key);
    if (refused) {
      key = await keys(ask.signIn, key);
      ({ refused, ...got } = await once(key));
    }
    key.said(!refused);
    if (refused) throw new NotSignedIn(`${ask.url.hostname} didn't take its sign-in`);
    return got;
  } catch (e) {
    if (signal.aborted) throw new Error('stopped');
    if (until.aborted) throw new Error(`${ask.url.hostname} took over ${FETCH_MS / 1000} seconds`);
    if (e instanceof NotSignedIn) throw e;
    // Undici's own words are "fetch failed", with why inside.
    const { message, cause } = e as Error & { cause?: Error };
    const why = message === 'fetch failed' ? `couldn't reach ${ask.url.hostname}${cause?.message ? `: ${cause.message}` : ''}` : message;
    // It can name where it was sent on to, with whatever is in that.
    throw new Error((key ? without(key, why) : why).slice(0, 500));
  }
}

// Redirects one at a time, each held to the same list. Anything secret goes
// only as far as the host it was for.
async function follow(ui: PluginUi, ask: Ask, hosts: string[], key: HeldKey | undefined, signal: AbortSignal, send: SiteSend): Promise<SiteAnswer> {
  let { url, method, body } = ask;
  const headers = new Map(ask.headers);
  for (let hop = 0; ; hop++) {
    const all = new Headers([['user-agent', 'Threadbear'], ...headers]);
    if (key && hosts.includes(url.hostname)) {
      if (key.held && !key.held()) throw new Error('you signed out, or in again, while it was asked');
      all.set(key.header, key.value);
    }
    const res = await send(url, { method, headers: all, redirect: 'manual', signal, ...(body === undefined ? {} : { body }) });
    const to = res.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(res.status) || !to) return { status: res.status, url: url.href, headers: told(res.headers), body: await text(res, url.hostname) };
    await res.body?.cancel();
    if (hop === MAX_HOPS) throw new Error(`${ask.url.hostname} kept sending it somewhere else`);
    const next = siteIn(ui, new URL(to, url));
    if (next.hostname !== url.hostname) headers.delete('authorization');
    url = next;
    if (res.status === 303 || (res.status < 303 && method === 'POST')) {
      method = method === 'HEAD' ? 'HEAD' : 'GET';
      body = undefined;
      headers.delete('content-type');
    }
  }
}

function told(headers: Headers): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  for (const [k, v] of [...headers].slice(0, 100)) if (!/^set-cookie2?$/.test(k)) out[k] = v;
  return out;
}

async function text(res: Response, host: string): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    // Leaving the loop lets go of the rest.
    if (size > MAX_ANSWER_BYTES) throw new Error(`${host} sent over ${MAX_ANSWER_BYTES / 1024 / 1024} MB`);
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

// A site can send back what it was sent (an echo, an error that quotes it).
// This is the ways it would be written, not every way there is. In any
// capitals: the name of a header, or of a host, comes in small letters.
function without(key: HeldKey, said: string): string {
  let out = said;
  for (const secret of key.secrets) {
    for (const as of new Set([secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString('base64').replace(/=+$/, '')])) if (as.length > 3) out = out.replace(new RegExp(as.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'gi'), '[key]');
  }
  return out;
}

const guard = createGuardedFetch();
const guarded: SiteSend = (url, init) => guard(url, init);
