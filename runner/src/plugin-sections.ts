// The sections plugins add to the thread list (docs/protocol/plugins.md, "A
// section in the thread list"): the rows of one, from its script, as the app
// asks for them. Nothing here is read by itself: the app knows whether the
// section can be seen.
//
// A section is nobody's project's, so its script gets none of what the
// plugin's panels can run: only the commands of the very section it's for,
// each looked up here, in a folder with nothing in it. The plugin's sites are
// in no project either, so those it can ask.
import fs from 'node:fs';
import path from 'node:path';
import type { ActivePluginUi, AgentPluginsStore } from './agent-plugins.ts';
import type { Logger } from './log.ts';
import { realpath } from './module-scan.ts';
import { PluginReadError, type EngineHost, type PluginEngine } from './plugin-engine.ts';
import { siteAnswer, type SiteSend } from './plugin-fetch.ts';
import { runWords } from './plugin-host.ts';
import { allowedLink, answerOf, rowOf } from './plugin-panels.ts';
import type { PluginSignIns } from './plugin-sign-ins.ts';
import { namesOwnFile, PLUGIN_FEATURES, shownLine, type PluginContribution } from './plugin-ui.ts';
import { ErrorCode, RpcError, type PanelItem } from './protocol.ts';
import { isThreadIdShape } from './thread-id.ts';

const ROWS_KEPT = 50;
// After a read that failed, this at most (or `cacheMs`, if that's longer).
const FAILED_MAX_MS = 30 * 60_000;
// Its process isn't wanted again for a minute at least.
export const IDLE_MS = 5_000;

/** `url` or `thread`, never both: a page to open, or a thread of yours. */
export type SectionRow = Pick<PanelItem, 'title' | 'detail' | 'trailing' | 'icon' | 'tone' | 'url'> & { thread?: string };
/** `ageMs`: how old the rows are, as what's asking may keep another time. Without it they've never been read. */
type SectionAnswer = { rows: SectionRow[]; ageMs?: number; error?: string; nextMs: number };

/** A section that's on now: whose, and what it is there. */
export type ActiveSection = { plugin: ActivePluginUi; c: PluginContribution };

// `digest`: the version it was read by. `triedAt`: when its commands last ran, whatever came of it.
type Kept = { plugin: string; digest: string; rows: SectionRow[]; at?: number; error?: string; triedAt: number; fails: number; again?: true };
// `others`: it was read as somebody else.
type Going = { plugin: string; others?: true; still: () => boolean; stop: AbortController; done: Promise<void> };

type PluginSectionsDeps = {
  plugins: Pick<AgentPluginsStore, 'activeSection' | 'isAdded' | 'noteRead'>;
  engine: Pick<PluginEngine, 'read'>;
  signIns?: Pick<PluginSignIns, 'keys'>;
  /** What asks a site, once it may be: a test's own. */
  send?: SiteSend;
  /** Threadbear's own folder, which the empty one is made in. */
  home: string;
  log: Logger;
  /** Milliseconds, on a clock nobody can set. */
  now?: () => number;
};

export class PluginSections {
  private readonly deps: PluginSectionsDeps;
  // By section, whichever version read it: how often it says it runs is how
  // often it does, however many versions go in by themselves meanwhile.
  private kept = new Map<string, Kept>();
  private reading = new Map<string, Going>();

  constructor(deps: PluginSectionsDeps) {
    this.deps = deps;
  }

  private now(): number {
    return this.deps.now?.() ?? performance.now();
  }

  /** A section's rows: the ones kept, unless they're old or `fresh`. Everyone who asks while it's read waits for the same read. */
  async read(key: string, fresh = false): Promise<SectionAnswer> {
    const s = this.mustBeOn(key);
    const { digest, ui } = s.plugin;
    let going = this.reading.get(key);
    if (going && !going.still()) {
      // Another version's, or from before it was turned off and on, which counts as its last read as far as it got.
      going.stop.abort();
      await going.done;
      return this.read(key, fresh);
    }
    const had = this.kept.get(key);
    if (fresh || going || !had || this.wait(s, had) <= 0) {
      going ??= this.start(key, s);
      await going.done;
      // Turned off, or another version, while it was read.
      this.mustBeOn(key, digest);
      // Off and on again meanwhile, so as if it were asked for now, unless it got as far as running something: that was the read.
      if (going.stop.signal.aborted) return this.read(key, fresh && this.kept.get(key) === had);
    }
    const kept = this.kept.get(key) ?? notOn();
    // Signed in or out while it was read.
    if (kept.again) return this.read(key, fresh);
    return {
      // Another version's, maybe, with a page this one hasn't asked to link to.
      rows: kept.rows.map(({ url, ...r }) => (url !== undefined && allowedLink(url, ui.links) ? { ...r, url } : r)),
      ...(kept.at === undefined ? {} : { ageMs: Math.round(this.now() - kept.at) }),
      ...(kept.error === undefined ? {} : { error: kept.error }),
      nextMs: Math.max(0, Math.ceil(this.wait(s, kept))),
    };
  }

