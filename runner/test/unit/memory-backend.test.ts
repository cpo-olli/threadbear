// Shared memory in the backend's own functions (convex/memorySync.ts, sync.ts),
// against the in-memory database with the real schema and validators: only
// the main Mac's key writes the files every runner's agents read; a runner
// key's saves are offers that only the main Mac's key can read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend, outcome } from '../helpers/convex-memory.ts';
import { memoryAnyOn } from '../../src/memory-sync.ts';
import { BACKEND_API_VERSION } from '../../src/sync.ts';

const OWNER = 'owner-key';
const MINI_KEY = 'tbr_mac-mini';
const MINI = 'cb921b2447ea';
const { sha256 } = load('lib') as { sha256: (s: string) => Promise<string> };
const sync = load('sync');

// mac-mini has a key of its own and has checked in, and nobody has touched its
// switch: every computer added gets the memory.
async function setup() {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  const b = memoryBackend();
  await b.ctx.db.insert('runnerKeys', { runnerId: MINI, keyHash: await sha256(MINI_KEY), name: 'mac-mini', createdAt: 1 });
  await beat(b, MINI_KEY, MINI, 'mac-mini');
  return b;
}

const beat = (b: ReturnType<typeof memoryBackend>, key: string, runnerId: string, name: string) =>
  call(b.ctx, sync.heartbeat, { key, runner: { runnerId, name, version: 'v', startedAt: '2026-12-16T00:00:00.000Z', draining: false, threadCount: 0 } });

const FILES = [
  { path: 'global/CLAUDE.md', hash: 'a'.repeat(64), text: 'global' },
  { path: 'vault/global/MEMORY.md', hash: 'b'.repeat(64), text: 'vault index' },
];

const H = (c: string) => c.repeat(64);
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'accepted';
  } catch (e) {
    return String((e as { data?: { message?: string } }).data?.message ?? (e as Error).message);
  }
};

test('the main Mac puts files up and every runner reads them by seq, deletes included', async () => {
  const s = await setup();
  const n = await call(s.ctx, sync.putMemory, {
    key: OWNER,
    files: [
      { path: 'global/CLAUDE.md', hash: H('a'), text: 'global' },
      { path: 'memory/~-dev-me-misc/MEMORY.md', hash: H('b'), text: 'index' },
    ],
  });
  assert.equal(n, 2);
  // The same again changes nothing.
  assert.equal(await call(s.ctx, sync.putMemory, { key: OWNER, files: [{ path: 'global/CLAUDE.md', hash: H('a'), text: 'global' }] }), 0);
  const all = await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 });
  assert.deepEqual(all.rows.map((r: { path: string; seq: number }) => [r.path, r.seq]), [['global/CLAUDE.md', 1], ['memory/~-dev-me-misc/MEMORY.md', 2]]);
  assert.equal(all.more, false);
  await call(s.ctx, sync.putMemory, { key: OWNER, files: [{ path: 'memory/~-dev-me-misc/MEMORY.md', hash: H('c'), gone: true }] });
  const after = await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 2 });
  assert.deepEqual(after.rows.map((r: { path: string; gone?: boolean; seq: number }) => [r.path, r.gone, r.seq]), [['memory/~-dev-me-misc/MEMORY.md', true, 3]]);
});

