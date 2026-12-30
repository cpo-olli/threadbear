// Which project a folder is in, for where a plugin is on and where it's been
// started (docs/protocol/plugins.md, "Where it's on"): a repo's main checkout,
// with its worktrees counting as it, or a folder inside either, or a folder in
// no repo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realpath, repoTop } from './module-scan.ts';
import { worktreeOf } from './patch-trust.ts';
import { isInside } from './patches.ts';
import { isLocalPath } from './platform.ts';
import { globMatch } from './plugin-words.ts';
import { trueName } from './plugin-suggestions.ts';
import { parseCheckouts, type Checkout } from './worktrees.ts';

// Where `folder` is as if it were in the main checkout. A worktree counts only
// if the main checkout's own git names it back (patch-trust.ts mainCheckoutOf):
// a folder from a stranger can claim to be a worktree of anything.
function inMain(folder: string): { top: string; at: string } {
  const real = realpath(path.resolve(folder));
  const top = repoTop(real);
  const tree = worktreeOf(real);
  if (!tree) return { top, at: real };
  return { top: tree.main, at: path.join(tree.main, path.relative(tree.top, real)) };
}

/**
 * The checkouts of the repo `cwd` is in, from what `git worktree list
 * --porcelain` said there: its main one, and the worktrees that name it back.
 * The list is the repo's own say, and could name any folder there is.
 */
export function repoCheckouts(cwd: string, listed: string): Checkout[] {
  const main = inMain(cwd).top;
  // On Windows only looking at a network path sends that computer your login.
  return parseCheckouts(listed).filter((c) => isLocalPath(c.path) && fs.existsSync(c.path) && (realpath(c.path) === main || worktreeOf(c.path)?.main === main));
}

/** `folder` as it's kept: its real path, in the main checkout if it's in a worktree. */
export function mainProject(folder: string): string {
  return inMain(folder).at;
}

/**
 * The repo a plugin in `dir` belongs to: the one whose own `.threadbear` folder
 * it's kept in. It's on only there. Not your home folder's own, even with that
 * or something in it a link into a repo of your settings, nor a plugin that's a
 * repo of its own wherever it was cloned.
 */
export function repoOfPlugin(dir: string, home: string): string | undefined {
  const it = inItsOwn(dir);
  if (!it || !fs.existsSync(path.join(it.top, '.git'))) return undefined;
  // A whole repo linked there is yours, but not what's in its own `.threadbear`.
  const isYours = yours(home).map(inItsOwn).some((of) => of && isInside(it.at, of.at));
  return isYours ? undefined : it.top;
}

// Where a folder that's in its repo's own `.threadbear` is. As the disk has
// both, not as they're spelled: a Mac's finds a `.Threadbear` by that name too,
// and the repo can make `.threadbear` a link to another of its folders.
function inItsOwn(folder: string): { top: string; at: string } | undefined {
  const real = trueName(path.resolve(folder));
  return isInside(real, trueName(path.join(repoTop(real), '.threadbear'))) ? inMain(real) : undefined;
}

// Where your own plugins are, any of which can be a link.
function yours(home: string): string[] {
  const dir = path.join(home, '.threadbear');
  const plugins = path.join(dir, 'plugins');
  try {
    return [dir, plugins, ...fs.readdirSync(plugins).map((name) => path.join(plugins, name))];
  } catch {
    return [dir];
  }
}

/**
 * The project a Start pressed in `cwd` is for: its repo's main checkout, or the
 * folder itself outside a repo, your home folder being one not counting. None
 * for your home folder or one that holds it, which has every project of yours
 * in it.
 */
export function startsIn(cwd: string, home: string): string | undefined {
  const { top, at } = inMain(cwd);
  const holdsHome = (folder: string) => isInside(realpath(home), folder);
  if (!holdsHome(top)) return top;
  return holdsHome(at) ? undefined : at;
}

// A folder's true name, or its nearest parent's with the rest as it was said:
// an agent can take away the very folder it's in.
function onDisk(folder: string): string {
  for (let [at, rest] = [folder, '']; ; [at, rest] = [path.dirname(at), path.join(path.basename(at), rest)]) {
    if (fs.existsSync(at)) return path.join(trueName(at), rest);
    if (path.dirname(at) === at) return folder;
  }
}

/**
 * Whether an agent in `cwd` works on the files of the checkout `top`: it's in
 * there, in another repo kept in there too, or in a folder that holds it. Not in
 * a worktree of it, wherever that is. As the disk has both, since a Mac's finds
 * a folder in any capitals.
 */
export function worksIn(cwd: string, top: string): boolean {
  const [real, at] = [onDisk(path.resolve(cwd)), onDisk(top)];
  if (isInside(at, real)) return true;
  if (!isInside(real, at)) return false;
  const tree = worktreeOf(real);
  return !tree || tree.top === tree.main || trueName(tree.main) !== at;
}

// A real one, not a link to one.
function isFolder(at: string): boolean {
  try {
    return fs.lstatSync(at).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether the project a folder is in has one of a plugin's `where.files`. Each
 * folder is read once for all that's asked of it: every thread and every
 * plugin asks, again and again.
 */
export function whereFinder(home = os.homedir()): (cwd: string, files: string[]) => boolean {
  const names = new Map<string, string[]>();
  const tops = new Map<string, string>();
  const once = <T>(had: Map<string, T>, key: string, get: () => T): T => {
    if (!had.has(key)) had.set(key, get());
    return had.get(key)!;
  };
  const inFolder = (folder: string) => once(names, folder, () => {
    try {
      return fs.readdirSync(folder);
    } catch {
      return [];
    }
  });
  const hasFile = (cwd: string, file: string) => {
    const parts = file.split('/');
    const name = parts.pop()!;
    // Your home folder being a repo (of your settings, say) makes nothing in it one project.
    let folder = once(tops, cwd, () => {
      const real = realpath(cwd);
      const top = repoTop(real);
      return isInside(realpath(home), top) ? real : top;
    });
    for (const part of parts) {
      // By its own name, so in the same capitals on every computer, and not through a link to somewhere else.
      if (!inFolder(folder).includes(part)) return false;
      folder = path.join(folder, part);
      if (!isFolder(folder)) return false;
    }
    return inFolder(folder).some((n) => globMatch(name, n));
  };
  return (cwd, files) => files.some((f) => hasFile(cwd, f));
}

/**
 * Whether a thread in `cwd` is in one of `projects`. In the same repo as it
 * too, so a stranger's repo cloned inside a project isn't that project, nor
 * is every repo under a folder of repos.
 */
export function projectHas(projects: string[], cwd: string): boolean {
  if (!projects.length) return false;
  const here = inMain(cwd);
  const isRepo = (top: string) => fs.existsSync(path.join(top, '.git'));
  return projects.some((p) => {
    const rel = path.relative(p, here.at);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
    const its = repoTop(p);
    // Outside a repo repoTop gives the folder itself back, so no top to compare.
    return isRepo(its) || isRepo(here.top) ? its === here.top : true;
  });
}
