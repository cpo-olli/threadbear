// What the agent of a thread in its own Sprite may ask of this runner
// (src/sprite-tools.ts): only what's on a list, and never by a path, a folder
// or a machine that would be taken for one here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { buildThreadbearTools, NEVER_ASK_TOOLS, settlingNames } from '../../src/threadbear-mcp.ts';
import { SPRITE_ASKS, SPRITE_MAY, SPRITE_MAY_NOT, spriteTools, type SpritePlace } from '../../src/sprite-tools.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const HOME = '/home/sprite';
const TOP = '/data/sprites/x/app';

type Answer = { isError?: boolean; content: { text: string }[] };

function made(there: Record<string, string> = {}) {
  // What got as far as this runner.
  const did: Record<string, unknown[]> = {};
  const note = (what: string, answer: unknown) => (...args: unknown[]) => ((did[what] ??= []).push(args.length > 1 ? args : args[0]), answer);
  const thread = (id: string) => ({ id, title: id === ME ? 'mine' : 'other', cwd: TOP, permissionMode: 'full', accountId: 'claude-main', projects: [] });
  const control = {
    get: (id: string) => thread(id),
    list: () => [thread(ME), thread(OTHER)],
    events: () => ({ events: [] }),
    accounts: () => [],
    create: note('create', { thread: thread(OTHER) }),
    startOn: note('startOn', undefined),
    pin: note('pin', { id: 'file:x' }),
    update: note('update', { thread: thread(ME) }),
    send: note('send', { turnId: 't' }),
    createReview: note('createReview', { review: { id: 'r', title: 't', options: [{}] } }),
    createButton: note('createButton', { button: { id: 'b', title: 't', send: { threadTitle: 'other' } } }),
    requestSecret: note('secret', { status: 'declined' }),
    askCouncil: note('council', 'ok'),
    showPanel: note('panel', { request: { title: 'x' }, shown: true }),
    unpin: note('unpin', { removed: true }),
  };
  const all = [{ id: 'aaaa1111', title: 'mine', threadId: ME, text: 'x', at: 1 }, { id: 'bbbb2222', title: 'theirs', threadId: OTHER, text: 'x', at: 1 }, { id: 'cccc3333', title: 'new ones', cwd: '/data', text: 'x', at: 1 }];
  const schedules = {
    find: async (q: string) => {
      const found = all.find((s) => s.id.startsWith(q));
      if (!found) throw new Error(`No schedule ${q}`);
      return found;
    },
    list: async () => all,
    create: note('schedule', all[0]),
    update: note('reschedule', all[0]),
    delete: note('unschedule', undefined),
  };
  const project = { id: 'p1', title: 'P', folders: [], notes: '', goals: '', state: '', links: [], threadCount: 0 };
  const projects = { find: async () => project, get: async () => ({ project, threadIds: [] }), list: async () => [project], create: note('project', project), update: note('project', project), chooseIcon: note('icon', project) };
  const on = {};
  const tools = (buildThreadbearTools as (...a: unknown[]) => ReturnType<typeof buildThreadbearTools>)(control, ME, Date.now, schedules, projects, { watch: note('restart', { running: '' }), isWatching: () => false }, { oneReply: () => true, memory: () => on, tasks: () => ({ on: () => true }), archive: () => on, council: true, otherThreadsNote: false });
  const mediaDir = path.join(tmpDir(), 'media');
  const place: SpritePlace = { home: HOME, dir: TOP, cwd: `${TOP}/web`, mediaDir, read: async (f) => (there[f] === undefined ? undefined : Buffer.from(there[f])), clean: (b) => b, giveSecret: async () => {} };
  const held = spriteTools(tools, () => place, { id: ME, schedule: (q) => schedules.find(q) }).map(settlingNames);
  const call = async (name: string, args: object): Promise<Answer> => {
    const t = held.find((x) => x.name === name);
    assert.ok(t, name);
    return (await (t.handler as unknown as (a: object, e: unknown) => Promise<Answer>)(args, {})) ;
  };
  const refused = async (name: string, args: object, why: RegExp) => {
    const r = await call(name, args);
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}: ${r.content[0]?.text}`);
    assert.match(r.content[0]!.text, why, `${name} ${JSON.stringify(args)}`);
  };
  return { tools, held, call, refused, did, mediaDir };
}

test('every tool there is, is on one list or the other', () => {
  const names = new Set([...made().tools.map((t) => t.name), 'search_threads', 'remember', 'propose_rule', 'list_tasks', 'update_tasks', 'wait_for_app_restart', 'ask_council']);
  const may = new Set(Object.keys(SPRITE_MAY));
  const mayNot = new Set(Object.keys(SPRITE_MAY_NOT));
  assert.deepEqual([...names].filter((n) => may.has(n) === mayNot.has(n)), [], 'on neither, or both');
  assert.deepEqual([...may, ...mayNot].filter((n) => !names.has(n)), [], 'a tool that has gone');
});

test('a tool on neither list is refused', async () => {
  const run = { ran: false };
  const later = { name: 'later_tool', inputSchema: {}, handler: async () => ((run.ran = true), { content: [] }) };
  const [t] = spriteTools([later as never], () => ({ home: HOME, dir: TOP, cwd: TOP, mediaDir: '', read: async () => undefined, clean: (b: Buffer) => b, giveSecret: async () => {} }), { id: ME, schedule: async () => ({ id: '' }) });
  const r = (await (t as unknown as { handler: (a: object, e: unknown) => Promise<Answer> }).handler({}, {})) ;
  assert.equal(r.isError, true);
  assert.equal(run.ran, false);
});

test('it starts nothing, here or on any machine it names', async () => {
  const s = made();
  for (const more of [{}, { folder: '/data' }, { runner: 'here', folder: '/data' }, { runner: 'this' }, { runner: 'main', folder: '~' }]) {
    await s.refused('create_thread', { text: 'x', ...more }, /can't start other threads/);
    await s.refused('schedule_message', { text: 'x', when: '1m', new_thread: true, ...more }, /can't start other threads/);
  }
  for (const start of [{ text: 'x' }, { text: 'x', folder: '/data' }]) await s.refused('add_button', { title: 'x', start }, /can't start other threads/);
  await s.refused('add_button', { title: 'x', panel: { folder: '/data', panel: 'x' } }, /no panels/);
  for (const more of [{ folder: '/data' }, { runner: 'main', folder: '/data', threadId: OTHER }]) await s.refused('move_thread', more, /can't move/);
  await s.refused('ask_council', { question: 'which of these is it?', why: 'to know' }, /council/);
  assert.deepEqual(s.did, {});
});

test("it changes its own thread's schedules and nobody else's", async () => {
  const s = made();
  const mine = { scheduleId: 'aaaa' };
  await s.refused('update_schedule', { ...mine, folder: '/data' }, /folder/);
  // A name the schema hasn't got steers nothing.
  await s.refused('update_schedule', { ...mine, folder: '/data', runner: 'x' }, /folder|runner/);
  await s.refused('update_schedule', { ...mine, check: 'id' }, /check/);
  for (const scheduleId of ['bbbb', 'cccc']) {
    await s.refused('update_schedule', { scheduleId, text: 'do this' }, /this thread's own/);
    await s.refused('delete_schedule', { scheduleId }, /this thread's own/);
  }
  await s.refused('schedule_message', { text: 'x', when: '1m', threadId: OTHER.slice(0, 8) }, /this thread/);
  await s.refused('schedule_message', { text: 'x', when: '1m', id: OTHER }, /this thread/);
  await s.refused('schedule_message', { text: 'x', when: '1m', check: 'id' }, /check/);
  assert.deepEqual(s.did, {});
  for (const threadId of [undefined, ME.slice(0, 8), ME]) {
    const r = await s.call('schedule_message', { text: 'x', when: '1m', ...(threadId ? { threadId } : {}) });
    assert.equal(r.isError ?? false, false, r.content[0]?.text);
  }
  assert.equal((await s.call('update_schedule', { ...mine, text: 'later' })).isError ?? false, false);
  assert.ok((s.did.schedule as { threadId: string }[]).every((x) => x.threadId === ME));
  assert.equal(s.did.schedule!.length, 3);
});

test('a path is brought from the Sprite or refused, never passed on', async () => {
  const s = made({ [`${HOME}/i.png`]: 'icon', [`${TOP}/web/rel.png`]: 'rel', [`${TOP}/up.png`]: 'up' });
  for (const icon of ['//data/secret.png', '/data/secret.png', '../../../../data/secret.png', 'file:///data/secret.png', '~root/x.png', '\\\\host\\x.png']) {
    await s.refused('update_project', { project: 'P', icon }, /no file|only be/);
    await s.refused('pin', { path: icon }, /no file|only be/);
    await s.refused('show_options', { title: 'x', options: [{ id: 'A', title: 'a', path: icon }] }, /no file|only be/);
    await s.refused('show_options', { title: 'x', options: [{ id: 'A', title: 'a', shots: [{ path: icon }] }] }, /no file|only be/);
  }
  for (const folders of [{ folders: ['/data'] }]) await s.refused('create_project', { title: 'x', ...folders }, /folders/);
  for (const f of ['addFolders', 'removeFolders']) await s.refused('update_project', { project: 'P', [f]: ['/data'] }, /folders/);
  assert.deepEqual(s.did, {});
  for (const icon of ['~/i.png', '../up.png', './rel.png']) assert.equal((await s.call('update_project', { project: 'P', icon })).isError ?? false, false, icon);
  assert.equal((await s.call('update_project', { project: 'P', icon: 'film' })).isError ?? false, false);
  const given = (s.did.icon as [string, { path?: string; symbol?: string }][]).map(([, c]) => c);
  assert.deepEqual(given.map((c) => c.path && fs.readFileSync(c.path, 'utf8')), ['icon', 'up', 'rel', undefined]);
  assert.ok(given.every((c) => !c.path || path.dirname(c.path) === s.mediaDir));
  assert.equal(given.at(-1)!.symbol, 'film');
});

test('a link it pins is one to the web', async () => {
  const s = made();
  await s.refused('pin', { url: 'file:///data/secret.html' }, /http/);
  assert.equal((await s.call('pin', { url: 'https://example.com' })).isError ?? false, false);
});

// (sprite-reach.test.ts has what each of those asks.)
test('each tool it has asks here before it reaches past the thread, or is on this list of ones that never do', () => {
  const never = ['pin', 'show_panel', 'show_options', 'schedule_message', 'update_schedule', 'delete_schedule', 'propose_rule'];
  const reads = Object.keys(SPRITE_MAY).filter((n) => NEVER_ASK_TOOLS.has(`mcp__threadbear__${n}`));
  assert.deepEqual([...never, ...reads, ...[...SPRITE_ASKS].map((n) => n.replace('mcp__threadbear__', ''))].sort(), Object.keys(SPRITE_MAY).sort());
});
