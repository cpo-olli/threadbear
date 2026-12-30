// Codex's sign-in on the cloud runner (src/codex-sign-in.ts), with the real
// adapter on a fake app-server: what Cloud answers, and where the login goes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ATTEMPT, CodexSignIn, type CodexSignInState } from '../../src/codex-sign-in.ts';
import { CodexAdapter } from '../../src/adapters/codex/adapter.ts';
import { ProcessRegistry } from '../../src/proc.ts';
import type { Logger } from '../../src/log.ts';
import type { Account } from '../../src/protocol.ts';
import { FakeCodex } from '../helpers/fake-app-server.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-codex-sign-in-'));
let shared: Promise<FakeCodex> | undefined;
const fake = () => (shared ??= FakeCodex.create());
after(async () => {
  if (shared) await (await shared).close();
  fs.rmSync(root, { recursive: true, force: true });
});

const CODE = { userCode: 'AB12-CD345', verificationUrl: 'https://auth.openai.com/codex/device' };
const TOKEN = 'not-a-real-token';
let n = 0;
async function make(accounts: Account[] = [], times: ConstructorParameters<typeof CodexSignIn>[1] = {}) {
  const codex = await fake();
  const accountsDir = path.join(root, `case${++n}`, 'accounts');
  const logged: string[] = [];
  const line = (...a: unknown[]) => void logged.push(JSON.stringify(a));
  const log = { debug: line, info: line, warn: line, error: line } as unknown as Logger;
  const adapter = new CodexAdapter({ codexBinary: () => codex.bin, registry: new ProcessRegistry(path.join(root, `case${n}`), log), log });
  const added: unknown[] = [];
  // Whose login Codex says a folder has.
  const whose = new Map<string, string | (() => string | undefined)>();
  const signIn = new CodexSignIn({
    accountsDir, accounts: () => accounts, log, added: (...a) => void added.push(a),
    signIn: (home, on, signal) => adapter.deviceSignIn(home, on, signal),
    whose: async (dir) => {
      const says = whose.get(path.basename(dir));
      return typeof says === 'function' ? says() : says;
    },
  }, { answerMs: 60_000, ...times });
  const start = async (replaces?: string) => {
    const answer = signIn.signIn({ action: 'start', ...(replaces ? { replaces } : {}) });
    const c = await codex.next();
    await c.init();
    const asked = await c.request('account/login/start');
    return { c, asked, answer, home: c.hello.env.CODEX_HOME!, argv: c.hello.argv };
  };
  const coded = async (email = 'me@example.com', replaces?: string) => {
    const s = await start(replaces);
    s.c.auto.set('account/read', () => ({ account: { type: 'chatgpt', email, planType: 'plus' } }));
    s.c.respond(s.asked.id, { type: 'chatgptDeviceCode', loginId: 'l1', ...CODE });
    return { ...s, id: (await s.answer).attempt! };
  };
  const enter = (s: { home: string; c: Awaited<ReturnType<typeof start>>['c'] }) => {
    fs.writeFileSync(path.join(s.home, 'auth.json'), TOKEN, { mode: 0o600 });
    s.c.notify('account/login/completed', { loginId: 'l1', success: true, error: null });
  };
  const settled = async () => {
    while (signIn.waiting()) await new Promise((r) => setTimeout(r, 5));
    return signIn.signIn({ action: 'check' });
  };
  return { signIn, adapter, codex, whose, accountsDir, added, start, coded, enter, settled, logged, folders: () => (fs.existsSync(accountsDir) ? fs.readdirSync(accountsDir).sort() : []) };
}
/** An answer without its id, once that's been seen to be one. */
const said = ({ attempt, ...rest }: CodexSignInState) => (assert.match(attempt ?? '', ATTEMPT), rest);
const waiting = { state: 'waiting', code: CODE.userCode, url: CODE.verificationUrl };

