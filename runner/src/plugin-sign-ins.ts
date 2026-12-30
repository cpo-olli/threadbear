// The accounts of yours that plugins use (docs/protocol/plugins.md, "Signing
// in"): a key you pasted, or a sign-in in your browser. Kept here, put on a
// request here (plugin-fetch.ts), and never given to a plugin's script.
//
// Each is kept with what you said yes to, so a version that sends it anywhere
// else, or signs you in anywhere else, has none until you sign in again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { realClock, type Clock } from './clock.ts';
import { deleteSecretFile, readSecretFile, writeSecretFile } from './connector-engine/src/secretFiles.ts';
import { createGuardedFetch } from './connector-engine/src/ssrf.ts';
import type { Logger } from './log.ts';
import { NotSignedIn, type HeldKey, type SiteKeys, type SiteSend } from './plugin-fetch.ts';
import { sentTo, type PluginUi, type SignInAsk } from './plugin-ui.ts';
import { ErrorCode, RpcError } from './protocol.ts';

const SIGN_IN_MS = 10 * 60_000;
const TOKEN_MS = 20_000;
const MAX_TOKEN_BYTES = 64 * 1024;
const MAX_SECRET_CHARS = 8000;
// Renewed this long before it runs out, so it doesn't on the way there.
const EARLY_MS = 60_000;
const LINGER_MS = 3_000;
// The service's own no (RFC 6749, and GitHub's words for the same).
const SAID_NO = new Set(['invalid_grant', 'invalid_client', 'invalid_request', 'invalid_scope', 'unauthorized_client', 'unsupported_grant_type', 'access_denied', 'bad_refresh_token', 'bad_verification_code', 'incorrect_client_credentials', 'redirect_uri_mismatch', 'unverified_user_email']);
const SAID_LATER = new Set(['temporarily_unavailable', 'server_error', 'slow_down']);

/** docs/protocol/plugins.md, `PluginSignIn`. */
export type PluginSignIn = {
  plugin: string;
  name: string;
  title: string;
  hosts: string[];
  how: 'key' | 'browser';
  at?: string;
  key: string;
  state: 'out' | 'going' | 'in' | 'refused';
  since?: number;
  problem?: string;
};

// `for`: what was agreed to, as a hash: the runner masks what's in these files
// wherever it turns up, and that would be the words of the list. The others are
// named for what they are so that it does (redaction.ts nameHoldsSecret).
type Kept = { for: string; at: number; secret: string; refreshToken?: string; renewAt?: number; until?: number; refused?: true };
type Token = Pick<Kept, 'secret' | 'refreshToken' | 'renewAt' | 'until'>;
// `url` once it's listening. `taken`: the browser has been back, so its page is used up.
// `ended`: tells whoever still waits for `url`, as a server closed before it listens says nothing.
type Going = { for: string; url: Promise<string>; server: http.Server; timer?: { cancel(): void }; taken: boolean; ended(): void };
type Plugin = { id: string; ui: PluginUi };

export type PluginSignInsDeps = {
  /** config.ts paths.secrets. */
  secrets: string;
  /** The plugin as it's running now, if it's on. */
  on(id: string): Plugin | undefined;
  /** Whether what's kept for it stays: it's among yours, and not blocked. */
  keeps(id: string): boolean;
  /** Whose account it is has changed, so what the plugin read before isn't that one's. Not for one that was only renewed. */
  changed(id: string): void;
  /** Only what `of` says of it has. */
  said(id: string): void;
  /** Told each secret before it's written down, to mask it (secret-values.ts). */
  known?(value: string): void;
  log: Logger;
  send?: SiteSend;
  clock?: Clock;
};

const hash = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');
const random = () => crypto.randomBytes(32).toString('base64url');
const same = (a: string, b: string) => crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** One line of plain characters, as a header can hold: anything else in it would be quoted by whatever turned it down. */
export const isSecret = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_SECRET_CHARS && /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(v);

