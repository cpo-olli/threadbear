// What of a folder's own files the runner may act on by itself
// (docs/protocol/trust.md): its `.threadbear/worktree.json`, its Claude Code
// settings (checkClaude) and a schedule's check (checkApproved). Named for the
// patch files it first guarded, which Threadbear no longer runs.
//
// A worktree.json is data, but the setup and teardown it names run by
// themselves. Without a gate, opening a thread in a repo someone else wrote
// would run that repo's code before you'd sent a word. So it counts only once
// you've said yes to the repo's, the way VS Code asks before running a
// folder's tasks.
//
// That yes is kept per repo (the folder holding `.threadbear/`, a git worktree
// counting as its main checkout), and lasts through the versions your edits, a
// Full access agent's or a pull bring (patch-repos.ts). What keeps that safe
// is that an agent's edit tools below Full access are refused in `.threadbear/`
// (code-writes.ts, inPatchFolder), and in Auto Claude's classifier is told not
// to write there. Where more could (patch-exposure.ts), a folder changed while
// it could waits for you again ("changed"), as does a worktree moved in from
// another Mac. A Claude shell below Full on a Mac isn't one of those
// windows: since Threadbear stopped sending Claude a sandbox (Mike, 17 Dec
// 2026) it can write one unnoticed, part of the same-user gap SECURITY.md
// accepts.
//
// The scripts outside it that its commands run are another matter: those are
// approved by their bytes, and one that has changed waits for you before
// anything runs it (automaticCommand), so an agent that asks first can't get
// a script it edited run as you.
//
// A git worktree counts as its main checkout. Only a worktree git itself
// made counts: the worktree's .git file and the repo's record of it must
// point at each other, so a folder can't claim to be a worktree of a
// trusted repo.
//
// Always trusted: Threadbear's own checkout (the code that's already running you).
import fs, { digestOf } from './trusted-fs.ts';
import type { Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFileSync } from './fsutil.ts';
import { claudeCommands, claudeCommandsKinds, type ClaudeCommands, type ClaudeOptions } from './claude-trust.ts';
import type { Lane, TrustOffThread } from './trust-off-thread.ts';
import { aheadFails, lookAhead, type AheadLook } from './look-ahead.ts';
import { hashFileCached, isBinary, isStandardRuntimeBinary, looksRunnable, MAX_READ_BYTES, reachOf, reachOfCommand, Reads, type FollowOptions, type ScriptReach, type Writes, writeProblem } from './script-trust.ts';
import { describeChanges, fileShas, TrustedVersions, versionKey, type FileShas, type PatchChanges } from './patch-changes.ts';
import { clicksOnly, IS_WINDOWS, pathNamedIn, realPathSync } from './platform.ts';
import { followOptions, isFile, MAX_PATH, namedPaths, PICTURES, realpath, repoTop, resolveHelper, scriptScan } from './module-scan.ts';
import { folderEntries, folderFp, folderScan, MAX_ENTRIES, RepoStore, type RepoRecord } from './patch-repos.ts';
import { exposure } from './patch-exposure.ts';
import { dotDirOf, folderHolding, isWorktreeJson, parseWorktreeJson, commandsIn } from './worktree-json.ts';

export type TrustVerdict =
  // `files`: the files its hash covered (the scripts it runs, and theirs in
  // turn), real paths, and the user-owned programs on PATH its commands
  // reach (`bins`). Absent when the folder is trusted whatever it holds
  // (Threadbear's own), which is how the loader knows not to hold its
  // commands to automaticCommand. `blocked`: scripts it names that run
  // something Threadbear can't follow, with why; a command that runs by
  // itself can't be one. `hash`: this version, which verify() checks
  // again just before one of those commands runs. `digests`: the bytes looked
  // at, by real path, which have to be the ones read.
  | { trusted: true; files?: string[]; bins?: string[]; blocked?: Record<string, string>; hash?: string; digests?: Record<string, string> }
  // 'new': the repo isn't trusted. 'changed': it is, but this folder waits
  // for you again (`changes.note` says why), or a script it runs by itself
  // changed since you approved it (`changes.files`).
  | { trusted: false; reason: 'new' | 'changed'; hash: string; changes?: PatchChanges }
  // Nothing can trust it as it stands (see the top): `problem` says why.
  | { trusted: false; reason: 'unchecked'; problem: string };

// A folder's Claude Code settings that run commands (claude-trust.ts):
// trusted, or nothing in them runs anything, or waiting with what would.
// `grants`: with ClaudeOptions.grants, what they'd let run unasked, in
// words. 'unchecked': the hash can't cover what would run (`problem`), so
// nothing can trust it as it stands.
export type ClaudeVerdict =
  | { trusted: true }
  // `read`: each file the hash was made from, by the hash of the bytes read.
  | { trusted: false; reason: 'new' | 'changed'; hash: string; files: string[]; named: string[]; read: Record<string, string>; grants?: string[] }
  | { trusted: false; reason: 'unchecked'; problem: string; hash: string; files: string[]; named: string[]; read: Record<string, string>; grants?: string[]; silent?: true };

// In front of a folder's Claude settings hashes, in its list of approved ones.
const CLAUDE_PREFIX = 'claude:';
// A schedule's check, as approved (checkDigest), in that folder's list too:
// the same store, the same rules for a worktree, and only the runner's own
// file to write it in, never the backend's row.
export const CHECK_PREFIX = 'check:';

// Where a Claude settings file's approved bytes are kept, by kind of
// thread: a thread that asks first apart from a Full one.
function claudeScope(opts: ClaudeOptions): string {
  return opts.grants ? 'claude-grants\0' : 'claude\0';
}

// Hashes kept per folder: Claude settings and schedule checks.
const HASHES_KEPT = 200;

// The per-folder list of approved hashes: Claude settings (CLAUDE_PREFIX)
// and schedule checks (CHECK_PREFIX). A worktree.json's yes is the repo's
// (patch-repos.ts).
type TrustFile = { version: 1 | 2 | 3; folders: Record<string, string[]> };

// In front of every worktree.json's hash, so none can match another kind's.
const HASH_TAG = 'threadbear-patch-4';
// Control characters (a newline, a NUL): no followed path may hold one.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

// At most this many local files are followed from one worktree.json or check;
// one that reaches more can't be checked.
const MAX_HELPERS = 100;

// Why a trusted repo's `.threadbear` folder waits for you again (heldWhy),
// as the card says it (PatchChanges.note).
const EXPOSED = 'Changed while a thread without Full access could have written it';
const MOVED_IN = 'This worktree came from another Mac with changes to what Threadbear trusts';
const GIT_MISMATCH = "This worktree's .threadbear folder didn't match its git commit";
const UNVOUCHED_MAIN = 'This worktree checked out .threadbear changes from an unvouched main branch';
// A `.threadbear` folder made after its repo was trusted is checked for
// writes from this long after it was made (git writes it in one go).
const FRESH_MS = 10_000;

export interface PatchGate {
  // Whether what a repo's worktree.json says may count.
  check(file: string): Promise<TrustVerdict>;
}

// What the runner keeps: the gate, and the ways in.
export interface PatchTrustStore extends PatchGate {
  // A worktree moved in from another Mac with changes to what trust covers
  // (runner/moves.ts), and back: its worktree.json waits for you, whatever the
  // repo's trust (PatchTrust).
  unvouch?(dir: string): void;
  vouch?(dir: string): void;
  // A worktree's `.threadbear` Threadbear just checked out from main itself,
  // as git has it from `at` on, holding `fp` then (worktrees.ts asGitFrom).
  madeFresh?(folder: string, asGit: { at: number; fp: string }): void;
  // Gates a freshly checked-out worktree's `.threadbear` folder (Worktrees F1):
  // clears an old hold only when `asGit` verified every object on a vouched
  // main; holds the folder when `asGit` fails (corrupted git objects) or when
  // an unvouched main brings `.threadbear` contents not already vouched/trusted.
  gateFresh?(folder: string, opts: { asGit?: { at: number; fp: string }; vouched: boolean; mainFolder?: string }): void;
  // Whether the list of those is one this runner can rely on: written by
  // a runner that keeps it (version 2), and readable. When it isn't, the
  // runner works the list out again from its threads before anything
  // is read (runner/moves.ts settleUnvouched), and hands it here.
  unvouchedKnown?(): boolean;
  settleUnvouched?(dirs: string[]): void;
  // Whether `dir` is in one of them.
  isUnvouched?(dir: string): boolean;
  // Says yes to the repo's worktree.json, when `hash` is what it is now
  // (what the card showed). False when it isn't, or isn't one.
  trust(file: string, hash: string): boolean;
  // Takes that back: it waits again. False when it wasn't trusted (or is
  // trusted whatever it holds).
  untrust(file: string): boolean;
  // An agent's verified edit, in a Full access thread in `folder`, left
  // `file` as bytes hashing to `sha256` (an adapter's 'wrote'). `base`:
  // the hash of the file it edited, or null when it wrote all of it (a
  // Write, or an edit of a missing or empty file). A script a trusted
  // worktree.json runs is approved as the edit left it, while it still has
  // those bytes and an Edit started from approved ones (it vouches for what it
  // changed, not the rest of the file). Never the yes itself: that's yours.
  trustAgentWrite(file: string, sha256: string, base: string | null, folder: string): void;
  // Whether a worktree.json counts whatever it holds, unhashed
  // (Threadbear's own checkout): code-writes looks at that one itself.
  loadsUnhashed(file: string): boolean;
  // Whether `file` is trusted and hashes to `hash` now, read afresh (no
  // cache): checked just before a setup or teardown script runs by itself.
  verify(file: string, hash: string): boolean;
  // Why such a command can't run, for a script it runs outside the repo it
  // runs in that isn't as approved in its own repo, or undefined.
  outsideProblem?(command: string, dir: string): string | undefined;
  // The thread folder's Claude Code settings (claude-trust.ts), with
  // what lets tools run unasked counted too for a thread that asks first
  // (`grants`).
  // `look`, from lookClaude: what the folder's settings run, looked at off
  // the main thread, used in place of looking again when it's of this
  // folder and kind of thread.
  checkClaude(cwd: string, opts?: ClaudeOptions, look?: ClaudeLook): ClaudeVerdict;
  // The slow part of checkClaude, on a worker thread (trust-off-thread.ts).
  // Absent: checkClaude looks for itself.
  lookClaude?(cwd: string, opts?: ClaudeOptions, lane?: Lane): Promise<ClaudeLook>;
  // Several kinds of thread (grants or not) in one look, the folder read
  // once after the other with nothing between, as startSession's checks were.
  lookClaudeKinds?(cwd: string, grants: boolean[], lane?: Lane): Promise<ClaudeLook[]>;
  // Looks at the folder ahead of a new thread's first message (its page
  // opening), kept for that message's look while nothing it read changes
  // (look-ahead.ts). `racy`: not kept, as the folder changed too lately.
  lookAhead?(cwd: string): Promise<{ kept: boolean; racy?: boolean; why?: string }>;
  // That look, for these kinds of thread, when it still holds: checked
  // here and now, on the calling thread. Taken once either way.
  takeAhead?(cwd: string, grants: boolean[]): ClaudeLook[] | undefined;
  trustClaude(cwd: string, hash: string): boolean;
  // An agent's verified Edit or Write to `file` in a Full access thread in
  // `cwd`, which wrote bytes hashing to `sha256` from a file hashing to
  // `base` (null: it wrote all of it): the folder's settings are trusted
  // as they are only while the file still has those bytes, an Edit's
  // `base` was bytes trusted before, and every other file they're hashed
  // from is bytes trusted before or another such edit's. Only a file
  // inside `cwd`. True when they were.
  trustClaudeEdit(cwd: string, file: string, sha256: string, base: string | null): boolean;
  // A schedule's check, run in `cwd`: approve it as it is now (what it runs,
  // hashed), and whether that's what's there now, read afresh. `card`: it's
  // a card's approval, from a thread that asks first, which throws unless
  // that's what's there now and it can all be followed.
  approveCheck(command: string, cwd: string, card?: CheckCard): void;
  checkApproved(command: string, cwd: string): { approved: boolean; hash: string; why?: string };
  save(): void;
}

