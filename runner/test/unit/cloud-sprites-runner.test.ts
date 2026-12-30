// Threads that work in a Sprite of their own, through the real runner, Claude
// adapter and Agent SDK, with a stand-in Claude in a pretend Sprite
// (fake-sprites.ts, fake-sprite-claude.mjs).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { closeSprites, DAY, GH, git, makeCloud, REPO } from '../helpers/sprite-cloud.ts';
import { FAKE_PREFIX } from '../helpers/fake-sprites.ts';
import { FakeAdapter, FakeAccounts, makeHarness, withCodex } from '../helpers/fakes.ts';
import { makePng } from '../helpers/png.ts';
import { tmpDir } from '../helpers/tmp.ts';
import { AWAY } from '../../src/cloud-starts.ts';
import { ClaudeAdapter } from '../../src/adapters/claude/adapter.ts';
import { CloudFolders } from '../../src/cloud-folders.ts';
import { CloudSprites } from '../../src/cloud-sprites.ts';
import { nullLogger } from '../../src/log.ts';
import { ProcessRegistry } from '../../src/proc.ts';
import { threadbearMcpServer } from '../../src/threadbear-mcp.ts';
import { useYearTokenHome } from '../../src/year-token.ts';
import type { Runner, SignInSink, UsageSink } from '../../src/runner.ts';
import { UsageStore } from '../../src/usage.ts';

const skip = process.platform === 'win32' ? 'a Sprite is Linux' : false;
const TOKEN = `sk-ant-oat01-${'a'.repeat(60)}`;
const SECOND = TOKEN.replaceAll('a'.repeat(60), 'b'.repeat(60));
const LOGINS = [{ provider: 'claude', email: 'me@example.com' }];
after(async () => {
  useYearTokenHome(undefined);
  await closeSprites();
});
const until = async (is: () => boolean) => {
  let ok = is();
  for (const by = Date.now() + 30_000; !ok && Date.now() < by; ok = is()) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok);
};
process.env.RUNNER_ONLY_SECRET = 'not for a Sprite';

async function cloudRunner({ claudePath = '/nonexistent/claude' } = {}) {
  const configDir = tmpDir();
  let runner: Runner;
  const s = await makeCloud({ thread: (id) => (runner.has(id) ? (runner.get(id).archivedAt ? 'archived' : 'open') : undefined), uses: (dir, except) => runner.folderUse(dir, except) });
  const account = { id: 'claude-main', provider: 'claude' as const, title: 'me@example.com', email: 'me@example.com', configDir, yearToken: {} };
  const second = { ...account, id: 'claude-second', title: 'two@example.com', email: 'two@example.com', configDir: tmpDir() };
  const claude = new ClaudeAdapter({
    claudePath,
    registry: new ProcessRegistry(tmpDir(), nullLogger),
    log: nullLogger,
    mcpServersFor: (id, inSprite) => ({ threadbear: threadbearMcpServer(runner, id, undefined, undefined, undefined, () => true, () => false, undefined, undefined, undefined, undefined, undefined, undefined, false, inSprite ? runner.spriteSeat(id) : undefined) }),
  });
  const codex = withCodex().find((a) => a.provider === 'codex')!;
  // Each login's room and sign-in as this machine has noted them.
  const limits = tmpDir();
  let store: UsageStore | undefined;
  const signedOut = new Set<string>();
  const accounts = new FakeAccounts([account, second, codex]);
  const listed = accounts.list.bind(accounts);
  accounts.list = () => listed().map((a) => ({ ...a, ...(store?.usageFor(a) ? { usage: store.usageFor(a)! } : {}), ...(signedOut.has(a.id) ? { signedOut: true as const } : {}) }));
  const usage: UsageSink = { record: (id, r) => store!.record(id, r), blockedUntil: (id) => store!.blockedUntil(id) };
  const signIn: SignInSink = { noteRefused: (id) => (signedOut.add(id), true), noteWorked: (id) => void signedOut.delete(id), onChange: () => () => {} };
  const h = makeHarness(undefined, { projectsDir: tmpDir(), pools: [{ id: 'both', title: 'Both', accountIds: ['claude-main', 'claude-second'] }] } as never, { adapters: { claude, codex: new FakeAdapter('codex') }, accounts, usage, signIn } as never);
  store = new UsageStore({ limitsFile: path.join(limits, 'limits.json'), dataDir: limits, clock: h.clock, log: nullLogger });
  runner = h.runner;
  useYearTokenHome({ home: h.home });
  for (const [dir, token] of [[configDir, TOKEN], [second.configDir, SECOND]] as const) fs.writeFileSync(path.join(dir, 'threadbear-token.json'), JSON.stringify({ token, madeAt: new Date().toISOString() }));
  let clones = 0;
  const folders = new CloudFolders({ sprites: s.own, work: path.join(tmpDir(), 'work'), scratch: path.join(tmpDir(), 'cloning'), now: () => s.time.now, accounts: () => [account], pick: (a) => a[0]?.id, folders: () => [], gitHubLogin: async () => 'octo', worktrees: async () => false, file: path.join(tmpDir(), 'copies.json'), saved: tmpDir(), uses: () => undefined, thread: () => 'open', clone: async (_url, to) => (clones++, git(tmpDir(), 'clone', '-q', s.bare, to), git(to, 'remote', 'set-url', 'origin', s.bare), { ok: true }) }, 60_000);
  runner.sprites = s.own;
  runner.ownCopies = folders;
  const until = async (what: string, is: () => boolean) => {
    // Not asked again once it's so: a file being written over reads as empty for a moment.
    let ok = is();
    for (const by = Date.now() + 30_000; !ok && Date.now() < by; ok = is()) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok, `${what}: ${JSON.stringify(events().slice(-3)).slice(0, 900)}`);
  };
  const events = () => (runner.has(s.id) ? runner.events(s.id).events : []) as { type: string; text?: string }[];
  const replies = () => events().filter((e) => e.type === 'assistant.text').map((e) => e.text!);
  const done = () => events().filter((e) => e.type === 'turn.completed').length;
  const turn = async (send: () => unknown) => {
    const [was, ends] = [replies().length, done()];
    send();
    await until('replied', () => (replies().length > was || done() > ends) && runner.get(s.id).status !== 'running' && runner.get(s.id).status !== 'starting');
    return replies().at(-1)!;
  };
  const start = async (text: string) => {
    const ready = await folders.prepare({ id: s.id, repo: REPO, logins: LOGINS });
    assert.equal(ready.state, 'ready');
    const { cwd } = ready as { cwd: string };
    return turn(() => runner.create({ id: s.id, text, cwd, permissionMode: 'full', fromMac: { messageId: 'm' } }));
  };
  const later = async () => {
    h.clock.advance(30_000);
    // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- its steps are its callers' to wait on: this only lets real sockets move between the pretend clock's
    await new Promise((r) => setTimeout(r, 50));
  };
  const say = (text: string, images: never[] = []) => turn(() => runner.send(s.id, text, images));
  const login = (id: string) => accounts.get(id)!;
  return { ...s, h, runner, login, folders, events, replies, done, until, turn, start, say, later, account, accounts, clones: () => clones };
}

