// A Sprite of its own for each Cloud thread (src/cloud-sprites.ts): made,
// found again, put away and removed, with real git and Threadbear's own
// scripts run in a pretend one (fake-sprites.ts), and a stand-in Claude.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FAKE_PREFIX } from '../helpers/fake-sprites.ts';
import { closeSprites, DAY, GH, git, makeCloud, REPO } from '../helpers/sprite-cloud.ts';
import { CloudSprites, type Restored } from '../../src/cloud-sprites.ts';
import { SpritesClient } from '../../src/sprites-api.ts';
import { SessionNetworkError } from '../../src/adapters/types.ts';
import { tmpDir } from '../helpers/tmp.ts';

const skip = process.platform === 'win32' ? 'a Sprite is Linux' : false;
after(closeSprites);

test('a thread gets a Sprite with its repo, and asked again it is the same one', { skip }, async () => {
  const s = await makeCloud();
  assert.deepEqual(await s.own.make(s.id, REPO), { top: s.top });
  assert.equal(git(s.there(), 'branch', '--show-current'), 'main');
  assert.equal(fs.existsSync(s.there('web/one')), true);
  assert.equal(git(s.there(), 'remote', 'get-url', '--no-push', 'origin').includes('me/app'), true);
  assert.equal(execFileSync('git', ['config', '--file', s.sprites.at(s.name, '/home/sprite/.gitconfig'), 'user.name'], { encoding: 'utf8' }).trim(), 'Octo');
  assert.deepEqual(fs.readdirSync(path.join(s.top, 'web')), [], 'only its place, here');
  assert.equal(fs.existsSync(s.sprites.at(s.name, '/home/sprite/.local/share/threadbear/claude-2.1.310')), true);
  assert.ok('no' in (await s.own.make(s.id, { ...REPO, origin: 'https://github.com/me/other' }))!, 'never made over for another repo');
  assert.equal(fs.existsSync(s.there('web/one')), true);
  const calls = s.sprites.calls.length;
  // As a runner that has started again would.
  assert.deepEqual(await new CloudSprites(s.deps).make(s.id, REPO), { top: s.top });
  assert.equal(s.sprites.calls.length, calls);
  assert.equal(s.own.holds(path.join(s.top, 'web')), true);
  assert.equal(s.own.holds(`${s.deps.root}-other`), false);
  assert.equal(s.own.busy(), false);
  // Not in an address, an argument, the checkout or its settings.
  assert.equal(s.sprites.seen.some((x) => x.includes(GH)), false);
  assert.equal(spawnSync('grep', ['-rlF', GH, path.dirname(s.sprites.at(s.name, '/home/sprite')), s.deps.file], { encoding: 'utf8' }).stdout, '');
});

