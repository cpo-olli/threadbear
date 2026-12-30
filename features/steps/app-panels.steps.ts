// A plugin's panels that are in no thread (features/app-panels.feature). The
// dump's `appPanels` has each and what it shows (desktop/gpui/src/app_panels.rs),
// and `rails.right` their buttons, with `appWide`.
import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import type { Dump } from '../support/driver.ts';
import type { ThreadbearWorld } from '../support/world.ts';

type AppPanel = { title: string; open: boolean; showing: boolean; shows: 'start' | 'reading' | 'page' | 'rows' | 'signIn' | 'note'; signIn: { says: string; about: string | null }[] | null; line: string | null; rows: string[]; start: string[] | null };
type Button = { title: string; badge?: number | null; says?: string };
type PageInfo = { key: string; title?: string; hidden?: boolean; loading?: boolean; loads?: number };

const called = (d: Dump, title: string) => (d as { appPanels?: AppPanel[] }).appPanels?.find((p) => p.title === title);
const right = (d: Dump) => (d.rails?.right ?? []) as Button[];

const shown = (world: ThreadbearWorld, title: string, what: string, test: (p: AppPanel) => boolean) =>
  world.until(`${title} ${what}`, (d) => {
    const p = called(d, title);
    return p?.showing === true && test(p);
  });

const next = (world: ThreadbearWorld, title: string, says: object) => world.app.do({ cmd: 'mock', method: 'appPanelSays', params: { title, says } });

Then('the right rail ends with {string}', async function (this: ThreadbearWorld, titles: string) {
  // Less Setup and hooks, which is at the foot.
  await this.until(`the right rail ending ${titles}`, (d) => right(d).map((b) => b.title).filter((t) => t !== 'Setup and hooks').slice(-titles.split(' | ').length).join(' | ') === titles);
});

Then('the right rail has only {string}', async function (this: ThreadbearWorld, titles: string) {
  await this.until(`only ${titles} on the right rail`, (d) => right(d).map((b) => b.title).join(' | ') === titles);
});

Then('the right rail has nothing', async function (this: ThreadbearWorld) {
  // Once the plugins are in, so a rail not drawn yet doesn't pass.
  await this.until('the plugins and an empty right rail', (d) => (d.rails?.activity.some((b) => b.title === 'Plugins') ?? false) && right(d).length === 0);
});

Then("the rail's {string} button counts {int} and says {string}", async function (this: ThreadbearWorld, title: string, badge: number, says: string) {
  await this.until(`${title} counting ${badge} with "${says}"`, (d) => right(d).some((b) => b.title === title && b.badge === badge && (b.says?.split('\n')[1] ?? '') === says));
});

Then("the rail's {string} button is for {string}", async function (this: ThreadbearWorld, title: string, project: string) {
  await this.until(`${title} for ${project}`, (d) => right(d).some((b) => b.title === title && b.says?.split('\n')[0] === `${title}, for ${project}`));
});

Then('the app-wide panel {string} shows {string}', async function (this: ThreadbearWorld, title: string, rows: string) {
  await shown(this, title, `showing ${rows}`, (p) => p.shows === 'rows' && p.rows.join(' | ') === rows);
});

Then('the app-wide panel {string} is closed', async function (this: ThreadbearWorld, title: string) {
  await this.until(`${title} closed`, (d) => called(d, title)?.open === false);
});

Then("there's no app-wide panel {string}", async function (this: ThreadbearWorld, title: string) {
  await this.until(`no ${title}`, (d) => !called(d, title));
});

Then('the app-wide panel {string} has been read {int} time(s), {int} of them as I opened it', async function (this: ThreadbearWorld, title: string, count: number, opened: number) {
  const said = await this.app.do({ cmd: 'mock', method: 'appPanelReads', params: { title } });
  assert.deepEqual(JSON.parse(said.slice(said.indexOf('{'))), { count, opened });
});

Then('the app-wide panel {string} offers Start for {string}', async function (this: ThreadbearWorld, title: string, commands: string) {
  await shown(this, title, `offering Start for ${commands}`, (p) => p.shows === 'start' && p.start?.join(' | ') === commands && p.rows.length === 0);
});

When('I press Start in the panel for {string}', async function (this: ThreadbearWorld, project: string) {
  await this.app.do({ cmd: 'click', tip: `Let the plugin run these in ${project} by itself` });
});

Then('the app-wide panel {string} shows its page under {string}', async function (this: ThreadbearWorld, title: string, line: string) {
  await shown(this, title, `with its page under "${line}"`, (p) => p.shows === 'page' && p.line === line);
});

Then('the app-wide panel {string} shows its page with no line over it', async function (this: ThreadbearWorld, title: string) {
  await shown(this, title, 'with its page and no line', (p) => p.shows === 'page' && p.line === null);
});

Then('the app-wide panel {string} has the line {string}', async function (this: ThreadbearWorld, title: string, line: string) {
  await shown(this, title, `saying "${line}"`, (p) => p.line === line);
});

Then('the app-wide panel {string} has no line over it', async function (this: ThreadbearWorld, title: string) {
  await shown(this, title, 'with no line', (p) => p.line === null);
});

Then('the app-wide panel {string} asks {string} for {string}', async function (this: ThreadbearWorld, title: string, says: string, about: string) {
  await shown(this, title, `asking "${says}"`, (p) => p.shows === 'signIn' && p.signIn?.length === 1 && p.signIn[0]!.says === says && p.signIn[0]!.about === about);
});

Then('the app-wide panel {string} asks for no sign-in', async function (this: ThreadbearWorld, title: string) {
  await shown(this, title, 'with no card', (p) => p.signIn === null);
});

Given("the app-wide panel {string} next says it's {int} minutes old, with {string}", async function (this: ThreadbearWorld, title: string, minutes: number, error: string) {
  await next(this, title, { ageMs: minutes * 60_000, error });
});

Given('the app-wide panel {string} next has only the row {string}', async function (this: ThreadbearWorld, title: string, row: string) {
  await next(this, title, { ageMs: 0, error: null, items: [{ title: row }] });
});

Given("the app-wide panel {string} next says it's waiting for me", async function (this: ThreadbearWorld, title: string) {
  await next(this, title, { ageMs: 12 * 60_000, held: true });
});

Given('the app-wide panel {string} next has nothing to show', async function (this: ThreadbearWorld, title: string) {
  await next(this, title, { show: false });
});

Given('the app-wide panel {string} is back on the list', async function (this: ThreadbearWorld, title: string) {
  await this.app.do({ cmd: 'mock', method: 'appPanelSays', params: { title, says: { show: true }, panel: { hidden: false } } });
});

Then('the {string} panel has closed, with no error', async function (this: ThreadbearWorld, id: string) {
  const d = await this.until(`${id} closed`, (x) => (x.dock && !x.dock.includes(id) ? x : undefined));
  assert.equal(d.error ?? null, null);
});

Then('the page {string} is on show, loaded {int} time(s)', async function (this: ThreadbearWorld, title: string, loads: number) {
  // A page loading the first time starts Chromium as well.
  await this.until(`"${title}" on show, loaded ${loads}`, (d) => {
    const pages = (d as { webPanels?: { pages: PageInfo[] } }).webPanels?.pages ?? [];
    return pages.some((p) => p.key.startsWith('app:') && p.title === title && p.hidden === false && p.loading === false && p.loads === loads);
  }, 60_000);
});