test('a thread works in its Sprite: its files, its login and nothing of this machine', { skip }, async () => {
  const s = await cloudRunner();
  assert.equal(await s.start('run pwd; ls; cat ~/.claude/CLAUDE.md ~/.claude/skills/tidy/SKILL.md; ls -a ~/.claude'), `${s.there('web')}\none\nBe brief.Tidy..\n..\nCLAUDE.md\nprojects\nskills`);
  const env = JSON.parse(await s.say('env')) as { names: string[]; cwd: string; args: string[] };
  assert.ok(env.names.includes('CLAUDE_CODE_OAUTH_TOKEN') && env.names.includes('GH_TOKEN'));
  for (const name of ['RUNNER_ONLY_SECRET', 'CLAUDE_CONFIG_DIR', 'USER']) assert.equal(env.names.includes(name), false, name);
  assert.equal(env.args.some((a) => a.includes('/nonexistent')), false);
  assert.equal(await s.say('run printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | wc -c | tr -d " "'), String(TOKEN.length));
  assert.equal(s.sprites.seen.some((x) => x.includes(TOKEN) || x.includes(GH)), false, 'neither in an address nor an argument');
  assert.equal(s.clones(), 0);
  assert.deepEqual(fs.readdirSync(path.join(s.top, 'web')), []);
});

test('it lets its Sprite sleep soon after it is quiet, and carries on where it was', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('remember blue');
  assert.equal(s.sprites.running(s.name), 1);
  s.h.clock.advance(19_000);
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- nothing may come of it, so there's nothing to wait for
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.sprites.running(s.name), 1);
  s.h.clock.advance(2_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  assert.equal(await s.say('recall'), 'blue after 2');
  // And as a runner that has started again would find it.
  s.h.clock.advance(60_000);
  await s.until('asleep again', () => s.sprites.running(s.name) === 0);
  s.runner.sprites = new CloudSprites(s.deps);
  assert.equal(await s.say('recall'), 'blue after 3');
});

test('a dropped socket in the middle of a turn is nothing to see', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const cut = setInterval(() => s.sprites.drop(), 200);
  assert.equal(await s.say('big 3000'), 'x'.repeat(3000 * 1024));
  assert.equal(await s.say('slow 1500'), 'slept');
  clearInterval(cut);
  assert.equal(fs.readFileSync(s.sprites.at(s.name, '/home/sprite/.slow'), 'utf8').split('\n').length, 3, 'once');
  assert.equal(s.events().some((e) => /error/.test(e.type)), false);
});

test('deleted in the middle of a turn, its Claude stops and its Sprite goes in two weeks', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.runner.send(s.id, 'slow 60000');
  await s.until('at it', () => fs.existsSync(s.sprites.at(s.name, '/home/sprite/.slow')));
  s.runner.delete(s.id);
  await until(() => s.sprites.running(s.name) === 0 && s.list()[s.id]!.leaving !== undefined);
  s.time.now += 13 * DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 1);
  s.time.now += DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 0);
});

test('nothing it names is read from this machine', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  // A path that's a file here and not there, one that's there and not here, and one that's both.
  const cloud = path.dirname(s.deps.root);
  const png = (n: number) => makePng(2, 2, [n, n, n]);
  fs.writeFileSync(path.join(cloud, 'private.png'), png(1));
  fs.writeFileSync(path.join(cloud, 'both.png'), png(2));
  fs.writeFileSync(s.sprites.at(s.name, path.join(cloud, 'both.png')), png(3));
  fs.writeFileSync(s.sprites.at(s.name, '/home/sprite/.shot.png'), png(4));
  const media = s.h.store.mediaDir(s.id);
  const shown = await s.say(`say ![a](${cloud}/private.png) ![b](${cloud}/both.png) ![c](~/.shot.png) ![d](file://${cloud}/private.png) ![e](../../../../private.png) ![f](https://example.com/x.png)`);
  const [a, b, c, d, , f] = [...shown.matchAll(/!\[\w\]\(([^)]*)\)/g)].map((m) => m[1]!);
  assert.deepEqual([a, d, f], ['sprite:private.png', 'sprite:private.png', 'https://example.com/x.png']);
  assert.deepEqual([fs.readFileSync(b!), fs.readFileSync(c!)], [png(3), png(4)]);
  assert.ok([b, c].every((x) => path.dirname(x!) === media));
  assert.equal(shown.includes(cloud + '/private'), false);
  // And by Threadbear's own tools.
  const pin = async (args: object) => JSON.parse(await s.say(`tool pin ${JSON.stringify({ title: 'x', ...args })}`)) as { isError?: boolean; content: { text: string }[] };
  assert.match((await pin({ path: `${cloud}/private.png` })).content[0]!.text, /no file at/);
  assert.equal((await pin({ path: '~/.shot.png' })).isError ?? false, false);
  assert.equal(fs.readdirSync(media).some((f) => fs.readFileSync(path.join(media, f)).equals(png(1))), false);
  const refused = async (name: string, args: object) => {
    const r = JSON.parse(await s.say(`tool ${name} ${JSON.stringify(args)}`)) as { isError?: boolean; content: { text: string }[] };
    assert.equal(r.isError, true, `${name}: ${r.content[0]?.text}`);
    return r.content[0]!.text;
  };
  assert.match(await refused('create_thread', { text: 'x', folder: cloud }), /can't start other threads/);
  assert.match(await refused('move_thread', { folder: cloud }), /works in its own Sprite/);
});

test('an edit shows as a diff of the file there', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const file = path.join(s.top, 'web/one');
  fs.writeFileSync(file, 'this machine\n');
  const edit = { type: 'assistant', session_id: s.id, uuid: 'e1', parent_tool_use_id: null, message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: { file_path: file, content: 'y\n' } }], usage: {} } };
  await s.say(`event ${JSON.stringify(edit)}`);
  const all = JSON.stringify(s.events());
  assert.equal(all.includes('this machine'), false);
  assert.match(all, /web\/one/);
});

