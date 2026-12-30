// What a Sprite says of the Claude login it runs on isn't believed
// (src/runner/sprite-logins.ts): whatever runs there can make its Claude say
// anything. A login is out only once this machine knows it is, by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeAccounts, makeHarness, tick, tmpDir, withCodex } from '../helpers/fakes.ts';
import type { AgentAdapter } from '../../src/adapters/types.ts';
import type { Account, Pool } from '../../src/protocol.ts';
import { CARRY_ON_MOVED, type Runner, type SignInSink, type UsageSink } from '../../src/runner.ts';

const START = Date.parse('2026-10-26T12:00:00.000Z');
const room = (pct: number) => ({
  windows: [{ kind: 'five_hour' as const, title: '5-hour', remainingPercent: pct, resetsAt: new Date(START + 3_600_000).toISOString() }],
  readAt: new Date(START).toISOString(),
  source: 'live' as const,
});
const PLAIN: Account = { id: 'claude-plain', provider: 'claude', title: 'plain@example.com', configDir: '/tmp/plain' };

function setup({ pools }: { pools?: Pool[] } = {}) {
  const sprites = tmpDir();
  // Plain has the most room, and no year-long token.
  const accounts = new FakeAccounts([PLAIN, ...withCodex()].map((a) => ({ ...a, usage: room(a.id === 'claude-3' ? 80 : 90), ...(a.provider === 'claude' && a.id !== PLAIN.id ? { yearToken: {} } : {}) })));
  const marked: string[] = [];
  const usage: UsageSink = {
    record: (id, r) => {
      marked.push(id);
      accounts.base = accounts.base.map((a) => (a.id === id ? { ...a, usage: { readAt: new Date(START).toISOString(), source: 'live', windows: r.windows } as Account['usage'] } : a));
    },
  };
  const signIn: SignInSink = { noteRefused: (id) => (marked.push(id), true), noteWorked: () => {}, onChange: () => () => {} };
  const h = makeHarness(undefined, { pools: pools ?? [{ id: 'mix', title: 'Mix', accountIds: ['claude-3', PLAIN.id, 'codex-main', 'claude-main'] }] }, { accounts, usage, signIn });
  const owner = () => [...h.runner.threads.values()].find((t) => t.rec.cwd === sprites)?.rec.id;
  const holds = (dir: string) => dir === sprites && owner() !== undefined;
  const logins: string[] = [];
  h.runner.sprites = {
    holds,
    owner: (dir: string) => (holds(dir) ? owner() : undefined),
    has: (id: string) => id === owner(),
    host: (_dir: string, _id: string, login: string) => (logins.push(login), { home: '/home/sprite', share: () => {} }),
    place: () => undefined,
    looseEnds: async () => [],
    gitHubRepo: () => undefined,
    reachable: async () => true,
    goesHere: () => false,
  } as unknown as NonNullable<Runner['sprites']>;
  const start = (cwd = sprites, accountId = 'claude-3', poolId: string | undefined = 'mix') => {
    const { thread } = h.runner.create({ text: 'go', cwd, accountId, permissionMode: 'full' });
    if (poolId) h.runner.threads.get(thread.id)!.rec.poolId = poolId;
    h.adapter.last.init();
    return thread.id;
  };
  const id = start();
  const rec = h.runner.threads.get(id)!.rec;
  marked.length = 0;
  // What a read of a login made from here answers.
  const reads: string[] = [];
  const knows = (pct?: number) => {
    (h.adapter as AgentAdapter).readLimits = async (a) => (reads.push(a.id), pct === undefined ? null : { kind: 'limits' as const, windows: room(pct).windows });
  };
  const limit = () => h.adapter.last.result('failed', undefined, "You've hit your usage limit", { errorKind: 'usageLimit' });
  const notes = () => h.events(id).flatMap((e) => (e.type === 'system.note' ? [e.text] : [])).join('\n');
  return { h, id, rec, marked, reads, knows, limit, notes, logins, start };
}

test('a limit nothing here bears out marks no login and moves nothing: it stops, and says why', async () => {
  const s = setup();
  s.knows(undefined);
  let busy = 0;
  (s.h.adapter as AgentAdapter).tryLogin = async () => ((busy = s.h.runner.loginLooks), undefined);
  s.h.adapter.last.out({ kind: 'limits', windows: room(0).windows } as never);
  s.limit();
  await tick(8);
  assert.deepEqual([busy, s.h.runner.loginLooks], [1, 0], 'Cloud stays up meanwhile');
  assert.deepEqual(s.reads, ['claude-3'], 'asked from here');
  assert.deepEqual([s.rec.accountId, s.rec.waitingForRoom, s.h.adapter.sessions.length], ['claude-3', undefined, 1]);
  assert.deepEqual(s.marked, []);
  assert.match(s.notes(), /Claude in this thread's Sprite says three@example\.com is out of room\. Cloud couldn't confirm that itself.*pick another login/s);
  // Other threads go on using it, and so may this one.
  assert.equal(s.h.runner.create({ text: 'x', poolId: 'mix', provider: 'claude', cwd: tmpDir() }).thread.accountId, PLAIN.id);
  s.h.runner.send(s.id, 'again');
  await tick();
  assert.equal(s.rec.accountId, 'claude-3');
});

