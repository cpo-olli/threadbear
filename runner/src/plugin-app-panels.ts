// The panels plugins add that are in no thread (docs/protocol/plugins.md, "A
// panel in no thread"): which there are now, the project each is for, and
// what each says, from its script.
//
// One with `where.files` is for a project, and runs what a thread's panel
// would there: nothing before Start, which your opening it is where an agent has
// worked with Full access, and by itself only while every agent in that checkout has it. One without is in no project, and gets what
// a section does (plugin-sections.ts).
import path from 'node:path';
import type { ActivePluginUi, AgentPluginsStore } from './agent-plugins.ts';
import type { Logger } from './log.ts';
import { isLocalPath } from './platform.ts';
import { PluginReadError, type PluginEngine } from './plugin-engine.ts';
import { siteAnswer, type SiteSend } from './plugin-fetch.ts';
import { allowedLink, readAnswer, stillThere, type PanelAnswer, type PluginPanels } from './plugin-panels.ts';
import { whereFinder, worksIn } from './plugin-projects.ts';
import { emptyFolder, IDLE_MS, sectionHost, untilNext } from './plugin-sections.ts';
import type { PluginSignIn, PluginSignIns } from './plugin-sign-ins.ts';
import { PLUGIN_FEATURES, portIsRead, readsWait, runsByItself, shownLine, sitesOf, type PluginContribution } from './plugin-ui.ts';
import { ErrorCode, RpcError, type PanelItem } from './protocol.ts';

// One that waits for you to open it may be free to go on by itself any moment:
// asked again this soon, which reads nothing.
const HELD_MS = 15_000;
// `triedAt` for one whose answer may not hold: due whatever the time.
const OVERTAKEN = -Infinity;
// Which project a folder is in hardly ever changes, and takes the disk a while to say for hundreds of threads.
const PROJECT_MS = 30_000;

/** As the app has it, in `PluginsListResponse.panels` and `plugins.panelsUpdated`. */
export type AppPanel = {
  key: string;
  plugin: string;
  digest: string;
  kind: 'url' | 'list';
  title: string;
  icon?: string;
  picture?: string;
  note?: string;
  /** A page's, once its port is known. */
  url?: string;
  everyMs?: number;
  badge?: number;
  summary?: string;
  /** The project it's for, and what to call it. */
  folder?: string;
  folderName?: string;
  /** It waits for Start there: all that would let it run by itself, whole. `opens`: your opening it is that Start. */
  start?: { commands: string[]; opens?: true };
  /** What it said may not hold now (one of its commands was pressed, you signed in): one that's open is asked for again. */
  again?: true;
  /** Changes each time you sign in or out: anything from before was somebody else's to see. */
  account?: number;
};
type AppPanelAnswer = { items: PanelItem[]; badge?: number; summary?: string; ageMs?: number; error?: string; signIn?: PluginSignIn[]; held?: true; nextMs: number };

/** One that's on now, and where. `waits`: for Start there. */
type Here = { key: string; plugin: ActivePluginUi; c: PluginContribution; folder?: string; waits: boolean };
// `answer`: the last that worked, `at` when. `triedAt`: when it last ran anything, whatever came of it.
type Kept = { plugin: string; digest: string; folder?: string; answer?: PanelAnswer; at?: number; error?: string; signIn?: string[]; triedAt: number; fails: number };
// `yours`: you've opened it since it began, or pressed Refresh. `overtaken`: what it's reading may have changed since. `others`: and it was read as somebody else.
type Going = { plugin: string; digest: string; folder?: string; yours: boolean; fresh: boolean; overtaken?: true; others?: true; still: () => boolean; stop: AbortController; done: Promise<void> };

