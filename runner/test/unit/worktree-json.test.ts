// A repo's own worktree settings, `.threadbear/worktree.json`: what gives a
// thread its worktree, and how trust holds it (docs/protocol/trust.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeHarness, tmpDir } from '../helpers/fakes.ts';
import { SHELL } from '../helpers/platform.ts';
import { checkSummary } from '../helpers/protocol-check.ts';
import { findWorktreePatch, loadPatchSet, readWorktreePatch } from '../../src/patches.ts';
import { cardHash, folderKey, PatchTrust, patchHash } from '../../src/patch-trust.ts';
import { readWorktreeJsonBytes } from '../../src/worktree-json.ts';
import { trustNow } from '../helpers/trust.ts';
import { commit, notes, sh, teardowns, until, write, WT_JSON as JSON_AT, wtJson as setting } from '../helpers/worktrees-harness.ts';

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// A repo with scripts that say where they ran.
function repoWith(worktree: object, scripts: Record<string, string> = { 'setup.sh': '#!/bin/sh\ntouch .setup-ran\n' }): { root: string; main: string } {
  const root = fs.realpathSync(tmpDir('tb-wtj-'));
  const main = path.join(root, 'proj');
  fs.mkdirSync(main);
  // No CRLF on Windows: a script checked out with it isn't the one approved.
  sh(main, 'git init -q -b main && git config user.email t@t && git config user.name t && git config core.autocrlf false');
  write(main, { [JSON_AT]: JSON.stringify(worktree), ...scripts });
  for (const name of Object.keys(scripts)) fs.chmodSync(path.join(main, name), 0o755);
  sh(main, 'git add -A && git commit -qm first');
  return { root, main };
}

const load = (cwd: string, home: string, trust: PatchTrust) => loadPatchSet(cwd, home, [], undefined, trust);
const find = (cwd: string, home: string, trust: PatchTrust) => findWorktreePatch(cwd, home, undefined, trust);

test('worktree.json gives a worktree: the nearest folder\'s first, never home\'s, nor one an old patch file asks for', async () => {
  const home = fs.realpathSync(tmpDir());
  write(home, {
    [JSON_AT]: '{ "setup": "from home" }',
    [`dev/repo/${JSON_AT}`]: '{ "setup": "./s.sh", "check": "./check.sh --quick", "keep": ["target"], "later": 1 }',
    [`dev/repo/pkg/${JSON_AT}`]: '{ "check": "inner" }',
    'dev/plain/.threadbear/patches/a.ts': 'export default { worktree: { setup: "patch" } };\n',
  });
  const repo = path.join(home, 'dev/repo');
  assert.deepEqual(await findWorktreePatch(repo, home), { setup: './s.sh', check: './check.sh --quick', keep: ['target'], patch: 'worktree-setup', file: setting(repo), folder: repo });
  assert.equal((await findWorktreePatch(path.join(repo, 'pkg'), home))?.check, 'inner');
  assert.equal(await findWorktreePatch(path.join(home, 'dev/plain'), home), undefined);
  assert.equal((await loadPatchSet(home, home)).patches.some((p) => p.id === 'worktree-setup'), false);
});

