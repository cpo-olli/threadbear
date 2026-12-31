// Panel buttons (docs/protocol/events.md, "Reply buttons"): a reply's button that
// opens another folder's web panel beside the thread. The Daily brief's
// "Go through comments" opens the YouTube plugin's panel from
// yt-channel-manager (Mike, 18 Nov 2026).
import { after, test as anyTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeHarness, tick, tmpDir } from '../helpers/fakes.ts';
import { checkSummary } from '../helpers/protocol-check.ts';
import { buildThreadbearTools } from '../../src/threadbear-mcp.ts';
import { borrowedPanelId } from '../../src/runner/buttons.ts';
import { engineProblem, PluginEngine } from '../../src/plugin-engine.ts';
import { PluginAppPanels } from '../../src/plugin-app-panels.ts';
import { PLUGIN_NAMESPACE } from '../../src/plugin-ui.ts';
import { createLogger } from '../../src/log.ts';
import { patiently } from '../helpers/patience.ts';
import { pluginsFor } from '../helpers/plugins.ts';

const test = (name: string, fn: () => Promise<void>) => anyTest(name, { skip: process.platform === 'win32' || engineProblem() }, fn);

const engine = new PluginEngine();
after(() => engine.stop());

// The plugin as yt-channel-manager's: on where its script is, a web panel
// whose read starts the page's server (here, leaves a file), and a list panel.
const YOUTUBE = {
  reach: { run: { count: ['node', './scripts/youtube-panel.mjs', 'count'] } },
  contributions: [
    { id: 'youtube', kind: 'panel', title: 'YouTube comments', url: 'http://127.0.0.1:6427/?thread={threadId}', read: { script: `${PLUGIN_NAMESPACE}/count.js`, live: true, cacheMs: 60_000 }, where: { files: ['scripts/youtube-panel.mjs'] }, needs: ['panel.url.read', 'where.path'] },
    { id: 'rows', kind: 'panel', title: 'Rows', read: { script: `${PLUGIN_NAMESPACE}/count.js` }, where: { files: ['scripts/youtube-panel.mjs'] }, needs: ['where.path'] },
  ],
};
const COUNT = `export async function read({ run }) { return { badge: Number(await run('count')), summary: '3 comments waiting on you', items: [] }; }`;

function youtubeFolder(): string {
  const dir = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(dir, 'scripts'));
  // Slow to start while there's a file called slow.
  fs.writeFileSync(path.join(dir, 'scripts/youtube-panel.mjs'), `import fs from 'node:fs';
fs.writeFileSync('running', '');
while (fs.existsSync('slow')) await new Promise((resolve) => setTimeout(resolve, 25));
fs.appendFileSync('started', 'x');
console.log(3);
`);
  return dir;
}
const started = (dir: string) => (fs.existsSync(path.join(dir, 'started')) ? fs.readFileSync(path.join(dir, 'started'), 'utf8').length : 0);

type H = ReturnType<typeof makeHarness>;

async function fixture(opts: { start?: boolean; permissionMode?: 'full' | 'ask' } = {}) {
  const yt = youtubeFolder();
  const h = makeHarness(undefined, {}, { panelsRoot: fs.realpathSync(tmpDir()) });
  const plugins = pluginsFor(h, engine);
  const id = plugins.turnOn('yt-comments', YOUTUBE, { 'count.js': COUNT });
  if (opts.start !== false) plugins.start(id, yt);
  const brief = h.runner.create({ text: 'Daily brief', accountId: 'claude-3', cwd: fs.realpathSync(tmpDir()), permissionMode: opts.permissionMode ?? 'full' }).thread;
  await settle(h);
  return { h, plugins, id, yt, brief, panelId: `plugin.${id}.youtube` };
}

function addButton(h: H, threadId: string) {
  const t = buildThreadbearTools(h.runner, threadId).find((x) => x.name === 'add_button');
  assert.ok(t, 'add_button');
  return async (args: Record<string, unknown>) => {
    const r = (await t.handler(args as never, {})) as { content: { text: string }[]; isError?: boolean };
    const text = r.content.map((c) => c.text).join('\n');
    return { text, error: Boolean(r.isError), id: /button:([a-z0-9]{8})/.exec(text)?.[1] ?? '' };
  };
}

