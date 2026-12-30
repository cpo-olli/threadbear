// What a thread's folder gives it by itself: the built-in panels (a `convex/`
// folder gives the dashboard, an Xcode project the Simulator) and the repo's
// own `.threadbear/worktree.json` (docs/protocol/patches.md). What plugins add
// is plugin-panels.ts's. Named for the patch files Threadbear used to run,
// which plugins replaced (docs/plugins-plan.md).
//
// Both are found by walking up from the thread's folder to the home folder,
// so a thread started in a package of a monorepo still gets the project's. A
// thread in projects (projects.ts) gets the built-in panels of every folder of
// those projects too, tagged with the folder and project: a thread in
// ~/dev/me/misc that's about Poddle gets Poddle's dashboard.
//
// A worktree.json is only listed as `untrusted`, and says nothing, until you
// trust it (patch-trust.ts), so opening a thread in someone else's repo runs
// none of it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { loginShell } from './system-tools.ts';
import { isDirectory } from './fsutil.ts';
import { looksRunnable } from './script-trust.ts';
import { CLICKS_ONLY_NOTE, clicksOnly, IS_WINDOWS, realPath, realPathSync } from './platform.ts';
import type { Action, ImageRef, Panel, PanelItem, PatchInfo } from './protocol.ts';
import { LIMITS } from './protocol.ts';
import { imageRefFor } from './media.ts';
import { FolderCache } from './folder-cache.ts';
import { hasLineBreak, stripEnvComment } from './linear-text.ts';
import { automaticCommand, patchFolderOf, TRUST_ALL, worktreeOf, type PatchGate, type TrustVerdict } from './patch-trust.ts';
import { folderHolding, parseWorktreeJson, readWorktreeJsonBytes, WORKTREE_JSON_ID, worktreeJsonIn } from './worktree-json.ts';
import { realpath, isFile } from './module-scan.ts';
import { digestOf } from './trusted-fs.ts';
import { inBackground } from './background.ts';
import { CUT_LOOKAHEAD, cutWhole, safeEnd, safeEndOfPartial } from './safe-cut.ts';
import { groupAlive, killGroup } from './proc.ts';
import type { PluginSignIn } from './plugin-sign-ins.ts';

export const CONVEX_DASHBOARD = 'https://dashboard.convex.dev';
// `npx convex dev` on an anonymous (no account) deployment serves the
// dashboard itself, from this port unless it's taken.
export const CONVEX_LOCAL_DASHBOARD = 'http://127.0.0.1:6790';

// Everything a thread's folder and its plugins give it.
export type PatchSet = { panels: Panel[]; actions: Action[]; patches: PatchInfo[] };
export const EMPTY_PATCH_SET: PatchSet = { panels: [], actions: [], patches: [] };

type Builtin = { info: PatchInfo; panels: Panel[] };

// What a worktree.json says: the repo gives each new thread a git worktree of
// its own (docs/thread-worktrees.md, worktrees.ts). Not part of PatchSet:
// only the thread's own folder chain counts, which findWorktreePatch reads.
// `keep` lists build caches (folders inside the repo) that make a
// worktree worth reusing: SwiftPM's .build only helps in the folder it was
// built in, so a fresh worktree builds from cold. With `keep`, an archived
// thread's worktree is set aside, those folders and all, for the next
// thread rather than removed (worktrees.ts, "spares").
// `teardown` runs in the worktree's root when its thread is archived or
// deleted, before the cleanup, landed or not: for what setup made outside
// the folder (a Convex deployment per worktree, elie-h's fork, 6 Nov), as a
// branch landed by a squashed PR never counts as merged here.
// `setupRun` and `teardownRun` are `setup` and `teardown` as they run, for
// one trusted by its hash (bindAutomatic); absent, they run as written.
// `heldSetup` is a setup the runner doesn't run (platform.ts, clicksOnly): the
// thread's agent is asked to, unless `heldProblem` says why not.
type WorktreeConfig = { setup?: string; check?: string; teardown?: string; keep?: string[]; setupRun?: string; teardownRun?: string; heldSetup?: string; heldProblem?: string };

// A folder of one of the thread's projects.
export type ProjectFolder = { folder: string; projectId: string };

export async function loadPatchSet(
  cwd: string,
  home: string = os.homedir(),
  projectFolders: ProjectFolder[] = [],
  dirs: FolderCache = new FolderCache(),
  gate: PatchGate = TRUST_ALL,
): Promise<PatchSet> {
  const roots = projectRoots(cwd, projectFolders);
  // Everything below reads the disk through dirs, synchronously; this
  // reads it first without blocking, so those reads are all hits.
  await warmReads(dirs, cwd, home, roots);
  // The thread's own panels come first, then its projects'.
  const set = builtinSet(cwd, home, roots, dirs);
  for (const file of worktreeJsons(cwd, home, dirs)) set.patches.push({ ...(await loadWorktreeJson(file, dirs, gate)).info, id: freeId(set, WORKTREE_JSON_ID, folderHolding(file)) });
  return set;
}