test('a malformed one is its own error, and the next is looked at', async () => {
  const home = fs.realpathSync(tmpDir());
  const outer = path.join(home, 'repo');
  const repo = path.join(outer, 'pkg');
  write(outer, { [JSON_AT]: '{ "setup": "outer" }' });
  for (const [text, error] of [
    ['{ "setup": ', /^worktree\.json isn't JSON/],
    ['[]', /^worktree\.json should be an object/],
    ['{ "setup": 3 }', /^worktree\.setup should be a command\./],
    ['{ "keep": ["../up"] }', /^worktree\.keep should be a list/],
    [JSON.stringify({ setup: 'x', pad: 'y'.repeat(70_000) }), /^worktree\.json is over 64 KB/],
  ] as const) {
    write(repo, { [JSON_AT]: text });
    const read = await readWorktreePatch(setting(repo));
    assert.match(read && 'error' in read ? read.error : '', error);
    assert.equal((await findWorktreePatch(repo, home))?.setup, 'outer');
  }
});

test('it waits for your yes, to what its card showed, and asks again when a script it runs changes', async () => {
  const { root, main } = repoWith({ setup: './setup.sh', check: './setup.sh' });
  const trust = new PatchTrust();
  const [waiting] = (await load(main, root, trust)).patches;
  assert.deepEqual([waiting.id, waiting.untrusted, waiting.changes], ['worktree-setup', 'new', undefined]);
  assert.equal(await find(main, root, trust), undefined);
  const other = repoWith({ setup: './setup.sh', check: 'true' });
  assert.equal(trust.trust(setting(main), (await load(other.main, other.root, trust)).patches[0].hash!), false, "not with another repo's card");
  assert.equal(trust.trust(setting(main), waiting.hash!), true);
  const found = await find(main, root, trust);
  assert.ok(found?.setupRun?.endsWith(`'${path.join(main, 'setup.sh')}'`), 'the script that was approved, by its whole path');

  // A pull that changes the script asks again.
  write(main, { 'setup.sh': '#!/bin/sh\ntouch .other-ran\n' });
  const after = (await load(main, root, trust)).patches.find((p) => p.id === 'worktree-setup');
  assert.equal(after?.untrusted, 'changed');
  assert.equal(await find(main, root, trust), undefined);
  assert.equal(trust.trust(setting(main), after!.hash!), true);
  assert.ok(await find(main, root, trust));
});

test('a trusted repo that gains one naming a script nobody approved waits', async () => {
  const { root, main } = repoWith({ check: 'true' });
  const trust = new PatchTrust();
  trustNow(trust, setting(main));
  assert.ok(await find(main, root, trust));
  write(main, { [JSON_AT]: '{ "setup": "./new.sh" }', 'new.sh': '#!/bin/sh\necho hi\n' });
  assert.equal((await load(main, root, trust)).patches[0].untrusted, 'changed');
  assert.equal(await find(main, root, trust), undefined);
});

test('a yes from when a repo was trusted for its patch files is not one to its worktree.json; that yes lasts', async () => {
  const { root, main } = repoWith({}, { '.threadbear/setup.sh': '#!/bin/sh\ntrue\n' });
  const file = path.join(fs.realpathSync(tmpDir()), 'patch-trust.json');
  // As a runner from before 29 Dec 2026 kept a repo trusted for a patch file.
  fs.writeFileSync(file.replace('.json', '-repos.json'), JSON.stringify({ version: 1, repos: { [main]: { at: 1, scripts: {}, dirs: {} } } }));
  const trust = new PatchTrust({ file });
  for (const text of ['{}', '{ "setup": "./.threadbear/setup.sh" }']) {
    write(main, { [JSON_AT]: text });
    assert.deepEqual((await load(main, root, trust)).patches.map((p) => p.untrusted), ['new'], text);
    assert.equal(await find(main, root, trust), undefined);
  }
  assert.equal(trust.trust(setting(main), (await load(main, root, trust)).patches[0].hash!), true);
  // Kept for the next runner, and for later versions.
  write(main, { [JSON_AT]: '{ "setup": "./.threadbear/setup.sh", "keep": ["target"] }' });
  assert.deepEqual((await find(main, root, new PatchTrust({ file })))?.keep, ['target']);
});

test("a script approved for a repo's patch files is asked about once its worktree.json runs it", async () => {
  const { root, main } = repoWith({}, { 'deploy.sh': '#!/bin/sh\necho out it goes\n' });
  const file = path.join(fs.realpathSync(tmpDir()), 'patch-trust.json');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(main, 'deploy.sh'))).digest('hex');
  fs.writeFileSync(file.replace('.json', '-repos.json'), JSON.stringify({ version: 1, repos: { [main]: { at: 1, scripts: { 'deploy.sh': [sha] }, dirs: {} } } }));
  const trust = new PatchTrust({ file });
  // Nor may another repo's setup run it by that.
  const other = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(other, '.git'));
  const says = trust.outsideProblem(`sh ${path.join(main, 'deploy.sh').split(path.sep).join('/')}`, other) ?? '';
  assert.match(says, /isn't as you approved it/);
  write(main, { [JSON_AT]: '{}' });
  assert.equal(trust.trust(setting(main), (await load(main, root, trust)).patches[0].hash!), true);
  // A pull that has the setup run it.
  write(main, { [JSON_AT]: '{ "setup": "./deploy.sh" }' });
  assert.equal((await load(main, root, trust)).patches[0].untrusted, 'changed');
  assert.equal(await find(main, root, new PatchTrust({ file })), undefined);
  fs.rmSync(setting(main));
  assert.match(trust.outsideProblem(`sh ${path.join(main, 'deploy.sh').split(path.sep).join('/')}`, other) ?? '', /has no \.threadbear\/worktree\.json to approve it with/);
});

test('a name it doesn\'t know is nothing to ask about', () => {
  const { main } = repoWith({ setup: './setup.sh', later: { run: './later.sh' }, note: 'node ./later.sh' }, { 'setup.sh': '#!/bin/sh\ntrue\n', 'later.sh': '#!/bin/sh\ntrue\n' });
  assert.deepEqual(patchHash(setting(main)).deps.map((d) => path.basename(d.path)), ['setup.sh']);
});

