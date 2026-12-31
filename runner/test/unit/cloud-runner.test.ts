// Setting up the owner's cloud runner from the app (src/cloud-runner.ts):
// what's asked of Fly and the backend, and in which order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudRunner, setSealKey, type CloudRunnerDeps } from '../../src/cloud-runner.ts';
import { cloudAppName, type FlyConnect, type FlyState } from '../../src/fly-connect.ts';
import { LeftOnFly } from '../../src/sprites-mint.ts';
import { FakeClock } from '../../src/clock.ts';
import { tick } from '../helpers/fakes.ts';

const SPRITES = { token: 'fm2_s', prefix: 'tb-1a2b3c4d-', expiresAt: 9, org: 'sam-1', root: 'r2' };

function make(over: { on?: boolean; canSeal?: boolean; state?: string; published?: boolean; full?: boolean; refuse?: boolean; url?: string; kept?: boolean; sizes?: boolean; onMain?: string; runs?: string; sprites?: boolean; app?: string; fly?: FlyState; sprited?: true; spritesProblem?: string; left?: string; stays?: boolean; busy?: boolean; unkept?: string; unmade?: string; lost?: boolean; has?: { there: boolean; root?: string } | 'unknown'; taken?: boolean; hold?: Promise<void> } = {}) {
  const did: string[] = [];
  const turns: Record<string, unknown>[] = [];
  let asked: object = {};
  let sent: Record<string, unknown> = {};
  const shared = new Set<string>();
  const said: unknown[] = [];
  const clock = new FakeClock();
  const deps: CloudRunnerDeps = {
    on: () => over.on ?? true,
    sizes: () => over.sizes ?? true,
    releases: () => true,
    sprites: () => over.sprites ?? false,
    call: async (_kind, fn, args) => {
      did.push(fn);
      if (fn === 'cloudHost:cloud') return { canSeal: over.canSeal ?? true, full: over.full ?? false, ...(over.state ? { runner: { runnerId: 'cloud-1', state: over.state, commit: over.runs, app: over.app, org: 'Personal', ...(over.sprited ? { sprites: { prefix: 'tb-1a2b3c4d-', expiresAt: 9, org: 'sam-1' } } : {}) } } : {}) };
      if (fn === 'cloudHost:removeCloud') return args.runnerId === 'cloud-1';
      if (fn === 'cloudHost:keysTurn') {
        turns.push(args);
        if (args.done && over.has === 'unknown') throw new Error('fetch failed');
        if (args.done) return over.has ?? { there: Boolean(over.state), root: 'r1' };
        // Someone else's since this one stored its keys.
        if (over.busy || (over.taken && did.includes('cloudHost:renewCloudKeys'))) throw Object.assign(new Error('Cloud is being allowed already.'), { data: { kind: 'conflict' } });
        return typeof over.has === 'object' ? over.has : { there: true, root: did.includes('cloudHost:renewCloudKeys') && !over.unkept ? 'r2' : 'r1' };
      }
      sent = args;
      if (fn === 'cloudHost:cloudSprites') return { prefix: 'tb-1a2b3c4d-', names: ['tb-1a2b3c4d-x', 'tb-1a2b3c4d-y'] };
      if (fn === 'cloudHost:moveCloud') return true;
      await over.hold;
      if (over.lost) throw new DOMException('timed out', 'TimeoutError');
      if (over.refuse) throw new Error('no');
      return over.unkept ?? null;
    },
    fly: {
      state: () => over.fly ?? { step: 'idle' },
      start: async () => ({ url: 'https://fly.io/x' }),
      cancel: async () => (did.push('cancel'), !over.stays),
      orgOf: async (app: string) => (app === APP ? 'o1' : undefined),
      createApp: async (orgId: string, _id: string, _url: string, o: object) => (did.push('createApp ' + orgId), (asked = o), over.unmade ? Promise.reject(new LeftOnFly('Fly said no.', over.unmade)) : { app: 'threadbear-x', org: { id: orgId, name: 'Personal' }, region: 'syd', key: 'FlyV1 fm2_k', keyExpiresAt: 9, revoked: !over.kept, settle: async (kept?: () => Promise<boolean>) => (did.push(`settle ${kept ? await kept().catch(() => 'unknown') : 'ended'}`), over.left), ...(over.left ? { left: over.left } : {}), ...(over.sprited ? { sprites: SPRITES } : {}), ...(over.spritesProblem ? { spritesProblem: over.spritesProblem } : {}) }),
    } as unknown as FlyConnect,
    runnerId: 'm5', url: over.url ?? 'https://x.convex.cloud', commit: () => 'a'.repeat(40),
    setSealKey: async () => void did.push('setSealKey'),
    fetch: (async (url: string) => (url.includes('/compare/') ? (did.push('compare'), Response.json({ status: over.onMain ?? 'ahead' })) : new Response(null, { status: over.published === false ? 404 : 200 }))) as typeof fetch,
    logins: { emails: () => ['me@example.com'], on: (id) => shared.has(id), want: (id) => void shared.add(id), forget: (id) => void shared.delete(id) },
    changed: (state) => void said.push(state), code: () => undefined, codex: () => undefined, clock,
  };
  return { cloud: new CloudRunner(deps), did, turns, asked: () => asked, sent: () => sent, shared, said, clock, over };
}