function builtinSet(cwd: string, home: string, roots: ProjectFolder[], dirs: FolderCache): PatchSet {
  const set: PatchSet = { panels: [], actions: [], patches: [] };
  for (const b of builtins(cwd, home, roots, dirs)) addBuiltin(set, b);
  nameClashingPanels(set, cwd);
  return set;
}

// Reads, off the event loop, what loadPatchSet's walk will ask dirs for:
// each folder from the thread's own (and its projects') up to home, their
// worktree.json's times and the Convex projects' .env files.
async function warmReads(dirs: FolderCache, cwd: string, home: string, roots: ProjectFolder[]): Promise<void> {
  const chain = new Set<string>([path.resolve(home)]);
  for (const start of [cwd, ...roots.map((r) => r.folder)]) {
    findUp(start, home, (d) => {
      chain.add(d);
      return false;
    });
  }
  await dirs.warmFolders(chain);
  await dirs.warmFolders([...chain].map((d) => path.dirname(worktreeJsonIn(d))).filter((d) => dirs.isDir(d)));
  await Promise.all([
    dirs.warmMtimes(worktreeJsons(cwd, home, dirs)),
    dirs.warmTexts([...chain].filter((d) => isConvexProject(d, dirs)).flatMap((d) => ENV_FILES.map((f) => path.join(d, f)))),
  ]);
}

// The project folders that add anything: not the thread's own folder or
// one it's inside (its own chain already covers those), each once. For a
// thread in a worktree, a project folder in that repo's main checkout is
// read from the worktree's copy: the main checkout is the same repo on
// another branch, and loading both showed every chip twice (30 Oct).
export function projectRoots(cwd: string, projectFolders: ProjectFolder[]): ProjectFolder[] {
  const own = path.resolve(cwd);
  const worktree = projectFolders.length > 0 ? worktreeOf(own) : undefined;
  const out: ProjectFolder[] = [];
  for (const pf of projectFolders) {
    const folder = worktree ? inWorktree(path.resolve(pf.folder), worktree, own) : path.resolve(pf.folder);
    if (isInside(own, folder) || out.some((r) => r.folder === folder)) continue;
    out.push({ folder, projectId: pf.projectId });
  }
  return out;
}

// `folder`'s place in the thread's worktree when it's in the worktree's
// main checkout and the worktree has it too, else `folder`. Written from
// the thread's own folder as given, not its real path, so it walks up to
// home the way `own` does (/tmp and /private/tmp are one folder to git).
function inWorktree(folder: string, worktree: { top: string; main: string }, own: string): string {
  let real: string;
  try {
    real = realPathSync(folder);
  } catch {
    return folder;
  }
  if (!isInside(real, worktree.main)) return folder;
  let ownReal: string;
  try {
    ownReal = realPathSync(own);
  } catch {
    return folder;
  }
  const top = path.resolve(own, path.relative(ownReal, worktree.top));
  const twin = path.join(top, path.relative(worktree.main, real));
  return fs.existsSync(twin) ? twin : folder;
}

// The built-in panels: the thread's folder's, then each project folder's
// that isn't the same project as one already found.
function builtins(cwd: string, home: string, roots: ProjectFolder[], dirs: FolderCache): Builtin[] {
  const out: Builtin[] = [];
  const found = new Set<string>();
  const add = (start: string, root?: ProjectFolder) => {
    const convexDir = findUp(start, home, (d) => isConvexProject(d, dirs));
    if (convexDir && !found.has('convex@' + convexDir)) {
      found.add('convex@' + convexDir);
      out.push(inFolder({ info: { id: 'convex', source: 'builtin' }, panels: [convexPanel(convexDir, dirs)] }, root, convexDir));
    }
    const xcodeDir = findUp(start, home, (d) => hasXcodeProject(d, dirs));
    if (xcodeDir && !found.has('xcode@' + xcodeDir)) {
      found.add('xcode@' + xcodeDir);
      out.push(inFolder({ info: { id: 'xcode', source: 'builtin' }, panels: [simulatorPanel(xcodeDir)] }, root, xcodeDir));
    }
  };
  add(cwd);
  for (const root of roots) add(root.folder, root);
  return out;
}

// Tags what a project folder gives with where it came from. The thread's own
// is left as it was.
function inFolder(b: Builtin, root: ProjectFolder | undefined, folder: string): Builtin {
  if (!root) return b;
  const tag = { projectId: root.projectId };
  return { info: { ...b.info, folder, ...tag }, panels: b.panels.map((p) => ({ ...p, ...tag })) };
}

// Adds one to the set; one whose name is already taken gets its folder's
// name in front ("web:convex"), and so do its panels' ids.
function addBuiltin(set: PatchSet, { info, panels }: Builtin): void {
  const id = freeId(set, info.id, info.folder);
  set.patches.push({ ...info, id });
  set.panels.push(...panels.map((p) => ({ ...p, id: id + p.id.slice(info.id.length), patch: id })));
}

