// Which GitHub login Threadbear's own gh calls use (docs/guide.md, "GitHub
// logins"). A Mac can have several gh logins (`gh auth status`), and gh uses
// the active one for everything, so a thread in a work project couldn't see
// its org's runs or PRs while a personal login was active (8 Dec 2026).
//
// runner.json `githubLogins` picks one per project, and optionally per repo
// owner for a PR link no such thread has:
//
//   "githubLogins": { "projects": { "p_4b413d77": "work-login" },
//                     "owners": { "Work-Org": "work-login" } }
//
// Per Mac rather than on the project: gh's logins are this Mac's. Anything
// without one keeps gh's active login. The token is read with
// `gh auth token -u <login>` when a call needs it, kept in memory a few
// minutes, and handed to gh as GH_TOKEN in that one call's environment:
// never written down, logged, or put in an agent's environment (a thread's
// shell gets the login's name, THREADBEAR_GITHUB_LOGIN, and runner/bin/gh
// reads the token for each call).
import { execFile } from 'node:child_process';
import os from 'node:os';
import { peekRunnerJson } from './config.ts';

export type GithubLogins = { projects: Record<string, string>; owners: Record<string, string> };

// GitHub's rules for a login, and for an org or user as owner.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const PROJECT = /^p_[\w-]+$/;

function pick(raw: unknown, key: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (key.test(k) && typeof v === 'string' && LOGIN.test(v)) out[k] = v;
  }
  return out;
}

// runner.json's githubLogins, with anything that isn't a project id or
// owner mapped to a login left out.
export function parseGithubLogins(raw: unknown): GithubLogins {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const owners = pick(o.owners, LOGIN);
  // Owners compare without case, as GitHub's do.
  return { projects: pick(o.projects, PROJECT), owners: Object.fromEntries(Object.entries(owners).map(([k, v]) => [k.toLowerCase(), v])) };
}

// Read each time it's asked: a hand edit takes effect without a restart.
export function readGithubLogins(home: string): GithubLogins {
  return parseGithubLogins((peekRunnerJson(home) as Record<string, unknown>).githubLogins);
}

// The login for a thread in these projects (oldest first): the first that
// has one.
export function loginForProjects(logins: GithubLogins, projectIds: readonly string[]): string | undefined {
  for (const id of projectIds) if (logins.projects[id]) return logins.projects[id];
  return undefined;
}

export function loginForOwner(logins: GithubLogins, owner: string): string | undefined {
  return logins.owners[owner.toLowerCase()];
}

// ---- Tokens ----

export type ReadToken = (login: string) => Promise<string | undefined>;

// A token is kept this long: gh refreshes one near expiry when asked.
const TOKEN_TTL_MS = 10 * 60_000;
// A login gh hasn't got (another Mac's, or signed out) is asked about again
// after this.
const MISSING_TTL_MS = 60_000;

function ghAuthToken(login: string): Promise<string | undefined> {
  // Without GH_TOKEN or GITHUB_TOKEN, gh would print that instead.
  const env: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: '1' };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  return new Promise((resolve) => {
    execFile('gh', ['auth', 'token', '-h', 'github.com', '-u', login], { cwd: os.tmpdir(), timeout: 10_000, killSignal: 'SIGKILL', env }, (err, stdout) => {
      const token = String(stdout ?? '').trim();
      resolve(!err && /^[\w-]{20,255}$/.test(token) ? token : undefined);
    });
  });
}

// gh auth token, kept in memory. Undefined when gh hasn't got that login, so
// the caller falls back on gh's active one.
export function tokenReader(read: ReadToken = ghAuthToken, now: () => number = Date.now): ReadToken {
  const kept = new Map<string, { at: number; token: Promise<string | undefined> }>();
  return (login) => {
    if (!LOGIN.test(login)) return Promise.resolve(undefined);
    const hit = kept.get(login);
    const t = now();
    if (hit && t - hit.at < TOKEN_TTL_MS) return hit.token;
    const token = read(login).catch(() => undefined);
    kept.set(login, { at: t, token });
    void token.then((v) => {
      if (!v && kept.get(login)?.token === token) kept.set(login, { at: t - TOKEN_TTL_MS + MISSING_TTL_MS, token });
    });
    return token;
  };
}

export const readToken: ReadToken = tokenReader();

// The environment gh gets for a call as `login`: GH_TOKEN when gh has that
// login, else nothing (gh's active login).
export async function ghEnvFor(login: string | undefined, read: ReadToken = readToken): Promise<Record<string, string>> {
  if (!login) return {};
  const token = await read(login);
  return token ? { GH_TOKEN: token } : {};
}
