// Fly's Sprites API, as far as Cloud threads need it (docs/cloud-runner.md,
// "A Sprite for each thread"): https://sprites.dev/api, version 2026-12-01.
// By hand rather than with Fly's SDK, which puts a request's whole address in
// its errors (a command's arguments and environment with it), takes a dropped
// socket for the end of the command, and can't pick one up again.
//
// Nothing here says more in an error than Sprites' own short code for it:
// never a body, an address, a token or a command.
import { WebSocket } from 'ws';
import type { SpritesAccess, AskSpritesKey } from './sprites-access.ts';

const BASE = 'https://api.sprites.dev/v1';
const VERSION = '2026-12-01';
const ASK_MS = 30_000;
// Sprites' own limit on a file put in one.
const MAX_FILE = 16 * 1024 * 1024;
// And on what one command's answer may hold, each of stdout and stderr.
const MAX_OUTPUT = 10 * 1024 * 1024;
// A command's answer: both, as base64 in JSON, twice over (each piece, then the whole).
const MAX_ANSWER = 64 * 1024 * 1024;
const NAME = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
// A 403 whose words are about the key (docs.fly.io/sprites/sprites-2/scoped-tokens, "Errors"): it has no code.
const NOT_ALLOWED = 'notAllowed';
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;

/** `code` is Sprites' own, or `unreachable`, `noKey`, `keyExpired`, `keyUnknown`, `notAllowed`, `badAnswer`. */
export class SpritesError extends Error {
  override name = 'SpritesError';
  code: string;
  status?: number;
  constructor(code: string, status?: number) {
    super(`Sprites said ${code}${status ? ` (${status})` : ''}`);
    this.code = code;
    this.status = status;
  }
}

/** Sprites says there's no such thing, or that's what something else came of. */
export const isGone = (e: unknown): boolean => (e instanceof SpritesError ? e.status === 404 : e instanceof Error && e.cause !== undefined && isGone(e.cause));

/** Sprites won't take the key, or not for that. A 403 alone may be about a plan, billing or a spending limit instead. */
export const isRefused = (e: unknown): boolean => e instanceof SpritesError && (e.status === 401 || e.code === NOT_ALLOWED);

/** Whether Sprites would have this for a name. */
export const fitsName = (name: string): boolean => NAME.test(name);

export type SpriteState = { name: string; status: string };
export type Ran = { code: number; stdout: Buffer; stderr: Buffer; truncated: boolean };
export type RunOptions = { env?: Record<string, string>; dir?: string; timeoutMs?: number; maxOutput?: number };

export type SpritesClientDeps = {
  access: AskSpritesKey;
  // Tests: a server of their own.
  base?: string;
};

// A code of theirs, and nothing else that came back.
function codeIn(body: string): string | undefined {
  try {
    const v = JSON.parse(body) as { error?: unknown; code?: unknown };
    const at = typeof v.error === 'object' && v.error ? (v.error as { code?: unknown }).code : undefined;
    return [at, v.code, v.error].find((c): c is string => typeof c === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(c)) ?? (typeof v.error === 'string' && /\btoken\b/.test(v.error) ? NOT_ALLOWED : undefined);
  } catch {
    return undefined;
  }
}

async function readCapped(res: Response, max: number): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > max) throw new SpritesError('badAnswer');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

export class SpritesClient {
  private deps: SpritesClientDeps;
  private base: string;
  constructor(deps: SpritesClientDeps) {
    this.deps = deps;
    this.base = deps.base ?? BASE;
  }

  /** What every name here starts with, or undefined while there's no key. Throws when that can't be told, or the key has run out. */
  async prefix(): Promise<string | undefined> {
    const access = await this.deps.access();
    if (access?.expired) throw new SpritesError('keyExpired');
    return access?.prefix;
  }

  private async key(name?: string, refused?: string): Promise<SpritesAccess> {
    const access = await this.deps.access(refused).catch(() => {
      throw new SpritesError('keyUnknown');
    });
    if (!access) throw new SpritesError('noKey');
    if (access.expired) throw new SpritesError('keyExpired');
    // A name is only ever ours, whatever a file on disk says.
    if (name !== undefined && (!NAME.test(name) || !name.startsWith(access.prefix))) throw new SpritesError('notOurs');
    return access;
  }

