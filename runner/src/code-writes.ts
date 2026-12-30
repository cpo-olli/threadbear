// Files an agent's Edit or Write turns into code that runs by itself
// (docs/protocol/trust.md, "Agent writes that run as code").
//
// A repo's worktree setup runs unasked once it's trusted, and so does what
// its .threadbear folder's plugins do once they're on; a folder's Claude
// Code settings start hooks and MCP servers. So
// in a thread that isn't on Full access, writing one is running code, and
// the permission to edit a file mustn't stand in for permission to run it
// (Gautam's scan, 6 Nov: F1, F4). In Ask and Auto, an edit of one of these
// always asks, with no "Always allow", whatever the thread's rules or the
// auto classifier would say, and what it writes isn't trusted: Mike trusts
// it in Setup and hooks. On Full access nothing changes, as the agent could
// run anything there already.
import fs from './trusted-fs.ts';
import os from 'node:os';
import path from 'node:path';
import { IS_WINDOWS } from './platform.ts';

// Said on the approval card, after the edit's own title.
export const RUNS_AS_CODE = 'Threadbear runs this file as code';

// Said instead when this file isn't known to run, but a teardown or a
// schedule's check does something Threadbear can't follow, so any edit might
// be what it runs. The card asks the same; it just doesn't claim more than that.
export const MAYBE_RUNS_AS_CODE = "Threadbear can't tell whether this file runs as code";

// Whether a write runs as code, or might: 'unsure' is the catch-all above.
export type CodeWrite = boolean | 'unsure';

// What the approval card says for a write that asks.
export const codeWriteNote = (kind: CodeWrite): string => (kind === 'unsure' ? MAYBE_RUNS_AS_CODE : RUNS_AS_CODE);

// What a PreToolUse hook tells the CLI when it makes such an edit ask.
export const codeWriteReason = (kind: CodeWrite): string => `${codeWriteNote(kind)}, so it always asks outside Full access.`;

// By name alone, wherever it is: anything in a `.threadbear` folder (a
// repo's worktree.json and plugins, home's), Claude Code settings
// (`.claude/settings.json`, `settings.local.json` and the like, home's
// included) and an `.mcp.json`. The runner adds the scripts a worktree.json
// and the thread folder's Claude settings name (writeRunsAsCode).
export function runsAsCodeByName(file: string, home: string = os.homedir()): boolean {
  // By the name as written and as the disk has it, without case: on macOS
  // `.Threadbear/Worktree.json` is the same file as `.threadbear/worktree.json`;
  // a symlink to one writes it, and one that is a symlink runs what its name
  // says. The runner adds what such a link points at (writeRunsAsCode).
  const homeDir = path.join(path.resolve(home), '.threadbear');
  const homes = [homeDir.toLowerCase(), canonicalPath(homeDir).toLowerCase()];
  // A named stream (x.dat:task.js) on Windows: a setup can run one, and the
  // name it's checked by below drops the stream, so a write to one asks
  // whatever it's called (Codex's review, 18 Nov 2026). The default stream
  // (x.ts::$DATA) is the file itself, and is checked as that.
  if (IS_WINDOWS && hasNamedStream(file)) return true;
  // On Windows also the name as the file system reads it (windowsFileName).
  const asked = IS_WINDOWS ? [file, windowsFileName(file)] : [file];
  return asked.flatMap((f) => [path.resolve(f), canonicalPath(f)]).some((p) => {
    const abs = p.toLowerCase();
    const dir = path.dirname(abs);
    if (abs.split(/[\\/]/).includes('.threadbear') || homes.some((h) => isInside(abs, h))) return true;
    const name = path.basename(abs);
    if (name === '.mcp.json') return true;
    return path.basename(dir) === '.claude' && /^settings(\..*)?\.json$/.test(name);
  });
}

// Whether a write lands in one of Threadbear's own folders: any
// `.threadbear`, a repo's or home's, by the path as written and as the disk
// has it, without case (macOS and Windows name it either way). A trusted
// repo's worktree.json counts whatever it holds, later versions too, so
// below Full access an agent can't write there at all (docs/protocol/trust.md,
// "Who can change a trusted repo's setup"): its edit tools are refused, and in
// Auto Claude's classifier is told not to write one (auto-mode-rules.ts). Its
// shell isn't confined (Mike, 17 Dec 2026): patch-exposure.ts says what
// covers that. On Windows also by the name
// NTFS reads (`.threadbear.` and `.threadbear:x` are the folder).
export function inPatchFolder(file: string): boolean {
  const asked = IS_WINDOWS ? [file, windowsFileName(file)] : [file];
  return asked.flatMap((f) => [path.resolve(f), canonicalPath(f)]).some((p) => p.split(/[\\/]/).some((part) => part.toLowerCase() === '.threadbear'));
}

