// Moving the owner's cloud runner to another region (convex/cloudHost.ts
// moveCloud, cloudHostMachine.ts `moving` and `movingBack`, cloudFly.ts), its
// Sprites key and what a move leaves, against a pretend Fly. What matters
// most: two machines with the one identity are never both on, nothing ever
// written to its disk is left behind, and it can always go back to that disk.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, load, memoryBackend, outcome, THREAD_BASICS } from '../helpers/convex-memory.ts';
import { actionCtx, later, OWNER, SEAL_KEY } from '../helpers/action-backend.ts';
import { FakeClock } from '../../src/clock.ts';
import { spritesAccess } from '../../src/sprites-key.ts';
import { mintSpritesKey } from '../../src/sprites-mint.ts';
import { pretendSprites, SPRITES } from '../helpers/pretend-sprites.ts';

const cloudHost = load('cloudHost');
const cloudRunner = load('cloudRunner');
const machinesModule = load('machines');
const sync = load('sync');
const relay = load('relay');

const URL_ = 'https://happy-otter-1.convex.cloud';
const FLY = 'FlyV1 fm2_appkey';
const RUNNER = 'cloud-1a2b3c4d';
const PREFIX = 'tb-1a2b3c4d-';
const APP = 'threadbear-abc';
const KEY = 'tbr_' + 'a'.repeat(64);
const COMMIT = 'a'.repeat(40);
const MIN = 60_000;
const DAY = 86_400_000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the loaded backend modules aren't typed either
type Thing = Record<string, any>;
type How = number | 'lost' | 'never' | undefined;

const ON = ['started', 'starting'];

// Fly's machines and volumes, forks included. A machine that's on is only
// deleted by `force`, and leaves its disk (docs.fly.io/volumes/overview). It
// throws the moment two machines with one runner id are on, or a copy is
// taken of a disk something can still write to.
function pretendFly() {
  let ids = 0;
  let runs = 0;
  const s = {
    // The disks of machines deleted while they were on.
    cutOff: [] as string[],
    // How many more times a deleted machine is listed, on its way out.
    lingers: 0,
    // What a machine made with skip_launch says it is.
    unlaunched: 'stopped',
    // What a disk's copy says it is at first.
    copied: 'created',
    disk: (m: Thing) => s.volumes.find((v) => v.id === m.config.mounts[0].volume),
    app: true, machines: [] as Thing[], volumes: [] as Thing[], seen: [] as string[], bodies: [] as Thing[], broken: undefined as string | undefined,
    answer: (_line: string): How => undefined,
    on: () => s.machines.filter((m) => ON.includes(m.state)),
    // Each time it's on, it writes to its disk.
    start(m: Thing) {
      m.state = 'started';
      s.disk(m)!.data.push(`run ${++runs}`);
      if (s.on().length > 1) s.broken ??= `two are on: ${s.on().map((x) => x.id).join(', ')}`;
    },
    request: (async (url: string, init: RequestInit) => {
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + FLY);
      const path = new URL(url).pathname.replace(`/v1/apps/${APP}`, '');
      const method = init.method ?? 'GET';
      const [, kind, id, what] = path.split('/');
      const force = new URL(url).searchParams.get('force') === 'true';
      const line = [method, kind ?? 'app', ...(what ? [what] : []), ...(method === 'GET' && id ? ['one'] : [])].join(' ');
      s.seen.push(line);
      const how = s.answer(line);
      if (how === 'never') throw new TypeError('socket hang up');
      if (typeof how === 'number') return new Response(`secret ${FLY}`, { status: how });
      const out = handle(method, kind, id, what, init.body ? JSON.parse(String(init.body)) : undefined, force);
      if (how === 'lost') throw new TypeError('socket hang up');
      return out;
    }) as typeof fetch,
  };
  const handle = (method: string, kind?: string, id?: string, what?: string, body?: Thing, force?: boolean): Response => {
    if (!s.app) return new Response('', { status: 404 });
    if (!kind) return method === 'DELETE' ? ((s.app = false), Response.json({}, { status: 202 })) : Response.json({});
    const list = kind === 'machines' ? s.machines : s.volumes;
    const one = list.find((x) => x.id === id);
    if (id && !one) return new Response('', { status: 404 });
    if (method === 'GET') {
      const out = Response.json(structuredClone(one ?? list));
      if (kind === 'machines' && !id) for (const m of [...list]) if (m.state === 'destroying' && !m.looks--) list.splice(list.indexOf(m), 1);
      return out;
    }
    if (method === 'DELETE') {
      if (kind === 'machines' && ON.includes(one!.state) && !force) return new Response('', { status: 412 });
      if (kind === 'volumes' && s.machines.some((m) => m.config.mounts[0].volume === id)) return new Response('', { status: 412 });
      if (kind === 'machines' && ON.includes(one!.state)) s.cutOff.push(one!.config.mounts[0].volume);
      if (kind === 'machines' && s.lingers) Object.assign(one!, { state: 'destroying', looks: s.lingers - 1 });
      else list.splice(list.indexOf(one!), 1);
      return Response.json({});
    }
    if (what === 'start') return s.start(one!), Response.json({});
    if (kind === 'volumes') {
      s.bodies.push(body!);
      const from = body!.source_volume_id ? s.volumes.find((v) => v.id === body!.source_volume_id) : undefined;
      if (body!.source_volume_id && (!from || 'size_gb' in body!)) return new Response('', { status: 422 });
      if (from && s.machines.some((m) => m.config.mounts[0].volume === from.id)) s.broken ??= `${from.id} was copied with a machine still on it`;
      // What's on it, so a test can say which disk is whose.
      const v = { id: `vol_${++ids}`, name: body!.name, region: body!.region, state: from ? s.copied : 'created', encrypted: from?.encrypted ?? body!.encrypted, created_at: new Date(Date.now()).toISOString(), data: from ? [...from.data] : [] };
      s.volumes.push(v);
      return Response.json(v);
    }
    if (s.machines.some((m) => m.name === body!.name)) return new Response('', { status: 409 });
    const disk = s.volumes.find((v) => v.id === body!.config.mounts[0].volume);
    if (['creating', 'enabling_remote_export'].includes(disk?.state)) return new Response('', { status: 422 });
    if (disk?.region !== body!.region || s.machines.some((m) => m.config.mounts[0].volume === disk!.id)) return new Response('', { status: 422 });
    const m: Thing = { ...body, id: `abcdef012345${++ids}`, instance_id: 'v0', state: body!.skip_launch ? s.unlaunched : 'stopped' };
    s.machines.push(m);
    if (!body!.skip_launch) s.start(m);
    return Response.json(structuredClone(m));
  };
  return s;
}

const futureKey = () => Date.now() + 300 * DAY;

