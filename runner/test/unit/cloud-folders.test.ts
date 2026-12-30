// Cloud getting a repo and a login ready for a thread the main Mac starts
// there (src/cloud-folders.ts), with real git. A folder here stands in for
// GitHub, only for the clone and the fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudFolders, repoName, type CloudFoldersDeps } from '../../src/cloud-folders.ts';
import { defaultBranch, fetchFrom, programIn } from '../../src/cloud-copies.ts';
import type { Account } from '../../src/protocol.ts';
import { FakeAccounts, makeHarness, tick, withCodex } from '../helpers/fakes.ts';
import { pluginsFor } from '../helpers/plugins.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-cloud-folders-')));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// A folder that stands in for GitHub: each repo by its address there.
const pretendHub = (hub: string) => {
  const at = (origin: string) => path.join(hub, new URL(origin).pathname.replace(/\.git$/, ''));
  const network: Required<Pick<CloudFoldersDeps, 'clone' | 'fetch' | 'defaultBranch'>> = {
    clone: async (url, to) => {
      if (!fs.existsSync(at(url))) return { ok: false, reason: `Couldn't clone ${url}: could not read Username for 'https://github.com': terminal prompts disabled` };
      git(root, 'clone', '-q', at(url), to);
      git(to, 'remote', 'set-url', 'origin', url);
      return { ok: true };
    },
    // The real ones, from the folder that stands in for that address.
    fetch: (dir, from, refs, ms) => fetchFrom(dir, at(from), refs, ms),
    defaultBranch: (dir, from) => defaultBranch(dir, at(from)),
  };
  return { at, network };
};

const ACCOUNTS = [
  { id: 'claude-main', provider: 'claude', title: '', configDir: '', email: 'Me@example.com' },
  { id: 'claude-2', provider: 'claude', title: '', configDir: '', email: 'two@example.com', signedOut: true },
] as unknown as Account[];
const LOGINS = [{ provider: 'claude', email: 'me@example.com' }];
const REPO = { origin: 'https://github.com/me/app', subfolder: 'web', baseBranch: 'main' };

let n = 0;
const SLOW = 100_000;
function make(over: Partial<CloudFoldersDeps> = {}) {
  const name = `case${++n}`;
  const { at, network } = pretendHub(path.join(root, `${name}-hub`));
  const bare = at(REPO.origin);
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const mac = path.join(root, `${name}-mac`);
  execFileSync('git', ['init', '-q', '-b', 'main', mac]);
  const push = (file: string, branch = 'main') => {
    if (branch !== git(mac, 'branch', '--show-current')) git(mac, 'checkout', '-q', '-B', branch);
    fs.mkdirSync(path.join(mac, 'web'), { recursive: true });
    fs.writeFileSync(path.join(mac, 'web', file), 'x');
    git(mac, 'add', '.');
    git(mac, 'commit', '-q', '-m', file);
    git(mac, 'push', '-q', bare, `HEAD:${branch}`);
  };
  const link = (name: string, to: string) => {
    fs.symlinkSync(to, path.join(mac, name));
    push(`beside-${name}`);
  };
  push('one');
  const work = path.join(root, `${name}-work`);
  const deps: CloudFoldersDeps & typeof network = { work, scratch: path.join(root, `${name}-cloning`), now: () => Date.now(), accounts: () => ACCOUNTS, pick: (a) => a[0]?.id, folders: () => [], gitHubLogin: async () => undefined, worktrees: async () => false, file: path.join(root, `${name}-copies.json`), saved: path.join(root, `${name}-removed`), uses: () => undefined, thread: () => 'open', ...network, ...over };
  // However slow git is on a busy machine.
  const cloud = new CloudFolders(deps, SLOW);
  return { cloud, deps, at, bare, work, push, link, app: path.join(work, 'app') };
}

test('a repo is cloned once, and brought up to date for the next thread', async () => {
  const s = make();
  assert.deepEqual(await s.cloud.prepare({ repo: REPO, logins: LOGINS }), { state: 'ready', cwd: path.join(s.app, 'web'), accountId: 'claude-main' });
  assert.equal(s.cloud.busy(), false);
  s.push('two');
  assert.equal((await s.cloud.prepare({ repo: { ...REPO, origin: 'https://github.com/me/app.git' }, logins: LOGINS })).state, 'ready');
  assert.deepEqual(fs.readdirSync(s.work), ['app']);
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'two')));
});

