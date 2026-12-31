// What a thread's folder and its plugins give it (patches.ts, plugin-panels.ts), trusting its worktree.json and Claude Code settings, running actions and plugins' checks, and rendering panels.
// Part of the Runner (runner.ts), split out on 4 Nov 2026 as a plain move so a
// fork's change to one area doesn't clash with another's. Each method's `this`
// is the Runner; runner.ts puts them on its prototype.
import type { Runner } from '../runner.ts';
import type { RunnerPart } from './part.ts';
import { convexFolderFor, type ConvexKey, type ConvexDeployments, type ConvexLogin } from '../convex-keys.ts';
import type { Action, EventBody, Panel } from '../protocol.ts';
import { borrowedPanelId } from './buttons.ts';
import { ErrorCode, RpcError } from '../protocol.ts';
import { threadEnv } from '../restart.ts';
import { paths } from '../config.ts';
import { isDirectory } from '../fsutil.ts';
import { inProtectedOutside, offDataVolume } from '../secrets-guard.ts';
import { checkReach, commandFiles, type ClaudeVerdict } from '../patch-trust.ts';
import type { AgentWrite } from '../adapters/types.ts';
import { CLAUDE_PATCH_ID, claudeCommands, claudeOptions, settingsCommands, settingsNamedPaths, type ClaudeOptions } from '../claude-trust.ts';
import { canonicalPath, inPatchFolder, runsAsCodeByName, type CodeWrite } from '../code-writes.ts';
import type { PatchInfo } from '../protocol.ts';
import { plainLine, waitingWhy } from '../patch-changes.ts';
import { isInside, EMPTY_PATCH_SET, projectRoots, loadPatchSet, projectPanels, renderPanel, runCommand, type CommandOutcome, type PanelRender, type PatchSet, type ProjectFolder, worktreePatchFiles } from '../patches.ts';
import { realpath, repoTop } from '../module-scan.ts';
import { trustBoundEnv } from '../script-trust.ts';
import { plainShell } from '../system-tools.ts';
import type { RunningServer } from '../plugin-servers.ts';
import { clicksOnly } from '../platform.ts';
import { folderHolding, parseWorktreeJson, readWorktreeJsonBytes } from '../worktree-json.ts';
import type { PluginCheck, PluginThread } from '../plugin-panels.ts';
import fs from '../trusted-fs.ts';
import os from 'node:os';
import path from 'node:path';
import type { ThreadState, Turn } from '../runner.ts';
import type { ThreadRecord } from '../store.ts';
import { FOLDER_CACHE_MS, HOOK_TELL_CHARS, HOOK_TELL_LIMIT, LIVE_POLL_MS, PATCHES_TTL_MS } from './timings.ts';
import { runningSession } from '../cli-session.ts';
import { safeStart } from '../safe-cut.ts';

// A plugin's check after a turn. `problem` is asked just before it runs: why it
// mustn't (empty: nothing to say).
type AfterTurn = PluginCheck & {
  problem: () => string | undefined;
  how: () => { command: string; env: NodeJS.ProcessEnv; shell: string[] | undefined };
};

// The files in a Claude login's folder that hold its user settings.
const LOGIN_SETTINGS = /^(settings(\..*)?\.json|\.claude\.json)$/i;

