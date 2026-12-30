// The accounts of yours that plugins use (features/plugin-sign-ins.feature).
// The dump has each card as it reads, on the plugin's page
// (`sidebar.plugins.signIns`) and over a panel's rows (`panels.pane.signIn`), and the
// sheet a key is pasted into. Never what's in its field.
import { type DataTable, Then, When } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import type { Dump } from '../support/driver.ts';
import { pane } from '../support/pane.ts';
import type { ThreadbearWorld } from '../support/world.ts';

type Card = { title: string; state: 'out' | 'going' | 'in' | 'refused'; says: string; about: string | null; problem: string | null; busy: boolean };
type Sheet = { title: string; from: string; words: string; link: string | null; problem: string | null; busy: boolean };
type Page = { signIns: Card[] | null; signInSheet: Sheet | null; detail: { sections: { title: string; lines: { text: string }[] }[] } | null };

const page = (d: unknown): Page | undefined => (d as { sidebar?: { plugins?: Page } }).sidebar?.plugins;
const cards = (d: unknown): Card[] => page(d)?.signIns ?? [];
const sheet = (d: unknown): Sheet | null => page(d)?.signInSheet ?? null;
const panelCards = (d: Dump): Card[] | undefined => (pane(d) as { signIn?: Card[] } | undefined)?.signIn;
// One in no thread is in the dump on its own (app-panels.steps.ts).
const appCards = (d: unknown): Card[] => (d as { appPanels?: { showing: boolean; signIn: Card[] | null }[] }).appPanels?.flatMap((p) => (p.showing ? (p.signIn ?? []) : [])) ?? [];
const settled = (x: Card): boolean => !x.busy;
const labels = async (world: ThreadbearWorld) => JSON.parse(await world.app.do({ cmd: 'labels' })) as { label: string }[];
// `labels` cuts each at 80 characters, which some of these tooltips are past.
const onScreen = async (world: ThreadbearWorld, tip: string) => (await labels(world)).some((l) => l.label === tip.slice(0, 80).trim());

// By its tooltip, once it's on screen: the page can be longer than the window,
// and the sheet slides in.
async function press(world: ThreadbearWorld, tip: string): Promise<void> {
  const size = /^ok \S+ ([0-9.]+)x([0-9.]+)$/.exec(String(await world.app.do({ cmd: 'window' })));
  assert.ok(size, 'the window has a size');
  await world.until(`"${tip}" in view`, async () => {
    if (await onScreen(world, tip)) return true;
    await world.app.do({ cmd: 'point', x: Number(size[1]) / 2, y: Number(size[2]) / 2, scrollY: -100 });
    return false;
  });
  await world.app.do({ cmd: 'click', title: tip });
}

When('I press {string} on the sign-in card', async function (this: ThreadbearWorld, tip: string) {
  await this.until('the card ready', (d) => {
    const all = [...cards(d), ...(panelCards(d) ?? []), ...appCards(d)];
    return all.length > 0 && all.every(settled) && sheet(d) === null;
  });
  await press(this, tip);
});

When('I press {string} on the sign-in sheet', async function (this: ThreadbearWorld, tip: string) {
  await this.until('the sheet ready', (d) => sheet(d)?.busy === false);
  await press(this, tip);
});

Then('the plugin can do these in order:', async function (this: ThreadbearWorld, want: DataTable) {
  const lines = want.raw().map(([line]) => line!);
  await this.until(`what it can do: ${lines.join(' | ')}`, (d) => {
    const has = page(d)?.detail?.sections.find((s) => s.title === 'What it can do')?.lines.map((l) => l.text);
    return has?.join('\n') === lines.join('\n');
  });
});

Then("the plugin's page has nothing to sign in to", async function (this: ThreadbearWorld) {
  await this.until('no card and no line', (d) => page(d)?.detail != null && cards(d).length === 0);
});

Then('the sign-in card says {string}', async function (this: ThreadbearWorld, says: string) {
  await this.until(`a card "${says}"`, (d) => cards(d).some((c) => c.state !== 'in' && c.says === says && settled(c)));
});

Then('the sign-in card says {string} and {string}', async function (this: ThreadbearWorld, says: string, about: string) {
  await this.until(`a card "${says}", "${about}"`, (d) => cards(d).some((c) => c.says === says && c.about === about && settled(c)));
});