  /** Which plugins are on has changed, or their versions: a read of one that isn't on as it was ends, with what it's running. */
  changed(): void {
    for (const r of this.reading.values()) if (!r.still()) r.stop.abort();
    // Taken off, another put in its place is another's.
    for (const [key, k] of this.kept) if (!this.deps.plugins.isAdded(k.plugin)) this.kept.delete(key);
  }

  /** You signed in to something of this plugin's, or out of it: what it read before was somebody else's to see, so whoever asks next has it read again. */
  accountChanged(id: string): void {
    for (const k of this.kept.values()) {
      if (k.plugin !== id) continue;
      Object.assign(k, { rows: [], fails: 0, again: true });
      delete k.at;
      delete k.error;
    }
    // Nor does what's being read carry on: it would tell one account what it read as another.
    for (const r of this.reading.values()) {
      if (r.plugin !== id) continue;
      r.others = true;
      r.stop.abort();
    }
  }

  private mustBeOn(key: string, digest?: string): ActiveSection {
    const s = this.deps.plugins.activeSection(key);
    return s && (digest === undefined || s.plugin.digest === digest) ? s : notOn();
  }

  // How long until it may be read again.
  private wait({ plugin, c }: ActiveSection, had: Kept): number {
    if (had.again) return 0;
    return untilNext(c.read!.cacheMs, had, plugin.digest) - (this.now() - had.triedAt);
  }

  private start(key: string, s: ActiveSection): Going {
    const stop = new AbortController();
    const still = () => !stop.signal.aborted && this.deps.plugins.activeSection(key)?.plugin.digest === s.plugin.digest;
    const going = { plugin: s.plugin.id, still, stop, done: this.readNow(key, s, still, stop.signal).finally(() => this.reading.delete(key)) };
    this.reading.set(key, going);
    return going;
  }

  private async readNow(key: string, { plugin, c }: ActiveSection, still: () => boolean, stop: AbortSignal): Promise<void> {
    const had = this.kept.get(key);
    const last = { rows: had?.rows ?? [], ...(had?.at === undefined ? {} : { at: had.at }) };
    let ran = false;
    const run = sectionHost(c, [plugin.dir, ...plugin.kept], () => {
      ran = true;
      return emptyFolder(this.deps.home);
    });
    const wanted = new Set<string>();
    const keys = this.deps.signIns?.keys(plugin, wanted);
    const signInFirst = () => (wanted.size ? `Sign in to ${[...wanted].map((w) => plugin.ui.signIns[w]!.title).join(' and ')} on its page in Plugins.` : undefined);
    let got: Pick<Kept, 'rows' | 'at' | 'error' | 'fails'>;
    try {
      const script = plugin.scripts.get(c.read!.script);
      if (script === undefined) throw new PluginReadError('its script is missing');
      const { value } = await this.deps.engine.read({
        // A process of its own: one that a script took over could ask for the
        // commands of whatever was read in it next, in a panel or a section.
        owner: `${plugin.id}@${plugin.digest}#section/${c.id}`,
        script,
        ctx: { panel: c.id, thread: {}, features: PLUGIN_FEATURES },
        still,
        stop,
        idleMs: IDLE_MS,
        host: async (kind, arg, signal) => {
          if (!still()) throw new Error('it was turned off');
          if (kind === 'fetch') ran = true;
          const out = kind === 'fetch' ? await siteAnswer(plugin.ui, arg, { keys, signal, still, send: this.deps.send }) : await run(kind, arg, signal);
          if (!still()) throw new Error('it was turned off');
          return out;
        },
      });
      // Said by us, whatever its script made of not being signed in.
      const error = signInFirst();
      got = { rows: readSectionRows(value, plugin.ui.links), at: this.now(), fails: 0, ...(error === undefined ? {} : { error }) };
    } catch (e) {
      const error = signInFirst() ?? shownLine((e as Error)?.message, 300) ?? 'it failed';
      got = { ...last, error, fails: (had?.digest === plugin.digest ? had.fails : 0) + 1 };
      // Not why: that can be anybody's words.
      if (still()) this.deps.log.info('a plugin section could not be read', { plugin: plugin.id, section: c.id });
    }
    const its = { plugin: plugin.id, digest: plugin.digest, triedAt: this.now() };
    if (!still()) {
      if (!this.deps.plugins.isAdded(plugin.id)) return;
      if (this.reading.get(key)?.others) this.kept.set(key, { ...its, rows: [], fails: 0, again: true });
      else if (ran) this.kept.set(key, { ...last, ...its, error: 'it was stopped part way, as its plugin was turned off or changed', fails: 0 });
      return;
    }
    this.kept.set(key, { ...its, ...got });
    // An agent can list the plugins, and why it failed can be anybody's words
    // (gh says what GitHub said), so there it's only where to look.
    this.deps.plugins.noteRead(plugin.id, got.error === undefined ? undefined : `“${c.title}” in your thread list couldn't be read. The mark beside it there says why.`, c.id);
  }
}

