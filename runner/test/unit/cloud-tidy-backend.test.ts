// Tidying a Cloud thread while Cloud is asleep (docs/cloud-runner.md, "Tidying
// while it's asleep"): it shows at once on the Mac, the phones and the website
// (which both ask through phone:update), doesn't wake Cloud, and never flips
// back, whatever Cloud sends as it wakes and in whichever order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend, THREAD_BASICS } from '../helpers/convex-memory.ts';
import { later, OWNER } from '../helpers/action-backend.ts';
import { makeHarness, tick } from '../helpers/fakes.ts';
import { nullLogger } from '../../src/log.ts';
import { ConvexSync } from '../../src/sync.ts';

const CLOUD = 'cloud-1a2b3c4d';
const CLOUD_KEY = 'tbr_' + 'a'.repeat(64);
const LAPTOP = 'cb921b2447ea';
const LAPTOP_KEY = 'tbr_' + 'b'.repeat(64);
const TOKEN = 'phone-token';
const URL_ = 'https://happy-otter-1.convex.cloud';
const T = 'thread-1';
const DAY = 24 * 60 * 60_000;
const SHIELD = 16_000;

const { sha256 } = load('lib') as { sha256: (s: string) => Promise<string> };
const sync = load('sync');
const relay = load('relay');
const phone = load('phone');
const machines = load('machines');
const cloudRunner = load('cloudRunner');
const cloudHost = load('cloudHost');
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the loaded backend modules aren't typed either
type Thing = Record<string, any>;
type From = 'mac' | 'phone';

// The deployment, with Cloud set up and one thread on it, and Cloud itself: what its own record says,
// sent and changed only when a test has it do so.
// `old`: a Cloud from before API 199, which doesn't say its rows have gone.
async function world(over: { rec?: Thing; asleep?: boolean; runnerId?: string; old?: boolean } = {}) {
  Object.assign(process.env, { RUNNER_KEY: OWNER, CONVEX_CLOUD_URL: URL_ });
  delete process.env.RUNNER_KEY_NEXT;
  const b = memoryBackend();
  const runnerId = over.runnerId ?? CLOUD;
  const key = runnerId === CLOUD ? CLOUD_KEY : LAPTOP_KEY;
  let keyId = '';
  for (const [id, k, name] of [[CLOUD, CLOUD_KEY, 'Cloud'], [LAPTOP, LAPTOP_KEY, 'laptop']] as const) {
    const made = await b.ctx.db.insert('runnerKeys', { runnerId: id, keyHash: await sha256(k), name, createdAt: 1 });
    if (id === CLOUD) keyId = made;
    await b.ctx.db.insert('runners', { runnerId: id, name, version: 'v', startedAt: 'x', draining: false, threadCount: 1, lastSeenAt: Date.now() });
  }
  // pruneFiles does nothing before it.
  await b.ctx.db.insert('backendMarks', { name: 'limits-2026-11-07-done' });
  await b.ctx.db.insert('tokens', { hash: await sha256(TOKEN), name: 'iphone', kind: 'phone', expiresAt: Date.now() + 1000 * DAY, createdAt: Date.now() });
  await b.ctx.db.insert('cloudHosts', {
    runnerId: CLOUD, name: 'Cloud', ownerRunnerId: 'm5', app: 'threadbear-abc', org: 'Personal', region: 'syd', url: URL_, disk: 'tb_disk', commit: 'a'.repeat(40),
    sealed: 'x', keyExpiresAt: Date.now() + 300 * DAY, bootTokenHash: '', keyId, busyUntil: 0, createdAt: 1, hostState: { kind: 'ready', machineId: 'abc', at: 1 }, hostStateTimers: [],
  });
  const rec: Thing = { title: 'Shelves', needsYou: true, unread: true, status: 'idle', at: Date.now() - DAY, ...over.rec };
  const putAway = () => rec.archivedAt || (rec.snoozedUntil && Date.parse(rec.snoozedUntil) > Date.now());
  // The rows as Cloud would write them now, sent when `send` is called (late, in the tests of one in flight).
  const written = () => {
    const both = Object.fromEntries(['archivedAt', 'snoozedUntil', 'starredAt', 'waitState'].filter((k) => rec[k]).map((k) => [k, rec[k]]));
    const { lastActivityMs: _, ...basics } = THREAD_BASICS;
    const base = { ...basics, ...both, threadId: T, title: rec.title, status: rec.status, unread: rec.unread, lastActivityAt: new Date(rec.at).toISOString() };
    const threads = [{
      ...base, runnerId, lastActivityMs: rec.at, needsYou: rec.needsYou && !putAway(), view: rec.archivedAt ? 'den' : putAway() && !rec.starredAt ? 'hibernating' : 'inbox',
      ...(rec.woke ? { woke: rec.woke } : {}), ...(rec.newsAt ? { newsAt: rec.newsAt } : {}), ...(rec.pendingReviews ? { pendingReviews: rec.pendingReviews } : {}), ...(rec.snoozedUntilRestart ? { snoozedUntilRestart: true } : {}),
      ...(rec.waitingForRoom ? { waitingForRoom: rec.waitingForRoom } : {}), ...(rec.waitingForNetwork ? { waitingForNetwork: rec.waitingForNetwork } : {}),
    }];
    const index = [{ ...base, needsYou: rec.needsYou }];
    return async () => {
      await call(b.ctx, sync.upsertThreads, { key, threads });
      await call(b.ctx, sync.setThreadIndex, { key, runnerId, rows: index, removed: [] });
    };
  };
  const push = () => written()();
  await push();
  const asleep = () => call(b.ctx, sync.bye, { key, runnerId });
  // Its heartbeat, from the same start or another.
  let started = Date.now();
  const awake = () => call(b.ctx, sync.heartbeat, { key, runner: { runnerId, name: runnerId === CLOUD ? 'Cloud' : 'laptop', version: 'v', draining: false, threadCount: 1, startedAt: new Date(started).toISOString() } });
  await awake();
  if (over.asleep !== false) await asleep();
  // Only the looks at what's due to come back.
  for (const j of [...(b.scheduled as { fn: string }[])]) if (!/cloudRunner\.due/.test(j.fn)) b.scheduled.splice(b.scheduled.indexOf(j), 1);

  const ask = (from: From, change: Thing): Promise<string> =>
    from === 'mac'
      ? call(b.ctx, relay.queueCommand, { key: OWNER, runnerId, threadId: T, kind: 'update', args: change })
      : call(b.ctx, phone.update, { token: TOKEN, threadId: T, change });
  const pending = (): Thing[] => call(b.ctx, sync.pendingCommands, { key, runnerId }) as unknown as Thing[];
  const endSleep = () => { for (const k of ['snoozedUntil', 'snoozedUntilRestart']) delete rec[k]; };
  // It ends what's over its time, once it has done what was asked (runner.ts letSnoozesEnd).
  const endDue = () => {
    if (!rec.snoozedUntil || Date.parse(rec.snoozedUntil) > Date.now()) return;
    endSleep();
    if (rec.waitState === 'hibernating') delete rec.waitState;
    if (!rec.archivedAt) Object.assign(rec, { woke: { at: new Date(Date.now()).toISOString() }, unread: true, needsYou: true });
  };
  // As Cloud does it: `asked` when, for one that waited.
  const apply = (a: Thing, asked = Date.now()) => {
    if (a.archive) rec.archivedAt = new Date().toISOString();
    if (a.unarchive) {
      if (rec.snoozedUntil && Date.parse(rec.snoozedUntil) <= asked) endSleep();
      delete rec.archivedAt;
    }
    if (a.wake) for (const k of ['snoozedUntil', 'snoozedUntilRestart', 'woke']) delete rec[k];
    if (a.snooze) {
      rec.snoozedUntil = a.snooze.untilRestart ? '9999-12-31T00:00:00.000Z' : a.snooze.until;
      delete rec.woke;
    }
    if (a.markSeen && Math.max(rec.at, ...[rec.woke?.at, rec.newsAt].map((x) => (x ? Date.parse(x) : 0))) <= asked) { rec.unread = false; rec.needsYou = false; delete rec.woke; }
    if (a.title) rec.title = a.title;
    if (typeof a.star === 'boolean') { if (a.star) rec.starredAt = new Date().toISOString(); else delete rec.starredAt; }
    // A message brings it back, and is answered.
    if (a.text) { delete rec.archivedAt; delete rec.snoozedUntil; Object.assign(rec, { at: Date.now(), unread: true, needsYou: true }); }
  };
  const take = (commandId: string) => call(b.ctx, sync.takeCommand, { key, commandId });
  // Its rows go first (runner/src/sync.ts sendRows), as `push` before it does here.
  const finish = (commandId: string, ok = true, rowsSent = true) => call(b.ctx, sync.finishCommand, { key, commandId, ok, ...(ok ? (over.old ? {} : { rowsSent }) : { note: 'no' }) });
  // Takes what's waiting in order, `each` looking after every step.
  const catchUp = async (each: () => Promise<void> = async () => {}) => {
    for (const c of await pending()) {
      assert.equal(await take(c.commandId), true);
      await each();
      apply(c.args, c.createdAt);
      await push();
      await each();
      await finish(c.commandId);
      await each();
    }
    if (!rec.snoozedUntil || Date.parse(rec.snoozedUntil) > Date.now()) return;
    endDue();
    await push();
  };
  // Runs what's been scheduled for the tidying, `ms` from now, a look at a hibernation only once it's due. `only` leaves the rest waiting.
  const jobs = b.scheduled as { fn: string; args: Thing; at: number }[];
  const run = (ms = 0, only = /cloudTidy|commandEnded|endGone|cloudRunner\.due/) => later(ms, async () => {
    const mine = jobs.filter((j) => only.test(j.fn) && !(j.fn.endsWith('.due') && j.at > Date.now()));
    for (const j of mine) {
      jobs.splice(jobs.indexOf(j), 1);
      const [, mod, name] = j.fn.split('.');
      await call(b.ctx, load(mod!)[name!], j.args);
    }
  });
  // Started again, by when the backend has asked it again for what it had in hand.
  const boot = async (settled = true) => {
    started = Math.max(Date.now(), started + 1);
    await awake();
    while (settled && jobs.some((j) => /askOn/.test(j.fn))) await run(0, /askOn/);
  };
  // How many starts for a hibernation that ran out Fly has been asked for by now, each with its last check just before
  // (cloudRunner.ts startDue). `taken`: whether Fly says yes.
  const starts = async (ms = 0, taken = true) => {
    await run(ms);
    let n = 0;
    for (const j of jobs.filter((x) => x.fn.endsWith('cloudRunner.startDue'))) await later(ms, async () => {
      jobs.splice(jobs.indexOf(j), 1);
      const { at, ...job } = j.args;
      const asked = await call(b.ctx, cloudRunner.stillDue, job);
      if (asked) n++;
      if (!asked || !taken) await call(b.ctx, cloudRunner.notStarted, { at });
    });
    return n;
  };
  // The same, looking every `step` for all that time.
  const startsWithin = async (from: number, to: number, o: { step?: number; taken?: boolean } = {}) => {
    let n = 0;
    for (let ms = from; ms <= to; ms += o.step ?? 3000) n += await starts(ms, o.taken);
    return n;
  };
  // The state machines' timers due by then (a command's 14 days).
  const timers = (ms: number) => later(ms, async () => {
    for (const x of b.pendingTimers().filter((y: { at: number }) => y.at <= Date.now())) {
      await call(b.ctx, machines.deliver, x.args);
      b.timerRan(x.id);
    }
  });
  const row = (): Thing => b.rows('threads').find((r: Thing) => r.threadId === T)!;
  // What each app shows of it: the phones' and website's row, the Mac's sidebar row, and the counts, which must agree.
  const shown = async () => {
    const p = (await call(b.ctx, phone.thread, { token: TOKEN, threadId: T })).thread as Thing;
    const [m] = (await call(b.ctx, sync.threadIndexSince, { key: OWNER, runners: [{ runnerId }] })) as Thing[];
    const counts = await call(b.ctx, phone.counts, { token: TOKEN });
    for (const k of ['title', 'archivedAt', 'snoozedUntil', 'starredAt', 'unread']) assert.equal(m![k], p[k], `the Mac and the phone agree on ${k}`);
    assert.deepEqual(counts, { hibernating: p.view === 'hibernating' ? 1 : 0, den: p.view === 'den' ? 1 : 0 });
    return { view: p.view as string, title: p.title as string, starred: Boolean(p.starredAt), unread: p.unread as boolean, needsYou: p.needsYou as boolean, macNeedsYou: m!.needsYou as boolean, snoozedUntil: p.snoozedUntil as string | undefined, woke: Boolean(p.woke), waitState: m!.waitState as string | undefined };
  };
  const state = async (from: From, commandId: string) =>
    (from === 'mac' ? await call(b.ctx, relay.commandState, { key: OWNER, commandId }) : await call(b.ctx, phone.command, { token: TOKEN, commandId })).state as string;
  const waiting = () => b.rows('commands').filter((c: Thing) => c.state === 'pending').length;
  const kept = () => b.rows('cloudTidies').filter((t: Thing) => !String(t.threadId).startsWith('filler')).length;
  return { ...b, rec, startedAt: () => new Date(started).toISOString(), written, push, asleep, awake, boot, ask, pending, take, finish, apply, endDue, catchUp, run, starts, startsWithin, timers, row, shown, state, waiting, kept, jobs, wakes: () => jobs.filter((j) => /cloudRunner\.dispatch/.test(j.fn)).length, tidy: () => b.rows('cloudTidies').find((t: Thing) => t.threadId === T) as Thing | undefined };
}