// Lets every file through: tests that aren't about trust, and `tb land`
// reading the worktree check it was asked to run.
export const TRUST_ALL: PatchTrustStore = {
  check: async () => ({ trusted: true }),
  trust: () => true,
  untrust: () => false,
  trustAgentWrite: () => {},
  loadsUnhashed: () => true,
  verify: () => true,
  checkClaude: () => ({ trusted: true }),
  trustClaude: () => true,
  trustClaudeEdit: () => false,
  approveCheck: () => {},
  checkApproved: () => ({ approved: true, hash: '' }),
  save: () => {},
};

// What a folder's Claude Code settings run, as claudeCommands found it,
// for checkClaude to judge against what's trusted at the time.
// `skipped`: not looked at, as the folder was trusted whatever it held then;
// checkClaude looks for itself if that has changed.
// `ahead`: the look taken ahead, which still held (look-ahead.ts).
export type ClaudeLook = { cwd: string; grants: boolean; found: ClaudeCommands | undefined; skipped?: true; ahead?: true };

const UNVOUCHED_VERSION = 2;

const CHANGE_CACHE_TTL_MS = 30_000;
const CHANGE_CACHE_MAX = 256;
const SAFE_GIT_REF = /^refs\/[A-Za-z0-9._/@+-]+$/;

// Lightweight, non-blocking stamp of a repo's current Git HEAD / ref / reftable
// / index state so scriptChanges() invalidates immediately when an uncommitted
// edit is staged, committed, or moved by a ref update with identical file bytes.
// Every file read uses readHead() (O_NONBLOCK + fstat.isFile() + 8 KB cap) so a
// planted FIFO or device path can never block the runner's event loop.
function gitStateStamp(folder: string): string | undefined {
  let dir = path.resolve(folder);
  let gitDir: string | undefined;
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let st: Stats | undefined;
    try {
      st = fs.lstatSync(dotGit);
    } catch {
      // keep walking up
    }
    if (st) {
      if (st.isDirectory()) {
        gitDir = dotGit;
        break;
      }
      if (st.isFile() || st.isSymbolicLink()) {
        try {
          const target = fs.statSync(dotGit);
          if (target.isDirectory()) {
            gitDir = dotGit;
            break;
          }
          if (target.isFile()) {
            const p = gitdirLine(readHead(dotGit));
            if (p && !(gitDir = pathNamedIn(dir, p))) return undefined;
          }
        } catch {
          return undefined;
        }
        break;
      }
      return undefined;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!gitDir) return 'nogit';
  const readOptional = (p: string): { ok: true; text?: string } | { ok: false } => {
    try {
      return { ok: true, text: readHead(p).trim() };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? { ok: true } : { ok: false };
    }
  };
  let commonDir: string | undefined = gitDir;
  const commonRead = readOptional(path.join(gitDir, 'commondir'));
  if (!commonRead.ok) return undefined;
  if (commonRead.text) commonDir = pathNamedIn(gitDir, commonRead.text);
  if (!commonDir) return undefined;
  const statStamp = (p: string): string => {
    try {
      const st = fs.statSync(p);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '-';
    }
  };
  const headRead = readOptional(path.join(gitDir, 'HEAD'));
  if (!headRead.ok) return undefined;
  const head = headRead.text ?? '';
  let refVal = '';
  if (head.startsWith('ref:')) {
    const ref = head.slice(4).trim();
    if (!SAFE_GIT_REF.test(ref) || ref.includes('..') || ref.includes('//')) return undefined;
    const readRefIn = (base: string): { ok: true; text?: string } | { ok: false } => {
      const realBase = realpath(base);
      const candidate = path.resolve(realBase, ref);
      if (!isInside(candidate, realBase)) return { ok: false };
      let realCandidate: string;
      try {
        realCandidate = realpath(candidate);
      } catch {
        return { ok: true };
      }
      if (!isInside(realCandidate, realBase)) return { ok: false };
      return readOptional(realCandidate);
    };
    const r1 = readRefIn(gitDir);
    if (!r1.ok) return undefined;
    if (r1.text !== undefined) refVal = r1.text;
    else if (commonDir !== gitDir) {
      const r2 = readRefIn(commonDir);
      if (!r2.ok) return undefined;
      refVal = r2.text ?? '';
    }
  }
  // Git's reftable backend updates reftable/tables.list atomically on every ref change.
  const rt1 = readOptional(path.join(gitDir, 'reftable', 'tables.list'));
  if (!rt1.ok) return undefined;
  const rt2 = commonDir !== gitDir ? readOptional(path.join(commonDir, 'reftable', 'tables.list')) : { ok: true as const, text: '' };
  if (!rt2.ok) return undefined;
  return `${gitDir}\0${head}\0${refVal}\0${rt1.text ?? ''}\0${rt2.text ?? ''}\0${statStamp(path.join(commonDir, 'packed-refs'))}\0${statStamp(path.join(gitDir, 'index'))}`;
}

export class PatchTrust implements PatchTrustStore {
  private file?: string;
  private folders = new Map<string, string[]>();
  private always: string[];
  // Bounds the .mcp.json search (claude-trust.ts); tests set it.
  private claudeHome?: string;
  // Each worktree.json's hash, cached while nothing it was made from changes.
  private hashes = new Map<string, HashEntry>();
  // Cached card-diff descriptions from describeChanges() and in-flight dedup:
  // loadPatchSet polls every 15 s across open threads, so an unapproved script
  // change would otherwise spawn dozens of git calls per poll. Purely UI card
  // text (the trust verdict is already false before scriptChanges runs).
  private changeCache = new Map<string, { at: number; value: PatchChanges | undefined }>();
  private changeInFlight = new Map<string, Promise<PatchChanges | undefined>>();
  private changeCacheGen = 0;
  // Bytes, by real path and SHA-256, that a Full access agent's verified
  // edit wrote, or that were part of a folder's Claude settings trusted
  // while this runner has run. A script a trusted worktree.json runs is
  // approved as such an edit left it (trustAgentWrite).
  private approved = new Map<string, Set<string>>();
  // What the scripts a worktree.json runs were when they were approved,
  // so a re-ask can say what changed (patch-changes.ts). Describes only:
  // it trusts nothing.
  private versions: TrustedVersions;
  // The trusted repos (patch-repos.ts).
  private repos: RepoStore;

  // `file` undefined keeps it in memory (tests). `always` are folders
  // trusted whatever they hold.
  private offThread: TrustOffThread | undefined;
  // Looks taken ahead of a new thread's first message, by folder (lookAhead).
  private ahead = new Map<string, AheadLook>();
  // offThread: where lookClaude looks (the runner's trust worker); without
  // one, on the calling thread.
  // Whether a held folder is told by what it holds rather than by ctime
  // (heldWhy): Windows, where a program can set a file's ctime. Tests set it.
  private byContent: boolean;

  constructor(opts: { file?: string; always?: string[]; claudeHome?: string; offThread?: TrustOffThread; byContent?: boolean } = {}) {
    this.file = opts.file;
    this.byContent = opts.byContent ?? IS_WINDOWS;
    this.claudeHome = opts.claudeHome;
    this.offThread = opts.offThread;
    this.always = (opts.always ?? []).map((d) => realpath(path.resolve(d)));
    const base = opts.file ? opts.file.replace(/\.json$/, '') : undefined;
    this.versions = new TrustedVersions(base ? base + '-versions.json' : undefined);
    this.repos = new RepoStore(base ? base + '-repos.json' : undefined);
    this.load();
  }

  // Worktrees `always` doesn't reach though their main checkout is in it:
  // one that came from another runner with changes to what trust covers
  // (runner/moves.ts), so what it brought and its Claude settings are
  // held to the stored hashes like any folder's (Codex's review, 10 Nov
  // 2026). Kept in the trust file, not with the thread, so it holds
  // through the thread's delete and cleanup (which runs the teardown) and in whatever's left of the folder, until a worktree is made
  // there afresh (vouch).
  // In a file of its own beside the trust file (patch-trust-unvouched.json),
  // as an older runner still finishing turns after a handover rewrites the
  // trust file with only what it knows (Codex's review).
  // The list has moved twice (security review, 11 Nov 2026, findings 90
  // and 91), and each move without its old form brought the always-trust
  // back to what was held: first a mark on the thread's worktree record
  // (`worktree.unvouched`), then an `unvouched` array in patch-trust.json,
  // now this file, version 2. The trust file's array is taken in whenever
  // it's read (load); the records' marks, and moves finished before any
  // mark, are the runner's to find (settleUnvouched) while this file isn't
  // known good: missing, unreadable, or from before version 2.
  private unvouchedDirs = new Set<string>();
  private unvouchedMtime?: number | null;
  private unvouchedState: 'missing' | 'old' | 'read' | 'broken' = 'missing';
  // The trust file's own array as last read, which a vouch has to clear
  // there too or the next read brings it back.
  private legacyUnvouched = new Set<string>();

  private get unvouchedFile(): string | undefined {
    return this.file ? this.file.replace(/\.json$/, '') + '-unvouched.json' : undefined;
  }