export class PluginSignIns {
  private readonly deps: PluginSignInsDeps;
  private readonly send: SiteSend;
  private readonly clock: Clock;
  private going = new Map<string, Going>();
  private renewing = new Map<string, Promise<Kept | undefined>>();
  // Why the last try at each came to nothing, and what it was a try at.
  private problems = new Map<string, { for: string; why: string }>();
  private told = new Set<string>();
  // Another runner has taken over, or this one is ending: what's kept is that one's to change.
  private stopped = false;
  // Since when each was signed in to, as of the last look (`follow`).
  private since = new Map<string, string>();

  constructor(deps: PluginSignInsDeps) {
    this.deps = deps;
    const guard = createGuardedFetch();
    this.send = deps.send ?? ((url, init) => guard(url, init));
    this.clock = deps.clock ?? realClock;
  }

  /** What a plugin that's on has to sign in to, and whether you have. */
  of({ id, ui }: Plugin): PluginSignIn[] {
    return Object.entries(ui.signIns).map(([name, ask]) => {
      const kept = this.kept(id, name, ask);
      const at = ask.oauth?.authorize ?? ask.key?.getOneAt;
      const problem = this.problems.get(where(id, name));
      return {
        plugin: id,
        name,
        title: ask.title,
        hosts: sentTo(ask),
        how: ask.oauth ? 'browser' : 'key',
        ...(at ? { at } : {}),
        key: ask.reach,
        state: this.going.get(where(id, name))?.for === ask.reach ? 'going' : !kept ? 'out' : kept.refused ? 'refused' : 'in',
        ...(kept ? { since: kept.at } : {}),
        ...(problem?.for === ask.reach ? { problem: problem.why } : {}),
      };
    });
  }

  /**
   * A number for which of your accounts it's signed in to, for an app to see
   * that it's changed: from when you signed in to each, so it's the same from
   * the next runner. Nothing if it's to none.
   */
  account({ id, ui }: Plugin): number | undefined {
    const since = Object.keys(ui.signIns).sort().flatMap((name) => {
      const kept = this.kept(id, name, ui.signIns[name]!);
      return kept ? [[name, kept.at]] : [];
    });
    // Six bytes of it, which a number holds exactly.
    return since.length ? Buffer.from(hash(JSON.stringify(since)), 'base64url').readUIntBE(0, 6) : undefined;
  }

  /** The keys for one read of one version of a plugin, noting in `wanted` the ones it had to do without. Each is one sign-in's all through, or it could tell one account what it read as another. */
  keys({ id, ui }: Plugin, wanted?: Set<string>): SiteKeys {
    const as = new Map<string, number>();
    return async (name, refused) => {
      const ask = ui.signIns[name]!;
      const still = (k: Kept | undefined) => k !== undefined && k.at === as.get(name);
      const out = (was: boolean): never => {
        wanted?.add(name);
        throw new NotSignedIn(`${was ? 'signed out of' : 'not signed in to'} ${ask.title}`);
      };
      let kept = this.kept(id, name, ask);
      if (!kept || kept.refused) return out(kept !== undefined);
      if (!as.has(name)) as.set(name, kept.at);
      if (!still(kept)) throw new Error(`you signed in to ${ask.title} again while this was read`);
      // Another read may have renewed it since this one was turned down.
      const turnedDown = refused !== undefined && refused.secrets.includes(kept.secret);
      const now = this.clock.now();
      if (kept.refreshToken && ask.oauth && (turnedDown || (kept.renewAt !== undefined && kept.renewAt <= now))) {
        kept = await this.renew(id, name, ask, kept);
        if (!kept || kept.refused) return out(kept !== undefined);
        // Turned off, or another version's, while that was asked.
        if (this.deps.on(id)?.ui.signIns[name]?.reach !== ask.reach) throw new Error('it was turned off');
        if (!still(kept)) throw new Error(`you signed in to ${ask.title} again while this was read`);
      } else if (turnedDown || (kept.until !== undefined && kept.until <= now)) {
        this.refuse(id, name, ask, kept);
        return out(true);
      }
      const sent = kept;
      return {
        header: ask.key?.header ?? 'Authorization',
        value: `${ask.key?.prefix ?? 'Bearer '}${sent.secret}`,
        secrets: [sent.secret],
        said: (ok) => {
          if (ok) return;
          wanted?.add(name);
          this.refuse(id, name, ask, sent);
        },
        held: () => still(this.kept(id, name, ask)),
      } satisfies HeldKey;
    };
  }

