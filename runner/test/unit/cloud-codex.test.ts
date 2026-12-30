// The main Mac asking Cloud to sign in to Codex and following it
// (src/cloud-codex.ts; docs/protocol/cloud-start.md, "Codex").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudCodex } from '../../src/cloud-codex.ts';
import type { CodexSignInAsk, CodexSignInState } from '../../src/codex-sign-in.ts';
import { FakeClock } from '../../src/clock.ts';
import { nullLogger } from '../../src/log.ts';
import { tick } from '../helpers/fakes.ts';

const CODE = { code: 'AB12-CD345', url: 'https://auth.openai.com/codex/device' };
const [A, B] = ['3b241101-e2bb-4255-8caf-4136c566a962', '4c352212-f3cc-4366-9db0-5247d677ba73'];
const waiting: CodexSignInState = { state: 'waiting', attempt: A, ...CODE };
const signedIn: CodexSignInState = { state: 'signedIn', attempt: A, email: 'me@example.com' };
const asleep = () => { throw new Error("Cloud hasn't answered yet: it may be asleep."); };

function make() {
  const clock = new FakeClock();
  const s = {
    at: 'cloud-1' as string | undefined, ready: true, updating: false, error: '', can: true, asked: [] as CodexSignInAsk[],
    // What the waiting threads were told, in order.
    told: [] as string[],
    answer: (_ask: CodexSignInAsk): CodexSignInState | Promise<CodexSignInState> => waiting,
  };
  const codex = new CloudCodex({
    cloud: async () => (s.at ? { runnerId: s.at, ready: s.ready, ...(s.updating ? { updating: true as const } : {}), ...(s.error ? { error: s.error } : {}) } : undefined),
    can: () => s.can,
    call: async (_id, ask) => (s.asked.push(ask), s.answer(ask)),
    changed: () => {},
    began: () => void s.told.push('began'),
    failed: (why) => void s.told.push(`failed: ${why.message}`),
    settled: (why) => void s.told.push(why ? `settled: ${why.message}` : 'settled'),
    asleep: (id) => void s.told.push(`asleep: ${id}`),
    clock, log: nullLogger,
  });
  const later = async (ms = 0) => {
    if (ms) clock.advance(ms);
    for (let i = 0; i < 8; i++) await tick();
  };
  const quiet = async () => {
    const n = s.asked.length;
    await later(10_000);
    assert.equal(s.asked.length, n, 'nothing more is asked');
  };
  return Object.assign(s, { codex, wait: later, quiet, state: () => codex.state('cloud-1') });
}

/** An answer that comes when it's let. */
function held() {
  let say: (s: CodexSignInState) => void = () => {};
  const answer = new Promise<CodexSignInState>((r) => (say = r));
  return { answer, give: (s: CodexSignInState) => say(s) };
}

test('it shows the code until it is entered, then says whose login Cloud has', async () => {
  const s = make();
  s.answer = () => ({ state: 'starting', attempt: A });
  await s.codex.start();
  assert.deepEqual(s.state(), { step: 'starting' }, 'at once, before Cloud has answered');
  await s.codex.start();
  await s.wait();
  s.answer = () => waiting;
  await s.wait(3000);
  assert.deepEqual(s.state(), { step: 'code', ...CODE });
  assert.equal(s.codex.state('cloud-2'), undefined, "another Cloud's isn't this one's");
  s.answer = () => signedIn;
  await s.wait(3000);
  assert.deepEqual(s.state(), { step: 'signedIn', email: 'me@example.com' });
  assert.deepEqual(s.asked, [{ action: 'start' }, { action: 'check', attempt: A }, { action: 'check', attempt: A }]);
  assert.deepEqual(s.told, ['began', 'began', 'settled']);
  await s.quiet();
});

test("while Cloud changes release it isn't asked, and one it hadn't taken yet is asked for once that's done", async () => {
  const s = make();
  s.updating = true;
  await assert.rejects(s.codex.start(), /Cloud is updating Threadbear/);
  await s.codex.look();
  await s.wait();
  assert.deepEqual([s.asked, s.told, s.state()], [[], [], undefined]);
  // It fell asleep, and began to change, just before this reached it.
  s.updating = false;
  s.answer = asleep;
  await s.codex.start();
  await s.wait();
  s.updating = true;
  for (let i = 0; i < 20; i++) await s.wait(60_000);
  assert.deepEqual([s.asked.length, s.state()], [1, { step: 'starting' }]);
  s.updating = false;
  s.answer = () => waiting;
  await s.wait(3000);
  assert.deepEqual([s.asked.at(-1), s.state()], [{ action: 'start' }, { step: 'code', ...CODE }]);
  const stuck = make();
  stuck.error = 'Fly needs a way to pay for that organization.';
  await assert.rejects(stuck.codex.start(), /way to pay/);
  assert.deepEqual(stuck.asked, []);
});