function freeId(set: PatchSet, id: string, folder: string | undefined): string {
  const taken = (x: string) => set.patches.some((p) => p.id === x);
  if (!taken(id)) return id;
  const named = `${folder ? path.basename(folder) : 'other'}:${id}`;
  let free = named;
  for (let n = 2; taken(free); n++) free = `${named}-${n}`;
  return free;
}

// Panels that would share a title, like the Convex dashboards of two of a
// project's folders, get their folder's name after it ("Convex · web"), so
// the tabs and rail buttons say which is which. A thread's own have no
// folder of their own and count as the thread's.
function nameClashingPanels(set: PatchSet, cwd: string): void {
  const folderOf = (panel: Panel): string => set.patches.find((p) => p.id === panel.patch)?.folder ?? cwd;
  const byTitle = new Map<string, Panel[]>();
  for (const panel of set.panels) byTitle.set(panel.title, [...(byTitle.get(panel.title) ?? []), panel]);
  for (const [title, panels] of byTitle) {
    if (panels.length < 2) continue;
    const folders = panels.map(folderOf);
    // Two folders with the same name (a repo and its worktree, say) take
    // their parent's name too.
    const names = folders.map((f) => path.basename(f));
    const label = (f: string, i: number) =>
      names.filter((n) => n === names[i]).length > 1 ? `${path.basename(path.dirname(f))}/${names[i]}` : names[i];
    panels.forEach((panel, i) => {
      set.panels[set.panels.indexOf(panel)] = { ...panel, title: `${title} · ${label(folders[i], i)}` };
    });
  }
}

// Whether `dir` is `parent` or somewhere under it.
// A child named "..foo" is inside (path-inside-property.test.ts).
export function isInside(dir: string, parent: string): boolean {
  const rel = path.relative(parent, dir);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// The `.threadbear/worktree.json` of each folder from `cwd` up, the nearest
// last. Not home's: worktrees are a repo's own choice.
function worktreeJsons(cwd: string, home: string, dirs: FolderCache): string[] {
  const out: string[] = [];
  findUp(cwd, home, (dir) => {
    const file = worktreeJsonIn(dir);
    if (dirs.exists(file) && realpath(dir) !== realpath(home)) out.unshift(file);
    return false;
  });
  return out;
}

// One worktree.json as the thread's list has it, and what it says once it's
// trusted.
type Loaded = { info: PatchInfo; worktree?: WorktreeConfig };

async function loadWorktreeJson(file: string, dirs: FolderCache, gate: PatchGate): Promise<Loaded> {
  const info: PatchInfo = { id: WORKTREE_JSON_ID, source: 'project', file };
  const failed = (error: string): Loaded => ({ info: { ...info, error } });
  if (dirs.mtimeMs(file) === undefined) return failed(`can't read ${file}`);
  try {
    const verdict = await gate.check(file);
    // One trust can't check is an error, not a question: there's no
    // version of it to say yes to (patch-trust.ts).
    if (!verdict.trusted && verdict.reason === 'unchecked') return failed(`Not run: ${verdict.problem}`);
    if (!verdict.trusted) return { info: { ...info, untrusted: verdict.reason, hash: verdict.hash, ...(verdict.changes ? { changes: verdict.changes } : {}) } };
    if (verdict.hash) {
      const placed = patchFolderOf(file);
      if ('problem' in placed) return failed(`Not run: ${placed.problem}`);
    } else if (verdict.files) return failed("Not run: Threadbear didn't say which version it checked.");
    const read = readWorktreeJson(file, verdict.digests);
    if ('problem' in read) return failed(read.problem);
    const bound = bindAutomatic(read.worktree, file, verdict);
    if ('problem' in bound) return failed(bound.problem);
    return { info: { ...info, ...(bound.skipped ? { liveError: CLICKS_ONLY_NOTE } : {}) }, worktree: bound.worktree };
  } catch (e) {
    return failed(firstLine(e));
  }
}

// What it says, read as the bytes trust looked at. Anything malformed is an
// error for the whole file: a half-read one would be confusing.
function readWorktreeJson(file: string, digests?: Record<string, string>): { worktree: WorktreeConfig } | { problem: string } {
  const bytes = readWorktreeJsonBytes(file);
  if (digests && digests[realPathSync(file)] !== digestOf('sha256', bytes)) return { problem: 'Not run: it changed as it was being read.' };
  const parsed = parseWorktreeJson(bytes);
  if ('problem' in parsed) return parsed;
  const worktree: WorktreeConfig = {};
  for (const key of ['setup', 'check', 'teardown'] as const) {
    const raw = Object.hasOwn(parsed.value, key) ? parsed.value[key] : undefined;
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || !raw.trim()) return { problem: `worktree.${key} should be a command.` };
    worktree[key] = raw;
  }
  const keep = Object.hasOwn(parsed.value, 'keep') ? parsed.value.keep : undefined;
  if (keep !== undefined) {
    const relative = (p: unknown) => typeof p === 'string' && p.trim() !== '' && !path.isAbsolute(p) && !p.split('/').includes('..');
    if (!Array.isArray(keep) || !keep.length || !keep.every(relative)) return { problem: 'worktree.keep should be a list of folders inside the repo, like "desktop/target".' };
    worktree.keep = keep as string[];
  }
  return { worktree };
}