test("a runner key can't write the shared files, and bad paths are refused", async () => {
  const s = await setup();
  assert.match(await refusal(call(s.ctx, sync.putMemory, { key: MINI_KEY, files: [{ path: 'global/CLAUDE.md', hash: H('a'), text: 'take over' }] })), /only the main Mac's key/);
  for (const path of ['memory/~-dev/../x.md', 'memory/dev/x.md', '/etc/passwd', 'global/AGENTS.md']) {
    assert.match(await refusal(call(s.ctx, sync.putMemory, { key: OWNER, files: [{ path, hash: H('a'), text: 'x' }] })), /not a memory path/, path);
  }
  assert.match(await refusal(call(s.ctx, sync.putMemory, { key: OWNER, files: [{ path: 'global/CLAUDE.md', hash: H('a'), text: 'x'.repeat(128 * 1024 + 1) }] })), /over/);
  assert.equal(s.rows('memoryFiles').length, 0);
});

test("a runner key's offers reach only the main Mac, each version its own row, counted", async () => {
  const s = await setup();
  const offer = (hash: string, text: string) => call(s.ctx, sync.offerMemory, { key: MINI_KEY, runnerId: MINI, files: [{ path: 'memory/~-dev-me-misc/new.md', hash, text }] });
  await offer(H('d'), 'learned');
  assert.match(await refusal(call(s.ctx, sync.offerMemory, { key: MINI_KEY, runnerId: 'someone-else', files: [] })), /act as runner/);
  assert.match(await refusal(call(s.ctx, sync.memoryOffers, { key: MINI_KEY })), /only the main Mac's key/);
  assert.match(await refusal(call(s.ctx, sync.takeMemoryOffers, { key: MINI_KEY, taken: [] })), /only the main Mac's key/);
  assert.match(await refusal(call(s.ctx, sync.offerMemory, { key: OWNER, runnerId: MINI, files: [] })), /act as runner|putMemory/);
  // Another login's different edit of the same file, and the first again.
  await offer(H('e'), 'learned differently');
  await offer(H('d'), 'learned');
  const offers = await call(s.ctx, sync.memoryOffers, { key: OWNER });
  assert.deepEqual(offers.map((o: { runnerId: string; text: string }) => [o.runnerId, o.text]), [[MINI, 'learned'], [MINI, 'learned differently']]);
  assert.equal((s.rows('memoryOfferCounts')[0] as unknown as { count: number }).count, 2);
  // A wrong hash takes nothing.
  await call(s.ctx, sync.takeMemoryOffers, { key: OWNER, taken: [{ id: offers[0].id, hash: H('f') }] });
  assert.equal(s.rows('memoryOffers').length, 2);
  await call(s.ctx, sync.takeMemoryOffers, { key: OWNER, taken: offers.map((o: { id: string; hash: string }) => ({ id: o.id, hash: o.hash })) });
  assert.equal(s.rows('memoryOffers').length, 0);
  assert.equal((s.rows('memoryOfferCounts')[0] as unknown as { count: number }).count, 0);
  // None of it is memory.
  assert.equal(s.rows('memoryFiles').length, 0);
});

test('offers stop at the cap until the main Mac takes some, and a batch is bounded in bytes', async () => {
  const s = await setup();
  await s.ctx.db.insert('memoryOfferCounts', { runnerId: MINI, count: 200 });
  assert.match(await refusal(call(s.ctx, sync.offerMemory, { key: MINI_KEY, runnerId: MINI, files: [{ path: 'memory/~/a.md', hash: H('a'), text: 'x' }] })), /already waiting/);
  const big = 'x'.repeat(100 * 1024);
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `memory/~/f${i}.md`, hash: H('b'), text: big }));
  assert.match(await refusal(call(s.ctx, sync.putMemory, { key: OWNER, files })), /bytes of text at once/);
});

// 30 Dec 2026: adding a computer is trusting it, so one nobody has chosen for
// gets the files; before API 202 it got none until switched on. `off` is the
// user's no, and stands.
test('a computer nobody has chosen for gets the memory, one switched off gets none, and switched on again it does', async () => {
  const s = await setup();
  await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
  const gets = async () => {
    const got = await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 });
    assert.deepEqual([got.rows.map((r: { path: string }) => r.path), got.seq, got.access], [FILES.map((f) => f.path), 2, 'on']);
  };
  await gets();
  assert.equal(await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'off' }), 'off');
  assert.deepEqual(await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 }), { rows: [], more: false, seq: 0, access: 'off' });
  // The main Mac's own key reads them whatever any runner's switch says.
  assert.equal((await call(s.ctx, sync.memorySince, { key: OWNER, after: 0 })).rows.length, 2);
  assert.equal(await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'on' }), 'on');
  await gets();
});

test("only the main Mac's key sets a runner's memory switch or reads the switches", async () => {
  const s = await setup();
  await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'off' });
  const OTHER_KEY = 'tbr_cloud';
  const OTHER = 'c10udc10udc1';
  await s.ctx.db.insert('runnerKeys', { runnerId: OTHER, keyHash: await sha256(OTHER_KEY), name: 'cloud', createdAt: 2 });
  await beat(s, OTHER_KEY, OTHER, 'cloud');
  // Not its own, not another runner's.
  for (const runnerId of [MINI, OTHER]) {
    assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key: MINI_KEY, runnerId, access: 'on' })), /only the main Mac's key/);
  }
  assert.match(await refusal(call(s.ctx, sync.listRunnerMemoryAccess, { key: MINI_KEY })), /only the main Mac's key/);
  assert.equal((await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })).access, 'off');
  // A heartbeat can't carry it either: the validator knows no such field.
  assert.notEqual(await refusal(call(s.ctx, sync.heartbeat, { key: MINI_KEY, runner: { runnerId: MINI, name: 'mac-mini', version: 'v', startedAt: '2026-12-16T00:00:00.000Z', draining: false, threadCount: 0, memoryAccess: 'on' } })), 'accepted');

  // The one nobody chose for is listed as what's true of it, so an app from before API 202 draws it on.
  assert.deepEqual(
    (await call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER })).map((r: { runnerId: string; name: string; access: string }) => [r.runnerId, r.name, r.access]).sort(),
    [[OTHER, 'cloud', 'on'], [MINI, 'mac-mini', 'off']].sort(),
  );
  // One runner's switch says nothing for another.
  assert.equal((await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })).access, 'off');
  assert.equal((await call(s.ctx, sync.memorySince, { key: OTHER_KEY, after: 0 })).access, 'on');
});

