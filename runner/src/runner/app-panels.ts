// What the panels that are in no thread (plugin-app-panels.ts) ask of the
// threads: whose folders one may be for, where one with Full access has worked,
// and whether an agent that asks first is at work in one.
import { worksIn } from '../plugin-projects.ts';
import { isLocalPath } from '../platform.ts';
import type { TurnOutcome } from '../protocol.ts';
import type { Runner, ThreadState, Turn } from '../runner.ts';
import { namedPanel } from './buttons.ts';
import type { RunnerPart } from './part.ts';
import { stillRunning } from './worktrees.ts';

export const appPanelsPart = {
  // Your projects' folders, then your open threads', oldest first: a new
  // thread never goes before what a panel was already for.
  appPanelFolders(this: Runner): string[] {
    const open = [...this.threads.values()].filter((st) => !st.rt.deleted && !st.rec.archivedAt).map((st) => st.rec);
    open.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return [...(this.projects?.allFolders() ?? []), ...open.map((rec) => rec.cwd)];
  },

  // Its message is on its way to its agent, where that is and with the access it
  // has now. Not a slash command, as Claude Code answers some itself (`/cost`),
  // nor one going to a CLI that's to be let go: moved as it went, that one is
  // still where the thread was.
  startsWork(this: Runner, { rec, rt }: ThreadState): void {
    const settled = !rt.releaseWhenIdle && !rec.handoff;
    if (rt.turn) rt.turn.fullIn = settled && !rt.turn.command && this.reach(rec) === 'full' ? this.worked?.at(rec.cwd) : undefined;
  },

  // A turn ended: its project is noted if its agent answered, and had Full
  // access from its message going to it (startsWork) till now, by its CLI's word
  // too: that can refuse a raise.
  noteWorked(this: Runner, { rec, rt }: ThreadState, turn: Turn | undefined, outcome: TurnOutcome | undefined): void {
    if (outcome === 'completed' && turn?.fullIn && turn.modelOutput && this.reach(rec) === 'full' && rt.session?.fullNow?.() !== false) this.worked?.note(turn.fullIn);
  },

  asksIn(this: Runner, checkout: string): boolean {
    for (const st of this.threads.values()) {
      const { rec, rt } = st;
      if (rt.deleted || rec.archivedAt || this.modeOf(rec) === 'full') continue;
      // Moved, it carries on where it was till that turn ends.
      if ([rec.cwd, ...(stillRunning(st) ? (rt.workedIn ?? []) : [])].some((at) => isLocalPath(at) && worksIn(at, checkout))) return true;
    }
    return false;
  },

  // One by name, as a panel button names a folder's.
  appPanel(this: Runner, name: string): { id: string; title: string } | undefined {
    return namedPanel(
      (this.appPanels?.list() ?? []).map(({ key, title }) => ({ id: key, title })),
      name,
    );
  },

  // Whether an id is one's, there just now or not: asked as every thread's patches are read.
  isAppPanel(this: Runner, id: string): boolean {
    return id.startsWith('plugin.') && Boolean(this.appPanels?.has(id));
  },
};

export type AppPanelsPart = RunnerPart<typeof appPanelsPart>;
