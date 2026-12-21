// The done card's line about archiving, worded as the Mac's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archiveAdvice } from './archive-advice.ts';

test('a clear check says the thread can be archived', () => {
  assert.deepEqual(archiveAdvice([], 0, false), { note: 'Nothing left to follow up. You can archive this thread.', label: 'Archive', suggested: true });
  assert.equal(archiveAdvice([], 0, true).note, 'Nothing left to follow up. You can archive, or carry on with an idea below.');
});

test('a booked check-in alone still leaves it safe to archive', () => {
  const advice = archiveAdvice([{ kind: 'scheduled', text: 'Review the week' }], 0, false);
  assert.equal(advice.suggested, true);
  assert.equal(advice.note, 'Nothing left to follow up, and it comes back for its check-in. You can archive this thread.');
});

test('something open turns Archive into Archive anyway', () => {
  const one = archiveAdvice([{ kind: 'unpushed', text: "2 commits aren't pushed" }, { kind: 'scheduled', text: 'Review the week' }], 0, false);
  assert.deepEqual(one, { note: '1 thing still open, so check it before you archive.', label: 'Archive anyway', suggested: false });
  const two = archiveAdvice([{ kind: 'unpushed', text: 'a' }, { kind: 'running', text: 'b' }], 0, true);
  assert.equal(two.note, '2 things still open, so check them before you archive.');
});

test('with no check it stays a plain Done', () => {
  assert.deepEqual(archiveAdvice(undefined, 0, true), { label: 'Archive', suggested: false });
});

test("a task left to tick isn't nothing left", () => {
  assert.deepEqual(archiveAdvice([], 1, true), { note: '1 task is waiting for your tick. If you archive now, it stays open.', label: 'Archive', suggested: false });
  assert.equal(archiveAdvice([], 2, false).note, '2 tasks are waiting for your tick. If you archive now, they stay open.');
  // Something the runner found open still comes first.
  assert.equal(archiveAdvice([{ kind: 'unpushed', text: 'a' }], 1, false).label, 'Archive anyway');
});