/** How long after its last try something is read by itself again: `every`, or longer each time it fails. A new version may be what puts it right, so it only waits its turn. */
export function untilNext(every: number, had: { digest: string; fails: number }, digest: string): number {
  return had.fails && had.digest === digest ? Math.min(Math.max(every, FAILED_MAX_MS), every * 2 ** Math.min(had.fails - 1, 10)) : every;
}

function notOn(): never {
  throw new RpcError(ErrorCode.badParams, "That section isn't on now.");
}

/**
 * What a script that's in no project gets when it asks, in one read: a
 * section's, or a panel's that's in no thread (plugin-app-panels.ts). What one of its
 * own commands printed, by its name, and nothing else. Each runs
 * once, however often it's asked for and by however many names: the user was
 * told how often it runs. `own`: the plugin's folders. `folder`: where it
 * runs, asked for just before anything does.
 */
export function sectionHost(c: PluginContribution, own: string[], folder: () => string): (...ask: Parameters<EngineHost>) => Promise<string> {
  const ran = new Map<string, Promise<string>>();
  return async (kind, arg, signal) => {
    const its = c.kind === 'section' ? 'section' : 'panel';
    if (kind !== 'run') throw new Error(`a ${its} is in no project, so there's no git to ask`);
    const words = c.commands && Object.hasOwn(c.commands, arg) ? c.commands[arg] : undefined;
    if (!words) throw new Error(`"${shownLine(arg, 40) ?? ''}" isn't one of this ${its}'s commands`);
    const which = JSON.stringify(words);
    const had = ran.get(which);
    if (had) return had;
    const cwd = folder();
    const file = namesOwnFile(words, cwd, own);
    if (file) throw new Error(`it runs ${file}, one of the plugin's own files`);
    const out = runWords(words, { cwd, signal, alone: { own } });
    ran.set(which, out);
    return out;
  };
}

/** Its name, in the data folder. */
export const EMPTY_FOLDER = 'plugin-empty';

/**
 * The folder sections' commands run in, looked at each time: really a folder
 * of ours, that only we can look in and nobody can put anything in, with
 * nothing in it. What a program finds where it starts (a config, a
 * package.json) can decide what it does.
 */
export function emptyFolder(home: string): string {
  const at = path.join(realpath(home), EMPTY_FOLDER);
  if (!fs.lstatSync(at, { throwIfNoEntry: false })) fs.mkdirSync(at, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(at).isDirectory()) throw new Error(`${at} isn't a folder, and what plugins run in no project runs in it`);
  if (process.platform !== 'win32') {
    // Never what a link put there since leads to.
    const fd = fs.openSync(at, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      fs.fchmodSync(fd, 0o500);
    } finally {
      fs.closeSync(fd);
    }
  }
  if (fs.readdirSync(at).length) throw new Error(`${at} should be empty, as what plugins run in no project runs in it. Take out what's in it`);
  return at;
}

/** A script's answer as a section's rows: every part of it is a stranger's. */
export function readSectionRows(value: unknown, links: string[]): SectionRow[] {
  const v = answerOf(value);
  if (v.show === false) return [];
  const rows: SectionRow[] = [];
  for (const raw of v.items) {
    if (rows.length === ROWS_KEPT) break;
    const row = rowOf(raw, links);
    if (!row) continue;
    const { path: _path, section: _section, url, ...rest } = row.item;
    const { url: page, thread } = raw as { url?: unknown; thread?: unknown };
    // With both, which one a click meant would be ours to guess.
    const both = page !== undefined && thread !== undefined;
    rows.push({ ...rest, ...(url && !both ? { url } : {}), ...(isThreadIdShape(thread) && !both ? { thread } : {}) });
  }
  return rows;
}

export function pluginSectionMethods(sections: Pick<PluginSections, 'read'>): Record<string, (p: Record<string, unknown>) => unknown> {
  return {
    'plugins.readSection': (p) => {
      if (typeof p.key !== 'string' || !p.key) throw new RpcError(ErrorCode.badParams, 'key is required');
      return sections.read(p.key, p.fresh === true);
    },
  };
}