// Time goes by until it's done, one way or the other.
async function settles<T>(clock: FakeClock, going: Promise<T>): Promise<T> {
  let over = false;
  going.catch(() => {}).finally(() => { over = true; });
  for (let n = 0; n < 400 && !over; n++) {
    await tick();
    clock.advance(500);
  }
  assert.ok(over, 'it ends');
  return going;
}

test('makes the app, then asks the backend for a machine in it', async () => {
  const s = make({ canSeal: false });
  assert.deepEqual(await s.cloud.create('o1'), { flySignedOut: true });
  assert.deepEqual(s.did.slice(0, 4), ['cloudHost:cloud', 'setSealKey', 'createApp o1', 'cloudHost:setUpCloud']);
  assert.equal(s.shared.size, 0, 'logins go only when asked for');
  const { runnerId, ...rest } = s.sent();
  assert.match(String(runnerId), /^cloud-[0-9a-f]{8}$/);
  assert.deepEqual(rest, { flyKey: 'FlyV1 fm2_k', keyExpiresAt: 9, app: 'threadbear-x', org: 'Personal', region: 'syd', commit: 'a'.repeat(40), name: 'Cloud', ownerRunnerId: 'm5' });
});

test('what would fail is found before the Fly sign-in is spent, and a failed one can be made again', async () => {
  for (const over of [{ state: 'ready' }, { state: 'removing' }, { published: false }, { full: true }, { url: 'http://127.0.0.1:3210' }]) {
    const s = make(over);
    await assert.rejects(s.cloud.create('o1'));
    assert.ok(s.did.every((d) => d === 'cloudHost:cloud'));
  }
  await make({ state: 'failed' }).cloud.create('o1');
  const off = make({ state: 'failed' });
  off.shared.add('cloud-1');
  assert.equal((await off.cloud.state()).sharing, false, 'a machine that never came up keeps no switch');
  assert.equal(off.shared.size, 0);
  const again = make({ refuse: true });
  await assert.rejects(again.cloud.create('o1'), /^Error: no$/);
  await assert.rejects(again.cloud.create('o1'), /^Error: no$/, 'not left as being set up');
  await assert.rejects(make({ refuse: true, kept: true }).cloud.create('o1'), /remove it in your Fly account/);
});

test('a size goes to a backend that takes one, and an older one is never asked for more than small', async () => {
  const s = make();
  await s.cloud.create('o1', false, 'large');
  assert.equal(s.sent().size, 'large');
  assert.equal((await s.cloud.state()).sizes, true);
  const old = make({ sizes: false });
  assert.ok(!('sizes' in (await old.cloud.state())));
  await assert.rejects(old.cloud.create('o1', false, 'medium'), /only make a small one/);
  await assert.rejects(s.cloud.create('o1', false, 'huge'), /small, medium or large/);
  assert.ok(!old.did.includes('createApp o1'), 'the Fly sign-in is still there to use');
  await old.cloud.create('o1', false, 'small');
  assert.ok(!('size' in old.sent()));
});

test('refused with the experiment off; only the runner named is deleted', async () => {
  const off = make({ on: false }).cloud;
  for (const f of [() => off.state(), () => off.connect(), () => off.cancel(), () => off.create('o1')]) await assert.rejects(f(), /experiment on/);
  await off.remove('cloud-1');
  await assert.rejects(make().cloud.remove('other'), /gone already/);
});

