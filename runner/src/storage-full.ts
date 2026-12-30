// A runner key's storage in Convex being full, so its new pictures wait
// (convex/sync.ts roomForUpload, API 201): what tb status and the app say of
// it, there and on the main Mac, and `tb runner pictures`, which raises the
// limit. Its own module so tb doesn't load the sync engine to print it.
import { parseSize } from './archive-limits.ts';

/** What it held and what it may keep, in bytes. */
export type StorageFull = { held: number; limit: number };
/** Another computer's, as the main Mac hears it. */
export type OtherStorageFull = StorageFull & { runnerId: string; name: string };

const bytes = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** `full` of the upload route's 429; undefined for one that only waits for the hour, or from an older backend. */
export function asStorageFull(v: unknown): StorageFull | undefined {
  const f = v as Partial<StorageFull> | null | undefined;
  return f && bytes(f.held) && bytes(f.limit) ? { held: f.held, limit: f.limit } : undefined;
}

/** `storageFull` of the owner's heartbeat. */
export function asOthersFull(v: unknown): OtherStorageFull[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).flatMap((r) => {
    const full = asStorageFull(r);
    const { runnerId, name } = (r ?? {}) as { runnerId?: unknown; name?: unknown };
    return full && typeof runnerId === 'string' && typeof name === 'string' ? [{ runnerId, name: plain(name, 60), ...full }] : [];
  });
}

const plain = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, n);

// 1024s, as the limit is set in them (parseSize), under the names people use.
export function sizeText(n: number): string {
  const units = ['KB', 'MB', 'GB', 'TB'];
  let u = 0;
  let v = n / 1024;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

// A limit with room to spare, over what it keeps too, should that be more:
// 500 MB, which one computer can have on Convex's Free plan, then 1 GB, then
// twice as much, to the most it can be.
const GB = 1024 ** 3;
function raiseTo(f: StorageFull): string {
  const now = Math.max(f.held, f.limit);
  return now < 0.4 * GB ? '500M' : now < 0.8 * GB ? '1G' : `${Math.min(1024, Math.ceil(now / GB) * 2)}G`;
}

/** Said on the computer whose storage is full. */
export function storageFullText(f: StorageFull): string {
  return `New pictures from this computer aren't reaching your phone, the website or your other computers: the ${sizeText(f.limit)} it may keep in your Convex is full. They wait here and go up once there's room. To make some, run tb runner pictures ${raiseTo(f)} on your main Mac, or delete threads here you're done with (archiving one frees nothing).`;
}

/** Said on the main Mac, of another computer. */
export function otherFullText(f: OtherStorageFull): string {
  return `New pictures from ${f.name} aren't reaching your phone, the website or this computer: the ${sizeText(f.limit)} it may keep in your Convex is full. To make room, run tb runner pictures ${raiseTo(f)} here, or delete threads there you're done with (archiving one frees nothing).`;
}

/** sync:storedFiles' answer. */
type StoredFiles = { limit: number; isDefault: boolean; min: number; max: number; runners: { runnerId: string; name: string; held: number; full?: boolean }[] };

function formatStoredFiles(s: StoredFiles): string {
  const rows = s.runners.map((r) => `  ${plain(r.name, 60)} (${plain(r.runnerId, 64)}): ${sizeText(r.held)}, ${Math.round((r.held / s.limit) * 100)}%${r.full || r.held >= s.limit ? ', full: its new pictures wait for room' : ''}`);
  return [
    `Each of your other computers may keep ${sizeText(s.limit)} of pictures and other files in your Convex${s.isDefault ? ' (the default)' : ''}.`,
    ...(rows.length ? rows : ['  No other computer has a key of its own yet.']),
    `Change it with tb runner pictures <size>, from ${sizeText(s.min)} to ${sizeText(s.max)}, such as 1G, or tb runner pictures default. Convex's Free plan holds 1 GB of files in all, Thread search's included: for more than that you need a paid one.`,
  ].join('\n');
}

/** `tb runner pictures [<size>|default]`: what each other computer keeps, and the limit, which it sets. */
export async function runnerPictures(rest: string[], f: { json?: boolean }, call: (kind: 'query' | 'mutation', fn: string, a: Record<string, unknown>) => Promise<unknown>, print: (s: string) => void, fail: (s: string) => number): Promise<number> {
  const [word, ...more] = rest;
  const limit = word === undefined ? undefined : /^default$/i.test(word) ? null : parseSize(word);
  if (more.length || (word !== undefined && limit === undefined)) return fail('usage: tb runner pictures [<size>|default], a size such as 500M or 1G');
  const s = (await (limit === undefined ? call('query', 'sync:storedFiles', {}) : call('mutation', 'sync:setStoredLimit', { limit }))) as StoredFiles;
  print(f.json ? JSON.stringify(s, null, 2) : formatStoredFiles(s));
  if (!f.json && limit !== undefined && s.runners.some((r) => r.held < s.limit)) print('Pictures there is room for now go up within ten minutes.');
  return 0;
}
