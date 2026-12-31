// A Sprite of its own for each Claude thread the main Mac starts on the
// owner's cloud runner (docs/cloud-runner.md, "A Sprite for each thread"): a
// small Fly machine with a fresh clone of the repo, which sleeps while nothing
// runs in it. The runner stays on the Cloud machine and drives the Claude in
// there (sprite-process.ts) as it would one here; nothing of Threadbear's runs
// in a Sprite.
//
// This is the list of which thread has which, and each one's life: made for a
// new thread (cloud-folders.ts asks, and falls back to a copy on Cloud's own
// machine), found again after a restart, and removed two weeks after its thread
// was put away, once origin has everything in it. One runner has the list: Cloud's
// takes no other's place while that runs (scripts/fly-runner.sh).
//
// One thread works in each. Its Claude is signed in there, and whatever runs in
// it can read that, so another thread's login never joins it.
//
// A thread's folder has the same path here and there. Here it's empty, and
// only marks the place: what the runner reads of a folder it reads as
// nothing, and no path from a Sprite is ever opened on this machine.
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { atomicWriteFileSync, readRegular } from './fsutil.ts';
import { SECRET_TTL_MS } from './secrets.ts';
import { isInside } from './patches.ts';
import { realpath } from './worktrees.ts';
import type { Logger } from './log.ts';
import type { Repo } from './clone-repo.ts';
import { SAVED_DAYS } from './cloud-folders.ts';
import { SessionNetworkError, type SpriteHost } from './adapters/types.ts';
import { fitsName, isGone, isRefused, SpritesError, type Ran, type SpritesClient } from './sprites-api.ts';
import { SpriteLostError, SpriteProcess } from './sprite-process.ts';
import { CLAUDE, claudeAt, EXPIRE, KEPT, LOOSE, MISSING, READ, SETUP, STAGED, UNPACK, WHY } from './sprite-scripts.ts';
import type { Account, LooseEnd } from './protocol.ts';
import type { SpritePlace } from './sprite-tools.ts';

// `mine`: the agent's own, wherever it goes.
type Shared = { bytes: Buffer; mode: number; mine?: true };
type SpriteRecord = {
  name: string;
  // The checkout's folder, there and here. '' for one found with nothing here to say whose it was.
  dir: string;
  origin: string;
  // The branch it was asked to start on.
  branch: string;
  // `making`: never ready, so no Claude has run in it. `removing`: Fly has been
  // or is about to be told to, and nothing starts there. `gone`: made again if
  // its thread comes back.
  state: 'making' | 'ready' | 'removing' | 'gone';
  // Not made yet, and for a thread started in the folder of the one with this
  // id: it starts where that one is.
  beside?: string;
  // Why that one works on Cloud's own machine instead, when its login can't in a Sprite.
  here?: string;
  // What its thread was told of how it starts.
  note?: string;
  // When its thread last asked for it, or it was last looked at to go.
  at: number;
  // Since when no thread here wants it: put away, deleted, or none that's known.
  leaving?: number;
  // The branch it was on when it went.
  left?: string;
  // Not by Cloud's doing, so with whatever was in it.
  lost?: true;
  // When it was given the oldest answer to ask_secret that may still be there.
  secrets?: number;
  // The machine and login its last Claude ran on, by id. None while another's first is on its way.
  login?: string;
};

/** What a thread's folder is once made: where, where in it the thread works, and on which branch. `first`: it had none before. */
export type Restored = { dir: string; cwd: string; branch?: string; lost?: true; first?: true; note?: string };

export type CloudSpritesDeps = {
  client: Pick<SpritesClient, 'prefix' | 'create' | 'get' | 'destroy' | 'list' | 'run' | 'put' | 'socket' | 'kill'>;
  // Which thread each is for, on disk.
  file: string;
  // Where their folders are marked, on the Cloud machine and in each: nothing else's.
  root: string;
  log: Logger;
  now(): number;
  // GitHub's token for this machine's sign-in, and who that is.
  gitHubToken(): Promise<string | undefined>;
  gitUser(): Promise<{ name: string; email: string } | undefined>;
  // The Claude Code this machine has, which the SDK here goes with.
  claudeVersion(): string | undefined;
  // The Claude folder whose rules and skills every thread here has.
  claudeDir: string;
  // Where answers to ask_secret are on this machine (secrets.ts): the only files of it that may go in as they are.
  answers(): string[];
  // cloud-folders.ts's.
  uses(dir: string, except?: string): 'working' | 'away' | undefined;
  thread(id: string): 'open' | 'archived' | undefined;
  // This machine, by Fly's id: another once Cloud has moved.
  machine: string;
};