  /**
   * The user's own: a key they pasted, or the page to sign in on. `key` is what
   * was on the screen. No `url`: there's nothing to open, as they've been there
   * and it's being finished.
   */
  async signIn(id: string, name: string, key: string, secret?: string): Promise<{ url?: string }> {
    this.mustRun();
    const ask = this.mustAsk(id, name);
    if (ask.reach !== key) throw new RpcError(ErrorCode.badParams, 'What it signs in to has changed. Look at it again first.');
    if (!ask.oauth) {
      const s = secret?.trim();
      if (!isSecret(s)) throw new RpcError(ErrorCode.badParams, s ? "That doesn't look like a key: it should be one line of plain characters." : 'Paste the key first.');
      this.problems.delete(where(id, name));
      this.keep(id, name, ask, { secret: s });
      this.deps.changed(id);
      return {};
    }
    if (secret !== undefined) throw new RpcError(ErrorCode.badParams, `${ask.title} is signed in to in your browser, not with a key.`);
    const had = this.going.get(where(id, name));
    if (had?.for === ask.reach) return had.taken ? {} : { url: await had.url };
    return { url: await this.open(id, name, ask, ask.oauth).url };
  }

  signOut(id: string, name: string): void {
    this.mustRun();
    this.mustAsk(id, name);
    this.end(where(id, name));
    this.problems.delete(where(id, name));
    deleteSecretFile(this.file(id, name));
    this.deps.changed(id);
  }

  /** Which plugins are yours, on or blocked has changed, or their versions. */
  changed(): void {
    for (const [at, g] of this.going) {
      const [id, name] = at.split('/') as [string, string];
      if (this.deps.on(id)?.ui.signIns[name]?.reach !== g.for) this.end(at);
    }
    if (this.stopped) return;
    for (const id of namesIn(this.root())) {
      const ui = this.deps.on(id)?.ui;
      // One that's off keeps what it has. One that's on keeps only what it still asks for, as it asks for it.
      const go = !this.deps.keeps(id) ? [''] : !ui ? [] : namesIn(path.join(this.root(), id)).filter((f) => {
        const name = path.basename(f, '.json');
        return !Object.hasOwn(ui.signIns, name) || this.isForAnother(path.join(this.root(), id, f), ui.signIns[name]!);
      });
      for (const f of go) {
        try {
          fs.rmSync(path.join(this.root(), id, f), { recursive: true, force: true });
        } catch (e) {
          this.deps.log.warn("couldn't delete a plugin's sign-in", { plugin: id, error: (e as NodeJS.ErrnoException).code });
        }
      }
      if (go.length) this.deps.changed(id);
    }
    for (const at of this.problems.keys()) if (!this.deps.keeps(at.split('/')[0]!)) this.problems.delete(at);
  }

  /**
   * Another runner is taking over, or this one is ending. Reads it still does
   * have the keys there are, and it changes none, but for a renewal that's
   * under way: a service may take each refresh token only once, so what it
   * answers is kept. Done once those are, or after `waitMs`.
   */
  async stop(waitMs = TOKEN_MS + 1_000): Promise<void> {
    this.stopped = true;
    this.since = this.sinceWhen();
    for (const at of this.going.keys()) this.end(at);
    if (!this.renewing.size) return;
    let timer: { cancel(): void } | undefined;
    await Promise.race([Promise.allSettled(this.renewing.values()), new Promise<void>((resolve) => (timer = this.clock.setTimeout(resolve, waitMs)))]);
    timer?.cancel();
  }

  /** Once another runner has taken over, you sign in and out on that one: whether it's still who it was, for what's been read here. */
  follow(): void {
    if (!this.stopped) return;
    const was = this.since;
    this.since = this.sinceWhen();
    for (const id of new Set([...was.keys(), ...this.since.keys()])) if (was.get(id) !== this.since.get(id)) this.deps.changed(id);
  }

