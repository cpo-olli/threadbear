// A copy of its repo for each thread the main Mac starts on the owner's cloud
// runner (docs/protocol/cloud-start.md): cloned in a moment from the one in
// ~/work, its files' history shared with that by hard links, and pointed at
// the real origin. cloud-folders.ts decides when. This is the git side, and
// the list of which thread each folder was made for.
//
// A copy goes once its thread is archived or deleted, but not with work in it
// that origin hasn't got, as origin itself says then. What the checks can't
// see (a commit only the reflog has) is in its `.git`, kept a while longer.
// One brought back is made again in the same place, where its session looks
// for it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './fsutil.ts';
import { untrustedGit } from './safe-git.ts';
import { repoTop } from './move-git.ts';
import { landedOnMain, listCheckouts, realpath, worktreeRemovable } from './worktrees.ts';

export type Copy = {
  dir: string;
  // The copy it's made from, for where a thread moved here should go instead.
  base: string;
  origin: string;
  // The branch it was asked to start on.
  branch: string;
  // What its thread was told of how it starts.
  note?: string;
  // When its thread last asked for it, or it was last looked at to go.
  at: number;
  // The branch it was on when it went.
  left?: string;
  // What's kept of it each time it went, and since when. `whole`: all of it,
  // still being checked, so never deleted: it goes back (cloud-folders.ts putBack).
  saved?: { dir: string; at: number; whole?: true }[];
};

type Fetch = (dir: string, from: string, refspecs: string[], timeoutMs: number) => Promise<{ ok: boolean; stderr: string }>;

// Origin's own branches and tags, asked for just before a copy goes. Not the
// ones the thread's fetches left, which a branch deleted since is still in.
export const ASKED = 'refs/threadbear/origin';
// Origin's tags as they were when the copy was made: one origin has moved since isn't the thread's.
const HAD = 'refs/threadbear/had';
// Marks a copy, so none is ever taken for the one others are made from.
const MARK = 'threadbear.copyOf';
// A slow answer keeps the copy for now: others wait behind this.
const ASK_MS = 60_000;
// Looking for a repo inside one: a big node_modules is about 200,000 files.
const LOOK_MS = 60_000;
const LOOK_FILES = 1_000_000;

// Only what the refspecs say is changed or pruned, whatever the repo's config adds.
export const fetchFrom: Fetch = (dir, from, refspecs, timeoutMs) => untrustedGit(dir, ['fetch', '--quiet', '--prune', '--no-prune-tags', '--no-tags', '--refmap=', from, ...refspecs], { network: 'remote', timeoutMs });

/** The branch origin says is its default, if it can be asked. */
export async function defaultBranch(dir: string, from: string): Promise<string | undefined> {
  const r = await untrustedGit(dir, ['ls-remote', '--symref', from, 'HEAD'], { network: 'remote', timeoutMs: ASK_MS });
  return r.ok ? /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(r.stdout)?.[1] : undefined;
}

export const inside = (dir: string, top: string) => dir === top || dir.startsWith(top + path.sep);

async function git(dir: string, ...args: string[]): Promise<string | undefined> {
  const r = await untrustedGit(dir, args);
  return r.ok ? r.stdout.trim() : undefined;
}

async function must(dir: string, args: string[], network?: 'remote'): Promise<void> {
  const r = await untrustedGit(dir, args, network ? { network } : {});
  if (!r.ok) throw new Error(`Cloud couldn't make this thread's copy of the repo: ${r.stderr.split('\n').find((l) => l.trim())?.replace(/^(fatal|error): /, '') ?? 'git failed'}`);
}

export const isCopy = async (dir: string): Promise<boolean> => Boolean(await git(dir, 'config', '--local', '--get', MARK));

/**
 * A clone of `base` at `dir`, as origin was when `base` last fetched it: only
 * origin's branches and tags, never ones only `base` has. It starts on the first of
 * `branches` that origin has, else its default: `on`, unless origin has no
 * commits at all. `wanted` is asked of it before it's put at `dir`, where other
 * threads can find it, and undefined comes back when it isn't.
 */
