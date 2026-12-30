// The two halves of Cloud's Sprites together: the key as the machine has it
// (src/sprites-key.ts) under what's done with it (src/cloud-sprites.ts), as
// the key is renewed, ended, runs out or can't be asked for, Cloud is moved to
// another disk, put back on an old one, or deleted.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { FAKE_PREFIX } from '../helpers/fake-sprites.ts';
import { closeSprites, DAY, git, makeCloud, REPO } from '../helpers/sprite-cloud.ts';
import { AWAY } from '../../src/cloud-starts.ts';
import { CloudSprites, type Restored } from '../../src/cloud-sprites.ts';
import { spritesPrefix } from '../../src/sprites-mint.ts';
import { fitsName, SpritesError } from '../../src/sprites-api.ts';

const skip = process.platform === 'win32' ? 'a Sprite is Linux' : false;
after(closeSprites);
const away = () => Promise.reject(new TypeError('fetch failed'));
// As the backend turns a key down, or says it can't have it now.
const no = (kind: string) => () => Promise.reject(Object.assign(new Error('no'), { data: { kind } }));

test('the names made here are the ones the key reaches', () => {
  const prefix = spritesPrefix('cloud-1a2b3c4d')!;
  assert.equal(fitsName(prefix + crypto.randomUUID()), true);
  assert.equal(prefix.length, FAKE_PREFIX.length);
});

test('a key renewed is used at once, though the one before was only just asked for', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  assert.equal(s.key.asked, 1, 'asked for once');
  s.sprites.token = 'fm2_renewed';
  assert.deepEqual(await s.client.list(), [s.name]);
  assert.equal(s.key.asked, 2);
  const other = crypto.randomUUID();
  s.sprites.token = 'fm2_and_again';
  assert.ok('top' in (await s.own.make(other, REPO))!, 'and a new thread gets its Sprite');
  // Ended on fly.io, with no other: said, and not asked over and over for one request.
  s.key.answer = async () => ({ token: 'fm2_and_again', prefix: FAKE_PREFIX, expiresAt: 9e15 });
  s.sprites.token = 'fm2_none_has_this';
  const was = s.sprites.calls.length;
  assert.equal(await s.own.reachable(s.top), false);
  assert.equal(s.sprites.calls.length, was + 1);
  assert.match(((await s.own.make(crypto.randomUUID(), REPO)) as { no: string }).no, /own machine\. Renew the key in Settings/);
  assert.match(s.own.host(s.top, s.id, 'x').trouble(new SpritesError('unauthorized', 401)).message, /Renew the key in Settings/);
});

test("a new thread waits while it isn't known whether there's a key, and shares the machine only when there's none", { skip }, async () => {
  const s = await makeCloud();
  const { answer } = s.key;
  for (const not of [away, no('conflict'), no('auth')]) {
    s.key.answer = not;
    // The Mac asks again for a while on these words, then says them.
    await assert.rejects(s.own.make(s.id, REPO), (e: Error) => AWAY.test(e.message));
  }
  assert.deepEqual([s.sprites.calls, s.own.busy()], [[], false]);
  await s.own.sweep();
  s.key.answer = async () => null;
  assert.equal(await s.own.make(s.id, REPO), undefined, 'none');
  s.key.clock.advance(61_000);
  s.key.answer = async () => ({ token: s.sprites.token, prefix: FAKE_PREFIX, expiresAt: s.key.clock.now() - 1 });
  assert.match(((await s.own.make(s.id, REPO)) as { no: string }).no, /has run out, so this started on Cloud's own machine\. Renew the key in Settings > Runners/);
  assert.deepEqual([s.sprites.calls, s.deps.file && fs.existsSync(s.deps.file)], [[], false], 'nothing is asked of Fly, or left to clear up');
  await s.own.sweep();
  s.key.clock.advance(61_000);
  s.key.answer = answer;
  assert.deepEqual(await s.own.make(s.id, REPO), { top: s.top });
});

test('a network that goes for a while stops nothing, and a Cloud being deleted makes no more', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  s.key.answer = away;
  s.key.clock.advance(50 * 60_000);
  assert.equal(await s.own.reachable(s.top), true, 'the key it had does');
  // Deleted: its runner key goes first, then its Sprites. If its machine can't
  // be, this goes on here for as long as that's up.
  s.key.answer = no('auth');
  s.key.clock.advance(61_000);
  s.sprites.boxes.clear();
  assert.equal(await s.own.reachable(s.top), false);
  await assert.rejects(s.own.make(crypto.randomUUID(), REPO));
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 0, 'none is made again once they have been deleted');
  assert.equal(s.list()[s.id]!.state, 'ready', 'nor is one said to have gone');
});

