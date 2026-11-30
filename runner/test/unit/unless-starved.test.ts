import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlessStarved } from '../helpers/patience.ts';

const never = () => new Promise<void>(() => {});
const fails = async () => {
  const end = Date.now() + 60;
  while (Date.now() < end) await new Promise((r) => setImmediate(r));
  throw new Error('wrong priority');
};
const fast = { probe: async () => {}, gapMs: 5, starvedMs: 40 };
const stuck = { probe: never, gapMs: 5, starvedMs: 40 };

test('unlessStarved: a pass is a pass, however slow background processes are', async () => {
  assert.equal(await unlessStarved(async () => {}, stuck), undefined);
});

test('unlessStarved: a failure or a hang counts when background processes run promptly', async () => {
  await assert.rejects(unlessStarved(fails, fast), /wrong priority/);
  await assert.rejects(unlessStarved(never, { ...fast, capMs: 80 }), /still going/);
});

test('unlessStarved: a failure or a hang is a skip when they do not get to run', async () => {
  assert.match((await unlessStarved(fails, stuck)) ?? '', /starved/);
  assert.match((await unlessStarved(never, { ...stuck, capMs: 80 })) ?? '', /starved/);
});

test('unlessStarved: a probe that cannot run is not starvation', async () => {
  const probe = () => Promise.reject(new Error('no taskpolicy'));
  await assert.rejects(unlessStarved(fails, { ...fast, probe }), /wrong priority/);
});