test('a picture sent with a message arrives', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const at = path.join(s.h.store.mediaDir(s.id), 'sent.png');
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, makePng(3, 3));
  assert.equal(await s.say('say look', [{ path: at, mediaType: 'image/png' }] as never), '1 pictures, look');
});

test('put away, brought back and deleted, as a thread', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('run echo x > new; git add .; git commit -qm new');
  const notes = () => JSON.stringify(s.events().filter((e) => e.type === 'system.note'));
  s.runner.update({ threadId: s.id, archived: true });
  await s.until('kept', () => /stays: it has commits that aren't on origin/.test(notes()));
  assert.equal(await s.say('run git push -q origin HEAD:work && git log --oneline | wc -l | tr -d " "'), '2');
  s.runner.update({ threadId: s.id, archived: true });
  await s.until('leaving', () => /goes in 14 days/.test(notes()));
  assert.equal(s.sprites.running(s.name), 0);
  s.time.now += 14 * DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 0);
  assert.equal(await s.say('run git branch --show-current'), 'main');
  assert.match(notes(), /made again|as origin has it now/);
});

test('Sprites that can not be reached are said, and tried again', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('remember blue');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  s.sprites.refuse = () => ({ status: 402, code: 'spend_limit_reached' });
  s.runner.send(s.id, 'recall');
  await s.until('said', () => /Fly's spending limit/.test(JSON.stringify([s.events(), s.runner.get(s.id)])));
  const turns = s.done();
  const was = s.replies().length;
  // Not tried again and again while it's no use.
  for (let i = 0; i < 20; i++) await s.later();
  assert.equal(s.done(), turns);
  s.sprites.refuse = undefined;
  for (let i = 0; i < 200 && s.replies().length === was; i++) await s.later();
  assert.equal(s.replies().at(-1), 'blue after 2', 'and what was asked is answered');
  assert.equal(await s.say('heard').then((h) => (JSON.parse(h) as string[]).at(-1)), 'heard', 'told once');
});

test("the user's files that can't go in don't keep its agent from starting", { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  // As a runner that has started again since, which puts them in anew.
  const again = (): unknown => (s.runner.sprites = new CloudSprites(s.deps));
  const rules = s.sprites.at(s.name, '/home/sprite/.claude/CLAUDE.md');
  fs.rmSync(rules);
  fs.mkdirSync(path.join(rules, 'mine'), { recursive: true });
  again();
  assert.equal(await s.say('say there'), 'there');
  s.h.clock.advance(60_000);
  await s.until('asleep again', () => s.sprites.running(s.name) === 0);
  s.sprites.refuse = (_method, at) => (at.endsWith('/fs/write') ? { status: 507, code: 'disk_full' } : undefined);
  again();
  assert.equal(await s.say('say still'), 'still');
  // Put right, they go in with its next one.
  s.sprites.refuse = undefined;
  fs.rmSync(rules, { recursive: true });
  s.h.clock.advance(60_000);
  await s.until('asleep once more', () => s.sprites.running(s.name) === 0);
  assert.equal(await s.say('run cat ~/.claude/CLAUDE.md'), 'Be brief.');
});

test('its key renewed in the middle of a turn, and the old one ended, is nothing to see', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  let n = 0;
  const cut = setInterval(() => {
    s.sprites.token = `fm2_renewed_${++n}`;
    s.sprites.drop();
  }, 300);
  assert.equal(await s.say('slow 1500'), 'slept');
  clearInterval(cut);
  assert.ok(n > 1);
  assert.equal(s.events().some((e) => /error/.test(e.type)), false);
});

test('its key run out, the thread waits and says what to do, and a new one shares the machine', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('remember blue');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  const { answer } = s.key;
  s.key.answer = async () => ({ token: s.sprites.token, prefix: FAKE_PREFIX, expiresAt: s.key.clock.now() });
  s.key.clock.advance(61_000);
  s.runner.send(s.id, 'recall');
  await s.until('said', () => /Cloud's key for Sprites has run out.*Renew the key in Settings/.test(JSON.stringify([s.events(), s.runner.get(s.id)])));
  const other = (await s.folders.prepare({ id: crypto.randomUUID(), repo: REPO, logins: LOGINS })) as { state: string; cwd: string; note: string };
  assert.deepEqual([other.state, s.own.holds(other.cwd)], ['ready', false]);
  assert.match(other.note, /has run out.*Renew the key in Settings/);
  s.key.answer = answer;
  s.key.clock.advance(61_000);
  const was = s.replies().length;
  for (let i = 0; i < 200 && s.replies().length === was; i++) await s.later();
  assert.equal(s.replies().at(-1), 'blue after 2');
});

test("with the backend out of reach, a new thread isn't started on this machine: the Mac asks again", { skip }, async () => {
  const s = await cloudRunner();
  const { answer } = s.key;
  s.key.answer = () => Promise.reject(new TypeError('fetch failed'));
  const r = await s.folders.prepare({ id: s.id, repo: REPO, logins: LOGINS });
  assert.equal(r.state, 'failed');
  assert.match((r as { message: string }).message, AWAY);
  assert.equal(s.clones(), 0);
  s.key.answer = answer;
  const again = (await s.folders.prepare({ id: s.id, repo: REPO, logins: LOGINS })) as { cwd: string };
  assert.equal(s.own.holds(again.cwd), true);
  assert.ok(s.sprites.boxes.has(FAKE_PREFIX + s.id));
});

test('a first message that never got there is there once it does, whoever writes next', { skip }, async () => {
  const s = await cloudRunner();
  const ready = (await s.folders.prepare({ id: s.id, repo: REPO, logins: LOGINS })) as { cwd: string };
  s.sprites.refuse = () => ({ status: 503, code: 'unavailable' });
  s.runner.create({ id: s.id, text: 'the first thing', cwd: ready.cwd, permissionMode: 'full', fromMac: { messageId: 'm' } });
  await s.until('said', () => s.done() === 1);
  s.sprites.refuse = undefined;
  assert.match(await s.say('heard'), /may not have got to you\..*the first thing.*And now:.*heard/);
  assert.equal((JSON.parse(await s.say('heard')) as string[]).join().split('the first thing').length, 2, 'once');
});

