// What a plugin's script gets when it asks (docs/protocol/plugins.md, "A
// read"): one of its approved commands, or a set question about git. Runs in
// the runner, after plugin-panels.ts has checked the ask against what you
// allowed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoTop, realpath } from './module-scan.ts';
import { onPath } from './platform.ts';
import { killGroup } from './proc.ts';
import { cutWhole } from './safe-cut.ts';
import { trustBoundEnv } from './script-trust.ts';
import { untrustedGit } from './safe-git.ts';
import { liveCommandEnv } from './shell-allowlist.ts';
import { repoCheckouts } from './plugin-projects.ts';
import { namesOwnFile } from './plugin-ui.ts';

const COMMAND_MS = 20_000;
const MAX_OUT = 2 * 1024 * 1024;
const WORKTREES_KEPT = 100;
// How long what a command printed may take to arrive once it has ended.
const DRAIN_MS = 5_000;

/**
 * `alone`: `cwd` is a folder of Threadbear's that's in no project, whatever repo it may be under
 * (a home folder kept in git). `own`: the plugin's folders, which nothing is started from.
 * `path`: where programs are looked for instead (tests).
 */
export type HostOptions = { cwd: string; signal?: AbortSignal; timeoutMs?: number; home?: string; alone?: { own: string[]; path?: string } };

/** What a program started in `at`, a folder of Threadbear's that's in no project, gets, and which file it is: none when it isn't found. */
export function startAlone(name: string, at: string, opts: { home?: string; path?: string } = {}): { env: Record<string, string | undefined>; file?: string } {
  const base = trustBoundEnv(() => ({}), { home: opts.home ?? os.homedir(), top: at });
  const env = inNoRepo({ ...base, ...(opts.path === undefined ? {} : { PATH: opts.path }) }, at);
  return { env: { ...env, ...liveCommandEnv(env) }, file: programFile(name, env.PATH ?? '') };
}

/**
 * Runs exactly these words, with no shell, in `cwd`, and gives what it
 * printed on stdout. The environment is the one a repo's approved scripts
 * get, without a program from the project ahead of yours on PATH, nor the
 * thread's own key: a command a plugin runs isn't the thread's agent.
 */
export function runWords(words: string[], opts: HostOptions): Promise<string> {
  if (process.platform === 'win32') return Promise.reject(new Error("a plugin can't run commands on Windows yet"));
  const at = realpath(opts.cwd);
  const alone = opts.alone && startAlone(words[0]!, at, { home: opts.home, path: opts.alone.path });
  const bound = () => {
    const env = trustBoundEnv(() => ({}), { home: opts.home ?? os.homedir(), top: repoTop(at) });
    return { ...env, ...liveCommandEnv(env) };
  };
  const env = alone?.env ?? bound();
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('stopped'));
    const name = words[0]!;
    // What was looked at is what's started, by the name it has in the command:
    // one program can be several, going by that (what mise puts on PATH).
    const file = alone ? alone.file : name;
    if (file === undefined) return reject(new Error(`${name} wasn't found`));
    if (opts.alone && namesOwnFile([file], opts.cwd, opts.alone.own)) return reject(new Error(`it runs ${name}, one of the plugin's own files`));
    const child = spawn(file, words.slice(1), {
      argv0: name,
      cwd: opts.cwd,
      env: env as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    const out: Buffer[] = [];
    let size = 0;
    let said = '';
    let over: string | undefined;
    // The whole group, so nothing it left in the background goes on.
    const kill = () => child.pid !== undefined && killGroup(child.pid, 'SIGKILL');
    const letGo = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const stop = (why: string) => {
      over ??= why;
      kill();
      letGo();
    };
    const ms = opts.timeoutMs ?? COMMAND_MS;
    const timer = setTimeout(() => stop(`${name} took over ${Math.round(ms / 1000)} seconds`), ms);
    const aborted = () => stop('stopped');
    opts.signal?.addEventListener('abort', aborted, { once: true });
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > MAX_OUT) return stop(`${name} printed over 2 MB`);
      out.push(d);
    });
    child.stderr.on('data', (d: Buffer) => (said = (said + d.toString('utf8')).slice(-2000)));
    const done = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', aborted);
    };
    child.on('error', (e: NodeJS.ErrnoException) => {
      done();
      reject(new Error(e.code === 'ENOENT' ? `${name} wasn't found` : e.message));
    });
    // Something it started that left the group can hold the pipes open for
    // good. Then it failed: half of what it printed isn't an answer.
    let drain: NodeJS.Timeout | undefined;
    child.on('exit', () => {
      kill();
      drain = setTimeout(() => stop(`${name} left something running`), DRAIN_MS);
    });
    child.on('close', (code) => {
      clearTimeout(drain);
      done();
      if (over) reject(new Error(over));
      else if (code !== 0) reject(new Error(`${name} failed${code === null ? '' : ` (${code})`}${said.trim() ? `: ${cutWhole(said.trim().split('\n').at(-1)!, 200)}` : ''}`));
      else resolve(Buffer.concat(out).toString('utf8'));
    });
  });
}

