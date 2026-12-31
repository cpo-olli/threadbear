// The projects an agent with Full access has finished a turn in
// (docs/protocol/plugins.md, "A panel in no thread"). It could have run
// anything that's in one, so there your opening a plugin's panel is all the yes
// its commands still need. Noted as each turn ends, by what was so then: a
// thread's folder and access can both be something else by the time it's asked.
// Turns from before this was kept aren't guessed at: there it's Start, till an
// agent next finishes one.
//
// Read again each time, as a runner finishing its turns writes it beside a new
// one. One lost, to both writing at once or a file that couldn't be read, is only
// a Start to press.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFileSync, readJsonSync } from './fsutil.ts';
import type { Logger } from './log.ts';
import { isLocalPath } from './platform.ts';
import { startsIn } from './plugin-projects.ts';

const KEPT = 2_000;

/** A project, and which folder that is: another put in its place has the same path. */
export type Worked = { project: string; folder: string };

// Its number, which some disks give out again, and when it was made. None where
// the disk doesn't say when.
function folderId(at: string): string | undefined {
  const { ino, birthtimeNs } = fs.statSync(at, { bigint: true });
  return birthtimeNs > 0n ? `${ino}:${birthtimeNs}` : undefined;
}

export class WorkedProjects {
  private readonly file: string;
  private readonly log: Logger;
  private readonly userHome: string;

  constructor(opts: { home: string; log: Logger; userHome?: string }) {
    this.file = path.join(opts.home, 'worked-projects.json');
    this.log = opts.log;
    this.userHome = opts.userHome ?? os.homedir();
  }

  has(project: string): boolean {
    try {
      const folder = folderId(project);
      return folder !== undefined && this.read().get(project) === folder;
    } catch {
      return false;
    }
  }

  /** The project a turn starting in `cwd` is in, to note once it's finished: a link can lead somewhere else by then. */
  at(cwd: string): Worked | undefined {
    try {
      const project = isLocalPath(cwd) ? startsIn(cwd, this.userHome) : undefined;
      const folder = project !== undefined && isLocalPath(project) ? folderId(project) : undefined;
      return folder === undefined ? undefined : { project: project!, folder };
    } catch {
      return undefined;
    }
  }

  /** An agent with Full access has finished a turn there. */
  note({ project, folder }: Worked): void {
    try {
      const projects = this.read();
      if (projects.get(project) === folder) return;
      projects.delete(project);
      projects.set(project, folder);
      atomicWriteFileSync(this.file, JSON.stringify({ projects: Object.fromEntries([...projects].slice(-KEPT)) }));
    } catch (e) {
      this.log.warn("couldn't note a project an agent worked in", { error: (e as Error).message });
    }
  }

  private read(): Map<string, string> {
    const raw = readJsonSync<{ projects?: unknown }>(this.file)?.projects;
    return new Map(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
  }
}