  private loadUnvouched(): void {
    const file = this.unvouchedFile;
    if (!file) return;
    let mtime: number | null;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {
      mtime = null;
    }
    if (mtime === this.unvouchedMtime) return;
    this.unvouchedMtime = mtime;
    if (mtime === null) {
      // Gone: what was known stays, so another process deleting it
      // doesn't trust everything again, and the next start works it out.
      this.unvouchedState = 'missing';
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; unvouched?: unknown };
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.unvouched)) throw new Error('no list');
      this.unvouchedDirs = new Set(raw.unvouched.filter((d): d is string => typeof d === 'string'));
      this.unvouchedState = raw.version === UNVOUCHED_VERSION ? 'read' : 'old';
    } catch {
      // Unreadable: keep what's known rather than trust everything again,
      // and while it's unreadable no worktree has the always-trust
      // (alwaysFor).
      this.unvouchedState = 'broken';
    }
  }

  private saveUnvouched(): void {
    const file = this.unvouchedFile;
    if (!file) return;
    // Version 2 only once the list is known complete (read as version 2, or
    // settleUnvouched): one saved before that, say a crash before the
    // runner worked its list out, gets worked out again.
    const known = this.unvouchedState === 'read';
    atomicWriteFileSync(file, JSON.stringify({ ...(known ? { version: UNVOUCHED_VERSION } : {}), unvouched: [...this.unvouchedDirs] }, null, 2) + '\n');
    this.unvouchedMtime = fs.statSync(file).mtimeMs;
  }

  unvouch(dir: string): void {
    this.loadUnvouched();
    this.unvouchedDirs.add(realpath(path.resolve(dir)));
    this.saveUnvouched();
  }

  vouch(dir: string): void {
    this.load();
    this.loadUnvouched();
    const real = realpath(path.resolve(dir));
    const had = this.unvouchedDirs.delete(real);
    if (had) this.saveUnvouched();
    // Off the trust file's old array too, by writing the file without it.
    if (this.legacyUnvouched.delete(real)) this.save();
  }

  // A `.threadbear` folder in a worktree Threadbear just made from main (or
  // a spare it reset to main), holding what git has there and nothing else
  // from `at` on, and `fp` then (read before git looked, so a write since
  // isn't taken in with it). What was there before went with the reset, and a hold on
  // it with that: its look for writes it didn't make (heldWhy) starts again
  // from `at`, so a window some other thread had open while git rewrote it
  // doesn't keep the next thread's setup from running (THREADBEAR-3P, 4 Dec
  // 2026). Only for a repo already trusted; a link isn't the folder. Not
  // where trust goes by what a folder holds (Windows): a fingerprint read
  // apart from git's look can't say it was git's (heldWhy lets one that holds
  // what a trusted one does through). The record changes only once it's saved.
  madeFresh(folder: string, { at, fp }: { at: number; fp: string }): void {
    if (this.byContent) return;
    let real: string;
    try {
      const st = fs.lstatSync(folder);
      if (!st.isDirectory() || st.isSymbolicLink()) return;
      real = realpath(path.resolve(folder));
    } catch {
      return;
    }
    if (this.repos.status === 'broken') return;
    const key = folderKeyOfDir(path.dirname(path.resolve(folder)));
    const rec = this.repos.get(key) ?? (this.alwaysFor(key, real) ? this.repos.ensure(key, 0) : undefined);
    if (!rec) return;
    const beforeDirs = rec.dirs;
    const beforeVouched = rec.vouchedFps ? [...rec.vouchedFps] : undefined;
    rec.dirs = { ...beforeDirs };
    this.repos.setDir(rec, real, { at, fp, seen: at });
    this.repos.vouchFp(rec, fp);
    try {
      this.repos.save();
    } catch (e) {
      rec.dirs = beforeDirs;
      if (beforeVouched) rec.vouchedFps = beforeVouched;
      else delete rec.vouchedFps;
      throw e;
    }
  }

  // Gates a freshly checked-out worktree's `.threadbear` folder (Worktrees F1).
  // - If `asGit` is missing (tampered/corrupted git objects, symlink, untracked
  //   file): hold the folder so the runner never acts on unverified git data.
  // - If `asGit` verified every object and `vouched` is true (`tb land` or
  //   `followOrigin`): record the fingerprint as vouched and clear any old hold
  //   via `madeFresh`.
  // - If `asGit` verified every object on an unvouched `main`: never clear an
  //   existing hold, and hold the folder unless its `.threadbear` fingerprint
  //   already matches a vouched/trusted version or the clean main checkout.
  gateFresh(folder: string, { asGit, vouched, mainFolder }: { asGit?: { at: number; fp: string }; vouched: boolean; mainFolder?: string }): void {
    let real: string;
    try {
      const st = fs.lstatSync(folder);
      // A symlinked `.threadbear` is already refused as unchecked by patchFolderOf /
      // alwaysDir; never resolve it and put a hold on its target (e.g. mainCheckout's).
      if (!st.isDirectory() || st.isSymbolicLink()) return;
      real = realpath(path.resolve(folder));
    } catch {
      return;
    }
    if (this.repos.status === 'broken') return;
    const key = folderKeyOfDir(path.dirname(path.resolve(folder)));
    const rec = this.repos.get(key) ?? (this.alwaysFor(key, real) ? this.repos.ensure(key, 0) : undefined);
    if (!rec) return;

    // Keep the hold in memory even if saving to disk fails (e.g. ENOSPC), so a
    // failed save never fails open.
    const holdWith = (why: string, fp?: string) => {
      const now = Date.now();
      const d = rec.dirs[real];
      this.repos.setDir(rec, real, { ...(d ?? { at: now }), held: why, heldAt: now, heldFp: fp ?? folderFp(real) });
      this.repos.save();
    };

    if (!asGit) {
      holdWith(GIT_MISMATCH);
      return;
    }
    if (vouched) {
      if (this.byContent) {
        const beforeVouched = rec.vouchedFps ? [...rec.vouchedFps] : undefined;
        this.repos.vouchFp(rec, asGit.fp);
        try {
          this.repos.save();
        } catch (e) {
          if (beforeVouched) rec.vouchedFps = beforeVouched;
          else delete rec.vouchedFps;
          throw e;
        }
      } else {
        this.madeFresh(folder, asGit);
      }
      return;
    }
    // Unvouched main: never clear an existing hold, and only allow through if
    // `.threadbear`'s verified fingerprint already matches a trusted version or
    // the clean main checkout's `.threadbear`.
    if (this.knownFp(rec, asGit.fp)) return;
    if (mainFolder) {
      try {
        const st = fs.lstatSync(mainFolder);
        if (st.isDirectory() && !st.isSymbolicLink()) {
          const mainReal = realpath(path.resolve(mainFolder));
          if (mainReal !== real && this.heldWhy(rec, mainReal) === undefined) {
            const scan = folderScan(mainReal);
            if (scan.complete && scan.fp === asGit.fp) return;
          }
        }
      } catch {
        // Missing or unreadable main checkout `.threadbear`: fall through to hold.
      }
    }
    holdWith(UNVOUCHED_MAIN, asGit.fp);
  }

  // Whether `fp` is what a `.threadbear` folder of this repo held as it was
  // trusted, or as main was landed.
  private knownFp(rec: RepoRecord, fp: string): boolean {
    return Boolean(rec.vouchedFps?.includes(fp)) || Object.values(rec.dirs).some((d) => !d.held && d.fp === fp);
  }

  unvouchedKnown(): boolean {
    this.loadUnvouched();
    return this.unvouchedState === 'read';
  }

  // The runner's list from its threads, added to what's known and saved as
  // version 2: from then on this file is the list.
  settleUnvouched(dirs: string[]): void {
    this.loadUnvouched();
    for (const d of dirs) this.unvouchedDirs.add(realpath(path.resolve(d)));
    this.unvouchedState = 'read';
    this.saveUnvouched();
  }

  isUnvouched(dir: string): boolean {
    this.loadUnvouched();
    const real = realpath(path.resolve(dir));
    return [...this.unvouchedDirs].some((d) => isInside(real, d));
  }

  // `always` for this key, unless `actual` (the real file or folder) is in
  // a worktree it doesn't reach.
  private alwaysFor(key: string, actual: string): boolean {
    if (!this.always.some((d) => isInside(key, d))) return false;
    this.load();
    this.loadUnvouched();
    const real = realpath(path.resolve(actual));
    // A list that can't be read can't say which worktrees are held: only
    // the always-trusted checkouts themselves keep it, none of their
    // worktrees.
    if (this.unvouchedState === 'broken') return this.always.some((d) => isInside(real, d));
    if (!this.unvouchedDirs.size) return true;
    return ![...this.unvouchedDirs].some((d) => isInside(real, d));
  }

  // Reads the file again when another runner (one finishing turns after a
  // handover) has written it since. A missing or unreadable one trusts nothing.
  private loadedMtime?: number;
  private load(): void {
    if (!this.file) return;
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(this.file).mtimeMs;
    } catch {
      return;
    }
    if (mtimeMs === this.loadedMtime) return;
    this.loadedMtime = mtimeMs;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<TrustFile>;
      // Held worktrees, as a runner of 10 Nov kept them here: into the
      // file of their own, before anything can be trusted for lack of them.
      const held = Array.isArray((raw as { unvouched?: unknown }).unvouched) ? ((raw as { unvouched: unknown[] }).unvouched.filter((d): d is string => typeof d === 'string')) : [];
      this.legacyUnvouched = new Set(held);
      if (held.length) {
        this.loadUnvouched();
        const before = this.unvouchedDirs.size;
        for (const d of held) this.unvouchedDirs.add(d);
        if (this.unvouchedDirs.size !== before) this.saveUnvouched();
      }
      this.folders.clear();
      // A file from before version 3 only ever held Claude settings' hashes
      // among patch files' own: a `check:` in one is from no version of this.
      const legacy = typeof raw.version !== 'number' || raw.version < 3;
      for (const [key, list] of Object.entries(raw.folders ?? {})) {
        if (!Array.isArray(list)) continue;
        // Patch files' own hashes were in the same list: nothing loads one now.
        this.folders.set(key, list.filter((h): h is string => typeof h === 'string' && (h.startsWith(CLAUDE_PREFIX) || (!legacy && h.startsWith(CHECK_PREFIX)))));
      }
    } catch {
      // Unreadable: what was known stays, and nothing more is trusted.
    }
  }

  async check(file: string): Promise<TrustVerdict> {
    this.load();
    const key = folderKey(file);
    if (this.alwaysFor(key, file)) return this.checkAlways(key, file);
    const entry = this.hashOf(file);
    const { hash, deps } = entry;
    if (entry.incomplete) return { trusted: false, reason: 'unchecked', problem: entry.incomplete };
    const waits = (reason: 'new' | 'changed', changes?: PatchChanges): TrustVerdict => {
      const card = cardOf(hash, entry.dir);
      if (!card) return { trusted: false, reason: 'unchecked', problem: TOO_BIG };
      return { trusted: false, reason, hash: card, ...(changes ? { changes } : {}) };
    };
    const rec = this.repos.get(key);
    // `worktreeJson`: a yes from when a repo was trusted for its patch files
    // wasn't one to a setup of its own.
    if (!rec?.worktreeJson) return waits('new');
    const firstSeen = this.byContent && !rec.dirs[entry.dir];
    const held = this.heldWhy(rec, entry.dir);
    if (held) return waits('changed', { note: held });
    // The scripts it runs by itself, as approved, or as a Full access
    // agent's edit left them.
    const pending = this.unapproved(rec, entry);
    if (pending.length) {
      const changes = await this.scriptChanges(file, entry);
      return waits('changed', changes ?? { files: pending.map((d) => ({ path: d.name, was: 'changed' as const })) });
    }
    const digests: Record<string, string> = Object.create(null) as Record<string, string>;
    digests[realpath(entry.root)] = entry.own;
    for (const d of deps) {
      if (d.sha256 && isInside(d.path, entry.dir)) digests[realpath(d.path)] = d.sha256;
    }
    // Let through for holding what a trusted folder does (heldWhy), which was
    // read after the hash was: what was hashed has to be what it holds, or a
    // write put back in between would load (Codex's review, 25 Dec 2026).
    if (firstSeen) {
      const now = folderScan(entry.dir);
      const holds = new Map(Object.entries(now.digests).map(([p, sha]) => [realpath(p), sha]));
      if (now.fp !== rec.dirs[entry.dir]?.fp || Object.entries(digests).some(([p, sha]) => holds.get(p) !== sha)) return waits('changed', { note: EXPOSED });
    }
    return { trusted: true, files: [...deps.map((d) => d.path), ...(entry.bins ?? [])], hash, digests, ...(entry.bins ? { bins: entry.bins } : {}), ...(entry.blocked ? { blocked: entry.blocked } : {}) };
  }

  // Threadbear's own checkout's counts whatever it holds, except a folder
  // changed while an agent below Full access could have written it unchecked
  // (heldWhy): that waits for you like a repo's, by the file's own SHA-256 as
  // its hash.
  private checkAlways(key: string, file: string): TrustVerdict {
    // Nothing there: nothing to read, and one written after this look
    // mustn't count unlooked at.
    if (!fs.existsSync(file)) return { trusted: false, reason: 'unchecked', problem: "it isn't there now." };
    const dir = alwaysDir(file);
    // A link to a file outside a `.threadbear` folder is a file an agent
    // that asks first could change, unseen.
    if (!dir) return { trusted: false, reason: 'unchecked', problem: "it's a link to a file outside a .threadbear folder, which an agent that asks first could change: put the file itself in .threadbear." };
    // Kept from the start of time (0), the first time: a folder changed in
    // any window before its first look waits too.
    const had = this.repos.get(key);
    const rec = this.repos.ensure(key, 0);
    if (!had && this.repos.status !== 'broken') this.repos.save();
    // Read and hash the folder bytes BEFORE checking ctimes in `heldWhy`, so a
    // write landing during an exposure window can't sneak its new bytes into
    // `digests` after `heldWhy` already passed (Worktrees F4). Pass `digests`
    // whenever every entry was walked (`!scan.more`) so an unrelated >32 MiB
    // file in `.threadbear` cannot bypass digest verification of its bytes.
    const scan = folderScan(dir);
    const held = this.heldWhy(rec, dir);
    if (!held) return { trusted: true, ...(!scan.more ? { digests: scan.digests } : {}) };
    const card = cardOf(fileSha(path.resolve(file)) ?? '', dir);
    if (!card) return { trusted: false, reason: 'unchecked', problem: TOO_BIG };
    return { trusted: false, reason: 'changed', hash: card, changes: { note: held } };
  }

  // The scripts outside `.threadbear/` a worktree.json runs, and the programs
  // on PATH its commands reach, not approved as they are now. One a Full
  // access agent's verified edit left as it is is approved here.
  private unapproved(rec: RepoRecord, entry: HashEntry): { name: string; sha: string }[] {
    const out: { name: string; sha: string }[] = [];
    let changed = false;
    for (const s of scriptsOf(entry)) {
      if (rec.scripts[s.name]?.includes(s.sha)) continue;
      if (this.isApproved(s.path, s.sha)) {
        changed = this.repos.approveScript(rec, s.name, s.sha) || changed;
        continue;
      }
      out.push(s);
    }
    if (changed) this.repos.save();
    return out;
  }

  // What changed in the scripts since they were last approved, by the
  // version kept then (patch-changes.ts).
  private async scriptChanges(file: string, entry: HashEntry): Promise<PatchChanges | undefined> {
    try {
      const { key, folder, files } = this.versionOf(file, entry);
      const last = this.versions.last(key);
      if (!last) return undefined;
      const was = Object.fromEntries(Object.entries(last.files).filter(([p]) => Object.hasOwn(files, p)));
      if (!Object.keys(files).some((p) => was[p] !== files[p])) return undefined;
      const stamp = gitStateStamp(folder);
      if (stamp === undefined) return await describeChanges({ ...last, files: fileShas(Object.entries(was)) }, files, folder);
      const cacheKey = `${folder}\0${key}\0${last.at}\0${last.head ?? ''}\0${stamp}\0${JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))}`;
      const now = Date.now();
      const cached = this.changeCache.get(cacheKey);
      if (cached && now - cached.at < CHANGE_CACHE_TTL_MS) return cached.value;
      const pending = this.changeInFlight.get(cacheKey);
      if (pending) return await pending;
      const gen = this.changeCacheGen;
      const run = describeChanges({ ...last, files: fileShas(Object.entries(was)) }, files, folder)
        .then((value) => {
          if (this.changeCacheGen === gen) {
            const storedAt = Date.now();
            if (this.changeCache.size >= CHANGE_CACHE_MAX) {
              for (const [k, v] of this.changeCache) {
                if (storedAt - v.at >= CHANGE_CACHE_TTL_MS) this.changeCache.delete(k);
              }
            }
            // Keep existing live entries when at capacity so an ordered scan
            // above CHANGE_CACHE_MAX retains hits instead of thrashing every key.
            if (this.changeCache.has(cacheKey) || this.changeCache.size < CHANGE_CACHE_MAX) {
              this.changeCache.set(cacheKey, { at: storedAt, value });
            }
          }
          return value;
        })
        .catch(() => undefined)
        .finally(() => {
          if (this.changeInFlight.get(cacheKey) === run) this.changeInFlight.delete(cacheKey);
        });
      this.changeInFlight.set(cacheKey, run);
      return await run;
    } catch {
      return undefined;
    }
  }

  // Why the `.threadbear` folder `dir` of a trusted repo waits for you
  // again, or undefined when it doesn't:
  // - you trusted it that way, or it was held since (`held`);
  // - it's in a worktree moved in from another Mac, and isn't what you
  //   trusted there (`pinned`);
  // - something in it changed while an agent below Full access could have
  //   written it with nothing to stop it (patch-exposure.ts). By ctime on
  //   a Mac and Linux, where only the kernel sets it, from when you last
  //   trusted it (or the repo, or the folder was made); by what it holds on
  //   Windows, where a program can set it.
  // A hold is kept until you trust the repo again.
  private heldWhy(rec: RepoRecord, dir: string): string | undefined {
    const d = rec.dirs[dir];
    if (d?.held) return d.held;
    if (this.isUnvouched(dir)) {
      if (d?.pinned) {
        const { fp, complete } = folderScan(dir);
        if (complete && d.pinned === fp) return undefined;
      }
      return MOVED_IN;
    }
    // What it holds now is kept with the hold, so trusting it again takes
    // only what the card was drawn from (trust).
    const hold = (why: string) => {
      const now = Date.now();
      this.repos.setDir(rec, dir, { ...(d ?? { at: now }), held: why, heldAt: now, heldFp: folderFp(dir) });
      this.repos.save();
      return why;
    };
    const watch = exposure();
    if (this.byContent) {
      const { fp, complete } = folderScan(dir);
      if (!d) {
        // A new worktree's: holding exactly what a trusted one here does, it
        // doesn't matter who could have written it (Gemini's review, 25 Dec
        // 2026: any Ask thread since held every new worktree's setup).
        if (!(complete && this.knownFp(rec, fp)) && watch.since(rec.at)) return hold(EXPOSED);
        this.repos.setDir(rec, dir, { at: rec.at, fp, seen: Date.now() });
        this.repos.save();
        return undefined;
      }
      // Too big to see every change: any window since counts.
      if (d.fp === fp && complete) {
        // Seen as it was: a later change is measured from now.
        if (Date.now() - (d.seen ?? d.at) > 60_000) {
          this.repos.setDir(rec, dir, { ...d, seen: Date.now() });
          this.repos.save();
        }
        return undefined;
      }
      if (watch.since(d.seen ?? d.at)) return hold(complete ? EXPOSED : `${EXPOSED} (too many or too big files to check)`);
      // Changed with no such agent running since it was last seen: yours.
      this.repos.setDir(rec, dir, { ...d, fp, seen: Date.now() });
      this.repos.save();
      return undefined;
    }
    let base = Math.max(rec.at, d?.at ?? 0);
    const { entries, more } = folderEntries(dir);
    // A folder git (or you) made after the repo was trusted: from a moment
    // after then, as checking a worktree out takes a while, unless a
    // window was open as it was made, when whoever made it may not be you.
    // A birth time is one its owner can set, later too (setattrlist): one
    // after the earliest last change of anything in it is set, not true.
    const born = entries[0]?.st.birthtimeMs ?? 0;
    const earliest = Math.min(...entries.map((e) => e.st.ctimeMs));
    if (!d && born > base && born <= earliest + 1) base = watch.overlaps(born, born + FRESH_MS) ? born - 1 : born + FRESH_MS;
    if (more && watch.since(base)) return hold(`${EXPOSED} (too many files to check)`);
    const touched = entries.filter((e) => e.st.ctimeMs > base && watch.covers(e.st.ctimeMs)).map((e) => e.rel || '.threadbear');
    return touched.length ? hold(`${EXPOSED} (${listed(touched)})`) : undefined;
  }

  async lookClaude(cwd: string, opts: ClaudeOptions = {}, lane: Lane = 'background'): Promise<ClaudeLook> {
    return (await this.lookClaudeKinds(cwd, [opts.grants === true], lane))[0];
  }

  async lookClaudeKinds(cwd: string, grants: boolean[], lane: Lane = 'background'): Promise<ClaudeLook[]> {
    this.load();
    // Trusted whatever it holds: nothing to look at.
    if (this.alwaysFor(folderKeyOfDir(cwd), cwd)) return grants.map((g) => ({ cwd, grants: g, found: undefined, skipped: true }));
    const found = this.offThread ? await this.offThread.claudeCommands(cwd, this.claudeHome ?? os.homedir(), grants, lane) : claudeCommandsKinds(cwd, this.claudeHome, grants);
    return grants.map((g, i) => ({ cwd, grants: g, found: found[i] }));
  }

  takeAhead(cwd: string, grants: boolean[]): ClaudeLook[] | undefined {
    const ahead = this.ahead.get(cwd);
    if (!ahead) return undefined;
    // Used once: a later CLI looks afresh.
    this.ahead.delete(cwd);
    if (aheadFails(cwd, this.claudeHome ?? os.homedir(), grants, ahead)) return undefined;
    return grants.map((g) => ({ cwd, grants: g, found: undefined, ahead: true as const }));
  }

  async lookAhead(cwd: string): Promise<{ kept: boolean; racy?: boolean; why?: string }> {
    this.load();
    if (this.alwaysFor(folderKeyOfDir(cwd), cwd)) return { kept: false, why: 'trusted whatever it holds' };
    const home = this.claudeHome ?? os.homedir();
    // The message's look runs on the urgent lane, whose worker may not have
    // loaded yet (it loads at its first call, about 40 ms).
    this.offThread?.loadUrgent();
    const reply = this.offThread ? await this.offThread.claudeAhead(cwd, home, [false, true]) : lookAhead(cwd, home, [false, true]);
    if (!reply.ahead) {
      this.ahead.delete(cwd);
      return { kept: false, ...(reply.racy ? { racy: true } : {}), ...(reply.why ? { why: reply.why } : {}) };
    }
    this.ahead.delete(cwd);
    this.ahead.set(cwd, reply.ahead);
    // A few folders at most: one new-thread page is open at a time.
    while (this.ahead.size > 4) this.ahead.delete(this.ahead.keys().next().value!);
    return { kept: true };
  }

  checkClaude(cwd: string, opts: ClaudeOptions = {}, look?: ClaudeLook): ClaudeVerdict {
    this.load();
    const key = folderKeyOfDir(cwd);
    if (this.alwaysFor(key, cwd)) return { trusted: true };
    const found = look && !look.skipped && look.cwd === cwd && look.grants === (opts.grants === true) ? look.found : claudeCommands(cwd, this.claudeHome, opts);
    if (!found) return { trusted: true };
    const known = (this.folders.get(key) ?? []).filter((h) => h.startsWith(CLAUDE_PREFIX));
    const base = { hash: found.hash, files: found.files, named: found.named, read: found.read, ...(found.grants ? { grants: found.grants } : {}) };
    // Before the stored hashes: a yes can't vouch for code the hash didn't see.
    if (found.incomplete) return { trusted: false, reason: 'unchecked', problem: found.incomplete, ...(found.silent ? { silent: true as const } : {}), ...base };
    // Windows, for now (platform.ts, clicksOnly): they'd run by themselves,
    // so they stay off whatever was trusted.
    if (clicksOnly()) return { trusted: false, reason: 'unchecked', problem: "on Windows, a folder's Claude Code hooks and settings that run commands stay off for now.", ...base };
    if (known.includes(CLAUDE_PREFIX + found.hash)) {
      // Kept apart by kind: bytes trusted for what they run (Full) haven't
      // been trusted for the permission rules in them, so an edit can't
      // carry those on (trustClaudeEdit).
      for (const [f, sha] of Object.entries(found.read)) this.approve(claudeScope(opts) + f, sha);
      return { trusted: true };
    }
    return { trusted: false, reason: known.length ? 'changed' : 'new', ...base };
  }

  // Trusting the version a thread that asks first was shown (grants and
  // all) trusts what it runs for a Full thread there too, as it covers it:
  // both hashes are made from this one look, and only when the one shown
  // is what's there now.
  trustClaude(cwd: string, hash: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(hash)) return false;
    const hashes = [CLAUDE_PREFIX + hash];
    const asking = claudeCommands(cwd, this.claudeHome, { grants: true });
    if (asking && !asking.incomplete && asking.hash === hash) {
      const full = claudeCommands(cwd, this.claudeHome);
      if (full && !full.incomplete && full.hash !== hash) hashes.push(CLAUDE_PREFIX + full.hash);
    }
    this.add(folderKeyOfDir(cwd), hashes);
    return true;
  }

  // As a thread that asks first sees them (which covers a Full thread's),
  // when every other file was trusted for that; else as a Full thread
  // does, which leaves the permission rules to be asked about.
  trustClaudeEdit(cwd: string, file: string, sha256: string, base: string | null): boolean {
    const target = path.resolve(cwd, file);
    if (!isInside(realpath(target), realpath(path.resolve(cwd)))) return false;
    for (const opts of [{ grants: true }, {}]) {
      // An Edit wrote only what it changed; the rest is the file it started
      // from, which counts only if it was trusted for this kind of thread (F21).
      if (base !== null && !this.isApproved(claudeScope(opts) + target, base)) continue;
      this.approve(claudeScope(opts) + target, sha256);
      const verdict = this.checkClaude(cwd, opts);
      if (verdict.trusted) return false;
      // Nothing can trust it for a thread that asks first; Full may still.
      if (verdict.reason === 'unchecked') {
        if (opts.grants) continue;
        return false;
      }
      // The hash was made from these bytes, so it vouches for the edit's
      // output and nothing written over it since; and every other file it
      // was made from must be bytes trusted (for this kind of thread) or
      // written by such an edit: a settings.local.json a command wrote
      // isn't the edit's to approve.
      if (verdict.read[target] !== sha256) return false;
      if (!Object.entries(verdict.read).every(([f, sha]) => this.isApproved(claudeScope(opts) + f, sha))) continue;
      if (opts.grants) return this.trustClaude(cwd, verdict.hash);
      this.add(folderKeyOfDir(cwd), [CLAUDE_PREFIX + verdict.hash]);
      return true;
    }
    return false;
  }

  approveCheck(command: string, cwd: string, card?: CheckCard): void {
    if (this.checksHeld(cwd)) throw new Error(WINDOWS_CHECK);
    // Bound as far as it can be is how an owner's check that can't be
    // followed is approved, and for one that writes what it runs that
    // leaves out what runs (Daybreak 153's verify-fix): never approved.
    const writes = this.digestOf(command, cwd).writes;
    if (writes) throw new CheckRefused(`A schedule's check runs by itself, and this one writes a file it then runs, so no approval can cover what will run: ${writes} Nothing changed. Have the check run only files already in the repo, and do any writing in the thread it wakes.`);
    if (card) {
      const now = checkDigest(command, cwd);
      const why = checkCardProblem(command, cwd);
      if (why) throw new Error(`A schedule's check runs by itself, so one a thread that asks first adds must be something Threadbear can follow all the way, and it can't follow this: ${why} Nothing changed. Put it in a shell script that runs only plain programs, or add it from a thread with full access.`);
      const same = card.hash === now.hash && card.folder !== undefined && folderKeyOfDir(card.folder) === folderKeyOfDir(cwd);
      if (!same) throw new Error('What the check runs, or the folder it runs in, changed while the approval card was up (or could not be read when it went up), so nothing changed. Look at it again and ask again.');
    }
    this.add(folderKeyOfDir(cwd), [CHECK_PREFIX + this.digestOf(command, cwd).hash]);
  }

  // A stored approval only ever comes from approveCheck, on this runner, so
  // a row the backend (or another runner) wrote finds nothing here.
  checkApproved(command: string, cwd: string): { approved: boolean; hash: string; why?: string } {
    this.load();
    const { hash, legacyProblemHash, writes } = this.digestOf(command, cwd);
    if (this.checksHeld(cwd)) return { approved: false, hash, why: WINDOWS_CHECK };
    if (writes) return { approved: false, hash, why: writes };
    const known = this.folders.get(folderKeyOfDir(cwd)) ?? [];
    // A check previously approved with `problem: true` only because it read
    // `$THREADBEAR_CHECK_STATE` keeps its approval once followable, provided
    // the exact command, file set, file bytes and resolved bins are unchanged.
    const approved = known.includes(CHECK_PREFIX + hash) || Boolean(legacyProblemHash && known.includes(CHECK_PREFIX + legacyProblemHash));
    return { approved, hash };
  }

  // Windows, for now (platform.ts, clicksOnly): a check runs by itself, so
  // one in a repo's folder doesn't run at all, whatever was approved. One
  // in Threadbear's own checkout, or in a folder no repo holds (home, say),
  // nothing pulled can change under it, and still runs.
  private checksHeld(cwd: string): boolean {
    if (!clicksOnly()) return false;
    if (this.alwaysFor(folderKeyOfDir(cwd), cwd)) return false;
    const real = realpath(path.resolve(cwd));
    return fs.existsSync(path.join(repoTop(real), '.git'));
  }

  // Threadbear's own checkout runs whatever it holds, so there only the
  // command is bound, not what it reaches, or every landing would ask.
  private digestOf(command: string, cwd: string): CheckDigest {
    return checkDigest(command, cwd, this.alwaysFor(folderKeyOfDir(cwd), cwd));
  }

  // Says yes to a repo's worktree.json, by the hash the card showed: only when
  // that's what's there now, so a card for one version can't trust another's
  // scripts. The scripts it runs are approved as they are, and nothing else's. A
  // hold on the folder is lifted only while it holds what it did when it was
  // put on, unless nothing below Full access could have written it since,
  // so what changed after the card was drawn isn't taken with it.
  trust(file: string, hash: string): boolean {
    if (!isWorktreeJson(file) || !/^[0-9a-f]{64}$/.test(hash)) return false;
    this.load();
    const key = folderKey(file);
    if (this.alwaysFor(key, file)) {
      const dir = alwaysDir(file);
      if (!dir || cardOf(fileSha(path.resolve(file)) ?? '', dir) !== hash) return false;
      return this.lift(key, dir, () => {
        const now = trustedAt(dir);
        const rec = this.repos.ensure(key, 0);
        const fp = folderFp(dir);
        this.repos.setDir(rec, dir, { at: now, fp, seen: now });
        this.repos.vouchFp(rec, fp);
      });
    }
    let entry: HashEntry;
    try {
      entry = this.hashOf(file);
    } catch {
      return false;
    }
    if (entry.incomplete || cardOf(entry.hash, entry.dir) !== hash) return false;
    // From the start of time: the repo's other folders are looked at
    // against every window, not only those after this yes.
    return this.lift(key, entry.dir, () => this.approveDir(this.repos.ensure(key, 0), file, entry));
  }

  // Lifts the hold on `dir` and runs `approve`, only while the folder holds
  // what it did when the hold was put on, unless nothing below Full access
  // could have written it since: what changed after the card was drawn
  // isn't taken with it.
  private lift(key: string, dir: string, approve: () => void): boolean {
    const known = this.repos.get(key);
    const d = known?.dirs[dir];
    if (known && d?.held) {
      const { fp, complete } = folderScan(dir);
      if ((d.heldFp === undefined || !complete || fp !== d.heldFp) && exposure().since(d.heldAt ?? 0)) {
        // Waits again, saying what changed since it was shown, so the
        // card drawn next isn't the one you said yes to.
        const since = d.heldAt ?? 0;
        const touched = folderEntries(dir).entries.filter((e) => e.st.ctimeMs > since).map((e) => e.rel || '.threadbear');
        const held = `${EXPOSED}, and changed again after it was shown${touched.length ? ` (${listed(touched)})` : ''}`;
        this.repos.setDir(known, dir, { ...d, held, heldAt: Date.now(), heldFp: fp });
        this.repos.save();
        return false;
      }
    }
    approve();
    this.repos.save();
    this.changeCacheGen++;
    this.changeCache.clear();
    return true;
  }

  untrust(file: string): boolean {
    this.load();
    const key = folderKey(file);
    if (this.alwaysFor(key, file)) return false;
    const had = this.repos.remove(key);
    if (had) this.repos.save();
    this.hashes.clear();
    this.changeCacheGen++;
    this.changeCache.clear();
    return had;
  }

  // The worktree.json `file`, as `entry` hashed it: the scripts it runs, and
  // its folder from now on, a worktree moved in from another Mac as it is now too.
  private approveDir(rec: RepoRecord, file: string, entry: HashEntry): void {
    const { dir } = entry;
    // Trusted till now for its patch files alone: what those ran was no yes to a setup running it.
    if (!rec.worktreeJson) {
      rec.scripts = Object.create(null) as Record<string, string[]>;
      delete rec.vouchedFps;
    }
    rec.worktreeJson = true;
    for (const s of scriptsOf(entry)) this.repos.approveScript(rec, s.name, s.sha);
    this.recordScripts(file, entry);
    const fp = folderFp(dir);
    const at = trustedAt(dir);
    this.repos.setDir(rec, dir, { at, fp, seen: at, ...(this.isUnvouched(dir) ? { pinned: fp } : {}) });
    this.repos.vouchFp(rec, fp);
  }

  // The scripts it runs, as `entry` hashed them, kept as a version
  // (patch-changes.ts), for a re-ask to say what changed.
  private recordScripts(file: string, entry: HashEntry): void {
    try {
      const { key, folder, files } = this.versionOf(file, entry);
      this.versions.record(key, { hash: entry.hash, files }, folder);
    } catch {
      // Only a description is lost.
    }
  }

  // Every record's HEAD written (tests).
  settled(): Promise<void> {
    return this.versions.settled();
  }

  private versionOf(file: string, entry: HashEntry): { key: string; folder: string; files: FileShas } {
    const named = path.resolve(file);
    const folder = realpath(folderHolding(named));
    const own = path.relative(folderHolding(named), named).split(path.sep).join('/');
    const files = fileShas(entry.deps.filter((d) => !isInside(d.path, entry.dir)).map((d): [string, string | null] => [scriptName(d.path, folder), d.sha256 ?? null]));
    return { key: versionKey(folderKey(file), own), folder, files };
  }

  trustAgentWrite(file: string, sha256: string, base: string | null, folder: string): void {
    const target = realpath(path.resolve(file));
    // The thread's own folder only: an agent working in one repo doesn't
    // vouch for another project's scripts.
    if (!isInside(target, realpath(path.resolve(folder)))) return;
    // An Edit wrote only what it changed; the rest of the file is what it
    // started from, which counts only if that was approved bytes (F21).
    if (base !== null && !this.isApproved(target, base) && !this.scriptApproved(target, base)) return;
    this.approve(target, sha256);
  }

  // Whether `sha` of `file` was approved as a script of the trusted repo
  // it's in (the nearest folder up that's one, a worktree as its main
  // checkout).
  private scriptApproved(file: string, sha: string): boolean {
    // Only within the file's own repo, when it's in one: a record of a
    // folder above it is another's.
    let rec: RepoRecord | undefined;
    let at = path.dirname(file);
    const top = fs.existsSync(path.join(repoTop(at), '.git')) ? repoTop(at) : undefined;
    for (let d = at; !rec; d = path.dirname(d)) {
      rec = this.repos.get(folderKeyOfDir(d));
      at = d;
      if (d === top || path.dirname(d) === d) break;
    }
    if (!rec?.worktreeJson) return false;
    // By its name from that folder, as scriptName gave it.
    const rel = path.relative(at, file).split(path.sep).join('/');
    for (const [name, shas] of Object.entries(rec.scripts)) {
      if (shas.includes(sha) && (path.isAbsolute(name) ? name === file : name === rel)) return true;
    }
    return false;
  }

  loadsUnhashed(file: string): boolean {
    return this.alwaysFor(folderKey(file), file);
  }

  verify(file: string, hash: string): boolean {
    this.load();
    if (this.alwaysFor(folderKey(file), file)) return true;
    const rec = this.repos.get(folderKey(file));
    if (!rec?.worktreeJson) return false;
    try {
      const fresh = patchHash(file);
      if (fresh.incomplete || fresh.hash !== hash) return false;
      if (this.heldWhy(rec, fresh.dir)) return false;
      return scriptsOf(fresh).every((s) => rec.scripts[s.name]?.includes(s.sha));
    } catch {
      return false;
    }
  }

  // Why a setup or teardown can't run now, for a script it runs outside the
  // repo it runs in, or undefined. Each such script, and what it runs or
  // imports in turn, must be as approved in its own repo, where that repo's
  // worktree.json runs it: an agent below Full access working there could
  // otherwise change it and have another repo's run it as you. Checked afresh
  // before each command, as verify is.
  outsideProblem(command: string, dir: string): string | undefined {
    this.load();
    try {
      const real = realpath(dir);
      const top = repoTop(real);
      const opts = { folder: real, top, scanJs: scriptScan, resolveImport: resolveHelper, namedPaths, checkPath: true };
      const reach = reachOfCommand(command, 'the command', { ...opts, outside: true });
      // A program of yours on PATH counts only where an agent could write
      // it: in a repo (Homebrew's and ~/.local/bin's are outside any).
      const inRepo = (b: string) => fs.existsSync(path.join(repoTop(path.dirname(realpath(b))), '.git'));
      const binsOf = (r: ScriptReach) => (r.resolvedBins ?? []).filter((b) => !isStandardRuntimeBinary(b, os.homedir()) && inRepo(b));
      const unapproved = (f: string) => {
        const sha = fileSha(f);
        return !sha || !(this.isApproved(f, sha) || this.scriptApproved(f, sha));
      };
      // Each script outside the repo, and what it reaches in turn, its own
      // scripts outside its repo too.
      // From each folder it's run in: its `./x` is there.
      // With the PATH it was run with, where that was set.
      const queue: { file: string; dir: string; searchPath?: string }[] = [];
      const add = (list: ScriptReach['outside'], from: string) => {
        for (const o of list ?? []) {
          if (isInside(o.file, from)) continue;
          for (const d of o.dirs.length ? o.dirs : [real]) {
            for (const sp of o.searchPaths?.length ? o.searchPaths : [undefined]) queue.push({ file: o.file, dir: d, ...(sp !== undefined ? { searchPath: sp } : {}) });
          }
        }
      };
      add(reach.outside, top);
      const seen = new Set<string>();
      while (queue.length) {
        const { file, dir: from, searchPath } = queue.shift()!;
        const key = `${file}\0${from}\0${searchPath ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (seen.size > MAX_HELPERS) return `the command reaches more than ${MAX_HELPERS} scripts outside its repo, more than Threadbear follows.`;
        const fileTop = repoTop(path.dirname(file));
        const own = reachOf(file, { ...opts, folder: from, top: fileTop, outside: true, ...(searchPath !== undefined ? { searchPath } : {}) });
        if (own.problem) return `runs ${file}, outside its repo, and Threadbear can't follow everything that runs: ${own.problem}`;
        for (const f of new Set([file, ...own.files, ...binsOf(own)])) {
          if (unapproved(f)) return `runs ${f}, outside its repo, which isn't as you approved it for its own repo's worktree setup (an agent below Full access may have changed it there). ${
            fs.existsSync(path.join(repoTop(path.dirname(f)), '.threadbear', 'worktree.json')) ? "Trust that repo's setup again and it runs." : "That repo has no .threadbear/worktree.json to approve it with, so keep the script in this repo, or give that one a setup that runs it."
          }`;
        }
        add(own.outside, fileTop);
      }
      return undefined;
    } catch (e) {
      return `Threadbear couldn't follow what it runs outside its repo (${e instanceof Error ? e.message.split('\n')[0] : String(e)}).`;
    }
  }

  private approve(file: string, sha256: string): void {
    const set = this.approved.get(file) ?? new Set<string>();
    set.delete(sha256);
    set.add(sha256);
    // A few versions a file each: enough to carry an edit on.
    while (set.size > 50) set.delete(set.values().next().value!);
    this.approved.set(file, set);
  }

  private isApproved(file: string, sha256: string): boolean {
    return this.approved.get(file)?.has(sha256) ?? false;
  }

  private add(key: string, hashes: string[], save = true): void {
    this.load();
    const list = (this.folders.get(key) ?? []).filter((h) => !hashes.includes(h));
    list.push(...hashes);
    this.folders.set(key, list.slice(-HASHES_KEPT));
    if (save) this.save();
  }

  save(): void {
    if (!this.file) return;
    const out: TrustFile = { version: 3, folders: Object.fromEntries(this.folders) };
    atomicWriteFileSync(this.file, JSON.stringify(out, null, 2) + '\n');
    this.loadedMtime = fs.statSync(this.file).mtimeMs;
  }

  // A worktree.json's hash with its scripts'. Cached until anything it was made
  // from changes: a file's inode, size, mtime, ctime or mode (on macOS and
  // Linux ctime can't be set back, so a write that restores the mtime still
  // shows; on NTFS it can, so Windows reads the bytes again as well), a
  // symlink on the way to one retargeted, or a missing one turning up (a
  // stat and a realpath each; folders are read every 15 seconds).
  private hashOf(file: string): HashEntry {
    const hit = this.hashes.get(file);
    if (hit && hit.looked.same()) return hit;
    const entry: HashEntry = patchHash(file);
    this.hashes.set(file, entry);
    return entry;
  }
}