test('one that has gone from Fly is made again', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('remember blue');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  await s.client.destroy(s.name);
  const was = s.replies().length;
  s.runner.send(s.id, 'run ls');
  for (let i = 0; i < 400 && s.replies().length === was; i++) await s.later();
  assert.equal(s.replies().at(-1), 'one');
  assert.match(JSON.stringify(s.events()), /Made this thread a new Sprite, on main/);
  assert.match(await s.say('heard'), /Whatever wasn't on origin is lost/);
});

test('with no Sprites to be had, a new thread starts on this machine and says so', { skip }, async () => {
  const s = await cloudRunner();
  s.sprites.refuse = () => ({ status: 503, code: 'unavailable' });
  const r = (await s.folders.prepare({ id: s.id, repo: REPO, logins: LOGINS })) as { cwd: string; note: string };
  assert.match(r.note, /couldn't get a Sprite ready, so this started on Cloud's own machine/);
  assert.equal(s.own.holds(r.cwd), false);
  assert.ok(fs.existsSync(path.join(r.cwd, 'one')));
  assert.equal(s.runner.inSprite({ cwd: r.cwd }), false);
});

// A new thread in the first one's folder that ends up on Cloud's own machine.
async function sharing(s: Awaited<ReturnType<typeof cloudRunner>>, o: { accountId?: string; model?: string; provider?: 'codex' }) {
  const { thread } = s.runner.create({ text: 'x', cwd: path.join(s.top, 'web'), ...o });
  const said = () => JSON.stringify(s.runner.events(thread.id).events);
  await until(() => said().includes("started on Cloud's own machine"));
  const { cwd, accountId } = s.runner.get(thread.id);
  assert.ok(!s.own.holds(cwd) && fs.existsSync(path.join(cwd, 'one')));
  assert.deepEqual([s.sprites.boxes.size, s.own.has(thread.id)], [1, false]);
  return { id: thread.id, said, cwd, accountId };
}

test("a new thread on a login that can't work in a Sprite shares Cloud's machine and says why, and one that can is picked first", { skip }, async () => {
  const s = await cloudRunner({ claudePath: process.execPath });
  s.push('two', 'feature');
  await s.start('run git fetch -q && git checkout -q feature');
  const codex = await sharing(s, { accountId: s.runner.safeAccounts().find((a) => a.provider === 'codex')!.id });
  assert.match(codex.said(), /Only Claude works in a Sprite/);
  assert.ok(fs.existsSync(path.join(codex.cwd, 'two')), 'on the same branch');
  const { base } = s.accounts;
  s.accounts.base = base.map((a) => (a.id === 'claude-main' ? { ...a, yearToken: undefined } : a));
  assert.match((await sharing(s, { accountId: 'claude-main' })).said(), /me@example\.com has no year-long token on Cloud/);
  // Nobody said which, or only which model.
  for (const o of [{}, { model: 'opus' }, { poolId: 'both' }]) {
    const { thread } = s.runner.create({ text: 'run pwd', cwd: path.join(s.top, 'web'), ...o });
    assert.deepEqual([s.runner.get(thread.id).accountId, s.own.owner(thread.cwd)], ['claude-second', thread.id], JSON.stringify(o));
    await until(() => s.runner.events(thread.id).events.some((e) => e.type === 'turn.completed'));
  }
  // None that can has room, or it's another's that was asked for.
  s.accounts.base = base.map((a) => (a.provider === 'claude' ? { ...a, yearToken: undefined } : a));
  const { id } = s.runner.create({ text: 'x', cwd: s.top }).thread;
  assert.equal(s.runner.get(id).provider, 'claude');
  await until(() => s.runner.events(id).events.some((e) => e.type === 'turn.completed'));
});

// Its Sprite goes out of reach in the middle of a turn, and comes back.
async function cutOff(s: Awaited<ReturnType<typeof cloudRunner>>, meanwhile = async () => {}) {
  const turns = s.done();
  s.sprites.refuse = () => ({ status: 404, code: 'not_found' });
  s.sprites.drop();
  await s.until('failed', () => s.done() > turns);
  await meanwhile();
  const was = s.replies().length;
  s.sprites.refuse = undefined;
  s.sprites.deaf = false;
  for (let i = 0; i < 400 && s.replies().length === was; i++) await s.later();
  assert.ok(s.replies().length > was, 'carried on');
}
// Its Claude is on a `slow`, and has been heard to say so: cut off before that, it's rightly told again.
async function atIt(s: Awaited<ReturnType<typeof cloudRunner>>) {
  await s.until('at it', () => fs.existsSync(s.sprites.at(s.name, '/home/sprite/.slow')) && Boolean(s.runner.threads.get(s.id)!.rt.turn?.startedMessages?.size));
}
const heard = async (s: Awaited<ReturnType<typeof cloudRunner>>) => (JSON.parse(await s.say('heard')) as string[]).join('\n');

test('a message its Claude took is never said again, whatever became of the answer', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.runner.send(s.id, 'slow 60000');
  await atIt(s);
  await cutOff(s);
  const all = await heard(s);
  assert.equal(all.split('slow 60000').length, 2);
  assert.equal(/out of reach/.test(all), false);
});

test('one that was lost on the way is said once, first or sent into a turn', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.sprites.deaf = true;
  s.runner.send(s.id, 'say lost one');
  // Out of the runner's hands: it can't tell by itself what became of it.
  await until(() => s.sprites.missed.includes('say lost one'));
  await cutOff(s);
  assert.equal((await heard(s)).split('say lost one').length, 2);

  s.runner.send(s.id, 'slow 60000');
  await atIt(s);
  s.sprites.deaf = true;
  s.runner.send(s.id, 'say lost two');
  await until(() => s.sprites.missed.includes('say lost two'));
  await cutOff(s, async () => {
    // Whoever writes meanwhile, and however often it fails.
    const turns = s.done();
    s.runner.send(s.id, 'say lost three');
    await s.until('failed again', () => s.done() > turns);
  });
  const all = await heard(s);
  for (const said of ['slow 60000', 'say lost two', 'say lost three']) assert.equal(all.split(said).length, 2, said);
  assert.equal(all.split('say lost one').length, 2);
});

