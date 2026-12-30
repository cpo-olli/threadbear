// The owner's cloud runner getting ready for a thread the main Mac starts on
// it (docs/protocol/cloud-start.md): a copy of the repo for that thread alone
// (cloud-copies.ts), made from the one in ~/work, which is found by its origin
// or cloned, and one of the logins named. Threads share the one in ~/work
// itself when the repo gives each a worktree of its own (docs/thread-worktrees.md),
// and when the Mac is too old to say which thread it's for.
// Asked again it carries on where it was, so a slow clone or a lost answer is
// only another ask. The create that follows is an ordinary one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { untrustedGit } from './safe-git.ts';
import { changedFiles, cloneRepo, repoKey, repoTop } from './move-git.ts';
import { realpath } from './worktrees.ts';
import { ASKED, CopyList, defaultBranch, fetchFrom, folderId, inside, isCopy, isThere, makeCopy, programIn, whyKept, whyKeptHere, type Copy } from './cloud-copies.ts';
import type { Account } from './protocol.ts';
import type { Repo } from './clone-repo.ts';
import type { CloudSprites, Restored } from './cloud-sprites.ts';
import { readYearToken } from './year-token.ts';

export type Prepared =
  | { state: 'ready'; cwd: string; accountId: string; note?: string }
  | { state: 'working' }
  // `other`: the email of a login it does have with that provider, the one a new thread there would start on.
  | { state: 'noLogin'; other?: string }
  | { state: 'github'; repo: string }
  | { state: 'failed'; message: string };
type Folder = { top: string; note?: string } | { github: true } | { failed: string };

export type CloudFoldersDeps = {
  work: string;
  accounts(): Account[];
  // Which of several logins a new thread would start on.
  pick(accounts: Account[]): string | undefined;
  // Folders of threads that aren't archived, and whether each is at work.
  folders(): { cwd: string; busy: boolean }[];
  // Where a clone is made before it's put in `work`, on the same disk. Only for that.
  scratch: string;
  now(): number;
  gitHubLogin(): Promise<string | undefined>;
  // Whether a thread started there gets a git worktree of its own.
  worktrees(dir: string): Promise<boolean>;
  // Which thread each copy is for, on disk.
  file: string;
  // Where the `.git` of one that went is kept a while: on the same disk, not in `work`.
  saved: string;
  // Whether a thread that isn't put away works in a folder, or one that is
  // hasn't finished with it; 'away' when only ones put away do. `except`: a
  // thread that has finished with it.
  uses(dir: string, except?: string): 'working' | 'away' | undefined;
  thread(id: string): 'open' | 'archived' | undefined;
  // git's trips to the network.
  clone?: typeof cloneRepo;
  fetch?: typeof fetchFrom;
  defaultBranch?: typeof defaultBranch;
  // Where Linux lists what's running.
  proc?: string;
  // A machine of the thread's own to work in, rather than a copy here (cloud-sprites.ts).
  sprites?: Pick<CloudSprites, 'make' | 'holds' | 'copyAt' | 'restore' | 'owner' | 'leave' | 'sweep' | 'busy'>;
};

// An answer goes back well inside the main Mac's wait for one.
// Short, as everything else asked of this runner waits behind it.
const ANSWER_MS = 8_000;
// Long enough for the thread a folder was got ready for to start in it, and
// for what a slow one came to to be asked for.
const KEPT_MS = 2 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A copy whose thread never came is left this long, as the Mac may still be on
// its way with it; and one that had to stay is looked at again as often.
const LOOK_AGAIN_MS = 24 * 60 * 60_000;
/** How long the `.git` of a copy that went is kept (the note in its thread says so). */
export const SAVED_DAYS = 14;
const SAVED_MS = SAVED_DAYS * 24 * 60 * 60_000;

const FETCH_MS = 10 * 60_000;
const ORIGIN_TAGS = `+refs/tags/*:${ASKED}/tags/*`;

