// The buttons and panels a thread gets from plugins (docs/protocol/plugins.md):
// what works where it is, a panel's rows from the plugin's script, and
// the badge, summary and showing that come with them. They go in the thread's
// summary as Actions and Panels (runner/patches.ts adds them).
import fs from 'node:fs';
import path from 'node:path';
import type { ActivePluginUi } from './agent-plugins.ts';
import type { Logger } from './log.ts';
import { realpath, repoTop } from './module-scan.ts';
import { badgeCount, isInside, panelItem, projectRoots, summaryText, type CommandOutcome, type PanelRender } from './patches.ts';
import { isLocalPath } from './platform.ts';
import { PluginCounts } from './plugin-counts.ts';
import { PluginReadError, type EngineAsk, type PluginEngine } from './plugin-engine.ts';
import { siteAnswer, type SiteKeys, type SiteSend } from './plugin-fetch.ts';
import { gitAnswer, runWords } from './plugin-host.ts';
import type { PluginServers, RunningServer, ServerOf } from './plugin-servers.ts';
import { mainProject, projectHas, repoCheckouts, whereFinder } from './plugin-projects.ts';
import type { PluginSignIns } from './plugin-sign-ins.ts';
import { checkWaits, commandLine, countAddress, LIVE_MIN_MS, namesOwnFile, PLUGIN_FEATURES, portIsRead, readsWait, runsByItself, serverLine, shownLine, sitesOf, type PluginContribution } from './plugin-ui.ts';
import type { Action, HookTell, Panel, PanelItem } from './protocol.ts';
import { untrustedGit } from './safe-git.ts';
import { pathMatch } from './plugin-words.ts';

const ITEMS_KEPT = 200;
const ANSWERS_KEPT = 500;
// What commands printed, kept for the next read to use: over this many
// characters the oldest go, and one this big on its own isn't kept.
const OUTPUT_CHARS_KEPT = 8 * 1024 * 1024;
// A read that failed isn't tried again by itself for this long at least.
const FAILED_MS = 60_000;
// Live reads going at once: threads in a hundred worktrees each have their own.
const LIVE_AT_ONCE = 2;
// How long after a button becomes something else a press of it is taken for
// one of what it was: a press says only which button, and an app on a slow
// line may not have drawn the new one.
const JUST_CHANGED_MS = 5_000;
// Start turns into Stop as its server comes up, and back. Only as long as the
// second click of a double click takes: people do press one, then the other.
const JUST_SWAPPED_MS = 700;
// A panel's Start or Stop: a colon, which no plugin's or contribution's id has.
const SERVER_PRESS = /^(.*):(start|stop)$/;
// The Start of a whole plugin, for what it runs by itself ("Where it's on").
const BEGIN = ':begin';
// How long matching a turn's files may take, over every plugin's patterns.
const MATCH_MS = 200;

export type PluginThread = {
  id: string;
  cwd: string;
  title: string;
  projects: string[];
  /** Its Threadbear projects' folders: a plugin that works in one of those is here too, and runs there. */
  folders?: string[];
  /** In the inbox: live panels are read by themselves. */
  live: boolean;
  /** Whether it's still there, with the same folders: asked again as what waited its turn is about to go. */
  still?: () => boolean;
  /** Whether its agent has Full access now, asked again as each command is about to run: below it, none of a plugin's runs here by itself. */
  full: () => boolean;
  /** The afterTurns waiting for a press, by id, as they were when the turn set them off. */
  waiting?: ReadonlyMap<string, PluginCheck>;
};
type InThread = Omit<PluginThread, 'live' | 'full' | 'still'>;
/** A plugin's afterTurn, as it runs in one thread's checkout. */
export type PluginCheck = { id: string; title: string; patch: string; plugin: string; command: string; edited?: string[]; tell: HookTell; cwd: string };
// One thing a plugin gives a thread, and the folder it works in: the thread's
// own, or one of its projects'. `waits` for Start there, or `never` can.
type Given = { plugin: ActivePluginUi; c: PluginContribution; cwd: string; waits: boolean; never: boolean };
// A read that's going, and whether anyone opened the panel meanwhile.
type Reading = { answer: Promise<Answer>; opened: boolean };
type Output = { at: number; out: string };
// A command that's going, stopped once nobody waits for it.
type Running = { output: Promise<Output>; stop: AbortController; waiting: number; current: boolean };

// `at` for what was read before a press that may have changed it: old whatever the time.
const OVERTAKEN = -Infinity;
export type PanelAnswer = { items: PanelItem[]; badge?: number; summary?: string; port?: number; show: boolean };
type Answer = PanelAnswer & { at: number; error?: string; signIn?: string[] };

export type PluginPanelsDeps = {
  plugins: { activeUi(): ActivePluginUi[]; stillOn(id: string, digest: string, cwd: string): boolean; startedIn(id: string, cwd: string): boolean; canStartIn(cwd: string): boolean; startIn(id: string, digest: string, cwd: string): boolean; noteRead(id: string, problem: string | undefined, contribution: string): void };
  engine: Pick<PluginEngine, 'read' | 'stop'>;
  /** What a panel with a server has started. Without it, none of those are given. */
  servers?: Pick<PluginServers, 'nowhere' | 'port' | 'runId' | 'saysNew' | 'start' | 'stop' | 'sweep'>;
  /** The accounts of yours their scripts can use. Without it, none is signed in to. */
  signIns?: Pick<PluginSignIns, 'keys' | 'of'>;
  /** What asks a site, once it may be: a test's own. */
  send?: SiteSend;
  log: Logger;
  /** What a live read changed shows in this folder's threads, or only in the one it names. */
  changed: (cwd: string, threadId?: string) => void;
  now?: () => number;
  platform?: NodeJS.Platform;
};

