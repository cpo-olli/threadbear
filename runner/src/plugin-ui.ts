// What a plugin adds that you can see, read as data (docs/protocol/plugins.md):
// its `ui.json`, what each contribution is, and the list of what it can
// reach. Nothing here runs any of the plugin.
//
// The list is what a Limited plugin is approved by, so everything in the file
// that could do something ends up on it, whole: a command's words, a prompt
// button's message, a page. `newReach` is the whole update rule: a version is
// let in by itself only when it's empty.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpath, repoTop } from './module-scan.ts';
import { clicksOnly, isLocalPath } from './platform.ts';
import type { HookTell } from './protocol.ts';
import { cutWhole } from './safe-cut.ts';
import { eitherOf, runsAnother, sameLetters, shellWord } from './plugin-words.ts';

export const PLUGIN_NAMESPACE = 'app.mikecann.threadbear';
export const PLUGIN_SCHEMA_V1 = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const PLUGIN_API = 1;

const MAX_UI_BYTES = 256 * 1024;
const MAX_SCRIPT_BYTES = 512 * 1024;
const MAX_CONTRIBUTIONS = 50;
const MAX_COMMANDS = 30;
const MAX_WORDS = 60;
const MAX_WORD_CHARS = 4000;
const MAX_PROMPT_CHARS = 8000;
const MIN_CACHE_MS = 5_000;
const MAX_CACHE_MS = 60 * 60_000;
const DEFAULT_CACHE_MS = 60_000;
const MAX_PICTURE_BYTES = 256 * 1024;
const MAX_PICTURE_SIDE = 1024;
/** A live panel is read by itself no more often than this. */
export const LIVE_MIN_MS = 20_000;
const MINUTE = 60_000;

/** What a contribution's `needs` and `uses` can name, and a script's `features`. */
export const PLUGIN_FEATURES: readonly string[] = [
  'button', 'button.prompt', 'button.url', 'button.run', 'button.read',
  'panel.url', 'panel.read', 'panel.url.read', 'panel.url.port', 'panel.server', 'panel.server.badge', 'panel.server.shared', 'panel.app', 'where.path', 'picture', 'badge', 'summary', 'show', 'sections',
  // `replaces` took over a patch's parts, and does nothing now there are none.
  'afterTurn', 'threadSection', 'replaces',
  'reach.run', 'reach.git', 'reach.thread', 'reach.links', 'reach.fetch', 'reach.signIn',
];

const THREAD_FIELDS: Record<string, string> = {
  title: "See the thread's title",
  projects: 'See which of your projects the thread is in',
};
const MAX_SITES = 20;
const MAX_SIGN_INS = 5;
const MAX_SIGN_IN_SITES = 5;
// A scope is shown between our quotes: nothing that could end them, and no spaces.
const SCOPE_RE = /^[A-Za-z0-9_.:/*+-]{1,200}$/;
const PRINTABLE_RE = /^[\x21-\x7e]+$/;
const HEADER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/;
/** What a request itself is made of, or a browser would say of the page asking: never a plugin's to set. */
export const NOT_THEIR_HEADER = /^(?:host|connection|content-length|transfer-encoding|te|trailer|upgrade|keep-alive|expect|cookie2?|origin|referer|user-agent|proxy-.*|sec-.*)$/i;
// How many folders down `where.files` can look.
const WHERE_FOLDERS = 5;
const PLATFORMS = new Set(['darwin', 'win32', 'linux']);
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const RUN_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const ICON_RE = /^[a-z0-9][a-z0-9.]{0,79}$/i;
// What `edited` can be made of. No spaces or quotes, so it can't end the
// sentence it's shown in and carry on as ours: `?` stands for a space.
const PATTERN_RE = /^[\p{L}\p{N}_@.+*?{},/()[\]-]{1,200}$/u;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

// Characters that hide, reorder or break up what the approval shows: C0 and
// C1 controls, zero-width, direction marks and overrides, line separators,
// tags, variation selectors past the emoji one, fillers, half an emoji. A tab and a line
// break are fine in a message, never in a command.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\ufffb\ud800-\udfff\u{e0000}-\u{e0fff}]/u;
const HIDDEN_ALL = new RegExp(HIDDEN.source, 'gu');
// A stretch of nothing, which would push what comes after it out of sight on
// the sheet you approve. Fewer of the wide spaces make one (Japanese has a
// single one between words, which is fine), and a tab is drawn as four.
const GAP = /[^\S\n]{20}|(?:\t *){8}|[^\S \t\r\n]{5}|(?:[^\S\n]*\n){5}/u;

// The thread list's own sections, which one from a plugin can't pass for.
const OWN_SECTIONS = new Set(['starred', 'inbox', 'running', 'hibernating', 'archived']);

type ReachKind = 'run' | 'git' | 'thread' | 'links' | 'fetch' | 'signIn' | 'prompt' | 'open' | 'page' | 'press' | 'serve' | 'serveAll' | 'ask' | 'turn' | 'section' | 'sectionRun' | 'sectionFetch' | 'appPanel' | 'appRun' | 'appFetch';
export type PluginReach = { key: string; kind: ReachKind; text: string; code?: string };

type PluginRead = { script: string; cacheMs: number; live: boolean };
export type PluginContribution = {
  id: string;
  kind: 'button' | 'panel' | 'afterTurn' | 'section' | 'other';
  title: string;
  icon?: string;
  /** A PNG in the plugin, drawn in place of the icon. */
  picture?: string;
  note?: string;
  prompt?: string;
  url?: string;
  run?: string[];
  /** panel: `run` is the server its page comes from, which the runner starts and ends (plugin-servers.ts). */
  server?: boolean;
  /** panel with a server: where on it the runner asks for its count (plugin-counts.ts), from the `/`. */
  countAt?: string;
  /** panel with a server: one for every thread that has it, in no project, not one for each checkout. */
  shared?: true;
  /** panel: it's in no thread (`"scope": "app"`), so there whichever is open (plugin-app-panels.ts). */
  app?: true;
  /** What its script can run, by name, where it's in no project (inNoProject). Its own, never `reach.run`'s: they run by themselves. */
  commands?: Record<string, string[]>;
  read?: PluginRead;
  /** afterTurn: only after a turn that changed a file one of these matches. */
  edited?: string[];
  /** afterTurn: when what it printed goes to the agent. */
  tell?: HookTell;
  files?: string[];
  platform?: string[];
  needs?: string[];
  /** Why this one does nothing here. */
  off?: string;
};

/** An account of yours a plugin can use, as it asks for it: a key you paste, or a sign-in in your browser. */
export type SignInAsk = {
  title: string;
  hosts: string[];
  key?: { header: string; prefix: string; getOneAt?: string };
  oauth?: { authorize: string; token: string; clientId: string; clientSecret?: string; scopes: string[]; params?: Record<string, string>; port?: number };
  /** Its key in `reach`: what a yes to it was a yes to. */
  reach: string;
};

export type PluginUi = {
  /** Why none of it works: nothing below is used then. */
  problem?: string;
  contributions: PluginContribution[];
  run: Record<string, string[]>;
  git: boolean;
  thread: string[];
  links: string[];
  /** The sites a script can ask, apart from the ones its sign-ins are for. */
  fetch: string[];
  signIns: Record<string, SignInAsk>;
  reach: PluginReach[];
};

const EMPTY = (problem: string): PluginUi => ({ problem, contributions: [], run: {}, git: false, thread: [], links: [], fetch: [], signIns: {}, reach: [] });

class BadPluginUi extends Error {}

/** One of a plugin's files, or only its size where there's no need for more (a listing's scripts and pictures). */
export type PluginFile = { bytes: Buffer } | { error: string } | { unread: number };
type ReadFile = (rel: string) => PluginFile;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** One line of a plugin's own words, as shown: no hidden characters, cut to `max`. */
export function shownLine(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(HIDDEN_ALL, '').replace(/\s+/g, ' ').trim();
  return s ? cutWhole(s, max) : undefined;
}

/** What a panel's script is called: it's how the runner knows which of a plugin's files to keep as they're hashed. */
export const SCRIPT_RE = /\.m?js$/;

const SHELLS = /^(?:ba|z|da|k|mk|c|tc|fi)?sh$|^(?:cmd|powershell|pwsh)$/i;
// A stranger's words go through these, so none may slow down on a long one.
const TAKES_CODE: [RegExp, RegExp][] = [
  [SHELLS, /^(?:-(?=[a-z]+$)[a-bd-z]*c[a-z]*|\/c|\/k|-(?:enc|encodedcommand|command))$/i],
  [/^(?:node|nodejs|bun|deno|tsx)$/i, /^(?:-p?e|-p|--eval|--print|eval)(?:=|$)|(?:^|=)data:(?:text|application)\/(?:java|ecma|type)script/],
  [/^(?:python|pypy)[\d.]*$/i, /^-[a-z]*c/i],
  [/^(?:perl|ruby|osascript|lua|Rscript)[\d.]*$/i, /^-[a-z]*e/i],
  [/^php[\d.]*$/i, /^-r/],
  // A program of its own on a Mac, that runs the shell's own commands.
  [/^(?:command|builtin)$/i, /^(?:eval|source|\.)$/],
];
/**
 * The program a command hands code to in its own words (`sh -c "..."`), even
 * through another (`env`, `nice`). Only its own flags count: those after its
 * script are the script's (`node serve.js -p 3000`).
 */
function inlineCode(words: string[]): string | undefined {
  for (const [i, w] of words.entries()) {
    const name = w.split(/[\\/]/).at(-1)!.replace(/\.exe$/i, '');
    const flag = TAKES_CODE.find(([program]) => program.test(name))?.[1];
    if (!flag) continue;
    for (let j = i + 1; j < words.length; j++) {
      if (flag.test(words[j]!)) return name;
      // The script, unless it could be what the flag before it takes.
      if (!/^(?:-|\/[a-z]$)/i.test(words[j]!) && !/^-[^=]*$/.test(words[j - 1]!)) break;
    }
  }
  return undefined;
}

// A command as an array of words. Kept exactly, so anything that couldn't be
// shown as it is refuses the command rather than changing it.
function readWords(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || !v.length) throw new BadPluginUi(`${what} is a list of words, like ["npm", "run", "stats"]`);
  if (v.length > MAX_WORDS) throw new BadPluginUi(`${what} has over ${MAX_WORDS} words`);
  const words: string[] = [];
  for (const w of v) {
    if (typeof w !== 'string') throw new BadPluginUi(`${what} has a word that isn't text`);
    if (w.length > MAX_WORD_CHARS) throw new BadPluginUi(`${what} has a word over ${MAX_WORD_CHARS} characters`);
    if (HIDDEN.test(w) || /[\t\r\n]/.test(w)) throw new BadPluginUi(`${what} has hidden characters or line breaks in it`);
    if (GAP.test(w)) throw new BadPluginUi(`${what} has a long gap in it, which could hide the rest of it`);
    if (/\$\{PLUGIN_(?:ROOT|DATA)\}/.test(w)) throw new BadPluginUi(`${what} runs one of the plugin's own files, which isn't supported yet`);
    words.push(w);
  }
  if (!words[0]!.trim() || words[0]!.startsWith('-')) throw new BadPluginUi(`${what} starts with no program`);
  const inline = inlineCode(words);
  if (inline) throw new BadPluginUi(`${what} gives ${inline} code to run, which can't be checked for the plugin's own files. Put it in a script in the project and run that`);
  return words;
}