async function setup(t: TestContext, o: { sprites?: boolean; over?: Parameters<typeof pretendSprites>[1]; token?: string } = {}) {
  Object.assign(process.env, { RUNNER_KEY: OWNER, BOX_SEAL_KEY: SEAL_KEY, CONVEX_CLOUD_URL: URL_ });
  const b = memoryBackend();
  const a = actionCtx(b);
  const fly = pretendFly();
  const over = o.over ?? {};
  const sprites = pretendSprites((auth) => auth === 'fm2_login', over);
  const spritesToken = 'fm2_spriteskey';
  const { root } = sprites.had(PREFIX, spritesToken);
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => (String(url).startsWith(SPRITES) ? sprites.answer(url, init) : fly.request(url, init))) as typeof fetch;
  t.after(() => { globalThis.fetch = real; });
  const jobs = b.scheduled as { fn: string; args: Thing }[];
  // The action dies before it can say how its step went.
  let dies = false;
  const actions = { ...a, runMutation: (ref: unknown, args: Record<string, unknown>) => (dies && String(ref).endsWith('.report') ? ((dies = false), Promise.reject(new Error('gone'))) : a.runMutation(ref, args)) };
  const run = async () => {
    for (let n = 0; n < 40 && jobs.length; n++) {
      const job = jobs.shift()!;
      const name = job.fn.split('.').at(-1)!;
      if (job.fn.includes('cloudHost')) await call(['provision', 'destroy', 'changeRelease', 'moveStep', 'tidy'].includes(name) ? actions : b.ctx, cloudHost[name], job.args).catch((e: Error) => assert.equal(e.message, 'gone'));
      assert.equal(fly.broken, undefined);
    }
  };
  const pass = (ms: number) => later(ms, async () => {
    for (const timer of b.pendingTimers().filter((x: { at: number }) => x.at <= Date.now())) {
      await call(b.ctx, machinesModule.deliver, timer.args);
      b.timerRan(timer.id);
    }
    await run();
  });
  const row = () => b.rows('cloudHosts')[0]!;
  const state = (): string | undefined => b.rows('cloudHosts')[0]?.hostState.kind;
  const beat = async (m: Thing) => {
    assert.ok(ON.includes(m.state), 'only one that is on says anything');
    const r = await call(b.ctx, sync.heartbeat, { key: KEY, runner: { release: `cloud-${COMMIT.slice(0, 12)}`, runnerId: RUNNER, name: 'Cloud', version: 'v', draining: false, threadCount: 3, startedAt: new Date(Date.now()).toISOString() } });
    await run();
    return r as Thing;
  };
  const spritesArg = { token: o.token ?? spritesToken, prefix: PREFIX, expiresAt: futureKey(), org: 'sam-1', root };
  const said = await call(a, cloudHost.setUpCloud, { key: OWNER, flyKey: FLY, runnerId: RUNNER, name: 'Cloud', ownerRunnerId: 'm5', app: APP, org: 'Personal', region: 'sin', commit: COMMIT, keyExpiresAt: futureKey(), ...(o.sprites ? { sprites: spritesArg } : {}) });
  await run();
  const old = fly.machines[0]!;
  await call(b.ctx, cloudHost.exchange, { bootToken: old.config.env.RUNNER_BOOT_TOKEN, keyHash: crypto.createHash('sha256').update(KEY).digest('hex') });
  await beat(old);
  fly.volumes[0]!.data.push('threads');
  const sleep = async (m = old) => { m.state = 'stopped'; await call(b.ctx, sync.bye, { key: KEY, runnerId: RUNNER }); await run(); };
  const move = async (to?: string) => { const r = await call(b.ctx, cloudHost.moveCloud, { key: OWNER, runnerId: RUNNER, ...(to ? { to } : {}) }); await run(); return r; };
  const seen = async () => (await call(b.ctx, cloudHost.cloud, { key: OWNER })).runner as Thing;
  const other = () => fly.machines.find((m) => m.id !== old.id);
  // In use on the disk it always had, whichever machine that takes.
  const beHome = () => { assert.deepEqual([state(), row().region, fly.machines.map((m) => [m.id, m.region, m.config.mounts[0].volume])], ['ready', 'sin', [[row().hostState.machineId, 'sin', 'vol_1']]]); };
  fly.seen.length = 0;
  const turn = (attempt = 'a'.repeat(32), over: Thing = {}) => call(b.ctx, cloudHost.keysTurn, { key: OWNER, runnerId: RUNNER, app: APP, attempt, ...over });
  const renew = async (over: Thing = {}) => {
    if (!('attempt' in over)) await turn();
    return call(a, cloudHost.renewCloudKeys, { key: OWNER, runnerId: RUNNER, app: APP, flyKey: FLY, keyExpiresAt: futureKey(), attempt: 'a'.repeat(32), ...over });
  };
  return { ...b, a, actions, fly, over, said, turn, renew, sprites, spritesArg, spritesToken, jobs, run, pass, row, state, beat, sleep, move, seen, old, other, beHome, die: () => { dies = true; } };
}

test('moved while asleep: its disk copied, one machine on at a time, and the old disk kept two weeks', async (t) => {
  const s = await setup(t);
  assert.equal((await s.beat(s.old)).cloudIdle.seconds, 300);
  assert.equal(await s.move('iad'), true);
  assert.deepEqual([(await s.seen()).move, s.fly.seen], [{ to: 'iad', step: 'waiting' }, []], 'not while it is on');
  assert.equal((await s.beat(s.old)).cloudIdle.seconds, 10, 'it sleeps as soon as it is quiet');
  const before = structuredClone(s.old);
  await s.sleep();
  assert.equal(s.state(), 'moving');
  assert.deepEqual([(await s.seen()).state, (await s.seen()).updating, (await s.seen()).move], ['ready', true, { to: 'iad', step: 'moving' }]);
  assert.deepEqual(s.fly.seen.filter((l) => !l.startsWith('GET')), ['DELETE machines', 'POST volumes', 'POST machines', 'POST machines start'], 'the old one goes before its disk is copied');
  assert.deepEqual(s.fly.machines.map((m) => m.region), ['iad']);
  const made = s.other()!;
  const { RUNNER_BOOT_TOKEN: _spent, ...env } = before.config.env;
  assert.deepEqual([made.region, made.state, made.config.env, made.config.guest, made.config.restart, made.config.auto_destroy], ['iad', 'started', env, before.config.guest, before.config.restart, false]);
  assert.notEqual(made.name, s.old.name, 'Fly wants every name in an app to differ');
  assert.deepEqual(s.fly.volumes.map((v) => [v.region, v.encrypted, v.data]), [['sin', true, ['run 1', 'threads']], ['iad', true, ['run 1', 'threads', 'run 2']]]);
  assert.notEqual(s.fly.volumes[0]!.name, s.fly.volumes[1]!.name);
  assert.equal(s.row().region, 'sin', "not moved until it's heard from there");
  const r = await s.beat(made);
  assert.equal(r.cloudIdle.machineId, made.id, 'it may sleep there');
  assert.equal(s.state(), 'ready');
  assert.deepEqual([s.row().region, s.row().hostState.machineId, s.row().move], ['iad', made.id, undefined]);
  assert.deepEqual(s.fly.machines.map((m) => m.id), [made.id], 'nothing is left to start on the old disk');
  assert.equal(s.fly.volumes.length, 2);
  assert.deepEqual((await s.seen()).kept.map((k: Thing) => k.region), ['sin']);

  const tidy = (ms: number) => later(ms, async () => { await call(s.a, cloudHost.tidy, {}); });
  await tidy(13 * DAY);
  assert.equal(s.fly.volumes.length, 2);
  await tidy(15 * DAY);
  await tidy(15 * DAY + 60 * MIN);
  assert.deepEqual([s.fly.volumes.map((v) => v.region), s.row().left, (await s.seen()).kept], [['iad'], [], undefined]);
});

