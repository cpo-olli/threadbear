// A program in a Sprite as if it were a child process here: what the Agent
// SDK is given in place of the Claude it would start on this machine
// (adapters/claude/adapter.ts). Over one of Sprites' WebSockets, with
// sprite-shim.mjs at the other end, so that a dropped socket is picked up
// again with nothing lost or said twice.
//
// The Claude login and GitHub token go in the program's input, as the first
// line: Sprites shows a command's arguments to whoever lists what's running,
// and puts its environment in the address.
//
// Whatever comes back is the Sprite's word: the agent there has root, and may
// have run anything. Records out of order or out of shape end it, and so does
// more than was asked for: what isn't read here is held back there, by the
// shim's own count, so a Sprite that sends on regardless is not that shim. It
// ends that one process, never the runner. (The socket itself is never
// paused, as its pings would go unanswered with it.)
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { Readable, Writable } from 'node:stream';
import type { WebSocket, RawData } from 'ws';
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import type { Logger } from './log.ts';
import { isGone, SpritesError, type SpritesClient } from './sprites-api.ts';

/** `mark`: what's said to be the same work, so an earlier run of it still going there is stopped first. `fresh`: and all one that ended well left running. */
type SpriteCommand = { cmd: string; args: string[]; cwd: string; env: Record<string, string | undefined>; mark: string; fresh?: boolean };

export type SpriteProcessOptions = {
  client: Pick<SpritesClient, 'socket' | 'kill'>;
  // Which Sprite and what to run, once it's ready for it: may wake or mend it first.
  ready: () => Promise<{ name: string; command: SpriteCommand }>;
  log: Logger;
  threadId?: string;
  onStderr: (line: string) => void;
  // The first thing it says: it's going.
  onSpoke?: () => void;
  signal?: AbortSignal;
  timing?: Partial<typeof TIMING>;
};

const TIMING = {
  // Sprites ends a program 30 s after its last socket goes, by its own count of when that was.
  giveUpMs: 45_000,
  // From one try to the next, doubling.
  retryMs: 250,
  retryMaxMs: 4_000,
  // An answer to being there again.
  answerMs: 10_000,
  pingMs: 15_000,
  // From asking it to stop to stopping it.
  killMs: 3_000,
  // Input it hasn't said it has: sent again, as an old socket's last words can spoil a line.
  stalledMs: 10_000,
};

// Sprites takes frames up to 1 MB. Base64 adds a third.
const PIECE = 256 * 1024;
// Sent and not yet taken.
const WINDOW = 4 * 1024 * 1024;
// A record is one read of a pipe there, 64 KB as a rule.
const MAX_RECORD = 1024 * 1024;
// Come and not yet read: the shim stops at 4 MB, give or take a read.
const MAX_WAITING = 8 * 1024 * 1024;
const MAX_RECORDS = 100_000;
// One line of output, which the SDK holds whole: far over a picture's.
const MAX_LINE = 64 * 1024 * 1024;