// The file that starting `name` starts, found on PATH as the system would and
// with every link followed: a name can lead anywhere.
function programFile(name: string, PATH: string): string | undefined {
  const at = name.includes('/') ? name : onPath(name, PATH);
  try {
    return at && fs.realpathSync.native(at);
  } catch {
    return undefined;
  }
}

// Which repo git is in when it isn't told by the folder it starts in, and
// where Threadbear itself was started.
const ELSEWHERE = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_DISCOVERY_ACROSS_FILESYSTEM', 'OLDPWD']);

// Git goes up from the folder it's in looking for a repo, but never into one
// named here. Naming `cwd` itself does nothing, so it's the folder it's in. A
// colon would split that name in two, so then it's told of a repo that isn't there.
function inNoRepo(env: Record<string, string | undefined>, cwd: string): Record<string, string | undefined> {
  const kept = Object.fromEntries(Object.entries(env).filter(([k]) => !ELSEWHERE.has(k)));
  const up = path.dirname(cwd);
  return { ...kept, PWD: cwd, ...(up.includes(path.delimiter) ? { GIT_DIR: path.join(cwd, 'none') } : { GIT_CEILING_DIRECTORIES: up }) };
}

async function mapLimit<T, R>(list: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length) as R[];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await fn(list[i]!);
      }
    }),
  );
  return out;
}

const GIT_QUESTIONS = ['branch', 'log', 'status', 'worktrees'] as const;

/** One of GIT_QUESTIONS about the project `cwd` is in, as data. */
export async function gitAnswer(question: string, opts: HostOptions): Promise<unknown> {
  if (!(GIT_QUESTIONS as readonly string[]).includes(question)) throw new Error(`git can be asked for ${GIT_QUESTIONS.join(', ')}`);
  // Through safe-git.ts, so nothing the repo's own config names is run,
  // whatever it says and whenever it's changed.
  const git = async (args: string[], cwd = opts.cwd) => {
    if (opts.signal?.aborted) throw new Error('stopped');
    const r = await untrustedGit(cwd, args, { env: { GIT_OPTIONAL_LOCKS: '0' }, timeoutMs: opts.timeoutMs ?? COMMAND_MS, maxOutputBytes: MAX_OUT });
    if (!r.ok) throw new Error(`git ${args[0]} failed${r.stderr.trim() ? `: ${cutWhole(r.stderr.trim().split('\n').at(-1)!, 200)}` : ''}`);
    return r.stdout;
  };
  const line = async (args: string[], cwd?: string) => (await git(args, cwd)).trim();
  const quiet = (p: Promise<string>) => p.catch(() => '');
  const base = async () => {
    for (const b of ['main', 'master']) if (await quiet(line(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]))) return b;
    return undefined;
  };
  const count = async (from: string | undefined, to: string) => (from ? Number(await quiet(line(['rev-list', '--count', `refs/heads/${from}..${to}`, '--']))) || 0 : 0);
  switch (question) {
    case 'branch': {
      const from = await base();
      return { name: (await line(['branch', '--show-current'])) || null, base: from ?? null, ahead: await count(from, 'HEAD') };
    }
    case 'log':
      return (await git(['log', '-50', '--format=%H%x09%cI%x09%s'])).split('\n').filter(Boolean).map((l) => {
        const [sha, at, ...subject] = l.split('\t');
        return { sha, at, subject: subject.join('\t') };
      });
    case 'status': {
      const lines = (await git(['status', '--porcelain', '-z'])).split('\0').filter(Boolean);
      const changes: { state: string; path: string }[] = [];
      for (let i = 0; i < lines.length; i++) {
        const state = lines[i]!.slice(0, 2);
        changes.push({ state: state.trim(), path: lines[i]!.slice(3) });
        // A rename's old name follows as an entry of its own.
        if (/[RC]/.test(state)) i++;
      }
      return { count: changes.length, changes: changes.slice(0, 200) };
    }
    default: {
      const from = await base();
      const list = repoCheckouts(opts.cwd, await git(['worktree', 'list', '--porcelain'])).slice(0, WORKTREES_KEPT);
      const here = realpath(opts.cwd);
      return mapLimit(list, 4, async (c) => {
        const changes = await git(['status', '--porcelain'], c.path).then((out) => out.split('\n').filter(Boolean).length, () => null);
        return {
          path: c.path,
          name: c.path.split(/[\\/]/).slice(-2).join('/'),
          branch: c.branch ?? null,
          ahead: c.head ? await count(from, c.head) : 0,
          changes,
          ...(c.locked === undefined ? {} : { locked: c.locked }),
          here: here === realpath(c.path) || here.startsWith(realpath(c.path) + path.sep),
        };
      });
    }
  }
}
