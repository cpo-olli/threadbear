// The Sprites key on the cloud machine (src/sprites-key.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeClock } from '../../src/clock.ts';
import { spritesAccess } from '../../src/sprites-key.ts';

test('asked for once a minute, answered from memory while the backend is away, and never past its end', async () => {
  const clock = new FakeClock();
  const key = { token: 'fm2_one', prefix: 'tb-1a2b3c4d-', expiresAt: clock.now() + 30 * 60_000 };
  let answer: () => Promise<unknown> | undefined = async () => ({ ...key, org: 'more' });
  let asked = 0;
  const access = spritesAccess({ ask: () => (asked++, answer()), clock });
  assert.deepEqual(await Promise.all([access(), access()]), [key, key]);
  await access();
  assert.equal(asked, 1);
  clock.advance(61_000);
  answer = async () => ({ ...key, token: 'fm2_two' });
  assert.equal((await access())!.token, 'fm2_two', 'a new one is used within a minute');
  clock.advance(61_000);
  answer = async () => { throw new Error('fetch failed fm2_two'); };
  assert.equal((await access())!.token, 'fm2_two');
  clock.advance(29 * 60_000);
  assert.equal((await access())!.expired, true, 'it has run out, which is said');
});

test("one Fly turns down is asked about again at once, and one the backend won't give is forgotten", async () => {
  const clock = new FakeClock();
  const key = { token: 'fm2_one', prefix: 'tb-1a2b3c4d-', expiresAt: 9e15 };
  let answer: () => Promise<unknown> = async () => key;
  let asked = 0;
  const access = spritesAccess({ ask: () => (asked++, answer()), clock });
  await access();
  answer = async () => ({ ...key, token: 'fm2_two' });
  assert.deepEqual([(await access('fm2_one'))!.token, (await access('fm2_one'))!.token, asked], ['fm2_two', 'fm2_two', 2]);
  // (A network that's away as well leaves the one there is.)
  answer = async () => { throw new TypeError('fetch failed'); };
  assert.equal((await access('fm2_two'))!.token, 'fm2_two');
  answer = async () => { throw Object.assign(new Error('bad runner key'), { data: { kind: 'auth' } }); };
  clock.advance(61_000);
  await assert.rejects(access());
  answer = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(access(), 'not had back');
});

test("no key isn't the same as not being able to ask", async () => {
  const clock = new FakeClock();
  assert.equal(await spritesAccess({ ask: () => undefined, clock })(), undefined);
  assert.equal(await spritesAccess({ ask: async () => null, clock })(), undefined);
  await assert.rejects(spritesAccess({ ask: async () => { throw new Error('secret fm2_x'); }, clock })(), (e: Error) => !e.message.includes('fm2_'));
  await assert.rejects(spritesAccess({ ask: async () => ({ token: 'fm2_x', prefix: 'any-', expiresAt: 9e15 }), clock })());
});