// `sha256`: the hash of the bytes the hash was made from (none when it's
// missing).
type Dep = { path: string; sha256?: string };
type HashEntry = PatchHash;

// `deps` are the local files hashed with it, those its commands name and run;
// `unnamed`, paths it names that aren't there (so one turning up changes the
// hash); `incomplete`, why it can't count, when it can't. `blocked`, the named
// scripts that run something it can't follow, and why. `own`: the hash of the
// worktree.json's own bytes. `dir`: the `.threadbear` folder it's in, by real
// path. `looked`: what Reads saw, to tell a cached hash still holds.
export type PatchHash = {
  hash: string;
  own: string;
  root: string; // the worktree.json's real path
  dir: string;
  deps: Dep[];
  unnamed: string[];
  looked: Reads;
  bins?: string[];
  incomplete?: string;
  blocked?: Record<string, string>;
};

// A script it runs, by the name it's approved under: its path from
// the folder holding `.threadbear/`, or the whole path outside it.
type Script = { path: string; name: string; sha: string };

// When a folder trusted now counts as trusted from: now, or a moment later
// when a file in it changed earlier in this same millisecond (a ctime has a
// fraction, Date.now doesn't), so what was trusted isn't seen as changed
// after it.
function trustedAt(dir: string): number {
  const now = Date.now();
  const newest = Math.max(0, ...folderEntries(dir).entries.map((e) => e.st.ctimeMs));
  return newest > now && newest < now + 1 ? newest : now;
}