type PluginAppPanelsDeps = {
  plugins: Pick<AgentPluginsStore, 'appPanels' | 'isAdded' | 'noteRead' | 'stillOn' | 'startedIn' | 'projectOf' | 'startIn'>;
  /** What answers a script in a project, sharing what a command printed with the plugin's panels in threads there. */
  panels: Pick<PluginPanels, 'answer' | 'pressed'>;
  engine: Pick<PluginEngine, 'read'>;
  /** The accounts of yours their scripts can use. Without it, none is signed in to. */
  signIns?: Pick<PluginSignIns, 'keys' | 'of' | 'account'>;
  /** What asks a site, once it may be: a test's own. */
  send?: SiteSend;
  /** Threadbear's own folder, which the empty one is made in. */
  home: string;
  log: Logger;
  /** The folders of your projects, then of your threads that aren't archived, in an order that stays. */
  folders: () => string[];
  /** Whether an agent with Full access has finished a turn in this project. Without it, none has. */
  workedIn?: (project: string) => boolean;
  /** Whether an agent below Full access works on the files of this checkout, or may. */
  asksIn: (checkout: string) => boolean;
  /** Whether anything may be read by itself now: there's an app to see it, and this is the runner it asks. */
  mayLook?: () => boolean;
  publish: (panels: AppPanel[]) => void;
  now?: () => number;
  platform?: NodeJS.Platform;
  /** Your home folder: a test's own. */
  userHome?: string;
};

export class PluginAppPanels {
  private readonly deps: PluginAppPanelsDeps;
  private kept = new Map<string, Kept>();
  private reading = new Map<string, Going>();
  // The projects each has been for, so that one doesn't go from one to another
  // because a thread came or went, and goes back to one that's only not it for
  // now (another branch, say).
  private where = new Map<string, string[]>();
  private projects = new Map<string, { project: string | undefined; at: number }>();
  private said = '[]';

