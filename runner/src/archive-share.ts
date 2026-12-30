// Sending this computer's threads to the user's Convex, so agents on their
// other computers can search them: with thread search (the archiveSearch
// experiment) on, and only where the user turned that on.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './fsutil.ts';
import { peekRunnerJson, type RunnerJson } from './config.ts';
import { experimentOn } from './experiments.ts';
import { openSqlite } from './sqlite.ts';

const SEARCH = 'archiveSearch';
// Whether its threads are sent while search is on. From 24 to 29 Dec 2026 an
// experiment of its own, written for everyone, so true alone isn't the user's
// choice: enough for the main computer, which was sending then, while Convex
// takes nothing on it from one with a key of its own (convex/archiveFiles.ts
// allowArchive). Kept, as a runner of those days, gone back to, goes by it.
const SENDS = 'archiveShare';
// That the user turned search on here, in a version that sends with it.
const BY_USER = 'archiveShareByUser';

type Switches = NonNullable<RunnerJson['experiments']>;

/** For the user, where search is on and nothing is sent. */
export const HOW_TO_SEND = 'to start it, turn Thread search off and on in Settings > Advanced > Experiments';

/** `experiments` as it's written after a change. Only the user's own turning thread search on sends; theirs off ends that. A thread or a recipe turning it off and on leaves what they chose. */
export function switched(was: Switches | undefined, now: Switches, user: boolean): Switches {
  const [before, on] = [was?.[SEARCH] === true, now[SEARCH] === true];
  if (before === on || (!on && !user)) return now;
  const chosen = on && (user || (now[BY_USER] === true && now[SENDS] === true));
  // Always said, either way: a runner of 24 to 28 Dec 2026, gone back to, takes a missing one for sending all along.
  return { ...now, [SENDS]: chosen, [BY_USER]: chosen };
}

/** How it is on this computer, read at each use: `sends`, while thread search is on; `here`, what the heartbeat says of both; `byUser`, that it sends as the user turned it on, which lets Convex take it. `copy`: a copy of a real data folder, which sends nothing. */
export function archiveSwitches(home: string, copy: boolean): { searches: () => boolean; sends: () => boolean; here: () => 'off' | 'here' | 'shared'; byUser: () => boolean } {
  const is = (id: string) => peekRunnerJson(home).experiments?.[id] === true;
  const searches = () => experimentOn(home, SEARCH);
  const sends = () => !copy && is(SENDS);
  return { searches, sends, here: () => (!searches() ? 'off' : sends() ? 'shared' : 'here'), byUser: () => searches() && sends() && is(BY_USER) };
}

/** Who asks for something only the user may: they do, by the app or a terminal of their own, and nothing a thread or the runner itself started. */
// `conn`: the connection it's asked over.
export type AskedBy = { user: boolean; conn?: number };

// `off`: the `at` Convex gave as it was told this computer doesn't share (null: it has nothing of it).
type Noted = 'none' | 'on' | 'held' | 'telling' | { off: number | null };

/**
 * What Convex was last told of whether this computer shares its threads: a
 * file beside the index, over however many restarts.
 * - none: nothing was ever sent, so Convex is never asked anything;
 * - held: sharing is on, from before the first of it is sent, and it hasn't
 *   been said yet, as a secret learned while it was off may still be there;
 * - on: said, so Convex must be told once it's off (`on <id>`: with which
 *   key of its own, as what's said goes with one);
 * - telling: switched off, and Convex hasn't answered that it knows;
 * - off: it was told. An older runner, gone back to, sends without knowing
 *   of this file, but what it says moves Convex's `at` on from the one here.
 */
export class ShareNote {
  private file: string;
  private noted: Noted;
  private key?: string;

  constructor(home: string) {
    this.file = path.join(home, 'archive-search', 'shared');
    this.noted = this.read();
  }

  private read(): Noted {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'on';
    }
    if (text === 'held' || text === 'telling') return text;
    this.key = /^on (\S+)$/.exec(text)?.[1];
    const at = /^off (\d+|-)$/.exec(text)?.[1];
    return at === undefined ? 'on' : { off: at === '-' ? null : Number(at) };
  }

  private write(noted: 'on' | 'held' | 'telling' | { off: number | null }, key?: string): void {
    if (JSON.stringify([noted, key]) === JSON.stringify([this.noted, this.key])) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    atomicWriteFileSync(this.file, typeof noted === 'string' ? `${noted}${key ? ` ${key}` : ''}` : `off ${noted.off ?? '-'}`);
    this.noted = noted;
    this.key = key;
  }

  /** Whether Convex may let others find text of this computer's. */
  has(): boolean {
    return typeof this.noted === 'string' && this.noted !== 'none';
  }

  /** Whether it was ever written. */
  none(): boolean {
    return this.noted === 'none';
  }

  /** The `at` of the word that it's off, if that was the last. */
  offAt(): number | undefined {
    return typeof this.noted === 'object' ? (this.noted.off ?? undefined) : undefined;
  }

  /** Whether nothing may be said of what it holds before all of it was looked at. */
  held(): boolean {
    return this.noted === 'held';
  }

  // Sharing is on, before anything is sent: held, unless it has been on all
  // along (`on`, or still held). Any switch off seen since noted something
  // else (leave, off), or `again` says so, if that couldn't be. Throws when it can't be kept: nothing is sent then.
  add(again = false): void {
    if (again || this.noted !== 'on') this.write('held');
  }

  /** It's said to be shared, with this key of its own (keyId): after a look that found all of it made sure of. */
  tell(key?: string): void {
    this.write('on', key);
  }

  /** Whether it's said, with the key of its own this runner has now (`key`: none on the main one, or not known yet). */
  said(key: string | undefined): boolean {
    return this.noted === 'on' && (key === undefined || this.key === key);
  }

  /** It's switched off, and Convex may still have it as shared. */
  leave(): void {
    this.write('telling');
  }

  // One that can't be written is told of again at the next start.
  off(at: number | undefined): void {
    this.write({ off: at ?? null });
  }
}

/**
 * Whether anything of this computer's was ever sent, by its index, when
 * nothing else says: an older runner notes nothing. Read here, as with
 * search off no worker has it open. One that can't be read may have: Convex
 * says so itself, and writes nothing down if it has nothing.
 */
export function sentBefore(dbFile: string): boolean {
  if (!fs.existsSync(dbFile)) return false;
  let db: ReturnType<typeof openSqlite> | undefined;
  try {
    db = openSqlite(dbFile, { readOnly: true });
    return db.prepare('SELECT 1 AS x FROM threads WHERE sent >= 0 LIMIT 1').get() !== undefined || db.prepare('SELECT 1 AS x FROM confirmed WHERE through >= 0 LIMIT 1').get() !== undefined;
  } catch {
    return true;
  } finally {
    db?.close();
  }
}