async function settle(h: H) {
  for (let i = 0; i < 5; i++) {
    await tick();
    await h.runner.patchesIdle();
  }
}
const asked = (h: H, threadId: string) => h.runner.get(threadId).panelRequest;
const failure = (h: H, threadId: string, id: string) => h.runner.listButtons(threadId).buttons.find((b) => b.id === id)!.failed?.error;

test("a panel button opens the folder's panel beside the thread, starting what it needs, every press", async () => {
  const { h, yt, brief, panelId } = await fixture();
  const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel: 'YouTube comments' } });
  assert.equal(made.error, false, made.text);
  assert.match(made.text, /opens YouTube comments from .* beside this thread/);
  assert.deepEqual(h.runner.listButtons(brief.id).buttons[0]!.panel, { cwd: yt, panelId, title: 'YouTube comments' });
  // Nothing runs, and nothing joins the thread, until it's pressed.
  assert.equal(started(yt), 0);
  assert.equal(h.runner.get(brief.id).panels?.some((p) => p.from), undefined);

  assert.equal(h.runner.pressButton(brief.id, made.id).button.pressed?.threadId, brief.id);
  await patiently(() => !!asked(h, brief.id));
  await settle(h);
  const now = h.runner.get(brief.id);
  assert.deepEqual(checkSummary(now as never), []);
  const panel = now.panels?.find((p) => p.from === yt);
  assert.ok(panel, 'the panel joined the thread');
  assert.equal(panel.id, borrowedPanelId(yt, panelId));
  assert.notEqual(panel.id, panelId, "never taken for the folder's own");
  // {threadId} empty: the brief isn't one of that folder's threads.
  assert.equal(panel.url, 'http://127.0.0.1:6427/?thread=');
  assert.equal(panel.badge, 3);
  assert.equal(panel.summary, '3 comments waiting on you');
  assert.equal(started(yt), 1, 'what it reads ran, in its own folder');
  assert.equal(now.panelRequest?.panel, panel.id);
  assert.equal(now.panelRequest?.title, 'YouTube comments');

  // Shown, then pressed again: it asks again rather than being spent, and
  // reads again first, as a server that has stopped since has to be started
  // (Gemini's review).
  h.runner.panelShown(brief.id, now.panelRequest!.id);
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!asked(h, brief.id));
  assert.equal(asked(h, brief.id)?.panel, panel.id);
  assert.equal(started(yt), 2);
  // A second button for the same panel (tomorrow's brief) adds no second panel.
  const again = await addButton(h, brief.id)({ title: 'Comments', panel: { folder: yt, panel: 'youtube' } });
  h.runner.pressButton(brief.id, again.id);
  await patiently(() => started(yt) === 3);
  await settle(h);
  assert.equal(h.runner.get(brief.id).panels?.filter((p) => p.from).length, 1);
  // It stays after a restart.
  const { pluginPanels } = h.runner;
  const back = h.restart();
  back.runner.pluginPanels = pluginPanels;
  back.runner.get(brief.id);
  await settle(back);
  assert.ok(back.runner.get(brief.id).panels?.some((p) => p.id === panel.id));
  // Mike's next message to the brief hears nothing of it: it's not a job done.
  assert.equal((h.store.load(brief.id) as { presses?: unknown[] }).presses?.length ?? 0, 0);
});