const SHIM = fs
  .readFileSync(new URL('./sprite-shim.mjs', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !/^\s*\/\//.test(l))
  .join('\n');

const GONE = "What this thread's Sprite was running stopped before it was done.";

/** The connection went and couldn't be had back, or was never made. */
export class SpriteLostError extends Error {
  override name = 'SpriteLostError';
}

type Piece = { at: number; data: Buffer };
// Whose a line of its input is, when it's one of the SDK's user messages: the
// id the adapter gave it, near the end. (Quotes in what it says are escaped.)
function messageId(chunk: Buffer): string | undefined {
  if (chunk.subarray(0, 14).toString('latin1') !== '{"type":"user"') return undefined;
  const found = [...chunk.subarray(-512).toString('utf8').matchAll(/(?<!\\)"uuid":"([^"\\]{1,100})"/g)].at(-1)?.[1];
  if (found) return found;
  try {
    const { uuid } = JSON.parse(chunk.toString('utf8')) as { uuid?: unknown };
    return typeof uuid === 'string' ? uuid : undefined;
  } catch {
    return undefined;
  }
}

// What the shim's last record says.
function howItEnded(data: Buffer): [number | null, NodeJS.Signals | null] {
  const v = JSON.parse(data.toString('utf8')) as { code?: unknown; signal?: unknown };
  const signal = typeof v.signal === 'string' && /^SIG[A-Z0-9]{1,10}$/.test(v.signal) ? (v.signal as NodeJS.Signals) : null;
  return [Number.isInteger(v.code) ? (v.code as number) : signal ? null : 1, signal];
}

export class SpriteProcess extends EventEmitter implements SpawnedProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  killed = false;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  /** Why it ended, when that wasn't its own doing. */
  failure?: Error;

  private o: SpriteProcessOptions;
  private timing: typeof TIMING;
  private name?: string;
  private execId?: string;
  private ws?: WebSocket;
  private over = false;
  // Input: how much there's been, how much is there, and what isn't yet.
  private sent = 0;
  private pieces: Piece[] = [];
  private unsent = 0;
  private inputOver = false;
  private room?: () => void;
  private stalled?: NodeJS.Timeout;
  // How much input it said it has.
  private given = 0;
  // Where each message not yet taken ends, and those that were.
  private messages: { id: string; end: number }[] = [];
  private heardIds = new Set<string>();
  // Output: the last record that came and the last passed on, those between, and what has come of the next.
  private last = 0;
  private passed = 0;
  private waiting: { n: number; type: string; data: Buffer }[] = [];
  private waitingSize = 0;
  private held = false;
  private buf: Buffer = Buffer.alloc(0);
  // Being there again: the word its answer has.
  private word?: string;
  // The last record it was said to have by then.
  private asked = 0;
  private answered?: () => void;
  private spoke = false;
  private lineSize = 0;
  private errText = '';
  private full = false;
  private stopping?: NodeJS.Signals;
  private nameIt!: () => void;
  private named = new Promise<void>((r) => (this.nameIt = r));

  constructor(o: SpriteProcessOptions) {
    super();
    this.o = o;
    this.timing = { ...TIMING, ...o.timing };
    this.stdin = new Writable({
      highWaterMark: WINDOW,
      write: (chunk: Buffer, _enc, done) => {
        const id = messageId(chunk);
        this.input(chunk);
        if (id) this.messages.push({ id, end: this.sent });
        this.whenRoom(done);
      },
      final: (done) => {
        this.inputOver = true;
        this.say(`z ${this.sent}`);
        done();
      },
    });
    // Written to as it ends: the end says it.
    this.stdin.on('error', () => {});
    this.stdout = new Readable({
      highWaterMark: 1024 * 1024,
      read: () => {
        this.full = false;
        this.pass();
      },
    });
    if (o.signal?.aborted) this.stop();
    else o.signal?.addEventListener('abort', () => this.stop(), { once: true });
    this.run().catch((e: unknown) => this.finish(null, null, e instanceof Error ? e : new Error(String(e))));
  }

  /** Reads no more of what it says until let go, whoever reads this: what's behind it is behind already. */
  hold(on: boolean): void {
    if (this.held === on) return;
    this.held = on;
    if (!on) this.pass();
  }

  /** Which of these messages its input isn't known to have taken. */
  unheard(sent: string[]): string[] {
    return sent.filter((id) => !this.heardIds.has(id));
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.over) return false;
    this.killed = true;
    this.stopping = signal;
    if (!this.name) this.finish(null, signal);
    else if (signal === 'SIGKILL') this.killThere().finally(() => this.finish(null, 'SIGKILL')).catch(() => {});
    else this.say(`s ${signal.slice(3)}`);
    return true;
  }

  private stop(): void {
    if (!this.kill('SIGTERM')) return;
    setTimeout(() => this.kill('SIGKILL'), this.timing.killMs).unref();
  }

  // Best effort: with nobody attached it ends by itself, and the next run stops what's left.
  private async killThere(): Promise<void> {
    // Asked for and not named yet: it's there all the same.
    if (this.name && !this.execId && this.ws) await this.within(this.named).catch(() => {});
    if (!this.name || !this.execId) return;
    await this.o.client.kill(this.name, this.execId).catch((e: unknown) => this.o.log.warn("could not stop a program in a thread's Sprite", { threadId: this.o.threadId, error: String(e) }));
  }

  // Stopped while its socket was on the way: it has started there, and only this says as what.
  private async stopUnwanted(ws: WebSocket, name: string): Promise<void> {
    const wait = new Promise<void>((resolve) => {
      ws.once('close', () => resolve());
      ws.on('message', (data: RawData, binary: boolean) => {
        if (!binary) this.control(String(data));
        if (this.execId) resolve();
      });
    });
    ws.resume();
    try {
      if (!this.execId) await this.within(wait);
      if (this.execId) await this.o.client.kill(name, this.execId);
    } catch (e) {
      this.o.log.warn("could not stop a program in a thread's Sprite", { threadId: this.o.threadId, error: String(e) });
    } finally {
      ws.terminate();
    }
  }

  private async run(): Promise<void> {
    const { name, command } = await this.o.ready();
    if (this.over) return;
    this.name = name;
    const { cmd, args, cwd, env, mark, fresh } = command;
    this.unshiftInput(Buffer.from(`${JSON.stringify({ cmd, args, cwd, env, mark, fresh })}\n`));
    this.stalled = setInterval(() => this.nudge(), this.timing.stalledMs);
    this.stalled.unref();
    const from = Date.now();
    let since = from;
    let wait = this.timing.retryMs;
    let lost: unknown;
    while (!this.over) {
      if (Date.now() - since > this.timing.giveUpMs) {
        await this.killThere();
        throw new SpriteLostError(this.execId ? "The connection to this thread's Sprite was lost." : "This thread's Sprite couldn't be reached.", { cause: lost });
      }
      const again = this.execId !== undefined;
      let ws: WebSocket | undefined;
      try {
        ws = await this.o.client.socket(name, again ? { session: this.execId! } : { argv: ['node', '-e', SHIM] });
        if (this.over) return await this.stopUnwanted(ws, name);
        const closed = this.listen(ws, again);
        await (again ? this.greet(closed) : this.started(closed));
        this.o.log.info(again ? 'back on a program in a Sprite' : 'started a program in a Sprite', { threadId: this.o.threadId, sprite: name, ms: Date.now() - since });
        wait = this.timing.retryMs;
        const why = await closed;
        since = Date.now();
        if (this.over) return;
        this.o.log.warn("the connection to a thread's Sprite dropped", { threadId: this.o.threadId, sprite: name, code: why });
      } catch (e) {
        lost = e;
        ws?.terminate();
        if (this.over) return;
        // It isn't there to go back to, or Sprites won't have it at all, or there's no key to ask with.
        if (e instanceof SpritesError && (e.code === 'noKey' || e.code === 'keyExpired' || (e.status !== undefined && e.status < 500 && e.status !== 408 && e.status !== 429))) throw again && (isGone(e) || e.code === 'exec_session_exited') ? new SpriteLostError(GONE, { cause: e }) : e;
      }
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, this.timing.retryMaxMs);
    }
  }

  // The new socket is the one in use from here. Resolves with its close code.
  private listen(ws: WebSocket, again: boolean): Promise<number> {
    this.ws = ws;
    this.buf = Buffer.alloc(0);
    this.word = again ? crypto.randomBytes(16).toString('hex') : undefined;
    let heard = true;
    const ping = setInterval(() => {
      if (!heard) return ws.terminate();
      heard = false;
      ws.ping();
    }, this.timing.pingMs);
    ws.on('pong', () => (heard = true));
    ws.on('message', (data: RawData, binary: boolean) => {
      heard = true;
      if (ws !== this.ws || this.over) return;
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
      try {
        if (binary) this.frame(bytes);
        else this.control(bytes.toString('utf8'));
      } catch (e) {
        this.stopFor(e);
      }
    });
    const closed = new Promise<number>((resolve) =>
      ws.once('close', (code) => {
        clearInterval(ping);
        if (this.ws === ws) this.ws = undefined;
        resolve(code);
      }),
    );
    ws.resume();
    return closed;
  }

  // What came made no sense, or was too much: nothing more of it is read.
  private stopFor(why: unknown): void {
    if (this.over) return;
    this.o.log.error('what came from a Sprite made no sense', { threadId: this.o.threadId, error: String(why) });
    this.waiting = [];
    this.buf = Buffer.alloc(0);
    const { ws } = this;
    this.ws = undefined;
    ws?.terminate();
    this.finish(null, null, new SpriteLostError("What came back from this thread's Sprite couldn't be read, so it was stopped."));
    this.killThere().catch(() => {});
  }

  private within(p: Promise<unknown>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([p, new Promise((_r, no) => (timer = setTimeout(() => no(new SpritesError('noAnswer')), this.timing.answerMs)))])
      .finally(() => clearTimeout(timer))
      .then(() => {});
  }

  // Its answer, unless the socket closes first.
  private heard(closed: Promise<number>): Promise<void> {
    return this.within(Promise.race([new Promise<void>((r) => (this.answered = r)), closed.then((code) => Promise.reject(new SpritesError(`closed${code}`)))]));
  }

  private async started(closed: Promise<number>): Promise<void> {
    await this.heard(closed);
    this.flush();
  }

  // Everything it had said that hadn't been dealt with comes after its answer.
  private async greet(closed: Promise<number>): Promise<void> {
    const answer = this.heard(closed);
    this.asked = this.passed;
    // (The empty line ends one the last socket was cut off in.)
    this.raw(`\nr ${this.word} ${this.asked}\n`);
    await answer;
    this.flush();
  }

  private flush(): void {
    for (const p of this.pieces) this.sendPiece(p);
    if (this.inputOver) this.say(`z ${this.sent}`);
    if (this.stopping) this.say(`s ${this.stopping.slice(3)}`);
  }

  private stuckAt = -1;
  private nudge(): void {
    const at = this.pieces[0]?.at ?? -1;
    if (at >= 0 && at === this.stuckAt && !this.word) this.flush();
    this.stuckAt = at;
  }

  private control(text: string): void {
    if (this.execId) return;
    const v = JSON.parse(text) as { type?: unknown; session_id?: unknown };
    if (v.type !== 'session_info' || (typeof v.session_id !== 'string' && typeof v.session_id !== 'number')) return;
    this.execId = String(v.session_id);
    this.answered?.();
    this.nameIt();
  }

  private frame(bytes: Buffer): void {
    // 2 is the shim's own stderr, which only ever has node's complaints; 3 its
    // end, which comes after its program's unless something stopped it.
    if (bytes[0] === 3) return this.stopping === 'SIGKILL' ? this.finish(null, 'SIGKILL') : this.finish(null, null, new SpriteLostError(GONE));
    if (bytes[0] === 2) this.o.log.warn("the program at a Sprite's end said something", { threadId: this.o.threadId, bytes: bytes.length });
    if (bytes[0] !== 1) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, bytes.subarray(1)]) : bytes.subarray(1);
    if (this.word) {
      // Until its answer, it's what Sprites kept, from anywhere in a record.
      const mark = Buffer.from(`\nR ${this.word} `);
      const at = this.buf.indexOf(mark);
      const end = at < 0 ? -1 : this.buf.indexOf(10, at + mark.length);
      if (end < 0) {
        if (at >= 0 && this.buf.length - at > mark.length + 20) throw new Error('no answer');
        this.buf = Buffer.from(this.buf.subarray(at < 0 ? Math.max(0, this.buf.length - mark.length) : at));
        return;
      }
      const taken = this.buf.toString('latin1', at + mark.length, end);
      this.buf = this.buf.subarray(end + 1);
      this.word = undefined;
      // What came and wasn't passed on comes again. Kept till now, as it may
      // have how the program ended, and there may have been no answer.
      this.waiting = [];
      this.waitingSize = 0;
      this.last = this.asked;
      this.took(taken);
      this.answered?.();
      if (this.passed > this.asked) this.say(`a ${this.passed}`);
    }
    while (!this.over && this.record());
  }

  // One record, or false until the rest of it has come.
  private record(): boolean {
    const end = this.buf.subarray(0, 64).indexOf(10);
    if (end < 0) {
      if (this.buf.length >= 64) throw new Error('not a record');
      return false;
    }
    const [type, a, b, ...more] = this.buf.toString('latin1', 0, end).split(' ');
    if (type === 'k' && b === undefined) {
      this.buf = this.buf.subarray(end + 1);
      this.took(a ?? '');
      return true;
    }
    const n = Number(a);
    const size = Number(b);
    if (!/^[oex]$/.test(type!) || more.length || n !== this.last + 1 || !Number.isInteger(size) || size < 0 || size > MAX_RECORD) throw new Error('not a record');
    if (this.buf.length < end + 1 + size) return false;
    const data = Buffer.from(this.buf.subarray(end + 1, end + 1 + size));
    this.buf = this.buf.subarray(end + 1 + size);
    this.last = n;
    if (type === 'o' && !this.spoke) {
      this.spoke = true;
      this.o.onSpoke?.();
    }
    if (n <= this.passed) return true;
    this.waiting.push({ n, type: type!, data });
    this.waitingSize += size;
    if (this.waitingSize + this.stdout.readableLength > MAX_WAITING || this.waiting.length > MAX_RECORDS) throw new Error('more than was asked for');
    this.pass();
    return !this.over;
  }

  // On to whoever reads it, as far as they'll take it. Said once it's been
  // passed on: until then it's held back there.
  private pass(): void {
    const was = this.passed;
    let end: Buffer | undefined;
    while (!this.held && !this.full && this.waiting.length) {
      const { n, type, data } = this.waiting.shift()!;
      this.passed = n;
      this.waitingSize -= data.length;
      if (type === 'x') end = data;
      if (type === 'e') this.stderr(data);
      if (type !== 'o' || !data.length) continue;
      const nl = data.lastIndexOf(10);
      this.lineSize = nl < 0 ? this.lineSize + data.length : data.length - nl - 1;
      if (this.lineSize > MAX_LINE) return this.stopFor(new Error('a line too long'));
      this.full = !this.stdout.push(data);
    }
    if (this.passed !== was) this.say(`a ${this.passed}`);
    if (end) this.exited(end);
  }

  private exited(data: Buffer): void {
    try {
      this.finish(...howItEnded(data));
    } catch (e) {
      this.stopFor(e);
    }
  }

  private stderr(data: Buffer): void {
    const lines = (this.errText + data.toString('utf8')).split('\n');
    this.errText = lines.pop()!.slice(-64 * 1024);
    for (const l of lines) this.o.onStderr(l.slice(0, 4096));
  }

  private unshiftInput(header: Buffer): void {
    // Before whatever the SDK has written meanwhile.
    const waiting = this.pieces;
    this.pieces = [];
    this.sent = 0;
    this.unsent = 0;
    for (const m of this.messages) m.end += header.length;
    this.input(header);
    for (const p of waiting) this.input(p.data);
  }

  private input(chunk: Buffer): void {
    for (let i = 0; i < chunk.length; i += PIECE) {
      const p = { at: this.sent, data: chunk.subarray(i, i + PIECE) };
      this.sent += p.data.length;
      this.unsent += p.data.length;
      this.pieces.push(p);
      this.sendPiece(p);
    }
  }

  private whenRoom(done: () => void): void {
    if (this.unsent < WINDOW || this.over) done();
    else this.room = done;
  }

  // How much input it has.
  private took(text: string): void {
    const taken = Number(text);
    if (!/^\d{1,16}$/.test(text) || taken > this.sent) throw new Error('more input than there was');
    this.given = Math.max(this.given, taken);
    while (this.messages[0] && this.messages[0].end <= this.given) this.heardIds.add(this.messages.shift()!.id);
    while (this.pieces[0] && this.pieces[0].at + this.pieces[0].data.length <= taken) this.unsent -= this.pieces.shift()!.data.length;
    if (this.unsent >= WINDOW) return;
    const { room } = this;
    this.room = undefined;
    room?.();
  }

  private sendPiece(p: Piece): void {
    this.say(`i ${p.at} ${p.data.length} ${p.data.toString('base64')}`);
  }

  // Nothing is said until it has started or answered: it's all said again then.
  private say(line: string): boolean {
    return this.execId !== undefined && !this.word && this.raw(`${line}\n`);
  }

  private raw(text: string): boolean {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(Buffer.concat([Buffer.from([0]), Buffer.from(text, 'latin1')]));
    return true;
  }

  private finish(code: number | null, signal: NodeJS.Signals | null, failure?: Error): void {
    if (this.over) return;
    // It had said how it ended, and whoever reads this hadn't got to that: so
    // that's how, whatever became of the shim and the connection after.
    const end = failure && this.waiting.find((w) => w.type === 'x');
    if (end) {
      try {
        [code, signal] = howItEnded(end.data);
        failure = undefined;
      } catch {
        // Not how anything ends: lost, as it was.
      }
    }
    this.over = true;
    clearInterval(this.stalled);
    this.failure = failure;
    this.exitCode = failure ? 1 : code;
    this.signalCode = signal;
    this.room?.();
    this.pieces = [];
    // (What came before it went is still said.)
    for (const { type, data } of this.waiting) {
      if (type === 'e') this.stderr(data);
      if (type === 'o' && data.length) this.stdout.push(data);
    }
    if (this.errText) this.o.onStderr(this.errText.slice(0, 4096));
    this.waiting = [];
    this.stdout.push(null);
    this.stdin.destroy();
    this.o.log.info('a program in a Sprite ended', { threadId: this.o.threadId, sprite: this.name, code: this.exitCode, signal, ...(failure ? { error: failure.message } : {}) });
    // Once the last thing said to it has gone.
    const { ws } = this;
    this.ws = undefined;
    if (ws) {
      ws.close(1000);
      setTimeout(() => ws.terminate(), 2000).unref();
    }
    setImmediate(() => this.emit('exit', this.exitCode, signal));
  }
}