test("a disk made while a move was going, that nothing uses, goes once it's been seen twice an hour apart; the owner's own copies never do", async (t) => {
  const s = await setup(t);
  const tidy = (at: number) => later(at * MIN, async () => { await call(s.a, cloudHost.tidy, {}); });
  const names = () => s.fly.volumes.map((v) => v.id);
  const add = (id: string, name: string, at: number | undefined) => s.fly.volumes.push({ ...s.fly.volumes[0]!, id, name, created_at: at === undefined ? undefined : new Date(Date.now() + at * MIN).toISOString() });
  // Copied by hand, which Fly calls what the disk is called.
  const home = s.row().disk as string;
  add('vol_byhand', home, 0);
  for (const at of [0, 61, 122]) await tidy(at);
  assert.deepEqual(names(), ['vol_1', 'vol_byhand'], 'one that never moved has nothing to clear up');
  await s.move('iad');
  await later(130 * MIN, () => s.sleep());
  await later(135 * MIN, () => s.beat(s.other()!));
  const used = s.fly.disk(s.other()!)!.id;
  // Another copy of the move's, and of its own disk's name; then ones from before and after it, one with no date, and what isn't ours.
  add('vol_late', s.row().disk, 131);
  add('vol_lost', 'tb_' + 'c'.repeat(20), 134);
  add('vol_before', s.row().disk, 129);
  add('vol_after', s.row().disk, 136);
  add('vol_undated', s.row().disk, undefined);
  add('vol_theirs', 'their_data', 131);
  const all = names();
  for (const at of [140, 170]) await tidy(at);
  assert.deepEqual(names(), all, 'not at first sight, as it may be on its way to being used');
  await tidy(201);
  const left = [used, 'vol_before', 'vol_after', 'vol_undated', 'vol_theirs'];
  assert.deepEqual(names(), ['vol_1', 'vol_byhand', ...left], 'the old one is kept, and the one in use');
  // Not told which is in use, none goes.
  add('vol_again', s.row().disk, 131);
  const { config } = s.other()!;
  s.other()!.config = { ...config, mounts: [] };
  for (const at of [262, 323]) await tidy(at);
  assert.equal(names().includes('vol_again'), true);
  s.other()!.config = config;
  // Its old disk's two weeks are over: that one goes, by its id.
  for (const at of [15 * 1440, 15 * 1440 + 61, 15 * 1440 + 122]) await tidy(at);
  assert.deepEqual([names(), s.row().left], [['vol_byhand', ...left], []]);
});

test("a move that's going back is no longer making disks, so one copied by hand meanwhile stays", async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  // It never answers there, and Fly has no room for it at home for a while.
  s.fly.answer = (line) => (line === 'POST machines' ? 503 : undefined);
  await s.pass(21 * MIN);
  assert.equal(s.state(), 'movingBack');
  s.fly.volumes.push({ ...s.fly.volumes[0]!, id: 'vol_byhand', created_at: new Date(Date.now() + 30 * MIN).toISOString() });
  s.fly.answer = () => undefined;
  for (const at of [40, 60, 80]) await s.pass(at * MIN);
  assert.equal(s.state(), 'ready');
  for (const at of [90, 151, 212]) await later(at * MIN, async () => { await call(s.a, cloudHost.tidy, {}); });
  assert.deepEqual(s.fly.volumes.map((v) => v.id), ['vol_1', 'vol_byhand']);
});

test('a copy still being begun is waited for, not mounted', async (t) => {
  const s = await setup(t);
  s.fly.copied = 'enabling_remote_export';
  await s.move('iad');
  await s.sleep();
  await s.pass(2 * MIN);
  assert.deepEqual([s.state(), s.fly.machines.length, s.fly.volumes.length], ['moving', 0, 2]);
  s.fly.volumes[1]!.state = 'hydrating';
  await s.pass(4 * MIN);
  await s.beat(s.other()!);
  assert.deepEqual([s.state(), s.row().region, s.fly.volumes.length], ['ready', 'iad', 2]);
});

test('it can be moved back the same way, with what it has done since', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  const there = s.other()!;
  await s.beat(there);
  s.fly.volumes[1]!.data.push('since');
  assert.equal(await s.move('sin'), true);
  await s.sleep(there);
  const back = s.fly.machines.find((m) => m.id !== there.id)!;
  await s.beat(back);
  assert.deepEqual([s.state(), s.row().region, s.fly.machines.length], ['ready', 'sin', 1]);
  assert.deepEqual(s.fly.volumes.find((v) => v.id === back.config.mounts[0].volume)!.data, ['run 1', 'threads', 'run 2', 'since', 'run 3']);
  assert.deepEqual(s.row().left.map((l: Thing) => l.region), ['sin', 'iad']);
});

// Lets time go by as the machine's timers would have it, its runner checking
// in when it's on, while somebody keeps sending it messages, which start
// whichever machine is the one to use. Then nothing more goes wrong.
async function settle(s: Awaited<ReturnType<typeof setup>>, boots: boolean) {
  const commandId = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: RUNNER, kind: 'create', args: { text: 'hi' } });
  s.jobs.length = 0;
  const wake = () => call(s.a, cloudRunner.wake, { commandId, machineId: s.row().hostState.machineId, keyId: s.row().keyId });
  for (let at = 2; at < 90 && s.state() !== 'ready'; at += 4) {
    await wake();
    if (boots && s.fly.on().length) await s.beat(s.fly.on()[0]!);
    if (s.state() !== 'ready') await s.pass(at * MIN);
  }
  s.fly.answer = () => undefined;
  await wake();
  assert.equal(s.fly.broken, undefined);
  assert.equal(s.state(), 'ready');
  assert.ok(!s.fly.cutOff.includes('vol_1'), 'the old one is never deleted while it is on');
  assert.deepEqual(s.fly.on().map((m) => m.id), [s.row().hostState.machineId], 'the one in use can always be started');
  for (const at of [3, 5]) await later(at * 60 * MIN, async () => { await call(s.a, cloudHost.tidy, {}); });
  // Everything on its first disk is on the one in use.
  const home = s.fly.volumes.find((v) => v.id === 'vol_1')!.data as string[];
  const now = s.fly.disk(s.fly.on()[0]!)!.data as string[];
  assert.ok(home.includes('threads') && home.every((x) => now.includes(x)), `${home.join()} but ${now.join()}`);
}

// Puts one thing wrong with the nth thing asked of Fly.
async function troubled(t: TestContext, nth: number, how: How | 'dies', boots = true) {
  const s = await setup(t);
  await s.move('iad');
  let n = 0;
  let hit = false;
  s.fly.answer = () => {
    if (n++ !== nth) return undefined;
    hit = true;
    if (how === 'dies') { s.die(); return undefined; }
    return how;
  };
  await s.sleep();
  await settle(s, boots);
  return { s, hit };
}