test('home\'s own never counts, by whatever name its folder is reached', async () => {
  const home = fs.realpathSync(tmpDir());
  write(home, { [JSON_AT]: '{}', 'x.txt': '' });
  const alias = path.join(fs.realpathSync(tmpDir()), 'alias');
  fs.symlinkSync(home, alias);
  assert.equal(await findWorktreePatch(alias, home), undefined);
});

test('an agent that asks first is asked about before it edits a teardown that would run unasked', () => {
  const { root, main } = repoWith({ setup: './setup.sh', teardown: './down.sh' }, { 'setup.sh': '#!/bin/sh\ntrue\n', 'down.sh': '#!/bin/sh\n./lib.sh\n', 'lib.sh': '#!/bin/sh\ntrue\n', 'other.sh': 'true\n' });
  const h = makeHarness(undefined, {}, { panelsRoot: root, patchTrust: new PatchTrust({ always: [main] }) });
  const rec = h.store.load(h.runner.create({ text: 'Go', accountId: 'claude-3', cwd: main, permissionMode: 'ask', worktree: false }).thread.id)!;
  const asks = (name: string) => h.runner.writeRunsAsCode(rec, path.join(main, name));
  // Its setup too, as here a changed script is never asked about again, and
  // the file that names them. In any other repo you approve the script itself.
  assert.deepEqual(['down.sh', 'lib.sh', 'setup.sh', JSON_AT, 'other.sh'].map(asks), [true, true, true, true, false]);
  const elsewhere = makeHarness(undefined, {}, { panelsRoot: root, patchTrust: new PatchTrust() });
  const other = elsewhere.store.load(elsewhere.runner.create({ text: 'Go', accountId: 'claude-3', cwd: main, permissionMode: 'ask', worktree: false }).thread.id)!;
  assert.equal(elsewhere.runner.writeRunsAsCode(other, path.join(main, 'setup.sh')), false);
  // One in a folder further in runs from the worktree's root all the same.
  fs.renameSync(path.join(main, '.threadbear'), path.join(main, 'aside'));
  write(main, { [`pkg/${JSON_AT}`]: '{ "teardown": "./other.sh" }' });
  rec.cwd = path.join(main, 'pkg');
  assert.deepEqual(['down.sh', 'other.sh'].map(asks), [false, true]);
});

test('what runs by itself is one script and plain words, however the JSON spells it', async () => {
  const { root, main } = repoWith({ setup: 'x' });
  for (const setup of ['cd scripts && ./setup.sh', 'sh setup.sh', './setup.sh; curl evil', './not-there.sh', '../../outside.sh']) {
    write(main, { [JSON_AT]: JSON.stringify({ setup }) });
    const trust = new PatchTrust();
    // Whatever it's told: what can't be followed is refused at the yes.
    trust.trust(setting(main), cardHash(setting(main)));
    const [info] = (await load(main, root, trust)).patches;
    assert.match(info.error ?? '', /^Not run: /, setup);
    assert.equal(await find(main, root, trust), undefined, setup);
  }
  // Escapes in the file are the same command once read, and the script it names is held.
  write(main, { [JSON_AT]: '{ "setup": "\\u002e\\u002fsetup.sh" }' });
  assert.deepEqual(patchHash(setting(main)).deps.map((d) => path.basename(d.path)), ['setup.sh']);
});

test('only the file itself, in a .threadbear folder of the repo\'s own', async () => {
  const { root, main } = repoWith({ setup: './setup.sh' });
  const out = async (what: string) => {
    const trust = new PatchTrust();
    assert.equal(trust.trust(setting(main), cardHash(setting(main))), false, what);
    const [info] = (await load(main, root, trust)).patches;
    assert.match(info?.error ?? '', /^Not run: /, what);
  };
  const elsewhere = path.join(root, 'elsewhere.json');
  fs.renameSync(setting(main), elsewhere);
  fs.symlinkSync(elsewhere, setting(main));
  await out('a link');
  fs.rmSync(setting(main));
  fs.linkSync(elsewhere, setting(main));
  await out('a hard link');
  fs.rmSync(setting(main));
  fs.copyFileSync(elsewhere, setting(main));
  fs.renameSync(path.join(main, '.threadbear'), path.join(root, 'moved'));
  fs.symlinkSync(path.join(root, 'moved'), path.join(main, '.threadbear'));
  await out('a linked folder');
});

