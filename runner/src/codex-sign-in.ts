// Codex's own sign-in on the owner's cloud runner (docs/protocol/cloud-start.md,
// "Codex"). OpenAI wants one sign-in per machine, so none is copied from the
// Mac: Codex asks ChatGPT for a one-time code, the person enters it on
// OpenAI's page, and Codex writes the login it gets to this machine's disk.
// Nothing here reads that file, and what Codex says when it fails isn't
// passed on, only which of a few things went wrong.
//
// It signs in to a folder of its own first, as whose login it is isn't known
// until it's done: then the file goes to that account's login if there's one
// here already, or becomes a new login, so signing in to another account
// never takes one away.
//
// Each go has an id, which every answer says and a cancel names: calls can
// come late or twice (commands wait for this machine), so one meant for a go
// that's over does nothing to the next.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Account } from './protocol.ts';
import type { Logger } from './log.ts';
import { renameWithRetry } from './fsutil.ts';
import { ownFolderIn, realFolder } from './login-share.ts';

/** `off`: OpenAI wouldn't give a code at all. `expired`: nobody finished with it in time, which is also all Codex hears when the account has device codes switched off. */
export type CodexSignInFailure = 'off' | 'expired' | 'other';
export type CodexSignInState = { state: 'starting' | 'waiting' | 'signedIn' | 'idle' | 'failed'; attempt?: string; code?: string; url?: string; email?: string; reason?: CodexSignInFailure };
/** `attempt`: the go it's about. `replaces`, on a start: the one to stop first, for a new code. */
export type CodexSignInAsk = { action: 'start' | 'check' | 'cancel'; attempt?: string; replaces?: string };
export type CodexIdentity = { email?: string; plan?: string };

/** An email as OpenAI has them. Anything else in one Cloud says isn't shown: it could pass for another. */
export const PLAIN_EMAIL = /^[!-?A-~]{1,100}@[!-?A-~]{1,100}$/;
export const ATTEMPT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type CodexSignInDeps = {
  accountsDir: string;
  // Codex's own (~/.codex): the one login folder that isn't in accountsDir.
  mainDir?: string;
  accounts(): Account[];
  // Codex's sign-in, writing to `home`: says the code once, then as soon as
  // Codex does that it was approved, and resolves with whose it is, or
  // rejects once stopped, in both cases after Codex has gone
  // (adapters/codex/adapter.ts).
  signIn(home: string, on: { code(code: string, url: string): void; approved(): void }, signal: AbortSignal): Promise<CodexIdentity>;
  // Whose login is in that folder now, from Codex; undefined if it can't tell.
  whose(dir: string): Promise<string | undefined>;
  // A login is there now, or has been signed in to again.
  added(accountId: string, who: CodexIdentity, fresh: boolean): void;
  log: Logger;
};

const TIMES = {
  // Codex can take a while to start from a slow disk, and everything else
  // asked of this runner waits behind the answer: past this it's `starting`.
  answerMs: 8_000,
  // To get a code at all.
  codeMs: 2 * 60_000,
  // Codex gives up on a code after 15 minutes, and doesn't say so beforehand.
  // One that hasn't by now is stuck, and would keep this machine up for good.
  lifeMs: 16 * 60_000,
};
const PARTIAL = '.codex-signing-in-';

type Going = {
  id: string;
  abort: AbortController;
  code?: { code: string; url: string };
  timer?: NodeJS.Timeout;
  // Codex says it was approved: past stopping, whatever's asked, until the login is where it belongs.
  approved?: true;
  // Codex has gone, and its folder with it.
  over: Promise<void>;
};

function failureOf(e: unknown): CodexSignInFailure {
  const said = e instanceof Error ? e.message : String(e);
  if (/not enabled for this Codex server/i.test(said)) return 'off';
  return /timed out after \d+ minutes|expired/i.test(said) ? 'expired' : 'other';
}

export class CodexSignIn {
  private going?: Going;
  private last?: CodexSignInState;
  // Every one begun so far: the next waits for it.
  private before: Promise<void> = Promise.resolve();
  private deps: CodexSignInDeps;
  private times: typeof TIMES;
  constructor(deps: CodexSignInDeps, times: Partial<typeof TIMES> = {}) {
    this.deps = deps;
    this.times = { ...TIMES, ...times };
    this.clearPartials();
  }

  /** A code is out, or on its way: the runner stays up for it. */
  waiting(): boolean {
    return Boolean(this.going);
  }

  async signIn({ action, attempt, replaces }: CodexSignInAsk): Promise<CodexSignInState> {
    const { going } = this;
    if (action === 'check') return !attempt || attempt === going?.id || attempt === this.last?.attempt ? this.now() : { state: 'idle' };
    if (action === 'cancel') {
      if (!going || attempt !== going.id) return attempt && attempt === this.last?.attempt ? this.now() : { state: 'idle' };
      // It has been approved: whose login it is, is the answer.
      if (going.approved) return this.settled(going);
      this.end(going, undefined);
      return { state: 'idle' };
    }
    // Asked for again after a lost answer, it's the one that's going.
    if (going && replaces !== going.id) return this.now();
    if (going?.approved) return this.settled(going);
    // What the new code was to replace was approved first.
    if (!going && replaces && this.last?.attempt === replaces && this.last.state === 'signedIn') return this.now();
    if (going) this.end(going, undefined);
    return this.start();
  }

  /** The runner is stopping. (One approved is left to finish, if there's time.) */
  stop(): void {
    if (this.going && !this.going.approved) this.end(this.going, undefined);
  }