test('a new code is one ask that names the one it replaces, the same each time it has to be asked again', async () => {
  const s = make();
  await s.codex.start();
  await s.wait();
  s.answer = asleep;
  await s.codex.start();
  await s.wait();
  s.answer = () => ({ ...waiting, attempt: B, code: 'NEW1-CODE2' });
  await s.wait(3000);
  assert.deepEqual(s.asked, [{ action: 'start' }, { action: 'start', replaces: A }, { action: 'start', replaces: A }]);
  assert.deepEqual(s.state(), { step: 'code', ...CODE, code: 'NEW1-CODE2' });
  s.answer = () => ({ state: 'idle' });
  await s.codex.cancel();
  assert.equal(s.state(), undefined);
  assert.deepEqual(s.asked.at(-1), { action: 'cancel', attempt: B });
  await s.quiet();
});

test('one approved before the cancel got there counts, as any sign-in does', async () => {
  const s = make();
  await s.codex.start();
  await s.wait();
  // Still being put away at first.
  s.answer = () => waiting;
  await s.codex.cancel();
  s.answer = () => signedIn;
  await s.wait(3000);
  assert.deepEqual(s.state(), { step: 'signedIn', email: 'me@example.com' });
  assert.deepEqual(s.told, ['began', 'began', 'settled']);
});

test('cancelled before Cloud has answered, it is stopped there once it has, unless they ask again first', async () => {
  const s = make();
  let first = held();
  s.answer = (ask) => (ask.action === 'start' ? first.answer : { state: 'idle' });
  await s.codex.start();
  await s.wait();
  await s.codex.cancel();
  assert.equal(s.state(), undefined, 'at once');
  assert.deepEqual(s.asked, [{ action: 'start' }]);
  first.give(waiting);
  await s.wait();
  assert.deepEqual(s.asked, [{ action: 'start' }, { action: 'cancel', attempt: A }]);
  assert.equal(s.state(), undefined);

  s.asked = [];
  first = held();
  await s.codex.start();
  await s.wait();
  await s.codex.cancel();
  await s.codex.start();
  assert.deepEqual(s.state(), { step: 'starting' });
  first.give(waiting);
  await s.wait();
  assert.deepEqual(s.asked, [{ action: 'start' }], 'the one asked for already is theirs');
  assert.deepEqual(s.state(), { step: 'code', ...CODE });
});

test('cancelled between two tries, with nothing asked of Cloud, it is over, and the next asks afresh', async () => {
  const s = make();
  s.answer = asleep;
  for (let n = 1; n <= 2; n++) {
    await s.codex.start();
    await s.wait();
    assert.deepEqual(s.state(), { step: 'starting' });
    await s.codex.cancel();
    assert.equal(s.state(), undefined);
    await s.quiet();
    assert.equal(s.asked.length, n, 'asked once each time');
  }
  s.answer = () => waiting;
  await s.codex.start();
  await s.wait();
  assert.deepEqual(s.state(), { step: 'code', ...CODE });
  // A new code Cloud never answered for: the one it was to replace is stopped.
  s.answer = asleep;
  await s.codex.start();
  await s.wait();
  s.answer = () => ({ state: 'idle' });
  await s.codex.cancel();
  assert.deepEqual(s.asked.slice(-2), [{ action: 'start', replaces: A }, { action: 'cancel', attempt: A }]);
  await s.quiet();
});

test('what went wrong is said in our words, with the setting when it can be that, to the threads waiting then', async () => {
  const s = make();
  const failed = async (answer: () => CodexSignInState) => {
    s.answer = answer;
    s.told = [];
    await s.codex.start();
    await s.wait();
    const state = s.state();
    assert.ok(state?.step === 'failed');
    assert.ok(s.told[1]!.endsWith(`: ${state.message}`));
    await s.quiet();
    return state;
  };
  const off = await failed(() => ({ state: 'failed', attempt: A, reason: 'off' }));
  assert.match(off.message, /device code sign-in is on/);
  const late = await failed(() => ({ state: 'failed', attempt: A, reason: 'expired' }));
  assert.match(late.message, /ran out.*sign-in is off, turn it on/);
  assert.deepEqual([off.setting, late.setting], [true, true]);
  const old = await failed(() => { throw new Error("codex.signIn can't be asked of this runner"); });
  assert.match(old.message, /It updates by itself/);
  const odd = await failed(() => { throw new Error('/data/secret broke'); });
  assert.doesNotMatch(odd.message, /secret/);
  // Another's answer, or one with no id, says nothing of this one.
  await failed(() => ({ state: 'waiting', ...CODE }));
  await failed((): CodexSignInState => (s.asked.at(-1)?.action === 'start' ? { state: 'starting', attempt: 'x' } : waiting));
  s.can = false;
  await assert.rejects(s.codex.start(), /backend needs updating/);
});

