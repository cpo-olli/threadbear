// Fly's Sprites, as far as src/sprites-api.ts uses them: an HTTP and WebSocket
// server that really runs what it's asked to, each Sprite a folder of its own
// here. The paths a real one has (/home/sprite, the Cloud machine's folders,
// /tmp) are swapped for ones in that folder, so its files and this machine's
// are never the same ones.
//
// As the real ones were on 29 Dec 2026: an argument is 1 to 8,192 bytes, what a dropped socket missed is kept
// for its last 16 KB, a command with nobody attached is killed after a while,
// and the list of what's running shows whole arguments.
import './tmp.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { tmpDir } from './tmp.ts';
import { SPRITE_ACTIONS } from '../../src/sprites-scope.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_TOKEN = 'fm2_fake_key_never_shown';
export const FAKE_PREFIX = 'tb-abcd1234-';
const REPLAY = 16 * 1024;
// What a key has to be allowed for each, by docs.fly.io/sprites/sprites-2/scoped-tokens
// ("Actions") and the mint call's own words on labels. `fs` "also needs `exec`".
function needs(method: string, at: string): string[] {
  if (/^\/sprites\/?$/.test(at)) return method === 'GET' ? ['read'] : ['create'];
  if (/^\/sprites\/[^/]+$/.test(at)) return method === 'GET' ? ['read'] : method === 'DELETE' ? ['destroy'] : ['update', 'org_admin'];
  if (/^\/sprites\/[^/]+\/exec(\/[^/]+(\/kill)?)?$/.test(at)) return ['exec'];
  if (at.endsWith('/fs/write')) return ['fs', 'exec'];
  return ['org_admin'];
}
const said = (r: Refusal, message: string) => (r.says ? { error: r.says } : { error: { code: r.code, message } });
const NOT_ALLOWED = 'token does not allow this request: ';
const badArgs = (argv: string[]) => argv.length > 128 || argv.some((a) => !a || Buffer.byteLength(a) > 8192);

// `says`: as Fly has most that are about the key: words alone, with no code.
type Refusal = { status: number; code?: string; says?: string };
type Session = { id: string; argv: string[]; proc: ChildProcess; sockets: Set<WebSocket>; said: Buffer[]; exited?: number; alone?: NodeJS.Timeout };
// What a command run once is asked for with.
type Command = { argv: string[]; env?: Record<string, string>; max_output_bytes: number };
type Box = { dir: string; sessions: Map<string, Session>; spec: unknown };

export class FakeSprites {
  readonly boxes = new Map<string, Box>();
  /** Every request's address, and each command's arguments: what Fly's own logs could have. */
  readonly seen: string[] = [];
  /** Method and path of each. */
  readonly calls: string[] = [];
  /** The only key it takes. */
  token = FAKE_TOKEN;
  /** What that key may do: what Cloud's is made with (sprites-scope.ts). */
  actions: readonly string[] = SPRITE_ACTIONS;
  /** Answers instead of doing it, while it returns something. */
  refuse?: (method: string, at: string) => Refusal | undefined;
  /** Changes what a command says over a WebSocket. */
  mangle?: (bytes: Buffer) => Buffer;
  /** Every file put in one. */
  readonly puts: { path: string; mode: number }[] = [];
  /** While it's asked to remove one, before it has. */
  removing?: () => Promise<void> | void;
  aloneMs = 30_000;
  /** Runs this over a WebSocket instead of what's asked for, as a Sprite whose agent put something else there. */
  instead?: string[];
  /** Before a socket is told which command it's on. */
  nameMs = 0;
  /** What a socket says is lost on the way there, and what was. */
  deaf = false;
  missed = '';
  private server = http.createServer((req, res) => void this.answer(req, res).catch((e: unknown) => this.send(res, 500, { error: { code: 'internal', message: String(e) } })));
  private wss = new WebSocketServer({ noServer: true });
  private root = tmpDir();
  // The Cloud machine's folder whose paths are a Sprite's too.
  private shared: string;
  // Where https://github.com/ is.
  private hub: string;
  private n = 0;