test('whatever goes wrong with any step, it ends up in one place with its threads, and nothing extra is left', async (t) => {
  let moved = 0;
  let stayed = 0;
  for (const [how, boots] of (['lost', 'never', 'dies', 500, 403, 412, 422, 404] as const).flatMap((h) => [[h, true], [h, false]] as const)) {
    for (let nth = 0; nth < 24; nth++) {
      const { s, hit } = await troubled(t, nth, how, boots);
      if (!hit) break;
      const said = `${how} at ${nth}${boots ? '' : ', never coming up'}: ${s.fly.seen.join(', ')}`;
      assert.ok(boots || s.row().region === 'sin', said);
      if (s.row().region === 'iad') {
        moved++;
        assert.deepEqual([s.fly.machines.map((m) => [m.id, m.region]), s.fly.volumes.map((v) => v.region)], [[[s.row().hostState.machineId, 'iad']], ['sin', 'iad']], said);
      } else {
        stayed++;
        s.beHome();
        assert.deepEqual([s.fly.volumes.length, s.row().left ?? []], [1, []], said);
        assert.equal((await s.seen()).move.step, 'failed', said);
        assert.doesNotMatch((await s.seen()).move.error, /fm2_|secret/, said);
      }
    }
  }
  assert.ok(moved > 10 && stayed > 5, `${moved} moved, ${stayed} stayed`);
});

test('the old machine started from anywhere, at any moment: never two on, and nothing it wrote is lost', async (t) => {
  let off = 0;
  for (const stops of [false, true]) {
    for (const how of [undefined, 'lost', 'dies'] as const) {
      for (let nth = 0; nth < 24; nth++) {
        const s = await setup(t);
        await s.move('iad');
        let n = 0;
        let hit = false;
        s.fly.answer = () => {
          if (n++ !== nth) return undefined;
          hit = true;
          const old = s.fly.machines.find((m) => m.id === s.old.id);
          if (old) { off++; s.fly.start(old); if (stops) old.state = 'stopped'; }
          if (how === 'dies') s.die();
          return how === 'dies' ? undefined : how;
        };
        await s.sleep();
        await settle(s, true);
        if (!hit) break;
      }
    }
  }
  assert.ok(off > 10);
});

test("a disk there already under a move's name, from before the old machine went, is never the one used", async (t) => {
  const s = await setup(t);
  await s.move('iad');
  // The first copy is made, and Fly's answer lost. By the next try its old machine is long gone, so that copy is whole.
  let lost = false;
  s.fly.answer = (line) => (line === 'POST volumes' && !lost ? ((lost = true), 'lost') : undefined);
  await s.sleep();
  assert.deepEqual([s.state(), s.fly.machines, s.fly.volumes.length], ['moving', [], 2]);
  const copy = s.fly.volumes[1]!;
  assert.equal(copy.name, s.row().hostState.disk);
  await s.pass(2 * MIN);
  assert.deepEqual([s.fly.machines[0]!.config.mounts[0].volume, s.fly.volumes.length], [copy.id, 2]);
  // Its name isn't chosen until Fly has said the machine is gone.
  const b = await setup(t);
  b.fly.answer = (line) => (line === 'DELETE machines' ? 500 : undefined);
  await b.move('iad');
  await b.sleep();
  assert.deepEqual([b.state(), b.row().hostState.disk, b.row().hostState.volume, b.fly.volumes.length], ['moving', undefined, 'vol_1', 1]);
});

test('a new machine that never answers: it is deleted, then one is made on the old disk, and why is said', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  assert.ok(s.other());
  await s.pass(10 * MIN);
  assert.equal(s.state(), 'moving');
  s.fly.answer = (line) => (line === 'DELETE machines' ? 500 : undefined);
  await s.pass(21 * MIN);
  assert.equal(s.state(), 'movingBack', 'not until the new one has gone');
  assert.deepEqual(s.fly.machines.map((m) => m.region), ['iad']);
  assert.equal(await call(s.ctx, cloudRunner.pending, { commandId: 'commands:none', machineId: s.old.id, keyId: s.row().keyId }), false);
  s.fly.answer = () => undefined;
  s.fly.unlaunched = 'created';
  await s.pass(24 * MIN);
  s.beHome();
  const home = s.fly.machines[0]!;
  assert.deepEqual([home.state, home.config.env.RUNNER_COMMIT, s.fly.volumes[0]!.data], ['created', COMMIT, ['run 1', 'threads']], 'asleep until a message wakes it');
  assert.notEqual(home.name, s.old.name);
  assert.deepEqual((await s.seen()).move, { to: 'iad', step: 'failed', error: "It didn't come up there within 20 minutes." });
  s.fly.seen.length = 0;
  await call(s.ctx, cloudHost.considerUpdate, {});
  await s.run();
  assert.deepEqual([s.state(), s.fly.seen], ['ready', []], "it isn't tried again until the owner says");
  await settle(s, true);
  // And from the machine made for that, it can be moved again.
  await s.ctx.db.patch('commands', s.rows('commands')[0]!._id, { state: 'done' });
  await s.beat(home);
  await s.sleep(home);
  assert.equal(await s.move('iad'), true);
  assert.equal(s.state(), 'moving');
  await s.beat(s.fly.on()[0]!);
  assert.deepEqual([s.state(), s.row().region], ['ready', 'iad']);
});

test('no room for it back where it was: its disk stays, why is said, and it goes on trying', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  s.fly.answer = (line) => (line === 'POST machines' ? 422 : undefined);
  await s.sleep();
  assert.deepEqual([s.state(), s.fly.machines], ['movingBack', []]);
  const { error } = await s.seen();
  assert.match(error, /Its disk is safe/);
  assert.match(error, /can't start/);
  for (let at = 10; at < 24 * 60; at += 11) await s.pass(at * MIN);
  assert.equal(s.state(), 'movingBack');
  assert.ok(s.fly.seen.filter((l) => l === 'POST machines').length > 100, 'every ten minutes or so, for as long as it takes');
  assert.deepEqual(s.fly.volumes.map((v) => [v.id, v.data]).at(0), ['vol_1', ['run 1', 'threads']]);
  s.fly.answer = () => undefined;
  await s.pass(24 * 60 * MIN);
  s.beHome();
  await settle(s, true);
});

test('Fly refusing to delete the new one: nothing is made on the old disk, and messages are told why', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  s.fly.answer = (line) => (line === 'DELETE machines' ? 403 : undefined);
  await s.pass(21 * MIN);
  assert.equal(s.state(), 'movingBack');
  assert.match((await s.seen()).error, /no longer accepts the key/);
  await s.beat(s.other()!);
  assert.equal(s.state(), 'movingBack', 'one that comes up now is still deleted');
  assert.deepEqual(s.fly.machines.map((m) => m.region), ['iad']);
  assert.equal(await call(s.actions, cloudHost.spritesKey, { key: KEY }), null, 'none was made');
});

test("as the cloud runner has it, its Sprites key goes while Cloud is put back or deleted, and that isn't having none", async (t) => {
  const s = await setup(t, { sprites: true });
  const clock = new FakeClock();
  const access = spritesAccess({ ask: () => call(s.a, cloudHost.spritesKey, { key: KEY }), clock });
  const now = async () => (clock.advance(61_000), access());
  assert.deepEqual([(await now())!.token, (await now())!.prefix], [s.spritesToken, PREFIX]);
  await s.move('iad');
  await s.sleep();
  await s.beat(s.other()!);
  assert.equal((await now())!.token, s.spritesToken, 'the same key, on the same runner key, once moved');
  await call(s.a, cloudHost.useOldDisk, {});
  assert.equal(s.state(), 'movingBack');
  await assert.rejects(now(), 'about to be deleted, so it starts nothing');
  await s.run();
  assert.equal((await now())!.token, s.spritesToken);
  await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER });
  await s.run();
  await assert.rejects(now());
});