test('moved to a copy of its disk, every thread finds its Sprite, and none is taken for unknown', { skip }, async () => {
  const s = await makeCloud();
  const second = crypto.randomUUID();
  s.threads.set(second, 'open');
  for (const id of [s.id, second]) await s.own.make(id, REPO);
  fs.writeFileSync(s.there('mine'), 'x');
  // Another machine, with everything the disk had where it was.
  const file = `${s.deps.file}.copy`;
  fs.copyFileSync(s.deps.file, file);
  const list = fs.readFileSync(file, 'utf8');
  const there = new CloudSprites({ ...s.deps, file });
  await there.sweep();
  assert.equal(fs.readFileSync(file, 'utf8'), list);
  s.time.now += 30 * DAY;
  await there.sweep();
  assert.equal(there.copyAt(s.top)?.gone, false);
  assert.equal(await there.reachable(s.top), true);
  assert.deepEqual(await there.make(s.id, REPO), { top: s.top });
  assert.equal(s.sprites.boxes.size, 2);
  assert.equal(fs.existsSync(s.there('mine')), true);
});

// Back on the disk from before a move: its list as it was then, and Sprites as they are now.
const work = (s: Awaited<ReturnType<typeof makeCloud>>) => fs.writeFileSync(s.there('mine'), 'since');
const old = (s: Awaited<ReturnType<typeof makeCloud>>, state?: string) => {
  fs.writeFileSync(s.deps.file, JSON.stringify(state ? { [s.id]: { ...s.list()[s.id], state } } : {}));
  return new CloudSprites(s.deps);
};

test('on an older disk, one its list lacks, or has as never ready or gone, is only removed with nothing in it to lose', { skip }, async () => {
  for (const state of [undefined, 'making', 'gone']) {
    const s = await makeCloud();
    await s.own.make(s.id, REPO);
    work(s);
    s.threads.delete(s.id);
    s.time.now += 2 * DAY;
    const own = old(s, state);
    for (const days of [0, 1, 14, 1, 1]) {
      s.time.now += days * DAY + 1;
      await own.sweep();
      assert.equal(fs.existsSync(s.there('mine')), true, `${String(state)} after ${days}`);
    }
    // Pushed by hand, or put right: then it goes.
    fs.rmSync(s.there('mine'));
    s.time.now += DAY + 1;
    await own.sweep();
    assert.equal(s.sprites.boxes.size, 0, String(state));
  }
});

test('on an older disk, a thread that had none by its list comes back to what it did since', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  git(s.there(), 'checkout', '-qb', 'since');
  work(s);
  const own = old(s, 'gone');
  await own.sweep();
  assert.equal(await own.reachable(s.top), true);
  assert.equal(((await own.restore(s.top)) as Restored).branch, 'since');
  assert.equal(fs.existsSync(s.there('mine')), true);
  // One it was in the middle of making, too, though getting it ready goes wrong.
  const again = old(s, 'making');
  s.sprites.refuse = (_method, at) => (at.endsWith('/exec') ? { status: 503, code: 'unavailable' } : undefined);
  assert.ok('no' in (await again.make(s.id, REPO))!);
  s.sprites.refuse = undefined;
  assert.equal(fs.existsSync(s.there('mine')), true);
  assert.equal(((await again.make(s.id, REPO)) as { top: string }).top, s.top);
  assert.equal(fs.existsSync(s.there('mine')), true);
});