/** The home folder in a Sprite. */
const HOME = '/home/sprite';
// How long Fly leaves a quiet one awake.
const AWAKE_MS = 30_000;
// What a Sprite's Claude is let go after, once quiet: it can't sleep before.
export const SPRITE_IDLE_MS = 20_000;
export const SPRITE_CLAUDE_ONLY = 'This folder is in a Sprite, which only Claude threads can work in for now. Pick a Claude login or pool, or start a new thread for this repo.';
export const SPRITE_ONE_THREAD = "This folder is in another thread's Sprite, and only that thread can work there. Start a new thread for this repo, which gets one of its own.";
/** What an agent is told of where it is. */
export const SPRITE_STAYS = 'This thread works in its own Sprite, and stays in it. Push its work, then start a new thread for the other folder.';
export const SPRITE_NO_TOKEN = "A thread in its own Sprite signs in with a Claude login's year-long token, and that login has none on Cloud. Make one with Year-long token\u2026 on its row in Settings, or pick a Claude login that has one.";
export const SPRITE_NO_LOGINS = "A thread in its own Sprite can't pick a login, a pool or another provider's model, for itself or another thread. The user can, in the app.";
export const SPRITE_BRIEF = `[Threadbear] You're working in a Linux machine of this thread's own (a Fly Sprite), with your own checkout of the repo and sudo. Install what you need. Most of its memory shows as used while it's idle: Fly holds that back and returns it within a couple of seconds of a program needing it, so don't avoid a big build because of it. git and gh are signed in to GitHub if the user has connected it. The machine sleeps soon after your turn ends, and with it anything you left running: the user can't open a server you start here, so show them things as files, pictures or pages. The user's own computer and its files aren't here. Other threads can't work in it, and you can't start any from here. Keep the projects you're in and their tasks up to date as usual. Anything you do to another thread, or to another project or its tasks, stops for the user's OK each time, as does changing a project's links or cutting most of its goals or notes, so do those only when they ask. You can't save to the memory vault: put what's worth remembering in your reply. Once this thread is archived the machine is kept for two weeks, then goes when everything is committed and on origin, so push work worth keeping.`;
const SETUP_MS = 10 * 60_000;
const CLAUDE_MS = 5 * 60_000;
const KEPT_MS = 4 * 60_000;
// Put away and brought back within this, a thread has its Sprite and session as
// they were: as long as a copy's git history is kept (cloud-copies.ts), and
// about 2 cents a GB a month asleep.
const LEAVE_MS = SAVED_DAYS * 24 * 60 * 60_000;
// One that had to stay is looked into again after this.
const LOOK_AGAIN_MS = 24 * 60 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const BRANCH = /^[^\s~^:?*[\\\x00-\x1f\x7f-][^\s~^:?*[\\\x00-\x1f\x7f]{0,250}$/;
// The user's own for Claude, of what's in its folder: never its sign-in, settings (hooks and paths of this machine) or sessions.
const CLAUDE_FILES = ['CLAUDE.md', 'rules', 'rule-topics', 'skills', 'commands', 'agents'];
const MAX_SHARED = 10 * 1024 * 1024;
const MAX_SHARED_FILES = 2_000;
const MAX_SECRET = 1024 * 1024;
// git asks this for GitHub's token, which is only in the environment.
const GITHUB_HELPER = '!f() { [ "$1" = get ] && printf "username=x-access-token\\npassword=%s\\n" "$GH_TOKEN"; }; f';

// There's none yet, or no more: its thread's next turn makes it.
const unmade = (r: SpriteRecord) => r.state === 'gone' || r.beside !== undefined;

const onGitHub = (origin: string) => /^https:\/\/github\.com\//i.test(origin);

const RENEW = "Nothing in it is lost. Renew the key in Settings > Runners, and this carries on by itself.";

// What of the Fly account is in the way, when that's what it is: its limits, its
// plan or paying for it, which a new key wouldn't help.
function accountTrouble(e: unknown): { why: string; fix: string } | undefined {
  if (!(e instanceof SpritesError)) return undefined;
  if (/spend_limit/.test(e.code)) return { why: "Fly's spending limit has been reached", fix: 'Raise it on fly.io to get Sprites going again.' };
  if (e.code === 'org_limit_exceeded' || e.code === 'free_plan_limit') return { why: 'Your Fly account has as many Sprites as it may have at once', fix: 'Its plan on fly.io says how many.' };
  if (e.status === 402 || (e.status === 403 && !isRefused(e))) return { why: `Fly won't run Sprites for your account just now (${e.code})`, fix: 'Its plan or billing may need a look on fly.io.' };
  return undefined;
}

/** Why a new thread on this login has none, for it to say. */
export const noneOn = (a: Account): string =>
  a.provider === 'claude'
    ? `${a.title} has no year-long token on Cloud, which a Sprite needs, so this started on Cloud's own machine. Make one with Year-long token\u2026 on its row in Settings.`
    : "Only Claude works in a Sprite for now, so this started on Cloud's own machine.";

/** Why a new thread has none, for it to say. */
function noneFor(e: unknown): string {
  const here = "so this started on Cloud's own machine.";
  if (e instanceof SpritesError && e.code === 'keyExpired') return `Cloud's key for Sprites has run out, ${here} Renew the key in Settings > Runners.`;
  if (isRefused(e)) return `Fly turned down Cloud's key for Sprites, ${here} Renew the key in Settings > Runners.`;
  const account = accountTrouble(e);
  return account ? `${account.why}, ${here} ${account.fix}` : `Cloud couldn't get a Sprite ready, ${here}`;
}

/** In words for the thread, and whether trying again could help. */
function spriteTrouble(e: unknown): Error {
  const lost = (text: string) => new SessionNetworkError(text, { cause: e });
  if (e instanceof SpriteLostError) return lost(`${e.message} The thread carries on by itself once it's back.`);
  if (!(e instanceof SpritesError)) return e instanceof Error ? e : new Error(String(e));
  const account = accountTrouble(e);
  switch (e.code) {
    case 'keyUnknown':
      return lost("Cloud couldn't reach your backend for its Sprites key, so this thread's Sprite can't be reached yet. Nothing in it is lost, and it's tried again by itself.");
    case 'keyExpired':
      return lost(`Cloud's key for Sprites has run out, so this thread's Sprite can't be reached. ${RENEW}`);
    case 'noKey':
      return lost(`Cloud has no key for Sprites now, so this thread's Sprite can't be reached. ${RENEW}`);
    default:
      if (isGone(e)) return lost("This thread's Sprite isn't on Fly any more. The thread gets a fresh one, with its repo as origin has it.");
      return isRefused(e)
        ? lost(`Fly turned down Cloud's key for Sprites, so this thread's Sprite can't be reached. ${RENEW}`)
        : account ? lost(`${account.why}, so this thread's Sprite can't start. Nothing in it is lost, and it's tried again by itself. ${account.fix}`)
        : lost(`This thread's Sprite can't be reached right now (${e.code}). Nothing in it is lost, and it's tried again by itself.`);
  }
}

// What Cloud was told, for the log: never what a Sprite printed.
const failed = (what: string, r: Ran) => new Error(`${what} ended with ${r.code}`);

// What a Sprite has been given since this runner started.
type Given = { version?: string; files?: string; shared: Set<string> };

const ended = (p: SpriteProcess) => p.exitCode !== null || p.signalCode !== null;

export class CloudSprites {
  private deps: CloudSpritesDeps;
  readonly root: string;
  private tails = new Map<string, Promise<unknown>>();
  private going = 0;
  // What each has been given since this runner started: its Claude's version, and the user's files.
  private given = new Map<string, Given>();
  // What its thread and git have signed in with in each. Kept once it's gone:
  // the last of what its Claude said may still be being read.
  private tokens = new Map<string, Set<string>>();
  // Claudes running in each, and when the last one ended. What it had on its done card then.
  private awake = new Map<string, { running: number; at: number }>();
  private loose = new Map<string, LooseEnd[]>();
  // The Claude last started in each: only one at a time is.
  private procs = new Map<string, SpriteProcess>();
  // How often a thread has asked for each: one asked for since it was looked into doesn't go.
  private asks = new Map<string, number>();
  constructor(deps: CloudSpritesDeps) {
    this.deps = deps;
    this.root = path.resolve(deps.root);
  }

  /** Making one, or seeing to one: the runner stays up for it. */
  busy(): boolean {
    return this.going > 0;
  }

  /** Whether a folder is in a Sprite. By its path alone, so one nothing is known of is never taken for a folder here. */
  holds(dir: string): boolean {
    const at = path.resolve(dir);
    return at === this.root || at.startsWith(this.root + path.sep);
  }

  /** The thread whose Sprite a folder is in, the only one that may work there: by its path alone, as holds() is. */
  owner(dir: string): string | undefined {
    return this.holds(dir) ? path.relative(this.root, path.resolve(dir)).split(path.sep)[0] : undefined;
  }

  /** Whether a thread has a Sprite, or had one that isn't gone yet: for one that has been deleted. */
  has(threadId: string): boolean {
    return Object.hasOwn(this.all(), threadId);
  }

  private asked(id: string): void {
    this.asks.set(id, (this.asks.get(id) ?? 0) + 1);
  }

  // One thing at a time for each.
  private inTurn<T>(id: string, f: () => Promise<T>): Promise<T> {
    this.going++;
    const run = (this.tails.get(id) ?? Promise.resolve()).then(f).finally(() => this.going--);
    const tail = run.catch(() => {}).then(() => {
      if (this.tails.get(id) === tail) this.tails.delete(id);
    });
    this.tails.set(id, tail);
    return run;
  }

  private all(): Record<string, SpriteRecord> {
    try {
      return JSON.parse(fs.readFileSync(this.deps.file, 'utf8')) as Record<string, SpriteRecord>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
  }

  private set(id: string, rec: SpriteRecord | undefined): void {
    const { [id]: _was, ...rest } = this.all();
    atomicWriteFileSync(this.deps.file, JSON.stringify(rec ? { ...rest, [id]: rec } : rest, null, 2) + '\n', 0o600);
  }

  private holding(dir: string): { id: string; rec: SpriteRecord } | undefined {
    if (!this.holds(dir)) return undefined;
    const at = path.resolve(dir);
    const found = Object.entries(this.all()).find(([, r]) => r.dir && (at === r.dir || at.startsWith(r.dir + path.sep)));
    return found && { id: found[0], rec: found[1] };
  }

  /** The Sprite's checkout a folder is in, and whether it has gone. */
  copyAt(dir: string): { dir: string; base: string; gone: boolean } | undefined {
    const found = this.holding(dir);
    return found && { dir: found.rec.dir, base: found.rec.dir, gone: unmade(found.rec) || found.rec.state === 'removing' };
  }

  /**
   * Where a new thread started in another's folder works instead: the same part
   * of the repo, in a Sprite of its own. By its path alone: nothing is made.
   */
  beside(dir: string, id: string): string | undefined {
    const found = this.holding(dir);
    return found && UUID.test(id) && !this.has(id) ? path.join(this.root, id, path.relative(path.join(this.root, found.id), path.resolve(dir))) : undefined;
  }

  /** That thread is there: its first turn makes the Sprite (restore), or gives it a copy on Cloud's own machine for the reason in `here`. */
  startBeside(dir: string, id: string, here?: string): void {
    const { id: other, rec } = this.holding(dir)!;
    this.set(id, { name: rec.name.slice(0, -36) + id, dir: path.join(this.root, id, path.basename(rec.dir)), origin: rec.origin, branch: rec.branch, state: 'gone', beside: other, ...(here ? { here } : {}), at: this.deps.now() });
  }

  /** Whether a new thread's folder is only where it was started: it works on Cloud's own machine. */
  goesHere(dir: string): boolean {
    return this.holding(dir)?.rec.here !== undefined;
  }

  /**
   * A Sprite for a new thread: its folder, or why there's none, for it to
   * start on Cloud's own machine instead (undefined when there's no key at
   * all, which isn't worth saying). Throws when it can't be told whether there
   * is, so that it waits. Asked again, it's the same one. `other`: the branch
   * to start on when origin hasn't the repo's.
   */
  async make(id: string, repo: Repo, other?: string): Promise<{ top: string; note?: string } | { no: string } | undefined> {
    if (!UUID.test(id) || !/^https:\/\/[^\s@]+$/i.test(repo.origin)) return undefined;
    let prefix: string | undefined;
    try {
      prefix = await this.deps.client.prefix();
    } catch (e) {
      if (e instanceof SpritesError && e.code === 'keyExpired') return { no: noneFor(e) };
      throw e;
    }
    if (!prefix) return undefined;
    // Said once here rather than by Fly for each thread, as this is what's wrong with all of them.
    if (!fitsName(prefix + id)) {
      this.deps.log.error("the start this Cloud's Sprites' names have is too long, or not one Sprites takes, so none can be made", { prefix });
      return { no: "Cloud couldn't get a Sprite ready, so this started on Cloud's own machine." };
    }
    this.asked(id);
    return this.inTurn(id, async () => {
      const had = this.all()[id];
      if (had?.state === 'removing') return { no: "This thread's Sprite is being removed, so this started on Cloud's own machine." };
      if (had?.state === 'ready' && had.origin === repo.origin) {
        this.set(id, { ...had, at: this.deps.now(), leaving: undefined });
        return { top: had.dir, ...(had.note ? { note: had.note } : {}) };
      }
      // Another repo's work is in it: never made over.
      if (had?.state === 'ready') return { no: "This thread's Sprite has something else in it, so this started on Cloud's own machine." };
      const base = path.basename(repo.origin.replace(/\.git\/?$/i, '').replace(/\/+$/, '')).replace(/[^\w.-]/g, '').replace(/^[.-]+/, '') || 'repo';
      // Known before it's there, so none is ever left that nothing clears up.
      const rec: SpriteRecord = { name: `${prefix}${id}`, dir: path.join(this.root, id, base), origin: repo.origin, branch: repo.baseBranch, state: 'making', ...(had?.beside ? { beside: had.beside } : {}), at: this.deps.now() };
      this.set(id, rec);
      let made = false;
      try {
        made = await this.deps.client.create(rec.name);
        const { on, sub } = await this.setUp(rec, [repo.baseBranch, ...(other ? [other] : [])], repo.subfolder);
        const note = on === repo.baseBranch ? undefined : `${repo.baseBranch} isn't on origin, so this started ${on ? `on ${on}` : 'with no files'}.`;
        this.mark(rec.dir, sub ? repo.subfolder : '');
        this.set(id, { ...rec, state: 'ready', beside: undefined, ...(note ? { note } : {}), at: this.deps.now() });
        return { top: rec.dir, ...(note ? { note } : {}) };
      } catch (e) {
        this.deps.log.warn('could not make a Sprite for a thread', { threadId: id, error: String(e) });
        // Just made, so there's nothing in it but what setting up put there. One
        // that was there before is looked into first (look).
        if (made || (await this.hasGone(rec.name).catch(() => false))) await this.destroy(id, rec, rec.beside !== undefined).catch((e2: unknown) => this.deps.log.warn('could not remove a Sprite that came to nothing', { threadId: id, error: String(e2) }));
        return { no: noneFor(e) };
      }
    });
  }

  private async setUp(rec: SpriteRecord, branches: string[], subfolder: string): Promise<{ on?: string; sub: boolean }> {
    const from = Date.now();
    const user = await this.deps.gitUser().catch(() => undefined);
    // Its Claude comes meanwhile. One that doesn't is tried for again as the thread starts.
    const [r] = await Promise.all([
      this.bash(rec, SETUP, [rec.dir, rec.origin, subfolder || '.', user?.name || '-', user?.email || '-', ...branches], { timeoutMs: SETUP_MS }),
      this.claude(rec).catch(() => undefined),
    ]);
    if (r.code !== 0) throw failed('getting the repo ready', r);
    const said = r.stdout.toString('utf8').split('\n');
    const on = said.find((l) => l.startsWith('on '))?.slice(3).trim();
    this.deps.log.info("a thread's Sprite is ready", { sprite: rec.name, setUpMs: Date.now() - from });
    return { ...this.branch(rec, 'on', on), sub: said.includes('sub yes') };
  }

  // A branch's name as it's kept: not one that has something it was given to sign in with in it.
  private branch<K extends string>(rec: SpriteRecord, as: K, name = ''): { [k in K]?: string } {
    return (BRANCH.test(name) && this.clean(rec.name, Buffer.from(name)).equals(Buffer.from(name)) ? { [as]: name } : {}) as { [k in K]?: string };
  }

  // What came from a Sprite with the tokens it was given blotted out. For what
  // prints them by accident: whoever has them there can write them another way.
  private clean(name: string, bytes: Buffer): Buffer {
    let out = bytes;
    for (const token of this.tokens.get(name) ?? []) {
      for (let at = out.indexOf(token); at >= 0; at = out.indexOf(token, at + token.length)) {
        if (out === bytes) out = Buffer.from(bytes);
        out.fill('x', at, at + token.length);
      }
    }
    return out;
  }

  // Its folder here, with nothing in it.
  private mark(dir: string, subfolder: string): void {
    const at = path.resolve(dir, subfolder);
    fs.mkdirSync(at === dir || at.startsWith(dir + path.sep) ? at : dir, { recursive: true, mode: 0o700 });
  }

  // GitHub's token, for a repo there: for the one command it's given to.
  private async gitHub(rec: SpriteRecord): Promise<Record<string, string>> {
    const token = onGitHub(rec.origin) ? await this.deps.gitHubToken().catch(() => undefined) : undefined;
    if (token) this.signedInWith(rec.name, token);
    return { GIT_TERMINAL_PROMPT: '0', ...(token ? { GH_TOKEN: token, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_0: GITHUB_HELPER } : {}) };
  }

  private async bash(rec: SpriteRecord, script: string, args: string[], o: { timeoutMs?: number; maxOutput?: number; plain?: boolean } = {}): Promise<Ran> {
    const { plain, ...opts } = o;
    return this.deps.client.run(rec.name, ['bash', '-c', script, 'threadbear', ...args], { ...opts, ...(plain ? {} : { env: await this.gitHub(rec) }) });
  }

  private had(name: string): Given {
    let had = this.given.get(name);
    if (!had) this.given.set(name, (had = { shared: new Set() }));
    return had;
  }

  private signedInWith(name: string, token: string): void {
    this.tokens.set(name, (this.tokens.get(name) ?? new Set()).add(token));
  }

  // The Claude to run: this machine's version, or the one the image came with.
  private async claude(rec: SpriteRecord): Promise<string> {
    const version = this.deps.claudeVersion();
    if (!version || !VERSION.test(version)) return 'claude';
    const had = this.had(rec.name);
    if (had.version !== version) {
      const r = await this.bash(rec, CLAUDE, [version], { timeoutMs: CLAUDE_MS, plain: true });
      if (r.stdout.toString('utf8').trim() !== 'yes') {
        this.deps.log.warn("could not get this machine's Claude Code into a Sprite; using its own", { sprite: rec.name, version, code: r.code });
        return 'claude';
      }
      had.version = version;
    }
    return `${HOME}/${claudeAt(version)}`;
  }

  // Files put in place in one go. With `list`, those it no longer names go.
  private async put(rec: SpriteRecord, files: Map<string, Shared>, list?: string): Promise<void> {
    const packed = zlib.gzipSync(JSON.stringify(Object.fromEntries([...files].map(([f, { bytes, mode, mine }]) => [f, [bytes.toString('base64'), mode, Boolean(mine)]]))));
    // Root's alone there, and gone once it's unpacked, whatever comes of that.
    const at = `${STAGED}${crypto.randomBytes(8).toString('hex')}`;
    try {
      await this.deps.client.put(rec.name, at, packed, '0600');
      const r = await this.bash(rec, UNPACK, [at, ...(list ? [list] : [])], { plain: true });
      if (r.code !== 0) throw failed('putting files in place', r);
    } catch (e) {
      await this.bash(rec, 'sudo rm -f "$1"', [at], { plain: true }).catch(() => {});
      throw e;
    }
  }

  // Answers to ask_secret and their askpass helpers, by the paths the agent is told.
  private async giveSecret(id: string, files: string[]): Promise<void> {
    const folders = this.deps.answers().map(realpath);
    const given = new Map<string, Shared>();
    for (const file of files) {
      if (!folders.includes(realpath(path.dirname(file)))) throw new Error('not an answer to ask_secret');
      // (Not readRegular, which gives nothing of the runner's secrets: this is one, and it's this thread's.)
      const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > MAX_SECRET) throw new Error('not an answer to ask_secret');
        given.set(file, { bytes: fs.readFileSync(fd), mode: st.mode & 0o111 ? 0o700 : 0o600, mine: true });
      } finally {
        fs.closeSync(fd);
      }
    }
    await this.inTurn(id, async () => {
      const rec = this.all()[id];
      if (rec?.state !== 'ready') throw new Error('no Sprite');
      // Written down first, so that one put there is always one that goes.
      this.set(id, { ...rec, secrets: rec.secrets ?? this.deps.now() });
      await this.put(rec, given);
    });
  }

  // Those a day old go, awake or not.
  private async expire(id: string): Promise<void> {
    const rec = this.all()[id];
    const now = this.deps.now();
    if (rec?.state !== 'ready' || rec.secrets === undefined || now - rec.secrets < SECRET_TTL_MS) return;
    const r = await this.bash(rec, EXPIRE, this.deps.answers(), { plain: true });
    if (r.code !== 0) throw failed("clearing a Sprite's old answers", r);
    // (Later ones have less than a day to go: asked again in an hour.)
    this.set(id, { ...this.all()[id]!, secrets: r.stdout.length ? now - SECRET_TTL_MS + 60 * 60_000 : undefined });
  }

  // The user's rules, skills and commands for Claude.
  private async userFiles(rec: SpriteRecord): Promise<void> {
    const files = new Map<string, Shared>();
    const room = { bytes: MAX_SHARED, left: 0 };
    const tree = realpath(this.deps.claudeDir);
    // Links among them are followed, as Claude would; one to anywhere else isn't, in the same folder or not.
    const theirs = (real: string) => CLAUDE_FILES.some((name) => isInside(real, path.join(tree, name)));
    for (const name of CLAUDE_FILES) gather(path.join(this.deps.claudeDir, name), `${HOME}/.claude/${name}`, files, room, theirs);
    if (room.left) this.deps.log.info("left some of the user's files for Claude out of a Sprite: too much, or links to elsewhere", { sprite: rec.name, files: room.left });
    const hash = crypto.createHash('sha256');
    for (const [f, { bytes, mode }] of files) hash.update(`${f}\n${bytes.length} ${mode}\n`).update(bytes);
    const now = hash.digest('hex');
    const had = this.had(rec.name);
    if (had.files === now) return;
    await this.put(rec, files, `${HOME}/.local/share/threadbear/files.json`);
    had.files = now;
  }

  /** What a thread in a Sprite's folder runs its Claude with. Throws, in words, when there's none. */
  host(dir: string, threadId: string, login: string): SpriteHost {
    const found = this.holding(dir);
    if (found?.rec.state === 'removing') throw new SessionNetworkError("This thread's Sprite is being removed. The thread gets a fresh one, with its repo as origin has it.");
    if (!found || found.rec.state !== 'ready') throw new Error("Cloud has lost track of this thread's Sprite, so it can't carry on there. Start a new thread for this repo.");
    const { id, rec } = found;
    if (id !== threadId || this.owner(dir) !== threadId) throw new Error(SPRITE_ONE_THREAD);
    this.asked(id);
    if (rec.leaving !== undefined) this.set(id, { ...rec, leaving: undefined, at: this.deps.now() });
    const shares = new Map<string, Map<string, Shared>>();
    const share = async () => {
      const had = this.had(rec.name);
      for (const [folder, files] of shares) {
        shares.delete(folder);
        if (had.shared.has(folder)) continue;
        await this.put(rec, files);
        had.shared.add(folder);
      }
    };
    // On another machine the list can be from before other logins ran there.
    const on = `${this.deps.machine} ${login}`;
    let started = false;
    return {
      home: HOME,
      start: (o) => {
        if (o.env.CLAUDE_CODE_OAUTH_TOKEN) this.signedInWith(rec.name, o.env.CLAUDE_CODE_OAUTH_TOKEN);
        const before = this.procs.get(rec.name);
        const note = (now: string | undefined) => {
          const { [id]: is } = this.all();
          if (is?.name === rec.name && is.login !== now) this.set(id, { ...is, login: now });
        };
        const proc: SpriteProcess = new SpriteProcess({
          client: this.deps.client,
          log: this.deps.log,
          threadId,
          onStderr: o.onStderr,
          signal: o.signal,
          onSpoke: () => note(on),
          ready: () =>
            this.inTurn(id, async () => {
              // The last one's CLI may still be closing: two would write to one session.
              if (before && !ended(before)) {
                const gone = once(before, 'exit');
                before.kill('SIGKILL');
                await gone;
              }
              await this.expire(id).catch((e: unknown) => this.deps.log.warn("could not clear a Sprite's old answers", { threadId, error: String(e) }));
              // The first of these wakes it.
              // What can't be put in, as with its disk full, doesn't keep its agent from being asked to see to that.
              // (One that answers nothing at all is a wait, as ever.)
              const without = (what: string) => async (e: unknown) => {
                await this.bash(rec, 'true', [], { plain: true });
                this.deps.log.warn(`could not put ${what} in a thread's Sprite; starting without`, { threadId, error: String(e) });
              };
              const [cmd, env] = await Promise.all([this.claude(rec), this.gitHub(rec), this.userFiles(rec).catch(without("the user's files for Claude")), share().catch(without("a thread's files"))]);
              started = true;
              // Another login's token isn't put beside what the last one's Claude left running.
              const fresh = this.all()[id]?.login !== on;
              if (fresh) note(undefined);
              return { name: rec.name, command: { cmd, args: o.args, cwd: path.resolve(dir), env: { ...o.env, ...env }, mark: id, ...(fresh ? { fresh } : {}) } };
            }),
        });
        this.procs.set(rec.name, proc);
        const up = this.awake.get(rec.name) ?? { running: 0, at: 0 };
        this.awake.set(rec.name, up);
        up.running++;
        proc.once('exit', () => {
          up.running--;
          up.at = this.deps.now();
          if (this.procs.get(rec.name) === proc) this.procs.delete(rec.name);
          if (isGone(proc.failure)) this.lost(id).catch((e: unknown) => this.deps.log.warn("could not see whether a thread's Sprite has gone", { threadId, error: String(e) }));
        });
        return proc;
      },
      trouble: spriteTrouble,
      share: (folder) => {
        const files = new Map<string, Shared>();
        const tree = realpath(folder);
        gather(folder, folder, files, { bytes: MAX_SHARED, left: 0 }, (real) => isInside(real, tree));
        shares.set(folder, files);
        // Otherwise it goes as its Claude starts.
        if (started) this.inTurn(id, share).catch((e: unknown) => this.deps.log.warn("could not put files in a thread's Sprite", { threadId, error: String(e) }));
      },
      read: (file, max) => this.read(rec, dir, file, max),
      clean: (bytes) => this.clean(rec.name, bytes),
      missing: async (files) => {
        const asked = files.slice(0, 50);
        const r = await this.bash(rec, MISSING, asked, { plain: true });
        const said = new Set(r.code === 0 ? r.stdout.toString('utf8').split('\n') : []);
        return asked.filter((f) => said.has(f));
      },
    };
  }

  /** Where a thread in a Sprite's folder works, for what its agent asks of this runner (sprite-tools.ts). Undefined for a folder that isn't in one. */
  place(dir: string, mediaDir: string): SpritePlace | undefined {
    if (!this.holds(dir)) return undefined;
    const found = this.holding(dir);
    // Nothing is known of it: nothing in it can be had, and no folder is its.
    if (!found) return { home: HOME, dir: path.resolve(dir), cwd: path.resolve(dir), mediaDir, read: async () => undefined, clean: (bytes) => bytes, giveSecret: () => Promise.reject(new Error('no Sprite')) };
    const { id, rec } = found;
    return {
      home: HOME,
      dir: rec.dir,
      cwd: path.resolve(dir),
      mediaDir,
      read: (file, max) => this.read(rec, dir, file, max),
      clean: (bytes) => this.clean(rec.name, bytes),
      giveSecret: (files) => this.giveSecret(id, files),
    };
  }

  private async read(rec: SpriteRecord, dir: string, file: string, max: number): Promise<Buffer | undefined> {
    const r = await this.bash(rec, READ, [String(max), path.resolve(dir, file)], { plain: true, maxOutput: max });
    return r.code === 0 && !r.truncated ? r.stdout : undefined;
  }

  /** `owner/name` of the repo in a Sprite's folder, when it's on GitHub. */
  gitHubRepo(dir: string): string | undefined {
    return /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/*$/i.exec(this.holding(dir)?.rec.origin ?? '')?.[1];
  }

  /** What a thread's Sprite has that isn't on a remote, for its done card. Asked while it's awake, and not woken to be asked again. */
  async looseEnds(dir: string): Promise<LooseEnd[]> {
    const found = this.holding(dir);
    if (!found || found.rec.state !== 'ready') return [];
    const up = this.awake.get(found.rec.name);
    if (!up || (!up.running && this.deps.now() - up.at > AWAKE_MS / 2)) return this.loose.get(found.rec.name) ?? [];
    const r = await this.bash(found.rec, LOOSE, [found.rec.dir], { plain: true });
    const m = /^(\d{1,9}) (\d{1,9})\s*$/.exec(r.stdout.toString('utf8'));
    if (!m) return [];
    const ends: LooseEnd[] = [];
    this.loose.set(found.rec.name, ends);
    const [files, commits] = [Number(m[1]), Number(m[2])];
    const name = path.basename(found.rec.dir);
    if (files) ends.push({ kind: 'uncommitted', text: `${files === 1 ? '1 file' : `${files} files`} in ${name} ${files === 1 ? "isn't" : "aren't"} committed` });
    if (commits) ends.push({ kind: 'unpushed', text: `${commits === 1 ? '1 commit' : `${commits} commits`} in ${name} ${commits === 1 ? "isn't" : "aren't"} pushed` });
    return ends;
  }

  // Whether one isn't on Fly any more. A 404 alone may be something else's, so
  // only once the whole list, asked with the key that names go with, lacks it.
  private async hasGone(name: string): Promise<boolean> {
    const { client } = this.deps;
    if (await client.get(name)) return false;
    const prefix = await client.prefix();
    return Boolean(prefix && name.startsWith(prefix)) && !(await client.list()).includes(name);
  }

  // It isn't on Fly any more. Its thread's next turn makes it again.
  private lost(id: string): Promise<void> {
    return this.inTurn(id, async () => {
      const rec = this.all()[id];
      if (rec?.state === 'ready' && (await this.hasGone(rec.name))) this.goneByItself(id, rec);
    });
  }

  private goneByItself(id: string, rec: SpriteRecord): void {
    this.deps.log.warn("a thread's Sprite isn't there any more", { threadId: id, sprite: rec.name });
    this.forgetGiven(rec.name);
    this.set(id, { ...rec, state: 'gone', leaving: undefined, secrets: undefined, ...(rec.state === 'removing' ? {} : { lost: true }) });
  }

  /** Whether a thread's Sprite answers, or one can be made if it has gone, so its next turn is worth starting. Wakes it. */
  async reachable(dir: string): Promise<boolean> {
    const found = this.holding(dir);
    if (!found) return true;
    const { id, rec } = found;
    const { client } = this.deps;
    try {
      // (Without one, its turn starts it on Cloud's own machine: only a key it can't tell of is worth the wait.)
      if (rec.beside !== undefined) return await client.prefix().then(() => true, (e: unknown) => e instanceof SpritesError && e.code === 'keyExpired');
      // (Made with nothing in it yet: the turn sees to that.)
      if (rec.state === 'gone') await this.inTurn(id, async () => (this.all()[id]?.state === 'gone' ? client.create(rec.name) : undefined));
      else if (rec.state === 'removing') await client.get(rec.name);
      else await this.bash(rec, 'true', [], { plain: true, timeoutMs: 20_000 });
      return true;
    } catch (e) {
      if (!isGone(e)) return false;
    }
    await this.lost(id).catch(() => {});
    return this.all()[id]?.state === 'gone' && this.reachable(dir);
  }

  // The branch a Sprite's checkout is on, or was as it went.
  private async branchOf(rec: SpriteRecord): Promise<{ left?: string }> {
    if (rec.state !== 'ready' || !rec.dir) return rec.left ? { left: rec.left } : {};
    const r = await this.bash(rec, 'git -C "$1" symbolic-ref --quiet --short HEAD', [rec.dir], { plain: true, timeoutMs: 20_000 }).catch(() => undefined);
    return this.branch(rec, 'left', r?.stdout.toString('utf8').trim());
  }

  // The first one of a thread started in another's folder, on the branch that one is on.
  private async first(id: string, rec: SpriteRecord, dir: string, copied: boolean): Promise<Restored | { no?: string; id: string; repo: Repo }> {
    // Whether there's a key can't be told: it waits.
    await this.deps.client.prefix().catch((e: unknown) => {
      if (!(e instanceof SpritesError)) throw spriteTrouble(new SpritesError('keyUnknown'));
    });
    const other = this.all()[rec.beside!];
    const on = (other && (await this.branchOf(other)).left) ?? rec.branch;
    const repo: Repo = { origin: rec.origin, baseBranch: on, subfolder: path.relative(rec.dir, path.resolve(dir)) };
    if (copied || rec.here) return { id, repo, no: rec.here };
    const made = await this.make(id, repo, rec.branch);
    if (!made || !('top' in made)) return { id, repo, ...made };
    return { dir: made.top, cwd: fs.existsSync(dir) ? dir : made.top, first: true, ...(made.note ? { note: made.note } : { branch: on }) };
  }

  /** Its thread works on Cloud's own machine instead. */
  forgo(id: string): void {
    const rec = this.all()[id];
    if (rec?.beside !== undefined) this.forget(id, rec);
  }

  /** One that has gone, made again as origin has its repo now. Throws, in words, when it can't be yet. A new thread's that can't be had: why, if that's worth saying, and what it was for. `copied`: it has a copy on Cloud's own machine already. */
  async restore(dir: string, copied = false): Promise<Restored | { no?: string; id: string; repo: Repo } | undefined> {
    const found = this.holding(dir);
    if (!found) return undefined;
    const { id } = found;
    if (found.rec.beside !== undefined) return this.first(id, found.rec, dir, copied);
    this.asked(id);
    return this.inTurn(id, async () => {
      let rec = this.all()[id];
      if (rec?.state !== 'gone' && rec?.state !== 'removing') return undefined;
      const sub = path.relative(rec.dir, path.resolve(dir));
      try {
        // Its thread came back as it went, and it may not have.
        if (rec.state === 'removing') {
          if (!(await this.hasGone(rec.name))) {
            this.set(id, { ...rec, state: 'ready', at: this.deps.now(), leaving: undefined });
            return undefined;
          }
          this.set(id, (rec = { ...rec, state: 'gone', leaving: undefined }));
        }
        const { left, lost, secrets: _s, ...again } = rec;
        await this.deps.client.create(rec.name);
        const done = await this.setUp(rec, [...(left ? [left] : []), rec.branch], sub);
        this.mark(rec.dir, done.sub ? sub : '');
        this.set(id, { ...again, state: 'ready', at: this.deps.now(), leaving: undefined });
        return { dir: rec.dir, cwd: done.sub ? dir : rec.dir, ...(done.on ? { branch: done.on } : {}), ...(lost ? { lost } : {}) };
      } catch (e) {
        // All of them worth another try, so what was asked waits for one.
        if (e instanceof SpritesError) throw spriteTrouble(e);
        throw new SessionNetworkError("This thread's Sprite can't be made again right now. It's tried again by itself.", { cause: e });
      }
    });
  }

  /**
   * A thread in `dir` was archived, or deleted: its Sprite goes in two weeks,
   * unless something in it would be lost then. What becomes of it, for the
   * thread. Nothing goes at once, not even for one that was deleted: what's in
   * it is only its own word, and it costs next to nothing asleep.
   */
  async leave(threadId: string, dir: string): Promise<{ dir: string; kept: string } | { dir: string; says: string } | undefined> {
    const found = this.holding(dir);
    if (!found || found.rec.state !== 'ready') return undefined;
    const { id } = found;
    return this.inTurn(id, async () => {
      const rec = this.all()[id];
      if (rec?.state !== 'ready') return undefined;
      if (this.deps.uses(rec.dir, threadId) === 'working') return { dir: rec.dir, kept: 'another thread is using it' };
      const asks = this.asks.get(id);
      const why = await this.whyKept(id, rec);
      const is = this.all()[id];
      // Its thread is back, or it wasn't there to look into.
      if (is?.state !== 'ready' || this.asks.get(id) !== asks) return undefined;
      const now = this.deps.now();
      this.set(id, { ...is, at: now, leaving: now });
      return why ? { dir: rec.dir, kept: why } : { dir: rec.dir, says: `This thread's Sprite is asleep and goes in ${SAVED_DAYS} days, as origin has everything committed in it. Bring the thread back before then and it carries on as it was; after that, it gets a fresh one with your next message.` };
    });
  }

  // One this list knows too little of to say whose it is, or whether it's in
  // use: looked into like any other, two weeks from now, and never gone by the
  // list alone. It may be older than what's on Fly, as the disk it's on can be
  // the one from before a move (docs/cloud-runner.md, "Moving it").
  private found(id: string, name: string): void {
    this.set(id, { name, dir: '', origin: '', branch: '', state: 'ready', at: this.deps.now(), leaving: this.deps.now() });
  }

  /** Those whose time has come, ones left by a thread that never came or has gone, and any of ours on Fly nothing here knows. Throws at the end what went wrong with any. */
  async sweep(): Promise<void> {
    if (!(await this.deps.client.prefix().catch(() => undefined))) return;
    const wrong: string[] = [];
    const known = new Set(Object.values(this.all()).map((r) => r.name));
    for (const name of await this.deps.client.list()) {
      const id = name.slice(-36);
      if (known.has(name) || !UUID.test(id) || this.all()[id]) continue;
      this.deps.log.warn('found a Sprite no thread here has', { sprite: name });
      this.found(id, name);
    }
    for (const id of Object.keys(this.all())) {
      await this.inTurn(id, async () => {
        await this.expire(id);
        await this.look(id);
      }).catch((e: unknown) => wrong.push(`${id}: ${e instanceof Error ? e.message : String(e)}`));
    }
    if (wrong.length) throw new Error(wrong.join('; '));
  }

  private async look(id: string): Promise<void> {
    const rec = this.all()[id];
    if (!rec) return;
    const now = this.deps.now();
    const thread = this.deps.thread(id);
    const used = rec.dir ? this.deps.uses(rec.dir) : undefined;
    if (used === 'working') return;
    // Nothing of it is wanted, as far as this list knows: its thread went, or it
    // was never ready. One there all the same is looked into.
    if (rec.state === 'gone' || rec.state === 'making') {
      if (unmade(rec) ? thread || used : now - rec.at < LOOK_AGAIN_MS) return;
      if (await this.hasGone(rec.name)) this.forget(id, rec);
      else this.found(id, rec.name);
      return;
    }
    if (rec.leaving === undefined) {
      // No thread has it, and nothing said so: from now.
      if (now - rec.at >= LOOK_AGAIN_MS) this.set(id, { ...rec, leaving: now });
      return;
    }
    // (One that was going as this runner stopped is looked into like the rest.)
    if (now - rec.leaving < LEAVE_MS || (rec.at > rec.leaving && now - rec.at < LOOK_AGAIN_MS)) return;
    const asks = this.asks.get(id);
    const left = await this.branchOf(rec);
    const why = await this.whyKept(id, rec);
    // From here to the mark that it's going, nothing is waited for, so nothing
    // can start in it, and nothing does once it's marked.
    if (JSON.stringify(this.all()[id]) !== JSON.stringify(rec) || this.asks.get(id) !== asks) return;
    if (this.awake.get(rec.name)?.running || this.deps.thread(id) !== thread || (rec.dir && this.deps.uses(rec.dir) !== used)) return;
    if (why) {
      this.set(id, { ...rec, state: 'ready', at: now });
      this.deps.log.info("kept a thread's Sprite", { threadId: id, sprite: rec.name, why });
      return;
    }
    const going: SpriteRecord = { ...rec, state: 'removing', ...left };
    this.set(id, going);
    await this.destroy(id, going, Boolean(rec.dir && (thread || used)));
    this.deps.log.info("removed a thread's Sprite", { threadId: id, sprite: rec.name });
  }

  // Why it has to stay, or undefined when origin has everything in it, as it
  // says itself: one whose agent has made it lie loses only its own work, which
  // that agent could have deleted anyway. Anything unsure is a reason.
  private async whyKept(id: string, rec: SpriteRecord): Promise<string | undefined> {
    const unsure = "Cloud couldn't look into its Sprite";
    let r: Ran;
    try {
      r = await this.bash(rec, KEPT, rec.dir ? [rec.dir, rec.origin, rec.branch] : [], { timeoutMs: KEPT_MS });
    } catch (e) {
      if (isGone(e) && (await this.hasGone(rec.name).catch(() => false))) this.goneByItself(id, rec);
      else this.deps.log.warn("could not look into a thread's Sprite", { sprite: rec.name, error: String(e) });
      return unsure;
    }
    const said = r.stdout.toString('utf8').trim();
    if (r.code === 0 && said === 'ok') return undefined;
    const why = /^keep (\w+)$/.exec(said)?.[1];
    return why && Object.hasOwn(WHY, why) ? WHY[why as keyof typeof WHY] : unsure;
  }

  private forgetGiven(name: string): void {
    for (const m of [this.given, this.awake, this.loose]) m.delete(name);
  }

  // Off Fly, then out of the list. `again`: its thread may come back, so where it was stays known.
  private async destroy(id: string, rec: SpriteRecord, again = false): Promise<void> {
    await this.deps.client.destroy(rec.name);
    this.forgetGiven(rec.name);
    if (again) this.set(id, { ...rec, state: 'gone', at: this.deps.now(), leaving: undefined, secrets: undefined });
    else this.forget(id, rec);
  }

  private forget(id: string, rec: SpriteRecord): void {
    // Only ever empty folders, by a path made here.
    const at = path.join(this.root, id);
    if (rec.dir && rec.dir.startsWith(at + path.sep) && realpath(this.root) === realpath(path.dirname(at))) fs.rmSync(at, { recursive: true, force: true });
    this.set(id, undefined);
  }
}

// Regular files in a folder of this machine's, by where they go: those whose
// real place `may` go in, whatever led to them.
function gather(from: string, to: string, files: Map<string, Shared>, room: { bytes: number; left: number }, may: (real: string) => boolean, depth = 0): void {
  let real: string;
  let st: fs.Stats;
  try {
    real = fs.realpathSync(from);
    st = fs.statSync(real);
  } catch {
    // Not there, or a link to nothing.
    return;
  }
  if (!may(real)) room.left++;
  else if (st.isDirectory() && depth < 12) {
    for (const name of fs.readdirSync(real).sort()) if (name !== '.git' && name !== 'node_modules') gather(path.join(real, name), `${to}/${name}`, files, room, may, depth + 1);
  } else if (st.isFile() && files.size < MAX_SHARED_FILES && st.size <= room.bytes) {
    // (Never one of the runner's own secrets, or one with another name elsewhere.)
    const bytes = readRegular(real, room.bytes, { noFollow: true, oneLink: true });
    if (!bytes) return void room.left++;
    room.bytes -= bytes.length;
    files.set(to, { bytes, mode: st.mode & 0o111 ? 0o755 : 0o644 });
  } else room.left++;
}