test('it goes to the branch asked for, unless that would move work of its own', async () => {
  const s = make();
  s.push('extra', 'feature');
  let time = 0;
  s.cloud = new CloudFolders({ ...s.deps, now: () => time }, SLOW);
  const go = async (repo: Partial<typeof REPO>) => (await s.cloud.prepare({ repo: { ...REPO, ...repo }, logins: LOGINS })) as { cwd: string; note?: string };
  const later = () => (time += 10 * 60_000);
  assert.equal((await go({ baseBranch: 'feature' })).note, undefined);
  assert.equal(git(s.app, 'branch', '--show-current'), 'feature');
  assert.match((await go({})).note!, /another thread there is using/, 'the first one may not have started yet');
  later();
  assert.match((await go({ baseBranch: 'gone' })).note!, /gone isn't on origin, so this started on feature/);
  fs.writeFileSync(path.join(s.app, 'web', 'mine'), 'x');
  assert.match((await go({})).note!, /changes of its own on feature/);
  git(s.app, 'add', '.');
  git(s.app, 'commit', '-q', '-m', 'mine');
  later();
  assert.match((await go({})).note!, /with commits origin doesn't have/);
  assert.equal(git(s.app, 'branch', '--show-current'), 'feature');
  const shared = new CloudFolders({ ...s.deps, folders: () => [{ cwd: path.join(s.app, 'web'), busy: false }] }, SLOW);
  git(s.app, 'reset', '-q', '--hard', 'origin/feature');
  assert.match(((await shared.prepare({ repo: REPO, logins: LOGINS })) as { note: string }).note, /another thread there is using/);
  const out = await go({ subfolder: '../..' });
  assert.equal(out.cwd, s.app, 'never outside the repo');
  assert.match(out.note!, /started at the top/);
});

test("files don't change under a thread at work, and only this makes and clears its own folders", async () => {
  let busy = true;
  const s = make();
  s.cloud = new CloudFolders({ ...s.deps, folders: () => [{ cwd: s.app, busy }] }, SLOW);
  await s.cloud.prepare({ repo: REPO, logins: LOGINS });
  const notes = path.join(s.work, '.cloning-notes');
  fs.mkdirSync(notes);
  s.push('two');
  assert.match(((await s.cloud.prepare({ repo: REPO, logins: LOGINS })) as { note: string }).note, /at work in this folder/);
  assert.equal(fs.existsSync(path.join(s.app, 'web', 'two')), false);
  busy = false;
  assert.equal(((await s.cloud.prepare({ repo: REPO, logins: LOGINS })) as { note?: string }).note, undefined);
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'two')));
  await s.cloud.prepare({ repo: { ...REPO, origin: 'https://github.com/me/other' }, logins: LOGINS });
  assert.ok(fs.existsSync(notes));
});