test('a copy of its disk Fly turns down: it goes back, at once, and says why', async (t) => {
  const s = await setup(t);
  s.fly.answer = (line) => (line === 'POST volumes' ? 402 : undefined);
  await s.move('iad');
  await s.sleep();
  s.beHome();
  assert.match((await s.seen()).move.error, /needs a way to pay/);
});

test('on after all when Fly is first asked: nothing is changed, and it moves another time', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  s.fly.answer = (line) => { if (line === 'GET machines' && s.old.state === 'stopped') s.fly.start(s.old); return undefined; };
  await s.sleep();
  s.fly.answer = () => undefined;
  assert.deepEqual([s.state(), s.fly.machines.map((m) => m.id), s.fly.volumes.length], ['ready', [s.old.id], 1]);
  assert.deepEqual((await s.seen()).move, { to: 'iad', step: 'waiting' }, 'still wanted');
  await s.beat(s.old);
  await s.sleep();
  await s.beat(s.fly.on()[0]!);
  assert.equal(s.row().region, 'iad');
});

test('a disk that turns out bad in the new place: one command puts Cloud back on the one it had', async (t) => {
  const s = await setup(t);
  const useOldDisk = () => call(s.a, cloudHost.useOldDisk, {});
  assert.equal(await useOldDisk(), 'Cloud has no older disk.');
  await s.move('iad');
  await s.sleep();
  const made = s.other()!;
  await s.beat(made);
  s.fly.disk(made)!.data.push('since');
  // It can be on, and stuck.
  assert.match(await useOldDisk(), /sin/);
  assert.equal(s.state(), 'movingBack');
  assert.match(await useOldDisk(), /isn't settled/);
  await s.run();
  s.beHome();
  assert.deepEqual([s.fly.machines[0]!.state, (await s.seen()).move], ['stopped', undefined]);
  await later(60 * MIN, async () => { await call(s.a, cloudHost.tidy, {}); });
  assert.deepEqual(s.fly.volumes.map((v) => v.region), ['sin', 'iad'], 'the bad one is kept two weeks too');
  assert.deepEqual((await s.seen()).kept.map((k: Thing) => k.region), ['iad']);
  await settle(s, true);
});

test("an old disk that isn't on Fly any more, or can't be looked for: nothing is changed, and it says so", async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  await s.beat(s.other()!);
  const before = structuredClone([s.row(), s.fly.machines]);
  s.fly.answer = (line) => (line === 'GET volumes' ? 500 : undefined);
  assert.match(await call(s.a, cloudHost.useOldDisk, {}), /Nothing was changed.*Fly answered 500/);
  s.fly.answer = () => undefined;
  s.fly.volumes.splice(0, 1);
  s.fly.seen.length = 0;
  assert.match(await call(s.a, cloudHost.useOldDisk, {}), /Nothing was changed.*Its disk isn't where it should be/);
  await s.run();
  assert.deepEqual([s.row(), s.fly.machines], before);
  assert.ok(s.fly.seen.every((l) => l.startsWith('GET')));
});

test("on the way back with its old disk gone: the one it has now isn't deleted, nor called safe", async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  s.other()!.state = 'stopped';
  s.fly.volumes.splice(0, 1);
  s.fly.cutOff.length = 0;
  await s.pass(21 * MIN);
  assert.equal(s.state(), 'movingBack');
  assert.deepEqual(s.fly.machines.map((m) => m.region), ['iad'], 'the only one with its threads');
  const { error } = await s.seen();
  assert.match(error, /isn't where it should be/);
  assert.doesNotMatch(error, /is safe/);
});

test('no room for it back where it was: the owner can have it moved from there all the same', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  s.fly.answer = (line) => (line === 'POST machines' ? 422 : undefined);
  await s.sleep();
  assert.deepEqual([s.state(), s.fly.machines], ['movingBack', []]);
  assert.deepEqual((await s.seen()).move, { to: 'iad', step: 'moving', again: true });
  assert.equal(await s.move('sin'), false, 'it is on its way there');
  assert.equal(await s.move(), false);
  // The copy that got nowhere is written to no more, and a machine Fly made for it late never runs.
  s.fly.answer = () => undefined;
  const stale = s.fly.volumes[1]!;
  s.fly.machines.push({ id: 'late', name: 'late', state: 'stopped', region: 'iad', config: { metadata: { tb_runner: stale.name }, mounts: [{ volume: stale.id }] } });
  assert.equal(await s.move('iad'), true);
  await s.run();
  assert.equal(s.state(), 'moving');
  assert.deepEqual(s.fly.machines.map((m) => [m.region, m.state, m.id === 'late']), [['iad', 'started', false]]);
  assert.notEqual(s.fly.machines[0]!.config.mounts[0].volume, stale.id, 'a new copy');
  await s.beat(s.fly.on()[0]!);
  assert.deepEqual([s.state(), s.row().region, s.fly.disk(s.fly.on()[0]!)!.data], ['ready', 'iad', ['run 1', 'threads', 'run 2']]);
  await call(s.a, cloudHost.tidy, {});
  assert.deepEqual(s.fly.volumes.map((v) => v.region), ['sin', 'iad'], 'the first copy is deleted, and the old disk kept');
  await settle(s, true);
});

test('moved again while Fly is still putting it back: no two machines are ever on, wherever that had got to', async (t) => {
  for (const how of ['before', 'after'] as const) {
    const s = await setup(t);
    await s.move('iad');
    s.fly.answer = (line) => (line === 'POST machines' ? 422 : undefined);
    await s.sleep();
    // The answer that it's back is lost: there is one on the old disk, off.
    s.fly.answer = (line) => (line === 'POST machines' && how === 'after' ? 'lost' : line === 'POST machines' ? 422 : undefined);
    await s.pass(3 * MIN);
    assert.equal(s.state(), 'movingBack');
    s.fly.answer = () => undefined;
    assert.equal(await s.move('iad'), true, how);
    await s.pass(6 * MIN);
    assert.equal(s.fly.machines.length, 1);
    await s.beat(s.fly.on()[0]!);
    assert.deepEqual([s.state(), s.row().region], ['ready', 'iad'], how);
  }
});

test('its first heartbeat there says nothing of itself: after weeks asleep, or on an older release, it has still arrived', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  await call(s.ctx, sync.heartbeat, { key: KEY, runner: { runnerId: RUNNER, name: 'Cloud', version: 'v', draining: false, threadCount: 3, startedAt: '' } });
  assert.deepEqual([s.state(), s.row().region], ['ready', 'iad']);
});

test('a machine Fly takes its time to delete: its disk is copied, or used again, only once it is listed no more', async (t) => {
  for (const lingers of [1, 2, 5]) {
    for (const boots of [true, false]) {
      const s = await setup(t);
      s.fly.lingers = lingers;
      await s.move('iad');
      await s.sleep();
      await settle(s, boots);
      if (!boots) s.beHome();
      assert.equal(s.row().region, boots ? 'iad' : 'sin');
    }
  }
});

