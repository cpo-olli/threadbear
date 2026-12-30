// What the other computers send for search (docs/protocol/keys.md, "Archive
// text"; docs/archive-search-plan.md, stage 4), which each does by itself
// once its user has turned Thread search on there. Taking one computer's
// archive out again (archive:clearRunnerArchive). And, apart from that, which computers' agents
// may search what all the others send (archive:allowSearch, API 182).
//
// The rules and words are here; main.ts wires them to
// `runners.archiveAccess`, `runners.setArchiveSearch` and
// `runners.clearArchive`, which `tb runner archive` calls. The user's alone: rpc-gate.ts refuses all but the first to
// every thread, and usersOnly to what the runner itself started.
import type { AskedBy } from './archive-share.ts';
import { ErrorCode, RpcError } from './protocol.ts';

const ARCHIVE_ACCESS_API_VERSION = 180;
const ARCHIVE_SEARCH_ACCESS_API_VERSION = 182;
// Before it Convex takes nothing on the word of a computer's own user.
const ARCHIVE_BY_USER_API_VERSION = 195;

/** Throws unless the user asks: not for the runner's own jobs either (a schedule's check), as a thread writes those. */
export function usersOnly(by: AskedBy | undefined): void {
  if (by?.user !== true) throw new RpcError(ErrorCode.notAllowed, "Whose agents may search the user's other computers, and what one sent being cleared, is the user's to choose: tb runner archive in a terminal of their own.");
}

type Said = { at: number; says: 'all' | 'some' | 'reading' | 'unsure' | 'off'; threads: number; gaps: number; more?: true };
/** One computer: what it holds in Convex and what it last said of it. `shares`: whether its threads are taken (its key works, and its user turned Thread search on there; before API 195, the main Mac let it). `searches`: whether its agents may search the others, and `used`, what they have today, in UTC (none of either from a backend before API 182). `live`: its key works. `there`: whether thread search is on at that computer, and sends its threads (`shared`) or not (none: a runner or backend from before API 183). `movedIn`: threads that came to it in a move, up to 21, but for any it has sent nothing of since. */
export type ArchiveAccessRow = { runnerId: string; name: string; live: boolean; shares: boolean; textBytes: number; indexBytes: number; files: number; allowance: number; movedIn: number; said: Said | null; there?: 'off' | 'here' | 'shared'; searches?: boolean; used?: { searches: number; texts: number; bytes: number; full?: 'hour' | 'day' } };
// `tooOld`: Convex is from before API 195.
export type ArchiveAccess = { runners: ArchiveAccessRow[]; blocked?: string; tooOld?: true };

export type ArchiveAccessDeps = {
  // The backend's API version once sync is on and it has answered; undefined with sync off.
  apiVersion: () => number | undefined;
  // This runner holds the main key.
  ownerKey: () => boolean;
  // This runner's own id: it isn't listed.
  selfId: () => string | undefined;
  call: (kind: 'query' | 'mutation', fn: string, args: Record<string, unknown>) => Promise<unknown>;
};

function archiveAccessBlocked(deps: ArchiveAccessDeps): string | undefined {
  const api = deps.apiVersion();
  if (api === undefined) return 'What other computers send for search needs sync on.';
  if (!deps.ownerKey()) return "Only the main Mac's runner sees what the other computers send for search.";
  if (api < ARCHIVE_ACCESS_API_VERSION) return `What other computers send for search needs backend API ${ARCHIVE_ACCESS_API_VERSION}; it's on ${api}. Deploy it from the main Mac.`;
  return undefined;
}

/** `runners.archiveAccess`: each other computer and its archive, or why there are none. */
export async function listArchiveAccess(deps: ArchiveAccessDeps): Promise<ArchiveAccess> {
  const blocked = archiveAccessBlocked(deps);
  if (blocked) return { runners: [], blocked };
  const rows = (await deps.call('query', 'archive:listRunnerArchives', {})) as ArchiveAccessRow[];
  return { runners: rows.filter((r) => r.runnerId !== deps.selfId()), ...(deps.apiVersion()! < ARCHIVE_BY_USER_API_VERSION ? { tooOld: true as const } : {}) };
}