test('a repo GitHub will not show asks for a sign-in, or says who cannot see it', async () => {
  const s = make();
  const repo = { ...REPO, origin: 'https://github.com/me/secret' };
  assert.deepEqual(await s.cloud.prepare({ repo, logins: LOGINS }), { state: 'github', repo: 'me/secret' });
  const signedIn = make({ gitHubLogin: async () => 'octo' });
  const r = (await signedIn.cloud.prepare({ repo, logins: LOGINS })) as { state: string; message: string };
  assert.equal(r.state, 'failed');
  assert.match(r.message, /no me\/secret, or that octo can't see it/);
  assert.deepEqual(fs.readdirSync(signedIn.work), [], 'nothing half cloned');
});

test('only a login named that works here, and no repo starts in the work folder', async () => {
  const s = make();
  assert.deepEqual(await s.cloud.prepare({ logins: LOGINS }), { state: 'ready', cwd: s.work, accountId: 'claude-main' });
  for (const logins of [[], [{ provider: 'codex', email: 'me@example.com' }]]) assert.deepEqual(await s.cloud.prepare({ logins }), { state: 'noLogin' });
  assert.deepEqual(await s.cloud.prepare({ logins: [{ provider: 'claude', email: 'two@example.com' }] }), { state: 'noLogin', other: 'Me@example.com' }, 'and the one it has with that provider');
});

test('a slow clone answers that it is still going', async () => {
  const s = make();
  let clones = 0;
  const slow = new CloudFolders({ ...s.deps, clone: (...a) => (clones++, s.deps.clone(...a)) }, 0);
  assert.deepEqual(await slow.prepare({ repo: REPO, logins: LOGINS }), { state: 'working' });
  assert.equal(slow.busy(), true);
  while (slow.busy()) await new Promise((done) => setTimeout(done, 5));
  // What it came to is there for the next ask, rather than begun again.
  assert.equal((await slow.prepare({ repo: REPO, logins: LOGINS })).state, 'ready');
  assert.equal(clones, 1);
  assert.equal(repoName('https://github.com/me/app.git'), 'me/app');
  assert.equal(repoName('https://gitlab.com/me/app/'), 'gitlab.com/me/app');
});

// ---- a copy for each thread

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const OTHER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const keptBy = (left?: object) => (left && 'kept' in left ? String(left.kept) : 'it went');
type Ready = { state: string; cwd: string; note?: string };
const ask = async (cloud: CloudFolders, id: string, repo: Partial<typeof REPO> = {}) => (await cloud.prepare({ id, repo: { ...REPO, ...repo }, logins: LOGINS })) as Ready;
const topOf = (r: Ready) => git(r.cwd, 'rev-parse', '--show-toplevel');
const commit = (dir: string, file: string) => {
  fs.writeFileSync(path.join(dir, file), file);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', file);
};

test('each thread gets a copy of its own, and the same one when asked again', async () => {
  const s = make();
  const [a, b] = await Promise.all([ask(s.cloud, ID), ask(s.cloud, OTHER)]);
  assert.deepEqual([a.cwd, b.cwd], [path.join(`${s.app}-3b241101`, 'web'), path.join(`${s.app}-9c858901`, 'web')]);
  assert.deepEqual([a.note, git(a.cwd, 'status', '--porcelain'), git(a.cwd, 'branch', '--show-current')], [undefined, '', 'main']);
  assert.equal(git(a.cwd, 'config', 'remote.origin.url'), REPO.origin);
  assert.equal(git(a.cwd, 'rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main');
  commit(a.cwd, 'mine');
  s.push('two');
  // After a restart too, and what the thread did there since is left alone.
  assert.equal((await ask(new CloudFolders(s.deps, SLOW), ID)).cwd, a.cwd);
  assert.ok(fs.existsSync(path.join(a.cwd, 'mine')) && !fs.existsSync(path.join(a.cwd, 'two')));
  // Another is made from the first of them all, never from a thread's.
  fs.rmSync(s.app, { recursive: true });
  const c = await ask(s.cloud, '00000000-0000-4000-8000-000000000000');
  assert.ok(fs.existsSync(path.join(c.cwd, 'two')) && !fs.existsSync(path.join(c.cwd, 'mine')));
  assert.equal(git(s.app, 'config', '--default', '', 'threadbear.copyOf'), '');
});

test("a copy has origin's branches and none of the shared one's own, and says when it isn't on the one asked for", async () => {
  const s = make();
  s.push('extra', 'feature');
  await s.cloud.prepare({ repo: REPO, logins: LOGINS });
  git(s.app, 'checkout', '-q', '-b', 'private');
  commit(s.app, 'secret');
  fs.writeFileSync(path.join(s.app, 'half'), 'x');
  const a = await ask(s.cloud, ID, { baseBranch: 'feature' });
  assert.equal(a.note, undefined);
  assert.deepEqual(git(a.cwd, 'for-each-ref', '--format=%(refname)').split('\n'), ['refs/heads/feature', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feature', 'refs/remotes/origin/main']);
  assert.ok(!fs.existsSync(path.join(topOf(a), 'half')));
  assert.equal((await ask(s.cloud, OTHER, { baseBranch: 'private' })).note, "private isn't on origin, so this started on main.");
  assert.deepEqual([git(s.app, 'branch', '--show-current'), fs.existsSync(path.join(s.app, 'half'))], ['private', true], "the shared one's work stays as it is");
});

test('with no id, or a repo that gives threads worktrees, they share the one copy', async () => {
  const s = make({ worktrees: async () => true });
  assert.equal((await ask(s.cloud, ID)).cwd, path.join(s.app, 'web'));
  assert.deepEqual([fs.readdirSync(s.work), s.cloud.copyAt(s.app)], [['app'], undefined]);
  // Only its own branch says so: asked before it's anywhere another thread could start in it.
  const published: string[][] = [];
  const late: ReturnType<typeof make> = make({ worktrees: async (dir) => (published.push(fs.readdirSync(late.work)), !dir.startsWith(late.app)) });
  assert.equal((await ask(late.cloud, ID)).cwd, path.join(late.app, 'web'));
  assert.deepEqual([published, fs.readdirSync(late.work), late.cloud.copyAt(`${late.app}-3b241101`)], [[['app'], ['app']], ['app'], undefined]);
});

// `why` undefined: it goes. Each case is a thread of its own, in one repo for each lot.
type Case = [what: string, work: (dir: string, s: ReturnType<typeof make>) => void, why: RegExp | undefined];
const pushed = (d: string, s: ReturnType<typeof make>, ...what: string[]) => git(d, 'push', '-q', s.bare, ...what);
const write = (d: string, file: string, text = 'x') => (fs.mkdirSync(path.dirname(path.join(d, file)), { recursive: true }), fs.writeFileSync(path.join(d, file), text));
const ignore = (d: string) => (write(d, '.git/info/exclude', 'deps\n'), write(d, 'deps/a'));
const branch = (d: string, name: string, ...files: string[]) => (git(d, 'checkout', '-q', '-b', name), files.forEach((f) => commit(d, f)));
// A pushed commit with a submodule nobody checked out, whose folder `then` changes.
const submodule = (name: string, then: (lib: string) => void = () => {}) => (d: string, s: ReturnType<typeof make>) => {
  git(d, 'update-index', '--add', '--cacheinfo', `160000,${git(d, 'rev-parse', 'HEAD')},lib`);
  git(d, 'commit', '-q', '-m', name);
  pushed(d, s, `HEAD:${name}`);
  fs.mkdirSync(path.join(d, 'lib'), { recursive: true });
  then(path.join(d, 'lib'));
};
const squashed = (n: 'one' | 'two'): Case => [`a branch of ${n} squashed into main`, (d, s) => {
  branch(d, `squashed-${n}`, ...(n === 'two' ? ['two1', 'two2'] : ['one1']));
  git(d, 'checkout', '-q', '--detach', 'origin/main');
  git(d, 'merge', '-q', '--squash', `squashed-${n}`);
  git(d, 'commit', '-q', '-m', 'both');
  pushed(d, s, 'HEAD:main');
  git(d, 'checkout', '-q', `squashed-${n}`);
}, undefined];
const lots: Record<string, Case[]> = {
  'files that are not committed': [
    ['nothing done', () => {}, undefined],
    ['ignored files only', ignore, undefined],
    ['an edit', (d) => write(d, 'web/one', 'edited'), /aren't committed/],
    ['a new file', (d) => write(d, 'new'), /aren't committed/],
    ['a new file git was told not to show', (d) => (git(d, 'config', 'status.showUntrackedFiles', 'no'), write(d, 'new')), /aren't committed/],
    ['an edit git was told to overlook', (d) => (git(d, 'update-index', '--assume-unchanged', 'web/one'), write(d, 'web/one', 'edited')), /overlook/],
    ['a stash', (d) => (write(d, 'web/one', 'edited'), git(d, 'stash', '-q')), /stashed/],
  ],
  'commits': [
    ['a commit', (d) => commit(d, 'c1'), /commits that aren't on origin/],
    ['a commit on another branch', (d) => (branch(d, 'side', 'c2'), git(d, 'checkout', '-q', 'main')), /commits that aren't/],
    ['a commit on no branch', (d) => (git(d, 'checkout', '-q', '--detach'), commit(d, 'c3')), /commits that aren't/],
    ['a commit only its own remote branch says is pushed', (d) => (commit(d, 'c4'), git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD')), /commits that aren't/],
    ['a pushed branch', (d, s) => (branch(d, 'done', 'c6'), pushed(d, s, 'done')), undefined],
    ['a branch pushed, then deleted there', (d) => (branch(d, 'dropped', 'c7'), git(d, 'update-ref', 'refs/remotes/origin/dropped', 'HEAD')), /commits that aren't/],
    ['a file added in one commit and taken out in the next', (d) => (branch(d, 'there-and-back', 'secret'), git(d, 'rm', '-q', 'secret'), git(d, 'commit', '-q', '-m', 'out')), undefined],
    squashed('one'),
    squashed('two'),
  ],
  'tags': [
    ['a commit only a tag has, in a repo set to prune its tags', (d) => (git(d, 'config', 'fetch.pruneTags', 'true'), git(d, 'config', 'remote.origin.pruneTags', 'true'), git(d, 'config', '--add', 'remote.origin.fetch', '+refs/tags/*:refs/tags/*'), git(d, 'checkout', '-q', '--detach'), commit(d, 'c5'), git(d, 'tag', 'keep'), git(d, 'checkout', '-q', 'main')), /tag that isn't/],
    ['a tag on a pushed commit', (d) => git(d, 'tag', '-a', 'v9', '-m', 'notes'), /tag that isn't/],
    ['a pushed tag', (d, s) => (git(d, 'tag', '-a', 'v1', '-m', 'notes'), pushed(d, s, 'v1')), undefined],
    ['a tag moved since', (d, s) => (git(d, 'tag', 'v2'), pushed(d, s, 'v2'), git(d, 'tag', '-f', '-a', 'v2', '-m', 'mine')), /tag that isn't/],
    ['a tag origin has moved since', (_d, s) => git(s.bare, 'tag', '-f', '-a', 'nightly', '-m', 'newer', 'main'), undefined],
    ['a tag of a file', (d) => (write(d, '.git/x'), git(d, 'tag', 'blob', git(d, 'hash-object', '-w', '.git/x'))), /tag that isn't/],
  ],
  'other repos in it': [
    ['a submodule nobody touched', submodule('left'), undefined],
    ['a submodule whose folder has gone', submodule('gone', (lib) => fs.rmdirSync(lib)), undefined],
    ['files in the folder of a submodule nobody checked out', submodule('files', (lib) => fs.writeFileSync(path.join(lib, 'mine'), 'x')), /folder of a submodule/],
    ['a file where that folder was', submodule('file', (lib) => (fs.rmdirSync(lib), fs.writeFileSync(lib, 'notes'))), /folder of a submodule/],
    ['a link where that folder was', submodule('link', (lib) => (fs.rmdirSync(lib), fs.symlinkSync('nowhere', lib))), /folder of a submodule/],
    ['a repo in a folder git ignores', (d) => (ignore(d), git(d, 'init', '-q', 'deps/theirs')), /another git repo/],
    ['a bare repo in a folder git ignores', (d) => (ignore(d), git(d, 'init', '-q', '--bare', 'deps/kept')), /another git repo/],
    ['a repo made in a tracked folder', (d) => git(d, 'init', '-q', 'web'), /another git repo/],
    ['a worktree made from it', (d) => git(d, 'worktree', 'add', '-q', '--detach', `${d}-wt`), /worktree of its own/],
    ['no repo any more', (d) => fs.rmSync(path.join(d, '.git'), { recursive: true }), /couldn't read/],
  ],
};

test('a copy goes when origin has everything in it, and never with anything it has not got', { concurrency: true }, async (t) => {
  await Promise.all(Object.entries(lots).map(([lot, cases]) => t.test(lot, async (t) => {
    const s = make();
    git(s.bare, 'tag', 'nightly', 'main');
    for (const [i, [what, work, why]] of cases.entries()) await t.test(what, async () => {
      const id = `${String(i + 1).padStart(8, '0')}-0000-4000-8000-000000000000`;
      const dir = topOf(await ask(s.cloud, id));
      work(dir, s);
      const left = keptBy(await s.cloud.leave(id, dir));
      if (why) assert.match(left, why);
      else assert.equal(left, 'it went');
      assert.equal(fs.existsSync(dir), Boolean(why));
    });
    assert.ok(fs.existsSync(path.join(s.app, 'web', 'one')), 'the one they come from never goes');
    assert.equal(await s.cloud.leave(ID, path.join(s.app, 'web')), undefined);
  })));
});

test('a copy stays while origin cannot be asked, or another thread is using it, and whatever changed as it was looked at', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  const leave = async (over: Partial<CloudFoldersDeps>) => keptBy(await new CloudFolders({ ...s.deps, ...over }, SLOW).leave(ID, a.cwd));
  const during = (f: () => void): Partial<CloudFoldersDeps> => ({ fetch: (...x) => (f(), s.deps.fetch(...x)) });
  assert.match(await leave({ fetch: async () => ({ ok: false, code: 1, stdout: '', stderr: 'no network' }) }), /couldn't ask origin/);
  let there: 'working' | undefined;
  const uses = (dir: string, except?: string) => (assert.deepEqual([dir, except], [top, ID]), there);
  assert.match(await leave({ uses, ...during(() => (there = 'working')) }), /another thread/);
  assert.match(await leave({ uses }), /another thread/);
  // Each check again after that: a stash, a worktree, an edit git was told to overlook.
  const edit = () => fs.writeFileSync(path.join(a.cwd, 'one'), 'edited');
  assert.match(await leave(during(() => (edit(), git(top, 'stash', '-q')))), /stashed/);
  git(top, 'stash', 'drop', '-q');
  assert.match(await leave(during(() => git(top, 'worktree', 'add', '-q', '--detach', `${top}-wt`))), /worktree/);
  git(top, 'worktree', 'remove', `${top}-wt`);
  assert.match(await leave(during(() => (git(top, 'update-index', '--assume-unchanged', 'web/one'), edit()))), /overlook/);
  git(top, 'update-index', '--no-assume-unchanged', 'web/one');
  git(top, 'checkout', '-q', '.');
  // Another put in its place meanwhile isn't the one that was looked at.
  assert.match(await leave(during(() => (fs.renameSync(top, `${top}-was`), fs.cpSync(`${top}-was`, top, { recursive: true })))), /changed while/);
  assert.ok(fs.existsSync(a.cwd));
  // Written to between the last look at it and its move: seen there, and put back.
  let looks = 0;
  assert.match(await leave({ uses: () => { if (++looks === 2) fs.writeFileSync(path.join(top, 'late'), 'x'); return undefined; } }), /aren't committed/);
  assert.ok(fs.existsSync(path.join(top, 'late')));
  assert.deepEqual(fs.readdirSync(s.deps.saved), []);
});

test('a copy stays while a program is running in it, but for the look the runner itself takes', async () => {
  const proc = path.join(root, 'proc');
  const top = path.join(root, 'copy');
  const list = (...all: [pid: number, name: string, parent: number, cwd: string][]) => {
    fs.rmSync(proc, { recursive: true, force: true });
    fs.mkdirSync(path.join(proc, 'self'), { recursive: true });
    for (const [pid, name, parent, cwd] of all) {
      fs.mkdirSync(path.join(proc, `${pid}`));
      fs.writeFileSync(path.join(proc, `${pid}`, 'stat'), `${pid} (${name}) S ${parent} 1 1 0`);
      fs.symlinkSync(cwd, path.join(proc, `${pid}`, 'cwd'));
    }
    return programIn(top, proc);
  };
  const me = process.pid;
  assert.equal(list([10, 'bash', 1, path.join(top, 'web')]), true);
  assert.equal(list([10, 'a) S 1 (b', 1, top]), true);
  assert.equal(list([10, 'bash', 1, `${top}-2`], [me, 'node', 1, top]), false);
  assert.equal(list([10, 'git', me, top], [11, 'git-remote-http', 10, top]), false);
  assert.equal(list([10, 'bash', me, root], [11, 'git', 10, top]), true, "an agent's git");
  assert.equal(programIn(top, path.join(root, 'no-proc')), false);
  const s = make({ proc });
  const a = await ask(s.cloud, ID);
  list([10, 'bash', 1, a.cwd]);
  assert.match(keptBy(await s.cloud.leave(ID, a.cwd)), /program is still running/);
  list();
  assert.equal(keptBy(await s.cloud.leave(ID, a.cwd)), 'it went');
});

test('a real one is found, one that began as the copy was moved aside too', { skip: process.platform !== 'linux' && 'only Linux lists them' }, async (t) => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const running: ChildProcess[] = [];
  const start = () => running.push(spawn('sleep', ['600'], { cwd: a.cwd, stdio: 'ignore' }));
  const stop = () => Promise.all(running.splice(0).map((c) => new Promise((done) => (c.once('exit', done), c.kill()))));
  t.after(stop);
  start();
  assert.match(keptBy(await s.cloud.leave(ID, a.cwd)), /program is still running/);
  await stop();
  // The last thing asked before the move.
  let asked = 0;
  const late = new CloudFolders({ ...s.deps, uses: () => (++asked === 2 && start(), undefined) }, SLOW);
  assert.match(keptBy(await late.leave(ID, a.cwd)), /program is still running/);
  assert.deepEqual([running.length, fs.existsSync(path.join(a.cwd, 'one')), fs.readdirSync(s.deps.saved)], [1, true, []], 'put back');
  await stop();
  assert.equal(keptBy(await s.cloud.leave(ID, a.cwd)), 'it went');
});

test("a copy that went has its git history kept for 14 days, for the owner's account alone", async () => {
  let time = 0;
  const s = make({ now: () => time });
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  git(top, 'checkout', '-q', '--detach');
  commit(top, 'lost');
  const lost = git(top, 'rev-parse', 'HEAD');
  git(top, 'checkout', '-q', 'main');
  const left = (await s.cloud.leave(ID, a.cwd)) as { saved: string };
  assert.ok(!fs.existsSync(top));
  assert.equal(git(left.saved, 'show', `${lost}:lost`), 'lost', 'a commit only the reflog had');
  assert.deepEqual([fs.readdirSync(left.saved), fs.statSync(s.deps.saved).mode & 0o777], [['.git'], 0o700]);
  // It costs what's its own: the rest is the shared copy's, by hard links.
  await s.cloud.restore(a.cwd);
  time += 13 * 24 * 3600_000;
  await s.cloud.sweep();
  assert.ok(fs.existsSync(left.saved));
  time += 2 * 24 * 3600_000;
  await s.cloud.sweep();
  assert.ok(!fs.existsSync(left.saved) && fs.existsSync(a.cwd), 'its thread is open again, and keeps its copy');
});

test('one moved aside when the runner stopped is put back', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  const file = JSON.parse(fs.readFileSync(s.deps.file, 'utf8'));
  const aside = path.join(root, 'aside');
  const stop = () => {
    fs.renameSync(top, aside);
    fs.writeFileSync(s.deps.file, JSON.stringify({ [ID]: { ...file[ID], saved: [{ dir: aside, at: 0, whole: true }] } }));
  };
  fs.writeFileSync(path.join(top, 'mine'), 'x');
  stop();
  await s.cloud.sweep();
  assert.ok(fs.existsSync(path.join(top, 'mine')));
  stop();
  await s.cloud.restore(a.cwd);
  assert.ok(fs.existsSync(path.join(top, 'mine')));
});

test("a copy that has gone keeps its place, and none is taken for the repo's shared one", async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  await s.cloud.leave(ID, a.cwd);
  const other = path.join(path.dirname(s.bare), path.basename(`${s.app}-3b241101`));
  git(root, 'clone', '-q', '--bare', s.bare, other);
  const b = (await s.cloud.prepare({ repo: { ...REPO, origin: `https://github.com/me/${path.basename(other)}` }, logins: LOGINS })) as Ready;
  assert.equal(topOf(b), `${s.app}-3b241101-2`);
  await s.cloud.restore(a.cwd);
  git(topOf(a), 'config', '--unset', 'threadbear.copyOf');
  fs.rmSync(s.app, { recursive: true });
  const c = await ask(s.cloud, OTHER);
  assert.equal(s.cloud.copyAt(c.cwd)!.base, s.app, 'made again, not taken from the other thread');
});

test('only a folder in the repo is asked whether it gives threads worktrees', async () => {
  const asked: string[] = [];
  const s = make({ worktrees: async (dir) => (asked.push(dir), false) });
  fs.mkdirSync(path.join(root, 'elsewhere'), { recursive: true });
  s.link('out', path.join(root, 'elsewhere'));
  s.link('nowhere', path.join(root, 'nothing'));
  const a = await ask(s.cloud, ID, { subfolder: 'out' });
  await ask(s.cloud, OTHER, { subfolder: '../elsewhere' });
  assert.equal(a.cwd, topOf(a));
  // Nor a folder that isn't there, past a link out of it or one to nowhere.
  await ask(s.cloud, '00000000-0000-4000-8000-000000000001', { subfolder: 'out/missing' });
  await ask(s.cloud, '00000000-0000-4000-8000-000000000002', { subfolder: 'nowhere' });
  assert.equal(asked.length, 8);
  for (const dir of asked) assert.ok(dir === s.app || path.dirname(dir) === s.deps.scratch, dir);
  await ask(s.cloud, '00000000-0000-4000-8000-000000000003', { subfolder: 'web/missing' });
  assert.equal(asked[8], path.join(s.app, 'web', 'missing'), 'one that is only missing is, for the folders above it');
});

test("a copy whose folder is a link now isn't used, looked in or cleared", async () => {
  for (const to of ['elsewhere', 'nothing']) {
    let time = 0;
    const s = make({ now: () => time, thread: () => 'archived' });
    const theirs = path.join(root, `linked-${to}`);
    if (to === 'elsewhere') execFileSync('git', ['init', '-q', path.join(theirs, 'web')]);
    const a = await ask(s.cloud, ID);
    const top = topOf(a);
    fs.rmSync(top, { recursive: true });
    fs.symlinkSync(theirs, top);
    time += 10 * 60_000;
    const again = (await s.cloud.prepare({ id: ID, repo: REPO, logins: LOGINS })) as { state: string; message?: string };
    assert.equal(again.state, 'failed', to);
    assert.match(again.message!, /something else is where its folder was/);
    assert.match(keptBy(await s.cloud.leave(ID, a.cwd)), /something else is where/);
    time += 25 * 3600_000;
    await s.cloud.sweep();
    assert.equal(fs.readlinkSync(top), theirs);
  }
});

test("a repo whose main branch was renamed starts on the new one, and one Cloud can't tell that of doesn't start empty", async () => {
  const s = make();
  await ask(s.cloud, ID);
  git(s.bare, 'branch', '-m', 'main', 'trunk');
  const unknown = new CloudFolders({ ...s.deps, defaultBranch: async () => undefined }, SLOW);
  const no = (await unknown.prepare({ id: OTHER, repo: REPO, logins: LOGINS })) as { state: string; message?: string };
  assert.equal(no.state, 'failed');
  assert.match(no.message!, /main isn't on origin, and Cloud couldn't tell which/);
  assert.deepEqual([fs.existsSync(`${s.app}-9c858901`), s.cloud.copyAt(`${s.app}-9c858901`)], [false, undefined]);
  const b = await ask(s.cloud, OTHER);
  assert.deepEqual([b.note, git(b.cwd, 'branch', '--show-current')], ["main isn't on origin, so this started on trunk.", 'trunk']);
  // Nothing in it at all is another matter.
  const origin = 'https://github.com/me/empty';
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', s.at(origin)]);
  const c = await ask(s.cloud, ID.replace('3', '4'), { origin, subfolder: '' });
  assert.deepEqual([c.state, c.note], ['ready', "main isn't on origin, so this started with no files."]);
});

test('one brought back is made again in the same place, on the branch it was on', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  git(a.cwd, 'checkout', '-q', '-b', 'mine');
  commit(a.cwd, 'done');
  git(a.cwd, 'push', '-q', s.bare, 'mine');
  await s.cloud.leave(ID, a.cwd);
  const again = new CloudFolders(s.deps, SLOW);
  assert.deepEqual(again.copyAt(a.cwd), { dir: `${s.app}-3b241101`, base: s.app, gone: true });
  await assert.rejects(new CloudFolders({ ...s.deps, fetch: async () => ({ ok: false, code: 1, stdout: '', stderr: 'no network' }) }, SLOW).restore(a.cwd), /couldn't fetch me\/app/);
  assert.deepEqual(await again.restore(a.cwd), { dir: `${s.app}-3b241101`, cwd: a.cwd, branch: 'mine' });
  assert.ok(fs.existsSync(path.join(a.cwd, 'done')));
  assert.equal(await again.restore(a.cwd), undefined, 'already there');
  // Its branch merged and deleted since: the one it began on.
  await again.leave(ID, a.cwd);
  git(s.bare, 'update-ref', '-d', 'refs/heads/mine');
  assert.equal((await again.restore(a.cwd))!.branch, 'main');
  // Its part of the repo has become a link: only one that stays in the copy is worked in.
  const top = topOf(a);
  for (const [to, cwd] of [[root, top], ['beside', a.cwd]] as const) {
    fs.rmSync(path.join(top, 'web'), { recursive: true });
    fs.symlinkSync(to, path.join(top, 'web'));
    write(top, 'beside/one');
    git(top, 'add', '.');
    git(top, 'commit', '-q', '-m', 'linked');
    git(top, 'push', '-q', s.bare, 'HEAD:main');
    assert.equal(keptBy(await again.leave(ID, top)), 'it went');
    assert.equal((await again.restore(a.cwd))!.cwd, cwd);
  }
});

test('what a thread that never came left is cleared a day later, and so is one that had to stay', async () => {
  let time = 0;
  let is: 'open' | 'archived' | undefined;
  const s = make({ now: () => time, thread: () => is });
  const a = await ask(s.cloud, ID);
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd), 'its thread may be on its way');
  time += 25 * 60 * 60_000;
  is = 'open';
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd));
  is = 'archived';
  fs.writeFileSync(path.join(a.cwd, 'new'), 'x');
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd));
  fs.rmSync(path.join(a.cwd, 'new'));
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd), 'looked at once a day');
  time += 25 * 60 * 60_000;
  await s.cloud.sweep();
  assert.ok(!fs.existsSync(a.cwd));
  time += 25 * 60 * 60_000;
  await s.cloud.sweep();
  assert.equal(s.cloud.copyAt(a.cwd)?.gone, true, 'an archived thread can still come back');
  is = undefined;
  await s.cloud.sweep();
  assert.equal(s.cloud.copyAt(a.cwd)?.gone, true, 'and its history is still kept');
  time += 14 * 24 * 60 * 60_000;
  await s.cloud.sweep();
  assert.deepEqual([s.cloud.copyAt(a.cwd), fs.readdirSync(s.deps.saved)], [undefined, []]);
});

test("one that can't be cleared doesn't keep the others", async () => {
  let time = 0;
  const s = make({ now: () => time, thread: () => 'archived', uses: (dir) => { if (dir.endsWith('3b241101')) throw new Error('broken'); return undefined; } });
  const [a, b] = [await ask(s.cloud, ID), await ask(s.cloud, OTHER)];
  time += 25 * 3600_000;
  await assert.rejects(s.cloud.sweep(), /3b241101.*broken/);
  assert.deepEqual([fs.existsSync(a.cwd), fs.existsSync(b.cwd)], [true, false]);
});

test('one asked for again as others are cleared stays', async () => {
  let time = 0;
  const s = make({ now: () => time, thread: () => undefined });
  const [, b] = [await ask(s.cloud, ID), await ask(s.cloud, OTHER)];
  time += 25 * 60 * 60_000;
  let again: Promise<Ready> | undefined;
  const cloud: CloudFolders = new CloudFolders({ ...s.deps, fetch: (...x) => ((again ??= ask(cloud, OTHER)), s.deps.fetch(...x)) }, SLOW);
  await cloud.sweep();
  assert.equal((await again)!.cwd, b.cwd);
  assert.deepEqual([cloud.copyAt(`${s.app}-3b241101`), fs.existsSync(b.cwd)], [{ dir: `${s.app}-3b241101`, base: s.app, gone: true }, true]);
  // Nor does another thread's leaving take it before its own has come.
  assert.match(keptBy(await cloud.leave('another', b.cwd)), /about to start/);
});

test("a thread's copy goes with an archive, comes back with its next message, and goes with a delete", async () => {
  const h = makeHarness();
  const notices: string[] = [];
  h.runner.onNotification((n) => void (n.method === 'runner.notice' && notices.push(n.params.message)));
  const s = make({ thread: (id) => (h.runner.has(id) ? (h.runner.get(id).archivedAt ? 'archived' : 'open') : undefined), uses: (dir, except) => h.runner.folderUse(dir, except) });
  h.runner.ownCopies = s.cloud;
  const until = async (what: string, is: () => boolean) => {
    for (let i = 0; i < 6000 && !is(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(is(), what);
  };
  const { cwd } = await ask(s.cloud, ID);
  const t = h.runner.create({ id: ID, text: 'go', cwd, fromMac: { messageId: 'm' } }).thread;
  await until('started', () => h.adapter.sessions.length === 1);
  h.adapter.last.result();
  const notes = () => JSON.stringify(h.runner.events(t.id).events);
  h.runner.update({ threadId: t.id, archived: true });
  await until('gone', () => !fs.existsSync(cwd) && !s.cloud.busy());
  await until('said', () => notes().includes("Removed this thread's copy"));
  h.runner.send(t.id, 'and now');
  await until('carried on', () => h.adapter.sessions.length === 2);
  assert.ok(fs.existsSync(cwd));
  assert.equal(h.runner.get(t.id).cwd, cwd);
  await until('told', () => JSON.stringify(h.adapter.last.sent).includes('has just been made again'));
  assert.match(notes(), /again at .* on main as origin has it now/);
  h.adapter.last.result();
  // Two threads in it, archived: it stays while a hook of either runs.
  h.runner.update({ threadId: t.id, archived: true });
  await until('gone again', () => !fs.existsSync(cwd) && !s.cloud.busy());
  h.runner.send(t.id, 'once more');
  await until('back', () => h.adapter.sessions.length === 3);
  h.adapter.sessions.at(-1)!.result();
  const beside = '00000000-0000-4000-8000-000000000001';
  h.runner.create({ id: beside, text: 'go', cwd, fromMac: { messageId: 'm' } });
  await until('started beside it', () => h.adapter.sessions.length === 4);
  h.adapter.sessions.at(-1)!.result();
  const rt = h.runner.threads.get(beside)!.rt;
  rt.hooksRunning = 1;
  h.runner.update({ threadId: beside, archived: true });
  h.runner.update({ threadId: t.id, archived: true });
  await until('looked at', () => notes().includes('stays: another thread is using it'));
  assert.ok(fs.existsSync(cwd));
  // Deleted, it waits for the same.
  const st = h.runner.threads.get(beside)!;
  h.runner.delete(beside);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fs.existsSync(cwd) && !s.cloud.busy());
  rt.hooksRunning = 0;
  h.runner.archiveWhenGone(st);
  await until('gone with the last of them', () => !fs.existsSync(cwd) && !s.cloud.busy());

  const other = await ask(s.cloud, OTHER);
  h.runner.create({ id: OTHER, text: 'go', cwd: other.cwd, fromMac: { messageId: 'm' } });
  fs.writeFileSync(path.join(other.cwd, 'new'), 'x');
  await until('started', () => h.adapter.sessions.length === 5);
  h.runner.delete(OTHER);
  await until('looked at too', () => notices.some((n) => /stays: it has changes/.test(n)));
  assert.ok(fs.existsSync(other.cwd));
});

test("a thread is told when Cloud couldn't clear up its copy", async () => {
  const h = makeHarness();
  h.runner.ownCopies = { copyAt: () => undefined, restore: async () => undefined, leave: async () => { throw new Error('no space left'); } };
  const t = h.runner.create({ text: 'go', cwd: root }).thread;
  await tick();
  h.adapter.last.result();
  h.runner.update({ threadId: t.id, archived: true });
  await tick(20);
  assert.match(JSON.stringify(h.runner.events(t.id).events), /stays: Cloud couldn't clear it up \(no space left\)/);
});

test('what a thread left running in a folder still uses it once the thread has moved', async () => {
  const [from, to] = ['from', 'to'].map((d) => path.join(root, d));
  fs.mkdirSync(to);
  fs.mkdirSync(from);
  for (const name of ['action', 'hook']) fs.writeFileSync(path.join(from, `${name}.sh`), `touch ${name}-on; while [ ! -e ${name}-off ]; do sleep 0.05; done\n`);
  const h = makeHarness(undefined, {}, { accounts: new FakeAccounts(withCodex()), actionShell: ['/bin/sh', '-c'] });
  let later = 0;
  const plugins = pluginsFor(h, undefined, () => Date.now() + later);
  const id = plugins.turnOn('slow', {
    contributions: [
      { id: 'slow', kind: 'button', title: 'Slow', run: ['sh', 'action.sh'] },
      { id: 'check', kind: 'afterTurn', title: 'Check', run: ['sh', 'hook.sh'], tell: 'never' },
    ],
  });
  plugins.start(id, from);
  const until = async (what: string, is: () => boolean) => {
    for (let i = 0; i < 3000 && !is(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(is(), what);
  };
  const uses = () => [from, to].map((d) => h.runner.folderUse(d));
  const t = h.runner.create({ text: 'go', cwd: from, accountId: 'codex-main' }).thread;
  await until('started', () => h.codex.sessions.length === 1);
  await h.runner.patchesIdle();
  const move = (cwd: string) => h.runner.update({ threadId: t.id, cwd });
  move(to);
  assert.deepEqual(uses(), ['working', 'working'], 'its turn goes on where it was');
  move(from);
  h.runner.get(t.id);
  await h.runner.patchesIdle();
  h.codex.last.result();
  await until('the hook runs', () => fs.existsSync(path.join(from, 'hook-on')));
  move(to);
  h.codex.last.kill();
  await tick();
  assert.deepEqual([h.runner.threads.get(t.id)!.rt.session, uses()], [undefined, ['working', 'working']], 'its hook does too');
  fs.writeFileSync(path.join(from, 'hook-off'), '');
  await until('the hook is over', () => !h.runner.threads.get(t.id)!.rt.hooksRunning);
  assert.deepEqual(uses(), [undefined, 'working']);
  move(from);
  h.runner.get(t.id);
  await h.runner.patchesIdle();
  // Its button has just come back, and one that has takes no press for a moment.
  later = 60_000;
  const action = h.runner.runAction(t.id, `plugin.${id}.slow`);
  await until('the action runs', () => fs.existsSync(path.join(from, 'action-on')));
  move(to);
  assert.deepEqual(uses(), ['working', 'working'], 'and its action');
  fs.writeFileSync(path.join(from, 'action-off'), '');
  await action;
  assert.deepEqual(uses(), [undefined, 'working']);
});