test("the switch is for a runner with a key of its own, and it outlasts that runner's heartbeats", async () => {
  const s = await setup();
  // The main Mac's own runner, on the main key: no switch, and not listed.
  await beat(s, OWNER, 'm5m5m5m5m5m5', 'M5');
  assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: 'm5m5m5m5m5m5', access: 'on' })), /no key of its own/);
  assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: 'nobody', access: 'on' })), /no key of its own/);
  assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: 'any', access: 'on' })), /runnerId must be/);
  assert.deepEqual((await call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER })).map((r: { runnerId: string }) => r.runnerId), [MINI]);
  // Its heartbeat replaces its row every minute; a no stays.
  await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'off' });
  await beat(s, MINI_KEY, MINI, 'mac-mini');
  assert.equal((await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })).access, 'off');
});

test("a runner switched off can't offer, and its off outlasts a new key and a revoked one", async () => {
  const s = await setup();
  const access = async (key: string) => (await call(s.ctx, sync.memorySince, { key, after: 0 })).access;
  const listed = async () => (await call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER })).map((r: { runnerId: string; access: string }) => [r.runnerId, r.access]);
  const offer = () => refusal(call(s.ctx, sync.offerMemory, { key: MINI_KEY, runnerId: MINI, files: [{ path: 'memory/~/a.md', hash: H('a'), text: 'x' }] }));
  assert.equal(await offer(), 'accepted', 'nobody chose for it');
  await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'off' });
  assert.match(await offer(), /until the main Mac switches its memory on/);
  assert.equal(s.rows('memoryOffers').length, 1);

  // Never chosen gets the files, so clearing the switch with the key would lift the no.
  const made = await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: MINI, name: 'mac-mini', ownerRunnerId: 'm5m5m5m5m5m5', replace: true });
  assert.equal(await access(made.key), 'off');
  assert.equal(await outcome(call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })), 'auth', 'the key it replaced reads nothing');
  await call(s.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: MINI });
  const again = await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: MINI, name: 'mac-mini', ownerRunnerId: 'm5m5m5m5m5m5' });
  assert.equal(await access(again.key), 'off');
  assert.deepEqual(await listed(), [[MINI, 'off']]);
});

const readd = async (s: Awaited<ReturnType<typeof setup>>) => (await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: MINI, name: 'mac-mini', ownerRunnerId: 'm5m5m5m5m5m5', replace: true })).key as string;
const gets = async (s: Awaited<ReturnType<typeof setup>>, key: string) => {
  const r = await call(s.ctx, sync.memorySince, { key, after: 0 });
  return [r.access, r.rows.length];
};
const ofRow = (s: Awaited<ReturnType<typeof setup>>) => s.rows('runners').find((r) => (r as unknown as { runnerId: string }).runnerId === MINI)!;
const setTo = (s: Awaited<ReturnType<typeof setup>>, access: 'on' | 'off') => call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access });
// As API 201 leaves an off: on the runner's row alone.
const offFrom201 = async (s: Awaited<ReturnType<typeof setup>>) => void (await s.ctx.db.patch(ofRow(s)._id, { memoryAccess: 'off' }));

for (const [from, off] of [['', (s: Awaited<ReturnType<typeof setup>>) => setTo(s, 'off')], [' from before API 202', offFrom201]] as const) {
  test(`an off${from} outlasts revoke --purge and adding the computer again, until it's switched on`, async () => {
    const s = await setup();
    await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
    await off(s);
    await call(s.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: MINI });
    for (let i = 0; !(await call(s.ctx, sync.purgeRunner, { key: OWNER, runnerId: MINI })).done; i++) assert.ok(i < 20);
    assert.equal(ofRow(s), undefined, 'its row is gone');
    const key = await readd(s);
    assert.deepEqual(await gets(s, key), ['off', 0]);
    await beat(s, key, MINI, 'mac-mini');
    assert.deepEqual(await gets(s, key), ['off', 0]);
    await setTo(s, 'on');
    assert.deepEqual(await gets(s, key), ['on', 2]);
    assert.equal(s.rows('memoryOff').length, 0);
  });

  test(`an off${from} outlasts a backend rolled back to API 201 that gives the computer a new key`, async () => {
    const s = await setup();
    await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
    await off(s);
    await beat(s, MINI_KEY, MINI, 'mac-mini');
    assert.equal((ofRow(s) as unknown as { memoryAccess?: string }).memoryAccess, 'off', 'which the older one reads');
    // Its clearMemoryAccess, with the key.
    const key = await readd(s);
    await s.ctx.db.patch(ofRow(s)._id, { memoryAccess: undefined });
    assert.deepEqual(await gets(s, key), ['off', 0]);
    assert.deepEqual(await call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER }), [{ runnerId: MINI, name: 'mac-mini', access: 'off' }]);
    // Switched on there, it's on here too.
    await s.ctx.db.patch(ofRow(s)._id, { memoryAccess: 'on' });
    assert.deepEqual(await gets(s, key), ['on', 2]);
  });
}