// The brief's schedule was written when the panel was a patch's, and its
// buttons saved from then name that patch's id.
test("an agent finds a plugin's panel by its title or the last part of its id, however it was named before", async () => {
  const { h, yt, brief, panelId } = await fixture();
  const add = addButton(h, brief.id);
  for (const panel of ['YouTube comments', ' youtube comments ', 'youtube', 'YouTube', 'youtube.youtube', panelId]) {
    const made = await add({ title: 'Go', panel: { folder: yt, panel } });
    assert.equal(made.error, false, `${panel}: ${made.text}`);
    assert.equal(h.runner.listButtons(brief.id).buttons.at(-1)!.panel!.panelId, panelId, panel);
  }
  // One made before the plugin: found as it's pressed.
  const { button } = h.runner.createButton(brief.id, { title: 'Old', panel: { cwd: yt, panelId: 'youtube.youtube', title: 'YouTube' } });
  h.runner.pressButton(brief.id, button.id);
  await patiently(() => !!asked(h, brief.id));
  await settle(h);
  assert.equal(asked(h, brief.id)?.panel, borrowedPanelId(yt, panelId));
  assert.equal(h.runner.get(brief.id).panels?.filter((p) => p.from).length, 1);
});

// The Daily brief asks for "YouTube" every morning, and has buttons from when
// the panel came with a thread, and from when a patch added it.
test("a panel button opens a plugin's panel that's in no thread, by any name it has had", async () => {
  const { h, yt, brief, plugins, id, panelId } = await fixture({ start: false });
  plugins.store.setEnabled(id, false);
  const everywhere = plugins.turnOn('youtube', { ...YOUTUBE, contributions: [{ ...YOUTUBE.contributions[0], scope: 'app', url: 'http://127.0.0.1:6427/', needs: ['panel.app', 'panel.url.read', 'where.path'] }] }, { 'count.js': COUNT });
  h.runner.appPanels = new PluginAppPanels({ plugins: plugins.store, panels: h.runner.pluginPanels!, engine, home: fs.realpathSync(tmpDir()), log: createLogger(null), folders: () => [yt], asksIn: () => false, publish: () => {} });
  const appId = `plugin.${everywhere}.youtube`;
  assert.notEqual(appId, panelId);
  const pressed = async (button: string) => {
    h.runner.pressButton(brief.id, button);
    await patiently(() => !!asked(h, brief.id) || !!failure(h, brief.id, button));
    const got = [failure(h, brief.id, button), asked(h, brief.id)?.panel];
    if (asked(h, brief.id)) h.runner.panelShown(brief.id, asked(h, brief.id)!.id);
    return got;
  };
  for (const panel of ['YouTube comments', 'YouTube', 'youtube.youtube', appId]) {
    const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel } });
    assert.equal(made.error, false, `${panel}: ${made.text}`);
    assert.deepEqual(await pressed(made.id), [undefined, appId], panel);
  }
  for (const old of [appId, 'youtube.youtube']) {
    const { button } = h.runner.createButton(brief.id, { title: 'Old', panel: { cwd: yt, panelId: old, title: 'YouTube' } });
    assert.deepEqual(await pressed(button.id), [undefined, appId], old);
  }
  // It has its Start in it, so a press opens it and runs nothing.
  assert.equal(started(yt), 0);
  assert.equal(h.runner.get(brief.id).panels?.some((p) => p.from), undefined);
});

test('a panel button is checked when made', async () => {
  const { h, yt, brief, plugins, id, panelId } = await fixture();
  const add = addButton(h, brief.id);
  const missing = await add({ title: 'Go', panel: { folder: yt, panel: 'storybook' } });
  assert.equal(missing.error, true);
  assert.ok(missing.text.includes(`No panel called storybook in ${yt}. Its web panels: ${panelId} (YouTube comments).`), missing.text);
  assert.match((await add({ title: 'Go', panel: { folder: yt, panel: 'Rows' } })).text, /Rows isn't a web panel/);
  // A folder the plugin doesn't work in.
  assert.match((await add({ title: 'Go', panel: { folder: fs.realpathSync(tmpDir()), panel: 'youtube' } })).text, /No panel called youtube in .*\. It has no web panels\./);
  assert.equal((await add({ title: 'Go', panel: { folder: path.join(yt, 'nope'), panel: 'youtube' } })).error, true);
  assert.equal((await add({ title: 'Go', panel: { folder: yt, panel: 'youtube' }, send: { threadId: brief.id, text: 'x' } })).error, true);
  plugins.store.setEnabled(id, false);
  assert.match((await add({ title: 'Go', panel: { folder: yt, panel: 'youtube' } })).text, /No panel called youtube/);
  assert.equal(h.runner.listButtons(brief.id).buttons.length, 0);
});

test('a folder or plugin gone by the press fails it', async () => {
  const { h, yt, brief, plugins, id } = await fixture();
  const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel: 'youtube' } });
  plugins.store.setEnabled(id, false);
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!failure(h, brief.id, made.id));
  assert.match(failure(h, brief.id, made.id)!, /^YouTube comments isn't a panel in .* just now\.$/);
  fs.rmSync(yt, { recursive: true, force: true });
  assert.throws(() => h.runner.pressButton(brief.id, made.id), /has gone/);
  assert.match(failure(h, brief.id, made.id)!, /has gone/);
  assert.equal(asked(h, brief.id), undefined);
});