Then("the sign-in card's problem is {string}", async function (this: ThreadbearWorld, problem: string) {
  await this.until(`a card with "${problem}"`, (d) => cards(d).some((c) => c.problem === problem && settled(c)));
});

Then("the plugin's page says it's signed in to {string}", async function (this: ThreadbearWorld, title: string) {
  await this.until(`"Signed in to ${title}"`, (d) => cards(d).some((c) => c.state === 'in' && c.says === `Signed in to ${title}` && settled(c)));
});

Then('the sign-in sheet says {string}', async function (this: ThreadbearWorld, words: string) {
  await this.until(`the sheet saying "${words}"`, (d) => sheet(d)?.words === words);
});

Then('the sign-in sheet has no problem', async function (this: ThreadbearWorld) {
  // Long enough for a press that did send something to have been answered.
  await new Promise((r) => setTimeout(r, 600));
  const up = sheet(await this.app.dump());
  assert.ok(up, 'the sheet is still up');
  assert.deepEqual([up.problem, up.busy], [null, false]);
});

Then("the sign-in sheet's problem is {string}", async function (this: ThreadbearWorld, problem: string) {
  await this.until(`the sheet saying "${problem}"`, (d) => sheet(d)?.problem === problem && !sheet(d)!.busy);
});

Then('the sign-in sheet is gone', async function (this: ThreadbearWorld) {
  await this.until('no sheet', (d) => page(d) !== undefined && sheet(d) === null);
});

// Into whatever has the keyboard, which the sheet's field has as it opens.
When('I paste {string} into the sign-in sheet', async function (this: ThreadbearWorld, key: string) {
  await this.until('the sheet ready', (d) => sheet(d)?.busy === false);
  await this.app.do({ cmd: 'type', here: true, text: key });
  // Its button says so: "Paste your key first" till then.
  await this.until('the sheet to have it', (d) => onScreen(this, sheet(d)?.title ?? ''));
});

When('I press Return in the sign-in sheet', async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'return' });
});

Then('nothing the app says has {string} in it', async function (this: ThreadbearWorld, secret: string) {
  for (const said of [JSON.stringify(await this.app.dump()), JSON.stringify(await labels(this))]) assert.ok(!said.includes(secret), `the app says "${secret}"`);
});

When('the browser comes back to {string} saying {string}', async function (this: ThreadbearWorld, id: string, problem: string) {
  await back(this, { id, problem });
});

When('the browser comes back to {string} signed in', async function (this: ThreadbearWorld, id: string) {
  await back(this, { id });
});

When('the browser has been to the page for {string}', async function (this: ThreadbearWorld, id: string) {
  await back(this, { id, been: true });
});

When('the runner is handing over to a new one', async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'mock', method: 'pluginSignInBusy', params: {} });
});

async function back(world: ThreadbearWorld, params: { id: string; problem?: string; been?: true }): Promise<void> {
  await world.until('one going in the browser', (d) => [...cards(d), ...(panelCards(d) ?? [])].some((c) => c.state === 'going' && settled(c)));
  await world.app.do({ cmd: 'mock', method: 'pluginSignInBack', params });
}

When('the thread gets the panels of the plugins that sign in', async function (this: ThreadbearWorld) {
  const threadId = await this.until('an open thread', (d) => d.selection?.id);
  await this.app.do({ cmd: 'mock', method: 'pluginSignInPanels', params: { threadId } });
});

const titles = (d: Dump): string[] => pane(d)?.list?.flatMap((s) => s.rows.map((r) => r.title)) ?? [];

Then("the panel's sign-in card says {string}, over no rows", async function (this: ThreadbearWorld, says: string) {
  await this.until(`a card "${says}" alone`, (d) => panelCards(d)?.some((c) => c.says === says) && titles(d).length === 0 && pane(d)!.empty === undefined);
});

Then("the panel's sign-in card says {string}, over the row {string}", async function (this: ThreadbearWorld, says: string, row: string) {
  await this.until(`a card "${says}" over "${row}"`, (d) => panelCards(d)?.some((c) => c.says === says) && titles(d).join() === row);
});

Then('the panel has no sign-in card', async function (this: ThreadbearWorld) {
  await this.until('no card in the panel', (d) => pane(d) !== undefined && panelCards(d) === undefined);
});