function scriptName(file: string, folder: string): string {
  const rel = path.relative(folder, file);
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : rel.split(path.sep).join('/');
}

// What of that hash needs approving by its bytes: the files outside
// its `.threadbear/` folder (the scripts its commands run, and theirs in
// turn), there now, and the user-owned programs on PATH they reach.
function scriptsOf(entry: PatchHash): Script[] {
  const folder = path.dirname(entry.dir);
  const out: Script[] = [];
  for (const d of entry.deps) if (d.sha256 && !isInside(d.path, entry.dir)) out.push({ path: d.path, name: scriptName(d.path, folder), sha: d.sha256 });
  for (const b of entry.bins ?? []) {
    const sha = isFile(b) ? hashFileCached(b) : undefined;
    out.push({ path: b, name: b, sha: sha ?? 'missing' });
  }
  return out;
}

// The `.threadbear` folder a worktree.json is in, by real path, or why it
// can't count: the folder must be named exactly so on disk (a `.Threadbear`
// the edit guard's match on the name could miss), not be a link to another, and
// hold the file itself.
export function patchFolderOf(file: string): { dir: string } | { problem: string } {
  const named = path.resolve(file);
  const real = (p: string) => {
    try {
      return realPathSync(p);
    } catch {
      return undefined;
    }
  };
  const dir = real(dotDirOf(named));
  const root = real(named);
  if (!dir || !root) return { problem: `can't read ${file}` };
  if (path.basename(dir) !== '.threadbear' || !spelledOnDisk(dir)) return { problem: `its folder is ${dir} on disk, not a .threadbear folder named just so, which only Full access can change.` };
  if (!ownFolder(dotDirOf(named), dir)) return { problem: `its .threadbear folder is a link to ${dir}, which counts as another folder's: put the folder itself there.` };
  if (root !== path.join(dir, path.basename(named)) || !spelledOnDisk(root)) return { problem: `it's a link to ${root}, or spelt another way on disk. Put the file itself in .threadbear.` };
  return { dir };
}