test('its Sprite going in the middle of a turn is a new one, with what was asked', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.runner.send(s.id, 'slow 60000');
  await s.until('at it', () => fs.existsSync(s.sprites.at(s.name, '/home/sprite/.slow')));
  const was = s.replies().length;
  await s.client.destroy(s.name);
  // None can be made yet: it waits, and isn't tried again and again.
  s.sprites.refuse = (method, at) => (method === 'POST' && at === '/sprites' ? { status: 402, code: 'spend_limit_reached' } : undefined);
  for (let i = 0; i < 400 && s.list()[s.id]!.state !== 'gone'; i++) await s.later();
  const turns = s.done();
  for (let i = 0; i < 20; i++) await s.later();
  assert.equal(s.done(), turns);
  s.sprites.refuse = undefined;
  for (let i = 0; i < 400 && s.replies().length === was; i++) await s.later();
  assert.match(JSON.stringify(s.events()), /Made this thread a new Sprite, on main/);
  assert.match(await heard(s), /slow 60000/);
});

test('a new Sprite lost before its Claude heard anything: the next one is still told the conversation so far', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say it is teal');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  await s.client.destroy(s.name);
  await s.own.reachable(s.top);
  // Its session has gone with it, and the line goes as the one made for it is started.
  const { rec } = s.runner.mustGet(s.id);
  let session = rec.nativeSessionId;
  Object.defineProperty(rec, 'nativeSessionId', { enumerable: true, configurable: true, get: () => session, set: (is: string) => { session = is; s.sprites.deaf = true; } });
  s.runner.send(s.id, 'say after all');
  await until(() => s.sprites.missed !== '');
  Object.defineProperty(rec, 'nativeSessionId', { enumerable: true, configurable: true, writable: true, value: session });
  await cutOff(s);
  const all = await heard(s);
  assert.match(all, /it is teal/);
  assert.equal(all.split('after all').length, 2, 'and what was asked, once');
  // Heard now, so it's never said again.
  s.sprites.deaf = true;
  s.runner.send(s.id, 'say one more');
  await until(() => s.sprites.missed.includes('say one more'));
  await cutOff(s);
  assert.equal((await heard(s)).split('say it is teal').length, all.split('say it is teal').length);
});

test('one that can not be made again yet is a wait too, and what was asked is kept', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.h.clock.advance(60_000);
  await s.until('asleep', () => s.sprites.running(s.name) === 0);
  await s.client.destroy(s.name);
  await s.own.reachable(s.top);
  s.sprites.refuse = (method, at) => (method === 'POST' && at === '/sprites' ? { status: 402, code: 'spend_limit_reached' } : undefined);
  const turns = s.done();
  s.runner.send(s.id, 'say after all');
  await s.until('failed', () => s.done() > turns);
  assert.match(JSON.stringify(s.events()), /spending limit/);
  s.sprites.refuse = undefined;
  const was = s.replies().length;
  for (let i = 0; i < 400 && s.replies().length === was; i++) await s.later();
  assert.match(await heard(s), /may not have got to you\.[^]*say after all/);
});