test('a runner that stops ends a Fly sign-in left part way, even with the experiment since turned off', async () => {
  const s = make({ on: false });
  await s.cloud.stop();
  assert.deepEqual(s.did, ['cancel']);
});

test("a seal key only goes to the backend this Mac syncs with, and never over one that's there", async () => {
  const url = 'https://x.convex.cloud';
  for (const [at, set] of [[{ url, canSeal: false }, true], [{ url, canSeal: true }, false], [{ url: 'https://other.convex.cloud', canSeal: false }, false]] as const) {
    const asked: string[][] = [];
    const done = setSealKey('/nowhere', url + '/', async (args, input) => {
      asked.push(args);
      if (args[0] === 'env') assert.equal(Buffer.from(input!, 'base64').length, 32);
      return JSON.stringify(at);
    });
    await (at.url === url ? done : assert.rejects(done, /different backend/));
    assert.equal(asked.some((a) => a[0] === 'env'), set);
  }
});

test('Claude logins go to the one being made if they were asked to, and not if it failed', async () => {
  const s = make();
  await s.cloud.create('o1', true);
  assert.deepEqual([...s.shared], [s.sent().runnerId]);
  const no = make({ refuse: true });
  await assert.rejects(no.cloud.create('o1', true));
  assert.equal(no.shared.size, 0);
  const gone = make({ state: 'ready' });
  gone.shared.add('cloud-1');
  assert.equal((await gone.cloud.state()).sharing, true);
  await gone.cloud.remove('cloud-1');
  assert.equal(gone.shared.size, 0);
});

test('each change is said once, and one being made is looked at until it is ready', async () => {
  const s = make({ state: 'making' });
  await s.cloud.state();
  await s.cloud.state();
  assert.equal(s.said.length, 1);
  s.over.state = 'ready';
  s.clock.advance(3000);
  await tick();
  assert.equal(s.said.length, 2);
  const asked = s.did.length;
  s.clock.advance(60_000);
  await tick();
  assert.equal(s.did.length, asked, 'nothing more to look for');
});

test("Cloud is offered this Mac's release, only once it's on the public main, and not by a runner that handed over", async () => {
  const s = make({ state: 'ready', runs: 'b'.repeat(40) });
  await s.cloud.offer();
  assert.deepEqual([s.did, s.sent()], [['cloudHost:cloud', 'compare', 'cloudHost:offerRelease'], { commit: 'a'.repeat(40) }]);
  s.cloud.startOffers();
  s.clock.advance(3600_000);
  await tick();
  assert.equal(s.did.filter((d) => d === 'cloudHost:offerRelease').length, 3);
  assert.equal(s.did.filter((d) => d === 'compare').length, 1, 'it stays on main');
  s.cloud.stopOffers();
  const asked = s.did.length;
  s.clock.advance(3 * 3600_000);
  await tick();
  assert.equal(s.did.length, asked);
  for (const over of [{ state: 'ready', onMain: 'diverged' }, { state: 'booting' }, {}, { on: false, state: 'ready' }]) {
    const no = make(over);
    await no.cloud.offer();
    assert.equal(no.did.includes('cloudHost:offerRelease'), false);
  }
  // Said even when Cloud is on it: it may have another waiting from before this Mac went back.
  const back = make({ state: 'ready', runs: 'a'.repeat(40) });
  await back.cloud.offer();
  assert.deepEqual(back.did, ['cloudHost:cloud', 'cloudHost:offerRelease']);
});

const APP = cloudAppName('o1', 'm5', 'https://x.convex.cloud');
const choose: FlyState = { step: 'choose', email: 'sam@example.com', orgs: [{ id: 'o0', name: 'Other', slug: 'other', personal: false, canPay: true }, { id: 'o1', name: 'Personal', slug: 'sam-1', personal: true, canPay: true }] };