const patchOf = (p: ActivePluginUi) => `plugin:${p.id}`;
const itemId = (p: ActivePluginUi, c: PluginContribution) => `plugin.${p.id}.${c.id}`;
const baseOf = (p: ActivePluginUi, c: PluginContribution) => ({ id: itemId(p, c), title: c.title, patch: patchOf(p), ...(c.icon ? { icon: c.icon } : {}), ...(c.picture ? { iconFile: path.join(p.root, c.picture) } : {}), ...(c.note ? { note: c.note } : {}) });
const saysOf = (c: PluginContribution, had: Answer | undefined) => ({ ...(had?.badge ? { badge: had.badge } : {}), ...(c.kind === 'panel' && had?.summary ? { summary: had.summary } : {}) });
// A page something on this computer has to be up for.
const isThisComputers = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(?=[:/?#]|$)/i.test(url);
const beginId = (p: ActivePluginUi) => `plugin.${p.id}${BEGIN}`;
function waitsNote(p: ActivePluginUi, start: boolean): string {
  const runs = Object.keys(p.ui.run).length > 0;
  if (start) return `Press Start ${p.title} above the message box to fill this. It runs ${runs ? 'a command' : 'git'} in this project.`;
  return `${p.title} runs ${runs ? "a project's commands" : 'git in a project'}, so it needs a thread in a project's own folder.`;
}
const GONE = { ok: false, text: 'Did nothing: its plugin has just changed or been turned off.' };

const checkOf = (p: ActivePluginUi, c: PluginContribution, cwd: string): PluginCheck => ({ id: itemId(p, c), title: c.title, patch: patchOf(p), plugin: p.name, command: commandLine(c.run!), ...(c.edited ? { edited: c.edited } : {}), tell: c.tell!, cwd });
// How old an answer of something `live` gets before it's read again.
const often = (c: PluginContribution, had: Answer | undefined) => Math.max(LIVE_MIN_MS, c.read!.cacheMs, had?.error ? FAILED_MS : 0);
// Whether a kept answer's key, or a kept output's, is this plugin's here.
const isFor = (key: string, id: string, cwd: string) => key.startsWith(`${JSON.stringify([id, cwd]).slice(0, -1)},`);
function once<T>(had: Map<string, T>, key: string, get: () => T): T {
  if (!had.has(key)) had.set(key, get());
  return had.get(key)!;
}
const same = (a: PluginCheck | undefined, b: PluginCheck | undefined) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

export class PluginPanels {
  private readonly deps: PluginPanelsDeps;
  private answers = new Map<string, Answer>();
  private reading = new Map<string, Reading>();
  // Every read that's going, by whose, one a press has since overtaken too.
  private stops = new Map<AbortController, string>();
  private outputs = new Map<string, Output>();
  private running = new Map<string, Running>();
  private liveNow = 0;
  // The folders whose live reads are waiting for one of those to end.
  private held = new Set<string>();
  private buttons = new Map<string, { is: string; since: number }>();
  private readonly counts: PluginCounts;

  constructor(deps: PluginPanelsDeps) {
    this.deps = deps;
    this.counts = new PluginCounts(deps.log, () => this.now());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  // A panel's server is its checkout's, whichever folder of it a thread is in, or everyone's.
  private serverOf(p: ActivePluginUi, c: PluginContribution, cwd: string): ServerOf {
    return { plugin: p.id, panel: c.id, cwd: c.shared && this.deps.servers ? this.deps.servers.nowhere : repoTop(realpath(cwd)) };
  }

  /**
   * The folders a thread has plugins from: its own, then its projects'. One in
   * the repo it has a worktree of is the worktree's copy.
   */
  places(t: Pick<InThread, 'cwd' | 'folders'>): string[] {
    const others = (t.folders ?? []).filter((f) => path.isAbsolute(f) && isLocalPath(f)).map((folder) => ({ folder, projectId: '' }));
    return [t.cwd, ...projectRoots(t.cwd, others).map((r) => r.folder)];
  }

  // What plugins give the thread where they work: its own folder, else one of
  // its projects' folders: a thread about Bruce has Bruce's
  // panel wherever it works. Each once, from the first folder that has it.
  private here(t: Pick<InThread, 'cwd' | 'folders'>): Given[] {
    const active = this.deps.plugins.activeUi();
    if (!active.length) return [];
    const hasFiles = whereFinder();
    const can = new Map<string, boolean>();
    const has = new Map<string, boolean>();
    const places = this.places(t);
    const out: Given[] = [];
    for (const plugin of active) {
      const on = places.filter((cwd) => !plugin.only || projectHas([plugin.only], cwd));
      if (!on.length) continue;
      for (const c of plugin.ui.contributions) {
        // Those are in the thread list, or beside every thread (plugin-sections.ts, plugin-app-panels.ts).
        if (c.off || c.kind === 'section' || c.app || (c.platform && !c.platform.includes(this.platform))) continue;
        // A turn's changes are to the thread's own checkout.
        const works = (at: string) => (c.kind !== 'afterTurn' || at === t.cwd) && (!c.files || hasFiles(at, c.files));
        const needs = this.needsStart(plugin, c);
        // A check runs at the top of its checkout, whichever folder of it the thread is in.
        const runsAt = (at: string) => (c.kind === 'afterTurn' ? repoTop(realpath(at)) : at);
        const never = (at: string) => needs && !once(can, runsAt(at), () => this.deps.plugins.canStartIn(runsAt(at)));
        // A thread in your home folder that's about a project has it from there.
        const cwd = on.find((at) => works(at) && !never(at)) ?? on.find(works);
        if (cwd === undefined) continue;
        const waits = needs && !once(has, JSON.stringify([plugin.id, runsAt(cwd)]), () => this.deps.plugins.startedIn(plugin.id, runsAt(cwd)));
        out.push({ plugin, c, cwd, waits, never: never(cwd) });
      }
    }
    return out;
  }

  /** What the thread gets now. A live panel's badge and the rest are from its last read, and a new one starts when that's old. */
  forThread(t: PluginThread): { panels: Panel[]; actions: Action[]; live: boolean } {
    const panels: Panel[] = [];
    const fixed: Action[] = [];
    // After the rest, so that one coming or going moves none of those from
    // under a pointer.
    const comeAndGo: Action[] = [];
    let live = false;
    const here = this.here(t);
    for (const { plugin, c, cwd, waits: before } of here) {
      const at = { ...t, cwd };
      const base = baseOf(plugin, c);
      const place = cwd === t.cwd ? {} : { folder: cwd };
      let had: Answer | undefined;
      if (c.read) {
        // Nothing while it waits for Start, whatever it said before.
        had = before ? undefined : this.answers.get(this.key(plugin, c, at));
        if (c.read.live) {
          live = true;
          this.readByItself(plugin, c, at, had);
        }
        if (c.kind === 'button') {
          const there = this.there(plugin, c, at, had);
          this.noteButton(plugin, c, at, there);
          if (!there) continue;
        } else if (had && !had.show) continue;
      }
      const says = saysOf(c, had);
      if (c.kind === 'button') {
        if (!c.read) this.noteButton(plugin, c, at);
        const button = { ...base, ...place, ...says };
        const actions = c.read ? comeAndGo : fixed;
        if (c.prompt !== undefined) actions.push({ ...button, kind: 'prompt', prompt: c.prompt });
        else if (c.url !== undefined) actions.push({ ...button, kind: 'url', url: c.url });
        else if (c.run) actions.push({ ...button, kind: 'command', command: commandLine(c.run) });
      } else if (c.kind === 'afterTurn') {
        // Only the one the turn set off: not a newer version's, or one in
        // a checkout the thread has moved to since.
        const waits = t.waiting?.get(base.id);
        if (!waits || !same(waits, this.check(t, base.id))) continue;
        this.noteButton(plugin, c, at);
        fixed.push({ ...base, note: c.note ?? "Checks the agent's last changes. It's waiting for you to press it.", kind: 'command', command: commandLine(c.run!) });
      } else if (c.server) {
        if (!this.deps.servers) continue;
        const page = this.page(plugin, c, at, had);
        const up = page !== undefined;
        if (up && c.countAt !== undefined) {
          live = true;
          Object.assign(page, this.count(plugin, c, at));
        }
        this.noteButton(plugin, c, at);
        this.noteSwap(plugin, c, cwd, up);
        if (page) panels.push(page);
        comeAndGo.push({ ...base, ...place, id: `${base.id}:${up ? 'stop' : 'start'}`, title: `${up ? 'Stop' : 'Start'} ${c.title}`, icon: up ? 'stop.circle' : (c.icon ?? 'play'), kind: 'command', command: serverLine(c.run!) });
      } else if (c.url !== undefined) {
        const page = this.page(plugin, c, at, had);
        if (page) panels.push(page);
      } else if (c.read) {
        panels.push({ ...base, kind: 'list', ...says });
      }
    }
    for (const { plugin, cwd } of this.begins(t, here)) {
      this.noteBegin(plugin, t, cwd);
      comeAndGo.push({ id: beginId(plugin), title: `Start ${plugin.title}`, patch: patchOf(plugin), icon: 'play', note: `Lets ${plugin.title} run this by itself in this project`, ...(cwd === t.cwd ? {} : { folder: cwd }), kind: 'command', command: this.byItselfLine(plugin) });
    }
    return { panels, actions: [...fixed, ...comeAndGo], live };
  }

  // A web page panel as it is now: not there while its port isn't known, which
  // for one with a server is while that isn't up.
  private page(plugin: ActivePluginUi, c: PluginContribution, t: Pick<InThread, 'id' | 'cwd'>, had: Answer | undefined): Panel | undefined {
    const url = c.url!.replaceAll('{threadId}', encodeURIComponent(t.id));
    const panel = { ...baseOf(plugin, c), kind: 'url' as const, ...saysOf(c, had) };
    if (!portIsRead(url)) return { ...panel, url };
    const port = c.server ? this.deps.servers?.port(this.serverOf(plugin, c, t.cwd), c.run!) : had?.port;
    return port === undefined ? undefined : { ...panel, url: url.replace('{port}', String(port)) };
  }

  // What a panel's own server says its count is. It was started by a press and
  // the page asks it things too, so it's asked whatever access the thread has.
  private count(plugin: ActivePluginUi, c: PluginContribution, t: PluginThread): Pick<PanelAnswer, 'badge' | 'summary'> {
    const at = c.countAt!.replaceAll('{threadId}', encodeURIComponent(t.id));
    const of = this.serverOf(plugin, c, t.cwd);
    // What one run of it said is no part of the next's.
    const run = this.deps.servers?.runId(of, c.run!);
    const address = () => {
      if (t.still?.() === false || this.deps.servers?.runId(of, c.run!) !== run || !this.deps.plugins.stillOn(plugin.id, plugin.digest, t.cwd)) return undefined;
      const port = this.deps.servers?.port(of, c.run!);
      return port === undefined ? undefined : countAddress(c.url!, at).replace('{port}', String(port));
    };
    const server = JSON.stringify([plugin.id, plugin.digest, c.id, of.cwd, run]);
    return this.counts.get({ key: JSON.stringify([server, at]), server, address, changed: () => (c.countAt!.includes('{threadId}') ? this.deps.changed(t.cwd, t.id) : this.deps.servers?.saysNew(of)), read: (v) => readAnswer({ ...answerOf(v), items: [] }, [], undefined) }, t.live);
  }

  /** The panels a folder's threads have from plugins, for a panel button to name one: whatever they show just now. */
  panelsIn(cwd: string): Pick<Panel, 'id' | 'title' | 'kind'>[] {
    return this.here({ cwd }).filter(({ c }) => c.kind === 'panel').map(({ plugin, c }) => ({ id: itemId(plugin, c), title: c.title, kind: c.url === undefined ? 'list' : 'url' }));
  }

  /**
   * A folder's web panel, for a thread somewhere else (a panel button). What it
   * reads runs in that folder by the same rules as in a thread there, for this
   * thread's access. Its page is told of no thread, as this one isn't the
   * folder's. `pressed`: it's read again before it's shown, which is what
   * starts the server of a page that has its own.
   */
  async lend(to: PluginThread, cwd: string, panelId: string, pressed: boolean): Promise<Panel | undefined> {
    const t = { ...to, id: '', cwd, folders: [] };
    const found = this.find(t, panelId);
    if (!found || found.c.kind !== 'panel' || found.c.url === undefined) return undefined;
    const { plugin, c } = found;
    if (found.waits && isThisComputers(c.url!)) return undefined;
    const itself = this.byItself(plugin, c, t);
    if (c.read && pressed && itself()) {
      this.pressed(patchOf(plugin), cwd);
      await this.read(plugin, c, t, itself);
    }
    const had = c.read && !found.waits ? this.answers.get(this.key(plugin, c, t)) : undefined;
    if (c.read) this.readByItself(plugin, c, t, had);
    return had && !had.show ? undefined : this.page(plugin, c, t, had);
  }

  /** Why a folder's panel isn't there for a panel button, when there's something to do about it. */
  whyNotLent(cwd: string, panelId: string): string | undefined {
    const found = this.find({ id: '', cwd, title: '', projects: [] }, panelId);
    if (!found?.waits) return undefined;
    return found.never ? waitsNote(found.plugin, false) : `Press Start ${found.plugin.title} in a thread in ${path.basename(cwd)} first. It runs a command in that project.`;
  }

  private get platform(): NodeJS.Platform {
    return this.deps.platform ?? process.platform;
  }

  // What a plugin's Start lets it run by itself, whole: what it reads with, and those checks.
  private byItselfLine(p: ActivePluginUi): string {
    return runsByItself(p.ui, this.platform).join(' ; ') || 'git, only to read';
  }

  // Whether something runs with no press of yours, so waits for Start (plugin-ui.ts waitsForStart).
  private needsStart(plugin: ActivePluginUi, c: PluginContribution): boolean {
    return c.read ? readsWait(plugin.ui, this.platform) : checkWaits(c, this.platform);
  }

  // Whether a read is still waiting for that here, asked as it's about to run something.
  private waits(plugin: ActivePluginUi, c: PluginContribution, cwd: string): boolean {
    return this.needsStart(plugin, c) && !this.deps.plugins.startedIn(plugin.id, cwd);
  }

  // The plugins with something that waits for Start, once each for where it
  // is. Below Full access only what Start would change there counts: a panel
  // you open, or git.
  private begins(t: Pick<PluginThread, 'full'>, here: Given[]): { plugin: ActivePluginUi; cwd: string }[] {
    const full = t.full();
    const out = new Map<string, { plugin: ActivePluginUi; cwd: string }>();
    for (const { plugin, c, cwd, waits, never } of here) {
      const changes = full || (c.read && (!Object.keys(plugin.ui.run).length || (c.kind === 'panel' && c.url === undefined)));
      if (waits && !never && changes && !out.has(plugin.id)) out.set(plugin.id, { plugin, cwd });
    }
    return [...out.values()];
  }

  // Since when a plugin's Start has been for this in this thread: one press
  // starts the project for good, and a thread can move to another as you press.
  private noteBegin(p: ActivePluginUi, t: Pick<InThread, 'id'>, cwd: string): number {
    return Math.max(this.note(JSON.stringify([beginId(p), cwd]), this.byItselfLine(p)), this.note(JSON.stringify([beginId(p), 'thread', t.id]), cwd));
  }

  // Whether its scripts may be read here with nobody having opened anything,
  // asked again as each goes on: an agent that asks first may have written
  // the files its commands run, so in its thread only you opening the panel
  // runs one.
  private byItself(plugin: ActivePluginUi, c: PluginContribution, t: Pick<PluginThread, 'cwd' | 'full'>): () => boolean {
    return () => (t.full() || !readsWait(plugin.ui, this.platform)) && !this.waits(plugin, c, t.cwd);
  }

  // Starts a read of something `live`, if what it said last is old.
  private readByItself(plugin: ActivePluginUi, c: PluginContribution, t: PluginThread, had: Answer | undefined): void {
    const itself = this.byItself(plugin, c, t);
    if (!t.live || (had && this.now() - had.at < often(c, had)) || this.reading.has(this.key(plugin, c, t)) || !itself()) return;
    if (this.liveNow >= LIVE_AT_ONCE) return void this.held.add(t.cwd);
    this.liveNow++;
    this.read(plugin, c, t, itself).finally(() => this.liveNow--).then((a) => {
      const shows = (x?: Answer) => JSON.stringify([x?.badge, x?.summary, x?.port, c.kind === 'button' ? this.shown(x) : (x?.show ?? true)]);
      // One that had to wait starts now, not when its thread is next looked at.
      const next = this.held.values().next().value;
      if (next !== undefined) this.held.delete(next);
      if (a.at === OVERTAKEN || shows(a) !== shows(had) || next === t.cwd) this.deps.changed(t.cwd);
      if (next !== undefined && next !== t.cwd) this.deps.changed(next);
    }).catch((e) => this.deps.log.warn('a live read of a plugin went wrong', { plugin: plugin.id, error: String(e) }));
  }

  /** Whether a button that depends on an answer is there by this one. */
  private shown(had: Answer | undefined): boolean {
    return had !== undefined && had.show && had.error === undefined;
  }

  // A button that depends on an answer isn't there without one, nor by an old
  // one nothing here will bring up to date.
  private there(plugin: ActivePluginUi, c: PluginContribution, t: PluginThread, had: Answer | undefined): boolean {
    return this.shown(had) && (this.now() - had!.at < often(c, had) || (t.live && this.byItself(plugin, c, t)()));
  }

  // `there`: whether one that comes and goes is there. As it comes, a press
  // may have meant what was in its place.
  // Since when a button has been what it is here, for this thread.
  private noteButton(p: ActivePluginUi, c: PluginContribution, t: InThread, there = true): number {
    // One that comes and goes can be there in one thread and not in another beside it.
    const id = JSON.stringify([itemId(p, c), t.cwd, ...(c.read ? [t.id] : [])]);
    const does = JSON.stringify([c.kind, c.title, c.prompt, c.url, c.run, c.server, c.shared, c.tell, there]);
    // The thread can come to have it from another of its folders too.
    return Math.max(this.note(id, does), this.note(JSON.stringify([itemId(p, c), t.id]), t.cwd));
  }

  private note(id: string, is: string): number {
    let had = this.buttons.get(id);
    if (had?.is !== is) this.buttons.set(id, (had = { is, since: had ? this.now() : -Infinity }));
    return had.since;
  }

  /**
   * The checks a turn's edits set off (`edited`, whole or from the thread's
   * folder). They run at the top of its checkout, which is where their
   * patterns are from.
   */
  checksAfter(t: InThread, edited: Iterable<string>): PluginCheck[] {
    const here = this.here(t).filter(({ c }) => c.kind === 'afterTurn');
    if (!here.length) return [];
    const cwd = repoTop(realpath(t.cwd));
    // Out of time, the rest count as changed: a check runs that needn't have,
    // rather than a plugin's patterns or a huge turn holding the runner up.
    // Not with none found here, as a check is on in projects no agent's been in.
    const until = performance.now() + MATCH_MS;
    const late = () => performance.now() > until;
    const files: string[] = [];
    for (const e of edited) {
      if (late()) break;
      const rel = path.relative(cwd, realpath(path.resolve(t.cwd, e)));
      if (rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) files.push(rel.split(path.sep).join('/'));
    }
    const changed = (globs: string[]) => (late() && files.length > 0) || files.some((f) => globs.some((g) => late() || pathMatch(g, f)));
    return here.filter(({ plugin, c }) => !this.ownFile(plugin, c.run!, cwd) && (!c.edited || changed(c.edited))).map(({ plugin, c }) => checkOf(plugin, c, cwd));
  }

  /** Whether a check still is what it was, just before it runs. */
  stands(t: InThread, check: PluginCheck): boolean {
    return same(this.check(t, check.id), check);
  }

  /** The check with this id, if the thread has it and it names none of the plugin's own files. */
  check(t: InThread, id: string): PluginCheck | undefined {
    const found = this.find(t, id);
    if (found?.c.kind !== 'afterTurn') return undefined;
    const cwd = repoTop(realpath(t.cwd));
    return this.ownFile(found.plugin, found.c.run!, cwd) ? undefined : checkOf(found.plugin, found.c, cwd);
  }

  private find(t: InThread, id: string): Given | undefined {
    return this.here(t).find(({ plugin, c }) => itemId(plugin, c) === id);
  }

  // When a panel's Start last turned into Stop, or back.
  private noteSwap(p: ActivePluginUi, c: PluginContribution, cwd: string, up: boolean): number {
    return this.note(JSON.stringify([itemId(p, c), cwd, 'up']), String(up));
  }

  /** Whether it's a plugin's Start, which every thread hears of by itself. */
  starts(actionId: string): boolean {
    return actionId.endsWith(BEGIN);
  }

  private findBegin(t: PluginThread, actionId: string): { plugin: ActivePluginUi; cwd: string } | undefined {
    return this.starts(actionId) ? this.begins(t, this.here(t)).find((x) => beginId(x.plugin) === actionId) : undefined;
  }

  // The panel whose server a Start or Stop button is for.
  private findServer(t: InThread, actionId: string): (Given & { stops: boolean }) | undefined {
    const [, id, does] = SERVER_PRESS.exec(actionId) ?? [];
    const found = id === undefined || !this.deps.servers ? undefined : this.find(t, id);
    return found?.c.server ? { ...found, stops: does === 'stop' } : undefined;
  }

  /** Whether a Start or Stop button is for a server that's in no project. */
  isShared(t: InThread, actionId: string): boolean {
    return this.findServer(t, actionId)?.c.shared === true;
  }

  /** What pressing a Start or Stop of Threadbear's own does, once `gives` has said it still stands. Nothing for any other button. */
  press(t: PluginThread, actionId: string): (() => Promise<CommandOutcome>) | undefined {
    if (this.starts(actionId)) {
      const found = this.findBegin(t, actionId);
      const { id, digest } = found?.plugin ?? {};
      return async () => ({ ...(found && this.deps.plugins.startIn(id!, digest!, found.cwd) ? { ok: true, text: '' } : GONE), truncated: false, durationMs: 0 });
    }
    if (!SERVER_PRESS.test(actionId)) return undefined;
    const found = this.findServer(t, actionId);
    // Gone since `gives` looked. Never as a plain command, which a Stop's words are too.
    if (!found) return async () => ({ ...GONE, truncated: false, durationMs: 0 });
    const of = this.serverOf(found.plugin, found.c, found.cwd);
    return async () => {
      // A double click's second, which lands on what its first turned the button into.
      const swapped = this.noteSwap(found.plugin, found.c, found.cwd, this.deps.servers!.port(of, found.c.run!) !== undefined);
      if (this.now() - swapped < JUST_SWAPPED_MS) return { ok: true, text: 'A second click of the press before it, so it did nothing.', truncated: false, durationMs: 0 };
      // Asked again just before it runs, with its port in the words, and where it runs.
      const may = (said: string[]) => this.deps.plugins.stillOn(found.plugin.id, found.plugin.digest, found.cwd) && !this.ownFile(found.plugin, said, of.cwd);
      if (!found.stops) return this.deps.servers!.start(of, found.c.run!, may);
      const at = Date.now();
      await this.deps.servers!.stop(of);
      return { ok: true, text: '', truncated: false, durationMs: Date.now() - at };
    };
  }

  /** Whether any of these threads has a panel this server is still what's behind: with none, it's ended. */
  wantsServer(threads: Iterable<InThread>, of: RunningServer): boolean {
    const is = ({ plugin, c, cwd }: Given) => c.server && plugin.id === of.plugin && c.id === of.panel && this.serverOf(plugin, c, cwd).cwd === of.cwd && JSON.stringify(c.run) === JSON.stringify(of.words);
    for (const t of threads) if (this.here(t).some(is)) return true;
    return false;
  }

  /** Whether a thread may show a server that runs here: one of its checkouts', or a shared one, which any may have had till its branch changed. */
  hasServerIn(t: InThread, top: string): boolean {
    if (top === this.deps.servers?.nowhere) return true;
    return this.places(t).some((at) => repoTop(realpath(at)) === top);
  }

  /** Whether a plugin that's on still starts this server, with these words, for a checkout or for everyone as it was. */
  startsServer(of: RunningServer): boolean {
    return this.deps.plugins.activeUi().some((p) => p.id === of.plugin && p.ui.contributions.some((c) => c.server && c.id === of.panel && Boolean(c.shared) === (of.cwd === this.deps.servers?.nowhere) && JSON.stringify(c.run) === JSON.stringify(of.words)));
  }

  /** Ends the servers in a folder that's about to be cleaned up. Another thread there can press Start again. */
  async endServersIn(folder: string): Promise<void> {
    const top = realpath(folder);
    await this.deps.servers?.sweep((of) => !isInside(of.cwd, top));
  }

  has(panelId: string): boolean {
    return panelId.startsWith('plugin.');
  }

  /** Whether a check may run after a turn by itself: one that waits for no file to change waits for Start. */
  checksItself(check: PluginCheck): boolean {
    return check.edited !== undefined || this.deps.plugins.startedIn(check.patch.slice('plugin:'.length), check.cwd);
  }

  /** Whether opening this panel can run a command, or ask a site something as you. */
  runsCommands(t: InThread, panelId: string): boolean {
    const found = this.find(t, panelId);
    return Boolean(found?.c.read && found.c.url === undefined && (readsWait(found.plugin.ui, this.platform) || sitesOf(found.plugin.ui).size));
  }

  /** Whether an action it gave still stands, as its thread's list can be some seconds old when it's pressed. */
  gives(t: PluginThread, action: Action): boolean {
    const begin = this.findBegin(t, action.id);
    if (begin) return (action.folder ?? t.cwd) === begin.cwd && action.command === this.byItselfLine(begin.plugin) && this.now() - this.noteBegin(begin.plugin, t, begin.cwd) >= JUST_CHANGED_MS;
    const server = this.findServer(t, action.id);
    if (server) {
      const { plugin, c, cwd, stops } = server;
      if ((action.folder ?? t.cwd) !== cwd || serverLine(c.run!) !== action.command || (!stops && this.ownFile(plugin, c.run!, this.serverOf(plugin, c, cwd).cwd))) return false;
      // Whether it's up doesn't matter: starting one that is, or stopping one that isn't, does nothing.
      return this.now() - this.noteButton(plugin, c, { ...t, cwd }) >= JUST_CHANGED_MS;
    }
    const found = this.find(t, action.id);
    // A server's words are only ever run by its Start, never as a plain command.
    if (!found || found.c.server || (action.folder ?? t.cwd) !== found.cwd) return false;
    const { plugin, c, cwd, waits } = found;
    const at = { ...t, cwd };
    const there = !c.read || this.there(plugin, c, at, waits ? undefined : this.answers.get(this.key(plugin, c, at)));
    if (this.now() - this.noteButton(plugin, c, at, there) < JUST_CHANGED_MS || !there) return false;
    if (c.kind === 'afterTurn') return same(t.waiting?.get(action.id), this.check(t, action.id));
    if (action.kind === 'command') return c.run !== undefined && commandLine(c.run) === action.command && !this.ownFile(plugin, c.run, cwd);
    return action.kind === 'prompt' ? c.prompt === action.prompt : c.url === action.url;
  }

  /** A panel opened: its rows, read now unless there's a fresh answer. */
  async render(from: InThread, panelId: string): Promise<PanelRender | undefined> {
    const found = this.find(from, panelId);
    if (!found?.c.read || found.c.kind !== 'panel' || found.c.url !== undefined) return undefined;
    const t = { ...from, cwd: found.cwd };
    // It's shown as you go from thread to thread, so that's no word from you about this project.
    if (found.waits) return { note: waitsNote(found.plugin, !found.never) };
    const had = this.answers.get(this.key(found.plugin, found.c, t));
    const fresh = had && !had.error && this.now() - had.at < found.c.read.cacheMs;
    const a = fresh ? { ...had, items: had.items.map(stillThere) } : await this.read(found.plugin, found.c, t);
    // Turned off, or changed, while it was being read.
    if (!this.deps.plugins.stillOn(found.plugin.id, found.plugin.digest, t.cwd)) return { note: 'This plugin was turned off or updated. Open the panel again.' };
    // Signed in or out, or a command of its pressed, while it was read.
    if (!fresh && a.at === OVERTAKEN) return this.render(from, panelId);
    const signIn = this.deps.signIns?.of(found.plugin).filter((s) => a.signIn?.includes(s.name));
    const wants = signIn?.length ? { signIn } : {};
    if (a.error) return { note: a.signIn ? 'Sign in to fill this.' : `Couldn't fill this panel: ${a.error}`, ...wants };
    return { items: a.items, ...(a.items.length ? {} : { note: 'Nothing to show just now.' }), ...wants };
  }

  /** You signed in to something of this plugin's, or out of it: what it read before, or is reading, was somebody else's to see. */
  accountChanged(id: string): void {
    const cwds = new Set<string>();
    for (const kept of [this.answers, this.reading]) {
      for (const k of kept.keys()) {
        const [of, cwd, , panel] = JSON.parse(k) as [string, string, string, string];
        if (of !== id) continue;
        cwds.add(cwd);
        kept.delete(k);
        this.deps.plugins.noteRead(id, undefined, panel);
      }
    }
    for (const [stop, of] of this.stops) if (of === id) stop.abort();
    for (const cwd of cwds) this.deps.changed(cwd);
  }

  /** A command of this plugin's was pressed here: what it said before may not hold, so it's read again. */
  pressed(patch: string, cwd: string): void {
    const id = patch.slice('plugin:'.length);
    for (const k of this.outputs.keys()) if (isFor(k, id, cwd)) this.outputs.delete(k);
    // Kept to be shown until then.
    for (const [k, a] of this.answers) if (isFor(k, id, cwd)) this.answers.set(k, { ...a, at: OVERTAKEN });
    // And what's going since before the press may have looked before it: the
    // next to ask starts another.
    for (const k of this.reading.keys()) if (isFor(k, id, cwd)) this.reading.delete(k);
    for (const k of this.running.keys()) if (isFor(k, id, cwd)) this.running.delete(k);
  }

  // One answer per version, panel and folder, and per thread only for a
  // script that's told something about the thread.
  private key(p: ActivePluginUi, c: PluginContribution, t: InThread): string {
    return JSON.stringify([p.id, t.cwd, p.digest, c.id, ...(p.ui.thread.length ? [t.id, t.title, t.projects] : [])]);
  }

  // `itself`: it's read with nobody having opened it, for as long as that says
  // it may be.
  private read(p: ActivePluginUi, c: PluginContribution, t: InThread, itself?: () => boolean): Promise<Answer> {
    const key = this.key(p, c, t);
    const going = this.reading.get(key);
    if (going) {
      if (!itself) going.opened = true;
      return going.answer;
    }
    const stop = new AbortController();
    this.stops.set(stop, p.id);
    const reading = { opened: !itself } as Reading;
    const still = () => !stop.signal.aborted && this.deps.plugins.stillOn(p.id, p.digest, t.cwd) && !this.waits(p, c, t.cwd) && (reading.opened || itself!());
    reading.answer = this.readNow(p, c, t, still, stop.signal).then((a) => {
      if (this.reading.get(key) !== reading) return { ...a, at: OVERTAKEN };
      this.reading.delete(key);
      // Turned off meanwhile, or its thread asks first now: that isn't a read that failed.
      if (!still()) return a;
      this.answers.delete(key);
      this.answers.set(key, a);
      for (const k of this.answers.keys()) {
        if (this.answers.size <= ANSWERS_KEPT) break;
        this.answers.delete(k);
      }
      this.deps.plugins.noteRead(p.id, a.error === undefined ? undefined : c.kind === 'button' ? `“${c.title}” isn't there, as what it goes by couldn't be read.` : `“${c.title}” couldn't be read. Open it to see why.`, c.id);
      return a;
    }).finally(() => this.stops.delete(stop));
    this.reading.set(key, reading);
    return reading.answer;
  }

  private async readNow(p: ActivePluginUi, c: PluginContribution, t: InThread, still: () => boolean, stop: AbortSignal): Promise<Answer> {
    let oldest = Infinity;
    const wanted = new Set<string>();
    // Once for the whole read, which is one account's all through.
    const keys = this.deps.signIns?.keys(p, wanted);
    const signIn = () => (wanted.size ? { signIn: [...wanted] } : {});
    try {
      const script = p.scripts.get(c.read!.script);
      if (script === undefined) throw new PluginReadError('its script is missing');
      const thread: Record<string, unknown> = {};
      if (p.ui.thread.includes('title')) thread.title = t.title;
      if (p.ui.thread.includes('projects')) thread.projects = t.projects;
      const { value } = await this.deps.engine.read({
        owner: `${p.id}@${p.digest}`,
        script,
        ctx: { panel: c.id, thread, features: PLUGIN_FEATURES },
        still,
        stop,
        host: async (kind, arg, signal) => {
          const got = await this.answer(p, t.cwd, kind, arg, { signal, still, maxAge: c.read!.cacheMs, used: (at) => (oldest = Math.min(oldest, at)), keys });
          // Turned off while that ran: what it found isn't the script's to have.
          if (!still()) throw new Error('it was turned off');
          return got;
        },
      });
      const answer = await readAnswer(value, p.ui.links, t.cwd);
      // As old as what it was made from, or one read just before this would
      // have shown for up to twice as long as it said.
      return { at: Math.min(this.now(), oldest), ...answer, ...signIn() };
    } catch (e) {
      const error = shownLine((e as Error)?.message, 300) ?? 'it failed';
      // Not why: that can be anybody's words.
      if (still()) this.deps.log.info('a plugin panel could not be read', { plugin: p.id, panel: c.id });
      return { at: this.now(), items: [], show: true, error, ...signIn() };
    }
  }

  /**
   * The gate: what a script asks for in a project is looked up in the list you
   * allowed, here and now, never taken from what it says. A panel that's in no
   * thread asks here too (plugin-app-panels.ts), so what a command printed is shared.
   */
  async answer(p: ActivePluginUi, cwd: string, kind: EngineAsk, arg: string, o: { signal: AbortSignal; still: () => boolean; maxAge: number; used: (at: number) => void; keys?: SiteKeys }): Promise<unknown> {
    const { signal } = o;
    if (!o.still()) throw new Error('it was turned off');
    if (kind === 'git') {
      if (!p.ui.git) throw new Error("reading git isn't in its reach");
      return gitAnswer(arg, { cwd, signal });
    }
    if (kind === 'fetch') return siteAnswer(p.ui, arg, { keys: o.keys, signal, still: o.still, send: this.deps.send });
    const words = Object.hasOwn(p.ui.run, arg) ? p.ui.run[arg] : undefined;
    if (!words) throw new Error(`"${shownLine(arg, 40) ?? ''}" isn't a command in its reach`);
    const own = this.ownFile(p, words, cwd);
    if (own) throw new Error(`it runs ${own}, one of the plugin's own files`);
    // By version too: what one was allowed is no part of what another was.
    const { at, out } = await this.output(JSON.stringify([p.id, cwd, p.digest, arg]), words, cwd, o.maxAge, signal);
    o.used(at);
    return out;
  }

  // What a command printed, up to `maxAge` ago: an App Store panel, its badge
  // and the button for releasing it ask Apple once between them.
  private async output(key: string, words: string[], cwd: string, maxAge: number, signal: AbortSignal): Promise<Output> {
    if (signal.aborted) throw new Error('stopped');
    const had = this.outputs.get(key);
    if (had && this.now() - had.at < maxAge) return had;
    const going = this.running.get(key) ?? this.start(key, words, cwd);
    going.waiting++;
    let left: (() => void) | undefined;
    try {
      return await Promise.race([
        going.output,
        new Promise<never>((_, reject) => {
          left = () => reject(new Error('stopped'));
          signal.addEventListener('abort', left, { once: true });
        }),
      ]);
    } finally {
      if (left) signal.removeEventListener('abort', left);
      if (--going.waiting === 0) {
        if (this.running.get(key) === going) this.running.delete(key);
        going.stop.abort();
      }
    }
  }

  private start(key: string, words: string[], cwd: string): Running {
    const stop = new AbortController();
    const output = runWords(words, { cwd, signal: stop.signal }).finally(() => {
      going.current = this.running.get(key) === going;
      if (going.current) this.running.delete(key);
    }).then((out) => {
      const at = this.now();
      // Not one a press has overtaken.
      if (!going.current) return { at, out };
      this.outputs.delete(key);
      if (out.length <= OUTPUT_CHARS_KEPT / 4) this.outputs.set(key, { at, out });
      const size = ([k, o]: [string, Output]) => k.length + o.out.length;
      let kept = [...this.outputs].reduce((n, o) => n + size(o), 0);
      for (const o of this.outputs) {
        if (kept <= OUTPUT_CHARS_KEPT) break;
        this.outputs.delete(o[0]);
        kept -= size(o);
      }
      return { at, out };
    });
    // Everyone waiting hears of it; with nobody left it was stopped.
    output.catch(() => {});
    const going: Running = { output, stop, waiting: 0, current: true };
    this.running.set(key, going);
    return going;
  }

  // From here too, not only from where the plugin was added: a worktree has
  // the plugin's folder at a path of its own.
  private ownFile(p: ActivePluginUi, words: string[], cwd: string): string | undefined {
    const top = repoTop(realpath(cwd));
    const from = repoTop(realpath(p.dir));
    const rel = path.relative(from, realpath(p.dir));
    // One that's a whole repo is the top of that repo's worktrees, and nothing to another project.
    const there = rel ? !rel.startsWith('..') : mainProject(top) === mainProject(from);
    return namesOwnFile(words, cwd, [p.dir, ...p.kept, ...(there ? [path.join(top, rel)] : [])]);
  }
}

// As the disk spells it, links and capitals followed: nothing if it isn't there.
function trueName(file: string): string | undefined {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return undefined;
  }
}

// A row kept from before: a folder on the way to its file could be a link out by now.
export function stillThere(item: PanelItem): PanelItem {
  if (item.path === undefined || trueName(item.path) === item.path) return item;
  const { path: _gone, ...rest } = item;
  return rest;
}

/** A script's answer as it came, once it's the right shape. */
export function answerOf(value: unknown): Record<string, unknown> & { items: unknown[] } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new PluginReadError("its answer isn't an object with items");
  const v = value as Record<string, unknown>;
  if (v.items !== undefined && !Array.isArray(v.items)) throw new PluginReadError("its items aren't a list");
  return { ...v, items: (v.items as unknown[] | undefined) ?? [] };
}

/** One row of it, each part one clean line, and the file it names as it said it. */
export function rowOf(raw: unknown, links: string[]): { item: PanelItem; file?: string } | undefined {
  const read = panelItem(raw);
  if (!read) return undefined;
  const { url, path: file, icon, ...rest } = read;
  const item: PanelItem = { ...rest, title: shownLine(rest.title, 300) ?? '' };
  if (!item.title) return undefined;
  for (const [k, max] of [['detail', 2000], ['section', 80], ['trailing', 24]] as const) {
    const s = shownLine(item[k], max);
    if (s) item[k] = s;
    else delete item[k];
  }
  if (icon && /^[a-z0-9][a-z0-9.]{0,79}$/i.test(icon)) item.icon = icon;
  const page = url && allowedLink(url, links);
  if (page) item.url = page;
  return { item, ...(file ? { file } : {}) };
}

/** A script's answer, held to what a panel can have: every part of it is a stranger's. `cwd`: the project's folder. With none a row has no file. */
export async function readAnswer(value: unknown, links: string[], cwd: string | undefined): Promise<PanelAnswer> {
  const v = answerOf(value);
  let folders: string[] | undefined;
  const items: PanelItem[] = [];
  for (const raw of v.items.slice(0, ITEMS_KEPT)) {
    const row = rowOf(raw, links);
    if (!row) continue;
    const { item, file } = row;
    // One that isn't whole is from the folder its commands run in, as they print them.
    const at = file && cwd !== undefined ? path.resolve(cwd, file) : undefined;
    // On Windows only looking at a network path sends that computer your login.
    if (at && cwd !== undefined && isLocalPath(at)) {
      if (!folders) {
        const listed = await untrustedGit(cwd, ['worktree', 'list', '--porcelain'], { timeoutMs: 10_000 });
        folders = [repoTop(realpath(cwd)), ...repoCheckouts(cwd, listed.stdout).map((c) => c.path)].flatMap((f) => trueName(f) ?? []);
      }
      // One that's there: a link to nothing yet, or to what can't be read,
      // can't be told to stay inside.
      const real = trueName(at);
      if (real && shownLine(real, 4096) === real && folders.some((f) => isInside(real, f))) item.path = real;
    }
    items.push(item);
  }
  const badge = badgeCount(v.badge);
  const summary = summaryText(v.summary)?.split('\n').map((l) => shownLine(l, 120)).filter(Boolean).join('\n');
  return { items, ...(badge ? { badge } : {}), ...(summary ? { summary } : {}), ...(isPort(v.port) ? { port: v.port } : {}), show: v.show !== false };
}

// None of the ones a computer keeps for itself.
const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1024 && v <= 65535;

/** The link as it may be opened, or nothing: https to an allowed host, http to one allowed as "http://…", or either to this computer if "localhost" is. */
export function allowedLink(url: string, links: string[]): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.username || u.password) return undefined;
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (local) return (u.protocol === 'http:' || u.protocol === 'https:') && links.includes('localhost') ? u.href : undefined;
  if (u.protocol === 'http:') return links.includes(u.origin) ? u.href : undefined;
  return u.protocol === 'https:' && !u.port && links.includes(u.hostname.toLowerCase()) ? u.href : undefined;
}