test('a branch origin has not got, and an empty repo', { skip }, async () => {
  const s = await makeCloud();
  assert.match(((await s.own.make(s.id, { ...REPO, baseBranch: 'gone' })) as { note: string }).note, /^gone isn't on origin, so this started on main\.$/);
  const e = await makeCloud();
  fs.rmSync(e.bare, { recursive: true });
  fs.mkdirSync(e.bare);
  git(e.bare, 'init', '-q', '--bare', '-b', 'main');
  assert.match(((await e.own.make(e.id, REPO)) as { note: string }).note, /started with no files/);
});

test('with none to be had the thread starts on Cloud itself, and nothing is left behind', { skip }, async () => {
  const s = await makeCloud();
  s.sprites.refuse = (method, at) => (method === 'POST' && at === '/sprites' ? { status: 402, code: 'spend_limit_reached' } : undefined);
  assert.match(((await s.own.make(s.id, REPO)) as { no: string }).no, /started on Cloud's own machine/);
  assert.deepEqual(s.list(), {});
  // What's wrong is the account's: a new key wouldn't help.
  for (const [status, code, says] of [[403, 'spend_limit_reached', /spending limit/], [402, 'free_plan_limit', /as many Sprites/], [403, 'billing_required', /plan or billing/]] as const) {
    s.sprites.refuse = (method, at) => (method === 'POST' && at === '/sprites' ? { status, code } : undefined);
    const { no } = (await s.own.make(s.id, REPO)) as { no: string };
    assert.match(no, says);
    assert.doesNotMatch(no, /key/);
  }
  s.sprites.refuse = undefined;
  assert.match(((await s.own.make(s.id, { ...REPO, origin: 'https://github.com/me/secret' })) as { no: string }).no, /Cloud's own machine/);
  assert.equal(s.sprites.boxes.size, 0, 'one that came to nothing goes');
  const none = await makeCloud({ client: new SpritesClient({ access: async () => undefined, base: 'http://127.0.0.1:9' }) });
  assert.equal(await none.own.make(none.id, REPO), undefined);
  for (const origin of ['git@github.com:me/app.git', 'https://me:pw@github.com/me/app', 'file:///etc', '/tmp/x']) assert.equal(await s.own.make(s.id, { ...REPO, origin }), undefined, origin);
  assert.equal(await s.own.make('../../etc', REPO), undefined);
});

// Everything that could be lost with one, each in a Sprite made for it.
const KEEPS: [string, RegExp, (s: Awaited<ReturnType<typeof makeCloud>>) => void][] = [
  ['a changed file', /aren't committed/, (s) => fs.writeFileSync(s.there('web/one'), 'mine')],
  ['a new file', /aren't committed/, (s) => fs.writeFileSync(s.there('new'), 'mine')],
  ['a commit', /commits that aren't on origin/, (s) => (fs.writeFileSync(s.there('new'), 'mine'), git(s.there(), 'add', '.'), git(s.there(), 'commit', '-qm', 'mine'))],
  ['a commit on another branch', /commits that aren't on origin/, (s) => (git(s.there(), 'checkout', '-qb', 'side'), fs.writeFileSync(s.there('new'), 'mine'), git(s.there(), 'add', '.'), git(s.there(), 'commit', '-qm', 'mine'), git(s.there(), 'checkout', '-q', 'main'))],
  ['a commit said to be pushed', /commits that aren't on origin/, (s) => (fs.writeFileSync(s.there('new'), 'mine'), git(s.there(), 'add', '.'), git(s.there(), 'commit', '-qm', 'mine'), git(s.there(), 'update-ref', 'refs/remotes/origin/main', 'HEAD'))],
  ['a stash', /stashed/, (s) => (fs.writeFileSync(s.there('web/one'), 'mine'), git(s.there(), 'stash'))],
  ['a tag of its own', /a tag/, (s) => git(s.there(), 'tag', 'mine')],
  ['a change git was told to overlook', /overlook/, (s) => (git(s.there(), 'update-index', '--skip-worktree', 'web/one'), fs.writeFileSync(s.there('web/one'), 'mine'))],
  ['a worktree', /worktree/, (s) => git(s.there(), 'worktree', 'add', '-q', '-b', 'side', s.sprites.at(s.name, '/home/sprite/.wt'))],
  ['another repo', /another git repo/, (s) => (fs.mkdirSync(s.sprites.at(s.name, '/home/sprite/.config/deep'), { recursive: true }), git(s.sprites.at(s.name, '/home/sprite/.config/deep'), 'init', '-q'))],
  ['a bare one', /another git repo/, (s) => (fs.mkdirSync(s.sprites.at(s.name, '/home/sprite/.config/b'), { recursive: true }), git(s.sprites.at(s.name, '/home/sprite/.config/b'), 'init', '-q', '--bare'))],
  ['files in the home folder', /files beside it/, (s) => fs.writeFileSync(s.sprites.at(s.name, '/home/sprite/report.md'), 'mine')],
  ['files beside the checkout', /files beside it/, (s) => fs.writeFileSync(path.join(path.dirname(s.there()), 'report.md'), 'mine')],
  ['a checkout that is no repo now', /couldn't read/, (s) => fs.rmSync(s.there('.git'), { recursive: true })],
  ['a checkout that is a link', /couldn't read/, (s) => (fs.renameSync(s.there(), `${s.there()}.x`), fs.symlinkSync(`${s.there()}.x`, s.there()))],
  ['an origin that will not answer', /couldn't ask origin/, (s) => fs.renameSync(s.bare, `${s.bare}-away`)],
  ['Sprites out of reach', /couldn't look/, (s) => (s.sprites.refuse = (m) => (m === 'POST' ? { status: 503, code: 'unavailable' } : undefined))],
  ['an exec that says there is no such Sprite, when there is', /couldn't look/, (s) => (s.sprites.refuse = (m) => (m === 'POST' ? { status: 404, code: 'not_found' } : undefined))],
];
for (const [what, why, spoil] of KEEPS) {
  test(`it stays for ${what}`, { skip }, async () => {
    const s = await makeCloud();
    await s.own.make(s.id, REPO);
    spoil(s);
    const left = (await s.own.leave(s.id, s.top)) as { kept: string };
    assert.match(left.kept ?? JSON.stringify(left), why);
    s.time.now += 15 * DAY;
    s.threads.delete(s.id);
    await s.own.sweep();
    assert.ok(s.sprites.boxes.has(s.name), 'and on looking again');
    assert.equal(s.list()[s.id]!.state, 'ready');
  });
}

test('one with everything on origin goes two weeks after its thread is deleted, whatever way it got there', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  // Pushed, then squashed onto main with the branch gone.
  git(s.there(), 'checkout', '-qb', 'work');
  for (const f of ['a', 'b']) {
    fs.writeFileSync(s.there(f), f);
    git(s.there(), 'add', '.');
    git(s.there(), 'commit', '-qm', f);
  }
  git(s.mac, 'pull', '-q', s.there(), 'work', '--squash');
  git(s.mac, 'commit', '-qm', 'both');
  git(s.mac, 'push', '-q', s.bare, 'main');
  s.threads.delete(s.id);
  assert.match(((await s.own.leave(s.id, s.top)) as { says: string }).says, /goes in 14 days/);
  s.time.now += 13 * DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 1);
  s.time.now += DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 0);
  assert.deepEqual(s.list(), {});
  assert.equal(fs.existsSync(path.dirname(s.top)), false);
});

test('put away it waits two weeks: brought back it is as it was, later it is made again on its branch', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  git(s.there(), 'checkout', '-qb', 'work');
  fs.writeFileSync(s.there('mine'), 'x');
  git(s.there(), 'add', '.');
  git(s.there(), 'commit', '-qm', 'mine');
  git(s.there(), 'push', '-q', s.bare, 'work');
  s.threads.set(s.id, 'archived');
  assert.match(((await s.own.leave(s.id, s.top)) as { says: string }).says, /asleep and goes in 14 days/);
  s.time.now += 13 * DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 1);
  s.threads.set(s.id, 'open');
  s.own.host(s.top, s.id, 'claude-main');
  s.time.now += 20 * DAY;
  let used: 'working' | 'away' = 'working';
  s.own = new CloudSprites({ ...s.deps, uses: () => used });
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 1, 'its thread is back');
  s.threads.set(s.id, 'archived');
  used = 'away';
  await s.own.leave(s.id, s.top);
  // Changed on the last day: looked into again before it goes.
  fs.writeFileSync(s.there('late'), 'x');
  s.time.now += 14 * DAY;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 1);
  fs.rmSync(s.there('late'));
  s.time.now += DAY + 1;
  await s.own.sweep();
  assert.equal(s.sprites.boxes.size, 0);
  assert.equal(s.own.copyAt(path.join(s.top, 'web'))?.gone, true);
  assert.throws(() => s.own.host(s.top, s.id, 'claude-main'));
  assert.deepEqual(await s.own.restore(path.join(s.top, 'web')), { dir: s.top, cwd: path.join(s.top, 'web'), branch: 'work' });
  assert.equal(fs.existsSync(s.there('mine')), true);
  assert.equal(s.own.copyAt(s.top)?.gone, false);
});

test('one nothing here knows is never taken for empty', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  s.threads.delete(s.id);
  const other = `${FAKE_PREFIX}not-a-thread`;
  await s.client.create(other);
  // The list has gone, as from a volume that was lost.
  fs.rmSync(s.deps.file);
  const own = new CloudSprites(s.deps);
  await own.sweep();
  assert.equal(s.sprites.boxes.size, 2, 'not at first sight');
  fs.writeFileSync(s.there('mine'), 'x');
  s.time.now += 14 * DAY;
  await own.sweep();
  assert.equal(s.sprites.boxes.has(s.name), true, 'it has work in it');
  fs.rmSync(s.there('mine'));
  s.time.now += DAY + 1;
  await own.sweep();
  assert.deepEqual([...s.sprites.boxes.keys()], [other], 'and one with no thread in its name is let be');
});

test('a list that cannot be read is no reason to remove anything', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  s.threads.delete(s.id);
  fs.writeFileSync(s.deps.file, '{"half');
  s.time.now += 20 * DAY;
  await assert.rejects(new CloudSprites(s.deps).sweep());
  assert.equal(s.sprites.boxes.size, 1);
});

// Put away with everything on origin, and its two weeks up.
async function due(over = {}) {
  const s = await makeCloud(over);
  await s.own.make(s.id, REPO);
  s.threads.set(s.id, 'archived');
  await s.own.leave(s.id, s.top);
  s.time.now += 14 * DAY;
  return s;
}

test('one asked for while it is looked into, or as it goes, does not go from under its thread', { skip }, async () => {
  // While it's looked into: the last answer has yet to come.
  const s = await due();
  let asked = false;
  s.sprites.refuse = (method, at) => {
    if (method === 'POST' && at.endsWith('/exec') && !asked) {
      asked = true;
      s.own.host(s.top, s.id, 'claude-main');
    }
    return undefined;
  };
  await s.own.sweep();
  assert.ok(asked && s.sprites.boxes.has(s.name));
  assert.equal(s.list()[s.id]!.state, 'ready');

  // As it goes: nothing starts there, and what comes back gets a fresh one.
  const t = await due();
  let refused: unknown;
  let back: ReturnType<typeof t.own.restore> | undefined;
  t.sprites.removing = () => {
    assert.equal(t.list()[t.id]!.state, 'removing', 'on disk first');
    try {
      t.own.host(t.top, t.id, 'claude-main');
    } catch (e) {
      refused = e;
    }
    back ??= t.own.restore(t.top);
  };
  await t.own.sweep();
  assert.ok(refused instanceof SessionNetworkError);
  assert.equal(((await back) as Restored).dir, t.top);
  assert.equal(t.sprites.boxes.size, 1);
  assert.equal(t.list()[t.id]!.state, 'ready');
});

test('one whose thread is back, or that has a Claude in it, by the end of the look stays', { skip }, async () => {
  for (const [what, change] of [
    ['its thread', (s: Awaited<ReturnType<typeof due>>) => s.threads.set(s.id, 'open')],
    ['another use', (s: Awaited<ReturnType<typeof due>>) => (s.deps.uses = () => 'working')],
  ] as const) {
    const s = await due();
    s.sprites.refuse = (method, at) => (method === 'POST' && at.endsWith('/exec') && change(s), undefined);
    await s.own.sweep();
    assert.ok(s.sprites.boxes.has(s.name), what);
  }
});

test('a removal cut short is looked into again, and one undone is had back', { skip }, async () => {
  const s = await due();
  s.sprites.refuse = (method) => (method === 'DELETE' ? { status: 503, code: 'unavailable' } : undefined);
  await assert.rejects(s.own.sweep());
  assert.equal(s.list()[s.id]!.state, 'removing');
  s.sprites.refuse = undefined;
  // As a runner that has started again finds it: still there, and work came to be in it.
  fs.writeFileSync(s.there('late'), 'x');
  s.own = new CloudSprites(s.deps);
  await s.own.sweep();
  assert.ok(s.sprites.boxes.has(s.name));
  assert.equal(s.list()[s.id]!.state, 'ready');
  // And one that went is gone, not lost.
  const t = await due();
  t.sprites.refuse = s.sprites.refuse;
  fs.writeFileSync(t.deps.file, JSON.stringify({ [t.id]: { ...t.list()[t.id], state: 'removing' } }));
  await t.client.destroy(t.name);
  assert.deepEqual(await new CloudSprites(t.deps).restore(t.top), { dir: t.top, cwd: t.top, branch: 'main' });
});

test('a 404 is not enough for one to be gone', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  s.sprites.refuse = (_method, at) => (at.startsWith('/sprites/') ? { status: 404, code: 'not_found' } : undefined);
  assert.equal(await s.own.reachable(s.top), false);
  assert.equal(s.list()[s.id]!.state, 'ready', 'the list still has it');
  await s.client.destroy(s.name).catch(() => {});
  s.sprites.refuse = undefined;
  await s.client.destroy(s.name);
  s.sprites.refuse = (method, at) => (method === 'GET' && at === '/sprites' ? { status: 503, code: 'unavailable' } : undefined);
  assert.equal(await s.own.reachable(s.top), false);
  assert.equal(s.list()[s.id]!.state, 'ready', 'no list to go by');
  s.sprites.refuse = undefined;
  // Another key's names aren't in this one's list.
  const other = new CloudSprites({ ...s.deps, client: Object.assign(Object.create(s.client) as typeof s.client, { prefix: async () => 'tb-other000-', list: async () => [] }) });
  await other.reachable(s.top);
  assert.equal(s.list()[s.id]!.state, 'ready');
  assert.equal(await s.own.reachable(s.top), true);
  assert.equal(s.list()[s.id]!.state, 'gone');
  // Made again for it by then, and looked into like any other before it goes.
  s.threads.delete(s.id);
  await s.own.sweep();
  assert.equal(s.sprites.boxes.has(s.name), true);
  s.time.now += 14 * DAY;
  await s.own.sweep();
  assert.deepEqual([s.sprites.boxes.size, s.list()], [0, {}], 'dropped once its thread has gone too');
});

test('one that has gone is only worth a try once another can be made, and one that fails is a wait', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  await s.client.destroy(s.name);
  await s.own.reachable(s.top);
  s.sprites.refuse = (method, at) => (method === 'POST' && at === '/sprites' ? { status: 402, code: 'spend_limit_reached' } : undefined);
  assert.equal(await s.own.reachable(s.top), false);
  await assert.rejects(s.own.restore(s.top), (e) => e instanceof SessionNetworkError && /spending limit/.test(e.message));
  s.sprites.refuse = undefined;
  fs.renameSync(s.bare, `${s.bare}-away`);
  await assert.rejects(s.own.restore(s.top), (e) => e instanceof SessionNetworkError && /tried again by itself/.test(e.message));
  fs.renameSync(`${s.bare}-away`, s.bare);
  assert.equal(await s.own.reachable(s.top), true);
  assert.equal(((await s.own.restore(s.top)) as Restored).lost, true);
});

test('only its own thread works in one', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  assert.throws(() => s.own.host(s.top, '11111111-1111-4111-8111-111111111111', 'claude-main'), /only that thread can work there/);
  assert.ok(s.own.host(s.top, s.id, 'claude-main'));
});

test("only the user's own files for Claude go in, whatever links lead elsewhere", { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  const { claudeDir } = s.deps;
  const away = tmpDir();
  fs.writeFileSync(path.join(away, 'private'), 'private');
  const skills = path.join(claudeDir, 'skills');
  fs.symlinkSync(path.join(away, 'private'), path.join(skills, 'file'));
  fs.symlinkSync(away, path.join(skills, 'folder'));
  fs.symlinkSync('../.credentials.json', path.join(skills, 'login'));
  fs.linkSync(path.join(claudeDir, '.credentials.json'), path.join(skills, 'other-name'));
  fs.symlinkSync('tidy', path.join(skills, 'neat'));
  fs.symlinkSync(away, path.join(claudeDir, 'rules'));
  const view = path.join(path.dirname(s.deps.root), 'view');
  fs.mkdirSync(view);
  fs.writeFileSync(path.join(view, 'note'), 'a note', { mode: 0o600 });
  fs.symlinkSync(path.join(claudeDir, '.credentials.json'), path.join(view, 'login'));
  const host = s.own.host(s.top, s.id, 'claude-main');
  host.share(view);
  const proc = host.start({ args: ['-p'], env: {}, signal: new AbortController().signal, onStderr: () => {} });
  proc.stdin.end();
  await new Promise((r) => proc.once('exit', r));
  const home = s.sprites.at(s.name, '/home/sprite/.claude');
  assert.deepEqual((fs.readdirSync(home, { recursive: true }) as string[]).sort(), ['CLAUDE.md', 'skills', 'skills/neat', 'skills/neat/SKILL.md', 'skills/tidy', 'skills/tidy/SKILL.md']);
  assert.deepEqual(fs.readdirSync(s.sprites.at(s.name, view)), ['note']);
  assert.equal(fs.statSync(s.sprites.at(s.name, path.join(view, 'note'))).mode & 0o777, 0o644);
});

test("an answer to ask_secret is the agent's alone there, and goes a day later", { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  const place = s.own.place(s.top, tmpDir())!;
  const answer = path.join(s.answers, 'a1');
  fs.writeFileSync(answer, 'hunter2', { mode: 0o600 });
  fs.writeFileSync(`${answer}.askpass`, `#!/bin/sh\nexec /bin/cat '${answer}'\n`, { mode: 0o700 });
  await place.giveSecret([answer, `${answer}.askpass`]);
  const there = s.sprites.at(s.name, answer);
  assert.equal(execFileSync(`${there}.askpass`, { encoding: 'utf8' }), 'hunter2');
  assert.deepEqual([there, `${there}.askpass`].map((f) => fs.statSync(f).mode & 0o777), [0o600, 0o700]);
  // Packed, it's nobody else's either, and doesn't stay.
  assert.deepEqual([...new Set(s.sprites.puts.map((p) => p.mode))], [0o600]);
  const staged = () => fs.readdirSync(path.dirname(s.sprites.at(s.name, '/tmp/threadbear-x'))).filter((f) => f.startsWith('threadbear-files-'));
  assert.deepEqual(staged(), []);
  // Nor when it can't be unpacked.
  fs.rmSync(there);
  fs.mkdirSync(path.join(there, 'in the way'), { recursive: true });
  await assert.rejects(place.giveSecret([answer]));
  assert.deepEqual(staged(), []);
  fs.rmSync(there, { recursive: true });
  // Nothing else of this machine's, whoever asks.
  fs.symlinkSync(path.join(s.deps.claudeDir, '.credentials.json'), path.join(s.answers, 'link'));
  for (const f of [path.join(s.deps.claudeDir, '.credentials.json'), path.join(s.answers, 'link'), path.join(s.answers, '../claude/.credentials.json')]) await assert.rejects(place.giveSecret([f]), f);

  await place.giveSecret([answer]);
  s.time.now += DAY;
  const old = Date.now() / 1000 - 24 * 60 * 60;
  fs.utimesSync(`${there}.askpass`, old, old);
  await s.own.sweep();
  assert.deepEqual([fs.existsSync(there), fs.existsSync(`${there}.askpass`)], [true, false], 'each in its own time');
  fs.utimesSync(there, old, old);
  s.time.now += 60 * 60_000;
  await new CloudSprites(s.deps).sweep();
  assert.equal(fs.existsSync(there), false);
  const calls = s.sprites.calls.length;
  s.time.now += DAY;
  await s.own.sweep();
  assert.equal(s.sprites.calls.slice(calls).some((c) => c.includes('exec')), false, 'and it is let sleep');
});

test('what it signs in with is blotted out of what it says, and is in no branch name kept', { skip }, async () => {
  const s = await makeCloud();
  await s.own.make(s.id, REPO);
  const host = s.own.host(s.top, s.id, 'claude-main');
  const said = host.clean(Buffer.from(`a ${GH} b ${GH}`)).toString();
  assert.equal(said, `a ${'x'.repeat(GH.length)} b ${'x'.repeat(GH.length)}`);
  git(s.there(), 'checkout', '-qb', `is-${GH}`);
  s.threads.set(s.id, 'archived');
  await s.own.leave(s.id, s.top);
  s.time.now += 14 * DAY;
  await s.own.sweep();
  assert.equal(s.list()[s.id]!.state, 'gone');
  assert.equal(s.list()[s.id]!.left, undefined);
  assert.equal(fs.readFileSync(s.deps.file, 'utf8').includes(GH), false);
});

test('names too long for Sprites are said once in the log, not found out from Fly', { skip }, async () => {
  const logged: string[] = [];
  const s = await makeCloud();
  const own = new CloudSprites({ ...s.deps, log: { ...s.deps.log, error: (m: string) => void logged.push(m) }, client: Object.assign(Object.create(s.client) as typeof s.client, { prefix: async () => `tb-${'a'.repeat(30)}-` }) });
  assert.match(((await own.make(s.id, REPO)) as { no: string }).no, /Cloud's own machine/);
  assert.match(logged.join(), /too long/);
  assert.equal(s.sprites.calls.length, 0);
});