// Start is the project's, pressed in a thread of its own: another folder's
// thread opening the panel is no yes to running what's in that project.
test("a plugin waiting for its Start in the folder runs nothing for a press, and says what to do", async () => {
  const { h, yt, brief, plugins, id } = await fixture({ start: false });
  const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel: 'youtube' } });
  assert.equal(made.error, false, made.text);
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!failure(h, brief.id, made.id));
  await settle(h);
  assert.equal(failure(h, brief.id, made.id), `Press Start yt-comments in a thread in ${path.basename(yt)} first. It runs a command in that project.`);
  assert.equal(h.runner.get(brief.id).panels?.some((p) => p.from), undefined);
  assert.equal(started(yt), 0);
  plugins.start(id, yt);
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!asked(h, brief.id));
  assert.equal(started(yt), 1);
});

// The agent that made the button could have written that script: below Full
// access it can't have it run by way of a button either.
test("below Full access a press shows the page and runs nothing", async () => {
  const { h, yt, brief, panelId } = await fixture({ permissionMode: 'ask' });
  const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel: 'youtube' } });
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!asked(h, brief.id));
  await settle(h);
  const panel = h.runner.get(brief.id).panels?.find((p) => p.id === borrowedPanelId(yt, panelId));
  assert.deepEqual([panel?.url, panel?.badge], ['http://127.0.0.1:6427/?thread=', undefined]);
  assert.equal(started(yt), 0);
});

// Daily brief, 23 Nov 2026: Mike pressed Go through comments six times and
// nothing opened. The press waited for the brief's whole folder read before
// asking for the panel, and on the busy runner that read kept going for 13
// minutes; the panel came up long after he'd given up. The panel is shown from
// its own folder now, straight away, whatever the thread's own is doing.
test("a panel button opens its panel without waiting for the thread's own slow read", async () => {
  const { h, yt, brief } = await fixture();
  const made = await addButton(h, brief.id)({ title: 'Go through comments', panel: { folder: yt, panel: 'youtube' } });
  const read = h.runner.loadSharedPatchSet.bind(h.runner);
  let go = () => {};
  const held = new Promise<void>((r) => (go = r));
  let slow = 0;
  h.runner.loadSharedPatchSet = async (...a) => {
    slow++;
    await held;
    return read(...a);
  };
  h.runner.pressButton(brief.id, made.id);
  try {
    await patiently(() => !!asked(h, brief.id));
    assert.ok(slow, "the thread's own read is going");
    const now = h.runner.get(brief.id);
    const panel = now.panels?.find((p) => p.from === yt);
    assert.ok(panel, 'the thread has it, so the app can show it');
    assert.deepEqual(checkSummary(now as never), []);
    assert.equal(now.panelRequest?.panel, panel.id);
    assert.equal(panel.badge, 3);
    assert.equal(started(yt), 1, 'its read ran, so its server is up');
  } finally {
    go();
  }
  // The slow read ends with the panel still there, badge and all.
  await settle(h);
  assert.equal(h.runner.get(brief.id).panels?.find((p) => p.from === yt)?.badge, 3);
});