// A worktree.json's hash: SHA-256 over the JSON of [HASH_TAG, its own text's
// hash, [path, hash] for each file it reaches, [program, hash] for each
// user-owned program on PATH], the paths relative to it (so a worktree and its
// main checkout agree) and sorted: what a card shows, and what verify() checks
// again before its setup or teardown runs. The files its commands name, and
// what those run in turn (script-trust.ts), are hashed with it, as they run by
// themselves.
export function patchHash(file: string): PatchHash {
  // Every file is read once, through `reads`: the bytes scanned are the
  // bytes hashed.
  const reads = new Reads();
  const root = reads.real(path.resolve(file)) ?? path.resolve(file);
  // A fifo by that name would hold the read (and the runner) for ever.
  const text = isFile(root) ? reads.read(root) : undefined;
  if (!text) throw new Error(`can't read ${file}`);
  const own = sha256(text);
  let incomplete: string | undefined;
  const placed = patchFolderOf(file);
  const dir = 'dir' in placed ? placed.dir : path.dirname(root);
  if ('problem' in placed) incomplete = `Threadbear won't load it: ${placed.problem}`;
  // The folder holding `.threadbear/`: where its commands run (the worktree's
  // root), so `./setup.sh` is there. The folder as it's named, not its real
  // one, as its commands run from beside the name (bindAutomatic).
  const folder = realpath(folderHolding(file));
  const seen = new Set([root]);
  const deps: Dep[] = [];
  const unnamed = new Set<string>();
  const named = new Set<string>();
  // Settings are data: nothing in them loads, so what's read is their commands.
  const parsed = parseWorktreeJson(text);
  if ('problem' in parsed) incomplete ??= parsed.problem;
  const settings = 'value' in parsed ? commandsIn(parsed.value) : [];
  const commands = new Set(settings.filter((s) => /\S/.test(s) && s.length < 2000));
  const top = repoTop(folder);
  // Named files are hashed, and what a named script runs in turn is followed
  // below. From both places a path is read from, each that's there. A command
  // that `cd`s first isn't worked out here; automaticCommand refuses one that
  // runs by itself. Only code (looksRunnable): a data file it names, like the
  // `./state.json` it writes, would change the hash every run.
  scan: for (const spec of namedPaths(JSON.stringify(settings))) {
    for (const t of [path.resolve(path.dirname(root), spec), path.resolve(folder, spec)]) {
      if (!looksRunnable(t)) continue;
      const target = isFile(t) ? reads.real(t) : undefined;
      if (!target) {
        reads.real(t);
        unnamed.add(t);
        continue;
      }
      named.add(target);
      if (seen.has(target)) continue;
      seen.add(target);
      if (deps.length >= MAX_HELPERS) {
        incomplete ??= `Threadbear follows at most ${MAX_HELPERS} local files, and this reaches more.`;
        break scan;
      }
      deps.push({ path: target });
    }
  }
  // One file with no other name: a hard link from elsewhere would let a write
  // there change it.
  if (!incomplete && (fs.statSync(root, { throwIfNoEntry: false })?.nlink ?? 1) > 1) {
    incomplete = `Threadbear won't load ${path.basename(root)}: it has another name somewhere (a hard link), which anything may change.`;
  }
  // What each named script runs, reads and sources, followed through
  // shells, package scripts and imports: a trusted `./setup.sh` that runs
  // `./helper.sh` ran a changed helper unasked (Daybreak verify-fix,
  // 5 Nov). Its own bound, so a big script doesn't stop the setup.
  const opts = { folder, top, scanJs: scriptScan, resolveImport: resolveHelper, namedPaths, reads };
  let blocked: Record<string, string> | undefined;
  const resolvedBins = new Set<string>();
  const home = os.homedir();
  const noteBins = (bins?: string[]) => {
    for (const b of bins ?? []) if (!isStandardRuntimeBinary(b, home)) resolvedBins.add(b);
  };
  for (const script of named) {
    if (!isInside(script, top) || PICTURES.includes(path.extname(script).toLowerCase())) continue;
    const reach = reachOf(script, opts);
    for (const f of reach.files) {
      if (seen.has(f)) continue;
      seen.add(f);
      deps.push({ path: f });
    }
    noteBins(reach.resolvedBins);
    for (const m of reach.missing) unnamed.add(m);
    if (reach.problem) (blocked ??= {})[script] = reach.problem;
  }
  // Each string followed as a command from the folder, for the files it
  // names in any form (`node scripts/deploy.mjs` left deploy.mjs out when
  // only `./` paths counted: Daybreak verify-fix, 5 Nov).
  if (isInside(folder, top)) {
    for (const command of commands) {
      const reach = reachOfCommand(command, 'the command', opts);
      for (const f of reach.files) {
        if (seen.has(f) || PICTURES.includes(path.extname(f).toLowerCase())) continue;
        seen.add(f);
        deps.push({ path: f });
      }
      noteBins(reach.resolvedBins);
      for (const m of reach.missing) if (unnamed.size < 2000) unnamed.add(m);
      // A Windows network or device path could be a file of the repo's
      // under another name, and can't be hashed.
      if (reach.refused) incomplete ??= `Threadbear won't follow ${reach.refused}: it could be a file in the repo under another name, so trusting this couldn't cover it.`;
    }
  }
  // Windows: what a command run in the folder by a bare name could turn
  // out to be (script-trust.ts, besideRun): hashed, and the list of them
  // watched, so a program dropped there asks again.
  if (IS_WINDOWS && isInside(folder, top)) {
    for (const f of reachOfCommand(':', 'the folder', opts).files) {
      if (seen.has(f)) continue;
      seen.add(f);
      deps.push({ path: f });
    }
  }
  const missing = [...unnamed];
  for (const m of missing) if (!reads.links.has(m)) reads.real(m);
  const here = path.dirname(root);
  const pairs = deps
    .map((d): [string, string] => {
      const bytes = isFile(d.path) ? reads.read(d.path) : undefined;
      const h = bytes ? sha256(bytes) : 'missing';
      if (bytes) d.sha256 = h;
      return [path.relative(here, d.path), h];
    })
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));
  // User-owned PATH executables its commands reach (Codex #5): hashed and
  // watched, so editing `~/bin/cat` changes the hash.
  const bins = [...resolvedBins].sort();
  const binPairs: [string, string][] = [];
  for (const b of bins) {
    reads.watch(b);
    binPairs.push([b, isFile(b) ? (hashFileCached(b) ?? 'missing') : 'missing']);
  }
  const odd = pairs.find(([p]) => CONTROL.test(p));
  if (odd) incomplete ??= `Threadbear won't follow ${JSON.stringify(odd[0])}: a path with a newline or another control character in it.`;
  const huge = [...reads.tooBig][0];
  if (huge) incomplete ??= `Threadbear can't read ${path.relative(here, huge)}: it's over ${MAX_READ_BYTES / 1024 / 1024} MB.`;
  const extra = { ...(incomplete ? { incomplete } : {}), ...(blocked ? { blocked } : {}), ...(bins.length ? { bins } : {}) };
  const hash = sha256(JSON.stringify([HASH_TAG, own, pairs, binPairs]));
  reads.bytes.clear();
  reads.texts.clear();
  reads.parsed.clear();
  return { hash, own, root, dir, deps, unnamed: missing, looked: reads, ...extra };
}