  private sinceWhen(): Map<string, string> {
    return new Map(namesIn(this.root()).map((id) => {
      const each = namesIn(path.join(this.root(), id)).sort().map((f) => {
        try {
          const v = JSON.parse(fs.readFileSync(path.join(this.root(), id, f), 'utf8')) as Partial<Kept> | null;
          return [f, v?.for, v?.at];
        } catch {
          return [f];
        }
      });
      return [id, JSON.stringify(each)] as const;
    }));
  }

  private mustRun(): void {
    if (this.stopped) throw new RpcError(ErrorCode.busy, 'Threadbear is updating. Try again in a moment.');
  }

  private mustAsk(id: string, name: string): SignInAsk {
    const signIns = this.deps.on(id)?.ui.signIns;
    if (!signIns || !Object.hasOwn(signIns, name)) throw new RpcError(ErrorCode.badParams, "That plugin isn't on, or doesn't sign in to that now.");
    return signIns[name]!;
  }

  private root(): string {
    return path.join(this.deps.secrets, 'plugins');
  }

  private file(id: string, name: string): string {
    // Both are names we've held to letters, digits and hyphens: this is for if that ever changes.
    for (const part of [id, name]) if (!/^[A-Za-z0-9][\w.-]*$/.test(part)) throw new Error('not a name for a file');
    return path.join(this.root(), id, `${name}.json`);
  }

  // What's kept for exactly this, or nothing.
  private kept(id: string, name: string, ask: SignInAsk): Kept | undefined {
    try {
      const v: unknown = JSON.parse(readSecretFile(this.file(id, name)) ?? 'null');
      if (!isObject(v) || v.for !== hash(ask.reach) || !isSecret(v.secret) || typeof v.at !== 'number' || [v.renewAt, v.until].some((t) => t !== undefined && typeof t !== 'number')) return undefined;
      const kept = v as Kept;
      this.mask(kept);
      return kept;
    } catch {
      return undefined;
    }
  }

  // Known to be, not only one that couldn't be read just now.
  private isForAnother(file: string, ask: SignInAsk): boolean {
    try {
      const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      return isObject(v) && v.for !== hash(ask.reach);
    } catch {
      return false;
    }
  }

  // Each once: the mask is made again for every one it's told.
  private mask(kept: Kept): void {
    for (const v of [kept.secret, kept.refreshToken]) {
      if (v === undefined || this.told.has(v)) continue;
      this.told.add(v);
      this.deps.known?.(v);
    }
  }

  private keep(id: string, name: string, ask: SignInAsk, v: Token, at = this.clock.now()): Kept {
    const kept: Kept = { for: hash(ask.reach), at, ...v };
    this.mask(kept);
    writeSecretFile(this.file(id, name), JSON.stringify(kept));
    return kept;
  }

  // Only the one that was sent: they may have signed in again since.
  private refuse(id: string, name: string, ask: SignInAsk, sent: Kept): void {
    const now = this.kept(id, name, ask);
    if (this.stopped || !now || now.refused || now.secret !== sent.secret) return;
    writeSecretFile(this.file(id, name), JSON.stringify({ ...now, refused: true } satisfies Kept));
    // Still the same account, so what was read as you stays.
    this.deps.said(id);
  }

  // One at a time: a service may take each refresh token only once, and call
  // the whole sign-in off if it sees one twice. Nothing if they've signed out meanwhile.
  private renew(id: string, name: string, ask: SignInAsk, kept: Kept): Promise<Kept | undefined> {
    if (this.stopped) return Promise.reject(new Error('Threadbear is updating'));
    // Each one's own: signed in again meanwhile, that one isn't renewed by this.
    const at = `${where(id, name)} ${hash(kept.secret)} ${ask.reach}`;
    const going = this.renewing.get(at);
    if (going) return going;
    const renewing = (async () => {
      const got = await this.token(ask, { grant_type: 'refresh_token', refresh_token: kept.refreshToken! });
      const now = this.kept(id, name, ask);
      // Signed out, or in again, while it was asked.
      if (now?.secret !== kept.secret) return now;
      if (got) return this.keep(id, name, ask, { refreshToken: kept.refreshToken, ...got }, kept.at);
      this.refuse(id, name, ask, kept);
      return { ...kept, refused: true as const };
    })().finally(() => this.renewing.delete(at));
    this.renewing.set(at, renewing);
    return renewing;
  }