/** `owner/name`, or the address without its scheme. */
export function repoName(origin: string): string {
  return origin.replace(/^https:\/\//i, '').replace(/^github\.com\//i, '').replace(/\.git\/?$/i, '').replace(/\/+$/, '');
}

// Where in `top` a thread for that part of the repo starts, by its real path,
// there or not. Undefined when that isn't in it, or a link on the way leads nowhere.
function within(top: string, subfolder: string): string | undefined {
  const asked = path.join(top, subfolder);
  let up = asked;
  while (!isThere(up)) up = path.dirname(up);
  if (!fs.existsSync(up)) return undefined;
  const at = path.join(realpath(up), path.relative(up, asked));
  return inside(at, top) ? at : undefined;
}

const signIn = (origin: string) => `This thread's copy of ${repoName(origin)} can't be made until Cloud is signed in to GitHub. Start a new thread there for that repo, which asks you to.`;

// Its own folder, and not a link someone put in its place, which could lead anywhere.
const isReal = (dir: string) => folderId(dir) !== undefined && realpath(dir) === dir;
const RUNNING = 'a program is still running in it';
const NOT_REAL = 'something else is where its folder was';
const unlooked = (e: unknown) => `Cloud couldn't look through it (${e instanceof Error ? e.message : String(e)})`;

export class CloudFolders {
  private jobs = new Map<string, Promise<Folder>>();
  // What came of one whose asker had been told it was still going.
  private done = new Map<string, { folder: Folder; at: number }>();
  private told = new Set<string>();
  // Folders got ready for a thread that may not be in them yet.
  private promised = new Map<string, number>();
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private copies: CopyList;
  private deps: CloudFoldersDeps;
  private answerMs: number;
  constructor(deps: CloudFoldersDeps, answerMs = ANSWER_MS) {
    this.deps = deps;
    this.answerMs = answerMs;
    this.copies = new CopyList(deps.file);
  }

  /** Cloning, fetching or clearing up: the runner stays up for it. */
  busy(): boolean {
    return this.waiting > 0 || Boolean(this.deps.sprites?.busy());
  }

  // One at a time: they share the copy in `work`, and the folder clones are made in.
  private inTurn<T>(f: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.tail.then(f).finally(() => this.waiting--);
    this.tail = run.catch(() => {});
    return run;
  }

  /** `id`: the thread's. Asked again with it, the answer is the same folder. */
  async prepare(p: { id?: unknown; repo?: Repo; logins: { provider: string; email: string }[] }): Promise<Prepared> {
    const wanted = new Set(p.logins.map((l) => `${l.provider}:${l.email.toLowerCase()}`));
    const usable = this.deps.accounts().filter((a) => a.email && !a.signedOut && !a.planEnded);
    const first = (of: Account[]) => (of.length > 1 ? of.find((a) => a.id === this.deps.pick(of)) : undefined) ?? of[0];
    const accountId = first(usable.filter((a) => wanted.has(`${a.provider}:${a.email!.toLowerCase()}`)))?.id;
    if (!accountId) {
      const other = first(usable.filter((a) => a.provider === p.logins[0]?.provider))?.email;
      return { state: 'noLogin', ...(other ? { other } : {}) };
    }
    if (!p.repo) return { state: 'ready', cwd: this.deps.work, accountId };
    const { repo } = p;
    const id = typeof p.id === 'string' && UUID.test(p.id) ? p.id : undefined;
    const key = JSON.stringify([repoKey(repo.origin), id ?? repo.baseBranch]);
    const kept = this.done.get(key);
    this.done.delete(key);
    let job = this.jobs.get(key) ?? (kept && this.deps.now() - kept.at < KEPT_MS ? Promise.resolve(kept.folder) : undefined);
    if (!job) {
      const here = () => this.inTurn(() => (id ? this.copyFor(id, repo) : this.shared(repo)));
      const account = usable.find((a) => a.id === accountId)!;
      job = (id ? this.own(id, repo, account, here) : here()).then((f) => ('top' in f && this.promised.set(f.top, this.deps.now()), f)).catch((e: unknown) => ({ failed: e instanceof Error ? e.message : String(e) }));
      this.jobs.set(key, job);
      void job.then((folder) => {
        this.jobs.delete(key);
        if (this.told.delete(key)) this.done.set(key, { folder, at: this.deps.now() });
      });
    }
    let timer: NodeJS.Timeout | undefined;
    const done = await Promise.race([job, new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), this.answerMs)))]);
    clearTimeout(timer);
    if (!done) {
      this.told.add(key);
      return { state: 'working' };
    }
    this.told.delete(key);
    this.done.delete(key);
    if ('failed' in done) return { state: 'failed', message: done.failed };
    if ('github' in done) return { state: 'github', repo: repoName(repo.origin) };
    if (!isReal(done.top)) return { state: 'failed', message: `Cloud can't use its copy of ${repoName(repo.origin)} at ${done.top}: ${NOT_REAL}.` };
    this.promised.set(done.top, this.deps.now());
    const at = within(done.top, repo.subfolder);
    const there = at !== undefined && fs.statSync(at, { throwIfNoEntry: false })?.isDirectory();
    const note = [done.note, there ? undefined : `${repo.subfolder} isn't in Cloud's copy, so this started at the top of the repo.`].filter(Boolean).join(' ');
    return { state: 'ready', cwd: there ? at : done.top, accountId, ...(note ? { note } : {}) };
  }

  // A Sprite of the thread's own, else a copy here. Claude's alone, on the kind
  // of sign-in that can go along: a login's own file never leaves this machine.
  private async own(id: string, repo: Repo, account: Account, here: () => Promise<Folder>): Promise<Folder> {
    // (One already made a copy keeps it.)
    if (!this.deps.sprites || account.provider !== 'claude' || this.copies.all()[id] || !readYearToken(account.configDir)) return here();
    const made = await this.deps.sprites.make(id, repo);
    if (made && 'top' in made) return made;
    const folder = await here();
    if (!made || !('top' in folder)) return folder;
    return { ...folder, note: [made.no, folder.note].filter(Boolean).join(' ') };
  }

  // The thread's own copy, unless the repo gives it a worktree of its own.
  private async copyFor(id: string, repo: Repo): Promise<Folder> {
    const had = this.copies.all()[id];
    // (`prepare` turns down one that isn't a real folder.)
    if (had && repoKey(had.origin) === repoKey(repo.origin) && isThere(had.dir)) {
      this.copies.set(id, { ...had, at: this.deps.now() });
      return { top: had.dir, ...(had.note ? { note: had.note } : {}) };
    }
    const base = await this.base(repo);
    if (!('top' in base)) return base;
    const own = (top: string) => this.deps.worktrees(within(top, repo.subfolder) ?? top);
    if (await own(base.top)) return this.onShared(base, repo);
    const dir = this.free(`${path.basename(base.top)}-${id.slice(0, 8)}`);
    const copy: Copy = { dir, base: base.top, origin: repo.origin, branch: repo.baseBranch, at: this.deps.now() };
    const wanted = async (made: string) => {
      // Only the branch asked for has it, and not the one the shared copy is on.
      if (await own(made)) return false;
      // Known before it's there, so none is ever left that nothing clears up.
      this.copies.set(id, copy);
      return true;
    };
    const made = await makeCopy({ ...copy, scratch: this.deps.scratch, branches: [repo.baseBranch], wanted });
    if (!made) return this.onShared(base, repo);
    const { on } = made;
    const note = [base.note, on === repo.baseBranch ? undefined : `${repo.baseBranch} isn't on origin, so this started ${on ? `on ${on}` : 'with no files'}.`].filter(Boolean).join(' ');
    if (note) this.copies.set(id, { ...copy, note });
    return { top: dir, ...(note ? { note } : {}) };
  }

  /** The copy a folder is in: where it was made from, and whether it has gone. */
  copyAt(dir: string): { dir: string; base: string; gone: boolean } | undefined {
    if (this.deps.sprites?.holds(dir)) return this.deps.sprites.copyAt(dir);
    const found = this.copies.holding(dir);
    return found && { dir: found.copy.dir, base: found.copy.base, gone: !found.there };
  }

  /** A folder in a copy that has gone, made again as origin has it now: where, on which branch, and where in it its thread works (`dir`, unless that's not a folder in it any more). Throws when it can't be. A new thread's that's here rather than in a Sprite is to be saved there before the list of those forgets it (`forgo`). */
  async restore(dir: string): Promise<Restored | undefined> {
    const { sprites } = this.deps;
    if (sprites?.holds(dir)) {
      const back = await sprites.restore(dir, Boolean(this.copies.all()[sprites.owner(dir) ?? '']));
      if (!back || !('repo' in back)) return back;
      // A new thread that can't have a Sprite: a copy here, as `own` gives one.
      const { id, repo, no } = back;
      const folder = await this.inTurn(() => this.copyFor(id, repo));
      if (!('top' in folder)) throw new Error('failed' in folder ? folder.failed : signIn(repo.origin));
      const at = within(folder.top, repo.subfolder);
      const there = at !== undefined && fs.statSync(at, { throwIfNoEntry: false })?.isDirectory();
      const note = [no, folder.note].filter(Boolean).join(' ');
      return { dir: folder.top, cwd: there ? at : folder.top, first: true, ...(note ? { note } : {}) };
    }
    return this.inTurn(async () => {
      const found = this.copies.holding(dir);
      if (!found || found.there || this.putBack(found.threadId)) return undefined;
      const { threadId, copy } = found;
      const base = await this.base({ origin: copy.origin, subfolder: '', baseBranch: copy.branch });
      if (!('top' in base)) throw new Error('failed' in base ? base.failed : signIn(copy.origin));
      // What the thread pushed may not be in what's here.
      if (base.note) throw new Error(`Cloud couldn't fetch ${repoName(copy.origin)}, so this thread's copy of it can't be made again yet. Send your message again in a moment.`);
      const { left, ...again } = copy;
      const branch = (await makeCopy({ ...copy, base: base.top, scratch: this.deps.scratch, branches: [...(left ? [left] : []), copy.branch] }))?.on;
      this.copies.set(threadId, { ...again, base: base.top, at: this.deps.now() });
      const at = within(copy.dir, path.relative(copy.dir, path.resolve(dir)));
      const there = at !== undefined && fs.statSync(at, { throwIfNoEntry: false })?.isDirectory();
      return { dir: copy.dir, cwd: there ? dir : copy.dir, ...(branch ? { branch } : {}) };
    });
  }

  /** A thread that worked in `dir` was archived or deleted: its copy goes, unless something in it would be lost. What became of it, if it had one: why it stays, or where its `.git` is kept. */
  async leave(threadId: string, dir: string): Promise<{ dir: string; kept: string } | { dir: string; saved: string } | { dir: string; says: string } | undefined> {
    if (this.deps.sprites?.holds(dir)) return this.deps.sprites.leave(threadId, dir);
    const id = this.copies.holding(dir)?.threadId ?? threadId;
    // Most have none, and don't wait behind a clone to be told so.
    if (!this.copies.all()[id]) return undefined;
    return this.inTurn(async () => {
      const copy = this.copies.all()[id];
      if (!copy || !isThere(copy.dir)) return undefined;
      // The one it was got ready for has been and gone.
      if (id === threadId) this.promised.delete(copy.dir);
      return { dir: copy.dir, ...(await this.clear(id, copy, threadId)) };
    });
  }

  /** Copies left by a thread that never came, or that couldn't go when theirs did, and what was kept of ones that went. Throws at the end what went wrong with any. */
  async sweep(): Promise<void> {
    const wrong: string[] = [];
    // Each as it is when its turn comes: it may have been asked for meanwhile.
    for (const id of Object.keys(this.copies.all())) {
      await this.inTurn(async () => {
        this.putBack(id);
        const copy = await this.dropSaved(id);
        if (!copy || this.deps.now() - copy.at < LOOK_AGAIN_MS || this.deps.thread(id) === 'open') return;
        if (isThere(copy.dir)) await this.clear(id, copy);
        else if (!this.deps.thread(id) && !copy.saved?.length && !this.deps.uses(copy.dir)) this.copies.set(id, undefined);
      }).catch((e: unknown) => wrong.push(`${id}: ${e instanceof Error ? e.message : String(e)}`));
    }
    await this.deps.sprites?.sweep().catch((e: unknown) => wrong.push(e instanceof Error ? e.message : String(e)));
    if (wrong.length) throw new Error(wrong.join('; '));
  }

  // `leaving`: the thread it's cleared for, which is past everything else
  // that could be using it (runner.ts archiveWhenGone).
  private async clear(id: string, copy: Copy, leaving?: string): Promise<{ kept: string } | { saved: string }> {
    const { dir } = copy;
    const inUse = () => {
      if (programIn(dir, this.deps.proc)) return RUNNING;
      if (this.deps.uses(dir, leaving) === 'working') return 'another thread is using it';
      // Got ready, and its thread isn't here yet.
      return !this.deps.thread(id) && this.isPromised(dir) ? 'a thread is about to start in it' : undefined;
    };
    this.copies.set(id, { ...copy, at: this.deps.now() });
    if (!isReal(dir)) return { kept: NOT_REAL };
    const left = (await untrustedGit(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim();
    const looked = folderId(dir);
    const why = inUse() ?? (await whyKept(copy, this.deps.fetch).catch(unlooked)) ?? inUse();
    if (why) return { kept: why };
    // Moved aside in one step, then looked at again there: nothing that goes
    // by its path can change it any more, and what was in its place by now
    // isn't what was looked at. Written down first, so it's put back if this stops here.
    fs.mkdirSync(this.deps.saved, { recursive: true, mode: 0o700 });
    const saved = path.join(realpath(this.deps.saved), `${path.basename(dir)}-${crypto.randomBytes(4).toString('hex')}`);
    const gone = (whole: boolean): Copy => ({ ...copy, at: this.deps.now(), ...(left ? { left } : {}), saved: [...(copy.saved ?? []), { dir: saved, at: this.deps.now(), ...(whole ? { whole: true as const } : {}) }] });
    this.copies.set(id, gone(true));
    fs.renameSync(dir, saved);
    const look = async () => {
      if (folderId(saved) !== looked) return 'it changed while Cloud was looking at it';
      // One that was in it still is. With none, nothing's left to write to it after the look at its files.
      return programIn(saved, this.deps.proc) ? RUNNING : whyKeptHere(saved, copy.branch).catch(unlooked);
    };
    const late = await look();
    if (late) return { kept: this.putBack(id) ? late : `${late}. It's at ${saved} now` };
    this.copies.set(id, gone(false));
    for (const name of fs.readdirSync(saved)) if (name !== '.git') await fs.promises.rm(path.join(saved, name), { recursive: true, force: true });
    return { saved };
  }

  // One moved aside and not yet found safe to go: back where it was, if
  // nothing else is there now. Whether it's back.
  private putBack(id: string): boolean {
    const copy = this.copies.all()[id];
    const whole = copy?.saved?.find((s) => s.whole);
    if (!copy || !whole) return false;
    // (Neither moved nor there, if this stopped just before it was.)
    const there = fs.existsSync(whole.dir);
    if (there && isThere(copy.dir)) return false;
    if (there) fs.renameSync(whole.dir, copy.dir);
    this.copies.set(id, { ...copy, at: this.deps.now(), saved: copy.saved!.filter((s) => s !== whole) });
    return there;
  }

  // What was kept of a copy long enough ago goes. The entry as it is then.
  private async dropSaved(id: string): Promise<Copy | undefined> {
    const copy = this.copies.all()[id];
    const over = (s: { at: number; whole?: true }) => !s.whole && this.deps.now() - s.at >= SAVED_MS;
    if (!copy?.saved?.some(over)) return copy;
    for (const s of copy.saved.filter(over)) await fs.promises.rm(s.dir, { recursive: true, force: true });
    const now = { ...copy, saved: copy.saved.filter((s) => !over(s)) };
    this.copies.set(id, now);
    return now;
  }

  private isPromised(top: string): boolean {
    return this.deps.now() - (this.promised.get(top) ?? -Infinity) < KEPT_MS;
  }

  private async shared(repo: Repo): Promise<Folder> {
    const base = await this.base(repo);
    return 'top' in base ? this.onShared(base, repo) : base;
  }

  private async onShared(base: { top: string; note?: string }, repo: Repo): Promise<Folder> {
    // One that couldn't be fetched starts as it is.
    return base.note ? base : { top: base.top, ...(await this.onBranch(base.top, repo.baseBranch)) };
  }

  // A folder in `work` nothing has, nor will: one whose copy has gone is made again there.
  private free(name: string): string {
    const at = (i: number) => path.join(realpath(this.deps.work), i > 1 ? `${name}-${i}` : name);
    let i = 1;
    while (isThere(at(i)) || this.copies.holding(at(i))) i++;
    return at(i);
  }

  // The copy in `work`, with what origin has now.
  private async base(repo: Repo): Promise<Folder> {
    fs.mkdirSync(this.deps.work, { recursive: true });
    const names = fs.readdirSync(this.deps.work, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const n of names.filter((n) => !n.startsWith('.'))) {
      const dir = realpath(path.join(this.deps.work, n));
      if (!fs.existsSync(path.join(dir, '.git')) || this.copies.holding(dir)) continue;
      // git writes a Windows path with forward slashes.
      const top = await repoTop(dir);
      if (!top || realpath(top) !== dir) continue;
      // As it was cloned, before any address of git's own is put in its place.
      const origin = (await untrustedGit(dir, ['config', '--get', 'remote.origin.url'])).stdout.trim();
      if (origin && repoKey(origin) === repoKey(repo.origin) && !(await isCopy(dir))) return this.fetched(dir, origin, repo);
    }
    // One left half cloned by a runner that stopped goes first.
    fs.rmSync(this.deps.scratch, { recursive: true, force: true });
    fs.mkdirSync(this.deps.scratch, { recursive: true });
    const tmp = path.join(this.deps.scratch, crypto.randomBytes(4).toString('hex'));
    const cloned = await (this.deps.clone ?? cloneRepo)(repo.origin, tmp);
    if (!cloned.ok) {
      fs.rmSync(tmp, { recursive: true, force: true });
      return this.refused(repo, cloned.reason);
    }
    const name = path.basename(repoName(repo.origin)).replace(/^\.+/, '') || 'repo';
    const top = this.free(name);
    fs.renameSync(tmp, top);
    await fetchFrom(top, top, [ORIGIN_TAGS], FETCH_MS);
    return { top };
  }

  // Why a repo can't be had: GitHub says the same of one that isn't there as
  // of one this login can't see.
  private async refused(repo: Repo, reason: string): Promise<Folder> {
    if (!/^https:\/\/github\.com\//i.test(repo.origin) || !/could not read|authentication failed|not found|\b40[13]\b/i.test(reason)) return { failed: reason };
    const login = await this.deps.gitHubLogin();
    return login ? { failed: `GitHub says there's no ${repoName(repo.origin)}, or that ${login} can't see it.` } : { github: true };
  }

  private async fetched(top: string, origin: string, repo: Repo): Promise<Folder> {
    // Branches gone from origin go, so none is started on. Origin's tags are kept apart from any made here.
    const [fetched, main] = await Promise.all([
      (this.deps.fetch ?? fetchFrom)(top, origin, ['+refs/heads/*:refs/remotes/origin/*', ORIGIN_TAGS], FETCH_MS),
      (this.deps.defaultBranch ?? defaultBranch)(top, origin),
    ]);
    if (!fetched.ok) {
      const no = await this.refused(repo, fetched.stderr);
      if ('github' in no) return no;
      return { top, note: `Cloud couldn't fetch ${repoName(repo.origin)}, so this started from the copy it had.` };
    }
    // A fetch leaves this as it was cloned. Not knowing is no reason to stop.
    const there = `refs/remotes/origin/${main}`;
    if (main && (await untrustedGit(top, ['rev-parse', '--verify', '--quiet', `${there}^{commit}`])).ok) await untrustedGit(top, ['symbolic-ref', 'refs/remotes/origin/HEAD', there]);
    return { top };
  }

  // The branch as origin has it, unless that would touch another thread's work.
  private async onBranch(top: string, branch: string): Promise<{ note?: string }> {
    const git = async (...args: string[]) => {
      const r = await untrustedGit(top, args);
      return r.ok ? r.stdout.trim() : undefined;
    };
    const now = (await git('rev-parse', '--abbrev-ref', 'HEAD')) ?? 'HEAD';
    const there = `refs/remotes/origin/${branch}`;
    if (branch.startsWith('-') || !(await git('rev-parse', '--verify', '--quiet', `${there}^{commit}`))) return { note: `${branch} isn't on origin, so this started on ${now}.` };
    if ((await changedFiles(top, 1)).length) return { note: `Cloud's copy has changes of its own on ${now}, so this started from those.` };
    const here = () => this.deps.folders().filter((f) => f.cwd === top || f.cwd.startsWith(top + path.sep));
    if (now !== branch) {
      const used = here().length > 0 || this.isPromised(top);
      const pushed = await git('for-each-ref', '--count=1', '--contains', 'HEAD', 'refs/remotes/origin');
      const local = await git('rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`);
      const moved = !used && pushed && (await git(...(local ? ['checkout', '--quiet', branch] : ['checkout', '--quiet', '-b', branch, there]))) !== undefined;
      if (!moved) return { note: `Cloud's copy is on ${now}, ${used ? 'which another thread there is using' : 'with commits origin doesn\'t have'}, so this started on it and not on ${branch}.` };
    }
    if ((await git('rev-parse', 'HEAD')) === (await git('rev-parse', there))) return {};
    // Asked last, right before the files change.
    if (here().some((f) => f.busy)) return { note: `Another thread on Cloud is at work in this folder, so it wasn't brought up to date with origin first.` };
    if ((await git('merge', '--quiet', '--ff-only', there)) === undefined) return { note: `${branch} on Cloud has commits origin doesn't, so this started from those.` };
    return {};
  }
}
