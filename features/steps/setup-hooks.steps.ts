// Setup and hooks (features/setup-hooks.feature): what a thread's folder would
// run, waiting for a yes. The dump's `panels.pane.setupHooks` has its rows,
// from the same words they're drawn from (desktop/core/src/highlights.rs).
import { Then, When } from '@cucumber/cucumber';
import type { Dump } from '../support/driver.ts';
import type { ThreadbearWorld } from '../support/world.ts';
import { pane } from '../support/pane.ts';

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

Then("{string} isn't waiting", async function (this: ThreadbearWorld, name: string) {
  await this.until(`"${name}" there and not waiting`, (d) => waiting(d, name)?.waiting === null);
});

Then('the pane is back on Highlights', async function (this: ThreadbearWorld) {
  await this.until('Highlights in the pane', (d) => pane(d)?.section === 'threadbear.highlights');
});

When('I press the chip over the message box saying {string} changed', async function (this: ThreadbearWorld, file: string) {
  await this.app.do({ cmd: 'click', tipPrefix: `Something that sets up new threads in walkies changed since you trusted it: ${file}` });
});

When("I follow the project's heading in Setup and hooks", async function (this: ThreadbearWorld) {
  await this.app.do({ cmd: 'click', tip: 'Open the project' });
});