function readCommands(v: unknown, where: string, what: (name: string) => string): Record<string, string[]> {
  // No prototype: a command named "constructor" is a name like any other.
  const run = Object.create(null) as Record<string, string[]>;
  if (v === undefined) return run;
  if (!isObject(v)) throw new BadPluginUi(`${where} gives each command a name`);
  const entries = Object.entries(v);
  if (entries.length > MAX_COMMANDS) throw new BadPluginUi(`${where} has over ${MAX_COMMANDS} commands`);
  for (const [name, words] of entries) {
    if (!RUN_NAME_RE.test(name)) throw new BadPluginUi(`A command in ${where} has a name that is not plain letters and numbers`);
    run[name] = readWords(words, what(name));
  }
  return run;
}

/** Whether its port is for its read to say. Only ever this computer's: any other host is written out. */
const PORT_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1):\{port\}(?=[/?#]|$)/i;

/** The page a button or panel opens: http or https, shown whole. */
function readPage(v: unknown, what: string, plain: boolean): string {
  if (typeof v !== 'string' || v.length > 2000 || HIDDEN.test(v) || /\s/.test(v)) throw new BadPluginUi(`${what} needs a page's address`);
  // `{threadId}` is filled in with the thread's id, and stays as written here.
  const probe = plain ? v : v.replace(PORT_RE, (m) => m.replace('{port}', '1')).replaceAll('{threadId}', 'x');
  if (!plain && probe.includes('{port}')) throw new BadPluginUi(`${what} can have {port} only as the port of localhost`);
  let u: URL;
  try {
    u = new URL(probe);
  } catch {
    throw new BadPluginUi(`${what} needs a page's address`);
  }
  // Written out in full, as a browser also takes `https:/x` and `https:\\x`:
  // then where the host ends is where it looks to end.
  if (!/^https?:\/\/[^/?#]/i.test(v) || v.includes('\\') || !u.hostname || u.username || u.password) throw new BadPluginUi(`${what} needs an http or https page`);
  if (!plain && v.split('/')[2]!.split(/[?#]/)[0]!.includes('{threadId}')) throw new BadPluginUi(`${what} can't have {threadId} in its host`);
  return v;
}

// Where a panel's own server says its count: a path on it, held to what an
// address is, so it can't come to be anywhere else.
function readCountAt(v: unknown, page: string, what: string): string {
  if (typeof v !== 'string' || !/^\/(?!\/)/.test(v) || v.includes('#')) throw new BadPluginUi(`${what}'s server has a badge that isn't a path on it, like "/count"`);
  if (!/^http:/i.test(page)) throw new BadPluginUi(`${what}'s server can be asked for its badge only over http`);
  readPage(countAddress(page, v), what, false);
  return v;
}

/** A panel's page's address with this path in place of its own. */
export const countAddress = (page: string, at: string) => `${page.split('/').slice(0, 3).join('/').split(/[?#]/)[0]!}${at}`;

/** Whether a panel's page has a port its read is to say. */
export const portIsRead = (url: string) => PORT_RE.test(url);

const sizeOf = (f: { bytes: Buffer } | { unread: number }) => ('unread' in f ? f.unread : f.bytes.length);

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Its size is in the first chunk, which every PNG starts with.
function readPicture(v: unknown, what: string, readFile: ReadFile): string {
  if (typeof v !== 'string' || !/\.png$/i.test(v)) throw new BadPluginUi(`${what}'s picture is a .png in the plugin`);
  const file = readFile(v);
  if ('error' in file) throw new BadPluginUi(`${what}'s picture ${file.error}`);
  if (sizeOf(file) > MAX_PICTURE_BYTES) throw new BadPluginUi(`${what}'s picture is over ${MAX_PICTURE_BYTES / 1024} KB`);
  if ('unread' in file) return v;
  const { bytes } = file;
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG) || bytes.toString('latin1', 12, 16) !== 'IHDR') throw new BadPluginUi(`${what}'s picture isn't a PNG`);
  const [w, h] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (!w || !h || w > MAX_PICTURE_SIDE || h > MAX_PICTURE_SIDE) throw new BadPluginUi(`${what}'s picture is over ${MAX_PICTURE_SIDE} pixels a side`);
  return v;
}

function readStrings(v: unknown, what: string, max: number): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string')) throw new BadPluginUi(`${what} is a list of at most ${max} names`);
  return [...new Set(v as string[])];
}

const plainKey = (kind: string, value: unknown) => `${kind}:${JSON.stringify(value)}`;
/** A command as shown and as handed to a shell: each word quoted if it needs it. */
export const commandLine = (words: string[]) =>
  // A first word like A=b would be a setting to a shell, not a program.
  words.map((w, i) => (i === 0 && w.includes('=') ? `'${w.replace(/'/g, `'\\''`)}'` : shellWord(w))).join(' ');

/**
 * Parses `ui.json`. Never throws: a file that can't be used says why in
 * `problem`, and one contribution that can't be used says why in its `off`.
 * `repoOwn` is whether it's a repo's own (loadAgentPlugin).
 */
export function parsePluginUi(section: unknown, readFile: ReadFile, repoOwn = false): PluginUi {
  try {
    return parse(section, readFile, repoOwn);
  } catch (e) {
    return EMPTY(e instanceof BadPluginUi ? `${e.message}.` : `ui.json couldn't be read: ${(e as Error).message}`);
  }
}

function parse(section: unknown, readFile: ReadFile, repoOwn: boolean): PluginUi {
  if (!isObject(section)) throw new BadPluginUi(`plugin.json's "${PLUGIN_NAMESPACE}" section isn't an object`);
  if (section.api !== PLUGIN_API) {
    throw new BadPluginUi(typeof section.api === 'number' && section.api > PLUGIN_API ? `It needs a newer Threadbear (plugin API ${section.api}, and this one has ${PLUGIN_API})` : `Its api should be ${PLUGIN_API}`);
  }
  if (typeof section.ui !== 'string' || !section.ui) throw new BadPluginUi('It names no ui file');
  const file = readFile(section.ui);
  if (!('bytes' in file)) throw new BadPluginUi(`${section.ui} ${'error' in file ? file.error : "isn't a .json file"}`);
  if (file.bytes.length > MAX_UI_BYTES) throw new BadPluginUi(`${section.ui} is over ${MAX_UI_BYTES / 1024} KB`);
  let raw: unknown;
  try {
    raw = JSON.parse(file.bytes.toString('utf8'));
  } catch (e) {
    throw new BadPluginUi(`${section.ui} isn't valid JSON (${(e as Error).message})`);
  }
  if (!isObject(raw)) throw new BadPluginUi(`${section.ui} isn't an object`);

  const asks = raw.reach === undefined ? {} : raw.reach;
  if (!isObject(asks)) throw new BadPluginUi('reach is an object');
  // One it doesn't know could be anything, so nothing of the plugin's works
  // rather than all but that.
  const unknown = Object.keys(asks).filter((k) => !['run', 'git', 'thread', 'links', 'fetch', 'signIn'].includes(k));
  if (unknown.length) throw new BadPluginUi(`It needs a newer Threadbear, one with ${unknown.map((k) => shownLine(k, 40) ?? '?').join(', ')} in reach`);
  const run = readCommands(asks.run, 'reach.run', (name) => `The command "${name}"`);
  if (asks.git !== undefined && typeof asks.git !== 'boolean') throw new BadPluginUi('reach.git is true or false');
  const git = asks.git === true;
  const thread = readStrings(asks.thread, 'reach.thread', 20);
  const strange = thread.filter((f) => !Object.hasOwn(THREAD_FIELDS, f));
  if (strange.length) throw new BadPluginUi(`It needs a newer Threadbear, one that can tell it the thread's ${strange.map((k) => shownLine(k, 40) ?? '?').join(', ')}`);
  const links = readStrings(asks.links, 'reach.links', 20).map((h) => h.toLowerCase());
  for (const h of links) if (!HOST_RE.test(h) && h !== 'localhost' && !plainHttp(h)) throw new BadPluginUi('reach.links is a list of hosts, like "github.com", or "http://nas.example" for one that has no https');
  const sites = readSites(asks.fetch, 'reach.fetch', MAX_SITES);
  const signIns = readSignIns(asks.signIn);

  const list = raw.contributions;
  if (!Array.isArray(list) || !list.length) throw new BadPluginUi('It has no contributions');
  if (list.length > MAX_CONTRIBUTIONS) throw new BadPluginUi(`It has over ${MAX_CONTRIBUTIONS} contributions`);
  const seen = new Set<string>();
  const contributions = list.map((c, i): PluginContribution => {
    if (!isObject(c)) throw new BadPluginUi(`Contribution ${i + 1} isn't an object`);
    const id = c.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new BadPluginUi(`Contribution ${i + 1} needs an id of a to z, 0 to 9 and hyphens`);
    if (seen.has(id)) throw new BadPluginUi(`Two contributions are called "${id}"`);
    seen.add(id);
    const title = shownLine(c.title, 60) ?? id;
    const kind = c.kind === 'button' || c.kind === 'panel' || c.kind === 'afterTurn' || c.kind === 'section' ? c.kind : 'other';
    const icon = typeof c.icon === 'string' && ICON_RE.test(c.icon) ? c.icon : undefined;
    const note = shownLine(c.note, 200);
    const base = { id, kind, title, ...(icon ? { icon } : {}), ...(note ? { note } : {}) } satisfies PluginContribution;
    try {
      const read = readContribution(c, kind, title, readFile);
      // Nobody but you decides what's in your thread list and runs by itself in
      // no project: a repo you've cloned has its say only about its own threads.
      const everywhere = kind === 'section' ? "a section in the thread list isn't in any" : read.app ? "a panel that's in no thread would be there in every other" : undefined;
      if (everywhere && repoOwn) throw new BadPluginUi(`A repo's own plugin is on only in that repo, and ${everywhere}. Keep the plugin in ~/.threadbear/plugins instead`);
      return { ...base, ...read };
    } catch (e) {
      if (!(e instanceof BadPluginUi)) throw e;
      return { ...base, off: `${e.message}.` };
    }
  });
  const ui: PluginUi = { contributions, run, git, thread, links, fetch: sites, signIns, reach: [] };
  ui.reach = reachOf(ui);
  return ui;
}

// What Threadbear says for itself as it signs you in, and other ways of saying the same.
const OUR_PARAMS = new Set(['response_type', 'response_mode', 'client_id', 'client_secret', 'redirect_uri', 'state', 'scope', 'code_challenge', 'code_challenge_method', 'request', 'request_uri', 'registration']);

// Hosts alone: https at its usual port is all there is, so there's nothing else to say.
function readSites(v: unknown, what: string, max: number): string[] {
  const hosts = [...new Set(readStrings(v, what, max).map((h) => h.toLowerCase()))];
  if (!hosts.every((h) => HOST_RE.test(h))) throw new BadPluginUi(`${what} is a list of whole hosts, like "api.example.com"`);
  return hosts;
}

/** A page or an address of a sign-in's: https, and shown by its host, so that has to be all there is to where it goes. */
function readSignInPage(v: unknown, what: string, query = false): string {
  if (typeof v !== 'string' || v.length > 2000 || !PRINTABLE_RE.test(v) || v.includes('\\') || !URL.canParse(v)) throw new BadPluginUi(`${what} needs a page's address`);
  const u = new URL(v);
  if (!v.startsWith(`https://${u.hostname}`) || u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || !HOST_RE.test(u.hostname)) throw new BadPluginUi(`${what} needs a whole https address, with no port`);
  // A scope in it would be asked for without being on the list.
  if (!query && u.search) throw new BadPluginUi(`${what} can't have a ? in it. What it asks for goes in scopes, or params`);
  // One with a ? is on the list whole.
  if (query && u.href.length > 200) throw new BadPluginUi(`${what} is over 200 characters`);
  return query ? u.href : v;
}

function readSignIns(v: unknown): Record<string, SignInAsk> {
  // No prototype, as with commands: its names are the plugin's.
  const out = Object.create(null) as Record<string, SignInAsk>;
  if (v === undefined) return out;
  if (!isObject(v)) throw new BadPluginUi('reach.signIn gives each sign-in a name');
  const titles = new Set<string>();
  const entries = Object.entries(v);
  if (entries.length > MAX_SIGN_INS) throw new BadPluginUi(`reach.signIn has over ${MAX_SIGN_INS} sign-ins`);
  for (const [name, s] of entries) {
    if (!ID_RE.test(name)) throw new BadPluginUi('A sign-in in reach.signIn has a name that is not a to z, 0 to 9 and hyphens');
    const what = `The sign-in "${name}"`;
    if (!isObject(s)) throw new BadPluginUi(`${what} isn't an object`);
    knownKeys(s, ['title', 'hosts', 'key', 'oauth'], what);
    const title = shownLine(s.title, 40);
    if (!title) throw new BadPluginUi(`${what} needs a title`);
    // It's by its title that the list says which account goes where.
    if (titles.has(sameLetters(title))) throw new BadPluginUi(`Two sign-ins in reach.signIn are called ${title}`);
    titles.add(sameLetters(title));
    const hosts = readSites(s.hosts, `${what}'s hosts`, MAX_SIGN_IN_SITES);
    if (!hosts.length) throw new BadPluginUi(`${what} needs the hosts it's for`);
    if ((s.key === undefined) === (s.oauth === undefined)) throw new BadPluginUi(`${what} needs one of key or oauth`);
    const how = s.key === undefined ? { oauth: readOauth(s.oauth, what) } : { key: readKey(s.key, what) };
    out[name] = { title, hosts, ...how, reach: plainKey('signIn', [name, title, hosts, how]) };
  }
  return out;
}

// Anything it asks for that we'd leave undone would be shown as nothing.
function knownKeys(v: Record<string, unknown>, known: string[], what: string): void {
  const odd = Object.keys(v).find((k) => !known.includes(k));
  if (odd !== undefined) throw new BadPluginUi(`It needs a newer Threadbear, one that knows what ${what.replace(/^The/, 'the')} asks with ${shownLine(odd, 40) ?? '?'}`);
}

function readKey(v: unknown, what: string): NonNullable<SignInAsk['key']> {
  if (!isObject(v)) throw new BadPluginUi(`${what}'s key is an object`);
  knownKeys(v, ['header', 'prefix', 'getOneAt'], what);
  const header = v.header ?? 'Authorization';
  if (typeof header !== 'string' || !HEADER_RE.test(header) || NOT_THEIR_HEADER.test(header)) throw new BadPluginUi(`${what}'s header isn't one a key can go in`);
  const prefix = v.prefix ?? (header.toLowerCase() === 'authorization' ? 'Bearer ' : '');
  if (typeof prefix !== 'string' || !/^[\x20-\x7e]{0,40}$/.test(prefix)) throw new BadPluginUi(`${what}'s prefix is a few plain characters, like "Bearer "`);
  return { header, prefix, ...(v.getOneAt === undefined ? {} : { getOneAt: readSignInPage(v.getOneAt, `${what}'s getOneAt`, true) }) };
}

function readOauth(v: unknown, what: string): NonNullable<SignInAsk['oauth']> {
  if (!isObject(v)) throw new BadPluginUi(`${what}'s oauth is an object`);
  knownKeys(v, ['authorize', 'token', 'clientId', 'clientSecret', 'scopes', 'params', 'port'], what);
  const plain = (x: unknown, its: string) => {
    if (typeof x !== 'string' || x.length > 500 || !PRINTABLE_RE.test(x)) throw new BadPluginUi(`${what} needs a ${its}`);
    return x;
  };
  const scopes = readStrings(v.scopes, `${what}'s scopes`, 30);
  if (!scopes.every((x) => SCOPE_RE.test(x))) throw new BadPluginUi(`${what}'s scopes are names like "read" or "issues:write"`);
  const params = v.params === undefined ? [] : isObject(v.params) ? Object.entries(v.params) : undefined;
  if (!params || params.length > 10 || !params.every(([k, x]) => /^[a-z][a-z0-9_]{0,39}$/.test(k) && !OUR_PARAMS.has(k) && typeof x === 'string' && SCOPE_RE.test(x))) throw new BadPluginUi(`${what}'s params are up to 10 plain names and values its page takes, like { "access_type": "offline" }`);
  if (v.port !== undefined && !(Number.isInteger(v.port) && (v.port as number) >= 1024 && (v.port as number) <= 65535)) throw new BadPluginUi(`${what}'s port is from 1024 to 65535`);
  return {
    authorize: readSignInPage(v.authorize, `${what}'s authorize`),
    token: readSignInPage(v.token, `${what}'s token`),
    clientId: plain(v.clientId, 'clientId'),
    ...(v.clientSecret === undefined ? {} : { clientSecret: plain(v.clientSecret, 'clientSecret that is text') }),
    scopes,
    ...(params.length ? { params: Object.fromEntries(params) as Record<string, string> } : {}),
    ...(v.port === undefined ? {} : { port: v.port as number }),
  };
}

/** Every host a script can ask, its sign-ins' among them. */
export function sitesOf(ui: Pick<PluginUi, 'fetch' | 'signIns'>): Set<string> {
  return new Set([...ui.fetch, ...Object.values(ui.signIns).flatMap((s) => s.hosts)]);
}

// A name, or a path down from the top of a project. Its folders are names
// alone, so that looking for it is one folder read, however big the project.
function isWhereFile(file: string): boolean {
  const parts = file.split('/');
  return file.length <= 100 && !file.includes('\\') && parts.length <= WHERE_FOLDERS + 1 && parts.every((p, i) => p !== '' && p !== '.' && p !== '..' && (i === parts.length - 1 || !/[*?]/.test(p)));
}

function readContribution(c: Record<string, unknown>, kind: PluginContribution['kind'], title: string, readFile: ReadFile): Partial<PluginContribution> {
  const what = `"${title}"`;
  const needs = readStrings(c.needs, `${what}'s needs`, 30);
  const missing = needs.filter((f) => !PLUGIN_FEATURES.includes(f));
  if (missing.length) throw new BadPluginUi(`Needs a newer Threadbear, one with ${missing.map((k) => shownLine(k, 40) ?? '?').join(', ')}`);
  if (kind === 'other') throw new BadPluginUi(`Needs a newer Threadbear: this one doesn't know a ${shownLine(c.kind, 40) ?? 'nameless'} contribution`);
  const out: Partial<PluginContribution> = needs.length ? { needs } : {};
  if (c.where !== undefined) {
    if (!isObject(c.where)) throw new BadPluginUi(`${what}'s where is an object`);
    const known = new Set(['files', 'platform']);
    if (Object.keys(c.where).some((k) => !known.has(k))) throw new BadPluginUi(`Needs a newer Threadbear, one that knows what ${what}'s where asks`);
    const files = readStrings(c.where.files, `${what}'s where.files`, 10);
    if (!files.every(isWhereFile)) throw new BadPluginUi(`${what}'s where.files are names at the top of a project, or paths from there like "tools/report.mjs", with * and ? only in the last part`);
    if (files.length) out.files = files;
    const platform = readStrings(c.where.platform, `${what}'s where.platform`, 3);
    if (platform.some((p) => !PLATFORMS.has(p))) throw new BadPluginUi(`${what}'s where.platform is darwin, win32 or linux`);
    if (platform.length) out.platform = platform;
  }
  const scope = c.scope ?? 'thread';
  if (scope !== 'thread' && (scope !== 'app' || kind !== 'panel')) throw new BadPluginUi(`Needs a newer Threadbear: this one doesn't know a ${kind === 'afterTurn' ? 'check' : kind} with the scope ${shownLine(scope, 40) ?? 'it names'}`);
  if (kind === 'section') return { ...out, ...readSection(c, title, out.files !== undefined, readFile) };
  if (scope === 'app') out.app = true;
  // What it could have in a thread would be left undone, so it's refused.
  if (out.app && c.server !== undefined) throw new BadPluginUi(`${what} is in no thread, and a panel like that can't have server yet`);
  if (c.picture !== undefined) out.picture = readPicture(c.picture, what, readFile);
  if (kind === 'button') {
    const ways = (['prompt', 'url', 'run'] as const).filter((k) => c[k] !== undefined);
    if (ways.length !== 1) throw new BadPluginUi(`${what} needs one of prompt, url or run`);
    if (ways[0] === 'url') out.url = readPage(c.url, what, true);
    else if (ways[0] === 'run') out.run = readWords(c.run, `${what}'s command`);
    else {
      if (typeof c.prompt !== 'string' || !c.prompt.trim()) throw new BadPluginUi(`${what} has no message`);
      if (c.prompt.length > MAX_PROMPT_CHARS) throw new BadPluginUi(`${what}'s message is over ${MAX_PROMPT_CHARS} characters`);
      const prompt = c.prompt.replace(/\r\n/g, '\n').trim();
      if (HIDDEN.test(prompt)) throw new BadPluginUi(`${what}'s message has hidden characters in it`);
      if (GAP.test(prompt)) throw new BadPluginUi(`${what}'s message has a long gap in it, which could hide the rest of it`);
      out.prompt = prompt;
    }
    if (c.read !== undefined) out.read = { ...readRead(c.read, what, readFile), live: true };
    return out;
  }
  if (kind === 'afterTurn') {
    // Any other way of saying what it does would be shown as nothing.
    const odd = (['prompt', 'url', 'read', 'command'] as const).find((k) => c[k] !== undefined);
    if (odd) throw new BadPluginUi(`${what} runs a command after a turn, so it has run, not ${odd}`);
    out.run = readWords(c.run, `${what}'s command`);
    const edited = readStrings(typeof c.edited === 'string' ? [c.edited] : c.edited, `${what}'s edited`, 10);
    if (c.edited !== undefined && !edited.length) throw new BadPluginUi(`${what}'s edited names no files`);
    if (edited.some((p) => !PATTERN_RE.test(p) || HIDDEN.test(p) || p.startsWith('/') || p.split('/').some((x) => x === '..' || x === '.'))) throw new BadPluginUi(`${what}'s edited is patterns for files in the project, like "src/**/*.ts", with ? for a space`);
    if (edited.some((p) => !eitherOf(p))) throw new BadPluginUi(`${what}'s edited has too many {a,b} in it`);
    if (edited.length) out.edited = edited;
    const tell = c.tell ?? 'failures';
    if (tell !== 'failures' && tell !== 'always' && tell !== 'never') throw new BadPluginUi(`${what}'s tell is failures, always or never`);
    out.tell = tell;
    return out;
  }
  if (c.url === undefined && c.read === undefined) throw new BadPluginUi(`${what} needs a url or a read`);
  if (c.url !== undefined) out.url = readPage(c.url, what, false);
  if (out.app && out.url?.includes('{threadId}')) throw new BadPluginUi(`${what} is in no thread, so its page can't have {threadId}`);
  // A page isn't read by being opened, so its badge and the rest are by itself.
  if (c.read !== undefined) out.read = { ...readRead(c.read, what, readFile), ...(out.url === undefined ? {} : { live: true }) };
  if (out.app && c.run !== undefined) {
    if (out.files) throw new BadPluginUi(`${what} works in a project, so what it runs goes in reach.run`);
    if (!out.read) throw new BadPluginUi(`${what} has commands and no read to run them`);
    Object.assign(out, readOwnCommands(c.run, what, 'panel'));
  }
  // What the list says of how often is what it does.
  if (out.read && out.app) {
    const cacheMs = Math.max(LIVE_MIN_MS, out.read.cacheMs);
    out.read = inWhole({ ...out.read, cacheMs }, inNoProject({ kind, ...out }) || cacheMs > MINUTE ? MINUTE : 1000);
  }
  if (c.server !== undefined) {
    if (!isObject(c.server)) throw new BadPluginUi(`${what}'s server is an object with a run`);
    // Anything it asks for that we'd leave undone would be shown as nothing.
    const odd = Object.keys(c.server).find((k) => k !== 'run' && k !== 'badge' && k !== 'shared');
    if (odd) throw new BadPluginUi(`Needs a newer Threadbear, one that knows what ${what}'s server asks with ${shownLine(odd, 40) ?? '?'}`);
    if (out.read) throw new BadPluginUi(`${what} has a server, so Threadbear knows its port and it needs no read`);
    if (out.url === undefined || !portIsRead(out.url)) throw new BadPluginUi(`${what}'s server needs a url with its port, like "http://localhost:{port}"`);
    out.run = readWords(c.server.run, `${what}'s server`);
    if (!out.run.slice(1).some((w) => w.includes('{port}'))) throw new BadPluginUi(`${what}'s server isn't told its port: put {port} in its run`);
    if (out.run[0]!.includes('{port}')) throw new BadPluginUi(`${what}'s server can't have {port} in which program it runs, only in what it's told`);
    out.server = true;
    if (c.server.shared !== undefined && typeof c.server.shared !== 'boolean') throw new BadPluginUi(`${what}'s server has a shared that isn't true or false`);
    if (c.server.shared) {
      if (/[\\/]/.test(out.run[0]!) && !path.isAbsolute(out.run[0]!)) throw new BadPluginUi(`${what}'s server runs ${out.run[0]}, and a shared one has no project for that to be in. Use a program's name or its whole path`);
      out.shared = true;
    }
    if (c.server.badge !== undefined) out.countAt = readCountAt(c.server.badge, out.url, what);
  } else if (!out.read && portIsRead(out.url!)) throw new BadPluginUi(`${what} needs a read or a server to say its {port}`);
  return out;
}

// Yours, not a thread's or a project's, and read by itself. What a panel or a
// button could have besides would be left undone, so it's refused.
function readSection(c: Record<string, unknown>, title: string, files: boolean, readFile: ReadFile): Partial<PluginContribution> {
  const what = `"${title}"`;
  const odd = files ? 'where.files' : ['replaces', 'picture', 'url', 'prompt', 'server', 'edited', 'tell'].find((k) => c[k] !== undefined);
  if (odd) throw new BadPluginUi(`${what} is a section in the thread list, which can't have ${odd}`);
  if (OWN_SECTIONS.has(sameLetters(title))) throw new BadPluginUi(`${what} is one of Threadbear's own sections, so this one needs another title`);
  const read = readRead(c.read, what, readFile);
  return { ...readOwnCommands(c.run, what, 'section'), read: inWhole(read, MINUTE) };
}

/** Whether it's in no project: its commands are its own, and run in a folder with nothing in it (plugin-sections.ts). */
export const inNoProject = (c: Pick<PluginContribution, 'kind' | 'app' | 'files'>) => c.kind === 'section' || (c.app === true && !c.files);

// In whole minutes, so how often it says it runs is how often it does.
const inWhole = (read: PluginRead, unit: number): PluginRead => ({ ...read, cacheMs: Math.max(1, Math.ceil(read.cacheMs / unit)) * unit });

// The commands of something in no project.
function readOwnCommands(v: unknown, what: string, kind: string): Pick<PluginContribution, 'commands'> {
  const commands = readCommands(v, `${what}'s run`, (name) => `${what}'s command "${name}"`);
  for (const [name, words] of Object.entries(commands)) {
    const its = `${what}'s command "${name}"`;
    // What does the work comes after one of these, so it could change with
    // nothing here for anyone to say yes to: a script, or a package's last version.
    if (runsAnother(words[0]!)) throw new BadPluginUi(`${its} starts with ${words[0]}, which can run another program it's given, and that one can change without you being asked. A ${kind}'s command names the program that does the work`);
    if (/[\\/]/.test(words[0]!) && !path.isAbsolute(words[0]!)) throw new BadPluginUi(`${its} runs ${words[0]}, and a ${kind} has no project for that to be in. Use a program's name or its whole path`);
  }
  return Object.keys(commands).length ? { commands } : {};
}

function readRead(v: unknown, what: string, readFile: ReadFile): PluginRead {
  if (!isObject(v) || typeof v.script !== 'string') throw new BadPluginUi(`${what}'s read needs a script`);
  if (!SCRIPT_RE.test(v.script)) throw new BadPluginUi(`${what}'s script needs a name ending in .js or .mjs`);
  const script = readFile(v.script);
  if ('error' in script) throw new BadPluginUi(`${what}'s script ${script.error}`);
  if (sizeOf(script) > MAX_SCRIPT_BYTES) throw new BadPluginUi(`${what}'s script is over ${MAX_SCRIPT_BYTES / 1024} KB`);
  const ms = v.cacheMs ?? DEFAULT_CACHE_MS;
  if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new BadPluginUi(`${what}'s cacheMs is a number`);
  return { script: v.script, cacheMs: Math.min(MAX_CACHE_MS, Math.max(MIN_CACHE_MS, Math.floor(ms))), live: v.live === true };
}

/** A panel's server as it's shown: its port is ours to fill in, so it isn't a word to quote. */
export const serverLine = (words: string[]) => commandLine(words).replaceAll("'{port}'", '{port}');

/** "every 5 minutes", without the "every". */
export function every(ms: number): string {
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs} seconds`;
  const mins = Math.round(secs / 60);
  return mins === 1 ? 'minute' : mins === 60 ? 'hour' : `${mins} minutes`;
}

/** When an afterTurn runs. */
export function afterWhat(c: Pick<PluginContribution, 'edited'>): string {
  const which = (c.edited ?? []).map((p) => `“${p}”`);
  return which.length ? `by itself when an agent finishes, if it changed ${which.length > 1 ? `${which.slice(0, -1).join(', ')} or ${which.at(-1)}` : which[0]}` : 'by itself every time an agent finishes';
}

// A host asked for over http, as a computer at home often is: said in full, so
// a host alone is always https.
function plainHttp(link: string): boolean {
  const host = /^http:\/\/([^/:]+)(?::\d{1,5})?$/.exec(link)?.[1];
  return host !== undefined && HOST_RE.test(host) && URL.canParse(link) && new URL(link).origin === link;
}

// A plugin's own word goes between our quotes, so it can't close them and carry
// on as if the rest were ours.
const quoted = (own: string) => own.replace(/["\p{Pi}\p{Pf}\u201a\u201e\u02ba\u02dd\u02ee\u05f4\u2e42\u2033\u2036\u2057\u275b-\u275e\u2760\u276e\u276f\u3003\u300c-\u300f\u301d-\u301f\ufe41-\ufe44\uff02\uff62\uff63\u{1f676}-\u{1f678}]/gu, "'");

/** Everywhere a sign-in goes: its hosts, which a script asks, and whoever hands out and renews one made in the browser. */
export const sentTo = (s: SignInAsk) => [...new Set([...(s.oauth ? [new URL(s.oauth.token).hostname] : []), ...s.hosts])];

function reachOf(ui: PluginUi): PluginReach[] {
  const out = new Map<string, PluginReach>();
  const add = (kind: ReachKind, value: unknown, text: string, code?: string) => {
    const key = plainKey(kind, value);
    if (!out.has(key)) out.set(key, { key, kind, text, ...(code === undefined ? {} : { code }) });
  };
  for (const words of Object.values(ui.run)) add('run', words, 'Run, by itself,', commandLine(words));
  if (ui.git) add('git', true, 'Read git branches, history and worktrees, and which files have changed');
  for (const f of ui.thread) add('thread', f, THREAD_FIELDS[f]!);
  for (const h of ui.links) add('links', h, 'Show links to', h);
  const on = ui.contributions.filter((c) => !c.off);
  // Its sign-ins' too: a site you sign in to hears whatever else it reads, like any other.
  const sites = [...sitesOf(ui)];
  // One that's in no thread says it of itself, below. Left out here only when
  // nothing else reads, so a thread's panel that comes later is asked about.
  const alone = (c: PluginContribution) => c.kind === 'section' || c.app === true;
  const runs = Object.keys(ui.run).length > 0;
  // In the key too: one that comes to have a command has its output to send.
  const printed = (prints: boolean) => (prints ? ', what its commands print too' : '');
  if (!on.some((c) => c.read && alone(c)) || on.some((c) => c.read && !alone(c))) {
    for (const h of sites) add('fetch', runs ? [h, true] : h, `Talk to this site by itself, and send it whatever the plugin reads${printed(runs)}:`, h);
  }
  for (const s of Object.values(ui.signIns)) {
    const asks = s.oauth && [...s.oauth.scopes, ...Object.entries(s.oauth.params ?? {}).map(([k, v]) => `${k}=${v}`)].map((x) => `“${x}”`).join(', ');
    const how = s.oauth
      ? `. You sign in at ${new URL(s.oauth.authorize).hostname}${asks ? `, which is asked for ${asks}` : ''}, and that's sent only to`
      // The whole page: one can come with boxes ticked for you.
      : `, with a key${s.key?.getOneAt ? ` you make at ${s.key.getOneAt.slice('https://'.length).replace(/\/$/, '')}` : ' of yours'}. The key is sent only to`;
    out.set(s.reach, { key: s.reach, kind: 'signIn', text: `Read and change things in your “${quoted(s.title)}” account${how}`, code: sentTo(s).join(', ') });
  }
  // What a section, or a panel in no thread, asks with nothing pressed: how
  // often, and with which of your accounts, as a yes to a site alone says neither.
  const talks = (c: PluginContribution, kind: 'sectionFetch' | 'appFetch', how: unknown[], when: string) => {
    for (const h of sites) {
      const yours = Object.values(ui.signIns).filter((s) => s.hosts.includes(h)).map((s) => s.title);
      const as = yours.length ? `, signed in to your ${yours.map((t) => `“${quoted(t)}”`).join(' or ')} account` : '';
      const nowhere = inNoProject(c);
      const prints = nowhere ? c.commands !== undefined : runs;
      add(kind, [c.id, ...how, prints, h, ...yours], `Talk to this site ${when}${as}, and send it whatever “${quoted(c.title)}” reads${nowhere ? '' : ' in any of your projects'}${printed(prints)}:`, h);
    }
  };
  for (const c of on) {
    const name = quoted(c.title);
    if (c.app) {
      add('appPanel', [c.id, c.title], `Show “${name}” on the right of every thread, and with none open`);
      if (c.read) {
        const { live, cacheMs } = c.read;
        const how = [live, cacheMs];
        const when = live ? `by itself every ${every(cacheMs)} while Threadbear is open` : `when you open “${name}”, and at most every ${every(cacheMs)} while it's open`;
        // As a section's are, below. Apart from those too: this one can be only
        // while you have it open. One in a project has none of its own.
        for (const words of Object.values(c.commands ?? {})) add('appRun', [c.id, ...how, ...words], `Run ${when}, in no project,`, commandLine(words));
        // Whether it's in a project too: there it has that one's git and what its
        // commands print to send, and in none it waits for no Start.
        talks(c, 'appFetch', [...how, !inNoProject(c)], when);
      }
    }
    // By which button it is and what it says too, or "Deploy" could become
    // "Refresh", or two of them swap under a press already on its way.
    if (c.kind === 'section') {
      // Apart from `run`, so a yes to a command in a project you picked is
      // never one to it running in none, nor the other way round. By its name
      // too, or “Review requests” could become your bank's.
      add('section', [c.id, c.title], `Add “${name}” to your thread list`);
      const when = `by itself every ${every(c.read!.cacheMs)} while Threadbear is open`;
      for (const words of Object.values(c.commands ?? {})) add('sectionRun', [c.id, c.read!.cacheMs, ...words], `Run ${when}, in no project,`, commandLine(words));
      talks(c, 'sectionFetch', [c.read!.cacheMs], when);
    } else if (c.kind === 'afterTurn') {
      const told = c.tell === 'always' ? ', and send the agent back to work with what it says' : c.tell === 'failures' ? ', and send the agent back to work if it fails' : '';
      add('turn', [c.id, c.title, c.edited ?? [], c.tell, ...c.run!], `Run “${name}” ${afterWhat(c)}${told}:`, commandLine(c.run!));
    } else if (c.prompt !== undefined) add('prompt', [c.id, c.title, c.prompt], `Send this message when you press “${name}”:`, c.prompt);
    else if (c.run && c.kind === 'button') add('press', [c.id, c.title, ...c.run], `Run, when you press “${name}”,`, commandLine(c.run));
    else if (c.url !== undefined && c.kind === 'button') add('open', [c.id, c.title, c.url], `Open, when you press “${name}”,`, c.url);
    else if (c.url !== undefined) {
      if (c.server) {
        // Apart, as a yes to one in a project you pressed Start in isn't one to it for them all.
        if (c.shared) add('serveAll', [c.id, c.title, ...c.run!], `Start, when you press “Start ${name}”, once for every thread that has it, in no project, and leave running until you stop it,`, serverLine(c.run!));
        else add('serve', [c.id, c.title, ...c.run!], `Start, when you press “Start ${name}”, and leave running until you stop it,`, serverLine(c.run!));
        // Not the yes to a page at a port of the plugin's own choosing, which
        // a later version could then swap this for without asking.
        add('page', [c.id, c.url], `Show the page it serves${c.url.includes('{threadId}') ? ", and tell it which of your threads you're in" : ''}`, c.url);
        // The yes is to asking what this button starts, there: a later version
        // that starts another, or asks at another address, asks you again.
        if (c.countAt !== undefined) add('ask', [c.id, c.title, countAddress(c.url, c.countAt), ...c.run!], `Ask what “Start ${name}” started for a count, by itself while it runs, at most every minute${c.countAt.includes('{threadId}') ? ' for each thread in your inbox, and tell it which thread' : ''}:`, countAddress(c.url, c.countAt));
        continue;
      }
      const which = portIsRead(c.url) ? 'Show this page from this computer, at whatever port it picks' : c.url.includes('{threadId}') ? 'Show this page' : 'Show the page';
      add('page', c.url, `${which}${c.url.includes('{threadId}') ? ", and tell it which of your threads you're in" : ''}`, c.url);
    }
  }
  return [...out.values()];
}

/** What `ui` can reach that `allowed` (keys) doesn't have. */
export function newReach(ui: PluginUi, allowed: Iterable<string>): PluginReach[] {
  const has = new Set(allowed);
  return ui.reach.filter((r) => !has.has(r.key) && !lessOften(r.key, has));
}

// Whether what something in no thread does was allowed as it is, but at least as
// often: a yes to every five minutes is one to every hour, and one to it running
// by itself is one to it running while you have the panel open. For a site, one
// with an account of yours is one to it without, and so is one with what a command
// prints for something in no project. In one, having commands is what makes it
// wait for your Start, so there a yes to it with them isn't one to it with none.
function lessOften(key: string, allowed: Set<string>): boolean {
  const asks = terms(key);
  return asks !== undefined && [...allowed].some((k) => {
    const had = terms(k);
    return had?.of === asks.of && had.ms <= asks.ms && (had.itself || !asks.itself) && (had.prints || !asks.prints) && asks.as.every((a) => had.as.includes(a));
  });
}

type Terms = { of: string; ms: number; itself: boolean; prints: boolean; as: unknown[] };
function terms(key: string): Terms | undefined {
  const kind = key.slice(0, key.indexOf(':'));
  const app = kind === 'appRun' || kind === 'appFetch';
  if (!app && kind !== 'sectionRun' && kind !== 'sectionFetch') return undefined;
  try {
    const said = JSON.parse(key.slice(kind.length + 1)) as unknown[];
    const id = said.shift();
    const itself = !app || said.shift();
    const ms = said.shift();
    const inProject = kind === 'appFetch' && said.shift() === true;
    // Every word of a command is what it runs. After a site come the accounts it's asked with.
    const site = kind.endsWith('Fetch');
    const prints = site && said.shift() === true;
    const as = site ? said.splice(1) : [];
    return typeof itself === 'boolean' && typeof ms === 'number' && ms >= LIVE_MIN_MS ? { of: JSON.stringify([kind, id, inProject && ['project', prints], ...said]), ms, itself, prints, as } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether it runs commands with no press of yours, so waits in each project
 * till you've pressed Start there: a command runs whatever that project's files
 * say, even a plain `npm run storybook`, and one you've only just opened mustn't
 * have its code run by that. Reading git runs nothing of the project's
 * (safe-git.ts), and a button is yours to press. A check with `edited` waits for
 * an agent with Full access to change a file there; one without would run after
 * it only looked.
 */
export function waitsForStart(ui: PluginUi, platform: NodeJS.Platform): boolean {
  return readsWait(ui, platform) || ui.contributions.some((c) => checkWaits(c, platform));
}

/**
 * Whether what its scripts read is what waits. On Windows git is read where it
 * is, not from a copy of the repo's settings (safe-git.ts), so that does too.
 */
export function readsWait(ui: PluginUi, platform: NodeJS.Platform): boolean {
  return Object.keys(ui.run).length > 0 || (platform === 'win32' && ui.git);
}

/** Whether this is a check that waits: one for no file to change, where any runs by itself (platform.ts). */
export function checkWaits(c: PluginContribution, platform: NodeJS.Platform): boolean {
  return !c.off && c.kind === 'afterTurn' && !c.edited && !clicksOnly(undefined, platform);
}

/** What a yes to its Start lets it run by itself in a project, each as it's shown: what it reads with, and those checks. */
export function runsByItself(ui: PluginUi, platform: NodeJS.Platform): string[] {
  return [...Object.values(ui.run), ...ui.contributions.filter((c) => checkWaits(c, platform)).map((c) => c.run!)].map(commandLine);
}

/** Every command it holds, for checkOwnFiles. */
export function commandsOf(ui: PluginUi): string[][] {
  return [...Object.values(ui.run), ...ui.contributions.flatMap((c) => (c.off ? [] : [...(c.run ? [c.run] : []), ...Object.values(c.commands ?? {})]))];
}

/** `where.files` in words, or nothing when one could end the sentence it's in and carry on as ours. */
export function plainNames(names: string[]): string {
  return names.every((n) => PATTERN_RE.test(n) && !HIDDEN.test(n)) ? names.join(' or ') : '';
}

/**
 * Where to look from for a plugin's own files before it's known where it will
 * be on: the repo it's in, as that's likely where. One in a folder of its own
 * will be on somewhere else, where only a whole path names its files.
 */
export function whereAdded(dir: string): string {
  const real = realpath(dir);
  const top = repoTop(real);
  return top === real ? path.parse(real).root : top;
}

/**
 * Whether a command names one of the plugin's own files, so that approving
 * its words wouldn't cover what's in the file (an update could change it).
 * `cwd` is where it would run; `dirs` the plugin's folders. Run inside the
 * plugin's folder, any command counts: `node helper` and `npm test` both go by
 * what's there. A word is looked at whole, after an `=` or a flag's letter,
 * and in the pieces a program would split it into.
 *
 * This catches the ways it's written, not every way there is: a command can
 * run anything it can find, its words are what the user agreed to, and a
 * project script that runs one of these files can't be seen from here. Nor can
 * a file on another computer: on Windows only looking at one sends that
 * computer your login, and this is asked before anything's been agreed to.
 */
export function namesOwnFile(words: string[], cwd: string, dirs: string[], isLocal: (p: string) => boolean = isLocalPath): string | undefined {
  // By file number, not name: the disk may not mind the case of a letter.
  const idOf = (p: string) => {
    try {
      const st = fs.statSync(p, { bigint: true });
      return `${st.dev}:${st.ino}`;
    } catch {
      return undefined;
    }
  };
  const roots = new Set(dirs.map(idOf).filter(Boolean));
  const seen = new Map<string, boolean>();
  // A file that isn't there yet still counts, by its nearest folder that is.
  const opened = (p: string) => {
    for (let at = p; at; at = at.replace(/[\\/]*[^\\/]*$/, '')) {
      try {
        return fs.realpathSync.native(at);
      } catch {
        // the folder it's in
      }
    }
    return path.parse(path.resolve(cwd)).root;
  };
  // Both as the system opens it, where `link/..` is the folder above where the
  // link goes, and as a program that tidies the path first (node) would.
  const inside = (p: string) => isLocal(p) && (within(opened(path.isAbsolute(p) ? p : `${cwd}/${p}`)) || within(opened(path.resolve(cwd, p))));
  const within = (start: string) => {
    const had = seen.get(start);
    if (had !== undefined) return had;
    let is = false;
    for (let d = start; !is; d = path.dirname(d)) {
      is = roots.has(idOf(d));
      if (path.dirname(d) === d) break;
    }
    seen.set(start, is);
    return is;
  };
  if (inside('.')) return words[0];
  for (const [i, word] of words.entries()) {
    // A piece with no slash or dot in it is a name (`stats:overview`), unless
    // it's all there is to the word or a flag's value.
    const pieces = word.split(/[\s'"`;|&()<>=,:]+/).filter((p) => /[\\/.]/.test(p));
    const value = /^-[^=]*=(.+)$/.exec(word)?.[1] ?? /^-[a-z](.+)$/i.exec(word)?.[1];
    // `python -m tools.stats.run` is tools/stats/run.py, however it's joined up.
    const m = /^-[a-z]*m(.*)$/i.exec(word);
    const module = m ? (m[1] || words[i + 1])?.replaceAll('.', '/') : undefined;
    for (const p of new Set([word, value, module, ...pieces])) if (p && !p.includes('\0') && inside(p)) return p;
    // A file: address, which can spell a name in other ways.
    for (const [url] of word.matchAll(/file:[^\s'"`<>]+/gi)) {
      try {
        const p = fileURLToPath(url);
        if (inside(p)) return p;
      } catch {
        return url;
      }
    }
  }
  return undefined;
}