test('called off while it waits, never once it has begun; only the owner says, and only a region', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  assert.equal(await s.move(), true);
  await s.sleep();
  assert.deepEqual([s.state(), (await s.seen()).move], ['ready', undefined]);
  await s.move('iad');
  assert.equal(s.state(), 'moving', 'asleep already: at once');
  assert.equal(await s.move(), false);
  assert.equal(s.state(), 'moving');
  const ask = (over: Thing) => outcome(call(s.ctx, cloudHost.moveCloud, { key: OWNER, runnerId: RUNNER, to: 'iad', ...over }));
  assert.equal(await ask({ to: '../x' }), 'badArgs');
  assert.equal(await ask({ key: KEY }), 'forbidden');
  assert.equal(await call(s.ctx, cloudHost.moveCloud, { key: OWNER, runnerId: 'cloud-00000000', to: 'iad' }), false);
});

test('a message that comes as it moves waits, takes nothing on the way, and goes to the new machine', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  const commandId = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: RUNNER, kind: 'create', args: { text: 'hi' } });
  const mine = s.jobs.filter((j) => j.fn.includes('cloudRunner'));
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.args.machineId, s.old.id);
  assert.equal(await outcome(call(s.ctx, sync.takeCommand, { key: KEY, commandId })), 'retryLater');
  await later(18 * MIN, () => call(s.ctx, cloudRunner.dispatch, mine[0]!.args));
  assert.equal((await s.ctx.db.get('commands', commandId))!.state, 'pending', 'longer than an update would wait');
  await s.beat(s.other()!);
  s.jobs.length = 0;
  await call(s.ctx, cloudRunner.dispatch, mine[0]!.args);
  assert.deepEqual(s.jobs.filter((j) => j.fn.endsWith('wake')).map((j) => j.args.machineId), [s.row().hostState.machineId], 'not the machine it was asked of');
  assert.equal((await call(s.ctx, sync.pendingCommands, { key: KEY, runnerId: RUNNER })).length, 1);
});

test("Fly's word on a machine it had before says nothing of the one it has", async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  await s.beat(s.other()!);
  const commandId = await call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: RUNNER, kind: 'create', args: { text: 'hi' } });
  const refused = (machineId: string) => later(2 * MIN, () => call(s.ctx, cloudRunner.dispatch, { commandId, keyId: s.row().keyId, machineId, attempt: 0, refusedUntil: s.row().keyExpiresAt }));
  await later(MIN + 1000, async () => { await s.ctx.db.patch((await s.ctx.db.query('runners').first())!._id, { lastSeenAt: 0 }); });
  await refused(s.old.id);
  assert.equal((s.rows('commands')[0] as Thing).state, 'pending');
  await refused(s.other()!.id);
  assert.equal((s.rows('commands')[0] as Thing).state, 'failed');
});

test('a hibernation that runs out during a move or a delete starts no machine, and the one it ends up with ends it', async (t) => {
  // Cloud asleep and about to go to iad, with a thread back in five minutes. `due`: that look, `ms` from now, and the starts it asked Fly for.
  const world = async (refused?: string) => {
    const s = await setup(t);
    const until = new Date(Date.now() + 5 * MIN).toISOString();
    await s.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: 't1', runnerId: RUNNER, title: 't', needsYou: false, view: 'hibernating', snoozedUntil: until });
    const due = async (ms: number, before: () => Promise<unknown> = async () => {}) => {
      s.fly.seen.length = s.jobs.length = 0;
      await later(ms, async () => {
        await call(s.ctx, cloudRunner.due, { threadId: 't1', until, attempt: 0 });
        await before();
        for (const j of s.jobs.filter((x) => x.fn.endsWith('.startDue'))) await call(s.actions, cloudRunner.startDue, j.args);
      });
      return { starts: s.fly.seen.filter((l) => l === 'POST machines start').length, again: s.jobs.some((j) => j.fn.endsWith('.due')) };
    };
    if (refused) s.fly.answer = (line) => (line === refused ? 422 : undefined);
    await s.move('iad');
    await s.sleep();
    return { s, due };
  };
  const { s, due } = await world();
  assert.equal(s.state(), 'moving');
  assert.deepEqual(await due(6 * MIN), { starts: 0, again: true }, 'looked at again later');
  await later(8 * MIN, () => s.beat(s.other()!));
  assert.equal(s.state(), 'ready');
  assert.deepEqual(await due(9 * MIN), { starts: 0, again: false }, 'the new machine started after its time');

  const back = await world('POST machines');
  assert.equal(back.s.state(), 'movingBack');
  assert.deepEqual(await back.due(6 * MIN), { starts: 0, again: true });
  back.s.fly.answer = () => undefined;
  await back.s.pass(12 * MIN);
  back.s.beHome();
  assert.deepEqual(await back.due(13 * MIN), { starts: 1, again: true }, 'back where it was, asleep');
  assert.deepEqual(back.s.fly.on().map((m) => m.region), ['sin']);

  // Begun between the look and the start.
  for (const begin of ['move', 'delete'] as const) {
    const late = await setup(t);
    const until = new Date(Date.now() + 5 * MIN).toISOString();
    await late.sleep();
    await late.ctx.db.insert('threads', { ...THREAD_BASICS, threadId: 't1', runnerId: RUNNER, title: 't', needsYou: false, view: 'hibernating', snoozedUntil: until });
    await later(6 * MIN, async () => {
      late.jobs.length = 0;
      await call(late.ctx, cloudRunner.due, { threadId: 't1', until, attempt: 0 });
      const [start] = late.jobs.filter((j) => j.fn.endsWith('.startDue'));
      assert.ok(start && late.row().dueStarts.length === 1);
      late.jobs.length = 0;
      if (begin === 'move') await call(late.ctx, cloudHost.moveCloud, { key: OWNER, runnerId: RUNNER, to: 'iad' });
      else await call(late.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER });
      await late.ctx.db.patch((await late.ctx.db.query('runners').first())!._id, { lastSeenAt: 0 });
      if (begin === 'move') await call(late.ctx, cloudHost.considerUpdate, {});
      assert.equal(late.state(), begin === 'move' ? 'moving' : 'removing');
      late.fly.seen.length = 0;
      await call(late.actions, cloudRunner.startDue, start.args);
      assert.deepEqual([late.fly.seen, late.row().dueStarts], [[], []], begin);
      await late.run();
      assert.equal(late.fly.on().filter((m) => m.region === 'sin').length, 0);
    });
  }
});

test('deleted part way through a move, both sets go', async (t) => {
  const s = await setup(t);
  await s.move('iad');
  await s.sleep();
  assert.deepEqual([s.fly.machines.length, s.fly.volumes.length], [1, 2]);
  await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER });
  await s.run();
  for (const at of [4, 12, 30]) await s.pass(at * MIN);
  assert.deepEqual([s.rows('cloudHosts'), s.fly.machines, s.fly.volumes, s.fly.app], [[], [], [], false]);
  // And with only an old disk kept.
  const k = await setup(t);
  await k.move('iad');
  await k.sleep();
  await k.beat(k.other()!);
  await call(k.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER });
  await k.run();
  for (const at of [4, 12]) await k.pass(at * MIN);
  assert.deepEqual([k.fly.volumes, k.fly.app], [[], false]);
});