// A command a worktree.json makes Threadbear run by itself (its setup and
// teardown), held to what the hash can vouch for: one script, by a `./` or
// `../` path from the folder holding `.threadbear/`, that's a file inside
// the repo and among the files the hash covered (`files`), then plain
// words as arguments. Anything a shell would work out first (`cd x &&`,
// `VAR=1`, `$(...)`, pipes, `;`, quotes, globs, `sh -c`, `bash x.sh`,
// `npm run`) could run code the hash never saw, and was the hole: `cd
// scripts && ./setup.sh` kept its trust while setup.sh changed (Daybreak,
// 5 Nov). So those fail closed rather than being worked out.
//
// `run` is what to hand the shell: the script by its absolute path, every
// word single-quoted, so the file that runs is the one that was hashed
// whatever folder the command runs in (a thread in a subfolder, a worktree).
export type AutomaticCommand = { run: string } | { problem: string };

const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

export function automaticCommand(command: string, folder: string, files: string[], blocked: Record<string, string> = {}): AutomaticCommand {
  const words = command.trim().split(/[ \t]+/);
  const fix = 'Put the steps in a script in the repo and name just that, like "./scripts/setup.sh --fast", so trusting it covers what runs.';
  if (!words.every((w) => PLAIN_WORD.test(w))) {
    return { problem: `\`${command}\` runs by itself, so it can only be a script and plain words: Threadbear can't vouch for what a shell works out (cd, &&, pipes, variables, quotes). ${fix}` };
  }
  const [script, ...args] = words;
  if (!/^\.\.?\//.test(script)) {
    return { problem: `\`${command}\` runs by itself, so it has to start with a script path like "./setup.sh": ${script} is found on PATH or works out what to run itself, which Threadbear can't vouch for. ${fix}` };
  }
  const target = path.resolve(folder, script);
  if (!isFile(target)) return { problem: `\`${command}\` runs ${script}, which isn't a file in ${folder}.` };
  const real = realpath(target);
  if (!isInside(real, repoTop(realpath(folder)))) return { problem: `\`${command}\` runs ${script}, which is outside the repo, so trusting it can't cover it.` };
  if (!files.includes(real)) {
    return { problem: `\`${command}\` runs ${script}, which Threadbear didn't hash.` };
  }
  const why = Object.hasOwn(blocked, real) ? blocked[real] : undefined;
  if (why) {
    return {
      problem: `\`${command}\` runs by itself, but Threadbear can't follow everything ${script} runs, so trusting it couldn't cover that: ${why} Run other scripts by a plain path ("./scripts/x.sh") and package scripts by a plain name ("npm run build").`,
    };
  }
  // Hashed isn't followed: on Windows a script beside another is hashed
  // as something Windows could run by name, without what it runs being
  // read (Codex's sixth review). So what this one runs is followed now,
  // and must all be covered too.
  const deep = actionCommandProblem(command, folder, files, blocked);
  if (deep) return { problem: `\`${command}\` runs by itself, but it ${deep}` };
  const quote = (w: string) => `'${w.replace(/'/g, `'\\''`)}'`;
  // From the folder holding .threadbear/, which is where the follow
  // started: a hook in a thread in a subfolder ran from there, so the
  // script's own relative paths named files nothing had hashed.
  return { run: `cd ${quote(realpath(folder))} && ${[real, ...args].map(quote).join(' ')}` };
}

// Why what a command's script runs in turn means it mustn't run, or
// undefined when it may: followed from `folder` as the hash followed it, it
// may reach only files the hash covered, no script Threadbear can't follow (`blocked`), and
// nothing it can't follow itself. The follow stops at the first thing it
// can't read, so what comes after that wasn't seen, and an empty list of
// files it did see vouched for nothing: a repo put a malicious script after
// an `eval`, and a press ran it (Daybreak, 7 Nov). A problem is no answer,
// so it's a refusal.
export function actionCommandProblem(command: string, folder: string, files: string[], blocked: Record<string, string> = {}): string | undefined {
  const real = realpath(folder);
  const reach = reachOfCommand(command, 'the command', { folder: real, top: repoTop(real), scanJs: scriptScan, resolveImport: resolveHelper, namedPaths });
  const missed = reach.files.find((f) => !files.includes(f));
  if (missed) return `runs ${path.relative(real, missed)}, which Threadbear didn't hash, so trusting it doesn't cover that.`;
  const stuck = reach.files.find((f) => Object.hasOwn(blocked, f) && blocked[f]);
  if (stuck) return `runs ${path.relative(real, stuck)}, and Threadbear can't follow everything that runs: ${blocked[stuck]}`;
  if (reach.problem) return `can't be checked, so trusting it couldn't cover what it runs: ${reach.problem}`;
  return undefined;
}