test('it gives one code, and the login is a new one here once it is entered', async () => {
  const s = await make();
  assert.deepEqual(await s.signIn.signIn({ action: 'check' }), { state: 'idle' });
  const run = await s.coded();
  assert.deepEqual(run.asked.params, { type: 'chatgptDeviceCode' });
  assert.ok(run.argv.includes('cli_auth_credentials_store="file"'), 'to its disk, whatever its config says');
  assert.deepEqual(said(await run.answer), waiting);
  assert.deepEqual(await s.signIn.signIn({ action: 'start' }), await run.answer, 'the same one, asked again');
  assert.equal(s.signIn.waiting(), true);
  s.enter(run);
  assert.deepEqual(said(await s.settled()), { state: 'signedIn', email: 'me@example.com' });
  assert.deepEqual(s.folders(), ['codex-1'], 'nothing left of where it signed in');
  assert.equal(fs.readFileSync(path.join(s.accountsDir, 'codex-1', 'auth.json'), 'utf8'), TOKEN);
  assert.deepEqual(s.added, [['codex-1', { email: 'me@example.com', plan: 'Plus' }, true]]);
  const logged = s.logged.join('\n');
  for (const secret of [TOKEN, CODE.userCode]) assert.ok(!logged.includes(secret), `${secret} was logged`);
});

/** A Codex login in the accounts folder, with what's in its file. */
function login(s: { accountsDir: string }, id: string, email: string, file?: string): Account {
  const configDir = path.join(s.accountsDir, id);
  fs.mkdirSync(configDir, { recursive: true });
  if (file !== undefined) fs.writeFileSync(path.join(configDir, 'auth.json'), file, { mode: 0o644 });
  return { id, provider: 'codex', title: '', configDir, email };
}