// The computer asked for, as the backend has it.
async function rowOf(deps: ArchiveAccessDeps, runnerId: string): Promise<ArchiveAccessRow> {
  const { runners, blocked } = await listArchiveAccess(deps);
  if (blocked) throw new Error(blocked);
  if (runnerId === deps.selfId()) throw new Error("This is the main Mac: that's for your other computers.");
  const row = runners.find((r) => r.runnerId === runnerId);
  if (!row) throw new Error(`${runnerId} isn't another computer with a key of its own (tb runner archive lists them).`);
  return row;
}

/** `runners.setArchiveSearch`: whether one computer's agents may search the others, and its row as it is then. Throws with why it couldn't. */
export async function setArchiveSearch(deps: ArchiveAccessDeps, runnerId: string, on: boolean): Promise<ArchiveAccessRow> {
  const row = await rowOf(deps, runnerId);
  const api = deps.apiVersion() ?? 0;
  if (api < ARCHIVE_SEARCH_ACCESS_API_VERSION) throw new Error(`Letting another computer's agents search needs backend API ${ARCHIVE_SEARCH_ACCESS_API_VERSION}; it's on ${api}. Deploy it from the main Mac.`);
  if (on && !row.live) throw new Error(`${runnerId}'s key is revoked, so its agents can't ask: give it a new one first (tb runner add).`);
  await deps.call('mutation', 'archive:allowSearch', { runnerId, allowed: on });
  return rowOf(deps, runnerId);
}

// A call takes out 200 rows, so this is far past what one computer may hold.
const MOST_CALLS = 2000;

/** `runners.clearArchive`: takes out one computer's archive and nothing else; what it held. Throws with why it couldn't, or if it was cut off: asked again, it goes on. */
export async function clearArchiveOf(deps: ArchiveAccessDeps, runnerId: string): Promise<ArchiveAccessRow> {
  const row = await rowOf(deps, runnerId);
  let why = "there's more than one go takes out";
  for (let i = 0; i < MOST_CALLS; i++) {
    try {
      if (((await deps.call('mutation', 'archive:clearRunnerArchive', { runnerId })) as { done?: boolean }).done) return row;
    } catch (e) {
      const said = (e as { data?: { kind?: string; message?: string } } | null)?.data;
      // It's sending again (convex/archive.ts clearRunnerArchive).
      if (said?.kind === 'badArgs' && said.message) throw new Error(said.message);
      why = e instanceof Error ? e.message : String(e);
      // Whether the first got there isn't known.
      if (!i) throw new Error(`Clearing ${nameOf(row)} didn't get an answer, so it may not have begun (${why}). Run it again to go on.`);
      break;
    }
  }
  throw new Error(`Clearing ${nameOf(row)} was cut off part way (${why}). Some of what it sent is still in your Convex, and hidden: run it again and it carries on.`);
}

/**
 * `tb runner archive`: the list, or one computer's agents let search or
 * its archive cleared, asked of the runner, which refuses those to a thread.
 * Letting one search and clearing one say what they'll do and stop there without `--yes`.
 */