test('a new Cloud gets its Sprites key in the same approval, named for it, and is made without one all the same', async () => {
  const s = make({ sprites: true, sprited: true, has: { there: true, root: 'r2' } });
  await s.cloud.create('o1');
  assert.deepEqual(s.asked(), { prefix: `tb-${String(s.sent().runnerId).slice(6)}-` });
  assert.deepEqual(s.sent().sprites, SPRITES);
  assert.ok(s.did.includes('settle true'));
  assert.equal((await s.cloud.state()).allow, undefined);
  const none = make({ sprites: true, spritesProblem: "Sprites isn't turned on for Personal on Fly." });
  await none.cloud.create('o1');
  assert.ok(!('sprites' in none.sent()));
  assert.deepEqual((await none.cloud.state()).allow, { step: 'failed', message: "Sprites isn't turned on for Personal on Fly." });
  const wide = make({ sprites: true, sprited: true, unkept: 'It was too wide.', left: 'Remove “x”.' });
  assert.deepEqual(await wide.cloud.create('o1'), { flySignedOut: true });
  assert.ok(wide.did.includes('settle ended'));
  assert.deepEqual((await wide.cloud.state()).allow, { step: 'failed', message: 'It was too wide. Remove “x”.' });
  const bad = make({ sprites: true, sprited: true, refuse: true, has: { there: false } });
  await assert.rejects(bad.cloud.create('o1'));
  assert.ok(bad.did.includes('settle ended'), 'a key nobody stored is ended');
  const old = make();
  await old.cloud.create('o1');
  assert.deepEqual(old.asked(), {}, 'an older backend has nowhere to keep one');
});

test('one approval gives the Cloud that is there new keys, in the organization it is in, with nothing to pick', async () => {
  const s = make({ sprites: true, sprited: true, state: 'ready', app: APP });
  assert.deepEqual(await s.cloud.allow(), { url: 'https://fly.io/x' });
  assert.deepEqual((await s.cloud.state()).allow, { step: 'signIn', url: 'https://fly.io/x' });
  s.over.fly = choose;
  assert.deepEqual((await s.cloud.state()).fly, { step: 'idle' }, "it isn't the sign-in of a new one");
  s.cloud.flyChanged();
  s.cloud.flyChanged();
  await tick();
  await tick();
  assert.equal(s.did.filter((d) => d === 'createApp o1').length, 1);
  assert.deepEqual(s.asked(), { prefix: undefined, renew: APP });
  const attempt = s.turns[0]!.attempt;
  assert.match(String(attempt), /^[0-9a-f]{32}$/);
  assert.deepEqual(s.turns, [{ runnerId: 'cloud-1', app: APP, attempt }, { runnerId: 'cloud-1', app: APP, attempt }, { runnerId: 'cloud-1', app: APP, attempt, done: true }], 'asked again before any other key is ended');
  assert.ok(s.did.indexOf('cloudHost:keysTurn') < s.did.indexOf('createApp o1'), 'its turn before any key is made');
  assert.deepEqual(s.sent(), { app: 'threadbear-x', flyKey: 'FlyV1 fm2_k', keyExpiresAt: 9, sprites: SPRITES, runnerId: 'cloud-1', attempt });
  assert.deepEqual(s.did.filter((d) => /renew|settle/.test(d)), ['cloudHost:renewCloudKeys', 'settle true']);
  assert.equal((await s.cloud.state()).allow, undefined);
});