test("only a code that looks like one, for OpenAI's own page, is shown, and what isn't is stopped", async () => {
  const s = make();
  const page = /page that isn't OpenAI's/;
  for (const [bad, says] of [
    [{ url: 'https://auth.openai.com.evil.example/codex/device' }, page], [{ url: 'http://auth.openai.com/codex/device' }, page], [{ url: 'https://auth.openai.com@evil.example/' }, page],
    [{ url: 'https://auth.openai.com/oauth/authorize?client_id=x' }, page], [{ url: 'https://chatgpt.com/codex/device' }, page], [{ url: 'javascript:alert(1)' }, page], [{ url: undefined }, page],
    [{ code: 'https://evil.example' }, /didn't finish/], [{ code: 'AB12-CD345 and more' }, /didn't finish/], [{ code: undefined }, /didn't finish/],
  ] as const) {
    s.answer = (ask) => (ask.action === 'cancel' ? { state: 'idle' } : { ...waiting, ...bad });
    await s.codex.start();
    await s.wait();
    const state = s.state();
    assert.match(state?.step === 'failed' ? state.message : '', says, JSON.stringify(bad));
    assert.deepEqual(s.asked.at(-1), { action: 'cancel', attempt: A });
  }
  for (const email of ['not an email', 'mе@example.com', 'me@example.com\u202e', `${'m'.repeat(200)}@example.com`]) {
    s.answer = () => ({ ...signedIn, email });
    await s.codex.start();
    await s.wait();
    assert.equal(s.state(), undefined, email);
  }
});

test('a Cloud that stops answering is given a few minutes, and one deleted is let go', async () => {
  const s = make();
  await s.codex.start();
  await s.wait();
  s.answer = asleep;
  await s.wait(60_000);
  assert.equal(s.state()?.step, 'code', 'still up');
  for (let i = 0; i < 100 && s.state()?.step === 'code'; i++) await s.wait(3000);
  const gone = s.state();
  assert.match(gone?.step === 'failed' ? gone.message : '', /isn't answering/);
  assert.match(s.told.at(-1)!, /^settled: .*isn't answering/, 'it may have been entered');
  s.answer = () => waiting;
  await s.codex.start();
  await s.wait();
  s.at = 'cloud-2';
  await s.wait(3000);
  assert.equal(s.state(), undefined);
  await s.quiet();
});

test('after a restart it looks once for one begun before, from anywhere, and never wakes Cloud', async () => {
  const s = make();
  s.ready = false;
  await s.codex.look();
  assert.deepEqual(s.asked, [], 'not before it can be asked');
  s.ready = true;
  void s.codex.look();
  await s.codex.look();
  await s.wait();
  assert.deepEqual(s.asked, [{ action: 'check' }]);
  assert.deepEqual(s.state(), { step: 'code', ...CODE }, 'begun in Settings, with no thread waiting');
  s.answer = () => signedIn;
  await s.wait(3000);
  assert.deepEqual(s.asked.at(-1), { action: 'check', attempt: A });
  assert.deepEqual(s.told, ['settled']);
  await s.codex.look();
  await s.quiet();
});

test('a look that finds none, one that failed or a sleeping Cloud shows nothing', async () => {
  for (const [answer, told] of [
    [() => ({ state: 'idle' }), ['settled']],
    [() => ({ state: 'failed', attempt: A, reason: 'expired' }), []],
    [asleep, ['asleep: cloud-1']],
    [() => { throw new Error("codex.signIn can't be asked of this runner"); }, ['asleep: cloud-1']],
  ] as [() => CodexSignInState, string[]][]) {
    const s = make();
    s.answer = answer;
    await s.codex.look();
    await s.wait();
    assert.deepEqual([s.state(), s.told, s.asked], [undefined, told, [{ action: 'check' }]]);
    await s.quiet();
  }
  // Asked for a code meanwhile, that's what counts.
  const s = make();
  const look = held();
  s.answer = (ask) => (ask.action === 'check' && !ask.attempt ? look.answer : waiting);
  await s.codex.look();
  await s.wait();
  await s.codex.start();
  look.give({ state: 'idle' });
  await s.wait();
  assert.deepEqual(s.state(), { step: 'code', ...CODE });
});
