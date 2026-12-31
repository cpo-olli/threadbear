// What each other computer sends for search, and one's archive cleared,
// from the main Mac (archive-access.ts; `tb runner archive`), over the real
// Convex functions in memory. That no thread may is rpc-gate.test.ts's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letSend } from '../helpers/archive-memory.ts';
import { call, load, memoryBackend } from '../helpers/convex-memory.ts';
import { accessInTime, archiveAccessLines, clearArchiveOf, formatArchiveAccess, listArchiveAccess, runnerArchive, type ArchiveAccess, type ArchiveAccessRow, type ArchiveAccessDeps } from '../../src/archive-access.ts';

const archive = load('archive');
const sync = load('sync');
const OWNER = 'o'.repeat(48);
const SELF = 'laptop000001';
const BRUCE = 'bruce0000001';
const CLOUD = 'cloud0000001';
const MIB = 1024 * 1024;
const NOT = "it isn't sending its threads (to start it, turn Thread search off and on there, in Settings > Advanced > Experiments)";

async function world(over: Partial<ArchiveAccessDeps> = {}) {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  const b = memoryBackend();
  for (const [runnerId, name] of [[BRUCE, 'bruce'], [CLOUD, 'cloud\u001b[2J']] as const) {
    await b.ctx.db.insert('runnerKeys', { runnerId, keyHash: runnerId, name, createdAt: 1 });
    await b.ctx.db.insert('runners', { runnerId, name, version: '1', lastSeenAt: 1, startedAt: new Date(0).toISOString(), draining: false, threadCount: 0 });
  }
  const calls: string[] = [];
  const deps: ArchiveAccessDeps = {
    apiVersion: () => 195,
    ownerKey: () => true,
    selfId: () => SELF,
    call: (_kind, fn, args) => {
      calls.push(fn);
      return call(b.ctx, archive[fn.split(':')[1]!], { key: OWNER, ...args });
    },
    ...over,
  };
  // The runner's methods as main.ts has them, and what the command says.
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const methods: Record<string, (p: { runnerId: string }) => Promise<unknown>> = {
    'runners.archiveAccess': () => listArchiveAccess(deps),
    'runners.clearArchive': (p) => clearArchiveOf(deps, p.runnerId),
  };
  const tb = async (line: string) => {
    out.length = err.length = 0;
    const words = line.split(' ').filter(Boolean);
    const args = words.filter((w) => !w.startsWith('--'));
    const client = { call: (m: string, p?: Record<string, unknown>) => (asked.push(m), methods[m]!(p as never)) };
    const code = await runnerArchive(client, args, { yes: words.includes('--yes'), json: words.includes('--json') }, (s) => out.push(s), (s) => (err.push(s), 2));
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const beat = (threadSearch: 'off' | 'here' | 'shared') => b.ctx.db.patch(b.rows('runners').find((r) => r.runnerId === BRUCE)!._id, { threadSearch });
  const hold = async (runnerId: string) => {
    const usage = b.rows('archiveUsage').find((u) => u.runnerId === runnerId);
    if (usage) await b.ctx.db.patch(usage._id, { bytes: 3 * MIB, files: 40, indexBytes: 2 * MIB, indexFiles: 2 });
    else await b.ctx.db.insert('archiveUsage', { runnerId, bytes: 3 * MIB, files: 40, indexBytes: 2 * MIB, indexFiles: 2 });
    for (let i = 0; i < 450; i++) await b.ctx.db.insert('archiveMarks', { threadId: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000001`, runnerId, throughSeq: 1, rules: 1, updatedAt: 1 });
  };
  return { b, deps, calls, asked, tb, beat, hold };
}

test('the switches there were for a computer to share, and to search, say that Thread search there is the one switch, and change nothing', async () => {
  const w = await world();
  for (const line of ['share on', 'share off', 'share on --yes', 'share', 'search on', 'search on --yes', 'search off', 'search']) {
    const said = await w.tb(`${BRUCE} ${line}`);
    assert.deepEqual([said.code, said.out], [2, ''], line);
    assert.match(said.err, /^Nothing has changed: Thread search on a computer is the one switch now\. On, it sends its threads and its agents search the others' [^\n]*$/);
  }
  assert.deepEqual([w.asked, w.b.rows('archiveUsage')], [[], []]);
});

test('how much a computer searched the others today, and one told no before, is said in its line; nothing while it searched none', async () => {
  const w = await world();
  await letSend(w.b, BRUCE, true);
  await w.beat('shared');
  const now = Date.now();
  const lines = async () => archiveAccessLines(await listArchiveAccess(w.deps), now);
  assert.doesNotMatch((await lines())[1]!, /agents/);
  const key = w.b.rows('runnerKeys').find((k) => k.runnerId === BRUCE)!._id;
  const use = (over: Record<string, unknown>) => ({ from: now - (now % 3_600_000), reads: 0, bytes: 0, ...over });
  await w.b.ctx.db.insert('archiveSearchUse', { key: `key:${key}`, hour: use({ reads: 14_500 }), day: use({ from: now - (now % 86_400_000), bytes: 3 * MIB, searches: 280, texts: 1 }) });
  assert.match((await lines())[1]!, /; its agents searched the others: 280 searches and 1 read today \(UTC\), 3\.0 MiB read, and stopped at its limit for this hour$/);
  assert.match((await w.tb('')).out, /280 searches[^]*\nOnce you turn Thread search on at a computer, it sends its threads by itself and its agents can search every other computer's\./);
  await w.b.ctx.db.patch(w.b.rows('archiveUsage').find((u) => u.runnerId === BRUCE)!._id, { searches: false });
  assert.match((await lines())[1]!, /; its agents can't search the others, as you once chose here \(a new key for it ends that: tb runner add\)$/);
});

test('a backend from before 202: the list says whose agents it lets search nothing, and never that they all can', async () => {
  const w = await world();
  const { call: real } = w.deps;
  for (const [old, api] of [[{}, 181], [{ searches: true }, 201], [{ searches: false }, 201]] as const) {
    w.deps.apiVersion = () => api;
    w.deps.call = async (kind, fn, args) => ((await real(kind, fn, args)) as ArchiveAccessRow[]).map(({ used: _u, ...r }) => ({ ...r, ...old }));
    const { out } = await w.tb('');
    assert.equal(/; its agents can't search the others, as your Convex is older than this Threadbear$/m.test(out), 'searches' in old && !old.searches);
    assert.doesNotMatch(out, /its agents (searched|can search)/);
    assert.match(out, /it sends its threads by itself\. With it off,/);
  }
});

test('a computer that is sending is not cleared, as Convex says: turn Thread search off there first, or revoke its key', async () => {
  const w = await world();
  await w.hold(BRUCE);
  await letSend(w.b, BRUCE, true);
  await w.beat('shared');
  assert.match((await w.tb(`${BRUCE} clear`)).out, /It's refused while that computer is sending, .*turn Thread search off there first/);
  await assert.rejects(w.tb(`${BRUCE} clear --yes`), /^Error: Thread search is on at bruce, so it would send its threads again\. Turn it off there first, or revoke its key/);
  assert.equal(w.b.rows('archiveMarks').length, 450);
  await w.beat('off');
  assert.equal((await w.tb(`${BRUCE} clear --yes`)).code, 0);
  assert.equal(w.b.rows('archiveMarks').length, 0);
});

test('clearing a computer says what it removes, and does nothing until --yes; then it goes on to the end', async () => {
  const w = await world();
  await w.beat('off');
  await w.hold(BRUCE);
  await w.hold(CLOUD);
  const said = await w.tb(`${BRUCE} clear`);
  assert.equal(said.code, 2);
  assert.match(said.out, /3\.0 MiB of text and 2\.0 MiB of search index, in 42 files, with the record of what it had sent\./);
  assert.match(said.out, /Its threads, messages, schedules and key stay/);
  // What it leaves, and what doesn't come back.
  assert.match(said.out, /Text of threads that have moved off it to another computer stays/);
  assert.match(said.out, /not what a thread moved to it had before the move\. That part goes now and isn't sent again\./);
  assert.ok(!/everything from the start|nothing/i.test(said.out), said.out);
  assert.equal(w.b.rows('archiveMarks').length, 900);
  assert.ok(!w.calls.includes('archive:clearRunnerArchive'));
  const done = await w.tb(`${BRUCE} clear --yes`);
  assert.equal(done.code, 0);
  assert.match(done.out, /Text of threads that moved off it is their new computer's, and stays\.$/);
  assert.ok(w.calls.filter((c) => c === 'archive:clearRunnerArchive').length >= 3, 'a batch a call');
  assert.deepEqual([...new Set(w.b.rows('archiveMarks').map((m) => m.runnerId))], [CLOUD]);
  assert.match((await w.tb('')).out, /bruce \(bruce0000001\): thread search is off there, so it sends nothing$/m);
});

test('a clear Convex stops part way is an error, and run again it goes on', async () => {
  const w = await world();
  await w.hold(BRUCE);
  let left = 2;
  const { call: real } = w.deps;
  w.deps.call = async (kind, fn, args) => {
    if (fn === 'archive:clearRunnerArchive' && !left--) throw new Error('fetch failed');
    return real(kind, fn, args);
  };
  await assert.rejects(w.tb(`${BRUCE} clear --yes`), /cut off part way \(fetch failed\)\. .* and hidden: run it again and it carries on\./);
  assert.ok(w.b.rows('archiveMarks').length > 0);
  // One that never got there says no more than that.
  left = 0;
  await assert.rejects(w.tb(`${BRUCE} clear --yes`), /didn't get an answer, so it may not have begun \(fetch failed\)/);
  assert.equal((await w.tb(`${BRUCE} clear --yes`)).code, 0);
  assert.equal(w.b.rows('archiveMarks').length, 0);
});

test("tb status doesn't wait for a list that never comes, nor fail with one refused", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const never = accessInTime({ call: () => new Promise(() => undefined) });
  t.mock.timers.tick(2000);
  assert.equal(await Promise.race([never, new Promise((r) => setImmediate(r, 'still waiting'))]), undefined);
  assert.equal(await accessInTime({ call: () => Promise.reject(new Error('refused')) }), undefined);
  assert.deepEqual(await accessInTime({ call: async () => ({ runners: [] }) }), { runners: [] });
});

test('each computer in a line: whether it sends, what it holds, what may be missing; tb status has those with something there', async () => {
  const w = await world();
  const now = Date.now();
  const lines = async () => archiveAccessLines(await listArchiveAccess(w.deps), now);
  assert.deepEqual(await lines(), [], 'none sends: tb status says nothing');
  await w.beat('shared');
  await w.hold(BRUCE);
  await w.hold(CLOUD);
  await letSend(w.b, BRUCE, true);
  await letSend(w.b, CLOUD, false);
  await w.b.ctx.db.insert('archiveReports', { runnerId: BRUCE, at: now - 5 * 60_000, to: 1, gaps: [], threads: [{ why: 'sending', n: 3, from: 0, some: [] }] });
  assert.deepEqual(await lines(), [
    "Other computers' threads in search:",
    '  bruce (bruce0000001): sends its threads; 3.0 MiB of text and 2.0 MiB of search index, of the 300.0 MiB it may hold; some may be missing, of 3 threads (said 5 min ago)',
    // Its name, which that computer gives itself, can't move the cursor.
    `  cloud [2J (cloud0000001): ${NOT}; 5.0 MiB from before is still in Convex, and hidden (tb runner archive cloud0000001 clear removes it)`,
  ]);
  const saying = (says: string, over: Partial<ArchiveAccessRow> = {}) => formatArchiveAccess({ runners: [{ runnerId: BRUCE, name: 'bruce', live: true, shares: true, there: 'shared', textBytes: 0, indexBytes: 0, files: 0, allowance: MIB, movedIn: 0, said: says === 'none' ? null : { at: now, says: says as 'all', threads: 0, gaps: 0 }, ...over }] }, now).split('\n')[0]!;
  assert.match(saying('none'), /hasn't said yet/);
  assert.match(saying('all'), /all of it can be found/);
  // What moved in had text before it came, which this can't answer for.
  assert.match(saying('all', { movedIn: 1 }), /all it sent can be found \(said 0 min ago\); what 1 thread had before moving to it may not be found$/);
  assert.match(saying('all', { movedIn: 21 }), /what more than 20 threads had before/);
  // More is lacking than is counted.
  assert.match(saying('some', { said: { at: now, says: 'some', threads: 1, gaps: 0, more: true } }), /some may be missing, of 1 thread and maybe more \(said/);
  assert.match(saying('off'), /it said it sends nothing, so none of it is shown/);
  assert.match(saying('reading'), /still reading/);
  assert.match(saying('unsure'), /can't say/);
  await call(w.b.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: BRUCE });
  assert.match((await lines())[1]!, /its key is revoked, so it sends nothing; 5\.0 MiB from before/);
});

test('there is no switch for this Mac, a computer with no key, sync off, a runner key or an older backend; nor a command half typed', async () => {
  const w = await world();
  for (const id of [SELF, 'nobody000001']) {
    assert.match((await w.tb(`${id} clear --yes`)).err, /isn't another computer/);
    await assert.rejects(clearArchiveOf(w.deps, id), /main Mac|isn't another computer/);
  }
  for (const line of [`${BRUCE}`, `${BRUCE} clear all`, `${BRUCE} on`]) assert.match((await w.tb(`${line} --yes`)).err, /^usage: tb runner archive/);
  assert.deepEqual(w.b.rows('archiveUsage'), []);
  const cases: [Partial<ArchiveAccessDeps>, RegExp][] = [
    [{ apiVersion: () => undefined }, /needs sync on/],
    [{ ownerKey: () => false }, /Only the main Mac's runner/],
    [{ apiVersion: () => 179 }, /needs backend API 180; it's on 179/],
  ];
  for (const [over, why] of cases) {
    const x = await world(over);
    assert.match(((await listArchiveAccess(x.deps)) as ArchiveAccess).blocked ?? '', why);
    assert.match((await x.tb('')).out, why);
    assert.match((await x.tb(`${BRUCE} clear --yes`)).err, why);
    await assert.rejects(clearArchiveOf(x.deps, BRUCE), why);
    assert.deepEqual(x.calls, [], 'nothing is asked of the backend');
  }
});

test("why one sends nothing, in one plain reason with what to do: off there, not turned on by its user, or this Convex too old", async () => {
  let api = 195;
  const w = await world({ apiVersion: () => api });
  const line = async () => (await w.tb('')).out.split('\n').find((l) => l.startsWith('bruce'))!;
  assert.equal(await line(), `bruce (bruce0000001): ${NOT}`);
  await w.beat('off');
  assert.equal(await line(), 'bruce (bruce0000001): thread search is off there, so it sends nothing');
  for (const there of ['here', 'shared'] as const) {
    await w.beat(there);
    for (const said of [undefined, false]) {
      if (said === false) await letSend(w.b, BRUCE, false);
      assert.equal(await line(), `bruce (bruce0000001): ${NOT}`, `${there}, ${said}`);
    }
  }
  // It would send, and no user of it could change that.
  api = 194;
  assert.equal(await line(), 'bruce (bruce0000001): it sends nothing, as your Convex is too old to take its threads (it deploys with the next update; if it still sends nothing then, turn Thread search off and on there)');
  await w.beat('here');
  assert.equal(await line(), `bruce (bruce0000001): ${NOT}`);
  await letSend(w.b, BRUCE, true);
  await w.beat('shared');
  assert.match(await line(), /: sends its threads; .*it hasn't said yet what can be found$/);
});