test('an approval that goes wrong says why, ends the sign-in, and can be asked for again or put away', async () => {
  const said = async (over: Parameters<typeof make>[0]) => {
    const s = make({ sprites: true, state: 'ready', app: APP, ...over });
    await s.cloud.allow();
    s.over.fly ??= choose;
    s.cloud.flyChanged();
    for (let n = 0; n < 4; n++) await tick();
    return { s, allow: (await s.cloud.state()).allow };
  };
  const other = await said({ app: 'threadbear-elsewhere' });
  assert.match(JSON.stringify(other.allow), /can't reach Personal, where Cloud is/);
  assert.ok(other.s.did.includes('cancel') && !other.s.did.some((d) => d.startsWith('createApp')));
  const kept = await said({ refuse: true, sprited: true });
  assert.match(JSON.stringify(kept.allow), /"no"/);
  assert.ok(kept.s.did.includes('settle ended'));
  assert.match(JSON.stringify((await said({ spritesProblem: 'No Sprites.' })).allow), /No Sprites/);
  assert.match(JSON.stringify((await said({ sprited: true, kept: true })).allow), /didn't end the sign-in/);
  // Whatever went wrong, a sign-in or key Fly still has is said too.
  for (const over of [{ spritesProblem: 'No Sprites.', kept: true }, { sprited: true, kept: true }, { unmade: 'Remove “x”.', stays: true }, { refuse: true, stays: true }, { app: 'threadbear-elsewhere', stays: true }, { busy: true, stays: true }] as const) {
    assert.match(JSON.stringify((await said(over)).allow), /didn't end the sign-in/, JSON.stringify(over));
  }
  for (const over of [{ sprited: true, left: 'Remove “x”.' }, { refuse: true, left: 'Remove “x”.' }, { spritesProblem: 'No Sprites.', left: 'Remove “x”.' }] as const) {
    assert.match(JSON.stringify((await said(over)).allow), /Remove “x”/, JSON.stringify(over));
  }
  const busy = await said({ busy: true });
  assert.match(JSON.stringify(busy.allow), /being allowed already/);
  assert.ok(!busy.s.did.some((d) => d.startsWith('createApp')));
  // The backend wouldn't keep the Sprites key, which is ended; the rest is.
  const unkept = await said({ sprited: true, unkept: 'It was too wide.' });
  assert.match(JSON.stringify(unkept.allow), /It was too wide/);
  assert.ok(unkept.s.did.includes('settle ended'));
  const late = await said({ fly: { step: 'failed', message: 'The Fly sign-in ran out of time. Try again.' } });
  assert.match(JSON.stringify(late.allow), /ran out of time/);
  // Fly not ending that sign-in is only known a little later.
  late.s.over.fly = { step: 'failed', message: 'The Fly sign-in ran out of time. Try again. It may still be listed.' };
  late.s.cloud.flyChanged();
  assert.match(JSON.stringify((await late.s.cloud.state()).allow), /still be listed/);
  await late.s.cloud.allow();
  await late.s.cloud.cancel();
  late.s.over.fly = { step: 'idle' };
  assert.equal((await late.s.cloud.state()).allow, undefined);
  await assert.rejects(make({ state: 'ready' }).cloud.allow(), /backend has to update/);
  await assert.rejects(make({ sprites: true }).cloud.allow(), /isn't set up/);
});

const allowed = async (over: Parameters<typeof make>[0]) => {
  const s = make({ sprites: true, sprited: true, state: 'ready', app: APP, ...over });
  await s.cloud.allow();
  s.over.fly = choose;
  s.cloud.flyChanged();
  return { s, ends: async () => { await settles(s.clock, (async () => { while (s.cloud['making']) await tick(); })()); return (await s.cloud.state()).allow; } };
};
const settled = (did: string[]) => did.filter((d) => d.startsWith('settle'));

test('an answer from the backend that never came is not a no: what it has now says which key is ended', async () => {
  // It has the new one: as if it had answered.
  const stored = await allowed({ lost: true, has: { there: true, root: 'r2' } });
  assert.equal(await stored.ends(), undefined);
  assert.deepEqual(settled(stored.s.did), ['settle true']);
  // Its turn is given up as it asks, so nothing can be stored after; and it has another.
  const other = await allowed({ lost: true, has: { there: true, root: 'r1' } });
  assert.match(JSON.stringify(await other.ends()), /backend didn't answer/);
  assert.deepEqual(settled(other.s.did), ['settle ended']);
  assert.equal(other.s.turns[1]!.done, true);
  // It can't be asked: none is ended, and that's said.
  const unknown = await allowed({ lost: true, has: 'unknown' });
  assert.match(JSON.stringify(await unknown.ends()), /none.* ended on Fly.*10 minutes/);
  assert.deepEqual(settled(unknown.s.did), []);
  assert.ok(unknown.s.turns.filter((x) => x.done).length > 3, 'asked more than once');
  // What Fly may have made on the way is said here or nowhere, with a Sprites key or none.
  for (const over of [{ spritesProblem: 'No Sprites.', sprited: undefined }, {}] as const) {
    const stray = await allowed({ ...over, left: 'Remove “x”.', lost: true, has: 'unknown' });
    assert.match(JSON.stringify(await stray.ends()), /10 minutes.*Remove “x”/);
    assert.deepEqual(settled(stray.s.did), []);
  }
  // Even a plain no is checked.
  const no = await allowed({ refuse: true, has: { there: true, root: 'r2' } });
  assert.equal(await no.ends(), undefined);
  assert.deepEqual(settled(no.s.did), ['settle true']);
});

test('keys from before are only ended while the turn is still its own', async () => {
  const s = await allowed({ taken: true });
  await s.ends();
  assert.deepEqual(settled(s.s.did), ['settle unknown']);
});

test("a new Cloud whose answer never came is there all the same, or isn't known to be", async () => {
  const s = make({ sprites: true, sprited: true, lost: true, has: { there: true, root: 'r2' } });
  const from = s.clock.now();
  assert.deepEqual(await settles(s.clock, s.cloud.create('o1', true)), { flySignedOut: true });
  assert.ok(s.clock.now() - from >= 60_000, 'not asked until the backend has to be done with it');
  assert.deepEqual([settled(s.did), s.shared.size], [['settle true'], 1]);
  const without = make({ sprites: true, sprited: true, lost: true, has: { there: true } });
  await settles(without.clock, without.cloud.create('o1', true));
  assert.deepEqual([settled(without.did), without.shared.size], [['settle ended'], 1]);
  assert.match(JSON.stringify((await without.cloud.state()).allow), /Sprites key wasn't kept/);
  const none = make({ sprites: true, sprited: true, lost: true, has: { there: false } });
  await assert.rejects(settles(none.clock, none.cloud.create('o1', true)), /backend didn't answer/);
  assert.deepEqual([settled(none.did), none.shared.size], [['settle ended'], 0]);
  const unknown = make({ sprites: true, sprited: true, lost: true, has: 'unknown' });
  await assert.rejects(settles(unknown.clock, unknown.cloud.create('o1', true)), /may be setting up/);
  assert.deepEqual([settled(unknown.did), unknown.shared.size], [[], 1], 'its logins are still wanted if it turns up');
});

test("what's left of an approval doesn't hide the next sign-in, and goes with the Cloud it was for", async () => {
  const s = make({ sprites: true, spritesProblem: 'No Sprites.' });
  await s.cloud.create('o1');
  assert.ok((await s.cloud.state()).allow);
  s.over.fly = choose;
  assert.deepEqual((await s.cloud.state()).fly, choose, "it's only hidden while it's the approval's own");
  await s.cloud.connect();
  assert.equal((await s.cloud.state()).allow, undefined);
  const gone = await allowed({ spritesProblem: 'No Sprites.' });
  assert.ok(await gone.ends());
  await gone.s.cloud.remove('cloud-1');
  assert.equal((await gone.s.cloud.state()).allow, undefined);
  assert.ok(gone.s.did.includes('cancel'), 'its sign-in too, if one was open');
});

test("put away as it's being done, only what Fly still has is said", async () => {
  for (const [over, says] of [[{}, undefined], [{ unmade: 'Remove “x”.' }, 'Remove “x”.'], [{ left: 'Remove “x”.' }, 'Remove “x”.'], [{ spritesProblem: 'No Sprites.' }, undefined]] as const) {
    let go = () => {};
    const { s, ends } = await allowed({ ...over, hold: new Promise((r) => (go = r)) });
    await s.cloud.cancel();
    assert.equal((await s.cloud.state()).allow, undefined);
    go();
    assert.deepEqual(await ends(), says && { step: 'failed', message: says }, JSON.stringify(over));
  }
});

test('a runner that stops waits a moment for keys being made or ended', async () => {
  let go = () => {};
  const { s } = await allowed({ hold: new Promise((r) => (go = r)) });
  let stopped = false;
  const stopping = s.cloud.stop().then(() => { stopped = true; });
  for (let n = 0; n < 5; n++) await tick();
  assert.equal(stopped, false);
  go();
  await stopping;
  assert.ok(s.did.some((d) => d.startsWith('settle')));
});

test('it is moved where they say, and its Sprites are counted before it goes', async () => {
  const s = make({ sprites: true, state: 'ready', sprited: true });
  assert.deepEqual(await s.cloud.move('iad'), { changed: true });
  assert.deepEqual(s.sent(), { runnerId: 'cloud-1', to: 'iad' });
  await s.cloud.move();
  assert.deepEqual(s.sent(), { runnerId: 'cloud-1' });
  assert.deepEqual(await s.cloud.sprites(), { count: 2 });
  assert.deepEqual(await make({ sprites: true, state: 'ready' }).cloud.sprites(), { count: 0 });
  await assert.rejects(make({ state: 'ready' }).cloud.move('iad'), /backend has to update/);
});