// The version each bound automatic command (a setup's `setupRun`, a teardown's
// `teardownRun`) was approved by, so the runner can check the file still
// hashes to it just before running it: a script runs from the folder, not
// from the bytes that were hashed.
const boundBy = new Map<string, { file: string; hash: string }>();
export function automaticTrust(run: string): { file: string; hash: string } | undefined {
  return boundBy.get(run);
}

// The setup and teardown as they'll run: each must be one hashed script and
// plain words (automaticCommand), or the whole file is refused with why. Those
// scripts are outside `.threadbear/`, where an agent that asks first may
// write, so they're held to the bytes you approved, checked again just before
// each runs (automaticTrust, PatchTrustStore.verify). One that's trusted
// whatever it holds (no `files`) runs as written.
function bindAutomatic(worktree: WorktreeConfig, file: string, { files, blocked, hash }: Extract<TrustVerdict, { trusted: true }>): { worktree: WorktreeConfig; skipped?: boolean } | { problem: string } {
  if (!files) return { worktree };
  const folder = folderHolding(file);
  // Windows, for now (platform.ts, clicksOnly): nothing of a trusted repo's
  // runs by itself. Its setup and teardown go, not just their bound form: one
  // without it runs as written (runner/worktrees.ts).
  if (hash && clicksOnly()) {
    // Kept aside for the thread's agent to run (setUpWorktree). Not held to
    // automaticCommand's rule, which is for what runs with nobody there: on
    // Windows that refuses any script that runs npm. But a file it names has
    // to be one that was approved: the look at what it runs stops at npm
    // (Codex's review, 25 Dec 2026).
    const { setup, teardown, ...rest } = worktree;
    const unseen = setup ? uncoveredFile(setup, folder, files) : undefined;
    return {
      worktree: { ...rest, ...(setup ? { heldSetup: setup } : {}), ...(unseen ? { heldProblem: `trusting it doesn't cover ${unseen}. Write it as ./${unseen}, or put the steps in one script.` } : {}) },
      skipped: Boolean(teardown),
    };
  }
  const out = { ...worktree };
  for (const part of ['setup', 'teardown'] as const) {
    const command = worktree[part];
    if (!command) continue;
    const bound = automaticCommand(command, folder, files, blocked);
    if ('problem' in bound) return { problem: `Not run: its worktree ${part} ${bound.problem}` };
    if (hash) boundBy.set(bound.run, { file, hash });
    out[`${part}Run`] = bound.run;
  }
  return { worktree: out };
}