export async function runnerArchive(client: { call: (method: string, params?: Record<string, unknown>) => Promise<unknown> }, args: string[], f: { yes: boolean; json: boolean }, print: (s: string) => void, fail: (s: string) => number): Promise<number> {
  const [id, verb, word, ...more] = args;
  const usage = 'tb runner archive [<runnerId> search on|off | <runnerId> clear] (tb runner archive lists them)';
  // It was a switch of its own until 29 Dec 2026.
  if (verb === 'share') return fail('Nothing has changed: a computer sends its threads by itself now, once you turn Thread search on there (Settings > Advanced > Experiments on that computer).');
  const search = verb === 'search' && (word === 'on' || word === 'off') ? word : undefined;
  if (more.length || (id !== undefined && !search && !(verb === 'clear' && word === undefined))) return fail(`usage: ${usage}`);
  const all = (await client.call('runners.archiveAccess', {})) as ArchiveAccess;
  if (id === undefined) return print(f.json ? JSON.stringify(all, null, 2) : formatArchiveAccess(all, Date.now())), 0;
  if (all.blocked) return fail(all.blocked);
  const row = all.runners.find((r) => r.runnerId === id);
  if (!row) return fail(`${JSON.stringify(plain(id, 80))} isn't another computer with a key of its own: tb runner archive lists them.`);
  const again = `Nothing has changed yet. To go on: tb runner archive ${id} ${search ? `search ${search}` : 'clear'} --yes`;
  if (search && row.searches === undefined) return fail(`Letting another computer's agents search needs backend API ${ARCHIVE_SEARCH_ACCESS_API_VERSION}. Deploy it from the main Mac.`);
  if (search === 'on') {
    print(beforeSearching(row));
    if (!f.yes) return fail(again);
    await client.call('runners.setArchiveSearch', { runnerId: id, on: true });
    print(`On. Agents on ${nameOf(row)} can search and read the others within five minutes, or sooner once one of them tries: its first try may still be refused, so have it try again half a minute later. tb runner archive shows how much they do.`);
    return 0;
  }
  if (search === 'off') {
    await client.call('runners.setArchiveSearch', { runnerId: id, on: false });
    print(`Off. Agents on ${nameOf(row)} can't search or read any other computer's threads from now. What they have read already is in their threads.${row.there === 'shared' && row.shares ? ' It still sends its own.' : ''}`);
    return 0;
  }
  print(beforeClearing(row));
  if (!f.yes) return fail(again);
  await client.call('runners.clearArchive', { runnerId: id });
  print(`Done: what ${nameOf(row)} had for search is out of your Convex. Text of threads that moved off it is their new computer's, and stays.`);
  return 0;
}

/** The list for `tb status`, which doesn't wait for it past `ms`: without it, it has no line for them. */
export async function accessInTime(client: { call: (method: string, params?: Record<string, unknown>) => Promise<unknown> }, ms = 2000): Promise<ArchiveAccess | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)));
  // An older runner, or a thread that may not ask, has none.
  const asked = client.call('runners.archiveAccess', {}).then((r) => r as ArchiveAccess, () => undefined);
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

// ---- words

const mib = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MiB`;
const plain = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').slice(0, n);
const nameOf = (r: ArchiveAccessRow) => `${plain(r.name, 60)} (${plain(r.runnerId, 64)})`;

function ago(at: number, now: number): string {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  return min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`;
}

// What it last said, for one that sends.
function saidLine(r: ArchiveAccessRow, now: number): string {
  if (!r.said) return "it hasn't said yet what can be found";
  const when = ago(r.said.at, now);
  // What those had before they came isn't its to send, nor always in its index.
  const moved = r.movedIn ? `; what ${r.movedIn > 20 ? 'more than 20 threads' : r.movedIn === 1 ? '1 thread' : `${r.movedIn} threads`} had before moving to it may not be found` : '';
  switch (r.said.says) {
    case 'all':
      return `${moved ? 'all it sent' : 'all of it'} can be found (said ${when})${moved}`;
    case 'some': {
      const { threads, gaps, more } = r.said;
      const what = [threads ? `${threads} thread${threads === 1 ? '' : 's'}` : '', gaps ? `${gaps} stretch${gaps === 1 ? '' : 'es'} of time` : ''].filter(Boolean).join(' and ');
      return `some may be missing${what ? `, of ${what}${more ? ' and maybe more' : ''}` : ''} (said ${when})${moved}`;
    }
    case 'reading':
      return `it's still reading its threads (said ${when})`;
    case 'off':
      return `it said it sends nothing, so none of it is shown (said ${when})`;
    default:
      return `it can't say what's missing (said ${when})`;
  }
}

// What its agents may search, and have today.
function searchesLine(r: ArchiveAccessRow): string {
  if (!r.searches) return '';
  const u = r.used;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const used = u && (u.searches || u.texts) ? `${n(u.searches, 'search', 'searches')} and ${n(u.texts, 'read', 'reads')} today (UTC), ${mib(u.bytes)} read` : 'none yet today (UTC)';
  return `; its agents search the others: ${used}${u?.full ? `, and stopped at its limit for this ${u.full}` : ''}${(r.there ? r.there === 'off' : r.said?.says === 'off') ? '; thread search is off there, so they have no search till it is on' : ''}`;
}