test('the Sprites key: given to that cloud runner alone, and never said to anyone else', async (t) => {
  const s = await setup(t, { sprites: true });
  const { token, prefix } = s.spritesArg;
  const got = await call(s.a, cloudHost.spritesKey, { key: KEY });
  assert.deepEqual([got.token, got.prefix], [token, prefix]);
  assert.equal(await call(s.a, cloudHost.spritesKey, { key: OWNER }), null);
  assert.equal(await outcome(call(s.a, cloudHost.spritesKey, { key: 'tbr_' + 'b'.repeat(64) })), 'auth');
  const laptop = await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: 'laptop', name: 'Laptop', ownerRunnerId: 'm5' });
  assert.equal(await call(s.a, cloudHost.spritesKey, { key: laptop.key }), null, "another runner's key gets none");
  const said = await s.seen();
  assert.deepEqual([said.sprites.prefix, said.sprites.org, Object.keys(said.sprites).length], [prefix, 'sam-1', 3]);
  assert.ok(Math.abs(said.sprites.expiresAt - Date.now() - 365 * DAY) < MIN, "when it runs out is Fly's word");
  for (const x of [said, s.rows('cloudHosts'), s.jobs, s.fly.machines]) assert.doesNotMatch(JSON.stringify(x), /spriteskey/);
  await later(366 * DAY, async () => assert.ok((await call(s.a, cloudHost.spritesKey, { key: KEY })).expiresAt < Date.now(), "run out, which isn't having none"));
  assert.equal(await call((await setup(t)).a, cloudHost.spritesKey, { key: KEY }), null, 'none was made');
});

test('a Sprites key for other names, or one that runs out at once, is refused', async (t) => {
  const s = await setup(t);
  const renew = (over: Thing) => outcome(s.renew({ sprites: { ...s.spritesArg, ...over } }));
  for (const over of [{ prefix: 'tb-' }, { prefix: '' }, { prefix: 'tb-00000000-' }, { token: 'sam/1/2' }, { org: 'a/b' }, { root: '' }, { root: 'a b' }, { expiresAt: Date.now() }]) assert.equal(await renew(over), 'badArgs', JSON.stringify(over));
  assert.equal((await s.seen()).sprites, undefined);
});

test('new keys go on a Cloud that is there, and the old Sprites key stays without another', async (t) => {
  const s = await setup(t);
  const until = Date.now() + 360 * DAY;
  const renew = (over: Thing = {}) => s.renew({ keyExpiresAt: until, ...over });
  await renew({ sprites: s.spritesArg });
  assert.equal((await call(s.a, cloudHost.spritesKey, { key: KEY })).token, s.spritesToken);
  assert.equal((await s.seen()).keyExpiresAt, until);
  assert.equal(s.jobs.filter((j) => j.fn.endsWith('.wakeWaiting')).length, 1, 'whoever waits for it is seen to');
  await renew();
  assert.equal(s.jobs.filter((j) => j.fn.endsWith('.wakeWaiting')).length, 1);
  assert.equal((await call(s.a, cloudHost.spritesKey, { key: KEY })).token, s.spritesToken);
  assert.equal(await outcome(renew({ app: 'threadbear-other' })), 'conflict');
  assert.equal(await outcome(renew({ key: KEY })), 'forbidden');
  // A seal key that has changed since: its keys are replaced whole.
  process.env.BOX_SEAL_KEY = Buffer.alloc(32, 9).toString('base64');
  await renew({ sprites: s.spritesArg });
  assert.equal((await call(s.a, cloudHost.spritesKey, { key: KEY })).token, s.spritesToken);
});

test("a Sprites key that isn't the narrow one is never kept, whoever sends it, and Cloud is made all the same", async (t) => {
  const s = await setup(t);
  assert.equal(s.said, null);
  // The organization's own key, one held to other names, one Fly has ended, and one it can't be asked about.
  const root = s.sprites.add({});
  s.sprites.had('tb-00000000-', 'fm2_other');
  s.sprites.had(PREFIX, 'fm2_ended');
  s.sprites.kill('fm2_ended');
  await s.renew({ sprites: s.spritesArg });
  const until = Date.now() + 299 * DAY;
  for (const token of [root, 'fm2_other', 'fm2_ended']) {
    assert.match(await s.renew({ keyExpiresAt: until, sprites: { ...s.spritesArg, token } }), /wasn't kept/, token);
    assert.equal((await call(s.a, cloudHost.spritesKey, { key: KEY })).token, s.spritesToken, 'the one it had stays');
    assert.equal((await s.seen()).keyExpiresAt, until, "and the app's is new");
  }
  const made = await setup(t, { sprites: true, over: { status: (_m, path) => (path === '/tokens/self' ? 500 : undefined) } });
  assert.match(made.said, /wasn't kept/);
  assert.doesNotMatch(made.said, /fm2_/);
  assert.deepEqual([made.state(), (await made.seen()).sprites, await call(made.a, cloudHost.spritesKey, { key: KEY })], ['ready', undefined, null]);
  // Passing trouble is asked past.
  let n = 0;
  const ok = await setup(t, { sprites: true, over: { status: (_m, path) => (path === '/tokens/self' && n++ < 1 ? 500 : undefined) } });
  assert.equal(ok.said, null);
});

test('one approval at a time: another waits its turn, and one that lost its turn stores nothing', async (t) => {
  const s = await setup(t, { sprites: true });
  const [a, b] = ['a'.repeat(32), 'b'.repeat(32)];
  const holds = { there: true, root: s.spritesArg.root };
  assert.deepEqual(await s.turn(a), holds);
  assert.equal(await outcome(s.turn(b)), 'conflict');
  assert.equal(await outcome(s.renew({ attempt: b, sprites: s.spritesArg })), 'conflict');
  assert.deepEqual(await s.turn(b, { done: true }), holds, 'what it has now is said all the same');
  assert.equal(await outcome(s.turn(b)), 'conflict', "only its own to give up");
  assert.deepEqual(await s.turn(a), holds, 'and its own to ask in again');
  await s.turn(a, { done: true });
  assert.equal(await outcome(s.renew({ attempt: a, sprites: s.spritesArg })), 'conflict', 'nothing is stored in one that is given up');
  assert.deepEqual(await s.turn(a, { runnerId: 'cloud-00000000', done: true }), { there: false });
  assert.deepEqual(await s.turn(b), holds);
  assert.equal(await outcome(s.turn(a, { key: KEY })), 'forbidden');
  assert.equal(await outcome(s.turn(a, { app: 'threadbear-other' })), 'conflict');
  await s.turn(b, { done: true });

  // For real: one stalls past its turn while the next goes through.
  const mint = () => mintSpritesKey({ logins: ['fm2_login'], org: { slug: 'sam-1', name: 'Personal' }, prefix: PREFIX, slot: '9f8e7d6c', now: () => Date.now(), fetch: s.sprites.answer as typeof fetch });
  const works = (token: string) => !s.sprites.keys.get(token)!.revoked;
  const kept = async () => (await call(s.a, cloudHost.spritesKey, { key: KEY })).token as string;
  // Whether what's kept is still one's own, in a turn that's still one's own.
  const mine = (attempt: string, root: string) => async () => (await s.turn(attempt)).root === root;
  await s.turn(a);
  await later(11 * MIN, async () => {
    await s.turn(b);
    const quick = await mint();
    // Slow to begin, so the other's is among those it found there.
    const slow = await mint();
    assert.ok(works(s.spritesToken));
    assert.equal(await outcome(s.renew({ attempt: a, sprites: slow.key })), 'conflict');
    assert.equal(await s.renew({ attempt: b, sprites: quick.key }), null);
    // Even if it thought it had been stored.
    assert.match((await slow.settle(mine(a, slow.key.root))) ?? '', /next time/);
    assert.ok(works(quick.key.token));
    assert.equal(await slow.settle(), undefined);
    assert.equal(await quick.settle(mine(b, quick.key.root)), undefined);
    assert.equal(await kept(), quick.key.token);
    assert.deepEqual([works(quick.key.token), works(slow.key.token)], [true, false]);
  });
});

test('deleting Cloud lists its Sprites first, then deletes them after its machine', async (t) => {
  const s = await setup(t, { sprites: true });
  for (let n = 0; n < 130; n++) s.sprites.sprites.add(`${PREFIX}t${n}`);
  s.sprites.sprites.add('not-ours');
  const listed = await call(s.a, cloudHost.cloudSprites, { key: OWNER, runnerId: RUNNER });
  assert.deepEqual([listed.prefix, listed.names.length], [PREFIX, 130]);
  assert.equal(await outcome(call(s.a, cloudHost.cloudSprites, { key: KEY, runnerId: RUNNER })), 'forbidden');
  await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER });
  await s.run();
  assert.equal(s.sprites.sprites.size, 131, 'its machine goes first');
  await s.pass(2 * MIN);
  for (const at of [6, 14]) await s.pass(at * MIN);
  assert.deepEqual([...s.sprites.sprites], ['not-ours']);
  assert.deepEqual(s.rows('cloudHosts'), []);
});