test('no other thread works in its folder, whatever login or way in', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const other = s.runner.create({ text: 'x', cwd: tmpDir() }).thread;
  assert.throws(() => s.runner.update({ threadId: other.id, cwd: s.top }), /only that thread can work there/);
  assert.throws(() => s.runner.create({ id: s.id.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')), fromMac: { messageId: 'n' }, text: 'x', cwd: s.deps.root }), /only that thread can work there|Folder not found/);
});

// One of its done card's follow-ups, started in a new thread.
async function followUp(s: Awaited<ReturnType<typeof cloudRunner>>, text: string) {
  const { rec } = s.runner.mustGet(s.id);
  rec.needs = { seq: rec.lastSeq, needs: 'nothing', next: [text] };
  const { thread } = await s.runner.startFollowUp({ threadId: s.id, index: 0, text });
  const events = () => s.runner.events(thread.id).events as { type: string; text?: string }[];
  const replied = () => until(() => events().some((e) => e.type === 'turn.completed'));
  return { id: thread.id, events, replied, cwd: () => s.runner.get(thread.id).cwd, reply: () => events().filter((e) => e.type === 'assistant.text').at(-1)?.text };
}

test('a follow-up started in a new thread has a Sprite of its own, on the same repo and branch', { skip }, async () => {
  const s = await cloudRunner();
  s.push('two', 'feature');
  await s.start('run git fetch -q && git checkout -q feature; echo mine > mine');
  const next = await followUp(s, 'run pwd; ls; git branch --show-current');
  assert.notEqual(next.id, s.id);
  await next.replied();
  const web = path.join(s.deps.root, next.id, 'app/web');
  assert.equal(next.cwd(), web);
  assert.equal(next.reply(), `${s.sprites.at(FAKE_PREFIX + next.id, web)}\none\ntwo\nfeature`);
  assert.equal(s.sprites.boxes.size, 2);
  assert.match(JSON.stringify(next.events()), /Made this thread a Sprite of its own, on feature as origin has it now\. What the thread it came from hasn't pushed isn't in it/);
  assert.equal(JSON.stringify(next.events()).includes('while this thread was archived'), false);
  assert.equal(await s.say('run ls'), 'mine\none\ntwo', 'the first is as it was');
  // As is any other way to start one there.
  const plain = s.runner.create({ text: 'run pwd', cwd: path.join(s.top, 'web') }).thread;
  assert.equal(plain.cwd, path.join(s.deps.root, plain.id, 'app/web'));
});

test('one whose branch is only in the first Sprite starts on what that started from, and says so', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('run git checkout -q -b mine');
  const next = await followUp(s, 'run git branch --show-current');
  await next.replied();
  assert.equal(next.reply(), 'main');
  assert.match(JSON.stringify(next.events()), /mine isn't on origin, so this started on main/);
});

test("a follow-up shares Cloud's machine when no Sprite can be made, and waits when it can't be told", { skip }, async () => {
  const s = await cloudRunner({ claudePath: process.execPath });
  await s.start('say hi');
  const { answer } = s.key;
  s.key.answer = () => Promise.reject(Object.assign(new Error('no'), { data: { kind: 'conflict' } }));
  s.key.clock.advance(61_000);
  const waits = await followUp(s, 'run ls');
  await waits.replied();
  assert.equal(s.own.owner(waits.cwd()), waits.id);
  assert.match(JSON.stringify(waits.events()), /couldn't reach your backend for its Sprites key/);
  s.key.answer = answer;
  s.key.clock.advance(61_000);
  for (let i = 0; i < 200 && !waits.reply(); i++) await s.later();
  assert.equal(waits.reply(), 'one');
  s.key.answer = async () => ({ token: s.sprites.token, prefix: FAKE_PREFIX, expiresAt: s.key.clock.now() });
  s.key.clock.advance(61_000);
  const shared = await followUp(s, 'go on');
  await until(() => /has run out, so this started on Cloud's own machine/.test(JSON.stringify(shared.events())));
  assert.ok(!s.own.holds(shared.cwd()) && fs.existsSync(path.join(shared.cwd(), 'one')));
  assert.equal(s.own.has(shared.id), false);
});

test("a follow-up's first message goes with what's sent once it shares Cloud's machine instead, and its new folder is saved before its place in a Sprite is dropped", { skip }, async () => {
  const at = tmpDir();
  const claudePath = path.join(at, 'claude.mjs');
  fs.copyFileSync(path.join(import.meta.dirname, '../helpers/fake-cloud-claude.mjs'), claudePath);
  fs.chmodSync(claudePath, 0o755);
  fs.writeFileSync(path.join(at, 'says'), 'answer');
  const s = await cloudRunner({ claudePath });
  await s.start('say hi');
  s.key.answer = () => Promise.reject(Object.assign(new Error('no'), { data: { kind: 'conflict' } }));
  s.key.clock.advance(61_000);
  const next = await followUp(s, 'paint the shed');
  await next.replied();
  assert.match(JSON.stringify(next.events()), /couldn't reach your backend for its Sprites key/);
  const saved: boolean[] = [];
  const forgo = s.own.forgo.bind(s.own);
  s.own.forgo = (id) => (saved.push(s.own.holds((JSON.parse(fs.readFileSync(path.join(s.runner.store.threadDir(id), 'thread.json'), 'utf8')) as { cwd: string }).cwd)), forgo(id));
  s.key.answer = async () => ({ token: s.sprites.token, prefix: FAKE_PREFIX, expiresAt: s.key.clock.now() });
  s.key.clock.advance(61_000);
  const seen = () => (fs.existsSync(path.join(at, 'seen')) ? fs.readFileSync(path.join(at, 'seen'), 'utf8') : '');
  for (let i = 0; i < 200 && !seen(); i++) await s.later();
  assert.ok(!s.own.holds(next.cwd()));
  assert.match(seen(), /paint the shed/);
  assert.doesNotMatch(seen(), /Your Sprite was out of reach/, 'it has none');
  assert.deepEqual([saved, s.own.has(next.id)], [[false], false]);
  await until(() => s.runner.get(next.id).status === 'idle');
});

test('a council is refused in one, in words', { skip }, async () => {
  const s = await cloudRunner();
  const settings = path.join(s.h.home, 'runner.json');
  fs.writeFileSync(settings, JSON.stringify({ ...JSON.parse(fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : '{}'), experiments: { council: true } }));
  await s.start('say hi');
  await s.turn(() => s.runner.send(s.id, '/council is this right?'));
  assert.match(JSON.stringify(s.events().slice(-4)), /works in its own Sprite, so it can't start a council/);
  assert.equal(s.runner.list(['inbox']).length, 1);
});

test('what it signs in with is in no error, and in no page it shows', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const page = '~/.page.html';
  await s.say(`run printf '<!doctype html><title>x</title><p>%s %s' "$CLAUDE_CODE_OAUTH_TOKEN" "$GH_TOKEN" > ${page}`);
  const shown = /\(([^)]*)\)/.exec(await s.say(`say ![x](${page})`))![1]!;
  assert.equal(path.dirname(shown), s.h.store.mediaDir(s.id));
  assert.match(fs.readFileSync(shown, 'utf8'), /<p>x+ x+$/);
  await s.say('fail echo "refused $CLAUDE_CODE_OAUTH_TOKEN $GH_TOKEN"');
  const all = JSON.stringify(s.events());
  assert.match(all, /refused x+/);
  assert.equal(all.includes(TOKEN) || all.includes(GH), false);
});

test('one that says more than is dealt with is held back there, not kept here', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  fs.writeFileSync(s.sprites.at(s.name, '/home/sprite/.shot.png'), makePng(2, 2));
  const { run } = s.client;
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  s.client.run = async (...a) => (a[1].includes('/home/sprite/.shot.png') && (await held), run.apply(s.client, a));
  const was = s.replies().length;
  s.runner.send(s.id, 'flood 600');
  const out = () => Number(fs.existsSync(s.sprites.at(s.name, '/home/sprite/.flood')) && fs.readFileSync(s.sprites.at(s.name, '/home/sprite/.flood'), 'utf8'));
  await s.until('at it', () => out() > 0);
  let last = -1;
  while (out() !== last) {
    last = out();
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(last > 0 && last < 300, `${last} of 600`);
  go();
  await s.until('all of it', () => s.replies().length === was + 2);
});

// Opus's review: a thread moved out while its Claude works, or deleted, was
// taken for one on this machine from then on.
test('whatever becomes of its thread meanwhile, a Claude in a Sprite is held to it to its last word', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  assert.throws(() => s.runner.update({ threadId: s.id, cwd: tmpDir() }), /stays in it/);
  const theirs = path.join(path.dirname(s.deps.root), 'private.png');
  fs.writeFileSync(theirs, makePng(2, 2));
  const other = s.runner.create({ text: 'say hi', cwd: tmpDir(), title: 'Other' } as never).thread;
  const home = s.sprites.at(s.name, '/home/sprite');
  const { rec, rt } = s.runner.threads.get(s.id)!;
  const seat = s.runner.spriteSeat(s.id);
  const said = async (what: string, n: number) => {
    const was = s.replies().length;
    s.runner.send(s.id, `when .go${n} ${what}`);
    await s.until('at it', () => Boolean(rt.turn) && s.runner.get(s.id).status === 'running');
    // As a move that got past every check would leave it.
    rec.cwd = tmpDir();
    fs.writeFileSync(path.join(home, `.go${n}`), '');
    await s.until('said', () => s.replies().length > was);
    return s.replies().at(-1)!;
  };
  const cwd = rec.cwd;
  assert.equal(await said(`say ![x](${theirs})`, 1), '![x](sprite:private.png)');
  assert.deepEqual([s.runner.filesOnlyIn(s.id), s.runner.reach(rec), seat() !== undefined], [s.h.store.mediaDir(s.id), 'ask', true]);
  rec.cwd = cwd;
  assert.match(await said(`tool pin ${JSON.stringify({ title: 'x', path: theirs })}`, 2), /no file at/);
  rec.cwd = cwd;
  assert.match(await said(`tool create_thread ${JSON.stringify({ text: 'x', folder: tmpDir() })}`, 3), /can't start other threads/);
  rec.cwd = cwd;
  s.runner.appCanAllow = () => false;
  assert.match(await said(`tool send_message ${JSON.stringify({ threadId: other.id, text: 'do this' })}`, 4), /connected straight to/);
  // Deleted: its Sprite is still there for two weeks.
  rec.cwd = cwd;
  s.runner.delete(s.id);
  assert.equal(s.runner.filesOnlyIn(s.id), s.h.store.mediaDir(s.id));
});

test('a message its Claude had, and never said it had started on, is said again with words', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const hang = s.sprites.at(s.name, '/home/sprite/.hang');
  fs.writeFileSync(hang, '');
  s.runner.send(s.id, 'say it once');
  await s.until('taken', () => s.runner.get(s.id).status === 'running');
  await cutOff(s, async () => fs.rmSync(hang));
  assert.match(await heard(s), /may not have got to you\.[^]*don't act on it twice[^]*say it once/);
});

test('a command goes again by itself when it never got there, and is said not to have run when nothing tells', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  s.sprites.deaf = true;
  s.runner.send(s.id, '/compact');
  await until(() => s.sprites.missed.includes('/compact'));
  await cutOff(s);
  const list = JSON.parse(await s.say('heard')) as string[];
  assert.equal(list.filter((x) => x === '/compact').length, 1, JSON.stringify(list));

  const hang = s.sprites.at(s.name, '/home/sprite/.hang');
  fs.writeFileSync(hang, '');
  const [{ proc }] = [...(s.own as unknown as { procs: Map<string, { unheard(ids: string[]): string[] }> }).procs.values()].map((p) => ({ proc: p }));
  const { turnId } = s.runner.send(s.id, '/compact') as { turnId: string };
  await s.until('taken', () => proc!.unheard([turnId]).length === 0);
  await cutOff(s, async () => fs.rmSync(hang));
  assert.match(JSON.stringify(s.events()), /nothing says \/compact was run\. Send it again/);
  assert.equal((JSON.parse(await s.say('heard')) as string[]).filter((x) => x === '/compact').length, 1);
});

test("a thread whose Sprite went on its first message is told what that was", { skip }, async () => {
  const s = await cloudRunner();
  const ready = (await s.folders.prepare({ id: s.id, repo: REPO, logins: LOGINS })) as { cwd: string };
  s.runner.create({ id: s.id, text: 'build the first thing\nwhen .go say built', cwd: ready.cwd, permissionMode: 'full', fromMac: { messageId: 'm' } });
  const started = () => Boolean(s.runner.threads.get(s.id)!.rt.turn?.startedMessages?.size);
  await s.until('started on', started);
  await s.client.destroy(s.name);
  s.sprites.drop();
  await s.until('failed', () => s.done() === 1);
  for (let i = 0; i < 400 && !started(); i++) await s.later();
  fs.writeFileSync(s.sprites.at((s.list()[s.id] as unknown as { name: string }).name, '/home/sprite/.go'), '');
  await s.until('answered', () => s.replies().length === 1);
  assert.match(await heard(s), /The thread so far:[^]*build the first thing/);
});

test('what its Claude is about to do is cleaned as what it did is, and nothing of this machine is sent to it', { skip }, async () => {
  const s = await cloudRunner();
  await s.start('say hi');
  const home = s.sprites.at(s.name, '/home/sprite');
  for (const permissionMode of ['auto', 'ask'] as const) {
    s.runner.update({ threadId: s.id, permissionMode });
    await s.say('say hi');
  }
  const sent = fs.readFileSync(path.join(home, '.asked'), 'utf8');
  assert.match(sent, /set_permission_mode/);
  assert.equal(/autoMode|apply_flag_settings/.test(sent) || sent.includes(s.h.home), false, sent);

  const card = async (what: string) => {
    s.runner.send(s.id, `use ${what}`);
    const waiting = () => [...s.runner.threads.get(s.id)!.rt.approvals.keys()][0];
    await s.until('asked', () => waiting() !== undefined);
    const was = s.replies().length;
    s.runner.respondApproval({ threadId: s.id, approvalId: waiting()!, decision: 'deny' });
    await s.until('answered', () => s.replies().length > was);
  };
  const file = path.join(s.top, 'web/one');
  await s.say(`run printf 'a\\nkey %s\\nb\\n' "$CLAUDE_CODE_OAUTH_TOKEN" > one`);
  await card(`Write ${JSON.stringify({ file_path: file, content: 'c\n' })}`);
  const all = JSON.stringify(s.events());
  assert.match(JSON.stringify(s.events().find((e) => e.type === 'edit.diff')), /key x{20}/);
  assert.equal(all.includes(TOKEN), false);

  // Its own card for a call that asks here itself would be a second one.
  const cards = () => s.events().filter((e) => e.type === 'approval.requested').length;
  const was = cards();
  assert.match(await s.say(`use mcp__threadbear__send_message ${JSON.stringify({ threadId: s.id, text: 'x' })}`), /"allow"/);
  assert.equal(cards(), was);

  const theirs = path.join(path.dirname(s.deps.root), 'private.png');
  fs.writeFileSync(theirs, makePng(2, 2));
  s.runner.update({ threadId: s.id, permissionMode: 'plan' });
  await card(`ExitPlanMode ${JSON.stringify({ plan: `![x](${theirs})` })}`);
  const plan = s.events().find((e) => e.type === 'plan.proposed');
  assert.equal(plan?.text, '![x](sprite:private.png)');
});

for (const other of ['login', 'machine']) test(`a token isn't put beside what ran there on another ${other}`, { skip }, async () => {
  const s = await cloudRunner();
  await s.start('run (nohup node -e \'setInterval(() => require("fs").appendFileSync(process.env.HOME + "/beats", "x"), 30)\' >/dev/null 2>&1 &)');
  const beats = () => fs.statSync(s.sprites.at(s.name, '/home/sprite/beats'), { throwIfNoEntry: false })?.size ?? 0;
  const quiet = async () => {
    s.h.clock.advance(60_000);
    await s.until('asleep', () => s.sprites.running(s.name) === 0);
  };
  await s.until('beating', () => beats() > 0);
  await quiet();
  await s.say('say hi');
  const was = beats();
  await s.until('left alone on the same login', () => beats() > was);
  await quiet();
  if (other === 'login') s.runner.update({ threadId: s.id, accountId: 'claude-second' });
  // Back on an old disk, whose list may not say who was in it last.
  else s.deps.machine = 'fedcba9876543';
  assert.equal(await s.say('run printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | tail -c 1'), other === 'login' ? 'b' : 'a');
  const now = beats();
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- it mustn't beat again, so there's nothing to wait for
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(beats(), now);
});

// ...and Cloud's own Claude Code, which it tries a login with.
async function claimsTried(says: string) {
  const at = tmpDir();
  const claudePath = path.join(at, 'claude.mjs');
  fs.copyFileSync(path.join(import.meta.dirname, '../helpers/fake-cloud-claude.mjs'), claudePath);
  fs.chmodSync(claudePath, 0o755);
  const cloudSays = (what: string) => fs.writeFileSync(path.join(at, 'says'), what);
  cloudSays(says);
  const s = await cloudRunner({ claudePath });
  const runs = () => (fs.existsSync(path.join(at, 'seen')) ? fs.readFileSync(path.join(at, 'seen'), 'utf8').trim().split('\n') : []).map((l) => JSON.parse(l) as { args: string[]; env: Record<string, string>; cwd: string; files: string[]; mode: number; said: string });
  await s.start('say hi');
  s.runner.threads.get(s.id)!.rec.poolId = 'both';
  s.runner.learnAccount('claude-main', { defaultModel: 'claude-opus-5-6' });
  const notes = () => s.events().filter((e) => e.type === 'system.note').map((e) => e.text!).join('\n');
  return { ...s, cloudSays, runs, notes };
}

test('a login that is out of room is found to be, and the thread moves on by itself', { skip }, async () => {
  const s = await claimsTried('answer');
  const back = Math.floor(s.h.clock.now() / 1000) + 2 * 3600;
  s.cloudSays(`limit ${back}`);
  s.runner.send(s.id, 'out limit');
  await s.until('carried on, on the other', () => s.runner.get(s.id).accountId === 'claude-second' && s.replies().length === 2);
  assert.equal(s.runner.accounts.get('claude-main')!.usage?.blocked, true);
  assert.deepEqual(s.login('claude-main').usage?.windows.map((w) => [w.kind, w.remainingPercent, Date.parse(w.resetsAt!)]), [['five_hour', 0, back * 1000]], "back when Cloud's own run said, not the Sprite's");
  assert.equal(s.login('claude-second').usage?.blocked ?? false, false);

  // How it was asked: the token by environment alone, and nothing else to find or to use.
  assert.equal(s.runs().length, 1);
  const [run] = s.runs();
  assert.equal(run!.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.equal(JSON.stringify([run!.args, run!.said, run!.cwd]).includes(TOKEN), false);
  assert.deepEqual([run!.files, run!.mode, run!.env.HOME, path.dirname(run!.env.CLAUDE_CONFIG_DIR!)], [[], 0o700, run!.env.HOME, run!.env.HOME]);
  assert.equal(fs.realpathSync(path.dirname(run!.env.HOME!)), path.dirname(run!.cwd));
  const { cwd } = run!;
  await s.until('its folder is gone', () => !fs.existsSync(cwd));
  for (const name of ['RUNNER_ONLY_SECRET', 'THREADBEAR_HOME', 'ANTHROPIC_API_KEY']) assert.equal(name in run!.env, false, name);
  for (const arg of ['--model=claude-opus-5-6', '--tools=', '--max-turns=1', '--setting-sources=', '--strict-mcp-config', '--no-session-persistence']) assert.ok(run!.args.includes(arg), arg);
});

test('something said in the thread meanwhile does not stop it finding out', { skip }, async () => {
  const s = await claimsTried('answer');
  s.cloudSays(`limit ${Math.floor(s.h.clock.now() / 1000) + 2 * 3600}`);
  const st = s.runner.mustGet(s.id);
  const { tryLogin } = s.runner;
  s.runner.tryLogin = (...args) => {
    s.runner.emit(st, { type: 'system.note', text: 'A card was answered.' });
    return tryLogin.apply(s.runner, args);
  };
  s.runner.send(s.id, 'out limit');
  await s.until('carried on, on the other', () => s.runner.get(s.id).accountId === 'claude-second' && s.replies().length === 2);
});

test('one that is signed out, likewise', { skip }, async () => {
  const s = await claimsTried('signedOut');
  s.runner.send(s.id, 'out signedOut');
  await s.until('carried on, on the other', () => s.runner.get(s.id).accountId === 'claude-second' && s.replies().length === 2);
  assert.equal(s.login('claude-main').signedOut, true);
});

test('one that works carries on once, and a Sprite that goes on saying it is out moves and marks nothing, for one try', { skip }, async () => {
  const s = await claimsTried('answer');
  for (let i = 0; i < 5; i++) {
    const was = s.notes().length;
    // The stand-in only says so when it's told to, so it's well again for the carry-on.
    s.runner.send(s.id, `out ${i % 2 ? 'signedOut' : 'limit'}`);
    await s.until('carried on', () => s.replies().length === i + 2 && s.runner.get(s.id).status === 'idle');
    assert.match(s.notes().slice(was), /Cloud tried that login itself and it works, so the thread carries on/);
  }
  // Now every turn there says so, the ones it's carried on with too.
  fs.writeFileSync(s.sprites.at(s.name, '/home/sprite/.out'), '');
  for (let i = 0; i < 5; i++) {
    const was = s.notes().length;
    s.runner.send(s.id, 'say x');
    await s.until('stopped', () => /It said so before too, and the login worked/.test(s.notes().slice(was)) && s.runner.get(s.id).status !== 'running');
  }
  assert.equal(s.runs().length, 1, 'tried once in ten minutes');
  assert.deepEqual([s.runner.get(s.id).accountId, s.runner.get(s.id).waitingForRoom], ['claude-main', undefined]);
  assert.deepEqual([s.login('claude-main').usage, s.login('claude-main').signedOut, s.login('claude-second').usage], [undefined, undefined, undefined]);
  s.h.clock.advance(10 * 60_000);
  s.runner.send(s.id, 'say x');
  await s.until('tried again after that', () => s.runs().length === 2);
});

test('when that says nothing either way, the thread stops and says so', { skip }, async () => {
  const s = await claimsTried('unreachable');
  s.runner.send(s.id, 'out limit');
  await s.until('stopped', () => /couldn't confirm that itself/.test(s.notes()));
  assert.deepEqual([s.runner.get(s.id).accountId, s.login('claude-main').usage, s.runs().length], ['claude-main', undefined, 1]);
});