  // The service's answer, or nothing when it said no. Any other trouble is
  // thrown, as it says nothing of the sign-in: a page from a firewall, say, or a
  // gateway that timed out. Its own words can quote what it was sent, so only
  // the kind of failure is passed on.
  private async token(ask: SignInAsk, params: Record<string, string>): Promise<Token | undefined> {
    const o = ask.oauth!;
    const host = new URL(o.token).hostname;
    let status: number;
    let text: string;
    let form: boolean;
    try {
      const res = await this.send(new URL(o.token), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TOKEN_MS),
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Threadbear' },
        body: new URLSearchParams({ ...params, client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}) }).toString(),
      });
      status = res.status;
      form = /^application\/x-www-form-urlencoded\b/i.test(res.headers.get('content-type') ?? '');
      text = await most(res, MAX_TOKEN_BYTES);
    } catch {
      throw new Error(`couldn't reach ${host} to sign in`);
    }
    let v: Record<string, unknown> | undefined;
    try {
      const parsed: unknown = JSON.parse(text);
      if (isObject(parsed)) v = parsed;
    } catch {
      // Some answer as a form whatever they're asked for, or with nothing at all.
      if (form || !text.trim()) v = Object.fromEntries(new URLSearchParams(text));
    }
    if (status === 200 && v && isSecret(v.access_token) && (v.token_type === undefined || /^bearer$/i.test(String(v.token_type)))) {
      const ms = Number(v.expires_in) * 1000;
      const now = this.clock.now();
      // A short one is renewed half way, or it would be at every ask.
      return { secret: v.access_token, ...(isSecret(v.refresh_token) ? { refreshToken: v.refresh_token } : {}), ...(ms > 0 && Number.isFinite(ms) ? { renewAt: now + ms - Math.min(EARLY_MS, ms / 2), until: now + ms } : {}) };
    }
    // GitHub says no with a 200, so by what it says as well.
    const why = String(v?.error);
    if (v && (SAID_NO.has(why) || ((status === 400 || status === 401) && !SAID_LATER.has(why)))) return undefined;
    throw new Error(`${host} couldn't sign you in just now (${status})`);
  }

  private open(id: string, name: string, ask: SignInAsk, o: NonNullable<SignInAsk['oauth']>): Going {
    const at = where(id, name);
    this.end(at);
    const [verifier, state] = [random(), random()];
    let back = '';
    const server = http.createServer((req, res) => {
      const u = URL.canParse(req.url ?? '/', 'http://127.0.0.1') ? new URL(req.url ?? '/', 'http://127.0.0.1') : new URL('http://127.0.0.1/');
      const say = (status: number, words: string) => void res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(words);
      // Anything on this computer, or a page in your browser, can call it: only
      // what was sent off with this state comes back with it.
      const ours = back !== '' && req.headers.host === new URL(back).host;
      if (!ours || req.method !== 'GET' || u.pathname !== '/callback' || this.going.get(at) !== g || g.taken || !same(u.searchParams.get('state') ?? '', state)) return say(400, 'Not a sign-in Threadbear is waiting for.');
      g.taken = true;
      const code = u.searchParams.get('code');
      const denied = u.searchParams.get('error') === 'access_denied';
      this.finish(at, g, ask, code ? { code, code_verifier: verifier, redirect_uri: back } : undefined, denied).then(
        (ok) => say(200, ok ? "You're signed in. Go back to Threadbear." : "You're not signed in. Go back to Threadbear to try again."),
        (e: unknown) => {
          this.deps.log.warn("couldn't finish a plugin's sign-in", { plugin: id, error: (e as Error).name });
          say(200, "You're not signed in. Go back to Threadbear to try again.");
        },
      );
    });
    // For good, not only as it starts: one nobody listens for ends the runner.
    const failed = new Promise<never>((_, reject) => server.on('error', (e: NodeJS.ErrnoException) => reject(e)));
    let ended = () => {};
    const stopped = new Promise<'stopped'>((resolve) => (ended = () => resolve('stopped')));
    // Signed out, turned off or changed while it got ready: it may listen all the same.
    const listening = new Promise<void>((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve)).then(() => (this.going.get(at) === g ? undefined : (server.close(), 'stopped' as const)));
    const url = Promise.race([failed, listening, stopped]).then(
      (how) => {
        if (how === 'stopped' || this.going.get(at) !== g) throw new RpcError(ErrorCode.badParams, 'That sign-in was stopped.');
        server.unref();
        back = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
        const page = new URL(o.authorize);
        const params = { ...o.params, response_type: 'code', client_id: o.clientId, redirect_uri: back, state, code_challenge: hash(verifier), code_challenge_method: 'S256', ...(o.scopes.length ? { scope: o.scopes.join(' ') } : {}) };
        for (const [k, v] of Object.entries(params)) page.searchParams.set(k, v);
        return page.href;
      },
      (e: NodeJS.ErrnoException) => {
        if (this.going.get(at) === g) this.end(at);
        this.deps.said(id);
        throw new RpcError(ErrorCode.other, e.code === 'EADDRINUSE' ? `Something else on this computer is using port ${o.port}, which ${ask.title} sends you back to. Close it and try again.` : `Couldn't wait for the sign-in (${e.code ?? e.name}).`);
      },
    );
    const g: Going = { for: ask.reach, url, server, taken: false, ended, timer: this.clock.setTimeout(() => this.fail(at, 'It ran out of time.'), SIGN_IN_MS) };
    this.problems.delete(at);
    this.going.set(at, g);
    this.deps.said(id);
    return g;
  }

  // The browser came back. Whether you're signed in: if not, `problems` has why.
  private async finish(at: string, g: Going, ask: SignInAsk, code: Record<string, string> | undefined, denied: boolean): Promise<boolean> {
    const [id, name] = at.split('/') as [string, string];
    try {
      const got = code && (await this.token(ask, { grant_type: 'authorization_code', ...code }));
      // Stopped, turned off or another version while it was asked.
      if (this.going.get(at) !== g || this.deps.on(id)?.ui.signIns[name]?.reach !== ask.reach) return false;
      if (!got) {
        this.fail(at, denied ? 'It was turned down in the browser.' : `${ask.title} didn't sign you in.`);
        return false;
      }
      this.keep(id, name, ask, got);
    } catch (e) {
      if (this.going.get(at) === g) this.fail(at, `It didn't work: ${(e as NodeJS.ErrnoException).code ? "Threadbear couldn't save it" : (e as Error).message}.`);
      return false;
    }
    this.end(at);
    this.deps.changed(id);
    return true;
  }

  private fail(at: string, why: string): void {
    const [id, name] = at.split('/') as [string, string];
    const g = this.going.get(at);
    this.end(at);
    if (g) this.problems.set(at, { for: g.for, why });
    this.deps.log.info('a plugin could not be signed in', { plugin: id, signIn: name });
    this.deps.said(id);
  }

  private end(at: string): void {
    const g = this.going.get(at);
    if (!g) return;
    this.going.delete(at);
    g.timer?.cancel();
    g.url.catch(() => {});
    g.ended();
    g.server.close();
    // The page that says how it went is on its way. A browser can hold on to others for minutes.
    g.server.closeIdleConnections();
    setTimeout(() => g.server.closeAllConnections(), LINGER_MS).unref();
  }
}

function namesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

const where = (id: string, name: string) => `${id}/${name}`;

async function most(res: Response, max: number): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > max) throw new Error('too much');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

export function pluginSignInMethods(signIns: Pick<PluginSignIns, 'signIn' | 'signOut'>): Record<string, (p: Record<string, unknown>) => unknown> {
  const str = (p: Record<string, unknown>, k: string) => {
    const v = p[k];
    if (typeof v !== 'string' || !v) throw new RpcError(ErrorCode.badParams, `${k} is required`);
    return v;
  };
  return {
    'plugins.signIn': (p) => {
      if (p.secret !== undefined && typeof p.secret !== 'string') throw new RpcError(ErrorCode.badParams, 'secret is text');
      return signIns.signIn(str(p, 'id'), str(p, 'name'), str(p, 'key'), p.secret);
    },
    'plugins.signOut': (p) => {
      signIns.signOut(str(p, 'id'), str(p, 'name'));
      return {};
    },
  };
}