  private now(): CodexSignInState {
    const { going } = this;
    if (going) return { attempt: going.id, ...(going.code ? { state: 'waiting', ...going.code } : { state: 'starting' }) };
    return this.last ?? { state: 'idle' };
  }

  private async settled(going: Going): Promise<CodexSignInState> {
    await within(going.over, this.times.answerMs);
    return this.now();
  }

  // Codex goes in its own time: what's next waits for that, and nothing it
  // says from here counts.
  private end(going: Going, last: CodexSignInState | undefined): void {
    if (this.going !== going) return;
    this.going = undefined;
    this.last = last && { attempt: going.id, ...last };
    clearTimeout(going.timer);
    going.abort.abort();
  }

  private limit(going: Going, ms: number, reason: CodexSignInFailure): void {
    clearTimeout(going.timer);
    going.timer = setTimeout(() => {
      if (this.going !== going || going.approved) return;
      this.deps.log.info("Codex's sign-in was given up on", { reason });
      this.end(going, { state: 'failed', reason });
    }, ms);
  }

  private async start(): Promise<CodexSignInState> {
    this.last = undefined;
    const going: Going = { id: crypto.randomUUID(), abort: new AbortController(), over: Promise.resolve() };
    this.going = going;
    this.limit(going, this.times.codeMs, 'other');
    let coded: () => void = () => {};
    const code = new Promise<void>((resolve) => (coded = resolve));
    going.over = this.before
      .then(() => this.run(going, coded))
      .catch((e: unknown): CodexSignInState => {
        const reason = failureOf(e);
        if (this.going === going) this.deps.log.info("Codex's sign-in ended without a login", { reason });
        return { state: 'failed', reason };
      })
      .then((end) => this.end(going, end));
    this.before = going.over;
    await within(Promise.race([code, going.over]), this.times.answerMs);
    return this.now();
  }

  private async run(going: Going, coded: () => void): Promise<CodexSignInState> {
    const { accountsDir } = this.deps;
    const { signal } = going.abort;
    signal.throwIfAborted();
    this.clearPartials();
    fs.mkdirSync(accountsDir, { recursive: true, mode: 0o700 });
    const home = path.join(accountsDir, PARTIAL + crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(home, { mode: 0o700 });
    try {
      const who = await this.deps.signIn(home, {
        code: (code, url) => {
          if (this.going !== going) return;
          going.code = { code, url };
          this.limit(going, this.times.lifeMs, 'expired');
          coded();
        },
        approved: () => {
          if (this.going !== going) return;
          going.approved = true;
          clearTimeout(going.timer);
        },
      }, signal);
      signal.throwIfAborted();
      if (!who.email) throw new Error("Codex didn't say whose login it is");
      await this.keep(home, who, who.email);
      return { state: 'signedIn', email: who.email };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  // Only the login's file moves: the rest of the folder is what one short
  // run of Codex left there.
  private async keep(home: string, who: CodexIdentity, email: string): Promise<void> {
    const from = path.join(home, 'auth.json');
    if (!fs.lstatSync(from, { throwIfNoEntry: false })?.isFile()) throw new Error("Codex didn't write the login");
    fs.chmodSync(from, 0o600);
    for (const a of this.deps.accounts()) {
      if (a.provider !== 'codex' || a.email?.toLowerCase() !== email.toLowerCase() || !(await this.replace(from, a.configDir, email))) continue;
      this.deps.log.info('signed in to Codex', { accountId: a.id, again: true });
      return this.deps.added(a.id, who, false);
    }
    const taken = new Set([...fs.readdirSync(this.deps.accountsDir), ...this.deps.accounts().map((a) => a.id)]);
    let n = 1;
    while (taken.has(`codex-${n}`)) n++;
    const id = `codex-${n}`;
    const dir = path.join(this.deps.accountsDir, id);
    fs.mkdirSync(dir, { mode: 0o700 });
    renameWithRetry(from, path.join(dir, 'auth.json'));
    this.deps.log.info('signed in to Codex', { accountId: id, again: false });
    this.deps.added(id, who, true);
  }

  // Which account a folder has is remembered from the last look, and agents
  // here may have changed it, or made it a link. So it's looked at again, and
  // the login there is only replaced by another of the same account's: if
  // that can't be told, this one gets a folder of its own.
  private async replace(from: string, dir: string, email: string): Promise<boolean> {
    const to = path.join(dir, 'auth.json');
    const ours = () => ownFolderIn(dir, this.deps.accountsDir) || (path.resolve(dir) === this.deps.mainDir && realFolder(dir));
    // What's there: nothing, a file, or something else.
    const there = (): string | undefined => {
      const f = fs.lstatSync(to, { throwIfNoEntry: false });
      return !f ? 'none' : f.isFile() ? [f.ino, f.mtimeMs, f.size].join() : undefined;
    };
    if (!ours()) return false;
    const was = there();
    if (!was) return false;
    if (was !== 'none' && (await this.deps.whose(dir).catch(() => undefined))?.toLowerCase() !== email.toLowerCase()) return false;
    if (!ours() || there() !== was) return false;
    renameWithRetry(from, to);
    return true;
  }

  // One a runner that stopped part way left behind, which can hold a login.
  private clearPartials(): void {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.deps.accountsDir);
    } catch {
      return;
    }
    for (const n of names) if (n.startsWith(PARTIAL)) fs.rmSync(path.join(this.deps.accountsDir, n), { recursive: true, force: true });
  }
}

async function within(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([p, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}