export async function makeCopy(p: { base: string; dir: string; scratch: string; origin: string; branches: string[]; wanted?: (made: string) => Promise<boolean> }): Promise<{ on?: string } | undefined> {
  fs.rmSync(p.scratch, { recursive: true, force: true });
  fs.mkdirSync(p.scratch, { recursive: true });
  const tmp = path.join(p.scratch, crypto.randomBytes(4).toString('hex'));
  try {
    await must(p.scratch, ['clone', '--quiet', '--local', '--no-checkout', '--no-tags', '--', p.base, tmp], 'remote');
    const origins = 'refs/remotes/origin/';
    // It points at one of the branches about to change, which a fetch would write through.
    if (await git(tmp, 'symbolic-ref', '--quiet', `${origins}HEAD`)) await must(tmp, ['symbolic-ref', '--delete', `${origins}HEAD`]);
    // The clone takes `base`'s own branches for origin's: those go, and the real ones come.
    await must(tmp, ['fetch', '--quiet', '--prune', '--no-tags', p.base, `+${origins}*:${origins}*`, `+${ASKED}/tags/*:refs/tags/*`, `+${ASKED}/tags/*:${HAD}/tags/*`], 'remote');
    await must(tmp, ['remote', 'set-url', 'origin', p.origin]);
    await must(tmp, ['config', '--local', '--unset-all', 'remote.origin.tagOpt']);
    await must(tmp, ['config', '--local', MARK, p.base]);
    const has = async (branch: string) => !branch.startsWith('-') && Boolean(await git(tmp, 'rev-parse', '--verify', '--quiet', `${origins}${branch}^{commit}`));
    const said = (await git(p.base, 'symbolic-ref', '--quiet', `${origins}HEAD`))?.slice(origins.length);
    let on: string | undefined;
    for (const branch of [...p.branches, said, 'main', 'master']) if (!on && branch && branch !== 'HEAD' && (await has(branch))) on = branch;
    if (on) {
      await must(tmp, ['checkout', '--quiet', '-B', on, '--track', `${origins}${on}`]);
      if (await has(said ?? on)) await must(tmp, ['symbolic-ref', `${origins}HEAD`, `${origins}${said ?? on}`]);
    } else if (await git(tmp, 'for-each-ref', '--count=1', origins) !== '') {
      throw new Error(`${p.branches[0]} isn't on origin, and Cloud couldn't tell which of origin's branches to start on instead. Push ${p.branches[0]}, then try again.`);
    }
    for (const ref of ((await git(tmp, 'for-each-ref', '--format=%(refname)', 'refs/heads')) ?? '').split('\n')) if (ref && ref !== `refs/heads/${on}`) await must(tmp, ['update-ref', '-d', ref]);
    if (p.wanted && !(await p.wanted(realpath(tmp)))) return undefined;
    fs.renameSync(tmp, p.dir);
    return on ? { on } : {};
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const UNREAD = "git couldn't read it";

/** Why a copy has to stay, or undefined when origin has everything in it. */
export async function whyKept(copy: Copy, fetch: Fetch = fetchFrom): Promise<string | undefined> {
  // First, as it needs no network.
  const now = await unsaved(copy.dir);
  if (now) return now;
  const asked = await fetch(copy.dir, copy.origin, [`+refs/heads/*:${ASKED}/heads/*`, `+refs/tags/*:${ASKED}/tags/*`], ASK_MS);
  if (!asked.ok) return "Cloud couldn't ask origin what it has";
  // All of it from here on, as it could change during that.
  return whyKeptHere(copy.dir, copy.branch);
}

/** The same without the network, by what origin said when last asked. */
export async function whyKeptHere(dir: string, base: string): Promise<string | undefined> {
  return (await unsaved(dir)) ?? (await notOnOrigin(dir, base)) ?? (await repoInside(dir)) ?? unsaved(dir);
}

async function unsaved(dir: string): Promise<string | undefined> {
  // With its `.git` gone, git would answer for a repo around it.
  const top = await repoTop(dir);
  if (!top || realpath(top) !== dir || !fs.lstatSync(path.join(dir, '.git')).isDirectory()) return UNREAD;
  const no = await worktreeRemovable(dir);
  if (no) return /submodule/.test(no) ? 'it has submodules checked out' : /^(git )?couldn't/.test(no) ? UNREAD : "it has changes that aren't committed";
  // What `git status` leaves out: changes to files an agent told it to, and
  // files in the folder of a submodule that isn't checked out.
  const files = await git(dir, 'ls-files', '-v');
  const staged = await untrustedGit(dir, ['ls-files', '--stage', '-z']);
  if (files === undefined || !staged.ok) return UNREAD;
  if (files.split('\n').some((l) => /^[a-zS] /.test(l))) return 'git was told to overlook changes to some of its files';
  for (const l of staged.stdout.split('\0')) {
    if (!l.startsWith('160000 ')) continue;
    const at = path.join(dir, l.slice(l.indexOf('\t') + 1));
    // By itself, not what it links to: git says nothing of a file or a link there either.
    const there = fs.lstatSync(at, { throwIfNoEntry: false });
    if (there && !(there.isDirectory() && !fs.readdirSync(at).length)) return 'it has files in the folder of a submodule';
  }
  return (await listCheckouts(dir))?.length === 1 ? undefined : 'it has a git worktree of its own';
}

async function notOnOrigin(dir: string, base: string): Promise<string | undefined> {
  const listed = await git(dir, 'for-each-ref', '--format=%(objectname) %(refname)');
  const head = await git(dir, 'rev-parse', '--verify', '--quiet', 'HEAD');
  if (listed === undefined || !head) return UNREAD;
  const refs = listed.split('\n').filter(Boolean).map((l) => ({ id: l.slice(0, l.indexOf(' ')), name: l.slice(l.indexOf(' ') + 1) }));
  if (refs.some((r) => r.name === 'refs/stash')) return 'it has stashed changes';
  const theirs = new Map(refs.map((r) => [r.name, r.id]));
  if (refs.some((r) => r.name.startsWith('refs/tags/') && ![ASKED, HAD].some((from) => theirs.get(`${from}/${r.name.slice('refs/'.length)}`) === r.id))) return "it has a tag that isn't on origin";
  // Its own: not what a remote had.
  const own = refs.filter((r) => !/^refs\/(remotes|tags|threadbear)\//.test(r.name));
  for (const id of new Set([head, ...own.map((r) => r.id)])) {
    const ahead = await git(dir, 'rev-list', '--count', '--max-count=1', `${id}^{commit}`, '--not', `--glob=${ASKED}`);
    if (ahead === '0') continue;
    // Squashed into it counts: each step on the way is in the .git that's kept a while.
    if (ahead === undefined || !(await landedOnMain(dir, id, `${ASKED}/heads/${base}`))) return "it has commits that aren't on origin";
  }
  return undefined;
}

// Another repo in it, whose work the one around it says nothing of: in a
// folder git ignores, or one git made with `git init` in a tracked folder. A
// bare one has no `.git`, only what would be in it.
async function repoInside(top: string): Promise<string | undefined> {
  const folders = [top];
  const until = Date.now() + LOOK_MS;
  let seen = 0;
  for (let dir = folders.pop(); dir; dir = folders.pop()) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => undefined);
    if (!entries) return "Cloud couldn't look through it";
    if ((seen += entries.length) > LOOK_FILES || Date.now() > until) return 'it has too many files to look through';
    const names = new Set(entries.map((e) => e.name));
    if ((dir !== top && names.has('.git')) || ['HEAD', 'objects', 'refs'].every((n) => names.has(n))) return 'it has another git repo inside it';
    for (const e of entries) {
      if (e.name !== '.git' && e.isDirectory()) folders.push(path.join(dir, e.name));
    }
  }
  return undefined;
}

/**
 * Whether a program is running in a folder, by its working directory: a shell
 * an agent sent there says so nowhere else. Linux only (`proc`), and never where
 * there's no such list. The runner's own git, which looks at the folder, isn't one.
 */
export function programIn(dir: string, proc = '/proc'): boolean {
  const ours = (pid: string): boolean => {
    try {
      const stat = fs.readFileSync(path.join(proc, pid, 'stat'), 'utf8');
      // `pid (name) state parent ...`, and the name can have anything in it.
      const end = stat.lastIndexOf(')');
      const parent = stat.slice(end + 2).split(' ')[1]!;
      return /^git\b/.test(stat.slice(stat.indexOf('(') + 1, end)) && (parent === String(process.pid) || ours(parent));
    } catch {
      return false;
    }
  };
  let pids: string[];
  try {
    pids = fs.readdirSync(proc).filter((p) => /^\d+$/.test(p) && p !== String(process.pid));
  } catch {
    return false;
  }
  return pids.some((pid) => {
    try {
      return inside(fs.readlinkSync(path.join(proc, pid, 'cwd')), dir) && !ours(pid);
    } catch {
      return false; // it has ended, or is someone else's
    }
  });
}

/** Anything at all by that name, a link to nowhere too. */
export function isThere(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** What tells a folder from another put in its place. Undefined for anything but a real one, a link to one too. */
export function folderId(dir: string): string | undefined {
  const s = fs.lstatSync(dir, { throwIfNoEntry: false });
  return s?.isDirectory() ? `${s.dev}:${s.ino}` : undefined;
}

/** Which thread each copy was made for, kept on disk. A copy's folder may have gone: its entry stays for as long as its thread. */
export class CopyList {
  private file: string;
  constructor(file: string) {
    this.file = file;
  }

  all(): Record<string, Copy> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Copy>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
  }

  set(threadId: string, copy: Copy | undefined): void {
    const { [threadId]: _was, ...rest } = this.all();
    atomicWriteFileSync(this.file, JSON.stringify(copy ? { ...rest, [threadId]: copy } : rest, null, 2) + '\n', 0o600);
  }

  /** The copy a folder is in, there or gone. */
  holding(dir: string): { threadId: string; copy: Copy; there: boolean } | undefined {
    // Or as it's written, for one that's a link now.
    const at = [realpath(dir), path.resolve(dir)];
    const found = Object.entries(this.all()).find(([, c]) => at.some((p) => inside(p, c.dir)));
    return found && { threadId: found[0], copy: found[1], there: isThere(found[1].dir) };
  }
}