for (const from of ['mac', 'phone'] as const) {
  test(`archived from the ${from} while Cloud sleeps: it goes at once, stays gone as Cloud wakes, and doesn't wake it`, async () => {
    const s = await world();
    const id = await s.ask(from, { archive: true });
    const look = async () => assert.equal((await s.shown()).view, 'den');
    await look();
    assert.equal((await s.shown()).needsYou, false);
    assert.equal(await s.state(from, id), 'done', 'the app hears it is done');
    assert.deepEqual([s.wakes(), s.waiting()], [0, 1], 'Cloud is left asleep, with it to do');

    // Awake, it sends the row it had before it has looked at what's waiting.
    await s.awake();
    await s.push();
    await look();
    await s.catchUp(look);
    assert.deepEqual([s.kept(), s.waiting(), await s.state(from, id)], [0, 0, 'done'], 'nothing left over');
  });

  test(`every kind of tidying from the ${from} shows at once and stays`, async () => {
    const until = new Date(Date.now() + DAY).toISOString();
    const cases: [Thing, Thing, Thing][] = [
      [{ snooze: { until } }, {}, { view: 'hibernating', snoozedUntil: until, needsYou: false }],
      [{ snooze: { untilRestart: true } }, {}, { view: 'hibernating' }],
      [{ wake: true }, { snoozedUntil: until, waitState: 'hibernating' }, { view: 'inbox', snoozedUntil: undefined, needsYou: true, waitState: undefined }],
      [{ unarchive: true }, { archivedAt: until }, { view: 'inbox', needsYou: true }],
      [{ star: true }, {}, { view: 'inbox', starred: true }],
      [{ star: false }, { starredAt: until, snoozedUntil: until }, { view: 'hibernating', starred: false }],
      [{ title: '  Bookshelves ' }, {}, { title: 'Bookshelves' }],
      [{ markSeen: true }, { waitState: 'needsYou' }, { unread: false, needsYou: false, macNeedsYou: false, waitState: undefined }],
      // A review waiting on Mike goes on needing him, however often it's looked at.
      [{ markSeen: true }, { pendingReviews: 1, waitState: 'needsYou' }, { unread: false, needsYou: true, waitState: 'needsYou' }],
    ];
    for (const [change, rec, want] of cases) {
      const s = await world({ rec });
      const look = async () => {
        const now = (await s.shown()) as Thing;
        for (const [k, v] of Object.entries(want)) assert.equal(now[k], v, `${JSON.stringify(change)}: ${k}`);
      };
      const id = await s.ask(from, change);
      await look();
      assert.deepEqual([await s.state(from, id), s.wakes()], ['done', 0]);
      await s.awake();
      await s.push();
      await look();
    }
  });
}

test('of several changes to one thing only the last is kept, and only it waits for Cloud', async () => {
  const s = await world();
  const ids: string[] = [];
  for (const change of [{ archive: true }, { title: 'One' }, { unarchive: true }, { title: 'Two' }]) ids.push(await s.ask('mac', change));
  const look = async () => {
    const { view, title } = await s.shown();
    assert.deepEqual([view, title], ['inbox', 'Two']);
  };
  await look();
  for (let i = 0; i < 40; i++) await s.ask('mac', { star: i % 2 === 0 });
  assert.deepEqual([s.tidy()!.changes.length, s.waiting()], [3, 3], 'however often it changes');
  for (const id of ids) assert.equal(await s.state('mac', id), 'done');
  await s.awake();
  await s.push();
  await s.catchUp(look);
  assert.equal(s.kept(), 0);
});

test('changes that come to nothing leave Cloud nothing to send, and still clear up', async () => {
  const s = await world();
  await s.ask('phone', { archive: true });
  await s.ask('mac', { unarchive: true });
  await s.awake();
  // It sends a row only when it isn't the last one it sent, so not here.
  for (const c of await s.pending()) { await s.take(c.commandId); await s.finish(c.commandId); }
  assert.deepEqual([(await s.shown()).view, s.kept()], ['inbox', 0]);
});

test('Cloud woken by a message in that same thread: archived until the message brings it back, never hidden after', async () => {
  const s = await world();
  await s.ask('mac', { archive: true });
  await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: 'send', args: { text: 'and the hinges?' } });
  assert.equal(s.wakes(), 1, 'the message wakes it');
  await s.awake();
  await s.push();
  assert.equal((await s.shown()).view, 'den');
  await s.catchUp();
  // Straight away, not once what guarded the archive has run out.
  const now = await s.shown();
  assert.deepEqual([now.view, now.unread, now.needsYou], ['inbox', true, true]);
  await s.run(SHIELD);
  assert.equal((await s.shown()).view, 'inbox');
});

test('a message first, then archived before Cloud is up: it ends archived', async () => {
  const s = await world();
  await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: 'send', args: { text: 'last thing' } });
  await s.ask('phone', { archive: true });
  await s.awake();
  await s.push();
  await s.catchUp(async () => assert.equal((await s.shown()).view, 'den'));
  await s.run(SHIELD);
  assert.equal((await s.shown()).view, 'den');
});

