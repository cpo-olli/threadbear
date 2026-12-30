// A thread's own panels, its buttons above the message box, and which section
// of the pane draws what (features/panels.feature).
import { Then, When } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import type { Dump } from '../support/driver.ts';
import type { ThreadbearWorld } from '../support/world.ts';
import { pane } from '../support/pane.ts';

type WithActions = Dump & { actions?: { id: string; title: string; kind: string; running: boolean }[] };

When('I show the {string} section of the pane', async function (this: ThreadbearWorld, id: string) {
  await this.app.do({ cmd: 'panel', id });
  await this.until(`the pane to be showing ${id}`, (d) => pane(d)?.section === id);
});

When('I open Simulator from the picture', async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'opened' });
  await this.app.do({ cmd: 'click', tip: 'Open Simulator' });
});

Then('Simulator was opened through the app', async function (this: ThreadbearWorld) {
  const opened = await this.app.do({ cmd: 'opened' });
  assert.ok(JSON.stringify(opened).includes('com.apple.iphonesimulator'), JSON.stringify(opened));
});

Then('the list panel has the heading {string} with the rows {string}', async function (this: ThreadbearWorld, heading: string, rows: string) {
  const expected = rows.split(' | ');
  await this.until(`"${heading}" with ${rows}`, (d) => {
    const found = pane(d)?.list?.find((s) => s.title === heading);
    const titles = found?.rows.map((r) => r.title) ?? [];
    return titles.length === expected.length && expected.every((t, i) => t === titles[i]);
  });
});

Then('the list row {string} says {string} and {string}', async function (this: ThreadbearWorld, title: string, trailing: string, detail: string) {
  await this.until(`"${title}" saying ${trailing} and ${detail}`, (d) => {
    const row = pane(d)?.list?.flatMap((s) => s.rows).find((r) => r.title === title);
    return row && row.trailing === trailing && row.detail === detail;
  });
});

Then('the list rows {string} have the marks {string}', async function (this: ThreadbearWorld, titles: string, marks: string) {
  const want = titles.split(' | ').map((t, i) => [t, marks.split(' | ')[i]]);
  await this.until(`${titles} marked ${marks}`, (d) => {
    const rows = pane(d)?.list?.flatMap((s) => s.rows) ?? [];
    return want.every(([title, mark]) => rows.find((r) => r.title === title)?.mark === mark);
  });
});

Then('the list row {string} has its globe and the mark {string} beside its title', async function (this: ThreadbearWorld, title: string, mark: string) {
  await this.until(`"${title}" with a globe and ${mark}`, (d) => {
    const row = pane(d)?.list?.flatMap((s) => s.rows).find((r) => r.title === title);
    return row?.mark === 'globe' && row.toneMark === mark;
  });
});

const listRow = (d: Dump, title: string) => pane(d)?.list?.flatMap((s) => s.rows).find((r) => r.title === title);

Then('the image panel shows a picture', async function (this: ThreadbearWorld) {
  await this.until('a picture in the image panel', (d) => /^picture \d+x\d+/.test(pane(d)?.image ?? ''));
});

// mock.pluginWaits: a plugin that may run nothing in this project yet.
When('the thread gets a plugin list that waits for its Start', async function (this: ThreadbearWorld) {
  const threadId = await this.until('an open thread', (d) => d.selection?.id);
  await this.app.do({ cmd: 'mock', method: 'pluginWaits', params: { threadId } });
});

Then('the list panel only says {string}', async function (this: ThreadbearWorld, words: string) {
  await this.until(`the list saying "${words}"`, (d) => pane(d)?.empty === words);
});

// Sooner than its next look by itself, 15 seconds after its last.
Then('the list panel has the row {string} straight away', async function (this: ThreadbearWorld, title: string) {
  await this.until(`"${title}" soon after the press`, (d) => Boolean(listRow(d, title)), 8_000);
});

Then('the chip {string} is gone', async function (this: ThreadbearWorld, id: string) {
  await this.until(`no chip ${id}`, (d) => !(d as WithActions).actions?.some((a) => a.id === id));
});

Then('the chip {string} is offered', async function (this: ThreadbearWorld, id: string) {
  await this.until(`the chip ${id}`, (d) => (d as WithActions).actions?.some((a) => a.id === id));
});

When('I run the chip {string}', async function (this: ThreadbearWorld, id: string) {
  await this.app.do({ cmd: 'action', id }, 20);
});

Then('the transcript shows a line about {string}', async function (this: ThreadbearWorld, words: string) {
  const row = await this.until(`a row mentioning "${words}"`, (d) => d.transcript.rows.find((r) => r.text.includes(words)));
  assert.ok(row);
});

// Each section on show and what it drew (`panels.drawn`, the GPUI dump's own):
// "highlights", "files", "setup and hooks", "panel <id>", "preview <title>".
type WithDrawn = Dump & { panels?: { drawn?: { id: string; draws: string }[] } | null };

Then('the {string} section draws {string}', async function (this: ThreadbearWorld, id: string, draws: string) {
  await this.until(`${id} drawing ${draws}`, (d) => (d as WithDrawn).panels?.drawn?.some((s) => s.id === id && s.draws === draws));
});
