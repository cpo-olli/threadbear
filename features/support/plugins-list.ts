import type { ThreadbearWorld } from './world.ts';

type Label = { label: string; x: number; y: number };

/** Clicks a plugin on the Plugins page's list, scrolled to first as a person
 * would: the last ones are below the fold in the 1024 by 768 of GitHub's Mac
 * screens, and a click only finds what's showing. */
export async function clickPluginRow(world: ThreadbearWorld, name: string): Promise<void> {
  const title = `Show ${name}`;
  const labels = async (all: boolean) =>
    (JSON.parse(await world.app.do({ cmd: 'labels', all })) as Label[]).find((l) => l.label === title);
  await world.until(`"${title}" in view`, async () => {
    if (await labels(false)) return true;
    const row = await labels(true);
    if (!row) return false;
    const height = Number(/x([0-9.]+)$/.exec(await world.app.do({ cmd: 'window' }))?.[1]);
    await world.app.do({ cmd: 'point', x: row.x, y: height / 2, scrollY: row.y > height / 2 ? -100 : 100 });
    return false;
  });
  await world.app.do({ cmd: 'click', title });
}