// Cloud's own runner against the backend, as the runner decides what goes when.
// Its row was on its way when the archive came, and lands after all it can of
// what follows: with it in, the thread was back in the Inbox as soon as Cloud took
// anything else for it.
for (const [table, fn] of [['threads', 'sync:upsertThreads'], ['threadIndex', 'sync:setThreadIndex']] as const) {
  test(`a ${table} row Cloud wrote before a change and that lands late never shows, whatever Cloud says and takes meanwhile`, async () => {
    const s = await world({ asleep: false });
    const h = makeHarness();
    const { thread } = h.runner.create({ text: 'Shelves', cwd: h.cfg.defaults.cwd, accountId: 'claude-3' });
    const session = h.adapter.last;
    session.init();
    session.result('completed');
    const row = (): Thing | undefined => s.rows(table).find((r: Thing) => r.threadId === thread.id);
    let onCommands: ((v: unknown) => void) | undefined;
    let late: PromiseWithResolvers<void> | undefined;
    let held = false;
    let asked = false;
    const shown: string[] = [];
    const landed: string[] = [];
    // One at a time, as the backend commits them.
    let turn: Promise<unknown> = Promise.resolve();
    const commit = (name: string, args: Thing) => (turn = turn.catch(() => {}).then(async () => {
      const [mod, f] = name.split(':');
      const out = await call(s.ctx, load(mod!)[f!], args);
      landed.push(name);
      if (asked) shown.push(row()?.archivedAt ? 'archived' : `in the Inbox after ${name}`);
      return out;
    }));
    const tell = async () => onCommands?.(await call(s.ctx, sync.pendingCommands, { key: CLOUD_KEY, runnerId: CLOUD }));
    const cloud = new ConvexSync({
      config: { enabled: true, url: URL_, name: 'Cloud', runnerId: CLOUD }, key: CLOUD_KEY, cloudMachineId: 'abc', home: h.home, version: 'v', startedAt: new Date().toISOString(), clock: h.clock, log: nullLogger,
      runner: { onNotification: (n) => h.runner.onNotification(n), list: (i) => h.runner.list(i), get: (id) => h.runner.get(id), events: (id, o) => h.runner.events(id, o) },
      commands: { update: (c: Parameters<typeof h.runner.update>[0]) => h.runner.update(c), threadCommands: (id: string) => h.runner.threadCommands(id) } as never,
      post: async (_kind, name, args) => {
        if (late && !held && name === fn) {
          held = true;
          await late.promise;
        }
        return commit(name, args as Thing);
      },
      subscriber: { subscribe: (name, _args, update) => { if (name === 'sync:pendingCommands') onCommands = update; return () => {}; }, close: () => {} },
    });
    // `ms`: how much later each look at it is, for what goes on a timer.
    const until = async (what: string, ok: () => boolean, ms = 0) => {
      for (const end = Date.now() + 10_000; !ok(); await tick()) {
        assert.ok(Date.now() < end, what);
        h.clock.advance(ms);
      }
      await turn.catch(() => {});
    };
    cloud.start();
    await until('its row is up', () => row()?.title === 'Shelves', 500);

    late = Promise.withResolvers<void>();
    h.runner.update({ threadId: thread.id, title: 'Hinges' });
    await until('the row from before the archive is on its way', () => held, 500);
    // Asked while the backend took it to be asleep.
    await s.asleep();
    const id: string = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: thread.id, kind: 'update', args: { archive: true } });
    asked = true;
    await tell();
    await until('Cloud has done it', () => Boolean(h.runner.get(thread.id).archivedAt));
    // Time to say so, if it would without waiting for that row.
    await tick(200);
    await turn;
    const rows = () => landed.filter((x) => x === fn).length;
    const before = rows();
    late.resolve();
    // The next thing it takes for the thread, before any row that's only due later.
    const next: string = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: thread.id, kind: 'slashCommands', args: {} });
    const done = (c: string) => s.rows('commands').find((x: Thing) => x._id === c)!.state === 'done';
    await until('the late row is in', () => rows() > before);
    await tell();
    await until('both are done', () => done(id) && done(next));
    await until('its rows have it', () => rows() > before + 1 && !s.kept(), 500);
    assert.deepEqual([...new Set(shown)], ['archived'], shown.join(', '));
    assert.equal(row()!.title, 'Hinges');
    await cloud.stop();
  });
}

test('looked at while asleep, then something new said: the new reply shows as unread', async () => {
  const s = await world();
  await s.ask('phone', { markSeen: true });
  await s.awake();
  await s.catchUp();
  // A schedule of its own, with no command from here.
  Object.assign(s.rec, { unread: true, needsYou: true, at: Date.now() + 1 });
  await s.push();
  assert.deepEqual([(await s.shown()).unread, (await s.shown()).needsYou], [true, true]);
});

test('weeks asleep: what was tidied waits as itself, in its place, however long that is', async () => {
  const s = await world();
  const first = await s.ask('phone', { archive: true });
  const asked = s.rows('commands')[0]!.createdAt;
  await later(DAY, () => s.ask('mac', { title: 'Two' }));
  const look = async () => assert.deepEqual([(await s.shown()).view, (await s.shown()).title], ['den', 'Two']);
  for (const days of [15, 30]) {
    await s.timers(days * DAY);
    await later(days * DAY, () => call(s.ctx, sync.pruneFiles, {}));
    await s.run(days * DAY);
    await look();
  }
  assert.deepEqual((await s.pending()).map((c) => [c.args.archive ?? c.args.title, c.createdAt === asked]), [[true, true], ['Two', false]]);
  assert.equal((await s.pending())[0]!.commandId, first);
  assert.deepEqual([s.wakes(), await s.state('phone', first)], [0, 'done']);
  await later(30 * DAY, async () => {
    await s.awake();
    await s.push();
    await s.catchUp(look);
  });
  assert.equal(s.kept(), 0);
});

test('Cloud stops after taking a change: started again it is asked first, before a message, and nothing moves meanwhile', async () => {
  // Stopped before it did it, or after it did and before it said so.
  for (const did of [false, true]) {
    const s = await world();
    const id = await s.ask('mac', { archive: true });
    const message = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: 'send', args: { text: 'one more' } });
    const look = async () => assert.equal((await s.shown()).view, 'den');
    await s.awake();
    await s.take(id);
    if (did) s.apply({ archive: true });
    await s.boot();
    await s.push();
    await look();
    // It still has the list from before, with only the message in it.
    if (!did) {
      await assert.rejects(s.take(message), /asked before this/);
      assert.equal(s.rows('commands').find((c: Thing) => c._id === message)!.state, 'pending');
    }
    const order: string[] = [];
    await s.catchUp(async () => void order.push((await s.shown()).view));
    assert.deepEqual(order, ['den', 'den', 'den', 'den', 'inbox', 'inbox'], 'archived, then the message brings it back');
    assert.deepEqual([s.kept(), s.waiting()], [0, 0]);
  }
});

test('one Cloud takes and never finishes waits again as itself when its lease ends, and a late answer still settles it', async () => {
  for (const ok of [true, false]) {
    const s = await world();
    const id = await s.ask('mac', { archive: true });
    await s.awake();
    await s.take(id);
    if (ok) { s.apply({ archive: true }); await s.push(); }
    await s.timers(3 * 60 * 60_000 + 1000);
    await s.run(3 * 60 * 60_000 + 1000);
    assert.deepEqual([(await s.shown()).view, (await s.pending()).map((c) => c.commandId), await s.state('mac', id)], ['den', [id], 'done']);
    await s.finish(id, ok);
    assert.deepEqual([(await s.shown()).view, s.waiting(), s.kept(), await s.state('mac', id)], [ok ? 'den' : 'inbox', 0, 0, ok ? 'done' : 'failed']);
  }
});

test("nothing asked later of a thread is taken before an earlier change is done, however it's held up, and other threads go on", async () => {
  const s = await world();
  const back = await s.ask('phone', { archive: true });
  const message = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: 'send', args: { text: 'one more' } });
  const name = await s.ask('mac', { title: 'Two' });
  await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: 'other', runnerId: CLOUD, title: 'other', needsYou: false, view: 'inbox' });
  const other = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: 'other', kind: 'send', args: { text: 'hi' } });
  const held = async (why: string) => {
    for (const id of [message, name]) await assert.rejects(s.take(id), /asked before this/, why);
    assert.equal((await s.shown()).view, 'den', why);
  };
  await s.awake();
  await held('waiting');
  assert.equal(await s.take(back), true);
  await held('taken');
  // It did it, and couldn't say so.
  s.apply({ archive: true });
  await s.push();
  await held('done, but not said to be');
  await s.boot();
  await held('started again');
  await s.take(back);
  await s.timers(3 * 60 * 60_000 + 1000);
  await held('its lease over');
  assert.equal(await s.take(other), true);
  await s.finish(other);
  await s.catchUp();
  assert.deepEqual([(await s.shown()).view, (await s.shown()).title, s.kept(), s.waiting()], ['inbox', 'Two', 0, 0]);
});

test("a change takes over from another device's only for good: with its own signed out, the earlier one stands again", async () => {
  const s = await world();
  await s.ask('mac', { archive: true });
  await s.ask('phone', { unarchive: true });
  await s.ask('phone', { title: 'Mine' });
  assert.deepEqual([(await s.shown()).view, (await s.shown()).title], ['inbox', 'Mine']);
  const token = s.rows('tokens')[0]!._id;
  await s.ctx.db.patch(token, { revokedAt: Date.now() });
  // Its own wait runs out before the sweep has come round.
  await s.timers(15 * DAY);
  await s.run(15 * DAY);
  await call(s.ctx, sync.dropSenderCommands, { tokenId: token });
  assert.deepEqual([s.row().view, s.row().title, s.waiting()], ['den', 'Shelves', 1]);
  // Taken before it was signed out, with Cloud stopped before it did it: not asked again.
  const t = await world();
  const id = await t.ask('phone', { archive: true });
  await t.awake();
  await t.take(id);
  await t.ctx.db.patch(t.rows('tokens')[0]!._id, { revokedAt: Date.now() });
  await t.boot();
  assert.deepEqual([t.row().view, t.kept()], ['inbox', 0]);
});

test("a Cloud from before API 199 doesn't say its rows have gone: a late one is held off for a while, then its own rows show", async () => {
  const s = await world({ old: true });
  const id = await s.ask('mac', { archive: true });
  await s.awake();
  const old = s.written();
  await s.take(id);
  s.apply({ archive: true });
  await s.finish(id);
  await old();
  assert.equal((await s.shown()).view, 'den');
  await s.push();
  await s.run(SHIELD);
  assert.deepEqual([(await s.shown()).view, s.kept()], ['den', 0]);
});