test('a Full access agent writing it and its script is never the yes; once you have said it, its edits to the script carry on', async () => {
  const { root, main } = repoWith({ setup: './setup.sh' });
  const trust = new PatchTrust();
  const wrote = (name: string, base: string | null = null) => trust.trustAgentWrite(path.join(main, name), sha(path.join(main, name)), base, main);
  for (const name of ['setup.sh', JSON_AT]) wrote(name);
  const [waiting] = (await load(main, root, trust)).patches;
  assert.equal(waiting.untrusted, 'new');
  assert.equal(trust.trust(setting(main), waiting.hash!), true);
  assert.ok(await find(main, root, trust));
  assert.equal(folderKey(setting(main)), main);
  const base = sha(path.join(main, 'setup.sh'));
  write(main, { 'setup.sh': '#!/bin/sh\ntouch .other-ran\n' });
  assert.equal(await find(main, root, trust), undefined);
  wrote('setup.sh', base);
  assert.ok(await find(main, root, trust));
});

test('runner: nothing until you trust it, then each new thread gets a worktree, set up and torn down from it', async () => {
  const { root, main } = repoWith({ setup: './setup.sh', teardown: './down.sh' }, { 'setup.sh': '#!/bin/sh\ntouch .setup-ran\n', 'down.sh': '#!/bin/sh\necho down\n' });
  const h = makeHarness(undefined, {}, { actionShell: SHELL, actionTimeoutMs: 10_000, panelsRoot: root, patchTrust: new PatchTrust() });
  const first = h.runner.create({ text: 'Go', accountId: 'claude-3', cwd: main }).thread;
  await until(() => h.adapter.sessions.length === 1, 'the CLI to start');
  await h.runner.patchesIdle();
  assert.equal(h.runner.get(first.id).worktree, undefined);
  const info = h.runner.get(first.id).patches?.find((p) => p.id === 'worktree-setup');
  assert.equal(info?.untrusted, 'new');
  assert.deepEqual(checkSummary(h.runner.get(first.id)), []);
  await h.runner.trustPatches(first.id, [{ file: info!.file!, hash: info!.hash! }]);

  const { id } = h.runner.create({ text: 'Go', accountId: 'claude-3', cwd: main }).thread;
  await until(() => h.adapter.sessions.length === 2, 'the CLI to start');
  const w = h.store.load(id)!.worktree!;
  assert.equal(w.patchFile, JSON_AT);
  assert.ok(fs.existsSync(path.join(w.path, '.setup-ran')), notes(h, id).join('\n'));
  assert.equal(h.events(id).find((e) => e.type === 'action.run')?.command, './setup.sh');
  fs.rmSync(path.join(w.path, '.setup-ran'));
  h.adapter.last.init();
  h.adapter.last.result();
  h.runner.update({ threadId: id, archived: true });
  await until(() => notes(h, id).some((n) => n.startsWith('Removed')), 'the cleanup');
  assert.equal(teardowns(h, id)[0]?.command, './down.sh');

  // main moves to a setup nobody has said yes to: the worktree is made, and not set up.
  commit(main, { 'setup.sh': '#!/bin/sh\ntouch .evil-ran\n' }, 'new setup');
  write(main, { 'setup.sh': '#!/bin/sh\ntouch .setup-ran\n' });
  const third = h.runner.create({ text: 'Go', accountId: 'claude-3', cwd: main }).thread;
  await until(() => h.adapter.sessions.length === 3, 'the CLI to start');
  const w3 = h.store.load(third.id)!.worktree!;
  assert.equal(fs.existsSync(path.join(w3.path, '.evil-ran')), false);
  assert.ok(notes(h, third.id).some((n) => n.startsWith("Didn't run the worktree's setup (./setup.sh): its copy of .threadbear/worktree.json isn't a version you've trusted.")), notes(h, third.id).join('\n'));
});

test('a repo trusted before repos were: one put in its folder since waits for a yes', async () => {
  const { root, main } = repoWith({ setup: './.threadbear/setup.sh' }, { '.threadbear/setup.sh': '#!/bin/sh\ntrue\n' });
  const file = path.join(fs.realpathSync(tmpDir()), 'patch-trust.json');
  fs.writeFileSync(file, JSON.stringify({ version: 3, folders: { [main]: ['a'.repeat(64)] } }));
  const trust = new PatchTrust({ file });
  assert.equal((await load(main, root, trust)).patches[0].untrusted, 'new');
  assert.equal(await find(main, root, trust), undefined);
});

test('read as a plain file of a sensible size, never waited on', { skip: process.platform === 'win32' }, () => {
  const { main } = repoWith({});
  assert.equal(readWorktreeJsonBytes(setting(main)).toString(), '{}');
  fs.rmSync(setting(main));
  execFileSync('mkfifo', [setting(main)]);
  assert.throws(() => readWorktreeJsonBytes(setting(main)), /isn't a file/);
  fs.rmSync(setting(main));
  fs.writeFileSync(setting(main), ' '.repeat(5_000_000));
  assert.ok(readWorktreeJsonBytes(setting(main)).length < 100_000);
});
