// Starting a thread on the cloud runner through the backend (convex/relay.ts,
// convex/cloudControl.ts; docs/protocol/cloud-start.md): only what each call
// reads is kept, and which of them wake it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend } from '../helpers/convex-memory.ts';

const { commandArgs } = load('relay') as { commandArgs: (kind: string, a: unknown) => Record<string, unknown> };
const { requestsCompute } = load('cloudControl') as { requestsCompute: (kind: string, a: unknown) => boolean };
const repo = { origin: 'https://github.com/me/app', subfolder: '', baseBranch: 'main' };
const logins = [{ provider: 'claude', email: 'a@example.com' }];

test('a repo goes without credentials, and nothing else goes with it', () => {
  const call = (params: unknown) => commandArgs('call', { method: 'cloud.prepare', params });
  assert.deepEqual(call({ repo: { ...repo, token: 'x' }, logins: [{ ...logins[0], token: 'x' }], more: 1 }), { method: 'cloud.prepare', params: { repo, logins } });
  assert.deepEqual(call({ logins }), { method: 'cloud.prepare', params: { logins } });
  for (const origin of ['https://me:ghp_x@github.com/me/app', 'git@github.com:me/app.git', 'file:///etc', 'http://x/y']) assert.throws(() => call({ repo: { ...repo, origin }, logins }), /https repo/);
  const id = '3b241101-e2bb-4255-8caf-4136c566a962';
  assert.deepEqual(call({ id, repo, logins }), { method: 'cloud.prepare', params: { id, repo, logins } });
  assert.throws(() => call({ id: '../x', repo, logins }), /new thread's/);
  assert.throws(() => call({ repo }), /logins/);
  assert.throws(() => call({ repo, logins: [{ provider: 'claude', email: 'nope' }] }), /email/);
  for (const method of ['github.signIn', 'codex.signIn']) {
    assert.deepEqual(commandArgs('call', { method, params: { action: 'check', x: 1 } }), { method, params: { action: 'check' } });
    assert.throws(() => commandArgs('call', { method, params: {} }), /start, check or cancel/);
  }
});

test("a new thread's id is a UUID, what held its message back is kept, and its note is short", () => {
  const cloud = { id: '3b241101-e2bb-4255-8caf-4136c566a962', messageId: 'm-1' };
  const kept = (c: unknown) => (commandArgs('create', { text: 'hi', cloud: c }) as { cloud: unknown }).cloud;
  assert.deepEqual(kept({ ...cloud, note: 'n'.repeat(900), notOwner: true, outside: 'gmail', ceiling: 'ask', origin: 'runner', more: 1 }), { ...cloud, note: 'n'.repeat(500), notOwner: true, outside: 'gmail', ceiling: 'ask', origin: 'runner' });
  assert.throws(() => kept({ ...cloud, id: '../x' }), /UUID/);
  assert.throws(() => kept({ id: cloud.id }), /needs an id/);
  assert.throws(() => kept({ ...cloud, ceiling: 'most' }), /ceiling/);
  const thread = (params: unknown) => commandArgs('call', { method: 'cloud.thread', params });
  assert.deepEqual(thread({ id: cloud.id, refuse: true, x: 1 }), { method: 'cloud.thread', params: { id: cloud.id, refuse: true } });
  assert.throws(() => thread({ id: 'x' }), /needs an id/);
});

test("a Codex sign-in's call says which go it's about, and nothing that isn't an id", () => {
  const id = '3b241101-e2bb-4255-8caf-4136c566a962';
  const kept = (method: string, params: unknown) => (commandArgs('call', { method, params }) as { params: unknown }).params;
  assert.deepEqual(kept('codex.signIn', { action: 'cancel', attempt: id, x: 1 }), { action: 'cancel', attempt: id });
  assert.deepEqual(kept('codex.signIn', { action: 'start', replaces: id }), { action: 'start', replaces: id });
  assert.deepEqual(kept('codex.signIn', { action: 'check', attempt: 'me@example.com', replaces: { a: 1 } }), { action: 'check' });
  assert.deepEqual(kept('github.signIn', { action: 'check', attempt: id }), { action: 'check' });
});

test("a sign-in's answer isn't kept once the Mac has read it, and one a sleeping Cloud never took is given up", async () => {
  const [relay, sync, cloud, { sha256 }] = [load('relay'), load('sync'), load('cloudRunner'), load('lib') as { sha256: (s: string) => Promise<string> }];
  process.env.RUNNER_KEY = 'owner-key';
  delete process.env.RUNNER_KEY_NEXT;
  const b = memoryBackend();
  await b.ctx.db.insert('runnerKeys', { runnerId: 'befe8df8975c', keyHash: await sha256('tbr_cloud'), name: 'cloud', createdAt: 1 });
  await b.ctx.db.insert('runners', { runnerId: 'befe8df8975c', name: 'cloud', version: 'v', startedAt: 'x', draining: false, threadCount: 1, lastSeenAt: Date.now() });
  const cloudKey = { key: 'tbr_cloud' };
  type Job = { fn: string; args: { commandId: string } };
  const tidies = () => (b.scheduled as Job[]).filter((j) => j.fn.endsWith('tidySignIn'));
  for (const [method, answer] of [['github.signIn', { state: 'waiting', code: 'ABCD-1234' }], ['codex.signIn', { state: 'signedIn', email: 'me@example.com' }]] as const) {
    const queue = async (action: string) => {
      const id = (await call(b.ctx, relay.queueCommand, { key: 'owner-key', runnerId: 'befe8df8975c', kind: 'call', args: { method, params: { action } } })) as string;
      assert.equal(tidies().at(-1)?.args.commandId, id);
      return { id, row: () => b.rows('commands').find((r) => r._id === id)!, tidy: () => call(b.ctx, cloud.tidySignIn, { commandId: id }) };
    };
    const one = await queue('check');
    await call(b.ctx, sync.takeCommand, { ...cloudKey, commandId: one.id });
    // Still being answered: looked at again later.
    const n = tidies().length;
    await one.tidy();
    assert.equal(tidies().length, n + 1);
    await call(b.ctx, sync.finishCommand, { ...cloudKey, commandId: one.id, ok: true, result: JSON.stringify(answer) });
    assert.deepEqual((await call(b.ctx, relay.commandState, { key: 'owner-key', commandId: one.id })).result, answer);
    await one.tidy();
    assert.equal(one.row().state, 'done');
    assert.doesNotMatch(JSON.stringify(one.row()), /ABCD|example\.com/);

    const asleep = await queue('cancel');
    await asleep.tidy();
    assert.equal(asleep.row().state, 'failed');
    assert.match(asleep.row().note as string, /hasn't answered yet/);
    assert.equal(await call(b.ctx, sync.takeCommand, { ...cloudKey, commandId: asleep.id }), false, 'it never runs late');
  }
  await call(b.ctx, relay.queueCommand, { key: 'owner-key', runnerId: 'befe8df8975c', kind: 'call', args: { method: 'moves.describe' } });
  assert.equal(tidies().length, 6, 'only a sign-in');
});

test('getting ready wakes it; looking, or an agent, does not', () => {
  for (const method of ['cloud.prepare', 'cloud.thread', 'logins.sealKey', 'logins.share']) assert.equal(requestsCompute('call', { method, params: {} }), true);
  for (const method of ['github.signIn', 'codex.signIn']) {
    assert.equal(requestsCompute('call', { method, params: { action: 'start' } }), true);
    assert.equal(requestsCompute('call', { method, params: { action: 'check' } }), false);
  }
  assert.equal(requestsCompute('call', { method: 'files.list', params: {} }), false);
  assert.equal(requestsCompute('create', { text: 'x' }), true);
  assert.equal(requestsCompute('send', { by: 'agent' }), false);
});