  // Renewing the key ends the one before, which is what's remembered here for
  // up to a minute: turned down, it's asked for again and tried once more.
  private async withKey<T>(name: string | undefined, go: (token: string) => Promise<T>): Promise<T> {
    const { token } = await this.key(name);
    try {
      return await go(token);
    } catch (e) {
      if (!isRefused(e)) throw e;
      const now = await this.key(name, token).catch(() => undefined);
      if (!now || now.token === token) throw e;
      return go(now.token);
    }
  }

  private async ask(method: string, at: string, p: { name?: string; query?: Record<string, string>; json?: unknown; bytes?: Uint8Array; timeoutMs?: number; max?: number } = {}): Promise<string> {
    return this.withKey(p.name, (token) => this.askWith(token, method, at, p));
  }

  private async askWith(token: string, method: string, at: string, p: { query?: Record<string, string>; json?: unknown; bytes?: Uint8Array; timeoutMs?: number; max?: number }): Promise<string> {
    const url = new URL(this.base + at);
    for (const [k, v] of Object.entries(p.query ?? {})) url.searchParams.set(k, v);
    let res: Response;
    let body: string;
    try {
      res = await fetch(url, {
        method,
        redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'sprites-api-version': VERSION, ...(p.json === undefined ? p.bytes ? { 'content-type': 'application/octet-stream' } : {} : { 'content-type': 'application/json' }) },
        ...(p.json !== undefined ? { body: JSON.stringify(p.json) } : p.bytes ? { body: Buffer.from(p.bytes) } : {}),
        signal: AbortSignal.timeout(p.timeoutMs ?? ASK_MS),
      });
      body = await readCapped(res, res.ok ? (p.max ?? 4 * 1024 * 1024) : 64 * 1024);
    } catch (e) {
      // (fetch's own errors name the address.)
      throw e instanceof SpritesError ? e : new SpritesError('unreachable');
    }
    if (!res.ok) throw new SpritesError(codeIn(body) ?? 'refused', res.status);
    return body;
  }

  private json(text: string): Record<string, unknown> {
    try {
      const v = JSON.parse(text) as unknown;
      if (v && typeof v === 'object') return v as Record<string, unknown>;
    } catch {
      // Below.
    }
    throw new SpritesError('badAnswer');
  }

  /**
   * Makes one. One of that name already there is it, as names are ours alone, and
   * then this is false. Its name is all that's said: a label or a URL setting needs
   * more than Cloud's key may do, and what Fly gives by itself is what's wanted (8
   * CPUs, 8 GB, suspended after 30 idle seconds).
   */
  async create(name: string): Promise<boolean> {
    try {
      await this.ask('POST', '/sprites', { name, timeoutMs: 60_000, json: { name } });
      return true;
    } catch (e) {
      if (e instanceof SpritesError && e.code === 'already_exists') return false;
      throw e;
    }
  }

  async get(name: string): Promise<SpriteState | undefined> {
    try {
      const v = this.json(await this.ask('GET', `/sprites/${name}`, { name }));
      return { name, status: typeof v.status === 'string' ? v.status : '' };
    } catch (e) {
      if (isGone(e)) return undefined;
      throw e;
    }
  }

  /** Gone for good, with everything in it. One that isn't there is fine. */
  async destroy(name: string): Promise<void> {
    await this.ask('DELETE', `/sprites/${name}`, { name }).catch((e: unknown) => {
      if (!isGone(e)) throw e;
    });
  }

  /** Every one of ours. */
  async list(): Promise<string[]> {
    const { prefix } = await this.key();
    const out: string[] = [];
    let token: string | undefined;
    for (let page = 0; page < 100; page++) {
      const v = this.json(await this.ask('GET', '/sprites', { query: { prefix, max_results: '100', ...(token ? { continuation_token: token } : {}) } }));
      // (Nor an answer that isn't one for an empty one.)
      if (!Array.isArray(v.sprites)) break;
      for (const s of v.sprites as { name?: unknown }[]) {
        if (typeof s?.name === 'string' && NAME.test(s.name) && s.name.startsWith(prefix)) out.push(s.name);
      }
      token = typeof v.next_continuation_token === 'string' && v.next_continuation_token ? v.next_continuation_token : undefined;
      if (token) continue;
      if (v.has_more === true) break;
      return out;
    }
    // Part of a list is never taken for all of it: one not in it would be taken for gone.
    throw new SpritesError('badAnswer');
  }

  /**
   * Runs one command and waits for it. Its environment goes in the request's
   * body, which Sprites' list of what's running doesn't show; its arguments it
   * does, so nothing secret goes there.
   */
  async run(name: string, argv: string[], o: RunOptions = {}): Promise<Ran> {
    const timeoutMs = o.timeoutMs ?? 60_000;
    const text = await this.ask('POST', `/sprites/${name}/exec`, {
      name,
      timeoutMs: timeoutMs + 30_000,
      max: MAX_ANSWER,
      json: { argv, timeout_ms: timeoutMs, max_output_bytes: Math.min(o.maxOutput ?? 1024 * 1024, MAX_OUTPUT), output_encoding: 'base64', stream: false, ...(o.dir ? { dir: o.dir } : {}), ...(o.env ? { env: o.env } : {}) },
    });
    // One event a line, the last of them how it ended.
    const last = this.json(text.trimEnd().split('\n').at(-1) ?? '');
    if (typeof last.exit_status !== 'number') throw new SpritesError(codeIn(JSON.stringify(last)) ?? 'badAnswer');
    const bytes = (v: unknown) => Buffer.from(typeof v === 'string' ? v : '', 'base64');
    return { code: last.exit_status, stdout: bytes(last.stdout), stderr: bytes(last.stderr), truncated: last.truncated === true };
  }

  /** Puts a file in one. It belongs to root there. */
  async put(name: string, file: string, bytes: Uint8Array, mode = '0644'): Promise<void> {
    if (bytes.length > MAX_FILE) throw new SpritesError('tooBig');
    await this.ask('PUT', `/sprites/${name}/fs/write`, { name, query: { path: file, mode, mkdirParents: 'true' }, bytes, timeoutMs: 120_000 });
  }

  /** What's running in one: never what it runs, which is the agent's to say. */
  async sessions(name: string): Promise<{ id: string; active: boolean }[]> {
    const v = this.json(await this.ask('GET', `/sprites/${name}/exec`, { name }));
    return (Array.isArray(v.sessions) ? (v.sessions as { id?: unknown; is_active?: unknown }[]) : []).flatMap((s) => (s?.id !== undefined && SESSION.test(String(s.id)) ? [{ id: String(s.id), active: s.is_active !== false }] : []));
  }

  /** Kills a command and the group it leads. One that has ended is fine. */
  async kill(name: string, session: string): Promise<void> {
    if (!SESSION.test(session)) throw new SpritesError('badAnswer');
    await this.ask('POST', `/sprites/${name}/exec/${session}/kill`, { name, json: { signal: 'KILL' } }).catch((e: unknown) => {
      if (!isGone(e) && !(e instanceof SpritesError && e.code === 'exec_session_exited')) throw e;
    });
  }

  /** Starts a command over a WebSocket, or with `session` goes back to one that's running. No secrets in `argv`: it's in the address. Paused, so nothing's missed: `resume()` it once something listens. */
  async socket(name: string, to: { argv: string[] } | { session: string }): Promise<WebSocket> {
    return this.withKey(name, (token) => this.socketWith(token, name, to));
  }

  private async socketWith(token: string, name: string, to: { argv: string[] } | { session: string }): Promise<WebSocket> {
    let at = `/sprites/${name}/exec`;
    if ('session' in to) {
      if (!SESSION.test(to.session)) throw new SpritesError('badAnswer');
      at += `/${to.session}`;
    }
    const url = new URL(this.base.replace(/^http/, 'ws') + at);
    if ('argv' in to) for (const a of to.argv) url.searchParams.append('cmd', a);
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}`, 'sprites-api-version': VERSION }, handshakeTimeout: ASK_MS, maxPayload: 2 * 1024 * 1024, perMessageDeflate: false, followRedirects: false });
    // (Its own errors can name the address, and closing says the rest.)
    ws.on('error', () => {});
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => {
        ws.pause();
        resolve();
      });
      ws.once('unexpected-response', (_req, res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (body = (body + d).slice(0, 64 * 1024)));
        const done = () => {
          reject(new SpritesError(codeIn(body) ?? 'refused', res.statusCode));
          ws.terminate();
        };
        res.once('end', done);
        res.once('error', done);
      });
      ws.once('error', () => reject(new SpritesError('unreachable')));
    });
    return ws;
  }
}