test('a Cloud update in between: its new release sends the old row, takes nothing until it has settled, and nothing moves', async () => {
  const s = await world();
  const id = await s.ask('mac', { archive: true });
  const host = s.rows('cloudHosts')[0]!;
  await s.ctx.db.patch(host._id, { hostState: { kind: 'updating', machineId: 'abc', commit: 'b'.repeat(40), retryAt: 0, giveUpAt: Date.now() + DAY, tries: 0 } });
  await s.awake();
  await s.push();
  assert.equal((await s.shown()).view, 'den');
  assert.deepEqual(await s.pending(), []);
  // Tidied again meanwhile: it can't be taken yet, so it counts at once too.
  await s.ask('phone', { title: 'Two' });
  assert.equal((await s.shown()).title, 'Two');
  await s.ctx.db.patch(host._id, { hostState: { kind: 'ready', machineId: 'abc', at: Date.now() } });
  await s.catchUp(async () => assert.equal((await s.shown()).view, 'den'));
  assert.equal(await s.state('mac', id), 'done');
});

test("one Cloud won't do goes back to how the thread is there", async () => {
  const s = await world();
  const id = await s.ask('mac', { archive: true });
  await s.awake();
  await s.take(id);
  await s.finish(id, false);
  assert.deepEqual([(await s.shown()).view, (await s.shown()).needsYou, s.kept(), await s.state('mac', id)], ['inbox', true, 0, 'failed']);
});

test("a phone signed out before Cloud wakes: what it asked for doesn't stand", async () => {
  const s = await world();
  await s.ask('phone', { archive: true });
  await s.ctx.db.patch(s.rows('tokens')[0]!._id, { revokedAt: Date.now() });
  await call(s.ctx, sync.dropSenderCommands, { tokenId: s.rows('tokens')[0]!._id });
  assert.deepEqual([s.row().view, s.kept(), s.waiting()], ['inbox', 0, 0]);
});

const HOUR = 60 * 60_000;
const inAnHour = () => new Date(Date.now() + HOUR).toISOString();
const seenByMike = { needsYou: false, unread: false };

test('a hibernation until a set time that runs out while Cloud sleeps starts Cloud then, and Cloud ends it', async () => {
  for (const how of ['asked while asleep', "Cloud's own", 'an agent asked', 'moved to a later time first', 'archived and brought back meanwhile', 'there before this was'] as const) {
    const s = await world({ rec: { ...seenByMike }, asleep: false });
    const until = inAnHour();
    if (how === "Cloud's own" || how === 'there before this was') {
      Object.assign(s.rec, { snoozedUntil: until, waitState: 'hibernating' });
      await s.push();
      if (how === 'there before this was') {
        for (const m of s.rows('backendMarks').filter((x: Thing) => x.name.startsWith('cloud'))) await s.ctx.db.delete(m._id);
        s.jobs.length = 0;
        await s.awake();
        for (let i = 0; i < 3; i++) await s.run();
      }
    }
    await s.asleep();
    if (how === 'asked while asleep') await s.ask('phone', { snooze: { until } });
    if (how === 'an agent asked') await s.ask('mac', { snooze: { until }, by: 'agent' });
    if (how === 'moved to a later time first') {
      await s.ask('phone', { snooze: { until: new Date(Date.now() + 60_000).toISOString() } });
      await s.ask('phone', { snooze: { until } });
    }
    if (how === 'archived and brought back meanwhile') {
      await s.ask('phone', { snooze: { until } });
      await s.ask('phone', { archive: true });
      assert.equal(await s.starts(100_000), 0);
      await s.ask('phone', { unarchive: true });
    }
    const look = async (view = 'hibernating') => assert.deepEqual([(await s.shown()).view, (await s.shown()).unread], [view, view === 'inbox'], how);
    await look();
    for (const early of [0, 60_000, HOUR - 1000]) assert.equal(await s.starts(early), 0, `${how}: not before its time`);
    assert.equal(await s.starts(HOUR + 10), 1, how);
    // On its way: looked at again until it's up, and then no more.
    await later(HOUR + 20_000, async () => {
      await s.boot();
      await s.push();
      assert.equal(await s.starts(), 0, 'up');
      for (const c of await s.pending()) { await s.take(c.commandId); s.apply(c.args, c.createdAt); await s.push(); await s.finish(c.commandId); }
      s.endDue();
      await s.push();
      await look('inbox');
      await s.asleep();
    });
    for (const ms of [2 * HOUR, 3 * HOUR, DAY]) assert.equal(await s.starts(ms), 0, 'once');
    assert.deepEqual([s.kept(), s.jobs.filter((j) => /push\.notify/.test(j.fn)).length, s.wakes()], [0, 1, 0], how);
  }
});

test('a thread out of room starts Cloud when its limit resets, whatever else comes first', async () => {
  const s = await world({ rec: { ...seenByMike }, asleep: false });
  s.rec.waitingForRoom = { until: inAnHour(), accountId: 'a' };
  await s.push();
  await s.asleep();
  for (const early of [0, HOUR - 1000]) assert.equal(await s.starts(early), 0, 'not before');
  // Tidied meanwhile, which isn't Cloud's writing.
  await s.ask('phone', { title: 'Shelving' });
  await s.ask('phone', { archive: true });
  await s.ask('phone', { unarchive: true });
  assert.equal(await s.starts(HOUR + 10), 1);
  await later(HOUR + 20_000, async () => {
    await s.boot();
    delete s.rec.waitingForRoom;
    await s.push();
    await s.asleep();
  });
  for (const ms of [2 * HOUR, DAY]) assert.equal(await s.starts(ms), 0, 'once');
  // Put away, it waits for whoever brings it back, and a later reset is a time of its own.
  const other = await world({ rec: { ...seenByMike }, asleep: false });
  other.rec.waitingForRoom = { until: inAnHour() };
  await other.push();
  other.rec.waitingForRoom = { until: new Date(Date.now() + 3 * HOUR).toISOString() };
  await other.push();
  await other.asleep();
  assert.equal(await other.startsWithin(HOUR, 2 * HOUR, { step: 60_000 }), 0);
  await other.ask('phone', { archive: true });
  assert.equal(await other.startsWithin(3 * HOUR, 4 * HOUR, { step: 60_000 }), 0);
});

test('a thread waiting for the network has Cloud started every hour for a day, unless Cloud is up or the wait is over', async () => {
  const waiting = async () => {
    const s = await world({ rec: { ...seenByMike }, asleep: false });
    s.rec.waitingForNetwork = { since: new Date(Date.now()).toISOString() };
    await s.push();
    await s.asleep();
    return s;
  };
  const s = await waiting();
  // Each start tries, gets nowhere, and Cloud sleeps again.
  const hours = async (from: number, to: number) => {
    const at: number[] = [];
    for (let min = from; min < to; min++) if (await s.starts(min * 60_000)) {
      at.push(min);
      await later(min * 60_000 + 20_000, async () => { await s.boot(); await s.push(); await s.asleep(); });
    }
    return at;
  };
  assert.deepEqual(await hours(0, 5 * 60), [90, 151, 212, 273], 'Cloud itself stays up the first half hour, and each is an hour after the last start');
  assert.equal((await hours(5 * 60, 3 * 24 * 60)).length, 20, 'and once more after a day, to say it has stopped');
  assert.equal(s.jobs.filter((j) => j.fn.endsWith('.due')).length, 0);

  const over = await waiting();
  assert.equal(await over.starts(90 * 60_000 + 10), 1);
  await later(91 * 60_000, async () => { await over.boot(); delete over.rec.waitingForNetwork; await over.push(); await over.asleep(); });
  assert.equal(await over.startsWithin(92 * 60_000, DAY, { step: 10 * 60_000 }), 0);

  // A renewed Sprites key is worth trying at once; not with nobody waiting.
  for (const waits of [true, false]) {
    const k = await waiting();
    if (!waits) { delete k.rec.waitingForNetwork; await k.push(); }
    const wake = () => later(40 * 60_000, () => call(k.ctx, load('cloudTidy').wakeWaiting, { runnerId: CLOUD }));
    await wake();
    assert.equal(await k.startsWithin(40 * 60_000, 45 * 60_000), waits ? 1 : 0);
    if (!waits) continue;
    await later(46 * 60_000, async () => { await k.boot(); await k.asleep(); });
    assert.deepEqual([await k.startsWithin(47 * 60_000, 105 * 60_000, { step: 60_000 }), await k.starts(106 * 60_000 + 10)], [0, 1], 'and the next is an hour after that');
  }
});

test('one start an hour is every waiting thread\'s try, however far apart they began, and each still gets its last', async () => {
  const s = await world({ rec: { ...seenByMike }, asleep: false });
  const began = Date.now();
  const since = (min: number) => new Date(began + min * 60_000).toISOString();
  s.rec.waitingForNetwork = { since: since(0) };
  await s.push();
  // Nine more, six minutes apart.
  const rows = [...Array(9).keys()].map((i) => ({ ...THREAD_BASICS, threadId: `w${i}`, runnerId: CLOUD, title: 't', needsYou: false, view: 'inbox', lastActivityAt: since(0), waitingForNetwork: { since: since(6 * (i + 1)) } }));
  await call(s.ctx, sync.upsertThreads, { key: CLOUD_KEY, threads: rows });
  await s.asleep();
  const at: number[] = [];
  for (let min = 0; min < 2 * 24 * 60; min++) if (await s.starts(min * 60_000)) {
    at.push(min);
    await later(min * 60_000 + 20_000, async () => { await s.boot(); await s.asleep(); });
  }
  const day = at.filter((min) => min <= 23 * 60);
  assert.equal(day[0], 90);
  assert.ok(day.length >= 21 && day.length <= 23, `${day.length} in a day`);
  assert.ok(day.slice(1).every((min, i) => min - day[i]! >= 60), `${day}`);
  // Each has one a day after it began, to say it has stopped.
  for (let i = 0; i < 10; i++) assert.ok(at.some((min) => min >= 24 * 60 + 6 * i && min <= 24 * 60 + 6 * i + 35), `${i}: ${at.slice(-6)}`);
  assert.ok(at.length <= 28, `${at.length} in all`);
  assert.equal(s.jobs.filter((j) => j.fn.endsWith('.due')).length, 0);
});