  constructor(deps: PluginAppPanelsDeps) {
    this.deps = deps;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private get platform(): NodeJS.Platform {
    return this.deps.platform ?? process.platform;
  }

  private here(): Here[] {
    const has = whereFinder(this.deps.userHome);
    let checkouts: string[] | undefined;
    return this.deps.plugins.appPanels().flatMap(({ key, plugin, c }): Here[] => {
      if (!c.files) return [{ key, plugin, c, waits: false }];
      const files = c.files;
      const needs = c.read !== undefined && readsWait(plugin.ui, this.platform);
      const all = (checkouts ??= this.projectFolders());
      const works = all.filter((at) => has(at, files));
      const begun = works.filter((at) => this.deps.plugins.startedIn(plugin.id, at));
      const from = begun.length ? begun : works;
      const been = (this.where.get(key) ?? []).filter((at) => all.includes(at) && (!begun.length || this.deps.plugins.startedIn(plugin.id, at)));
      const folder = been.find((at) => from.includes(at)) ?? from[0];
      if (folder === undefined) return [];
      this.where.set(key, been.includes(folder) ? been : [...been, folder]);
      return [{ key, plugin, c, folder, waits: needs && !begun.length }];
    });
  }

  // Not your home folder, which has every project in it.
  private projectFolders(): string[] {
    const known = this.projects;
    this.projects = new Map();
    for (const f of new Set(this.deps.folders())) {
      if (!path.isAbsolute(f) || !isLocalPath(f)) continue;
      const had = known.get(f);
      this.projects.set(f, had && Math.abs(this.now() - had.at) < PROJECT_MS ? had : { project: this.deps.plugins.projectOf(f), at: this.now() });
    }
    return [...new Set([...this.projects.values()].flatMap(({ project }) => (project !== undefined && isLocalPath(project) ? [project] : [])))];
  }

  private mustBeHere(key: string): Here {
    return this.here().find((h) => h.key === key) ?? notHere();
  }

  /** Those there now. */
  list(): AppPanel[] {
    const panels = this.those(this.here());
    // Whoever asked may have told the app, so what it heard last from here may not be what it has.
    if (JSON.stringify(panels) !== this.said) this.said = '';
    return panels;
  }

  private those(here: Here[]): AppPanel[] {
    return here.flatMap((h) => this.shown(h) ?? []);
  }

  private shown(h: Here): AppPanel | undefined {
    const { key, plugin, c, folder, waits } = h;
    const k = waits || !c.read ? undefined : this.keptFor(h);
    const said = k?.answer;
    const port = c.url !== undefined && portIsRead(c.url);
    // By its last answer. With none there's something to open: it says why, or
    // has it read. So there is with another version's, with one that's old and
    // nothing will look again by itself, and with a sign-in to make or a
    // failure you'd be looking at.
    const itself = c.read?.live === true && this.mayItself(h);
    if (said && hides(c, said) && k!.digest === plugin.digest && !k!.signIn && (itself || (k!.error === undefined && !this.isDue(h)))) return undefined;
    const account = this.deps.signIns?.account(plugin);
    const url = port ? said?.port && c.url!.replace('{port}', String(said.port)) : c.url;
    return {
      key,
      plugin: plugin.id,
      digest: plugin.digest,
      kind: c.url === undefined ? 'list' : 'url',
      title: c.title,
      ...(c.icon ? { icon: c.icon } : {}),
      ...(c.picture ? { picture: path.join(plugin.root, c.picture) } : {}),
      ...(c.note ? { note: c.note } : {}),
      ...(url ? { url } : {}),
      ...(c.read ? { everyMs: this.every(c) } : {}),
      ...(said?.badge ? { badge: said.badge } : {}),
      ...(said?.summary ? { summary: said.summary } : {}),
      ...(folder === undefined ? {} : { folder, folderName: shownLine(path.basename(folder), 80) ?? folder }),
      ...(waits ? { start: { commands: runsByItself(plugin.ui, this.platform), ...(this.opens(folder!) ? { opens: true as const } : {}) } } : {}),
      ...(k?.triedAt === OVERTAKEN && !this.reading.has(key) ? { again: true as const } : {}),
      ...(account === undefined ? {} : { account }),
    };
  }

  /** Whether it's one that's on, there just now or not. */
  has(key: string): boolean {
    return this.deps.plugins.appPanels().some((x) => x.key === key);
  }

  /** Whether an agent opening it would run a command, or ask a site something as you. */
  runsCommands(key: string): boolean {
    const h = this.here().find((x) => x.key === key);
    if (!h?.c.read || (h.c.url !== undefined && !portIsRead(h.c.url))) return false;
    if (sitesOf(h.plugin.ui).size) return true;
    return h.folder === undefined ? Object.keys(h.c.commands ?? {}).length > 0 : readsWait(h.plugin.ui, this.platform);
  }

  /**
   * What it says: what's kept, read first if that's old. `opened`: you've just
   * opened it. `fresh`: you pressed Refresh. With neither it's only still open,
   * or an agent opened it, so it's read only if it may be by itself.
   */
  async read(key: string, how: { opened?: boolean; fresh?: boolean } = {}): Promise<AppPanelAnswer> {
    const h = this.mustBeHere(key);
    if (h.waits || !h.c.read) return { items: [], nextMs: HELD_MS };
    let going = this.reading.get(key);
    const yours = how.opened === true || how.fresh === true;
    if (going) going.yours ||= yours;
    if (going && (!going.still() || going.folder !== h.folder)) {
      // Another version's, in another project, or from before it was turned off and on, which counts as far as it got.
      going.stop.abort();
      await going.done;
      return this.read(key, how);
    }
    const had = this.kept.get(key);
    if (!going && (how.fresh || (how.opened ? this.isOld(h) : this.isDue(h) && this.mayItself(h)))) going = this.start(h, yours, how.fresh === true);
    await going?.done;
    // What you asked for it couldn't say: you signed in or out, or pressed one of its
    // commands, while it was read, or it began before you pressed Refresh.
    if (yours && going && (going.overtaken || (how.fresh && !going.fresh))) return this.read(key, how);
    // Off and on again meanwhile, before it had run or asked anything.
    if (going?.stop.signal.aborted && this.kept.get(key) === had) return this.read(key, how);
    return this.answer(this.mustBeHere(key));
  }

  private answer(h: Here): AppPanelAnswer {
    const { c, plugin } = h;
    if (h.waits || !c.read) return { items: [], nextMs: HELD_MS };
    const k = this.keptFor(h);
    const held = this.isDue(h) && !this.mayItself(h);
    const signIn = this.deps.signIns?.of(plugin).filter((s) => k?.signIn?.includes(s.name));
    return {
      // Another version's, maybe, with a page this one hasn't asked to link to.
      items: (k?.answer?.items ?? []).map((i) => {
        const { url, ...rest } = stillThere(i);
        return url !== undefined && allowedLink(url, plugin.ui.links) ? { ...rest, url } : rest;
      }),
      ...(k?.answer?.badge ? { badge: k.answer.badge } : {}),
      ...(k?.answer?.summary ? { summary: k.answer.summary } : {}),
      ...(k?.at === undefined ? {} : { ageMs: Math.max(0, this.now() - k.at) }),
      ...(k?.error === undefined ? {} : { error: k.error }),
      ...(signIn?.length ? { signIn } : {}),
      ...(held ? { held: true as const } : {}),
      nextMs: held || !k ? HELD_MS : Math.max(1_000, this.wait(h, k)),
    };
  }

  // Whether opening one for this project is the Start it waits for: what's in it
  // could have been run by an agent already, and none that asks first is changing it.
  private opens(project: string): boolean {
    return Boolean(this.deps.workedIn?.(project)) && !this.deps.asksIn(project);
  }

  /** Your Start, for exactly what was shown: a yes to those commands, of that version, in that project. `opened`: you opened it instead. */
  begin(key: string, shown: { digest: string; folder: string; commands: string[]; opened?: boolean }): AppPanel[] {
    const h = this.mustBeHere(key);
    const same = h.folder !== undefined && shown.folder === h.folder && shown.digest === h.plugin.digest && JSON.stringify(shown.commands) === JSON.stringify(runsByItself(h.plugin.ui, this.platform));
    if (!same) throw new RpcError(ErrorCode.badParams, "That has changed since it was shown, so nothing was started. Look at it again, then press Start.");
    if (shown.opened && h.waits && !this.opens(h.folder!)) throw new RpcError(ErrorCode.badParams, `Press Start to let it run in ${path.basename(h.folder!)}.`);
    if (h.waits && !this.deps.plugins.startIn(h.plugin.id, h.plugin.digest, h.folder!)) notHere();
    this.look();
    return this.list();
  }

  /** Looks again at where each one is, and reads what's to be read by itself and is due: every few seconds, while the app is connected (main.ts). */
  look(): void {
    const here = this.here();
    if (this.deps.mayLook?.() ?? true) {
      for (const h of here) if (h.c.read?.live && !h.waits && !this.reading.has(h.key) && this.isDue(h) && this.mayItself(h)) this.start(h, false);
    }
    this.tell(here);
  }

  /** Which plugins are on has changed, or their versions: a read of one that isn't on as it was ends, with what it's running. */
  changed(): void {
    for (const r of this.reading.values()) if (!r.still()) r.stop.abort();
    // Taken off, another put in its place is another's.
    for (const [key, k] of this.kept) if (!this.deps.plugins.isAdded(k.plugin)) this.kept.delete(key);
    this.tell();
  }

  /** A command of this plugin's was pressed in a folder: what it said there may not hold, so it's due again. */
  pressed(patch: string, cwd: string): void {
    const there = (plugin: string, folder?: string) => `plugin:${plugin}` === patch && folder !== undefined && worksIn(cwd, folder);
    // What its commands printed there too, which a thread in a folder further down doesn't share.
    for (const folder of new Set(this.here().flatMap((h) => (there(h.plugin.id, h.folder) ? [h.folder!] : [])))) this.deps.panels.pressed(patch, folder);
    this.overtake(there);
  }

  /** You signed in to something of this plugin's, or out of it: what it read before, or is reading, was somebody else's to see. */
  accountChanged(id: string): void {
    for (const [key, k] of this.kept) {
      if (k.plugin !== id) continue;
      forget(k);
      this.deps.plugins.noteRead(id, undefined, key.slice(`plugin.${id}.`.length));
    }
    // Nor does that carry on: it would tell one account what it read as another.
    for (const r of this.reading.values()) {
      if (r.plugin !== id) continue;
      r.others = true;
      r.stop.abort();
    }
    this.overtake((plugin) => plugin === id);
  }

  private overtake(is: (plugin: string, folder?: string) => boolean): void {
    for (const k of this.kept.values()) if (is(k.plugin, k.folder)) k.triedAt = OVERTAKEN;
    for (const r of this.reading.values()) if (is(r.plugin, r.folder)) r.overtaken = true;
    this.look();
  }

  // The app hears only of what's new to it.
  private tell(here = this.here()): void {
    const panels = this.those(here);
    const said = JSON.stringify(panels);
    if (said === this.said) return;
    this.said = said;
    this.deps.publish(panels);
  }

  // What it said in another project isn't about this one.
  private keptFor({ key, folder }: Pick<Here, 'key' | 'folder'>): Kept | undefined {
    const k = this.kept.get(key);
    return k?.folder === folder ? k : undefined;
  }

  private every(c: PluginContribution): number {
    return c.read!.cacheMs;
  }

  // How long until it may be read by itself again. A clock put back doesn't add to it.
  private wait(h: Here, k: Kept): number {
    return untilNext(this.every(h.c), k, h.plugin.digest) - Math.abs(this.now() - k.triedAt);
  }

  private isDue(h: Here): boolean {
    const k = this.keptFor(h);
    return !k || this.wait(h, k) <= 0;
  }

  // Whether you'd want it read as you open it.
  private isOld(h: Here): boolean {
    const k = this.keptFor(h);
    return k?.at === undefined || k.error !== undefined || k.digest !== h.plugin.digest || Math.abs(this.now() - k.triedAt) >= h.c.read!.cacheMs;
  }

  // Whether it may run with nobody having opened it: an agent that asks first
  // could have changed the very script its command runs.
  private mayItself({ folder, plugin }: Here): boolean {
    return folder === undefined || !readsWait(plugin.ui, this.platform) || !this.deps.asksIn(folder);
  }

  // Whether it's still on as it was, there, asked before each thing it runs.
  private isOn({ key, plugin, c, folder }: Here): boolean {
    if (folder === undefined) return this.deps.plugins.appPanels().some((x) => x.key === key && x.plugin.digest === plugin.digest);
    const needs = c.read !== undefined && readsWait(plugin.ui, this.platform);
    return this.deps.plugins.stillOn(plugin.id, plugin.digest, folder) && (!needs || this.deps.plugins.startedIn(plugin.id, folder));
  }

  private start(h: Here, yours: boolean, fresh = false): Going {
    const stop = new AbortController();
    const going: Going = {
      plugin: h.plugin.id,
      digest: h.plugin.digest,
      ...(h.folder === undefined ? {} : { folder: h.folder }),
      yours,
      fresh,
      still: () => !stop.signal.aborted && this.isOn(h) && (going.yours || this.mayItself(h)),
      stop,
      done: Promise.resolve(),
    };
    this.reading.set(h.key, going);
    going.done = this.readNow(h, going, fresh).finally(() => {
      this.reading.delete(h.key);
      this.tell();
    }).catch((e: unknown) => this.deps.log.warn('a read of a plugin panel went wrong', { plugin: h.plugin.id, error: String(e) }));
    return going;
  }

  private async readNow(h: Here, going: Going, fresh: boolean): Promise<void> {
    const { key, plugin, c, folder } = h;
    const { still } = going;
    const had = this.keptFor(h);
    const last: Kept = { ...(had ?? { fails: 0 }), plugin: plugin.id, digest: plugin.digest, ...(folder === undefined ? {} : { folder }), triedAt: this.now() };
    // Another version may not hide it, or may say why it can't be read.
    if (last.answer && had?.digest !== plugin.digest && hides(c, last.answer)) forget(last);
    let ran = false;
    let oldest = Infinity;
    const own = folder === undefined ? sectionHost(c, [plugin.dir, ...plugin.kept], () => {
      ran = true;
      return emptyFolder(this.deps.home);
    }) : undefined;
    const wanted = new Set<string>();
    const keys = this.deps.signIns?.keys(plugin, wanted);
    let got: Kept;
    try {
      const script = plugin.scripts.get(c.read!.script);
      if (script === undefined) throw new PluginReadError('its script is missing');
      const { value } = await this.deps.engine.read({
        // In a project it may run what the plugin's other panels there may, so
        // they share a process. In none it has its own: one that a script took
        // over could ask for the commands of whatever was read in it next.
        owner: `${plugin.id}@${plugin.digest}${folder === undefined ? `#panel/${c.id}` : ''}`,
        script,
        ctx: { panel: c.id, thread: {}, features: PLUGIN_FEATURES },
        still,
        stop: going.stop.signal,
        ...(folder === undefined ? { idleMs: IDLE_MS } : {}),
        host: async (kind, arg, signal) => {
          if (!still()) throw new Error('it was turned off');
          if (kind === 'fetch') ran = true;
          const out = own
            ? await (kind === 'fetch' ? siteAnswer(plugin.ui, arg, { keys, signal, still, send: this.deps.send }) : own(kind, arg, signal))
            : await this.deps.panels.answer(plugin, folder!, kind, arg, { signal, still, maxAge: fresh ? 0 : c.read!.cacheMs, used: (at) => (oldest = Math.min(oldest, at)), keys });
          if (!still()) throw new Error('it was turned off');
          return out;
        },
      });
      const answer = await readAnswer(value, plugin.ui.links, folder);
      // As old as what it was made from, which another panel may have asked for.
      const at = Math.min(this.now(), oldest);
      // Told how often it asks a site, you're owed that however old what it printed was.
      got = { ...last, answer, at, triedAt: ran ? this.now() : at, fails: 0 };
      delete got.error;
      delete got.signIn;
    } catch (e) {
      const error = wanted.size ? 'Sign in to fill this.' : (shownLine((e as Error)?.message, 300) ?? 'it failed');
      got = { ...last, error, triedAt: this.now(), fails: (had?.digest === plugin.digest ? had.fails : 0) + 1 };
      delete got.signIn;
      // Not why: that can be anybody's words.
      if (still()) this.deps.log.info('a plugin panel could not be read', { plugin: plugin.id, panel: c.id });
    }
    if (wanted.size) got.signIn = [...wanted];
    if (going.overtaken) got.triedAt = OVERTAKEN;
    if (!still()) {
      if (going.others) {
        forget(last);
        if (this.deps.plugins.isAdded(plugin.id)) this.kept.set(key, { ...last, triedAt: OVERTAKEN });
        return;
      }
      // Told how often its commands run by themselves, you're owed that whatever stopped it.
      if (ran && this.deps.plugins.isAdded(plugin.id)) this.kept.set(key, { ...last, error: 'it was stopped part way, as its plugin was turned off or changed', fails: 0, triedAt: this.now() });
      return;
    }
    this.kept.set(key, got);
    // An agent can list the plugins, and why it failed can be anybody's words, so there it's only where to look.
    this.deps.plugins.noteRead(plugin.id, got.error === undefined ? undefined : `“${c.title}” couldn't be read. Open it to see why.`, c.id);
  }
}

// Whether this is an answer that there's nothing to open: it says so, or its page has no port.
const hides = (c: PluginContribution, a: PanelAnswer) => !a.show || (c.url !== undefined && portIsRead(c.url) && !a.port);

function forget(k: Kept): void {
  k.fails = 0;
  for (const f of ['answer', 'at', 'error', 'signIn'] as const) delete k[f];
}

function notHere(): never {
  throw new RpcError(ErrorCode.badParams, "That panel isn't on now.");
}

export function pluginAppPanelMethods(panels: Pick<PluginAppPanels, 'read' | 'begin'>): Record<string, (p: Record<string, unknown>) => unknown> {
  const str = (p: Record<string, unknown>, name: string): string => {
    const v = p[name];
    if (typeof v !== 'string' || !v) throw new RpcError(ErrorCode.badParams, `${name} is required`);
    return v;
  };
  return {
    'plugins.readPanel': (p) => panels.read(str(p, 'key'), { opened: p.opened === true, fresh: p.fresh === true }),
    'plugins.startPanel': (p) => {
      const { commands } = p;
      if (!Array.isArray(commands) || !commands.every((c): c is string => typeof c === 'string')) throw new RpcError(ErrorCode.badParams, 'commands is what was shown');
      return { panels: panels.begin(str(p, 'key'), { digest: str(p, 'digest'), folder: str(p, 'folder'), commands, opened: Boolean(p.opened) }) };
    },
  };
}