  constructor(shared: string, hub: string) {
    this.shared = shared;
    this.hub = hub;
    const bin = path.join(this.root, 'bin');
    fs.mkdirSync(bin);
    const put = (name: string, text: string) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
    put('sudo', '#!/bin/bash\nif [ "$1" = find ] && [ "$2" = / ]; then shift 2; exec find "$FAKE_SPRITE_ROOT" "$@"; fi\nexec "$@"\n');
    put('uname', '#!/bin/bash\necho x86_64\n');
    // As the image has it: a link to a version manager, which goes by its name.
    put('versions', `#!/bin/bash\n[ "\${0##*/}" = node ] || exit 2\nexec '${process.execPath}' "$@"\n`);
    fs.symlinkSync('versions', path.join(bin, 'node'));
    // The image's own, and the one it downloads.
    put('claude', `#!/bin/bash\nexec node '${path.join(here, 'fake-sprite-claude.mjs')}' "$@"\n`);
    const claude = path.join(bin, 'claude');
    const sum = crypto.createHash('sha256').update(fs.readFileSync(claude)).digest('hex');
    // What it's asked for is its last argument; where to put it, after -o.
    put('curl', `#!/bin/bash\nurl=\${@: -1}\necho "$url" >> "$FAKE_SPRITE_ROOT/../curl.log"\ncase $url in\n*/manifest.json) echo '{"platforms":{"linux-x64":{"checksum":"${sum}"}}}';;\n*) while [ $# -gt 0 ]; do [ "$1" = -o ] && cp '${claude}' "$2"; shift; done;;\nesac\n`);
    this.server.on('upgrade', (req, socket, head) => {
      const url = this.look(req);
      const no = this.wrong(req, url);
      const [, name, session] = /^\/v1\/sprites\/([^/]+)\/exec(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
      const box = name ? this.boxes.get(name) : undefined;
      const had = session ? box?.sessions.get(session) : undefined;
      const answer = no ?? (!box || (session && !had) ? { status: 404, code: 'not_found' } : had?.exited !== undefined ? { status: 410, code: 'exec_session_exited' } : !session && badArgs(url.searchParams.getAll('cmd')) ? { status: 400, code: 'invalid_argv' } : undefined);
      if (answer) {
        const body = JSON.stringify(said(answer, `no: ${req.url}`));
        socket.end(`HTTP/1.1 ${answer.status} No\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`);
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws, had ?? this.start(box!, url.searchParams.getAll('cmd'))));
    });
  }

  async listen(): Promise<string> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  async close(): Promise<void> {
    for (const name of this.boxes.keys()) this.end(name);
    this.server.closeAllConnections();
    this.wss.close();
    await new Promise((r) => this.server.close(r));
  }

  /** Where a path in a Sprite is here. */
  at(name: string, file: string): string {
    const box = this.boxes.get(name);
    if (!box) throw new Error(`no Sprite ${name}`);
    return this.there(box, file);
  }

  /** Every socket cut, as a network that went away. */
  drop(): void {
    for (const box of this.boxes.values()) for (const s of box.sessions.values()) for (const ws of s.sockets) ws.terminate();
  }

  /** Commands going in one: it sleeps at none. */
  running(name: string): number {
    return [...(this.boxes.get(name)?.sessions.values() ?? [])].filter((s) => s.exited === undefined).length;
  }

  private there(box: Box, text: string): string {
    return this.map(box).reduce((t, [from, to]) => t.split(from).join(to), text);
  }

  // (None of what's put in may be a start of another, as they go in turn.)
  private map(box: Box): [string, string][] {
    return [
      [this.shared, path.join(box.dir, 'cloud')],
      ['/home/sprite', path.join(box.dir, 'home')],
      ['/tmp/threadbear-', path.join(box.dir, 'tmp', 'threadbear-')],
    ];
  }