const held = (r: ArchiveAccessRow) => `${mib(r.textBytes)} of text and ${mib(r.indexBytes)} of search index, of the ${mib(r.allowance)} it may hold`;

// Why one sends nothing; undefined: it sends.
function sendsNothing(r: ArchiveAccessRow, tooOld?: true): string | undefined {
  if (!r.live) return 'its key is revoked, so it sends nothing';
  if (r.there === 'off') return 'thread search is off there, so it sends nothing';
  if (r.shares && r.there !== 'here') return undefined;
  if (tooOld && r.there === 'shared') return 'it sends nothing, as your Convex is too old to take its threads (it deploys with the next update; if it still sends nothing then, turn Thread search off and on there)';
  return "it isn't sending its threads (to start it, turn Thread search off and on there, in Settings > Advanced > Experiments)";
}

/** One computer's line, in `tb runner archive`. */
function rowLine(r: ArchiveAccessRow, now: number, tooOld?: true): string {
  const why = sendsNothing(r, tooOld);
  if (!why) return `${nameOf(r)}: sends its threads; ${held(r)}; ${saidLine(r, now)}${searchesLine(r)}`;
  // Till it has told Convex so, what it sent can still be found.
  const hidden = !r.live || !r.shares || !r.said || r.said.says === 'off';
  const left = r.files ? `; ${mib(r.textBytes + r.indexBytes)} from before is still in Convex${hidden ? ', and hidden' : ', and found till that computer says so'} (tb runner archive ${plain(r.runnerId, 64)} clear removes it)` : '';
  return `${nameOf(r)}: ${why}${left}${searchesLine(r)}`;
}

/** `tb runner archive`. */
export function formatArchiveAccess(a: ArchiveAccess, now: number): string {
  if (a.blocked) return a.blocked;
  if (!a.runners.length) return 'No other computer has a key of its own, so there is none to send its threads.';
  return [...a.runners.map((r) => rowLine(r, now, a.tooOld)), 'A computer sends its threads by itself once you turn Thread search on there. With it off, tb runner archive <runnerId> clear takes out what it sent.', ...(a.runners.some((r) => r.searches !== undefined) ? ['tb runner archive <runnerId> search on|off chooses whether its agents may search and read the others that send theirs.'] : [])].join('\n');
}

/** `tb status`' lines on the main Mac: the computers that send, have something there still, or whose agents may search the others. None: no line. */
export function archiveAccessLines(a: ArchiveAccess | undefined, now: number): string[] {
  const rows = (a?.runners ?? []).filter((r) => r.there === 'shared' || r.files || r.searches);
  return rows.length ? ['Other computers\' threads in search:', ...rows.map((r) => `  ${rowLine(r, now, a?.tooOld)}`)] : [];
}

/** What's said before a computer's agents are let search the others. */
function beforeSearching(r: ArchiveAccessRow): string {
  return [
    `Agents on ${nameOf(r)} can read full tool output from every other computer that sends its threads for search, without asking you.`,
    "That includes this Mac's own threads, all but those in a private folder here.",
    'An agent there misled by a web page or a file it reads could search all of that. Threads held back because an email or the like started or reached them cannot.',
    'Agents there have search only while Thread search is on there.',
  ].join('\n');
}

/** What's said before a computer's archive is cleared. */
function beforeClearing(r: ArchiveAccessRow): string {
  return [
    `Clearing ${nameOf(r)} removes the text and search index it has in your Convex: ${mib(r.textBytes)} of text and ${mib(r.indexBytes)} of search index, in ${r.files} files, with the record of what it had sent.`,
    "Its threads, messages, schedules and key stay, and so does everything on that computer.",
    "It's refused while that computer is sending, as it would send it all again: turn Thread search off there first.",
    "Text of threads that have moved off it to another computer stays: it's that computer's now.",
    `If Thread search is turned on there again, it sends its threads anew, but not what a thread moved to it had before the move. That part goes now and isn't sent again${r.movedIn ? ` (${r.movedIn > 20 ? 'more than 20' : r.movedIn} of its threads came in a move)` : ''}.`,
  ].join('\n');
}