test('many due together get one start, and one archived, woken, put off or until Cloud restarts none', async () => {
  const until = inAnHour();
  const s = await world({ rec: { ...seenByMike } });
  for (let i = 0; i < 40; i++) {
    await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: `t${i}`, runnerId: CLOUD, title: 't', needsYou: false, view: 'inbox' });
    await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: `t${i}`, kind: 'update', args: { snooze: { until } } });
  }
  assert.equal(await s.startsWithin(HOUR, HOUR + 5 * 60_000), 1);

  for (const change of [{ archive: true }, { wake: true }, { snooze: { until: new Date(Date.now() + DAY).toISOString() } }, { snooze: { untilRestart: true } }]) {
    const one = await world({ rec: { ...seenByMike } });
    await one.ask('phone', { snooze: { until } });
    await one.ask('phone', change);
    for (const ms of [HOUR + 10, 2 * HOUR, 5 * HOUR]) assert.equal(await one.starts(ms), 0, JSON.stringify(change));
  }
});

test("a start Fly turns down is tried again as a message's is, then every hour for a day; none for a Cloud that's updating, moving, being deleted or can't be started", async () => {
  const put = async () => {
    const s = await world({ rec: { ...seenByMike } });
    await s.ask('phone', { snooze: { until: inAnHour() } });
    return s;
  };
  const s = await put();
  const no = { taken: false };
  assert.equal(await s.startsWithin(HOUR, HOUR + 3 * 60_000, no), 9, 'as often as for a message');
  assert.equal(await s.startsWithin(HOUR + 4 * 60_000, 2 * HOUR, { ...no, step: 60_000 }), 0);
  assert.equal(await s.startsWithin(2 * HOUR, 25 * HOUR + 10 * 60_000, { ...no, step: 60_000 }), 23, 'and every hour of that day');
  assert.equal(await s.startsWithin(26 * HOUR, 4 * 24 * HOUR, { ...no, step: HOUR }), 0, "then it's Cloud's, when it next starts");
  // Another one due before that isn't kept waiting by it, nor a name given to the first another go.
  const t = await put();
  await t.startsWithin(HOUR, HOUR + 3 * 60_000, no);
  await later(HOUR + 4 * 60_000, () => t.ask('phone', { title: 'Shelving' }));
  assert.equal(await t.startsWithin(HOUR + 4 * 60_000, HOUR + 6 * 60_000), 0);
  await later(HOUR + 6 * 60_000, () => t.ask('phone', { snooze: { until: new Date(Date.now() + 60_000).toISOString() } }));
  assert.equal(await t.starts(HOUR + 7 * 60_000 + 10), 1);

  const host = (kind: string, more: Thing = {}) => ({ hostState: { kind, machineId: 'abc', commit: 'b'.repeat(40), retryAt: 0, giveUpAt: Date.now() + DAY, tries: 0, at: 1, ...more } });
  const removing = { hostState: { kind: 'removing', settledAt: 0, retryAt: 0, tries: 0 } };
  for (const [why, patch] of [['updating', host('updating')], ['moving', host('moving', { to: 'iad' })], ['being put back', host('movingBack', { to: 'iad' })], ['being put back, and stuck', host('movingBack', { to: 'iad', error: 'No room.' })], ['being deleted', removing], ['its key has run out', { keyExpiresAt: 1 }]] as const) {
    const one = await put();
    const row = one.rows('cloudHosts')[0]!;
    const was = { hostState: row.hostState, keyExpiresAt: row.keyExpiresAt };
    await one.ctx.db.patch(row._id, patch);
    assert.equal(await one.startsWithin(HOUR, HOUR + 5 * 60_000, { step: 20_000 }), 0, why);
    if (why === 'being deleted') continue;
    await one.ctx.db.patch(row._id, was);
    assert.ok(await one.startsWithin(HOUR + 6 * 60_000, 3 * HOUR, { step: 60_000 }) > 0, `${why}, and then not`);
  }
  // Deleted between the look and the start.
  const late = await put();
  await late.run(HOUR);
  await late.ctx.db.patch(late.rows('cloudHosts')[0]!._id, removing);
  assert.equal(await late.starts(HOUR), 0);
});

test('a Cloud that starts and is never heard from is started three times at most for one time, however many threads are due then', async () => {
  for (const many of [1, 12]) {
    const until = inAnHour();
    const s = await world({ rec: { ...seenByMike } });
    await s.ask('phone', { snooze: { until } });
    for (let i = 1; i < many; i++) {
      await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: `t${i}`, runnerId: CLOUD, title: 't', needsYou: false, view: 'inbox' });
      await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: `t${i}`, kind: 'update', args: { snooze: { until } } });
    }
    assert.equal(await s.startsWithin(HOUR, HOUR + 10 * 60_000), 1, 'given time to come up');
    assert.equal(await s.startsWithin(HOUR + 11 * 60_000, 4 * 24 * HOUR, { step: 10 * 60_000 }), 2, `${many}`);
    // The next time is one of its own.
    await later(5 * 24 * HOUR, () => s.ask('phone', { snooze: { until: inAnHour() } }));
    assert.equal(await s.starts(5 * 24 * HOUR + HOUR + 10), 1);
  }
});

test("one thread's time says nothing of another's, whichever Cloud wrote last", async () => {
  const s = await world({ rec: { ...seenByMike }, asleep: false });
  const { lastActivityMs: _, ...basics } = THREAD_BASICS;
  const until = (ms: number) => new Date(Date.now() + ms).toISOString();
  const rows = (list: [string, string][]) => call(s.ctx, sync.upsertThreads, { key: CLOUD_KEY, threads: list.map(([threadId, snoozedUntil]) => ({ ...basics, lastActivityMs: 1, threadId, runnerId: CLOUD, title: 't', needsYou: false, view: 'hibernating', snoozedUntil })) });
  await rows([['tomorrow', until(DAY)]]);
  await s.asleep();
  // One long over its time and one for weeks on, in one write, and another just as the first is due.
  const [soon, weeks] = [until(1000), until(20 * DAY)];
  await rows([['soon', soon], ['weeks', weeks]]);
  await later(1500, () => rows([['week', until(7 * DAY)]]));
  assert.equal(await s.starts(2000), 1);
  await later(20_000, async () => { await s.boot(); await s.asleep(); });
  assert.equal(await s.starts(DAY - 1000), 0);
  assert.equal(await s.startsWithin(DAY, DAY + 60_000), 1);
});

test('one Cloud started for and could not end is not started for again', async () => {
  const s = await world({ rec: { ...seenByMike } });
  await s.ask('phone', { snooze: { until: inAnHour() } });
  assert.equal(await s.starts(HOUR + 10), 1);
  await later(HOUR + 20_000, async () => { await s.boot(); await s.asleep(); });
  assert.equal(await s.startsWithin(HOUR + 30_000, 5 * HOUR, { step: 60_000 }), 0);
});

test('its time passing while archived is over quietly, and it is back in the Inbox when brought out', async () => {
  for (const askedAsleep of [true, false]) {
    const s = await world({ rec: { ...seenByMike }, asleep: false });
    const until = inAnHour();
    if (askedAsleep) {
      await s.asleep();
      await s.ask('mac', { snooze: { until } });
      await s.ask('mac', { archive: true });
    } else {
      Object.assign(s.rec, { snoozedUntil: until, archivedAt: new Date().toISOString() });
      await s.push();
      await s.asleep();
    }
    assert.equal(await s.starts(HOUR + 10), 0);
    assert.equal(s.row().view, 'den');
    await later(2 * HOUR, async () => {
      await s.ask('phone', { unarchive: true });
      const look = async () => assert.deepEqual([(await s.shown()).view, (await s.shown()).unread, (await s.shown()).woke, (await s.shown()).snoozedUntil], ['inbox', false, false, undefined]);
      await look();
      await s.boot();
      await s.push();
      await s.catchUp(look);
      await look();
    });
    assert.deepEqual([s.kept(), await s.starts(3 * HOUR)], [0, 0]);
  }
});

test('seen is seen up to when it was asked: what came since stays unread, here and once Cloud has done it', async () => {
  for (const what of ['a reply', 'its hibernation ending', 'a note'] as const) {
    const s = await world({ asleep: false });
    const id = await s.ask('phone', { markSeen: true });
    assert.equal((await s.shown()).unread, false);
    // Cloud hadn't heard of that yet.
    await later(5000, async () => {
      if (what === 'a reply') Object.assign(s.rec, { at: Date.now(), unread: true, needsYou: true });
      else if (what === 'a note') Object.assign(s.rec, { newsAt: new Date(Date.now()).toISOString(), unread: true, needsYou: true });
      else Object.assign(s.rec, { woke: { at: new Date(Date.now()).toISOString() }, unread: true, needsYou: true });
      await s.push();
      const look = async () => assert.deepEqual([(await s.shown()).unread, (await s.shown()).needsYou, (await s.shown()).macNeedsYou], [true, true, true], what);
      await look();
      await s.take(id);
      const again = await s.ask('phone', { markSeen: true });
      assert.notEqual(again, id, 'looked at again, that counts');
      assert.equal((await s.shown()).unread, false);
      s.apply({ markSeen: true }, s.rows('commands').find((c: Thing) => c._id === id)!.createdAt);
      await s.push();
      await s.finish(id);
      assert.equal((await s.shown()).unread, false);
      await s.catchUp();
      assert.deepEqual([(await s.shown()).unread, s.kept()], [false, 0]);
    });
  }
});