  private env(box: Box): Record<string, string> {
    return {
      PATH: [path.join(this.root, 'bin'), path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
      HOME: path.join(box.dir, 'home'),
      TMPDIR: path.join(box.dir, 'tmp'),
      FAKE_SPRITE_ROOT: box.dir,
      FAKE_SPRITE_MAP: JSON.stringify(this.map(box)),
      NODE_OPTIONS: `--import=${pathToFileURL(path.join(here, 'fake-sprite-preload.mjs')).href}`,
    };
  }

  private end(name: string): void {
    const box = this.boxes.get(name);
    if (!box) return;
    this.boxes.delete(name);
    for (const s of box.sessions.values()) this.stop(s);
    fs.rmSync(path.dirname(box.dir), { recursive: true, force: true, maxRetries: 5 });
  }

  private stop(s: Session): void {
    clearTimeout(s.alone);
    try {
      if (s.exited === undefined) process.kill(-s.proc.pid!, 'SIGKILL');
    } catch {
      // Gone already.
    }
  }

  private start(box: Box, argv: string[]): Session {
    this.seen.push(...argv);
    const [cmd, ...args] = (this.instead ?? argv).map((a) => this.there(box, a));
    const proc = spawn(cmd!, args, { cwd: path.join(box.dir, 'home'), env: this.env(box), detached: true, stdio: 'pipe' });
    const s: Session = { id: `s${++this.n}`, argv, proc, sockets: new Set(), said: [] };
    box.sessions.set(s.id, s);
    const say = (type: number, bytes: Buffer) => {
      const frame = Buffer.concat([Buffer.from([type]), bytes]);
      if (type !== 3) s.said.push(frame);
      while (s.said.length > 1 && s.said.reduce((sum, b) => sum + b.length, 0) > REPLAY) s.said.shift();
      for (const ws of s.sockets) ws.send(frame);
    };
    proc.stdout.on('data', (d: Buffer) => say(1, this.mangle ? this.mangle(d) : d));
    proc.stderr.on('data', (d: Buffer) => say(2, d));
    proc.stdin.on('error', () => {});
    proc.on('error', () => {});
    proc.on('close', (code) => {
      s.exited = code ?? 137;
      clearTimeout(s.alone);
      say(3, Buffer.from([s.exited]));
      for (const ws of s.sockets) ws.close(1000);
    });
    return s;
  }

  private attach(ws: WebSocket, s: Session): void {
    clearTimeout(s.alone);
    s.sockets.add(ws);
    ws.on('error', () => {});
    const name = () => ws.send(JSON.stringify({ type: 'session_info', session_id: s.id, command: s.argv.join(' '), tty: false }));
    if (this.nameMs) setTimeout(name, this.nameMs);
    else name();
    for (const frame of s.said) ws.send(frame);
    ws.on('message', (data: Buffer, binary: boolean) => {
      if (this.deaf) this.missed += Buffer.from(/^i \d+ \d+ (\S+)/.exec(data.subarray(1).toString('latin1'))?.[1] ?? '', 'base64').toString('utf8');
      if (!binary || this.deaf) return;
      if (data[0] === 0) s.proc.stdin!.write(data.subarray(1));
      else if (data[0] === 4) s.proc.stdin!.end();
    });
    ws.on('close', () => {
      s.sockets.delete(ws);
      if (!s.sockets.size && s.exited === undefined) s.alone = setTimeout(() => this.stop(s), this.aloneMs);
    });
  }

  private look(req: http.IncomingMessage): URL {
    const url = new URL(req.url!, 'http://sprites');
    this.seen.push(decodeURIComponent(req.url!.replace(/\+/g, ' ')));
    this.calls.push(`${req.headers.upgrade ? 'WS' : req.method} ${url.pathname.replace('/v1', '')}`);
    return url;
  }

  private wrong(req: http.IncomingMessage, url: URL): Refusal | undefined {
    const at = url.pathname.replace('/v1', '');
    const no = this.refuse?.(req.headers.upgrade ? 'WS' : req.method!, at);
    if (no) return no;
    if (req.headers.authorization !== `Bearer ${this.token}`) return { status: 401, says: 'authentication failed' };
    const name = /^\/sprites\/([^/]+)/.exec(at)?.[1];
    if (name && !name.startsWith(FAKE_PREFIX)) return { status: 403, says: `${NOT_ALLOWED}sprite_name_prefix` };
    const not = needs(req.method!, at).find((a) => !this.actions.includes(a));
    return not ? { status: 403, says: `${NOT_ALLOWED}sprite_action_not_allowed (:${not})` } : undefined;
  }

  private send(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body));
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = this.look(req);
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const body = Buffer.concat(parts);
    const json = () => JSON.parse(body.toString('utf8')) as { name: string; config: unknown } & Command;
    // Its own errors say more than its caller may.
    const about = `at ${req.url} for ${req.headers.authorization}`;
    const fail = (status: number, code: string) => this.send(res, status, said({ status, code }, `${code} ${about}`));
    const no = this.wrong(req, url);
    if (no) return this.send(res, no.status, said(no, about));
    const [, name, ...rest] = url.pathname.replace('/v1/sprites', '').split('/');
    const at = rest.join('/');
    if (!name) {
      if (req.method === 'GET') {
        const names = [...this.boxes.keys()].filter((n) => n.startsWith(url.searchParams.get('prefix') ?? '')).sort();
        // A page at a time, to be asked for the rest.
        const from = Number(url.searchParams.get('continuation_token') ?? 0);
        return this.send(res, 200, { sprites: names.slice(from, from + 2).map((n) => ({ name: n, status: 'suspended' })), ...(names.length > from + 2 ? { has_more: true, next_continuation_token: String(from + 2) } : { has_more: false, next_continuation_token: null }) });
      }
      const spec = json();
      const not = (says: string) => this.send(res, 403, said({ status: 403, says }, ''));
      if (!spec.name.startsWith(FAKE_PREFIX)) return not(`${NOT_ALLOWED}sprite_name_prefix`);
      if (Object.keys(spec).some((k) => ['labels', 'url_settings', 'access_policy'].includes(k)) && !this.actions.includes('org_admin')) return not(`${NOT_ALLOWED}resource_unspecified`);
      if (this.boxes.has(spec.name)) return fail(409, 'already_exists');
      const dir = path.join(this.root, 'sprites', spec.name, 'box');
      for (const d of ['home/.claude', 'tmp', 'cloud']) fs.mkdirSync(path.join(dir, d), { recursive: true });
      fs.writeFileSync(path.join(dir, 'home/.claude/CLAUDE.md'), 'You are in a Sprite.');
      fs.writeFileSync(path.join(dir, 'home/.gitconfig'), `[url "${this.hub}/"]\n\tinsteadOf = https://github.com/\n`);
      this.boxes.set(spec.name, { dir: fs.realpathSync(dir), sessions: new Map(), spec: spec.config });
      return this.send(res, 201, { name: spec.name, status: 'running' });
    }
    const box = this.boxes.get(name);
    if (!box) return fail(404, 'not_found');
    if (!at) {
      if (req.method === 'DELETE') {
        await this.removing?.();
        this.end(name);
        return void res.writeHead(204).end();
      }
      return this.send(res, 200, { name, status: this.running(name) ? 'running' : 'suspended' });
    }
    if (at === 'fs/write') {
      const to = this.there(box, url.searchParams.get('path')!);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      // A packed list of files names where they go.
      const mode = parseInt(url.searchParams.get('mode') ?? '0644', 8);
      this.puts.push({ path: url.searchParams.get('path')!, mode });
      fs.writeFileSync(to, body[0] === 0x1f ? zlib.gzipSync(this.there(box, zlib.gunzipSync(body).toString('utf8'))) : body, { mode });
      return this.send(res, 200, {});
    }
    if (at === 'exec' && req.method === 'GET') return this.send(res, 200, { sessions: [...box.sessions.values()].map((s) => ({ id: s.id, command: s.argv.join(' '), is_active: s.exited === undefined })) });
    if (at === 'exec') return this.once(res, box, json());
    const session = box.sessions.get(/^exec\/([^/]+)\/kill$/.exec(at)?.[1] ?? '');
    if (!session) return fail(404, 'exec_session_not_found');
    if (session.exited !== undefined) return fail(410, 'exec_session_exited');
    this.stop(session);
    return this.send(res, 200, {});
  }

  private async once(res: http.ServerResponse, box: Box, p: Command): Promise<void> {
    // (Said with a 200, as what a command does is.)
    if (badArgs(p.argv)) return this.send(res, 200, { type: 'error', error: { code: 'invalid_argv', message: 'Invalid argv.' } });
    this.seen.push(...p.argv);
    const [cmd, ...args] = p.argv.map((a) => this.there(box, a));
    const proc = spawn(cmd!, args, { cwd: path.join(box.dir, 'home'), env: { ...this.env(box), ...p.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    let truncated = false;
    for (const k of ['stdout', 'stderr'] as const) {
      proc[k].on('data', (d: Buffer) => {
        out[k] = Buffer.concat([out[k], d]);
        if (out[k].length > p.max_output_bytes) {
          truncated = true;
          out[k] = out[k].subarray(0, p.max_output_bytes);
        }
      });
    }
    const code = await new Promise<number>((resolve) => {
      proc.on('error', () => resolve(127));
      proc.on('close', (c) => resolve(c ?? 137));
    });
    if (process.env.FAKE_SPRITES_LOG) console.error(p.argv.slice(3, 9), code, out.stdout.toString(), out.stderr.toString());
    this.send(res, 200, { type: 'exit', exit_status: code, stdout: out.stdout.toString('base64'), stderr: out.stderr.toString('base64'), truncated });
  }
}
