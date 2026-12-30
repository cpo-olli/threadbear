// Add a Claude account (Usage, and Add on the setup cards): a claude-N folder
// in the data dir's accounts that nobody has signed in to yet
// (docs/protocol/settings.md, Accounts, "Being added").
//
// The folder holds a marker file until then, and one with it isn't a login:
// discoverAccounts (accounts.ts) leaves it out, so no pool, thread, probe,
// phone or other runner ever sees it. The app opens Terminal on `claude auth
// login` there; the runner takes the marker off once the CLI itself says the
// folder is signed in, asked by SignInState with every other login.
//
// Nothing here deletes a folder. One given up (Cancel, Terminal closed, the app
// or the runner quitting) stays as it is, and the next Add is given it again,
// so there's never more than one, and a sign-in finished late still counts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ADDING_FILE, addingFolders, loginFolders, readLoginProfile, type DiscoveryConfig } from './accounts.ts';
import type { Account } from './protocol.ts';

/** What accounts.add answers: where to sign in, and what its marker holds, for the app to see it's looking at the same folder. */
export type NewLogin = { accountId: string; configDir: string; marker: string };

// Made under this name, then renamed, so a claude-N without its marker (a
// login like any other) is never there even for a moment.
const MAKING = '.threadbear-new-login';
const MARKER = /^[0-9a-f]{32}$/;

// Token Stats gives a login of its own the first free number from 1 to 99,
// looking only in its own folder (LimitsStore.addAccount), and its folder wins
// a number both have (loginFolders): an account added here would go from the
// list, and its threads to another login. So ours start past any number it can
// take, whether it's here or comes later.
const PAST_TOKEN_STATS = 101;

// How `claude auth status` names a Console account's sign-in, kept in the login.
const CONSOLE_KEY = '/login managed key';

/**
 * Whether `claude auth status --json` says somebody signed in to this very
 * folder. A key, a token, a cloud provider or a helper, in the environment or
 * in managed settings, makes the CLI call an empty folder signed in too
 * (2.1.358, 29 Dec 2026), so only what's known to be a folder's own counts.
 * desktop/core/src/claude_signed_in.py has the same rules, and
 * shared/cases/signed-in.json holds both to them.
 */
export function signedInThere(stdout: string, configDir: string): boolean {
  let v: { loggedIn?: unknown; authMethod?: unknown; apiKeySource?: unknown; configDirectory?: unknown } | null;
  try {
    v = JSON.parse(stdout) as typeof v;
  } catch {
    return false;
  }
  if (v?.loggedIn !== true) return false;
  const consoleKey = v.apiKeySource === CONSOLE_KEY;
  const own = v.authMethod === 'claude.ai' || (v.authMethod === 'api_key' && consoleKey) || (v.authMethod === undefined && (v.apiKeySource === undefined || consoleKey));
  if (!own) return false;
  if (typeof v.configDirectory === 'string') {
    const key = folderKey(configDir);
    return key !== undefined && folderKey(v.configDirectory) === key;
  }
  // An older CLI doesn't say which folder it read, and a wrapper may have read
  // one of its own: this one has to show who signed in.
  return readLoginProfile(path.join(configDir, '.claude.json'))?.email !== undefined;
}

function folderKey(dir: string): string | undefined {
  try {
    const st = fs.statSync(dir, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch {
    return undefined;
  }
}

export class NewLogins {
  private cfg: DiscoveryConfig;
  /** Where the folders are made: the app offers Add only when that's its own data folder's (hello.accountsDir). */
  readonly folder: string;
  // What each folder's .claude.json was like when the CLI was last asked.
  private asked = new Map<string, string>();
  // Told when one has become a login (main.ts: the registry reads its folders again).
  onAdded?: (accountId: string) => void;

  constructor(cfg: DiscoveryConfig, folder: string) {
    this.cfg = cfg;
    this.folder = folder;
  }

  /** The folders waiting for a sign-in, as the accounts they'd be. */
  waiting(): Account[] {
    return addingFolders(this.folder).map(({ id, dir }) => ({ id, provider: 'claude', title: id, configDir: dir }));
  }

  /** The folder for the next sign-in: the one already waiting, else a new one. */
  add(): NewLogin {
    let unread = false;
    const folders = loginFolders(this.cfg, () => (unread = true));
    if (unread) throw new Error("the folder your accounts are kept in couldn't be read, so nothing was made.");
    const hidden = new Set(this.cfg.hiddenLogins ?? []);
    for (const { id: accountId, configDir } of this.waiting()) {
      // One of Token Stats' by the same number is what would be listed.
      if (hidden.has(accountId) || folders.get(accountId) !== configDir) continue;
      const marker = readMarker(configDir);
      // Without one by now, somebody has signed in: it's their login.
      if (marker) return { accountId, configDir, marker };
    }
    const making = path.join(this.folder, MAKING);
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    if (!there(making)) fs.mkdirSync(making, { mode: 0o700 });
    // Through a link, the marker would go in the login it points to and hide it.
    if (!fs.lstatSync(making).isDirectory()) throw new Error(`${making} isn't a folder. Move it somewhere else, then try again.`);
    const marker = readMarker(making) ?? writeMarker(making);
    let n = this.nextNumber(folders.keys());
    while (there(path.join(this.folder, `claude-${n}`))) n++;
    const accountId = `claude-${n}`;
    const configDir = path.join(this.folder, accountId);
    fs.renameSync(making, configDir);
    return { accountId, configDir, marker };
  }

  // After every number there is or that something still goes by: a hidden
  // login's, a note's, and whatever else is in the folders by such a name.
  private nextNumber(folders: Iterable<string>): number {
    const ids = [...folders, ...(this.cfg.hiddenLogins ?? []), ...Object.keys(this.cfg.accountNotes ?? {})];
    return Math.max(PAST_TOKEN_STATS, ...ids.map((id) => Number(/^claude-(\d{1,9})$/i.exec(id)?.[1] ?? 0) + 1));
  }

  /** The CLI's been asked about one of `waiting`. If it's signed in, it's a login from here on. */
  answered(account: Account, asked: string, stdout: string): boolean {
    this.asked.set(account.configDir, asked);
    if (!signedInThere(stdout, account.configDir)) return false;
    fs.unlinkSync(path.join(account.configDir, ADDING_FILE));
    this.asked.delete(account.configDir);
    this.onAdded?.(account.id);
    return true;
  }

  /** A sign-in may have been finished in one since the CLI was asked: it writes who it is in .claude.json. */
  moved(): boolean {
    return this.waiting().some((a) => stampOf(a.configDir) !== (this.asked.get(a.configDir) ?? ''));
  }

  /** What `answered` keeps of the moment before the CLI was asked. */
  stamp(account: Account): string {
    return stampOf(account.configDir);
  }
}

function stampOf(configDir: string): string {
  try {
    const st = fs.statSync(path.join(configDir, '.claude.json'), { bigint: true });
    return `${st.ino}:${st.size}:${st.mtimeNs}`;
  } catch {
    return '';
  }
}

/** Something by that name, a link to nothing included. */
function there(file: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

function readMarker(dir: string): string | undefined {
  try {
    const text = fs.readFileSync(path.join(dir, ADDING_FILE), 'utf8');
    return MARKER.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

// Only in the folder being made: in one that's waiting, it going means
// somebody has signed in. What can't be read goes first, as a link there would
// have this written over the file it points to.
function writeMarker(making: string): string {
  const marker = crypto.randomBytes(16).toString('hex');
  const file = path.join(making, ADDING_FILE);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, marker, { mode: 0o600, flag: 'wx' });
  return marker;
}
