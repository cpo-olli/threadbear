// Setup and hooks (features/setup-hooks.feature): what a thread's folder would
// run, waiting for a yes. The dump's `panels.pane.setupHooks` has its rows,
// from the same words they're drawn from (desktop/core/src/highlights.rs).
import assert from 'node:assert/strict';
import { Then, When } from '@cucumber/cucumber';
import type { Dump } from '../support/driver.ts';
import type { ThreadbearWorld } from '../support/world.ts';
import { drawn, pane } from '../support/pane.ts';

const waiting = (d: Dump, name: string) => pane(d)?.setupHooks?.find((r) => r.name === name);

Then('{string} is waiting, saying {string}', async function (this: ThreadbearWorld, name: string, words: string) {
  await this.until(`"${name}" saying "${words}"`, (d) => waiting(d, name)?.waiting === words);
});

Then('{string} says {string}', async function (this: ThreadbearWorld, name: string, line: string) {
  await this.until(`"${name}" saying "${line}"`, (d) => waiting(d, name)?.changes.includes(line));
});

Then('{string} shows the changed lines of {string}', async function (this: ThreadbearWorld, name: string, file: string) {
  await this.until(`"${name}" showing ${file}'s lines`, (d) => waiting(d, name)?.diffs.includes(file));
});

When('I trust {string}', async function (this: ThreadbearWorld, name: string) {
  const id = await this.until(`"${name}" waiting`, (d) => (waiting(d, name)?.waiting ? waiting(d, name)?.id : undefined));
  await this.app.do({ cmd: 'trust', id });
});

// Of the panels on show, whatever was picked last: `pane` is that one's.
Then('Setup and hooks is open', async function (this: ThreadbearWorld) {
  await this.until('Setup and hooks drawn', (d) => drawn(d).some((p) => p.id === 'threadbear.patches' && p.draws === 'setup and hooks'));
});

Then("{string} isn't waiting", async function (this: ThreadbearWorld, name: string) {
  await this.until(`"${name}" there and not waiting`, (d) => waiting(d, name)?.waiting === null);
});

Then('the pane is back on Highlights', async function (this: ThreadbearWorld) {
  await this.until('Highlights in the pane', (d) => pane(d)?.section === 'threadbear.highlights');
});

When('I press the chip over the message box saying {string} changed', async function (this: ThreadbearWorld, file: string) {
  await this.app.do({ cmd: 'click', tipPrefix: `Something that sets up new threads in walkies changed since you trusted it: ${file}` });
});

// The bar's ... menu, a thread's or a project page's, read off the real one.
async function moreMenu(world: ThreadbearWorld, keep = false): Promise<string[]> {
  const said = await world.app.do({ cmd: 'realMenu', id: 'header-more', details: true, keep }, 20);
  const at = said.indexOf('[');
  assert.ok(at >= 0, `no menu in: ${said}`);
  return JSON.parse(said.slice(at)) as string[];
}

Then('the ... menu has {string}', async function (this: ThreadbearWorld, item: string) {
  await this.until(`${item} in the ... menu`, async () => (await moreMenu(this)).includes(item));
});

Then('the ... menu has no {string}', async function (this: ThreadbearWorld, item: string) {
  const items = await moreMenu(this);
  assert.ok(!items.some((i) => i.startsWith(item)), `${item} in: ${items.join(' | ')}`);
});

When('I choose {string} from the ... menu', async function (this: ThreadbearWorld, item: string) {
  await moreMenu(this, true);
  await this.app.do({ cmd: 'menu-popover', click: item });
});

When("I follow the project's heading in Setup and hooks", async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'click', tip: 'Open the project' });
});