test("nor does one its own read says isn't so", async () => {
  const s = setup();
  s.knows(80);
  s.limit();
  await tick(8);
  assert.equal(s.rec.accountId, 'claude-3');
  assert.match(s.notes(), /couldn't confirm/);
});

test('one this machine reads itself moves it on, to a login a Sprite can use', async () => {
  const s = setup();
  s.knows(0);
  s.limit();
  await tick(8);
  assert.deepEqual(s.marked, ['claude-3']);
  assert.equal(s.rec.accountId, 'claude-main', 'not the one with more room and no year-long token, nor Codex');
  assert.match(JSON.stringify(s.h.adapter.last.sent), new RegExp(CARRY_ON_MOVED.slice(0, 30)));
  // Each start is told whose it is, which ends what another's left (cloud-sprites.test.ts).
  assert.deepEqual(s.logins, ['claude-3', 'claude-main']);
});

test('with no other a Sprite can use, it waits', async () => {
  const s = setup({ pools: [{ id: 'mix', title: 'Mix', accountIds: ['claude-3', PLAIN.id, 'codex-main'] }] });
  s.knows(0);
  s.limit();
  await tick(8);
  assert.equal(s.rec.accountId, 'claude-3');
  assert.ok(s.rec.waitingForRoom);
});

test('signed out by its word alone: not marked, and it stops', async () => {
  const s = setup();
  s.knows(undefined);
  s.h.adapter.last.result('failed', undefined, 'Please run /login', { errorKind: 'auth' } as never);
  await tick(8);
  assert.deepEqual([s.marked, s.rec.accountId, s.h.adapter.sessions.length], [[], 'claude-3', 1]);
  assert.match(s.notes(), /says three@example\.com is signed out/);
});

test('a thread on this machine is believed, as ever', async () => {
  const s = setup();
  const other = s.start(tmpDir());
  s.limit();
  await tick(8);
  assert.notEqual(s.h.runner.get(other).accountId, 'claude-3');
});

test('a login is tried once in ten minutes on each model, whichever threads ask', async () => {
  const s = setup();
  const tried: (string | undefined)[] = [];
  (s.h.adapter as AgentAdapter).tryLogin = async (_a, model) => (tried.push(model), { answered: true });
  const ask = () => Promise.all(['claude-opus-5-6', 'claude-opus-5-6', 'claude-fable-5-2'].map((model) => s.h.runner.tryLogin('claude-3', model)));
  assert.deepEqual([await ask(), await ask()], [[true, true, true], [true, true, true]]);
  assert.deepEqual(tried, ['claude-opus-5-6', 'claude-fable-5-2']);
  s.h.clock.advance(10 * 60_000);
  await ask();
  assert.equal(tried.length, 4);
});

test("a model's own limit found so takes only that model off it", async () => {
  const s = setup();
  s.knows(undefined);
  (s.h.adapter as AgentAdapter).tryLogin = async () => ({ answered: false, errorKind: 'usageLimit', error: "You've hit your Fable limit" });
  s.rec.model = 'claude-fable-5-2';
  s.h.runner.threads.get(s.id)!.rt.ranWith = { model: s.rec.model };
  s.limit();
  await tick(8);
  assert.deepEqual(s.marked, ['claude-3']);
  assert.equal(s.rec.accountId, 'claude-main');
  assert.deepEqual(s.h.runner.accounts.get('claude-3')!.usage?.windows.map((w) => [w.kind, w.title, w.remainingPercent]), [['weekly_model', 'Weekly Fable', 0]]);
});

test("what a Sprite says its login's own model is stays its word", async () => {
  const s = setup();
  const was = s.h.runner.accounts.get('claude-3')!.defaultModel;
  s.h.adapter.last.init('x', 'claude-made-up');
  assert.equal(s.h.runner.accounts.get('claude-3')!.defaultModel, was);
  const here = s.start(tmpDir());
  assert.notEqual(here, s.id);
  s.h.adapter.last.init('y', 'claude-real');
  assert.equal(s.h.runner.accounts.get('claude-3')!.defaultModel, 'claude-real');
});