test("a row too big for the backend is said to be left out, and the change stays over the old one until one fits", async () => {
  const s = await world({ asleep: false });
  const row = (over: Thing) => ({ ...THREAD_BASICS, threadId: T, title: 'Shelves', needsYou: true, unread: true, ...over });
  const { lastActivityMs: _, ...big } = row({ coordinatorProjectId: 'x'.repeat(200_000) });
  assert.deepEqual(await call(s.ctx, sync.setThreadIndex, { key: CLOUD_KEY, runnerId: CLOUD, rows: [big], removed: [] }), { skipped: [T] });
  const { lastActivityMs: __, ...fits } = row({});
  assert.equal(await call(s.ctx, sync.setThreadIndex, { key: CLOUD_KEY, runnerId: CLOUD, rows: [fits], removed: [] }), null);
  const id = await s.ask('mac', { archive: true });
  await s.take(id);
  s.apply({ archive: true });
  await s.finish(id, true, false);
  await s.run(SHIELD);
  assert.deepEqual([(await s.shown()).view, s.kept()], ['den', 0]);
  delete s.rec.archivedAt;
  await s.push();
  assert.equal((await s.shown()).view, 'inbox');
});

test('Cloud starting reads none of what it has in hand but the tidying, however much that is', async () => {
  const s = await world();
  const id = await s.ask('mac', { archive: true });
  await s.awake();
  await s.take(id);
  const c = s.rows('commands')[0]!;
  for (let i = 0; i < 25; i++) await s.ctx.db.insert('commands', { ...Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_'))), kind: 'send', kept: undefined, threadId: `t${i}`, args: { text: 'x'.repeat(800_000) } });
  for (let i = 0; i < 60; i++) {
    await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: `t${i}`, runnerId: CLOUD, title: 't', needsYou: false, view: 'inbox' });
    const one = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: `t${i}`, kind: 'update', args: { archive: true } });
    await s.take(one);
  }
  s.resetReads();
  await later(1000, async () => { for (let i = 0; i < 4; i++) await (i ? s.run() : s.boot()); });
  assert.ok(s.bytesRead() < 2_000_000, `${s.bytesRead()} bytes`);
  assert.equal(s.rows('commands').filter((x: Thing) => x.kept && x.state === 'pending').length, 61);
});

test("until all it had in hand is back in its queue, a Cloud that has started is told that isn't all there is", async () => {
  const s = await world({ asleep: false });
  const waits = async () => Boolean(((await s.awake()) as Thing).cloudIdle.changing);
  assert.equal(await waits(), false);
  for (let i = 0; i < 230; i++) await s.ctx.db.insert('cloudTidies', { threadId: `filler-${i}`, runnerId: CLOUD, changes: [{ op: 'archive', at: 1 }], thread: { title: 'x', unread: false, needsYou: false } });
  const id = await s.ask('mac', { archive: true });
  await s.take(id);
  await later(1000, async () => {
    await s.boot(false);
    assert.deepEqual([await waits(), (await s.pending()).length], [true, 0], 'it had taken the archive');
    // And again before that's done, which starts over.
    await later(11 * 60_000, async () => assert.equal(await waits(), false, 'not for ever'));
    await later(1000, async () => {
      await s.boot(false);
      for (let i = 0; i < 2; i++) { assert.equal(await waits(), true); await s.run(0, /askOn/); }
      assert.deepEqual([await waits(), (await s.pending()).map((c) => c.commandId)], [false, [id]]);
    });
  });
});

test('an owner key retired with tidying of its still waiting: that goes as Cloud next writes or takes anything, however old, and hides nothing', async () => {
  for (const how of ['a reply', 'a message', 'Cloud starting', 'the hourly sweep'] as const) for (const age of [0, 20 * DAY]) {
    const s = await world({ rec: { ...seenByMike }, asleep: false });
    const id = await s.ask('mac', { archive: true });
    await s.timers(age);
    await later(age, async () => {
      process.env.RUNNER_KEY = 'the-next-owner-key';
      try {
        assert.equal(s.row().view, 'den');
        if (how === 'a reply') {
          Object.assign(s.rec, { at: Date.now(), unread: true, needsYou: true });
          await s.push();
        } else if (how === 'a message') {
          const sent = await call(s.ctx, phone.send, { token: TOKEN, threadId: T, text: 'and?' }) as string;
          assert.equal(await s.take(sent), true);
        } else if (how === 'Cloud starting') await s.boot();
        else await call(s.ctx, sync.dropLegacyCommands, {});
        await s.run();
        assert.deepEqual([s.row().view, s.row().archivedAt, s.kept(), s.rows('commands').find((c: Thing) => c._id === id)!.state], ['inbox', undefined, 0, 'failed'], how);
        if (how === 'a reply') assert.equal(s.jobs.filter((j) => /push\.notify/.test(j.fn)).length, 1, 'and is heard of');
      } finally {
        process.env.RUNNER_KEY = OWNER;
      }
    });
  }
});

test("a message behind tidying Cloud is still at waits while Cloud is there, and fails as any does once it isn't", async () => {
  const s = await world({ asleep: false });
  await s.take(await s.ask('mac', { archive: true }));
  const id = (await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: 'send', args: { text: 'and?' } })) as string;
  const state = () => s.rows('commands').find((c: Thing) => c._id === id)!.state;
  const pass = async (from: number, to: number, there: boolean) => {
    for (let ms = from; ms <= to; ms += 15_000) await later(ms, async () => { if (there) await s.awake(); await s.run(0, /dispatch/); });
  };
  await pass(0, 5 * 60_000, true);
  assert.equal(state(), 'pending');
  await pass(6.5 * 60_000, 8 * 60_000, false);
  assert.equal(state(), 'failed');
});

test('woken by hand just after its time has passed, before the backend has got to it: it still needs its user', async () => {
  const s = await world({ rec: { needsYou: true, snoozedUntil: new Date(Date.now() + 60_000).toISOString(), waitState: 'hibernating' } });
  await later(61_000, async () => {
    await s.ask('mac', { wake: true });
    const now = await s.shown();
    assert.deepEqual([now.view, now.needsYou, now.macNeedsYou], ['inbox', true, true]);
  });
});

test('while Cloud is awake a change shows at once too, so one it stops halfway through is kept', async () => {
  const s = await world({ asleep: false });
  const id = await s.ask('mac', { archive: true });
  assert.deepEqual([(await s.shown()).view, await s.state('mac', id), s.wakes()], ['den', 'done', 0]);
  await s.catchUp();
  assert.deepEqual([(await s.shown()).view, s.kept()], ['den', 0]);
  // Taken in time, and then it stops.
  const back = await s.ask('mac', { unarchive: true });
  await s.take(back);
  await s.asleep();
  await s.run(6000);
  assert.deepEqual([(await s.shown()).view, await s.state('mac', back)], ['inbox', 'done']);
  await s.boot();
  await s.push();
  await s.catchUp();
  assert.deepEqual([(await s.shown()).view, s.kept(), s.rec.archivedAt], ['inbox', 0, undefined]);
});

test('something new said as Cloud says it has done a change shows straight away', async () => {
  const s = await world({ asleep: false });
  await s.ask('phone', { archive: true });
  await s.catchUp();
  delete s.rec.archivedAt;
  Object.assign(s.rec, { unread: true, needsYou: true, at: Date.now() + 1 });
  await s.push();
  assert.deepEqual([(await s.shown()).view, (await s.shown()).needsYou], ['inbox', true]);
});

test('a laptop that is only shut is as it was: its thread waits for it', async () => {
  const s = await world({ runnerId: LAPTOP });
  const id = await s.ask('mac', { archive: true });
  await s.run(6000);
  assert.deepEqual([(await s.shown()).view, await s.state('mac', id), s.kept()], ['inbox', 'pending', 0]);
});

test("what needs Cloud itself: hibernating in words and Not it, keep waiting wake it; its access, model and login don't show until it's up", async () => {
  for (const [change, wakes] of [[{ snooze: { said: 'when the PR lands', untilRestart: true } }, 1], [{ keepWaiting: 'msg-1' }, 1], [{ permissionMode: 'ask' }, 0], [{ model: 'claude-opus-5-6' }, 0]] as const) {
    const s = await world();
    const id = await s.ask('mac', change);
    assert.deepEqual([s.wakes(), await s.state('mac', id), s.kept(), (await s.shown()).view], [wakes, 'pending', 0, 'inbox'], JSON.stringify(change));
  }
  // Nothing in it to read, so nothing for a model (the same test on both sides, runner/src/in-words.ts).
  for (const said of [null, '  ']) {
    const s = await world();
    await s.ask('mac', { snooze: { untilRestart: true, said } });
    assert.deepEqual([s.wakes(), (await s.shown()).view], [0, 'hibernating']);
  }
  const agent = await world();
  await agent.ask('mac', { snooze: { said: 'later' }, by: 'agent' });
  assert.equal(agent.wakes(), 0);
});