// A second panel button pressed while the thread's read is still going: that
// read looked before the press, and must not take the second panel away again
// once it's on screen (Codex's review).
test('a read that started before a press keeps the panel the press opened', async () => {
  const { h, yt: a, brief, plugins, id, panelId } = await fixture();
  const b = youtubeFolder();
  plugins.start(id, b);
  const add = addButton(h, brief.id);
  const first = await add({ title: 'A', panel: { folder: a, panel: 'youtube' } });
  const second = await add({ title: 'B', panel: { folder: b, panel: 'youtube' } });
  const [aId, bId] = [a, b].map((dir) => borrowedPanelId(dir, panelId));
  const st = h.runner.threads.get(brief.id)!;
  // Every time the thread's panels change once B is open, B is among them.
  let bOpen = false;
  const lost: string[][] = [];
  const markDirty = h.runner.markDirty.bind(h.runner);
  h.runner.markDirty = (s) => {
    const ids = (st.rt.patches?.set.panels ?? []).map((p) => p.id);
    if (bOpen && !ids.includes(bId!)) lost.push(ids);
    if (ids.includes(bId!)) bOpen = true;
    markDirty(s);
  };
  // The thread's read looks at what's pressed, then is held there.
  const look = h.runner.borrowedPanelSet.bind(h.runner);
  let go = () => {};
  const held = new Promise<void>((r) => (go = r));
  let looked = 0;
  h.runner.borrowedPanelSet = async (s) => {
    const seen = await look(s);
    looked++;
    await held;
    return seen;
  };
  fs.writeFileSync(path.join(a, 'slow'), '');
  h.runner.pressButton(brief.id, first.id);
  try {
    await patiently(() => looked > 0 && fs.existsSync(path.join(a, 'running')));
    assert.ok(looked, "the thread's read never looked");
    h.runner.pressButton(brief.id, second.id);
    await patiently(() => asked(h, brief.id)?.panel === bId);
    assert.equal(asked(h, brief.id)?.panel, bId, "B opened while A's read still ran");
    assert.equal(started(a), 0, 'A must still be waiting when B opens');
  } finally {
    go();
    fs.unlinkSync(path.join(a, 'slow'));
  }
  await patiently(() => !!h.runner.get(brief.id).panels?.some((p) => p.id === aId));
  await settle(h);
  assert.deepEqual(lost, [], 'B went from the panels after it opened');
  // And A, pressed first but slower, didn't open over B (Codex's second look).
  assert.equal(asked(h, brief.id)?.panel, bId);
  assert.deepEqual(h.runner.get(brief.id).panels?.filter((p) => p.from).map((p) => p.id).sort(), [aId, bId].sort());
});

// A button for a panel of the thread's own folder opens that panel, under
// its own id, once what it reads has run.
test("a panel button for the thread's own folder opens its own panel", async () => {
  const { h, yt, panelId } = await fixture();
  const thread = h.runner.create({ text: 'Comments', accountId: 'claude-3', cwd: yt }).thread;
  await settle(h);
  const made = await addButton(h, thread.id)({ title: 'Open it', panel: { folder: yt, panel: 'youtube' } });
  const before = started(yt);
  h.runner.pressButton(thread.id, made.id);
  await patiently(() => !!asked(h, thread.id));
  assert.equal(asked(h, thread.id)?.panel, panelId);
  assert.ok(started(yt) > before, 'its read ran first');
  assert.equal(h.runner.get(thread.id).panels?.some((p) => p.from), false);
});

// The Convex dashboard, which isn't a plugin's.
test("a panel button finds a built-in panel too, in the folder it names", async () => {
  const { h, brief } = await fixture();
  const app = path.join(h.runner.panelsRoot!, 'app');
  fs.mkdirSync(path.join(app, 'convex'), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{}');
  // Past what the runner remembers of the folder above.
  h.clock.advance(60_000);
  const made = await addButton(h, brief.id)({ title: 'Data', panel: { folder: app, panel: 'dashboard' } });
  assert.equal(made.error, false, made.text);
  h.runner.pressButton(brief.id, made.id);
  await patiently(() => !!asked(h, brief.id));
  assert.equal(asked(h, brief.id)?.panel, borrowedPanelId(app, 'convex.dashboard'));
});