test('a computer is listed and can be switched off before it first connects, and its first ask gets nothing', async () => {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  const s = memoryBackend();
  await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
  const key = await readd(s);
  const listed = () => call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER });
  assert.deepEqual(await listed(), [{ runnerId: MINI, name: 'mac-mini', access: 'on' }]);
  assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key, runnerId: MINI, access: 'on' })), /only the main Mac's key/);
  await setTo(s, 'off');
  assert.deepEqual(await listed(), [{ runnerId: MINI, name: 'mac-mini', access: 'off' }]);
  assert.deepEqual(await gets(s, key), ['off', 0], 'with no heartbeat at all');
  await beat(s, key, MINI, 'Mini');
  assert.deepEqual(await gets(s, key), ['off', 0]);
  assert.deepEqual(await listed(), [{ runnerId: MINI, name: 'Mini', access: 'off' }]);
  assert.match(await refusal(call(s.ctx, sync.offerMemory, { key, runnerId: MINI, files: [] })), /until the main Mac switches its memory on/);
});

for (const [how, revoke] of [
  ['by hand', (s: Awaited<ReturnType<typeof setup>>) => call(s.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: MINI })],
  ['from the audit', async (s: Awaited<ReturnType<typeof setup>>) => {
    const rows = (await call(s.ctx, sync.audit, { key: OWNER, section: 'runnerKeys' })).rows as { kind: string; id: string; version: string; runnerId: string }[];
    const row = rows.find((r) => r.runnerId === MINI)!;
    assert.equal(await call(s.ctx, sync.auditRemove, { key: OWNER, rows: [{ kind: row.kind, id: row.id, version: row.version }] }), 1);
  }],
] as const) {
  test(`a key revoked ${how} gets no memory, offers none, and isn't one of the computers the main Mac puts memory up for`, async () => {
    const s = await setup();
    await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
    assert.equal((await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })).rows.length, 2);
    const anyOn = () => memoryAnyOn(BACKEND_API_VERSION, 'm5m5m5m5m5m5', () => call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER }));
    assert.equal(await anyOn(), true);
    await revoke(s);
    assert.equal(await outcome(call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 })), 'auth');
    assert.equal(await outcome(call(s.ctx, sync.offerMemory, { key: MINI_KEY, runnerId: MINI, files: [] })), 'auth');
    assert.match(await refusal(call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'on' })), /no key of its own/, 'and with no live key there is nothing to switch');
    assert.equal(await anyOn(), false);
  });
}

// What the main Mac asks each pass before it puts anything up (memory-sync.ts).
test('the main Mac has nobody to put memory up for until another computer has a live key and is not off', async () => {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  const s = memoryBackend();
  const anyOn = () => memoryAnyOn(BACKEND_API_VERSION, 'm5m5m5m5m5m5', () => call(s.ctx, sync.listRunnerMemoryAccess, { key: OWNER }));
  assert.equal(await anyOn(), false);
  await beat(s, OWNER, 'm5m5m5m5m5m5', 'M5');
  assert.equal(await anyOn(), false, 'the only Mac there is');
  const made = await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: MINI, name: 'mac-mini', ownerRunnerId: 'm5m5m5m5m5m5' });
  assert.equal(await anyOn(), true, 'added, with nothing to switch');
  await beat(s, made.key, MINI, 'mac-mini');
  assert.equal(await anyOn(), true);
  await call(s.ctx, sync.setRunnerMemoryAccess, { key: OWNER, runnerId: MINI, access: 'off' });
  assert.equal(await anyOn(), false);
});

test('a runner that has every memory file reads none of them when it asks again', async () => {
  const s = await setup();
  await call(s.ctx, sync.putMemory, { key: OWNER, files: FILES });
  const first = await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 0 });
  assert.equal(first.seq, 2);
  s.resetReads();
  assert.deepEqual(await call(s.ctx, sync.memorySince, { key: MINI_KEY, after: 2 }), { rows: [], more: false, seq: 2, access: 'on' });
  // Its key, its own row and any no to it, for whether it may have them.
  assert.ok(s.reads() <= 3, 'read ' + s.reads() + ' rows');
});
