// The sections plugins add to the thread list (features/plugin-sections.feature).
// The dump's `sidebar.sections` has them among the others, with `plugin` for
// their rows (desktop/gpui/src/plugin_sections.rs).
import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import { okValue } from '../support/driver.ts';
import type { Dump } from '../support/driver.ts';
import { clickPluginRow } from '../support/plugins-list.ts';
import type { ThreadbearWorld } from '../support/world.ts';

const has = (d: Dump, name: string) => d.sidebar.sections.find((s) => s.name === name)?.plugin;
const rowCalled = (d: Dump, title: string) => d.sidebar.sections.flatMap((s) => s.plugin?.rows ?? []).find((r) => r.title === title);
const says = (world: ThreadbearWorld, params: object) => world.app.do({ cmd: 'mock', method: 'sectionSays', params });

Given('the {string} section has the rows {string}', async function (this: ThreadbearWorld, name: string, titles: string) {
  await this.until(`${name}'s rows ${titles}`, (d) => has(d, name)?.rows.map((r) => r.title).join(' | ') === titles);
});

Given('the {string} section\'s next read finds {int} rows', async function (this: ThreadbearWorld, id: string, count: number) {
  await says(this, { id, count });
});

Given('the {string} section\'s next read fails with {string}', async function (this: ThreadbearWorld, id: string, error: string) {
  await says(this, { id, error });
});

Given('the {string} section has never been read, with {string}', async function (this: ThreadbearWorld, id: string, never: string) {
  await says(this, { id, never });
});

Then('the {string} section draws {int} rows and offers {int} more', async function (this: ThreadbearWorld, name: string, drawn: number, more: number) {
  await this.until(`${drawn} rows of ${name} and ${more} more`, (d) => has(d, name)?.rows.length === drawn && has(d, name)?.more === more);
});

Then('the row {string} says {string}', async function (this: ThreadbearWorld, title: string, tip: string) {
  await this.until(`"${title}" saying ${tip}`, (d) => rowCalled(d, title)?.tip.split('\n').includes(tip));
});

When('I click the row {string} in a plugin\'s section', async function (this: ThreadbearWorld, title: string) {
  await this.until(`a row "${title}"`, (d) => rowCalled(d, title));
  await this.app.do({ cmd: 'click', tip: title });
});

// Its menu's Refresh, as a right-click on the heading has it.
When('I refresh the {string} section', async function (this: ThreadbearWorld, name: string) {
  const d = await this.until(`the ${name} section`, (x) => (has(x, name) ? x : undefined));
  const collapsed = d.sidebar.sections.find((s) => s.name === name)?.collapsed;
  await this.listAtRest();
  const [x, y] = okValue(await this.app.do({ cmd: 'label-point', label: `${collapsed ? 'Show' : 'Hide'} ${name}`, prefix: true })).split(/\s+/).map(Number);
  await this.app.do({ cmd: 'click-at', x, y, right: true });
  await this.app.do({ cmd: 'menu-popover', click: 'Refresh' });
});

When('I click {string}', async function (this: ThreadbearWorld, tip: string) {
  await this.listAtRest();
  await this.app.do({ cmd: 'click', tip });
});

Then('the {string} heading warns {string}', async function (this: ThreadbearWorld, name: string, warning: string) {
  await this.until(`${name} warning`, (d) => has(d, name)?.warning === warning);
});

Then('the {string} heading has no warning', async function (this: ThreadbearWorld, name: string) {
  await this.until(`${name} with no warning`, (d) => has(d, name)?.warning === null && has(d, name)?.refreshing === false);
});

When('I click the {string} heading\'s warning', async function (this: ThreadbearWorld, name: string) {
  const tip = await this.until(`${name}'s warning`, (d) => has(d, name)?.warning);
  await this.app.do({ cmd: 'click', tip });
});

Then('the {string} section has been read {int} times', async function (this: ThreadbearWorld, id: string, times: number) {
  const said = await this.app.do({ cmd: 'mock', method: 'sectionReads', params: { id } });
  assert.match(said, new RegExp(`"count":\\s*${times}\\b`), said);
});

When('I go back to the threads', async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'mode', mode: 'inbox' });
  await this.until('the thread list', (d) => d.sidebar.mode === 'inbox');
});

type Page = { groups: { rows: { name: string }[] }[]; detail: { on: boolean | null; title: string } | null; sheet: { title: string } | null };
const page = (d: Dump) => (d.sidebar as unknown as { plugins?: Page }).plugins;

When('I switch the plugin on', async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'click', title: 'Off. Turn it on again' });
  await this.until('the plugin on', (d) => page(d)?.detail?.on === true);
});

When('I turn on the plugin {string}, which asks {string}', async function (this: ThreadbearWorld, name: string, asks: string) {
  await this.app.do({ cmd: 'mode', mode: 'plugins' });
  await this.until(`"${name}" on the list`, (d) => page(d)?.groups.some((g) => g.rows.some((r) => r.name === name)));
  await clickPluginRow(this, name);
  await this.until(`"${name}" picked`, (d) => page(d)?.detail?.title === name);
  await this.app.do({ cmd: 'click', title: 'See what it can do, then turn it on' });
  await this.until(asks, (d) => page(d)?.sheet?.title === asks);
  await this.app.do({ cmd: 'click', title: `Turn on ${name}` });
  await this.until(`${name} on`, (d) => page(d)?.detail?.on === true);
});

Then('the open menu ticks {string}', async function (this: ThreadbearWorld, want: string) {
  const said = await this.app.do({ cmd: 'menu-popover' });
  const lines = JSON.parse(said.slice(said.indexOf('['))) as string[];
  assert.equal(lines.filter((l) => l.startsWith('[x] ')).map((l) => l.slice(4)).join(' | '), want);
});