// A script inside the repo that a command names and `files` (what was hashed)
// doesn't have, as the command would write it from `folder`. Looked for from
// each folder it names too (`cd web && node setup.mjs`), and as node finds
// one (`node scripts/setup`). A data file (`cp .env.example .env`) is no
// script, and never hashed.
function uncoveredFile(command: string, folder: string, files: string[]): string | undefined {
  const known = new Set(files.map((f) => realPath(f)));
  const top = realPath(folder);
  const quoted = [...command.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]!);
  const words = [...new Set([...quoted, ...command.split(/[\s"'`;&|()<>=]+/)])].filter(Boolean);
  const from = [folder, ...words.map((w) => path.resolve(folder, w)).filter((d) => isInside(d, folder) && isDirectory(d))];
  for (const dir of from) {
    for (const word of words) {
      for (const ext of ['', '.js', '.mjs', '.cjs', '.ts']) {
        const at = path.resolve(dir, word + ext);
        if (!isFile(at) || !looksRunnable(at)) continue;
        const real = realPath(at);
        if (isInside(real, top) && !known.has(real)) return path.relative(folder, at).split(path.sep).join('/');
      }
    }
  }
  return undefined;
}

// What gives a thread in `cwd` its own worktree: the first
// `.threadbear/worktree.json` from `cwd` up that can be used. Project folders
// never count: worktrees are a repo's own choice. `folder` holds the
// `.threadbear/`.
export type WorktreePatch = WorktreeConfig & { patch: string; file: string; folder: string };

export async function findWorktreePatch(
  cwd: string,
  home: string = os.homedir(),
  dirs: FolderCache = new FolderCache(),
  gate: PatchGate = TRUST_ALL,
  strict = false,
): Promise<WorktreePatch | undefined> {
  for (const file of worktreePatchFiles(cwd, home, dirs)) {
    const found = await readWorktreePatch(file, dirs, gate);
    if (!('error' in found)) return found;
    if (strict) throw new Error(`${file}: ${found.error}`);
  }
  return undefined;
}

// What one says, or `error` when it can't be used (untrusted, or refused), for
// saying why setup didn't run.
export async function readWorktreePatch(file: string, dirs: FolderCache = new FolderCache(), gate: PatchGate = TRUST_ALL): Promise<WorktreePatch | { error: string }> {
  const { info, worktree } = await loadWorktreeJson(file, dirs, gate);
  if (info.error) return { error: info.error };
  if (!worktree) return { error: "it isn't a version you've trusted." };
  return { ...worktree, patch: info.id, file, folder: folderHolding(file) };
}

// The files findWorktreePatch would read, nearest folder first.
// Synchronous, so a thread with none can start without waiting.
export function worktreePatchFiles(cwd: string, home: string = os.homedir(), dirs: FolderCache = new FolderCache()): string[] {
  return worktreeJsons(cwd, home, dirs).reverse();
}

// At most ERROR_LINE_CHARS: it goes to clients.
const ERROR_LINE_CHARS = 500;
function firstLine(e: unknown): string {
  const text = String((e as Error)?.message ?? e);
  const line = text.split('\n').find((l) => l.trim()) ?? 'Unknown error';
  return line.length > ERROR_LINE_CHARS ? `${cutWhole(line, ERROR_LINE_CHARS)}…` : line;
}

// The built-in panels alone, synchronous: what the first summary of a thread
// shows before its folder has been read.
export function projectPanels(cwd: string, home: string = os.homedir(), projectFolders: ProjectFolder[] = [], dirs: FolderCache = new FolderCache()): Panel[] {
  return builtinSet(cwd, home, projectRoots(cwd, projectFolders), dirs).panels;
}

// The Convex dashboard for the project's deployment. `.env.local` (what
// `convex dev` writes) wins over `.env`.
function convexPanel(dir: string, dirs: FolderCache): Panel {
  const deployment = readEnvValue(dir, 'CONVEX_DEPLOYMENT', dirs);
  const selfHostedUrl = readEnvValue(dir, 'CONVEX_SELF_HOSTED_URL', dirs);
  const { url, note } = convexSelfHostedDashboard(selfHostedUrl) ?? convexDashboardUrl(deployment);
  const panel: Panel = { id: 'convex.dashboard', title: 'Convex', kind: 'url', url, icon: 'cylinder.split.1x2', patch: 'convex' };
  if (note) panel.note = note;
  // A project on a self-hosted backend, whatever its port, isn't on a
  // deployment left in an env file from before the move to it.
  const embed = selfHostedUrl ? undefined : convexEmbed(deployment, readEnvWhere(dir, (name) => /(^|_)CONVEX_URL$/.test(name), dirs));
  if (embed) panel.convex = { ...embed, ...convexProjectOf(dir, dirs) };
  return panel;
}

// The team and project `convex dev` notes after CONVEX_DEPLOYMENT
// ("dev:happy-otter-123 # team: mike, project: walkies"), so the panel can
// say which project a deployment belongs to: its name alone doesn't.
function convexProjectOf(dir: string, dirs: FolderCache = new FolderCache()): { team?: string; project?: string } {
  for (const file of ENV_FILES) {
    const text = dirs.text(path.join(dir, file));
    if (text === undefined) continue;
    const line = text.split(/\r?\n/).find((l) => /^\s*(?:export\s+)?CONVEX_DEPLOYMENT\s*=/.test(l));
    if (!line) continue;
    const m = /#\s*team:\s*([\w-]+)\s*,\s*project:\s*([\w-]+)/.exec(line);
    return m ? { team: m[1], project: m[2] } : {};
  }
  return {};
}

// What the Mac app needs to show Convex's embedded dashboard, which takes a
// deploy key instead of a login (docs/protocol/patches.md, "The Convex panel"). A
// cloud deployment at its own convex.cloud address, or a local one
// (`local:`, a project's deployment that `convex dev` runs on this Mac) at
// its loopback address. Before 11 Dec 2026 a local one got Convex's own
// dashboard instead, whose sign-in can't finish in the panel: its Continue
// with Google went to the browser and failed there. An anonymous one has
// the dashboard `convex dev` serves.
function convexEmbed(deployment: string | undefined, deploymentUrl: string | undefined): Panel['convex'] {
  const name = convexDeploymentName(deployment);
  if (!name || deployment!.startsWith('anonymous:') || !deploymentUrl) return undefined;
  // The CLI names every local deployment local-<team>-<project>, which no
  // cloud one is called: a local one under a cloud one's name could
  // otherwise share that one's page in the app, and its place in the menu.
  const url = !deployment!.startsWith('local:') ? convexCloudUrl(name, deploymentUrl)
    : name.startsWith('local-') ? convexLocalUrl(deploymentUrl) : undefined;
  return url ? { deployment: name, deploymentUrl: url } : undefined;
}

// A local deployment's address as the Convex CLI writes it,
// `http://127.0.0.1:<port>`, or nothing. Only this Mac's own loopback
// address: the panel hands it the deployment's admin key, and the URL comes
// from a project's env file, which a cloned repo writes.
export function convexLocalUrl(url: string): string | undefined {
  try {
    const u = new URL(url);
    const own = u.protocol === 'http:' && u.hostname === '127.0.0.1' && !!u.port && !u.username && !u.password;
    return own ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

// The deployment's own Convex cloud address (`<name>.convex.cloud`, or with
// a region, `<name>.eu-west-1.convex.cloud`), or nothing. The panel hands
// this URL a deploy key, and the URL comes from a project's env file, which
// a cloned repo writes: one naming your deployment but someone else's
// server would otherwise get your key sent there. A custom domain gets no
// embedded dashboard, just the link to Convex's.
export function convexCloudUrl(deployment: string, url: string): string | undefined {
  try {
    const u = new URL(url);
    const own = u.protocol === 'https:' && !u.username && !u.password && !u.port
      && new RegExp(`^${deployment}(\\.[a-z0-9-]+)?\\.convex\\.cloud$`).test(u.hostname);
    return own ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

// The name in a CONVEX_DEPLOYMENT ("dev:happy-otter-123"), if it looks like
// one. It ends up in a command line and a file name, so nothing else passes.
// A local one has an underscore where its team's or project's name has a
// hyphen ("local-alex-my_app").
export function convexDeploymentName(deployment: string | undefined): string | undefined {
  const name = deployment?.slice(deployment.indexOf(':') + 1);
  return name && /^[a-z0-9_]+(-[a-z0-9_]+)*$/.test(name) ? name : undefined;
}

// Mirrors the CLI's own `convex dashboard`: every deployment type is a
// page on dashboard.convex.dev, except an anonymous local one, which the
// CLI serves itself while `convex dev` runs.
export function convexDashboardUrl(deployment: string | undefined): { url: string; note?: string } {
  if (!deployment) return { url: CONVEX_DASHBOARD, note: 'No deployment in .env.local yet' };
  const colon = deployment.indexOf(':');
  const type = colon >= 0 ? deployment.slice(0, colon) : '';
  const name = colon >= 0 ? deployment.slice(colon + 1) : deployment;
  if (!name) return { url: CONVEX_DASHBOARD };
  if (type === 'anonymous') return { url: CONVEX_LOCAL_DASHBOARD, note: `${name}, local; the dashboard is up while convex dev runs` };
  return { url: `${CONVEX_DASHBOARD}/d/${encodeURIComponent(name)}`, note: type ? `${name} (${type})` : name };
}

// A self-hosted backend's own dashboard, which dashboard.convex.dev can't
// show. It sits beside the API on its companion port: 6791 beside 3210 in
// Convex's self-hosting setup, 16791 beside 13210 in Threadbear's
// (docs/self-hosting.md). Another port: no dashboard known.
export function convexSelfHostedDashboard(backend: string | undefined): { url: string; note: string } | undefined {
  let u: URL;
  try {
    u = new URL(backend ?? '');
  } catch {
    return undefined;
  }
  const port = ({ '3210': '6791', '13210': '16791' } as Record<string, string>)[u.port];
  if (!port || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return undefined;
  u.port = port;
  return { url: u.origin, note: `self-hosted, ${u.hostname}` };
}

// A folder with its functions in convex/ and a package.json or convex.json
// beside them. A bare folder called convex isn't enough: ~/dev/convex is a
// folder of repos, and every thread under ~/dev got a dashboard panel.
export function isConvexProject(dir: string, dirs: FolderCache = new FolderCache()): boolean {
  if (!dirs.isDir(path.join(dir, 'convex'))) return false;
  return dirs.exists(path.join(dir, 'package.json')) || dirs.exists(path.join(dir, 'convex.json'));
}

function simulatorPanel(dir: string): Panel {
  return { id: 'xcode.simulator', title: 'Simulator', kind: 'image', icon: 'iphone', patch: 'xcode', note: path.basename(dir) };
}

function hasXcodeProject(dir: string, dirs: FolderCache): boolean {
  return dirs.names(dir).some((n) => n.endsWith('.xcodeproj') || n.endsWith('.xcworkspace'));
}

// The first folder from `start` up to and including `home` (or the root)
// that passes `test`. Folders above home are never a project of Mike's.
export function findUp(start: string, home: string, test: (dir: string) => boolean): string | undefined {
  let dir = path.resolve(start);
  const stopAt = path.resolve(home);
  for (;;) {
    if (test(dir)) return dir;
    if (dir === stopAt) return undefined;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

// A dotenv value by name, unquoted; `.env.local` then `.env`. Only the one
// line is returned, never the file: the rest may hold secrets (a runner's
// FolderCache keeps the text in memory for a few seconds, nowhere else).
const ENV_FILES = ['.env.local', '.env'];

export function readEnvValue(dir: string, name: string, dirs: FolderCache = new FolderCache()): string | undefined {
  return readEnvWhere(dir, (n) => n === name, dirs);
}

// The first value whose name passes `test`: CONVEX_URL is VITE_CONVEX_URL,
// NEXT_PUBLIC_CONVEX_URL and so on, depending on the framework.
function readEnvWhere(dir: string, test: (name: string) => boolean, dirs: FolderCache = new FolderCache()): string | undefined {
  for (const file of ENV_FILES) {
    const text = dirs.text(path.join(dir, file));
    if (text === undefined) continue;
    const value = parseEnvWhere(text, test);
    if (value !== undefined) return value;
  }
  return undefined;
}

export function parseEnvValue(text: string, name: string): string | undefined {
  return parseEnvWhere(text, (n) => n === name);
}

// The file is a cloned repo's, so nothing here may take longer than the
// text is long (linear-text.ts): `/\s+#.*$/` on a value of a few MB of
// spaces froze the runner (Gautam's scan, F9).
function parseEnvWhere(text: string, test: (name: string) => boolean): string | undefined {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!m || !test(m[1])) continue;
    // What `\s*(.*)$` took: a line break left in the value (a lone \r)
    // was no match.
    const rest = line.slice(m[0].length).trimStart();
    if (hasLineBreak(rest)) continue;
    let value = rest.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      // An unquoted value ends at a comment.
      value = stripEnvComment(value).trim();
    }
    return value;
  }
  return undefined;
}

// ------------------------------------------------------------- rendering

export type PanelRender = { image?: ImageRef; items?: PanelItem[]; note?: string; signIn?: PluginSignIn[] };

// A plugin panel's summary as the card's text: a string, or a list of
// lines (empty ones dropped), at most SUMMARY_LINES lines of 120 characters.
const SUMMARY_LINES = 4;
export function summaryText(v: unknown): string | undefined {
  const lines = (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [])
    .filter((l): l is string => typeof l === 'string')
    .map((l) => cutWhole(l.trim(), 120))
    .filter(Boolean)
    .slice(0, SUMMARY_LINES);
  return lines.length ? lines.join('\n') : undefined;
}

// A plugin panel's badge as a count: a number, a numeric string or a
// list (its length), rounded down; nothing for zero or less.
export function badgeCount(v: unknown): number | undefined {
  const n = Array.isArray(v) ? v.length : typeof v === 'string' && v.trim() ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.min(Math.floor(n), 9999);
}

export function panelItem(raw: unknown): PanelItem | undefined {
  if (typeof raw === 'string') return raw.trim() ? { title: cutWhole(raw.trim(), 300) } : undefined;
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.title !== 'string' || !r.title.trim()) return undefined;
  const item: PanelItem = { title: cutWhole(r.title.trim(), 300) };
  for (const k of ['detail', 'url', 'path', 'icon'] as const) if (typeof r[k] === 'string' && (r[k] as string).trim()) item[k] = cutWhole((r[k] as string).trim(), 2000);
  if (r.tone === 'attention' || r.tone === 'failed' || r.tone === 'warning' || r.tone === 'working' || r.tone === 'done') item.tone = r.tone;
  if (typeof r.section === 'string' && r.section.trim()) item.section = cutWhole(r.section.trim(), 80);
  if (typeof r.trailing === 'string' && r.trailing.trim()) item.trailing = cutWhole(r.trailing.trim(), 24);
  return item;
}

// Takes a screenshot of the booted simulator into `file` (PNG). The real
// one runs simctl; tests pass their own.
export type Screenshot = (file: string) => Promise<void>;

export const simctlScreenshot: Screenshot = (file) =>
  new Promise((resolve, reject) => {
    execFile('xcrun', ['simctl', 'io', 'booted', 'screenshot', '--type=png', file], { timeout: 15_000 }, (err, _out, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve();
    });
  });

// An image panel's picture, drawn fresh each time it's asked for. The
// Simulator panel is the last screenshot of the booted device; with none
// booted there's only a note. The file is the same each time (one per
// thread and panel, under `dir`), so a thread never collects screenshots.
export async function renderPanel(panel: Panel, dir: string, screenshot: Screenshot = simctlScreenshot): Promise<PanelRender> {
  if (panel.kind !== 'image') return { note: 'This panel has nothing to render.' };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${panel.id}.png`);
  const tmp = `${file}.tmp`;
  try {
    await screenshot(tmp);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    const message = String((e as Error)?.message ?? e);
    // simctl's wording when nothing is running.
    if (/no devices are booted|Unable to lookup in current state|booted/i.test(message)) {
      return { note: 'No simulator is booted. Build and run, or open Simulator.' };
    }
    return { note: `Couldn't take a screenshot: ${message.split('\n')[0]}` };
  }
  return { image: imageRefFor(file, 'image/png') };
}

// --------------------------------------------------------------- actions

export type CommandOutcome = { ok: boolean; exitCode?: number; text: string; truncated: boolean; durationMs: number };

// How long a command action may run. Long enough for a test suite, short
// enough that a dev server started by mistake doesn't hold on for ever.
const ACTION_TIMEOUT_MS = 10 * 60_000;
// How long what a command left running gets after SIGTERM before
// SIGKILL (runCommand's `killGroup`).
const KILL_GRACE_MS = 2000;

// Runs a command action's command in the thread's folder through a login
// shell (so Mike's PATH, nvm and the like apply, as in a terminal), with the
// thread's own variables, and collects what it printed. Tests pass a plain
// shell and a short timeout.
export function runCommand(
  command: string,
  // `background`: builds and tests (a worktree's setup, a plugin's checks) run
  // at background priority (background.ts). Buttons Mike presses don't.
  // `killGroup`: when the shell exits (or times out), end what it left
  // running too: SIGTERM to its whole process group, then SIGKILL to
  // whatever's still there after `killGraceMs`. A program that leaves the
  // group (setsid, setpgid, a daemon that forks away) isn't reached.
  opts: { cwd: string; env: Record<string, string | undefined>; shell?: string[]; timeoutMs?: number; background?: boolean; killGroup?: boolean; killGraceMs?: number },
): Promise<CommandOutcome> {
  const started = Date.now();
  const maxBytes = LIMITS.toolResultText;
  const [shellBin, ...shellArgs] = opts.shell ?? loginShell();
  const [bin, args] = opts.background ? inBackground(shellBin, [...shellArgs, command]) : [shellBin, [...shellArgs, command]];
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    // A little past the limit is read, so the cut back to it can be placed
    // where no secret is split (safe-cut.ts): what's kept goes to Convex in a
    // hook's message.
    const limit = maxBytes + CUT_LOOKAHEAD;
    const take = (chunk: Buffer) => {
      if (size >= limit) {
        truncated = true;
        return;
      }
      const room = limit - size;
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room));
        size += room;
        truncated = true;
      } else {
        chunks.push(chunk);
        size += chunk.length;
      }
    };
    let child;
    try {
      child = spawn(bin, args, { cwd: opts.cwd, env: (IS_WINDOWS ? { ...opts.env, CHERE_INVOKING: '1' } : opts.env) as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WINDOWS });
    } catch (e) {
      resolve({ ok: false, text: String((e as Error).message ?? e), truncated: false, durationMs: Date.now() - started });
      return;
    }
    const timeoutMs = opts.timeoutMs ?? ACTION_TIMEOUT_MS;
    let timedOut = false;
    let ending = false;
    // SIGTERM to the group, then SIGKILL once the grace is up if any of it
    // is still there (checked as it goes, so a group that's gone isn't
    // signalled again).
    const endGroup = () => {
      if (ending) return;
      ending = true;
      const pgid = child.pid!;
      // A program that left the group can hold our pipes open for as long
      // as it lives, and the command's answer would wait on it.
      const letGo = () => {
        setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
        }, 500).unref();
      };
      if (!killGroup(pgid, 'SIGTERM')) return letGo();
      const deadline = Date.now() + (opts.killGraceMs ?? KILL_GRACE_MS);
      const tick = setInterval(() => {
        const alive = groupAlive(pgid);
        if (alive && Date.now() < deadline) return;
        clearInterval(tick);
        if (alive) killGroup(pgid, 'SIGKILL');
        letGo();
      }, 50);
      tick.unref();
    };
    // At the limit, the whole process group (a shell's children too) gets
    // SIGTERM, then SIGKILL once the grace is up, whether or not
    // `killGroup` asked for that on exit too: a command that ignores
    // SIGTERM (`trap '' TERM`) never closed its pipes, and whatever waited
    // on it (a worktree's setup before the first turn, its teardown before
    // the cleanup, which messages, actions and handovers wait on) waited
    // for ever (Codex's review, 9 Nov).
    const timer = setTimeout(() => {
      timedOut = true;
      endGroup();
    }, timeoutMs);
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const finish = (code: number | null, error?: string) => {
      clearTimeout(timer);
      let text = Buffer.concat(chunks).toString('utf8');
      // What fits in the limit, cut where no secret is split; stopped reading
      // part way, never in the run reading stopped in either (safe-cut.ts).
      const fits = Buffer.byteLength(text, 'utf8') > maxBytes ? Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8').replace(/\uFFFD$/, '').length : text.length;
      if (truncated) text = text.slice(0, safeEndOfPartial(text, fits));
      else if (fits < text.length) {
        truncated = true;
        text = text.slice(0, safeEnd(text, fits));
      }
      if (error) text = text ? `${text}\n${error}` : error;
      if (timedOut) {
        const seconds = timeoutMs >= 10_000 ? String(Math.round(timeoutMs / 1000)) : String(timeoutMs / 1000);
        text = text.replace(/\n$/, '');
        text = `${text}${text ? '\n' : ''}Stopped after ${seconds} s.`;
      }
      resolve({
        ok: code === 0 && !timedOut && !error,
        exitCode: code ?? undefined,
        text,
        truncated,
        durationMs: Date.now() - started,
      });
    };
    child.on('error', (e) => finish(null, e.message));
    if (opts.killGroup) child.on('exit', endGroup);
    child.on('close', (code) => finish(code));
  });
}