test('the same account goes to its own login, and another never takes its place', async () => {
  const accounts: Account[] = [];
  const s = await make(accounts);
  accounts.push(login(s, 'codex-7', 'Me@example.com', 'old'));
  const file = path.join(s.accountsDir, 'codex-7', 'auth.json');
  s.whose.set('codex-7', 'ME@example.com');
  s.enter(await s.coded());
  await s.settled();
  assert.equal(fs.readFileSync(file, 'utf8'), TOKEN);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(s.folders(), ['codex-7']);
  assert.deepEqual(s.added, [['codex-7', { email: 'me@example.com', plan: 'Plus' }, false]]);
  fs.writeFileSync(file, 'mine');
  s.enter(await s.coded('other@example.com'));
  assert.deepEqual(said(await s.settled()), { state: 'signedIn', email: 'other@example.com' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
  assert.deepEqual(s.folders(), ['codex-1', 'codex-7']);
});

test('a login that may not be that account any more is left as it is, and this one is a new one', async () => {
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  const cases: Record<string, (s: Awaited<ReturnType<typeof make>>, a: Account) => void> = {
    "it's someone else's now": (s) => s.whose.set('codex-7', 'other@example.com'),
    "Codex can't tell": () => {},
    'it changed while that was asked': (s, a) => s.whose.set('codex-7', () => (fs.writeFileSync(path.join(a.configDir, 'auth.json'), 'theirs, written since'), 'me@example.com')),
    'its folder leads elsewhere': (s, a) => {
      s.whose.set('codex-7', 'me@example.com');
      fs.renameSync(a.configDir, path.join(outside, 'moved'));
      fs.symlinkSync(path.join(outside, 'moved'), a.configDir, 'junction');
    },
    "it isn't in the accounts folder": (s, a) => {
      a.configDir = path.join(outside, 'codex-7');
      fs.mkdirSync(a.configDir);
      fs.writeFileSync(path.join(a.configDir, 'auth.json'), 'theirs');
      s.whose.set('codex-7', 'me@example.com');
    },
  };
  for (const [why, change] of Object.entries(cases)) {
    const accounts: Account[] = [];
    const s = await make(accounts);
    accounts.push(login(s, 'codex-7', 'me@example.com', 'theirs'));
    change(s, accounts[0]!);
    s.enter(await s.coded());
    assert.equal((await s.settled()).state, 'signedIn', why);
    assert.match(fs.readFileSync(path.join(accounts[0]!.configDir, 'auth.json'), 'utf8'), /^theirs/, why);
    assert.equal(fs.readFileSync(path.join(s.accountsDir, 'codex-1', 'auth.json'), 'utf8'), TOKEN, why);
    assert.deepEqual(s.added, [['codex-1', { email: 'me@example.com', plan: 'Plus' }, true]], why);
  }
});

test('whose login a folder has is asked of Codex, on its disk, with nothing renewed', async () => {
  const s = await make();
  const asked = s.adapter.whoseLogin('/tmp/x');
  const c = await s.codex.next();
  let params: unknown;
  c.auto.set('account/read', (p) => ((params = p), { account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus' } }));
  await c.init();
  assert.equal(await asked, 'me@example.com');
  assert.deepEqual(params, { refreshToken: false });
  assert.ok(c.hello.argv.includes('cli_auth_credentials_store="file"'));
});

test('one that fails says which way, never what Codex said, and leaves nothing', async () => {
  const s = await make();
  const no = await s.start();
  no.c.fail(no.asked.id, -32600, 'device code login is not enabled for this Codex server. Use the browser login or verify the server URL.');
  assert.deepEqual(said(await no.answer), { state: 'failed', reason: 'off' });
  for (const [error, reason] of [['device auth timed out after 15 minutes', 'expired'], [`device code exchange failed: ${TOKEN}`, 'other']]) {
    const run = await s.coded();
    run.c.notify('account/login/completed', { loginId: 'l1', success: false, error });
    assert.deepEqual(said(await s.settled()), { state: 'failed', reason });
  }
  const gone = await s.coded();
  gone.c.stderr(`wrote ${TOKEN}\n`);
  gone.c.exit(1);
  assert.deepEqual(said(await s.settled()), { state: 'failed', reason: 'other' });
  assert.deepEqual([s.folders(), s.added], [[], []]);
  assert.ok(!s.logged.join('\n').includes(TOKEN));
});

test('one stopped is forgotten, though its code is entered after, and the next waits until its Codex has gone', async () => {
  const s = await make();
  const run = await s.coded();
  // Left with a login in it, which the next one's tidying must not meet half way.
  fs.writeFileSync(path.join(run.home, 'auth.json'), TOKEN);
  assert.deepEqual(await s.signIn.signIn({ action: 'cancel', attempt: run.id }), { state: 'idle' });
  assert.equal(s.signIn.waiting(), false);
  assert.deepEqual(await s.signIn.signIn({ action: 'check', attempt: run.id }), { state: 'idle' });
  const next = await s.coded();
  assert.equal(fs.existsSync(run.home), false, 'gone, before the next began');
  s.enter(next);
  assert.equal((await s.settled()).state, 'signedIn');
  assert.equal(s.added.length, 1);
});

test('a cancel that comes late stops only the one it names, and a new code says which it replaces', async () => {
  const s = await make();
  const first = await s.coded();
  const second = await s.coded('me@example.com', first.id);
  assert.notEqual(second.id, first.id);
  assert.deepEqual(await s.signIn.signIn({ action: 'cancel', attempt: first.id }), { state: 'idle' });
  assert.deepEqual(await s.signIn.signIn({ action: 'cancel' }), { state: 'idle' });
  assert.equal((await s.signIn.signIn({ action: 'check', attempt: second.id })).state, 'waiting', 'still going');
  // Its answer lost, the same ask again doesn't cost the code it got.
  assert.equal((await s.signIn.signIn({ action: 'start', replaces: first.id })).attempt, second.id);
  s.enter(second);
  assert.deepEqual(said(await s.settled()), { state: 'signedIn', email: 'me@example.com' });
});

test('one approved before a cancel or a new code got there says whose login it is', async () => {
  let letGo: (email: string) => void = () => {};
  const accounts: Account[] = [];
  const s = await make(accounts);
  accounts.push(login(s, 'codex-7', 'me@example.com', 'old'));
  const signedIn = { state: 'signedIn', email: 'me@example.com' };
  for (const ask of ['cancel', 'start'] as const) {
    // Codex has gone, and it's being put away.
    let asked = false;
    s.whose.set('codex-7', (() => ((asked = true), new Promise((r) => (letGo = r)))) as never);
    const run = await s.coded();
    s.enter(run);
    while (!asked) await new Promise((r) => setTimeout(r, 5));
    const answer = s.signIn.signIn(ask === 'cancel' ? { action: 'cancel', attempt: run.id } : { action: 'start', replaces: run.id });
    letGo('me@example.com');
    assert.deepEqual(await answer, { attempt: run.id, ...signedIn });
    // And once it's over.
    assert.deepEqual(await s.signIn.signIn(ask === 'cancel' ? { action: 'cancel', attempt: run.id } : { action: 'start', replaces: run.id }), { attempt: run.id, ...signedIn });
  }
  assert.equal(s.added.length, 2);
});

test("from the moment Codex says it was approved it can't be stopped, and the answer is how it ends", async () => {
  for (const ask of ['cancel', 'start', 'runner stopping'] as const) {
    const s = await make();
    const run = await s.coded();
    // Whose it is comes later.
    run.c.auto.delete('account/read');
    s.enter(run);
    const read = await run.c.request('account/read');
    if (ask === 'runner stopping') s.signIn.stop();
    const answer = ask === 'cancel' ? s.signIn.signIn({ action: 'cancel', attempt: run.id }) : ask === 'start' ? s.signIn.signIn({ action: 'start', replaces: run.id }) : undefined;
    run.c.respond(read.id, { account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus' } });
    if (answer) assert.deepEqual(await answer, { state: 'signedIn', attempt: run.id, email: 'me@example.com' });
    else await s.settled();
    assert.equal(fs.readFileSync(path.join(s.accountsDir, 'codex-1', 'auth.json'), 'utf8'), TOKEN, ask);
    assert.equal(s.added.length, 1);
  }
  // It can still end badly, and says so.
  const s = await make();
  const run = await s.coded();
  run.c.auto.delete('account/read');
  s.enter(run);
  const read = await run.c.request('account/read');
  const answer = s.signIn.signIn({ action: 'cancel', attempt: run.id });
  run.c.fail(read.id, -32603, 'no');
  assert.deepEqual(await answer, { state: 'failed', attempt: run.id, reason: 'other' });
});

test('one that Codex never ends is stopped, says it ran out, and no longer keeps this machine up', async (ctx) => {
  // The clock only moves once Codex is up and asked: on a busy Windows machine
  // starting it can take longer than any short limit here, and one stopped
  // before it said hello is a process the test waits for and never gets.
  const pass = (ms: number) => {
    ctx.mock.timers.tick(ms);
    ctx.mock.timers.reset();
  };
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await make([], { lifeMs: 300 });
  const run = await s.coded();
  assert.equal(s.signIn.waiting(), true);
  pass(300);
  await run.c.closed;
  assert.equal(s.signIn.waiting(), false);
  assert.deepEqual(await s.signIn.signIn({ action: 'check', attempt: run.id }), { state: 'failed', attempt: run.id, reason: 'expired' });
  // Nor one that never gave a code.
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const t = await make([], { codeMs: 300 });
  const stuck = await t.start();
  pass(300);
  await stuck.c.closed;
  assert.deepEqual(said(await stuck.answer), { state: 'failed', reason: 'other' });
  assert.equal(t.signIn.waiting(), false);
  assert.deepEqual([s.added, t.added], [[], []]);
});

test('what a runner that stopped part way left behind goes', async () => {
  const s = await make();
  fs.mkdirSync(path.join(s.accountsDir, '.codex-signing-in-abcd'), { recursive: true });
  fs.mkdirSync(path.join(s.accountsDir, 'codex-1'));
  const run = await s.coded();
  assert.deepEqual(s.folders(), [path.basename(run.home), 'codex-1']);
  s.enter(run);
  await s.settled();
  assert.deepEqual(s.folders(), ['codex-1', 'codex-2']);
});