test('what was already waiting when this reached the backend is taken on by the next heartbeats, a page at a time, going on after a pass that stopped', async () => {
  const s = await world({ rec: { needsYou: false, unread: false } });
  const put = async (threadId: string) => {
    await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId, runnerId: CLOUD, title: threadId, needsYou: false, view: 'inbox' });
    return (await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId, kind: 'update', args: { archive: true } })) as string;
  };
  const id = await s.ask('mac', { archive: true });
  for (let i = 0; i < 44; i++) await put(`other-${i}`);
  // As it was before: the commands there, and nothing on the rows.
  for (const r of [...s.rows('cloudTidies')]) await s.ctx.db.delete(r._id);
  for (const c of s.rows('commands')) await s.ctx.db.patch(c._id, { kept: undefined });
  for (const t of s.rows('threads')) await s.ctx.db.patch(t._id, { view: 'inbox', archivedAt: undefined });
  await s.push();
  for (const m of s.rows('backendMarks').filter((x: Thing) => x.name.startsWith('cloud'))) await s.ctx.db.delete(m._id);
  s.jobs.length = 0;
  const beat = () => call(s.ctx, sync.heartbeat, { key: OWNER, runner: { runnerId: 'm5', name: 'M5', version: 'v', draining: false, threadCount: 0, startedAt: new Date().toISOString() } });
  const adopting = () => s.jobs.filter((j) => /cloudTidy\.adopt/.test(j.fn)).length;
  const put_ = () => s.rows('threads').filter((t: Thing) => t.view === 'den').length;
  await beat();
  await beat();
  assert.equal(adopting(), 1, 'one pass at a time');
  await s.run(0, /adopt/);
  assert.deepEqual([put_(), adopting()], [20, 1]);
  // It's lost: a heartbeat a while later goes on from there.
  s.jobs.length = 0;
  await later(11 * 60_000, beat);
  for (let i = 0; i < 3; i++) await s.run(11 * 60_000, /adopt/);
  assert.deepEqual([put_(), s.row().view, await s.state('mac', id), s.wakes()], [45, 'den', 'done', 0]);
  s.jobs.length = 0;
  await later(DAY, beat);
  assert.equal(adopting(), 0, 'once');
});

test("a runner that isn't Cloud is asked nothing more: its rows and takes read no tidying", async () => {
  const s = await world({ runnerId: LAPTOP, asleep: false });
  await s.ctx.db.insert('cloudTidies', { threadId: T, runnerId: LAPTOP, changes: [{ op: 'archive', at: 1 }], thread: { title: 'x', unread: false, needsYou: false } });
  await s.push();
  assert.equal(s.row().view, 'inbox');
});

test("a thread deleted or moved away takes what was kept over it along, and so does Cloud's going", async () => {
  const s = await world();
  await s.ask('mac', { archive: true });
  await call(s.ctx, sync.removeThreads, { key: CLOUD_KEY, threadIds: [T], runnerId: CLOUD });
  assert.equal(s.kept(), 0);

  // Cloud deleted with a lot still to do: the threads stay as they were left, and the commands go as any others do.
  const gone = await world();
  const many = async (i: number) => {
    await gone.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: `t${i}`, runnerId: CLOUD, title: 't', needsYou: false, view: 'inbox' });
    return (await call(gone.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: `t${i}`, kind: 'update', args: { archive: true } })) as string;
  };
  for (let i = 0; i < 60; i++) await many(i);
  await gone.take(await gone.ask('mac', { archive: true }));
  const host = gone.rows('cloudHosts')[0]!;
  await gone.ctx.db.delete(host._id);
  await call(gone.ctx, cloudHost.dropKey, { runnerId: CLOUD, keyId: host.keyId });
  for (let i = 0; i < 4; i++) await gone.run();
  assert.equal(gone.kept(), 0);
  await gone.timers(4 * 60 * 60_000);
  await later(15 * DAY, () => call(gone.ctx, sync.pruneFiles, {}));
  await gone.run(15 * DAY);
  assert.deepEqual([gone.rows('threads').filter((t: Thing) => t.view === 'den').length, gone.waiting()], [61, 0]);
});