// What `command` run from `start.folder` reaches, its scripts outside the
// repo too, each followed from its own folder and repo (checkDigest). `missing`: files it names
// that aren't there yet.
function followOutside(command: string, label: string, start: FollowOptions, reads: Reads): { files: Set<string>; missing: Set<string>; resolvedBins: Set<string>; problem?: string; writeProblem?: string; usedCheckState?: boolean } {
  const files = new Set<string>();
  const missing = new Set<string>();
  const resolvedBins = new Set<string>();
  const seen = new Set<string>();
  const queue: { file: string; dir: string; searchPath?: string }[] = [];
  let problem: string | undefined;
  let anyCheckStateTainted = false;
  let anyShellArith = false;
  let checkStateReadProblem: string | undefined;
  // Each reach's writes, held against all of their runs at the end: a
  // script outside the repo that writes one the check runs (Daybreak 153).
  const writes: Writes = { written: [], reached: [], pending: [], deps: [], exported: [], cleared: [] };
  let wrote: string | undefined;
  const take = (reach: ScriptReach, currentPath?: string) => {
    wrote ??= reach.writeProblem;
    if (reach.checkStateTainted) anyCheckStateTainted = true;
    if (reach.hasShellArith) anyShellArith = true;
    if (reach.checkStateReadProblem) checkStateReadProblem ??= reach.checkStateReadProblem;
    if (reach.writes) {
      writes.written.push(...reach.writes.written);
      writes.reached.push(...reach.writes.reached);
      writes.somewhere ??= reach.writes.somewhere;
      // A variable the check sets is the outside script's to write to too.
      writes.pending!.push(...(reach.writes.pending ?? []));
      writes.deps!.push(...(reach.writes.deps ?? []));
      if (reach.writes.assignsAny) writes.assignsAny = true;
      writes.exported!.push(...(reach.writes.exported ?? []));
      writes.cleared!.push(...(reach.writes.cleared ?? []));
      if (reach.writes.programDirs) writes.programDirs = [...new Set([...(writes.programDirs ?? []), ...reach.writes.programDirs])];
    }
    for (const f of reach.files) files.add(f);
    for (const f of reach.missing) missing.add(f);
    for (const f of reach.resolvedBins ?? []) resolvedBins.add(f);
    for (const { file, dirs, searchPaths } of reach.outside ?? []) {
      const paths = searchPaths?.length ? searchPaths : [currentPath];
      for (const dir of dirs) for (const sp of paths) queue.push({ file, dir, ...(sp !== undefined ? { searchPath: sp } : {}) });
    }
    problem ??= reach.problem;
  };
  take(reachOfCommand(command, label, { ...start, outside: true }), start.searchPath);
  while (queue.length) {
    const { file: script, dir, searchPath } = queue.shift()!;
    const key = `${script}\0${dir}\0${searchPath ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > MAX_HELPERS) {
      problem ??= `${label} reaches more than ${MAX_HELPERS} scripts outside its repo, more than Threadbear follows.`;
      break;
    }
    files.add(script);
    // The script's own repo bounds what's followed as part of it, from the
    // folder it runs in: its `./x` is there, not beside it. Preserve any
    // caller-assigned PATH across the queue boundary (Codex R2 #5).
    const sp = searchPath ?? start.searchPath;
    take(reachOf(script, { ...followOptions(path.dirname(script), reads), folder: dir, outside: true, launches: start.launches, ...(start.checkState && !anyCheckStateTainted ? { checkState: true } : {}), ...(sp !== undefined ? { searchPath: sp } : {}), ...(start.strict ? { strict: true } : {}) }), sp);
  }
  if ((anyCheckStateTainted || anyShellArith) && checkStateReadProblem) problem ??= checkStateReadProblem;
  if (start.checkState && !anyCheckStateTainted) writes.checkState = true;
  const cross = writeProblem(writes, start.top);
  if (cross?.definite) wrote ??= cross.problem;
  else if (cross) problem ??= cross.problem;
  if (wrote) problem = wrote;
  return { files, missing, resolvedBins, ...(problem ? { problem } : {}), ...(wrote ? { writeProblem: wrote } : {}), ...(checkStateReadProblem && !anyCheckStateTainted && !anyShellArith ? { usedCheckState: true } : {}) };
}

// What a schedule's check runs, for binding its approval to (a card, or an
// owner's or Full thread's call): the command, and every file it reaches
// from `cwd` by its bytes. Its scripts outside the repo too, as a check is
// often one by its absolute path, each followed from its own folder and
// repo. A file a command names after something the follow can't read is
// hashed as well, since the follow stopped there (`problem`), though what
// that runs in turn isn't: a thread that asks first can't approve one
// (threadbear-mcp.ts). Programs on PATH and installed packages aren't
// followed, as for a setup's. `commandOnly`: nothing but the command counts.
// `writes`: it writes a file it then runs (Daybreak 153), so no approval,
// an owner's included, can cover what will run.
// A check no one can approve, said to whoever made it, owner included.
export class CheckRefused extends Error {}

export type CheckDigest = { hash: string; legacyProblemHash?: string; files: string[]; bins?: string[]; problem?: string; writes?: string };
// What a card was put up for (threadbear-mcp.ts, checkGuard): the digest and
// folder as it went up, neither when they couldn't be read here.
export type CheckCard = { hash?: string; folder?: string };
const CHECK_TAG = 'threadbear-check-1';

export function checkDigest(command: string, cwd: string, commandOnly = false): CheckDigest {
  if (commandOnly) return { hash: sha256(JSON.stringify([CHECK_TAG, command, []])), files: [] };
  const reads = new Reads();
  const start = { ...followOptions(cwd, reads), checkState: true };
  const followed = followOutside(command, 'the check', start, reads);
  const files = followed.files;
  let problem = followed.problem;
  if (problem) {
    for (const word of command.split(/[\s'"`;&|()<>=]+/)) {
      if (!word || word.length > MAX_PATH) continue;
      const p = path.resolve(start.folder, word.startsWith('~/') ? path.join(os.homedir(), word.slice(2)) : word);
      if (word.includes('/') && isFile(p) && !isBinary(p)) files.add(realpath(p));
    }
  }
  // From the folder inside its repo, so a worktree and its main checkout
  // agree; by the whole path outside it.
  const name = (f: string) => (isInside(f, start.top) ? path.relative(start.folder, f) : f);
  const pairs = [...files]
    .map((f): [string, string] => {
      const bytes = isFile(f) ? reads.read(f) : undefined;
      return [name(f), bytes ? sha256(bytes) : 'missing'];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // Intentionally allowed user-owned executables resolved via PATH (Daybreak
  // 209): hashed via fingerprint-cached SHA-256 so binaries don't trip
  // MAX_READ_BYTES while any modification invalidates the check approval.
  const binPairs = [...followed.resolvedBins]
    .filter((b) => !files.has(b))
    .map((b): [string, string] => [name(b), isFile(b) ? (hashFileCached(b) ?? 'missing') : 'missing'])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const huge = [...reads.tooBig][0];
  if (huge) problem ??= `the check reaches ${huge}, over ${MAX_READ_BYTES / 1024 / 1024} MB, more than Threadbear reads.`;
  // Whether it stopped, not its wording: the bytes say what changed, and a
  // reworded message shouldn't hold every such check.
  const payload = binPairs.length ? [CHECK_TAG, command, pairs, Boolean(problem), binPairs] : [CHECK_TAG, command, pairs, Boolean(problem)];
  const legacyProblemHash =
    !problem && followed.usedCheckState
      ? sha256(JSON.stringify(binPairs.length ? [CHECK_TAG, command, pairs, true, binPairs] : [CHECK_TAG, command, pairs, true]))
      : undefined;
  return {
    hash: sha256(JSON.stringify(payload)),
    ...(legacyProblemHash ? { legacyProblemHash } : {}),
    files: pairs.map(([f]) => f),
    ...(binPairs.length ? { bins: binPairs.map(([f]) => f) } : {}),
    ...(problem ? { problem } : {}),
    ...(followed.writeProblem ? { writes: followed.writeProblem } : {}),
  };
}

// Why a check a thread that asks first wants approved on a card can't be,
// or undefined: it must be followable all the way as a Claude Code hook is
// (FollowOptions.strict), running only programs known to load nothing from
// the folder. A program on PATH handed a data file runs it as code by rules
// of its own (`git -c alias.x='!sh payload.txt' x`, `sqlite3 :memory:
// '.read payload.txt'`, `apply osascript payload.txt`), which a block list
// can't keep up with (Grok's review of Daybreak 165). Not part of the
// digest: an owner's check, or one approved before, keeps its approval.
export function checkCardProblem(command: string, cwd: string): string | undefined {
  const reads = new Reads();
  const start = followOptions(cwd, reads);
  return followOutside(command, 'the check', { ...start, strict: true, checkState: true }, reads).problem ?? checkDigest(command, cwd).problem;
}

// Every file a schedule's check reaches from `cwd`, as checkDigest follows
// it, there yet or not, for writeRunsAsCode: an approved check runs by
// itself, as the runner's user, with nobody watching, and its digest is
// taken a moment before `/bin/sh` opens the scripts. A thread that asks
// first could otherwise edit one in that moment (or any time before a run
// that's already passed its digest), and its edit would run unasked
// (Daybreak 126, 15 Nov 2026). `problem`: what it can't follow, as in
// checkDigest, so the caller fails closed; the paths the command names
// after it are in `files` all the same. `top`: the repo it runs in.
export function checkReach(command: string, cwd: string): { files: string[]; problem?: string; top: string } {
  const reads = new Reads();
  const start = { ...followOptions(cwd, reads), checkState: true };
  const followed = followOutside(command, 'the check', start, reads);
  const files = new Set([...followed.files, ...followed.missing, ...followed.resolvedBins]);
  if (followed.problem) {
    for (const word of command.split(/[\s'"`;&|()<>=]+/)) {
      if (!word || word.length > MAX_PATH || !word.includes('/')) continue;
      files.add(path.resolve(start.folder, word.startsWith('~/') ? path.join(os.homedir(), word.slice(2)) : word));
    }
  }
  return { files: [...files], ...(followed.problem ? { problem: followed.problem } : {}), top: start.top };
}

// The files a shell command run in `folder` reaches, as Threadbear
// follows one (script-trust.ts): the scripts it runs, what
// they import, run and source, there or not. For code-writes, which asks
// before an edit of any of them. `problem`: something it runs that can't
// be followed, a script that isn't there yet included, as the follow
// stops at the first: what came after it wasn't seen.
export function commandFiles(command: string, folder: string): { files: string[]; problem?: string } {
  const real = realpath(folder);
  const reach = reachOfCommand(command, 'the command', { folder: real, top: repoTop(real), scanJs: scriptScan, resolveImport: resolveHelper, namedPaths });
  return { files: [...reach.files, ...reach.missing, ...(reach.resolvedBins ?? [])], ...(reach.problem ? { problem: reach.problem } : {}) };
}

const WINDOWS_CHECK = "On Windows, for now, a schedule's check doesn't run in a repo's folder, as it would run by itself: following what it runs there still has gaps. Give the schedule a folder outside any repo, or no check.";

function sha256(data: Buffer | string): string {
  return digestOf('sha256', data);
}

// The hash of a file's bytes now, or undefined when it can't be read.
function fileSha(file: string): string | undefined {
  try {
    return sha256(fs.readFileSync(file));
  } catch {
    return undefined;
  }
}

function isInside(dir: string, parent: string): boolean {
  const rel = path.relative(parent, dir);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// The folder a worktree.json's trust is kept under: the one holding its
// `.threadbear/`, or, in a git worktree, the same place in the main checkout.
export function folderKey(file: string): string {
  return folderKeyOfDir(folderHolding(file));
}

// The same for a folder itself: where its Claude Code settings' trust is
// kept (claude-trust.ts).
export function folderKeyOfDir(dir: string): string {
  // Real paths: git writes them into a worktree's .git file, and /tmp or
  // a symlinked ~/dev would otherwise be two folders.
  const folder = realpath(path.resolve(dir));
  const top = worktreeTop(folder);
  if (!top) return folder;
  const main = mainCheckoutOf(top);
  return main ? path.join(realpath(main), path.relative(top, folder)) : folder;
}

// The `.threadbear` folder Threadbear's own worktree.json is in, by real path.
function alwaysDir(file: string): string | undefined {
  const placed = patchFolderOf(file);
  return 'dir' in placed ? placed.dir : undefined;
}

// Whether the `.threadbear` it was found through (`named`) is the
// folder itself (`dir`, its real path), in the folder holding it, not a
// link to one elsewhere: a link made where none was would bring another
// folder's settings under this one's trust, and what's checked for changes
// is what it leads to, whose files may be older than the link.
function ownFolder(named: string, dir: string): boolean {
  try {
    return !fs.lstatSync(named).isSymbolicLink() && path.join(realpath(path.dirname(named)), '.threadbear') === dir;
  } catch {
    return false;
  }
}

// Whether `p`'s last name is spelt on disk exactly so, case included: on a
// Mac or Windows disk `.THREADBEAR` is found by `.threadbear`, and a
// folder spelt another way is one a check on the name as spelt (a
// sandbox's write deny, once) could have let an agent below Full access
// make.
function spelledOnDisk(p: string): boolean {
  try {
    return fs.readdirSync(path.dirname(p)).includes(path.basename(p));
  } catch {
    return false;
  }
}

// The hash a waiting one's card carries, and patches.trust must bring
// back: its version with what its whole `.threadbear` folder holds, so a yes
// is to the folder as it was shown.
// None for a folder too big to see all of (folderScan): what was added
// past what it reads wouldn't change it, so a yes could take a file
// written while the card was up (Gemini's review).
function cardOf(hash: string, dir: string): string | undefined {
  const { fp, complete } = folderScan(dir);
  return complete ? digestOf('sha256', `threadbear-card-1\0${hash}\0${fp}`) : undefined;
}

const TOO_BIG = `its .threadbear folder holds more than Threadbear can check (over ${MAX_ENTRIES} entries, a file over 32 MB, or one it can't read), so a card for it couldn't say what you'd be trusting. Keep only what Threadbear reads in there.`;

// What a repo's waiting card carries now (tests).
export function cardHash(file: string): string {
  const h = patchHash(file);
  return cardOf(h.hash, h.dir) ?? '';
}

// Up to ten of a folder's entries, for a note.
function listed(names: string[]): string {
  return `${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${names.length - 10} more` : ''}`;
}

// The nearest folder from `dir` up with a `.git`, when that `.git` is a
// file (a worktree's) rather than a folder. The entry itself, not what it
// points at: a `.git` that's a symlink (to a real worktree's .git file,
// say) is no worktree, as git never makes one, and following it let any
// folder from a zip pass as a worktree of Threadbear's own, always
// trusted checkout (Gautam's scan, 6 Nov).
function worktreeTop(dir: string): string | undefined {
  for (let d = dir; ; d = path.dirname(d)) {
    let st: Stats | undefined;
    try {
      st = fs.lstatSync(path.join(d, '.git'));
    } catch {
      // none here
    }
    if (st) return st.isFile() ? d : undefined;
    if (path.dirname(d) === d) return undefined;
  }
}

// The worktree `dir` is in (its top folder) and that worktree's main
// checkout, both as real paths; undefined outside a worktree git made.
export function worktreeOf(dir: string): { top: string; main: string } | undefined {
  const top = worktreeTop(realpath(path.resolve(dir)));
  const main = top ? mainCheckoutOf(top) : undefined;
  return top && main ? { top, main: realpath(main) } : undefined;
}

// The git folder a worktree's repo keeps for all its checkouts, if git really
// made the worktree: its .git file names `<that folder>/worktrees/<name>`, and
// that one's `gitdir` names this worktree's .git back. `top`'s own .git entry must be a plain
// file (never a symlink, which would read some other worktree's), and the
// path named back must be that entry: `<top>/.git`, with only the folder
// part's symlinks resolved. Comparing the two entries' real paths took a
// symlinked .git as the worktree it points at (Gautam's scan, 6 Nov). None of
// the three is looked at when it names another computer (pathNamedIn).
export function worktreeCommonDir(top: string): string | undefined {
  try {
    const realTop = realPathSync(top);
    const dotGit = path.join(realTop, '.git');
    if (!fs.lstatSync(dotGit).isFile()) return undefined;
    const named = gitdirLine(readHead(dotGit));
    if (!named) return undefined;
    const gitdir = pathNamedIn(realTop, named);
    const back = gitdir && pathNamedIn(gitdir, readHead(path.join(gitdir, 'gitdir')).trim());
    if (!back || path.basename(back) !== '.git' || realPathSync(path.dirname(back)) !== realTop) return undefined;
    const common = pathNamedIn(gitdir, readHead(path.join(gitdir, 'commondir')).trim());
    if (!common) return undefined;
    const name = path.relative(path.join(common, 'worktrees'), gitdir);
    if (!name || name.startsWith('..') || name.includes(path.sep)) return undefined;
    // No link in the last two parts: git goes through one, so its `../..` can
    // be another repo altogether than the one worked out here.
    if (realPathSync(gitdir) !== path.join(realPathSync(common), 'worktrees', name)) return undefined;
    return common;
  } catch {
    return undefined;
  }
}

// The main checkout a worktree belongs to: the folder its repo's `.git` is in.
export function mainCheckoutOf(top: string): string | undefined {
  const common = worktreeCommonDir(top);
  return common && path.basename(common) === '.git' ? path.dirname(common) : undefined;
}

// The start of a small file git writes (a .git file, a worktree's gitdir
// or commondir): a path, so a few KB is plenty, and a huge one planted
// there isn't read whole. Only a plain file: the paths come from the
// folder's .git file, and opening a fifo there would wait for ever, so
// it's opened without waiting and refused.
function readHead(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`${file} isn't a file`);
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// The path a .git file's `gitdir:` line names, read without a regex (a
// lazy match before `\s*$` was quadratic in a line of spaces).
function gitdirLine(text: string): string | undefined {
  for (const line of text.split('\n')) {
    if (!line.startsWith('gitdir:')) continue;
    const p = line.slice('gitdir:'.length).trim();
    return p || undefined;
  }
  return undefined;
}
