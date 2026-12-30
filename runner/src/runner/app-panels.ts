// What the panels that are in no thread (plugin-app-panels.ts) ask of the
// threads: whose folders one may be for, and whether an agent that asks first
// is at work in one.
import { worksIn } from '../plugin-projects.ts';
import { isLocalPath } from '../platform.ts';
import type { Runner } from '../runner.ts';
import type { RunnerPart } from './part.ts';

export const appPanelsPart = {
  // Your projects' folders, then your open threads', oldest first: a new
  // thread never goes before what a panel was already for.
  appPanelFolders(this: Runner): string[] {
    const open = [...this.threads.values()].filter((st) => !st.rt.deleted && !st.rec.archivedAt).map((st) => st.rec);
    open.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return [...(this.projects?.allFolders() ?? []), ...open.map((rec) => rec.cwd)];
  },

  asksIn(this: Runner, checkout: string): boolean {
    for (const { rec, rt } of this.threads.values()) if (!rt.deleted && !rec.archivedAt && this.modeOf(rec) !== 'full' && isLocalPath(rec.cwd) && worksIn(rec.cwd, checkout)) return true;
    return false;
  },

  // One by its id, or its title.
  appPanel(this: Runner, name: string): { id: string; title: string } | undefined {
    const wanted = name.trim().toLowerCase();
    const all = this.appPanels?.list() ?? [];
    const hit = all.find((p) => p.key.toLowerCase() === wanted) ?? all.find((p) => p.title.toLowerCase() === wanted);
    return hit && { id: hit.key, title: hit.title };
  },

  // Whether an id is one's, there just now or not: asked as every thread's patches are read.
  isAppPanel(this: Runner, id: string): boolean {
    return id.startsWith('plugin.') && Boolean(this.appPanels?.has(id));
  },
};

export type AppPanelsPart = RunnerPart<typeof appPanelsPart>;