// Credentials a note could carry: a URL's user and password, `key=value`
// for a word like token, and long runs that look like a key.
function redact(text: string): string {
  return text
    .replace(/:\/\/[^\s/@]*@/g, '://...@')
    .replace(/((?:token|key|secret|pass|auth)[\w-]*=)[^\s&`'"]+/gi, '$1...')
    .replace(/(?<![\w/.-])[A-Za-z0-9_+-]{32,}(?![\w/.-])/g, '...');
}

// A command shown in a note: its first words, with what could be a secret left out.
function commandShown(command: string): string {
  const words = command
    // A URL's user and password.
    .replace(/:\/\/[^\s/@]*@/g, '://...@')
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const [i, w] of words.entries()) {
    if (out.length >= 4) {
      out.push('...');
      break;
    }
    const secretish =
      (i > 0 && /token|key|secret|pass|auth|bearer|cookie/i.test(words[i - 1])) ||
      /(token|key|secret|pass|auth)[^=]*=/i.test(w) ||
      /^[A-Za-z0-9_+=-]{24,}$/.test(w.replace(/^['"]|['"]$/g, ''));
    out.push(secretish ? '...' : w.length > 80 ? `${w.slice(0, 80)}...` : w);
  }
  return out.join(' ');
}

// What's said in the thread when a worktree.json's teardown makes every edit ask.
function editsAskText(file: string, command: string, problem: string): string {
  const home = os.homedir();
  const name = file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
  const why = problem
    .trim()
    .replace(/^the command (line \d+ )?/, '')
    .replace(/,? which Threadbear can't follow\.?$/, '')
    .replace(/\.$/, '');
  return redact(`Ask and Auto threads ask before every file edit here: Threadbear can't follow \`${commandShown(command)}\`, the teardown in ${name}, as it ${why}. Put its steps in one script that runs only plain programs, and it can.`);
}

export const patchesPart = {
  // What the thread's folder gives it (see Runtime.patches): the last set
  // read, with a fresh read started when it's stale.
  patchSet(this: Runner, st: ThreadState): PatchSet {
    const { rec, rt } = st;
    const now = this.clock.now();
    const folders = this.projects?.foldersFor(rec) ?? [];
    // A mode change can change what the folder's Claude settings wait on.
    // The title and projects too, which a plugin may be told: a rename or
    // joining a project reads them again.
    const key = JSON.stringify([rec.cwd, folders, rec.provider === 'claude' && claudeOptions(rec).grants, rec.title, this.projects?.titlesFor(rec)]);
    if (rt.patches && rt.patches.cwd === rec.cwd && rt.patches.key !== key) {
      // Same folder, different projects: keep showing what there is while
      // the new set loads, rather than flashing the panels away.
      rt.patches.key = key;
      rt.patches.at = -Infinity;
    }
    if (!rt.patches || rt.patches.cwd !== rec.cwd) {
      // A thread moved to another folder looks at it afresh, rather than
      // through what was read a few seconds ago (rare, unlike startup).
      if (rt.patches) this.forgetFolders();
      // The built-in panels straight away; the files follow.
      let panels: PatchSet['panels'] = [];
      try {
        panels = projectPanels(rec.cwd, this.panelsRoot, folders, this.folderCache);
      } catch (e) {
        this.log.warn('could not read the folder for panels', { threadId: rec.id, cwd: rec.cwd, error: String(e) });
      }
      const set = { ...EMPTY_PATCH_SET, panels };
      rt.patches = { cwd: rec.cwd, key, at: now, base: set, set, refreshing: false, loaded: false };
      void this.refreshPatches(st);
    } else if (!rt.patches.refreshing && now - rt.patches.at > PATCHES_TTL_MS) {
      void this.refreshPatches(st);
    }
    return rt.patches.set;
  },

  // Reads them on demand when a client opens a thread whose folder's reads were
  // deferred (archived threads skipped by list()). Pushes a fresh summary right
  // away if synchronous built-in panels appear before refreshPatches finishes.
  warmPatches(this: Runner, st: ThreadState): void {
    const had = Boolean(st.rt.patches);
    const set = this.patchSet(st);
    if (!had && (set.panels.length || set.actions.length || set.patches.length)) this.markSummaryDirty(st);
  },

  // Reads the folder again; a change sends a new summary, and a worktree.json
  // that has come to wait or broken since the last read is said in the
  // transcript (not on the first read, which would say it at startup).
  refreshPatches(this: Runner, st: ThreadState): Promise<void> {
    // Only a call that starts the read keeps it: one made while a read runs
    // (a live poll) gets back a finished promise, which would leave
    // threadPatchesIdle spinning on it. readPatches marks the entry
    // refreshing before its first await.
    const started = st.rt.patches && !st.rt.patches.refreshing ? st.rt.patches : undefined;
    // Every caller leaves it to run, so a failure after its loads (an event
    // append on a full disk) is a warning here, not an unhandled rejection.
    const read = this.readPatches(st).catch((e: unknown) => this.log.warn('could not finish reading the folder', { threadId: st.rec.id, error: String(e) }));
    if (started?.refreshing) started.read = read;
    this.patchReads.add(read);
    void read.finally(() => this.patchReads.delete(read));
    return read;
  },

  // Resolves once no thread's folder is being read. For tests: the
  // reads go to the disk asynchronously, so a tick or two isn't enough.
  async patchesIdle(this: Runner): Promise<void> {
    while (this.patchReads.size) await Promise.allSettled([...this.patchReads]);
  },

  // Resolves once this thread's folder is read, including a read asked
  // for again while one ran. What patches.trust and a panel button wait on:
  // patchesIdle waits for every thread's, and with many threads polling
  // live state or slow to read there may never be a moment with none
  // (patches.trust timed out at 120 seconds, 22 Nov).
  async threadPatchesIdle(this: Runner, st: ThreadState): Promise<void> {
    let last: Promise<void> | undefined;
    for (let e = st.rt.patches; e?.refreshing && e.read; e = st.rt.patches) {
      // Never spin on a read already waited for: give the loop a turn.
      if (e.read === last) await new Promise((r) => setImmediate(r));
      last = e.read;
      await e.read.catch(() => {});
    }
  },

  async readPatches(this: Runner, st: ThreadState): Promise<void> {
    const { rec, rt } = st;
    const entry = rt.patches;
    if (!entry || entry.refreshing) return;
    entry.refreshing = true;
    const cwd = rec.cwd;
    const key = entry.key;
    let base: PatchSet;
    let set: PatchSet;
    let pluginsLive = false;
    try {
      base = await this.loadSharedPatchSet(cwd, this.projects?.foldersFor(rec) ?? []);
      // Claude threads only: a Codex thread doesn't read them.
      const claude = rec.provider === 'claude' ? await this.claudePatchInfo(cwd, claudeOptions(rec)) : undefined;
      if (claude) base = { ...base, patches: [...base.patches, claude] };
      set = base;
      const plugins = this.pluginsFor(st);
      if (plugins?.panels.length || plugins?.actions.length) set = { ...set, panels: [...set.panels, ...plugins.panels], actions: [...set.actions, ...plugins.actions] };
      pluginsLive = plugins?.live ?? false;
      const pressesBefore = entry.presses ?? 0;
      const borrowed = await this.borrowedPanelSet(st);
      if (borrowed.length) set = { ...set, panels: [...set.panels, ...borrowed] };
      // One a press put in the set while this read ran (showPanelButton)
      // stays as the press read it: this read may have looked before it.
      // The read asked for again by that press brings it properly.
      const pressed = new Set(this.borrowedPanels(st).map((b) => borrowedPanelId(b.cwd, b.panelId)));
      const since = new Map(entry.set.panels.filter((x) => x.from && pressed.has(x.id) && (entry.pressed?.get(x.id) ?? 0) > pressesBefore).map((x) => [x.id, x]));
      if (since.size) {
        const panels = set.panels.map((y) => since.get(y.id) ?? y);
        for (const x of since.values()) if (!panels.some((y) => y.id === x.id)) panels.push(x);
        set = { ...set, panels };
      }
    } catch (e) {
      this.log.warn('could not read the folder', { threadId: rec.id, cwd, error: String(e) });
      base = entry.base;
      set = entry.set;
    }
    entry.refreshing = false;
    entry.at = this.clock.now();
    // Asked for again while this read ran (rereadPatches): it may be stale.
    if (entry.again) {
      entry.again = false;
      entry.at = -Infinity;
      if (rt.patches === entry && !rt.deleted) void this.refreshPatches(st);
    }
    // The folder moved on meanwhile: the next summary starts over.
    if (rt.patches !== entry || rec.cwd !== cwd || rt.deleted) return;
    // The projects changed meanwhile: read again.
    if (entry.key !== key) {
      entry.at = -Infinity;
      this.markSummaryDirty(st);
      return;
    }
    // What the folder itself says is said in the transcript; a plugin's chip
    // coming and going only moves the summary, never thread.json.
    if (entry.loaded && JSON.stringify(entry.base) !== JSON.stringify(base)) this.notePatchChanges(st, entry.base, base);
    const changed = JSON.stringify(entry.set) !== JSON.stringify(set);
    entry.base = base;
    entry.set = set;
    entry.live = pluginsLive;
    entry.loaded = true;
    if (changed) this.markSummaryDirty(st);
    if (entry.live) this.armLivePoll();
  },

  // What plugins on for this folder's project add (plugin-panels.ts). Never
  // takes the rest of what the folder gives down with it.
  pluginsFor(this: Runner, st: ThreadState): { panels: Panel[]; actions: Action[]; live: boolean } | undefined {
    if (!this.pluginPanels) return undefined;
    try {
      return this.pluginPanels.forThread(this.pluginThreadNow(st));
    } catch (e) {
      this.log.warn('could not read what plugins add', { threadId: st.rec.id, error: String(e) });
      return undefined;
    }
  },

  // Whose repos may suggest plugins, or hold old patches. A project's too: a
  // repo you're between threads in is still one of yours.
  suggestingFolders(this: Runner): string[] {
    const open = [...this.threads.values()].filter((st) => !st.rt.deleted && !st.rec.archivedAt);
    return [...open.map((st) => st.rec.cwd), ...(this.projects?.allFolders() ?? [])];
  },

  // The thread as a plugin may be told of it.
  pluginThreadNow(this: Runner, st: ThreadState): PluginThread {
    const thread = this.pluginThread(st);
    const live = () => !st.rt.deleted && this.bucket(st.rec) === 'inbox';
    const still = () => {
      const { cwd, folders } = this.pluginThread(st);
      return live() && JSON.stringify([cwd, folders]) === JSON.stringify([thread.cwd, thread.folders]);
    };
    return { ...thread, live: live(), still, full: () => this.reach(st.rec) === 'full' };
  },

  pluginThread(this: Runner, { rec, rt }: ThreadState): Omit<PluginThread, 'live' | 'full' | 'still'> {
    return { id: rec.id, cwd: rec.cwd, title: rec.title, projects: this.projects?.titlesFor(rec) ?? [], folders: (this.projects?.foldersFor(rec) ?? []).map((f) => f.folder), ...(rt.waitingChecks ? { waiting: rt.waitingChecks } : {}) };
  },

  // A plugin's live panel says something new: the folder's threads read it,
  // the inbox's that have the folder through a project, and those with one of
  // its panels from a panel button. `only`: it's about that one, so a hundred
  // threads' counts aren't each a look at all hundred.
  rereadPluginPanels(this: Runner, folder: string, only?: string): void {
    if (only !== undefined) {
      const st = this.threads.get(only);
      if (st?.rt.patches && !st.rt.deleted) this.rereadPatches(st);
      return;
    }
    for (const st of this.threads.values()) {
      if (st.rt.deleted || !st.rt.patches) continue;
      if (st.rec.cwd === folder || st.rec.buttons?.some((b) => b.pressed && b.panel?.cwd === folder) || (this.bucket(st.rec) === 'inbox' && this.pluginPanels?.places(this.pluginThread(st)).includes(folder))) this.rereadPatches(st);
    }
  },

  // A plugin's server came up or went: every thread in its checkout, in whichever
  // folder of it, has a panel more or less, and so has one a panel button gave it.
  rereadPluginServer(this: Runner, top: string): void {
    for (const st of this.threads.values()) {
      if (st.rt.deleted || !st.rt.patches) continue;
      const t = this.pluginThread(st);
      if ([t, ...this.borrowedPanels(st).map(({ cwd }) => ({ ...t, cwd, folders: [] }))].some((x) => this.pluginPanels?.hasServerIn(x, top))) this.rereadPatches(st);
    }
  },

  // Whether a plugin's server still has a thread to show it: one that isn't
  // archived, in its checkout, with the plugin on.
  wantsPluginServer(this: Runner, of: RunningServer): boolean {
    // Nor one whose worktree is gone: the folder may be another thread's now.
    const left = (st: ThreadState) => Boolean(st.rec.worktree?.removedAt && isInside(of.cwd, realpath(st.rec.worktree.path)));
    const open = [...this.threads.values()].filter((st) => !st.rt.deleted && !st.rec.archivedAt && !left(st)).map((st) => this.pluginThread(st));
    return this.pluginPanels?.wantsServer(open, of) ?? false;
  },

  // Panel buttons' panels (docs/protocol/events.md, "Reply buttons"): each pressed
  // one's panel as its own folder has it, under an id of its own. One that has
  // gone is left out.
  async borrowedPanelSet(this: Runner, st: ThreadState): Promise<Panel[]> {
    const out: Panel[] = [];
    for (const { cwd, panelId } of this.borrowedPanels(st)) {
      const panel = await this.borrowedPanel(st, cwd, panelId, false);
      if (panel) out.push(panel);
    }
    return out;
  },

  // One of them, as borrowedPanelSet has it: on its own, a press shows it
  // without waiting for the rest of what the thread's folder gives
  // (showPanelButton).
  async borrowedPanel(this: Runner, st: ThreadState, cwd: string, panelId: string, pressed: boolean): Promise<Panel | undefined> {
    const shown = await this.folderPanelLive(st, cwd, panelId, pressed);
    return shown && { ...shown, id: borrowedPanelId(cwd, panelId), from: cwd };
  },

  // A folder's web panel by its id, for this thread to show: a plugin's as it
  // is now (PluginPanels.lend), or a built-in one. Undefined when it has gone,
  // or isn't one to show just now.
  async folderPanelLive(this: Runner, st: ThreadState, cwd: string, panelId: string, pressed: boolean): Promise<Panel | undefined> {
    try {
      if (!isDirectory(cwd)) return undefined;
      const builtin = projectPanels(cwd, this.panelsRoot, [], this.folderCache).find((p) => p.id === panelId && p.kind === 'url');
      return builtin ?? (await this.pluginPanels?.lend(this.pluginThreadNow(st), cwd, panelId, pressed));
    } catch (e) {
      this.log.warn('could not read a panel button\'s panel', { threadId: st.rec.id, cwd, error: String(e) });
      return undefined;
    }
  },

  // Puts a pressed panel button's panel among the thread's own now, as it was
  // just read, until the next read of the thread's folder brings it (with
  // whatever else changed).
  addBorrowedPanel(this: Runner, st: ThreadState, panel: Panel): void {
    const entry = st.rt.patches;
    if (!entry) return;
    entry.presses = (entry.presses ?? 0) + 1;
    (entry.pressed ??= new Map()).set(panel.id, entry.presses);
    const panels = entry.set.panels.some((p) => p.id === panel.id) ? entry.set.panels.map((p) => (p.id === panel.id ? panel : p)) : [...entry.set.panels, panel];
    if (JSON.stringify(panels) === JSON.stringify(entry.set.panels)) return;
    entry.set = { ...entry.set, panels };
    this.markDirty(st);
  },

  // Threads in the same folder with the same projects get the same set, so
  // it's read once per FOLDER_CACHE_MS for all of them: a couple of hundred
  // threads share a few dozen folders, and each reading its own set again
  // every 15 seconds kept the runner busy for seconds on a loaded Mac.
  // Sets aren't changed once made, so sharing one is safe.
  loadSharedPatchSet(this: Runner, cwd: string, folders: ProjectFolder[]): Promise<PatchSet> {
    const key = JSON.stringify([cwd, folders]);
    const now = this.clock.now();
    const hit = this.sharedPatchSets.get(key);
    if (hit && now - hit.at < FOLDER_CACHE_MS) return hit.set;
    const set = loadPatchSet(cwd, this.panelsRoot, folders, this.folderCache, this.patchTrust);
    const entry = { at: now, set };
    this.sharedPatchSets.set(key, entry);
    set.catch(() => {
      if (this.sharedPatchSets.get(key) === entry) this.sharedPatchSets.delete(key);
    });
    return set;
  },

  // Forgets what was read from the folders, after something that may have
  // changed them: the next reads go to the disk.
  forgetFolders(this: Runner): void {
    this.folderCache.clear();
    this.claudeChecks.clear();
    this.claudeChecksGen++;
    // And a look already under way isn't shared with the reads after this.
    this.offThread?.forget();
    this.sharedPatchSets.clear();
  },

  // Reads plugins' live panels again for the inbox's threads that have any, every
  // LIVE_POLL_MS while there are some. Hibernating and Den threads wait
  // until they're back (patchSet reads again on the next summary). Kept
  // threads on a draining runner keep polling their live state via
  // markSummaryDirty (never rewriting thread.json) until handed over or
  // the drain is lost.
  armLivePoll(this: Runner): void {
    if (this.liveTimer || this.stopping || this.drainLost()) return;
    this.liveTimer = this.clock.setTimeout(() => {
      this.liveTimer = undefined;
      if (this.stopping || this.drainLost()) return;
      let any = false;
      for (const st of this.threads.values()) {
        if (!st.rt.patches?.live || st.rt.deleted || this.bucket(st.rec) !== 'inbox') continue;
        any = true;
        void this.refreshPatches(st);
      }
      if (any) this.armLivePoll();
    }, LIVE_POLL_MS);
  },

  notePatchChanges(this: Runner, st: ThreadState, before: PatchSet, after: PatchSet): void {
    const was = new Map(before.patches.map((p) => [p.id, p]));
    for (const p of after.patches) {
      // Claude's settings are said when a session starts without them
      // (noteClaudeSkipped), which is when it matters.
      if (p.source !== 'project') continue;
      const old = was.get(p.id);
      const name = `${path.basename(folderHolding(p.file!))}/.threadbear/worktree.json`;
      if (p.error) {
        if (old?.error !== p.error) this.emit(st, { type: 'system.note', text: `Couldn't use the worktree setup: ${plainLine(name, 80)}: ${p.error}` });
      } else if (p.untrusted && (old?.untrusted !== p.untrusted || old?.hash !== p.hash)) {
        this.emit(st, { type: 'system.note', text: `Not using the worktree setup yet: ${waitingWhy(p)}. Trust ${plainLine(name, 80)} in Setup and hooks to use it.` });
      }
    }
  },

  // patches.trust: trusts the versions of what waits in a thread's Setup and
  // hooks that the app showed (by hash), then reads every thread's folder again.
  // Only files the thread lists as untrusted: this isn't a way to trust
  // any path. One it lists that's already trusted is skipped: its row can show
  // Trust a moment too long.
  async trustPatches(this: Runner, threadId: string, files: { file: string; hash: string }[]): Promise<{ trusted: string[] }> {
    const st = this.mustGet(threadId);
    const listed = this.patchSet(st).patches.filter((p) => p.file);
    const waiting = listed.filter((p) => p.untrusted);
    const wanted = files.filter(({ file }) => waiting.some((w) => w.file === file) || !listed.some((p) => p.file === file && !p.untrusted && !p.error));
    for (const { file, hash } of wanted) {
      const p = waiting.find((w) => w.file === file);
      if (!p) throw new RpcError(ErrorCode.badParams, `${file} isn't waiting to be trusted in this thread`);
      if (p.hash !== hash) throw new RpcError(ErrorCode.badParams, `${path.basename(file)} has changed since it was shown; look again`);
    }
    if (!wanted.length) return { trusted: [] };
    const trusted = wanted
      .filter(({ file, hash }) => (waiting.find((w) => w.file === file)?.source === 'claude' ? this.patchTrust.trustClaude(st.rec.cwd, hash) : this.patchTrust.trust(file, hash)))
      .map((f) => f.file);
    this.log.info('setup or settings trusted', { threadId, files: trusted });
    this.rereadAllPatches();
    await this.threadPatchesIdle(st);
    return { trusted };
  },

  // patches.untrust: stops trusting the worktree.json of a repo the thread is
  // in (waiting or not), then reads every thread's folder again: it waits for
  // a yes in Setup and hooks.
  async untrustPatches(this: Runner, threadId: string, file: string): Promise<{ untrusted: boolean }> {
    const st = this.mustGet(threadId);
    const mine = this.patchSet(st).patches.find((p) => p.file === file && p.source === 'project');
    if (!mine) throw new RpcError(ErrorCode.badParams, `${file} isn't the worktree setup of a repo this thread is in`);
    const untrusted = this.patchTrust.untrust(file);
    this.log.info('worktree setup untrusted', { threadId, file, untrusted });
    this.rereadAllPatches();
    await this.threadPatchesIdle(st);
    return { untrusted };
  },

  // Approves what a Full access thread's verified edit wrote (an adapter's
  // 'wrote' on 'full', never a preview: the caller checks), as that edit left
  // it: each file only while it still hashes to `sha256`, only inside `folder`
  // (the thread's), and only an Edit of approved bytes or a whole Write
  // (patch-trust.ts). A script a trusted worktree.json runs goes on running.
  // With `claude`, the folder's Claude Code settings and the scripts they name
  // count too (claude-trust.ts).
  trustAgentPatches(this: Runner, files: AgentWrite[], folder: string, claude = false): void {
    let trusted = false;
    for (const { path: file, sha256, base } of files) {
      this.patchTrust.trustAgentWrite(file, sha256, base, folder);
      if (claude && this.patchTrust.trustClaudeEdit(folder, file, sha256, base)) trusted = true;
    }
    // Read a worktree.json it wrote now, so the thread says it waits.
    if (trusted || files.some(({ path: f }) => inPatchFolder(f))) this.rereadAllPatches();
  },

  // Whether an edit of `file` (absolute) by the thread `rec` changes code
  // the runner or Claude runs by itself, beyond what code-writes.ts knows
  // by name. Outside Full access such an edit always asks. Fails closed:
  // anything it can't read or follow asks.
  //
  // - The runner's own data dir: patch-trust.json is the trust itself,
  //   runner.json names the CLIs it runs.
  // - Every added agent plugin's folder: its skills and MCP servers.
  // - Every Claude login's user settings (by their own name and what a link
  //   to them points at) and the paths their commands name, there yet or
  //   not, from the login's folder, the thread's or absolute: they run in
  //   every session on that login. The same for the thread folder's
  //   settings.
  // - A worktree.json that's trusted whatever it holds (Threadbear's own
  //   checkout's), and the scripts it names. A teardown it can't follow asks
  //   for every edit (Codex review), and answers 'unsure', so the card doesn't
  //   say this file runs. What it runs by name (`npm test`, a tool on PATH)
  //   is the folder's own code, run as its owner set it up, and isn't followed.
  writeRunsAsCode(this: Runner, rec: ThreadRecord, file: string): CodeWrite {
    const cwd = rec.cwd;
    const home = this.panelsRoot ?? os.homedir();
    // (A Mac's data volume by its other name is the same file: secrets-guard.ts, offDataVolume.)
    const real = offDataVolume(canonicalPath(offDataVolume(path.resolve(file)))).toLowerCase();
    const same = (f: string) => offDataVolume(canonicalPath(f)).toLowerCase() === real;
    if (runsAsCodeByName(file, home)) return true;
    try {
      const data = offDataVolume(canonicalPath(this.cfg.home)).toLowerCase();
      const rel = path.relative(data, real);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true;
      // And what the runner runs or reads outside it: where a link in the
      // data dir leads (a linked runner.json's target is the setting), and
      // the email watcher's scripts, which run by themselves as a
      // schedule's check does (secrets-guard.ts, protectedOutside).
      if (inProtectedOutside(file, this.cfg.home, cwd)) return true;
      // ask_secret's answers beside the data folder: an answer's .askpass
      // helper is a script sudo, ssh and git run (config.ts paths.answers).
      if (isInside(real, offDataVolume(canonicalPath(paths.answers(this.cfg.home))).toLowerCase())) return true;
      // An added agent plugin's folder: its skills are instructions later
      // sessions follow and its servers run, once the owner trusts the
      // folder as it is (Daybreak 249).
      for (const dir of this.pluginFolders?.() ?? []) {
        if (isInside(real, offDataVolume(canonicalPath(dir)).toLowerCase())) return true;
      }
      if (same(path.join(os.homedir(), '.claude.json'))) return true;
      const logins = new Set([path.join(os.homedir(), '.claude'), ...this.accounts.list().filter((a) => a.provider === 'claude' && a.configDir).map((a) => a.configDir!)]);
      // A settings file straight in a login's folder by its name, there yet
      // or not: writing a new one adds hooks as surely as changing one
      // (Daybreak, 7 Nov 2026: a Token Stats login with no settings.json
      // yet, outside the data dir and not named .claude, lost this when
      // the list below became the files that exist).
      if (LOGIN_SETTINGS.test(path.basename(real)) && [...logins].some((dir) => canonicalPath(dir).toLowerCase() === path.dirname(real))) return true;
      const settings: { file: string; dir: string }[] = [];
      for (const dir of logins) {
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) if (LOGIN_SETTINGS.test(f)) settings.push({ file: path.join(dir, f), dir });
      }
      for (const rel of ['.claude/settings.json', '.claude/settings.local.json']) settings.push({ file: path.join(cwd, rel), dir: cwd });
      const seenCommands = new Set<string>();
      for (const s of settings) {
        if (same(s.file)) return true;
        if (settingsNamedPaths(s.file, s.dir, os.homedir(), cwd).some(same)) return true;
        // Each command as a shell runs it, from where hooks run (the
        // thread's folder) and the login's: the script it names, quoted
        // names with spaces too, and what that imports or runs in turn.
        // What it can't follow doesn't make every edit ask: these are the
        // user's own hooks, and on 6 Nov
        // eight of Mike's thirty didn't follow all the way (a decision
        // for him, in the fix's report).
        for (const command of settingsCommands(s.file)) {
          const text = command.replace(/\$\{?CLAUDE_CONFIG_DIR\}?/g, s.dir).replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, cwd);
          for (const from of new Set([cwd, s.dir])) {
            const key = `${from}\0${text}`;
            if (seenCommands.has(key)) continue;
            seenCommands.add(key);
            if (commandFiles(text, from).files.some(same)) return true;
          }
        }
      }
      const found = claudeCommands(cwd, home);
      if (found && [...found.files, ...found.named, ...(found.bins ?? [])].some(same)) return true;
      // What a schedule's check on this runner reaches: it runs by itself,
      // and its approval is a digest taken just before the shell opens the
      // files, so an edit made after it (or between two runs) would run
      // unasked (Daybreak 126, 15 Nov 2026). Read afresh each time, so a
      // check added or changed counts at once. One that runs something
      // that can't be followed makes every edit in its repo ask: what it
      // runs there isn't known.
      const checks = this.scheduleChecks?.() ?? [];
      // A check the runner handing over is running, that doesn't say what;
      // or any live Claude session in this folder (or in a child folder
      // containing the edited file) that started with project settings before
      // this folder became an unchecked container, so no thread here can
      // silently edit its hook helpers.
      const cwdCanon = canonicalPath(cwd).toLowerCase();
      const liveTrustedClaude = Boolean(found?.silent) && [...this.threads.values()].some((t) => {
        if (!runningSession(t.rt) || t.rec.provider !== 'claude' || t.rt.claudeSkipped) return false;
        const tCwd = canonicalPath(t.rec.cwd).toLowerCase();
        return tCwd === cwdCanon || (isInside(tCwd, cwdCanon) && isInside(real, tCwd));
      });
      let checkUnsure = (checks as { unknown?: boolean }).unknown === true || liveTrustedClaude;
      const seenChecks = new Set<string>();
      for (const c of checks) {
        const key = `${c.cwd}\0${c.command}`;
        if (seenChecks.has(key)) continue;
        seenChecks.add(key);
        const reach = checkReach(c.command, c.cwd);
        if (reach.files.some(same)) return true;
        if (reach.problem && isInside(real, canonicalPath(reach.top).toLowerCase())) checkUnsure = true;
      }
      // A worktree.json's teardown: it runs in the worktree as the agent left
      // it. Its setup and check run what's committed, and
      // elsewhere only as you approved them; here no version is ever asked
      // about again, so the file and the scripts all three name count. One
      // of those two that can't be followed doesn't make every edit ask.
      // Files one is sure of win over another's "can't tell", for the card.
      let unsure: Parameters<typeof editsAskText> | undefined;
      const folders = new Set([cwd, ...projectRoots(cwd, this.projects?.foldersFor(rec) ?? []).map((r) => r.folder)]);
      for (const file of new Set([...folders].flatMap((f) => worktreePatchFiles(f, home)))) {
        if (!this.patchTrust.loadsUnhashed(file)) continue;
        if (same(file)) return true;
        const parsed = parseWorktreeJson(readWorktreeJsonBytes(file));
        for (const part of ['teardown', 'setup', 'check'] as const) {
          const command = 'value' in parsed && Object.hasOwn(parsed.value, part) ? parsed.value[part] : undefined;
          if (typeof command !== 'string') continue;
          // From the worktree's root, where one loaded without a hash runs.
          const reach = commandFiles(command, repoTop(folderHolding(file)));
          if (reach.files.some(same)) return true;
          if (reach.problem && part === 'teardown') unsure ??= [file, command, reach.problem];
        }
      }
      if (!unsure) return checkUnsure ? 'unsure' : false;
      this.noteEditsAsk(rec.id, editsAskText(...unsure));
      return 'unsure';
    } catch {
      return 'unsure';
    }
  },

  // Says in the thread, once, which teardown makes every edit ask and what to
  // change, the first time an edit asks for it: on 11 Nov Ville's Auto threads
  // asked about every edit and nothing said why.
  noteEditsAsk(this: Runner, threadId: string, text: string): void {
    const st = this.threads.get(threadId);
    if (!st || st.rt.editsAskNoted === text) return;
    st.rt.editsAskNoted = text;
    this.emit(st, { type: 'system.note', text }, st.rt.turn?.turnId);
  },

  // The thread folder's Claude Code settings, as an entry in its `patches`
  // while they run commands that aren't trusted, so Setup and hooks shows
  // them with a Trust button as it does a waiting worktree.json.
  // A thread that asks before tools run also waits on what would let them
  // run unasked (`grants`, listed for the app to show), so the check is
  // kept per folder and kind of thread. One that can't be checked shows
  // why, with nothing to trust.
  // The look at the folder runs on the trust worker where there is one
  // (lookClaude): a folder that isn't a git checkout is walked, up to
  // 20,000 folders, which held the main thread for seconds (19 Nov). It's
  // judged here each time, so a Trust click counts at once.
  async claudePatchInfo(this: Runner, cwd: string, opts: ClaudeOptions = {}): Promise<PatchInfo | undefined> {
    const key = `${opts.grants ? 'grants' : 'full'}\0${cwd}`;
    let hit = this.claudeChecks.get(key);
    if (!hit || this.clock.now() - hit.at >= FOLDER_CACHE_MS) {
      const at = this.clock.now();
      const gen = this.claudeChecksGen;
      const look = this.offThread && this.patchTrust.lookClaude ? await this.patchTrust.lookClaude(cwd, opts) : undefined;
      // Without a worker (tests) the verdict is kept, as looking
      // again would be on this thread.
      hit = look ? { at, look } : { at, verdict: this.patchTrust.checkClaude(cwd, opts) };
      // Not when forgetFolders cleared them meanwhile (the next read looks
      // again), nor over a newer look.
      const now = this.claudeChecks.get(key);
      if (gen === this.claudeChecksGen && (!now || now.at <= at)) this.claudeChecks.set(key, hit);
    }
    const v = hit.verdict ?? this.patchTrust.checkClaude(cwd, opts, hit.look);
    if (v.trusted || (v.reason === 'unchecked' && v.silent)) return undefined;
    if (v.reason === 'unchecked') return { id: CLAUDE_PATCH_ID, source: 'claude', ...(v.files.length ? { file: v.files[0] } : {}), error: `Skipped, and can't be trusted as they are: ${v.problem}` };
    const helpers = [...v.files.slice(1), ...v.named];
    return { id: CLAUDE_PATCH_ID, source: 'claude', file: v.files[0], untrusted: v.reason, hash: v.hash, ...(helpers.length ? { helpers } : {}), ...(v.grants?.length ? { grants: v.grants } : {}) };
  },

  // Says in the thread, once per version, that the CLI started without the
  // folder's Claude Code settings and how to have them.
  noteClaudeSkipped(this: Runner, st: ThreadState, v: Extract<ClaudeVerdict, { trusted: false }>): void {
    const { rt } = st;
    if (rt.claudeNoted === v.hash) return;
    rt.claudeNoted = v.hash;
    const what = v.files.map((f) => path.relative(st.rec.cwd, f)).join(' and ') || 'its .claude folders';
    if (v.reason === 'unchecked') {
      const lead = v.files.length
        ? `Skipped this folder's Claude Code hooks, commands, permissions and environment settings (${what})`
        : `Skipped this folder's project Claude Code settings`;
      this.emit(st, { type: 'system.note', text: `${lead}: ${v.problem} Its other settings and CLAUDE.md still apply.` }, rt.turn?.turnId);
      return;
    }
    const why = v.reason === 'changed' ? 'they changed since you trusted them' : "you haven't trusted them yet";
    this.emit(st, { type: 'system.note', text: `Skipped this folder's Claude Code hooks, commands, permissions and environment settings (${what}): ${why}. Its other settings and CLAUDE.md still apply. Trust them in Setup and hooks to run them from your next message.` }, rt.turn?.turnId);
  },

  // Reads one thread's folder and plugins again now. A read already under way may have
  // started before whatever asked for this, so it goes again once it ends.
  rereadPatches(this: Runner, st: ThreadState): void {
    const entry = st.rt.patches;
    if (!entry) return;
    entry.at = -Infinity;
    if (entry.refreshing) entry.again = true;
    else void this.refreshPatches(st);
  },

  // Every thread's, as a repo's trust is every thread's in it. Through
  // rereadPatches, so a thread whose read is already going reads
  // again once it ends: that read may have looked before the change (Trust
  // pressed on a second one while the first was still loading stayed
  // "changed since you trusted it" until the next poll).
  rereadAllPatches(this: Runner): void {
    this.forgetFolders();
    for (const st of this.threads.values()) {
      if (!st.rt.deleted) this.rereadPatches(st);
    }
  },

  // Draws an image panel (the Simulator's screenshot) for `panels.render`.
  async renderPanel(this: Runner, threadId: string, panelId: string): Promise<PanelRender> {
    const st = this.mustGet(threadId);
    const panel = this.patchSet(st).panels.find((p) => p.id === panelId);
    if (!panel) throw new RpcError(ErrorCode.badParams, `This thread has no panel called ${panelId}`);
    if (this.pluginPanels?.has(panel.id)) return (await this.pluginPanels.render(this.pluginThread(st), panel.id)) ?? { note: 'This panel has nothing to show.' };
    return renderPanel(panel, paths.panels(this.cfg.home, threadId), this.screenshot);
  },

  // The Convex panel's deployments: its own, and the project's cloud ones through its CLI.
  async convexPanelDeployments(this: Runner, threadId: string, panelId: string, refresh = false): Promise<ConvexDeployments> {
    const { convex, folder } = this.convexPanelContext(threadId, panelId);
    return this.convexKeys.deployments(folder, convex, refresh);
  },

  // A deploy key for the embedded dashboard. Other choices must resolve in
  // this panel's project before they can get a key.
  async convexPanelKey(this: Runner, threadId: string, panelId: string, renew = false, selected?: string): Promise<ConvexKey> {
    const { convex, folder } = this.convexPanelContext(threadId, panelId);
    let target = convex;
    if (selected && selected !== convex.deployment) {
      const choices = await this.convexKeys.deployments(folder, convex);
      const choice = choices.deployments.find(d => d.deployment === selected);
      if (!choice) throw new RpcError(ErrorCode.badParams, `This project's panel has no deployment called ${selected}`);
      target = choice;
    }
    const { deployment, deploymentUrl } = target;
    const team = deployment === convex.deployment ? convex.team : undefined;
    return { deployment, deploymentUrl, adminKey: await this.convexKeys.key(deployment, folder, renew, { deploymentUrl, team }) };
  },

  // Signs this runner's Convex CLI in, for a panel that said it's signed
  // out (or can't reach its deployment, with `force`). `check` only says
  // how the sign-in going is getting on.
  async convexPanelLogin(this: Runner, threadId: string, panelId: string, check = false, force = false): Promise<ConvexLogin> {
    this.convexPanelContext(threadId, panelId);
    return this.convexKeys.login(check, force);
  },

  convexPanelContext(this: Runner, threadId: string, panelId: string) {
    const st = this.mustGet(threadId);
    const panel = this.patchSet(st).panels.find((p) => p.id === panelId);
    if (!panel) throw new RpcError(ErrorCode.badParams, `This thread has no panel called ${panelId}`);
    if (!panel.convex) throw new RpcError(ErrorCode.badParams, `${panelId} isn't a Convex deployment's panel`);
    const { deployment } = panel.convex;
    const starts = [st.rec.cwd, ...(this.projects?.foldersFor(st.rec) ?? []).map((f) => f.folder)];
    const folder = convexFolderFor(deployment, starts, this.panelsRoot ?? os.homedir());
    if (!folder) throw new RpcError(ErrorCode.badParams, `Couldn't find the Convex project for ${deployment}`);
    return { convex: panel.convex, folder };
  },

  // Runs plugins' checks for a turn that just completed: each command's output
  // goes into the transcript as an action.run, and when its `tell` says so
  // (failures by default), to the agent as a message from the runner, which
  // starts a turn. One whose turn fails the same way again is told
  // HOOK_TELL_LIMIT times, then only posted.
  async runHooks(this: Runner, st: ThreadState, turn: Turn): Promise<void> {
    const hooks = this.pluginChecks(st, turn).map((c) => this.pluginJob(st, c));
    if (!hooks.length) return;
    for (const h of hooks) this.workIn(st, h.cwd);
    st.rt.hooksRunning = (st.rt.hooksRunning ?? 0) + 1;
    try {
      await this.runHookList(st, hooks);
    } finally {
      st.rt.hooksRunning--;
      // Before the handover check, which then waits for what this starts.
      // Not while stopping: the next runner picks it up (cleanupOwed), and
      // two cleanups shouldn't run side by side.
      if (!this.stopping) this.archiveWhenGone(st);
      if (this.draining) this.queueHandoverCheck();
      // A restart waiting for this hook hears through thread.updated.
      this.markDirty(st);
    }
  },

  // The threads a plugin's check is running for, which a restart waits for.
  threadsWithHooksRunning(this: Runner): string[] {
    return [...this.threads.values()].filter((st) => st.rt.hooksRunning && !st.rt.deleted).map((st) => st.rec.id);
  },

  // The threads running a card's Run command or an action, or tearing
  // down a worktree after archiving. A release restart doesn't wait for
  // these (it hands over); a LaunchAgent reinstall (reinstall.ts) does, as
  // it stops every runner at once, and shutting down doesn't wait for a
  // teardown. Each has its own time limit.
  threadsRunningActions(this: Runner): string[] {
    return [...this.threads.values()].filter((st) => (st.rt.runningActions?.size && !st.rt.deleted) || st.rt.cleaning !== undefined).map((st) => st.rec.id);
  },

  // The threads a restart waits for between turns: one going back to an
  // earlier message (editMessage), as one cut off between putting the files
  // back and writing thread.rewound loses the edit but keeps the files'
  // undoing; and one whose new worktree is being made or set up after Stop,
  // as the next runner would start its CLI before the setup was done
  // (Codex's review). Each takes seconds, or the setup's own time limit.
  threadsBetweenTurns(this: Runner): string[] {
    return [...this.threads.values()].filter((st) => (st.rt.editing || st.rt.preparing) && !st.rt.deleted).map((st) => st.rec.id);
  },

  // The plugins' checks a turn sets off (docs/protocol/plugins.md, "After a
  // turn"). One runs what the project's files say, as you, by itself, and the
  // turn has just changed those files. So it does that only where the agent
  // had Full access and could have run it anyway. In any other thread, on
  // Windows for now, and in a project where a plugin with one that runs after
  // every turn hasn't been started, it waits as a button above the message box: there too,
  // nothing runs unless you say so.
  pluginChecks(this: Runner, st: ThreadState, turn: Turn): PluginCheck[] {
    let checks: PluginCheck[] = [];
    try {
      checks = this.pluginPanels?.checksAfter(this.pluginThread(st), turn.edited) ?? [];
    } catch (e) {
      this.log.warn("could not read plugins' checks", { threadId: st.rec.id, error: String(e) });
    }
    if (!checks.length) return [];
    const itself = this.reach(st.rec) === 'full' && !clicksOnly();
    const waiting = new Map(st.rt.waitingChecks);
    const run = itself ? checks.filter((c) => this.pluginPanels!.checksItself(c)) : [];
    for (const c of checks) if (run.includes(c)) waiting.delete(c.id); else waiting.set(c.id, c);
    this.setWaitingChecks(st, waiting);
    return run;
  },

  setWaitingChecks(this: Runner, st: ThreadState, waiting: ReadonlyMap<string, PluginCheck>): void {
    const list = (of?: ReadonlyMap<string, PluginCheck>) => JSON.stringify([...(of?.values() ?? [])]);
    if (list(waiting) === list(st.rt.waitingChecks)) return;
    st.rt.waitingChecks = waiting.size ? waiting : undefined;
    this.rereadPatches(st);
  },

  pluginJob(this: Runner, st: ThreadState, check: PluginCheck): AfterTurn {
    const { rewinds } = st.rt;
    return {
      ...check,
      // Turned off, updated or its folder moved on since the turn ended: that's
      // no longer what you allowed, or it's for the next turn to say.
      problem: () => {
        // Its turn may have been taken back meanwhile, too.
        if (st.rt.rewinds !== rewinds || !this.pluginPanels?.stands(this.pluginThread(st), check)) return '';
        if (this.reach(st.rec) === 'full' && this.pluginPanels.checksItself(check)) return undefined;
        // Taken off Full access, or turned off and on again, while the ones before it ran.
        this.setWaitingChecks(st, new Map(st.rt.waitingChecks).set(check.id, check));
        return '';
      },
      // As a plugin's button runs (runAction): not the thread's agent, and its
      // first word a program.
      how: () => ({ command: `exec ${check.command}`, env: trustBoundEnv(() => ({}), { home: os.homedir(), top: check.cwd }), shell: this.actionShell ?? plainShell() }),
    };
  },

  async runHookList(this: Runner, st: ThreadState, hooks: AfterTurn[]): Promise<void> {
    for (const hook of hooks) {
      if (st.rt.deleted || this.stopping) return;
      const problem = hook.problem();
      if (problem !== undefined) {
        if (problem) this.emit(st, { type: 'system.note', text: problem });
        continue;
      }
      const { cwd } = hook;
      const { command, env, shell } = hook.how();
      const outcome = await runCommand(command, {
        cwd,
        env,
        shell,
        timeoutMs: this.actionTimeoutMs,
        background: this.backgroundJobs,
        // An archive's cleanup and a handover wait for this, so it has to
        // end: SIGKILL for one that ignores SIGTERM, and nothing it left
        // running can hold the pipes open.
        killGroup: true,
      });
      if (st.rt.deleted || this.stopping) return;
      // An archive waits for its hooks, but a folder can go other ways (by
      // hand, say). What ran then failed on missing files, not on the code,
      // so it isn't a result to act on.
      if (!isDirectory(cwd)) {
        this.emit(st, { type: 'system.note', text: `The hook "${hook.title}" had its folder ${cwd} removed while it ran, so its result says nothing about the code.` }, st.rt.turn?.turnId);
        this.markDirty(st);
        continue;
      }
      const body: EventBody = {
        type: 'action.run',
        actionId: hook.id,
        patch: hook.patch,
        title: hook.title,
        command: hook.command,
        ok: outcome.ok,
        text: outcome.text,
        truncated: outcome.truncated,
        durationMs: outcome.durationMs,
        trigger: 'turn.end',
      };
      if (outcome.exitCode !== undefined) body.exitCode = outcome.exitCode;
      this.emit(st, body, st.rt.turn?.turnId);
      this.markDirty(st);
      this.tellHook(st, hook, outcome);
    }
  },

  // What an after-turn command said, to the agent as a message, when its
  // `tell` asks for that.
  tellHook(this: Runner, st: ThreadState, hook: PluginCheck, outcome: CommandOutcome): void {
    const tell = hook.tell === 'always' || (hook.tell === 'failures' && !outcome.ok);
    if (!tell) return;
    // Telling starts a turn, which brings an archived thread back: worth
    // it for a failure, not for "passed, nothing to do".
    if (outcome.ok && st.rec.archivedAt) return;
    const counts = (st.rt.hookTurns ??= new Map());
    const key = `${hook.patch} ${hook.id}`;
    const sofar = counts.get(key) ?? 0;
    if (sofar >= HOOK_TELL_LIMIT) {
      this.log.info('hook result not told again', { threadId: st.rec.id, hook: hook.id, times: sofar });
      return;
    }
    counts.set(key, sofar + 1);
    // Its last part, begun where no secret is cut in two (safe-cut.ts): it goes to Convex as a message.
    const shown = outcome.text.length > HOOK_TELL_CHARS ? outcome.text.slice(safeStart(outcome.text, outcome.text.length - HOOK_TELL_CHARS)) : outcome.text;
    const verdict = outcome.ok ? 'passed' : `failed${outcome.exitCode !== undefined ? ` (exit ${outcome.exitCode})` : ''}`;
    const text =
      `[Threadbear hook] ${hook.title} (plugin ${hook.plugin}) ran after your turn and ${verdict}:\n\n` +
      '```\n' + (shown.trim() || '(no output)') + '\n```\n\n' +
      (outcome.ok ? 'Nothing to do unless something above surprises you.' : 'If this is from your change, fix it; if not, say so and carry on.');
    try {
      this.sendTo(st, text, [], { origin: 'runner', wakeReason: `${hook.title} ${verdict}` });
    } catch (e) {
      this.log.warn('could not tell the agent a hook result', { threadId: st.rec.id, hook: hook.id, error: String(e) });
    }
  },

  // Runs an action for `actions.run`: a prompt action is a message to the
  // thread; a command action runs in its folder, and what it printed goes
  // into the transcript as an action.run event. One run of an action at a
  // time per thread.
  async runAction(this: Runner, threadId: string, actionId: string): Promise<{ turnId?: string; ok?: boolean; exitCode?: number; durationMs?: number; seq?: number }> {
    const st = this.mustGet(threadId);
    const set = this.patchSet(st);
    const action = this.actionsOf(st, set).find((a) => a.id === actionId);
    if (!action) throw new RpcError(ErrorCode.badParams, `This thread has no action called ${actionId}`);
    // A plugin turned off, changed or gone since the thread's list was read.
    const plugin = action.patch.startsWith('plugin:');
    const stillGiven = () => {
      if (!plugin || this.pluginPanels?.gives(this.pluginThreadNow(st), action)) return;
      if (st.rt.runningActions?.has(actionId)) throw new RpcError(ErrorCode.busy, `${action.title} is already running.`);
      this.rereadPatches(st);
      // A check that isn't waiting any more: a press took it.
      if (!st.rt.waitingChecks?.has(actionId) && this.pluginPanels?.check(this.pluginThread(st), actionId)) throw new RpcError(ErrorCode.other, `${action.title} has already run since the agent's last turn.`);
      throw new RpcError(ErrorCode.other, `Didn't run ${action.title}: its plugin has just changed, isn't on here now, or runs one of its own files. Look at it again, or in Plugins.`);
    };
    stillGiven();
    if (action.kind === 'prompt') return this.send(threadId, action.prompt ?? '');
    if (action.kind === 'url') {
      // Apps that know url actions open the page themselves, on the device
      // it was pressed on, and never call this. An older Mac app reads the
      // unknown kind as a command and asks here, so open it on this Mac,
      // with nothing in the transcript, which is where that app is.
      const started = Date.now();
      await this.openUrl(action.url ?? '');
      return { ok: true, durationMs: Date.now() - started };
    }
    // A thread whose worktree was removed hasn't moved out of it until its
    // next message (leaveRemovedWorktree), and the folder may be another
    // thread's or a borrower's by now, so nothing runs there (Codex, 8 Nov).
    // An archive's cleanup running now decides whether the folder stays.
    while (st.rt.cleaning) await st.rt.cleaning;
    stillGiven();
    const gone = st.rec.worktree;
    // A plugin's shared server isn't in it, so that can still be started and stopped.
    if (gone?.removedAt && isInside(action.folder ?? st.rec.cwd, gone.path) && !this.pluginPanels?.isShared(this.pluginThread(st), actionId)) {
      throw new RpcError(ErrorCode.other, `Didn't run ${action.title}: this thread's worktree at ${gone.path} was removed when it was archived, and the folder may be another thread's now. Send the thread a message first, and it carries on in a fresh worktree.`);
    }
    const running = (st.rt.runningActions ??= new Set());
    if (running.has(actionId)) throw new RpcError(ErrorCode.busy, `${action.title} is already running.`);
    const command = action.command;
    if (command === undefined) throw new RpcError(ErrorCode.other, `Didn't run ${action.title}: it has no command.`);
    running.add(actionId);
    try {
      // A plugin's check that waited for this press (pluginChecks).
      const check = plugin && this.pluginPanels?.check(this.pluginThread(st), actionId) ? st.rt.waitingChecks?.get(actionId) : undefined;
      if (check) this.setWaitingChecks(st, new Map([...st.rt.waitingChecks!].filter(([id]) => id !== actionId)));
      const actionCwd = check?.cwd ?? action.folder ?? st.rec.cwd;
      this.workIn(st, actionCwd);
      // A plugin's isn't the thread's agent: no thread key, and nothing in the
      // project ahead of your own programs on PATH, as its panels' commands run.
      const env = plugin ? trustBoundEnv(() => ({}), { home: os.homedir(), top: repoTop(realpath(actionCwd)) }) : { ...process.env, ...threadEnv(threadId, this.cfg.home) };
      // `exec`: a plugin's first word is a program, never one of the shell's
      // own commands (`eval`, `.`), which would read the others as more shell.
      const own = plugin ? this.pluginPanels?.press(this.pluginThreadNow(st), actionId) : undefined;
      const outcome = own ? await own() : await runCommand(plugin ? `exec ${command}` : command, {
        cwd: actionCwd,
        env,
        shell: plugin ? (this.actionShell ?? plainShell()) : this.actionShell,
        // Landing waits for the repo lock as well as the remote check
        // queue. The ordinary ten-minute action limit can kill it before
        // validation has even started.
        timeoutMs: action.id === 'worktree.land' && action.patch === 'worktree' ? 60 * 60_000 : this.actionTimeoutMs,
      });
      if (st.rt.deleted) return { ok: outcome.ok, exitCode: outcome.exitCode, durationMs: outcome.durationMs };
      const body: EventBody = {
        type: 'action.run',
        actionId,
        patch: action.patch,
        title: action.title,
        command,
        ok: outcome.ok,
        text: outcome.text,
        truncated: outcome.truncated,
        durationMs: outcome.durationMs,
      };
      if (outcome.exitCode !== undefined) body.exitCode = outcome.exitCode;
      const event = this.emit(st, body, st.rt.turn?.turnId);
      st.rec.lastActivityAt = this.isoNow();
      this.markDirty(st);
      if (check) this.tellHook(st, check, outcome);
      // Land (or any command) may have moved the branch or the files.
      this.recheckLooseEnds(st);
      // What a button did is often what the plugin's panels read, so they're
      // read again now, rather than at the next poll up to LIVE_POLL_MS later.
      if (plugin && !this.pluginPanels?.starts(actionId)) {
        this.pluginPanels?.pressed(action.patch, actionCwd);
        this.appPanels?.pressed(action.patch, actionCwd);
        this.rereadPluginPanels(actionCwd);
      }
      this.rereadPatches(st);
      return { ok: outcome.ok, exitCode: outcome.exitCode, durationMs: outcome.durationMs, seq: event.seq };
    } finally {
      running.delete(actionId);
      // An archive held for it (archiveWhenGone) goes ahead now.
      if (running.size === 0) this.archiveWhenGone(st);
    }
  },
};

export type PatchesPart = RunnerPart<typeof patchesPart>;