// A path as the disk reads it opened as written: each link followed where
// it comes, before a `..` after it (as open(2) does, where path.resolve
// would drop `link/..` first), and the part not there yet kept as written.
export function physicalPath(cwd: string, p: string, home: string = os.homedir()): string {
  const whole = p === '~' || p.startsWith('~/') || (IS_WINDOWS && p.startsWith('~\\')) ? home + p.slice(1) : path.isAbsolute(p) ? p : cwd + path.sep + p;
  const parts = whole.split(/[\\/]+/);
  let cur = path.parse(path.resolve(whole)).root;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || part === '.' || (i === 0 && /^[a-z]:$/i.test(part))) continue;
    if (part === '..') {
      cur = path.dirname(cur);
      continue;
    }
    const next = path.join(cur, part);
    try {
      cur = fs.realpathSync(next);
    } catch {
      return path.join(next, ...parts.slice(i + 1));
    }
  }
  return cur;
}

// A path an agent named, absolute: a leading `~` is home, as the agents'
// own tools read it, so `~/x` isn't taken as a folder named `~` in `cwd`.
export function agentPath(cwd: string, p: string, home: string = os.homedir()): string {
  if (p === '~') return path.resolve(home);
  if (p.startsWith('~/') || (IS_WINDOWS && p.startsWith('~\\'))) return path.resolve(home, p.slice(2));
  return path.resolve(cwd, p);
}

// Both ways a tool may read a path starting `~`: as home, and as a folder
// of that name in `cwd`.
export function agentPaths(cwd: string, p: string, home: string = os.homedir()): string[] {
  const as = agentPath(cwd, p, home);
  const plain = path.resolve(cwd, p);
  return as === plain ? [as] : [as, plain];
}

// What an agent below Full access is told when it tries.
export const PATCH_FOLDER_REFUSED =
  "Threadbear's own folders (.threadbear) can only be changed on Full access: a trusted repo's worktree setup runs as it is, so an agent that asks first can't write it. Ask the user to switch this thread to Full access, or to make the change themselves.";

// A path as NTFS reads each name in it, for the names a write can be spelt
// in that the disk doesn't keep. `evil.ts::$DATA` is evil.ts (the default
// stream: a write through it makes the real file, which a plain-name check
// let past as new), a name's trailing dots and spaces are dropped (`evil.ts.`
// is evil.ts), and `x:stream` is x with a stream, so from the first colon of a
// name on goes, except in a drive letter (C: alone, also after \\?\). Pure,
// so it runs everywhere; it only matters on Windows, where runsAsCodeByName
// uses it.
export function windowsFileName(file: string): string {
  return file
    .split(/[\\/]/)
    .map((part, i) => {
      const drive = i === 0 ? (/^[A-Za-z]:/.exec(part)?.[0] ?? '') : /^[A-Za-z]:$/.test(part) ? part : '';
      const name = part.slice(drive.length).replace(/:.*$/s, '');
      return drive + (name === '.' || name === '..' ? name : name.replace(/[. ]+$/, ''));
    })
    .join('\\');
}

// Whether a Windows path names a stream other than a file's own data: a
// colon in a name after the drive, other than ::$DATA at the end. Pure.
export function hasNamedStream(file: string): boolean {
  return file.split(/[\\/]/).some((part, i) => {
    const name = i === 0 || /^[A-Za-z]:$/.test(part) ? part.replace(/^[A-Za-z]:/, '') : part;
    return name.includes(':') && !/^[^:]*::\$DATA$/i.test(name);
  });
}

// `file` with the symlinks on its way resolved and each name as the disk
// spells it, as far as it exists; the rest as given. A link to something
// not there yet is followed too: a Write through it makes its target, so
// `notes.txt -> .threadbear/worktree.json` writes that (Codex review).
export function canonicalPath(file: string, depth = 0): string {
  // On Windows by the names NTFS reads (windowsFileName), also for a file not
  // there yet: `new.sh::$DATA` is the new.sh a setup names.
  const abs = path.resolve(IS_WINDOWS ? windowsFileName(file) : file);
  try {
    return fs.realpathSync.native(abs);
  } catch {
    // missing, or a link to something missing
  }
  const up = path.dirname(abs);
  if (up === abs || depth > 40) return abs;
  const parent = canonicalPath(up, depth + 1);
  const here = path.join(parent, path.basename(abs));
  try {
    if (fs.lstatSync(here).isSymbolicLink()) return canonicalPath(path.resolve(parent, fs.readlinkSync(here)), depth + 1);
  } catch {
    // not there at all
  }
  return here;
}

function isInside(file: string, dir: string): boolean {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