test('a Sprite that was still being made as Cloud was deleted goes too', async (t) => {
  for (const refused of [false, true]) {
    const s = await setup(t, { sprites: true });
    if (refused) s.fly.answer = () => 403;
    const remove = async (gone?: true) => { await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(gone ? { gone } : {}) }); await s.run(); };
    await remove();
    if (refused) await remove(true);
    for (const at of [2, 3.6]) await s.pass(at * MIN);
    assert.deepEqual([s.fly.app, s.state()], [refused, 'removing'], 'its key is kept a while longer');
    s.sprites.sprites.add(PREFIX + 'late');
    for (const at of [9, 12]) await s.pass(at * MIN);
    assert.deepEqual([[...s.sprites.sprites], s.rows('cloudHosts')], [[], []]);
  }
});

test("once Fly has said the app is gone its key isn't used again, which can stop working then", async (t) => {
  for (const how of ['refused', 'mid-move', 'down'] as const) {
    const s = await setup(t, { sprites: true });
    s.sprites.sprites.add(PREFIX + 'one');
    if (how === 'mid-move') {
      s.fly.answer = (line) => (line === 'POST volumes' ? 503 : undefined);
      await s.move('iad');
      await s.sleep();
      assert.equal(s.state(), 'moving');
    }
    if (how === 'refused') s.sprites.kill(s.spritesToken);
    if (how === 'down') s.over.status = (_m, path) => (path.startsWith('/sprites') ? 500 : undefined);
    // A deleted app's key is turned down, once Fly has said it's gone.
    let gone = false;
    s.fly.answer = (line) => { if (gone) return 401; if (!s.fly.app && line === 'GET app') gone = true; return undefined; };
    const remove = async (said?: true) => { await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(said ? { gone: said } : {}) }); await s.run(); };
    await remove();
    for (const at of [2, 6, 14]) await s.pass(at * MIN);
    assert.equal(gone, true);
    if (how !== 'mid-move') assert.deepEqual([(await s.seen()).refused, (await s.seen()).spritesRefused], how === 'refused' ? [true, true] : [undefined, undefined], how);
    if (how === 'refused') await remove(true);
    s.over.status = undefined;
    for (const at of [40, 60, 90]) await s.pass(at * MIN);
    assert.deepEqual(s.rows('cloudHosts'), [], how);
  }
});

test("an app key Fly won't take doesn't keep Cloud's Sprites, and saying the app has gone lets go of it only once they have", async (t) => {
  const s = await setup(t, { sprites: true });
  s.sprites.sprites.add(PREFIX + 'one');
  s.sprites.sprites.add('not-ours');
  const remove = async (gone?: true) => { await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(gone ? { gone } : {}) }); await s.run(); };
  s.fly.answer = () => 403;
  await remove();
  let said = await s.seen();
  assert.deepEqual([said.state, said.refused, said.spritesRefused], ['removing', true, undefined]);
  assert.deepEqual([...s.sprites.sprites], ['not-ours'], 'deleted all the same');
  // Its machine was still there, and made another. Then Sprites isn't answering.
  s.sprites.sprites.add(PREFIX + 'two');
  s.over.status = (_m, path) => (path.startsWith('/sprites') ? 500 : undefined);
  await remove(true);
  said = await s.seen();
  assert.deepEqual([said.state, said.refused], ['removing', undefined], 'being deleted, with its key kept until it has');
  await remove(true);
  await s.pass(3 * MIN);
  assert.equal(s.state(), 'removing');
  s.over.status = undefined;
  await s.pass(10 * MIN);
  await s.pass(30 * MIN);
  assert.deepEqual([s.rows('cloudHosts'), [...s.sprites.sprites]], [[], ['not-ours']]);
});

test('neither key works: the owner is told of the app, then of the Sprites, and each is only taken on their word', async (t) => {
  for (const lost of [false, true]) {
    const s = await setup(t, { sprites: true });
    if (lost) process.env.BOX_SEAL_KEY = Buffer.alloc(32, 9).toString('base64');
    else { s.sprites.kill(s.spritesToken); s.fly.answer = () => 401; }
    const remove = async (gone?: true) => { await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(gone ? { gone } : {}) }); await s.run(); };
    await remove();
    assert.deepEqual([(await s.seen()).refused, (await s.seen()).spritesRefused], [true, undefined]);
    await remove(true);
    assert.deepEqual([(await s.seen()).refused, (await s.seen()).spritesRefused, (await s.seen()).sprites.prefix], [true, true, PREFIX]);
    await remove(true);
    assert.deepEqual(s.rows('cloudHosts'), []);
  }
  // Without any Sprites, the app is all there was.
  const s = await setup(t);
  s.fly.answer = () => 401;
  for (const gone of [undefined, true] as const) { await call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(gone ? { gone } : {}) }); await s.run(); }
  assert.deepEqual(s.rows('cloudHosts'), []);
});

test("a Sprites key Fly won't take: the owner is told those are left, and can say they've gone", async (t) => {
  const s = await setup(t, { sprites: true });
  s.sprites.sprites.add(PREFIX + 'one');
  s.sprites.kill(s.spritesToken);
  assert.equal(await outcome(call(s.a, cloudHost.cloudSprites, { key: OWNER, runnerId: RUNNER })), 'fly');
  const remove = (gone?: true) => call(s.ctx, cloudHost.removeCloud, { key: OWNER, runnerId: RUNNER, ...(gone ? { gone } : {}) });
  await remove();
  await s.run();
  await s.pass(2 * MIN);
  const said = await s.seen();
  assert.deepEqual([said.state, said.refused, said.spritesRefused, s.fly.app], ['removing', true, true, false]);
  await remove(true);
  await s.run();
  assert.deepEqual(s.rows('cloudHosts'), []);
});