test('whatever order things come in, what shows is what Cloud has with every change it has yet to do over it', async () => {
  // A small seeded generator, so a failure can be run again.
  const random = (seed: number) => () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  const counts: Record<string, number> = {};
  const count = (what: string) => (counts[what] = (counts[what] ?? 0) + 1);
  for (let seed = 1; seed <= 200; seed++) {
    const rand = random(seed * 7919);
    const pickOne = <X,>(list: X[]): X => list[Math.floor(rand() * list.length)]!;
    const s = await world({ rec: { needsYou: true, waitState: 'needsYou' } });
    // In some it has a lot in hand, so what it had as it stopped isn't all put back at once.
    if (seed % 5 === 0) for (let i = 0; i < 100; i++) await s.ctx.db.insert('cloudTidies', { threadId: `filler-${i}`, runnerId: CLOUD, changes: [{ op: 'archive', at: 1 }], thread: { title: 'x', unread: false, needsYou: false } });
    let clock = 0;
    const at = <X,>(f: () => Promise<X>): Promise<X> => later(clock, f);
    let up = false;
    let changing = false;
    // Just started, it ends no hibernation until it has done what was asked.
    let holding = false;
    // At the end nothing fails any more.
    let calm = false;
    const fails = () => !calm && rand() < 0.2;
    const copy = (): Thing => ({ ...s.rec });
    const become = (now: Thing) => { const rec = { ...now }; for (const k of Object.keys(s.rec)) delete s.rec[k]; Object.assign(s.rec, rec); };
    // What of it is on Cloud's disk: all it has if it stops.
    let disk = copy();
    let doing: { id: string; args: Thing; at: number; did: boolean } | undefined;
    // Rows on their way, oldest first, with what Cloud was then; and Cloud as the last to land had it.
    const sent: { go: () => Promise<void>; was: Thing }[] = [];
    let landed = copy();
    // Every change asked and not said to be done, when and who by.
    let asked: { id: string; change: Thing; at: number; phone?: string }[] = [];
    let token = TOKEN;
    const log: string[] = [];
    const why = (what: string) => `seed ${seed}, ${what}: ${log.join(', ')}`;
    const commands = () => s.rows('commands') as Thing[];
    const its = (id: string) => commands().find((c) => c._id === id)!;
    // The world's own `apply`, on a copy.
    const over = async (rec: Thing, changes: { change: Thing; at: number }[]) => {
      const real = copy();
      become(rec);
      await at(async () => { for (const c of changes) s.apply(c.change, c.at); });
      const out = copy();
      become(real);
      return out;
    };
    const ranOut = (r: Thing) => Boolean(r.snoozedUntil) && Date.parse(r.snoozedUntil) <= Date.now() + clock;
    // Which list it's in depends on when that's asked, once its hibernation has run out.
    const looks = (r: Thing, view: string) => ({ view: ranOut(r) && view !== 'den' ? 'over its time' : view, title: r.title, starred: Boolean(r.starredAt), unread: r.unread, snoozedUntil: r.snoozedUntil });
    const wanted = (r: Thing) => looks(r, r.archivedAt ? 'den' : r.snoozedUntil && !r.starredAt ? 'hibernating' : 'inbox');
    const shows = () => looks(s.row(), s.row().view);
    const current = () => JSON.stringify(landed) === JSON.stringify(s.rec);
    const land = async (all = false) => {
      while (sent.length && (all || rand() < 0.7)) {
        const { go, was } = sent.shift()!;
        await at(go);
        landed = was;
      }
    };
    const push = async () => { await land(true); await at(s.push); landed = copy(); };
    const start = async () => {
      up = true;
      holding = true;
      doing = undefined;
      const all = rand() < 0.5;
      await at(() => s.boot(all));
      if (s.rows('cloudHosts')[0]!.askingAgain !== undefined) count('slow to ask again');
      clock += 1;
      sent.push({ go: s.written(), was: copy() });
    };
    // Two more threads of Cloud's that hibernate, often until the same time.
    const others = ['also-1', 'also-2'];
    const sleeps = async (ids: string[], snoozedUntil?: string) => {
      const { lastActivityMs: _, ...basics } = THREAD_BASICS;
      await at(() => call(s.ctx, sync.upsertThreads, { key: CLOUD_KEY, threads: ids.map((threadId) => ({ ...basics, threadId, runnerId: CLOUD, title: 'also', lastActivityMs: 1, needsYou: false, view: snoozedUntil ? 'hibernating' : 'inbox', ...(snoozedUntil ? { snoozedUntil } : {}) })) }));
    };
    // When each start was asked for, heard from after or not.
    const asks: number[] = [];
    const overdue = () => (s.rows('threads') as Thing[]).filter((r) => ranOut(r) && !r.archivedAt && r.snoozedUntil > s.startedAt()).map((r) => Date.parse(r.snoozedUntil));
    const stop = async () => {
      up = false;
      if (rand() < 0.5) sent.length = 0;
      else await land(true);
      become(disk);
      doing = undefined;
    };
    const steps: Record<string, () => Promise<unknown>> = {
      ask: async () => {
        const until = new Date(Date.now() + clock + pickOne([10_000, 3 * HOUR, 2 * DAY, 900 * DAY])).toISOString();
        const change = pickOne<Thing>([{ archive: true }, { unarchive: true }, { title: `T${log.length}` }, { star: true }, { star: false }, { markSeen: true }, { snooze: { until } }, { snooze: { until } }, { wake: true }]);
        const from = pickOne(['mac', 'phone'] as const);
        log.push(`${from} ${JSON.stringify(change)}`);
        clock += 1;
        const id = await at(() => (from === 'mac' ? s.ask('mac', change) : call(s.ctx, phone.update, { token, threadId: T, change }))) as string;
        // A thread already seen is seen once.
        if (!asked.some((a) => a.id === id)) asked.push({ id, change, at: its(id).createdAt, ...(from === 'phone' ? { phone: token } : {}) });
      },
      wake: start,
      sleep: async () => {
        if (doing || holding) return void log.pop();
        disk = copy();
        await push();
        up = false;
        await at(s.asleep);
      },
      // It stops dead: nothing said, what it was doing half done, and its last rows may or may not have gone.
      crash: stop,
      restart: async () => { await stop(); await start(); },
      wait: async () => {
        const ms = pickOne([1_000, 20_000, 4 * HOUR, DAY, 15 * DAY]);
        clock += ms;
        if (up) await at(s.awake);
        await s.timers(clock);
        const first = await s.starts(clock);
        let starts = first;
        // A look there and then, whatever it heard from Cloud last.
        clock += 75_000;
        if (up) await at(s.awake);
        starts += await s.starts(clock);
        const due = up || changing ? [] : overdue();
        const now = Date.now() + clock;
        assert.ok(starts <= 1 && (!starts || due.length), why('one start at most, and only for one that ran out'));
        // A new one always gets its start, unless there has just been another.
        if (due.some((d) => d > now - 20 * HOUR && !asks.some((x) => x >= d)) && !asks.some((x) => x > now - 200_000)) assert.equal(starts, 1, why('started when a hibernation runs out'));
        if (up) await steps.end!();
        if (!starts) return;
        asks.push(first ? now - 75_000 : now);
        // One for a later time counts for the earlier ones too, but is that one's.
        assert.ok(asks.filter((x) => x >= Math.max(...due)).length <= 3, why('three at most for one time'));
        count(due.length > 1 ? 'due together' : 'due');
        // It may stop before it's ever heard from.
        if (!calm && rand() < 0.4) return void count('never heard from');
        log.push('started for it');
        await start();
      },
      others: async () => {
        if (up) await sleeps(rand() < 0.8 ? others : others.slice(1), new Date(Date.now() + clock + pickOne([10_000, 3 * HOUR, 2 * DAY])).toISOString());
      },
      jobs: async () => { await s.run(clock, /cloudTidy|commandEnded|endGone/); },
      send: async () => { sent.push({ go: s.written(), was: copy() }); },
      land: () => land(),
      release: async () => {
        changing = !changing;
        const host = s.rows('cloudHosts')[0]!;
        await s.ctx.db.patch(host._id, { hostState: changing ? { kind: 'updating', machineId: 'abc', commit: 'b'.repeat(40), retryAt: 0, giveUpAt: Date.now() + 9000 * DAY, tries: 0 } : { kind: 'ready', machineId: 'abc', at: Date.now() } });
      },
      // Something else asked of the thread, which is no word on what was asked before it.
      other: async () => {
        clock += 1;
        const kind = pickOne(['send', 'model']);
        log.push(kind);
        await at(() => call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: CLOUD, threadId: T, kind: kind === 'send' ? 'send' : 'update', args: kind === 'send' ? { text: 'and?' } : { model: 'claude-opus-5-6' } }));
      },
      revoke: async () => {
        const row = s.rows('tokens').find((t: Thing) => !t.revokedAt)!;
        await at(() => s.ctx.db.patch(row._id, { revokedAt: Date.now() }));
        await at(() => call(s.ctx, sync.dropSenderCommands, { tokenId: row._id }));
        token = `phone-${log.length}`;
        await s.ctx.db.insert('tokens', { hash: await sha256(token), name: 'iphone', kind: 'phone', expiresAt: Date.now() + 9000 * DAY, createdAt: Date.now() });
      },
      take: async () => {
        const list = up && !doing ? await at(async () => s.pending()) : [];
        // Now and then a later one first, as when the earlier one's still on its way to it.
        const next = list[fails() ? 1 : 0] ?? list[0];
        if (!next) return;
        const place = commands().findIndex((c) => c._id === next.commandId);
        const before = asked.filter((a) => commands().findIndex((c) => c._id === a.id) < place);
        const taken = await at(() => s.take(next.commandId)).catch((e) => { assert.match(String(e), /asked before this/); return false; });
        assert.equal(taken, !before.length, why('taken only with all before it done'));
        if (taken) doing = { id: next.commandId, args: next.args, at: next.createdAt, did: false };
        else count('refused');
      },
      do: async () => {
        if (!doing || doing.did || !up) return;
        await at(async () => s.apply(doing!.args, doing!.at));
        doing.did = true;
        // A message's answer goes up as it comes, after any row before it.
        if (doing.args.text) { disk = copy(); await push(); }
      },
      save: async () => { disk = copy(); },
      finish: async () => {
        if (!doing?.did || !up) return;
        // Saved, then its rows, after any older ones, and then its word (runner/src/sync.ts sendRows). Any of them may fail, and it tries again.
        if (fails()) return void count('save failed');
        disk = copy();
        const { id, args, at: when } = doing;
        const kept = asked.some((a) => a.id === id);
        const leftOut = kept && fails();
        if (leftOut) { await land(true); count('left out'); }
        else await push();
        if (fails()) return void count('finish failed');
        await at(() => s.finish(id, true, !leftOut));
        // The old rows, with the change put to them.
        if (leftOut) landed = await over(landed, [{ change: args, at: when }]);
        doing = undefined;
        asked = asked.filter((a) => a.id !== id);
      },
      // What's run out ends, once it has done what was asked while it slept.
      end: async () => {
        if (!up || doing || changing) return;
        // It looks at what's waiting once it's told that's all of it.
        if (holding && (((await at(s.awake)) as Thing).cloudIdle.changing || (await at(async () => s.pending())).length)) return;
        if (holding) assert.deepEqual(asked.filter((a) => its(a.id).state === 'taken' && s.tidy()?.changes.some((c: Thing) => c.commandId === a.id)), [], why('all it had in hand is done before it ends any'));
        holding = false;
        const over = (s.rows('threads') as Thing[]).filter((r) => r.threadId !== T && ranOut(r)).map((r) => r.threadId as string);
        if (over.length) await sleeps(over);
        if (!ranOut(s.rec)) return;
        await at(async () => s.endDue());
        disk = copy();
        await push();
        count('ended');
      },
    };
    const group = (c: Thing) => ('archive' in c || 'unarchive' in c ? 'a' : 'snooze' in c || 'wake' in c ? 'z' : Object.keys(c)[0]);
    const step = async (name: string) => {
      if (name !== 'ask' && name !== 'other') log.push(name);
      count(name);
      const [before, wasCurrent, all] = [shows(), current(), asked];
      await steps[name]!();
      let gone = 0;
      asked = asked.filter((a, i) => {
        // Taken before that and never finished, it isn't asked again.
        const dropped = its(a.id).state === 'taken' && a.id !== doing?.id && !s.tidy()?.changes.some((c: Thing) => c.commandId === a.id);
        const state = dropped ? 'failed' : its(a.id).state;
        if (state === 'failed') { gone++; assert.ok(a.phone && a.phone !== token, why('only one signed out loses what it asked')); }
        if (state === 'done') assert.ok([...all, ...asked].slice(i + 1).some((b) => group(b.change) === group(a.change)), why('nothing said to be done that was not'));
        return state !== 'failed' && state !== 'done';
      });
      assert.deepEqual(shows(), wanted(await over(landed, asked)), why('over the rows that have landed'));
      if (current()) assert.deepEqual(shows(), wanted(await over(s.rec, asked.filter((a) => !(doing?.did && a.id === doing.id)))), why('over what Cloud has'));
      // Cloud waking, stopping or getting on with it is nothing anybody sees, but for what's news.
      const quiet = ['wake', 'sleep', 'crash', 'restart', 'take', 'save', 'finish', 'release', 'jobs', 'send', 'land'].includes(name) || (name === 'do' && !doing?.args.text);
      if (quiet && wasCurrent && !gone) { count('unmoved'); assert.deepEqual(shows(), before, why('nothing moved')); }
      await at(() => shownAs(token));
    };
    const shownAs = async (as: string) => {
      const p = (await call(s.ctx, phone.thread, { token: as, threadId: T })).thread as Thing;
      const [m] = (await call(s.ctx, sync.threadIndexSince, { key: OWNER, runners: [{ runnerId: CLOUD }] })) as Thing[];
      const counted = await call(s.ctx, phone.counts, { token: as });
      for (const k of ['title', 'archivedAt', 'snoozedUntil', 'starredAt', 'unread']) assert.equal(m![k], p[k], why(`the Mac and the phone agree on ${k}`));
      assert.deepEqual(counted, { hibernating: (s.rows('threads') as Thing[]).filter((r) => r.view === 'hibernating').length, den: p.view === 'den' ? 1 : 0 });
      assert.ok(((s.tidy()?.changes.length as number | undefined) ?? 0) <= 12, 'it stays small');
    };
    for (let n = 0; n < 45; n++) {
      const name = pickOne(['ask', 'ask', 'ask', 'take', 'take', 'do', 'do', 'save', 'finish', 'finish', 'end', 'end', 'send', 'land', 'other', 'others', 'wait', 'jobs', 'revoke', ...(changing || rand() < 0.2 ? ['release'] : []), ...(doing ? ['do', 'finish', 'finish', 'finish'] : up ? ['take', 'take', 'take'] : []), ...(up ? ['sleep', 'crash', 'restart'] : ['wake', 'wake', 'wait', 'wait'])]);
      await step(name);
      // Straight after it starts, before what it had in hand is back in its queue.
      if (name === 'restart' && rand() < 0.5) await step('end');
    }
    // Left alone, Cloud gets to the end of it: at rest it has what was last asked for.
    calm = true;
    if (changing) await step('release');
    await step('restart');
    await step('jobs');
    const messages = commands().some((c) => c.kind === 'send' && ['pending', 'taken'].includes(c.state));
    const want = wanted(await over(s.rec, asked));
    for (let n = 0; n < 200 && (doing || s.waiting()); n++) for (const name of ['take', 'do', 'finish']) await step(name);
    await push();
    assert.deepEqual([s.waiting(), s.kept(), asked.length], [0, 0, 0], why('nothing left over'));
    if (!messages) assert.deepEqual(shows(), want, why('at rest'));
    await step('end');
    assert.ok(!ranOut(s.row()), why('what ran out has ended'));
  }
  for (const name of ['ask', 'take', 'do', 'finish', 'crash', 'restart', 'revoke', 'release', 'other', 'land', 'wait', 'due', 'due together', 'never heard from', 'slow to ask again', 'ended', 'refused', 'save failed', 'finish failed', 'left out']) assert.ok(counts[name]! >= 10, `${name}: ${counts[name]}`);
});
