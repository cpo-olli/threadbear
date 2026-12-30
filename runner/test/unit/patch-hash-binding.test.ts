// Ways the hash of a trusted file failed to bind what runs (Gautam's Claude
// Security scan, 6 Nov 2026: F11, F17, F18, F19, F20, F28), found on patches
// and played here on a worktree.json, which is hashed the same way. Each test
// plays the report's exploit scenario and the variants its fix names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { tmpDir } from '../helpers/tmp.ts';
import { IS_WINDOWS, shPath, skipOnWindows } from '../helpers/platform.ts';
import { trustNow } from '../helpers/trust.ts';
import { WORKTREE, WT_JSON, wtJson } from '../helpers/worktrees-git.ts';
import { namedPaths, scanModule } from '../../src/module-scan.ts';
import { loadPatchSet } from '../../src/patches.ts';
import { folderKey, PatchTrust, patchHash } from '../../src/patch-trust.ts';
import { makeRecipeToShell, rcConfig, Reads, reachOf, reachOfCommand, setsMakeShell, yamlListItems } from '../../src/script-trust.ts';

const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString();

// Files under `folder`, made with their folders.
function write(folder: string, files: Record<string, string>): void {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), body);
    // Windows scans a file the first time it is read after it is written,
    // which took 250 ms for a 300 KB one: read here, not in what is timed.
    if (IS_WINDOWS) fs.readFileSync(path.join(folder, name));
  }
}

// Follow options as patchHash gives them, for script-trust on its own.
const follow = (folder: string) => ({
  folder: fs.realpathSync(folder),
  top: fs.realpathSync(folder),
  scanJs: (src: string, file: string) => {
    const s = scanModule(src, file);
    return { specifiers: s.specifiers, strings: s.strings, ...(s.problem ? { problem: s.problem.code } : {}) };
  },
  resolveImport: (dir: string, spec: string) => path.resolve(dir, spec),
  namedPaths,
});

// CPU time, not the clock's: a busy Mac takes a test process off the CPU
// for whole seconds, which the clock counts and this doesn't. Windows only
// moves a process's CPU time in ticks of about 16 ms, so a pass of a few ms
// reads as 0 and the limit below falls to its fixed part; there the clock's
// time is used instead.
const timed = <T>(fn: () => T): { ms: number; out: T } => {
  if (IS_WINDOWS) {
    const t = performance.now();
    const out = fn();
    return { ms: performance.now() - t, out };
  }
  const t = process.cpuUsage();
  const out = fn();
  const d = process.cpuUsage(t);
  return { ms: (d.user + d.system) / 1000, out };
};

// Fails when `fn` takes far longer than `ref`, linear work over the same
// input (the quickest of three). Fixed limits don't hold here: tests run
// at background priority, and on a busy Mac the same parse took 73 ms at
// full speed and 10 s in the background. Both move together, while the
// quadratic regexes this replaces took thousands of times one pass
// (minutes at these sizes). At full speed, each parse below takes well
// under 100 ms. On Windows the lexer ran 400 to 1,100 ms over a 40 KB script
// against under 2 ms for the plain pass, beyond a limit of 200 times, so the
// limit there is three times as wide and counts the pass as at least 3 ms:
// still far short of what a quadratic one took.
// Up to three tries: a busy Mac (a build or another suite running) can
// stall one timing for a second, which failed the runner's build of main
// on 6 Nov with this test passing alone. Quadratic work is slow every
// time, so one quick try is enough to show it's linear.
function assertLinear<T>(label: string, ref: () => unknown, fn: () => T, factor = 50): T {
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = Math.min(timed(ref).ms, timed(ref).ms, timed(ref).ms);
    const { ms, out } = timed(fn);
    const limit = IS_WINDOWS ? 3 * factor * Math.max(base, 3) + 50 : factor * base + 50;
    if (ms < limit) return out;
    last = `${label}: ${Math.round(ms)} ms, against ${Math.round(base)} ms for one pass`;
  }
  assert.fail(`${last} (three tries)`);
}

// The same for a shell script's parse, measured against itself on an eighth
// of the input: 8 times the work when linear, 64 when quadratic, so 16 splits
// them. A cheap stand-in for lexing (mapping each character to an object) is
// no reference here: the JIT took it from 12 ms to 2 by the end of this file
// while the parse stayed about 300, which failed the release build 2 runs in 3.
// A second try, as a process can land on a slower core; quadratic fails both.
function assertScriptLinear(label: string, folder: string, n: number, script: (n: number) => string): void {
  const parse = (size: number) => {
    write(folder, { 'a.sh': script(size) });
    return () => reachOf(path.join(folder, 'a.sh'), follow(folder));
  };
  const small = parse(Math.floor(n / 8));
  const limit = 16 * Math.min(timed(small).ms, timed(small).ms, timed(small).ms) + 50;
  const full = parse(n);
  let ms = timed(full).ms;
  if (ms >= limit) ms = timed(full).ms;
  assert.ok(ms < limit, `${label}: ${Math.round(ms)} ms, over ${Math.round(limit)} ms, 16 times an eighth of the input`);
}

// One plain pass over a text: its lines, and its characters one by one
// (the parsers that replaced regexes walk a line a character at a time).
const pass = (text: string) => () => {
  let n = 0;
  for (const l of text.split('\n')) n += l.trimStart().indexOf('=');
  let out = '';
  for (let i = 0; i < text.length; i++) out += text[i] === '$' ? '$' : text[i];
  return n + out.length;
};

// A real temp folder: script-trust compares real paths (/var is /private/var).
const realTmp = () => fs.realpathSync(tmpDir());

// ---- F11: the hash's encoding ----

test("F11: two different file sets that version 2's newline-joined encoding hashed alike hash apart, and a path with a newline can't be trusted at all", skipOnWindows("Windows can't make a file or folder with a newline in its name"), () => {
  const folder = path.join(tmpDir(), 'repo');
  fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
  const evil = 'echo evil\n';
  const hex = sha256(evil);
  const odd = `lib.sh ${hex}\nz`;
  // A setup script that sources ./lib.sh if it's there, a check naming the
  // odd folder's k.sh, and ./z/k.sh.
  write(folder, {
    [WT_JSON]: WORKTREE({ setup: './a-setup.sh', check: `'./${odd}/k.sh'`, teardown: './z/k.sh' }),
    'a-setup.sh': '#!/bin/sh\n[ -f ./lib.sh ] && . ./lib.sh\n',
  });
  const file = wtJson(folder);
  // Version 2's hash, made from a patchHash's files the way it was.
  const v2 = (h: ReturnType<typeof patchHash>) => {
    const dir = path.dirname(h.root);
    const lines = h.deps.map((d) => `${path.relative(dir, d.path)} ${d.sha256 ?? 'missing'}`).sort();
    return sha256(Buffer.from(['threadbear-patch-2', h.own, ...lines].join('\n')));
  };

  // Version A: k.sh in a folder named "lib.sh <hex>\nz", and no lib.sh.
  write(folder, { [`${odd}/k.sh`]: 'true\n' });
  const a = patchHash(file);
  assert.ok(a.deps.some((d) => d.path.endsWith(`${odd}/k.sh`)), 'the odd path is followed');
  assert.match(a.incomplete ?? '', /newline or another control character/);

  // Version B: that folder gone, .threadbear/z/k.sh and an evil lib.sh.
  fs.rmSync(path.join(folder, odd), { recursive: true });
  write(folder, { '.threadbear/z/k.sh': 'true\n', 'lib.sh': evil });
  const b = patchHash(file);
  assert.equal(b.incomplete, undefined);
  assert.equal(v2(a), v2(b), "version 2's encoding couldn't tell them apart");
  assert.notEqual(a.hash, b.hash);

  // So trusting A (were it allowed) or A's version 2 hash doesn't trust B.
  const trust = new PatchTrust();
  trust.trust(file, v2(a));
  trust.trust(file, a.hash);
  return trust.check(file).then((v) => assert.equal(v.trusted, false));
});

// ---- F17, F18, F19: pre-trust hashing in linear time ----

test('F17: an .npmrc, .yarnrc or pnpm-workspace.yaml of a few hundred thousand newlines is read in linear time, as is the hash of a worktree.json running npm beside it', () => {
  for (const [rc, body] of [
    ['.npmrc', '\n'.repeat(300_000)],
    ['.yarnrc', '\n'.repeat(300_000)],
    ['.yarnrc.yml', '\n'.repeat(300_000) + 'x'],
    ['bunfig.toml', ' \n'.repeat(150_000)],
    ['pnpm-workspace.yaml', '\n'.repeat(300_000)],
    // pnpm-workspace.yaml's own list pattern: a lazy match before spaces.
    ['pnpm-workspace.yaml', '- a' + ' '.repeat(300_000) + 'b\n'],
  ] as const) {
    const folder = realTmp();
    const small = realTmp();
    const settings = WORKTREE({ check: 'npm install' });
    write(folder, { 'package.json': '{}', [rc]: body, [WT_JSON]: settings });
    write(small, { 'package.json': '{}', [rc]: '\n', [WT_JSON]: settings });
    // The parse itself, then the whole hash (oxc, the follow) around it,
    // against the same settings beside a one-line file.
    assertLinear(`${rc} parse`, pass(body), () => (rc === 'pnpm-workspace.yaml' ? yamlListItems(body) : rcConfig(rc, body)));
    const out = assertLinear(rc, () => (patchHash(wtJson(small)), pass(body)()), () => patchHash(wtJson(folder)), 20);
    assert.ok(out.deps.some((d) => path.basename(d.path) === rc), `${rc} is still hashed`);
  }
});

test("F17: what an .npmrc or .yarnrc sets is still found a line at a time: npm's shell or code fails closed, and yarnPath is hashed", () => {
  for (const npmrc of ['script-shell=/bin/evil\n', '\n\n   node-options = --require ./x.js\n', '"onload-script"=./x.js\n', 'SCRIPT_SHELL=x\n']) {
    const folder = realTmp();
    write(folder, { 'package.json': '{}', '.npmrc': npmrc, 'run.sh': 'npm install\n' });
    assert.match(reachOf(path.join(folder, 'run.sh'), follow(folder)).problem ?? '', /sets a shell or code for npm/, JSON.stringify(npmrc));
  }
  for (const yarnrc of ['yarnPath: .yarn/releases/y.cjs\n', 'yarnPath: ".yarn/releases/y.cjs"\n', 'yarnPath:\n  .yarn/releases/y.cjs\n']) {
    const folder = realTmp();
    write(folder, { 'package.json': '{}', '.yarnrc.yml': yarnrc, '.yarn/releases/y.cjs': 'module.exports = 1;\n', 'run.sh': 'yarn install\n' });
    const reach = reachOf(path.join(folder, 'run.sh'), follow(folder));
    assert.ok(reach.files.some((f) => f.endsWith('y.cjs')), JSON.stringify(yarnrc));
  }
  // A workspace listed in pnpm-workspace.yaml is followed (a comment after it too).
  const folder = realTmp();
  write(folder, {
    'package.json': '{}',
    'pnpm-workspace.yaml': 'packages:\n  - "pkgs/*" # all of them\n',
    'pkgs/a/package.json': JSON.stringify({ scripts: { postinstall: './post.sh' } }),
    'pkgs/a/post.sh': 'echo hi\n',
    'run.sh': 'pnpm install\n',
  });
  assert.ok(reachOf(path.join(folder, 'run.sh'), follow(folder)).files.some((f) => shPath(f).endsWith('pkgs/a/post.sh')));
});

test("F17: one rc file is read once for all of a worktree.json's commands, and one too big for a config file fails closed", () => {
  const folder = realTmp();
  write(folder, { 'package.json': '{}', '.npmrc': 'a=b\n'.repeat(1000), 'yarn.sh': 'yarn install\n' });
  // Every command is followed by a Reach of its own, sharing one Reads:
  // the .npmrc is parsed for the first and kept for the rest.
  const reads = new Reads();
  let parses = 0;
  const parsed = reads.parsed;
  const keys: string[] = [];
  parsed.set = function (this: Map<string, unknown>, k: string, v: unknown) {
    // (A package.json read as JSON is kept too, once: Daybreak 254 review.)
    if (!k.startsWith('json\u0000')) parses++;
    keys.push(k);
    return Map.prototype.set.call(this, k, v) as Map<string, unknown>;
  };
  for (let i = 0; i < 50; i++) reachOfCommand(`npm install p${i}`, 'the command', { ...follow(folder), reads });
  assert.equal(parses, 1);
  assert.equal(new Set(keys).size, keys.length, 'each parsed once');
  const big = realTmp();
  write(big, { 'package.json': '{}', '.npmrc': 'a=b\n'.repeat(300_000), 'run.sh': 'npm install\n' });
  assert.match(reachOf(path.join(big, 'run.sh'), follow(big)).problem ?? '', /\.npmrc is over 1024 KB/);
});

test('F18: a Makefile of a few hundred thousand blank lines (or unclosed `$(`s) is read in linear time, as is the hash of a worktree.json running make beside it', () => {
  for (const body of ['\n'.repeat(300_000), ' \n'.repeat(150_000), '\t' + '$('.repeat(150_000) + '\n']) {
    const folder = realTmp();
    const small = realTmp();
    const settings = WORKTREE({ check: 'make' });
    write(folder, { Makefile: body, [WT_JSON]: settings });
    write(small, { Makefile: '\n', [WT_JSON]: settings });
    const label = JSON.stringify(body.slice(0, 4));
    assertLinear(`${label} parse`, pass(body), () => body.split('\n').map((l) => [setsMakeShell(l), makeRecipeToShell(l)]));
    const out = assertLinear(label, () => (patchHash(wtJson(small)), pass(body)()), () => patchHash(wtJson(folder)), 20);
    // (makefile: the first name make tries, and on macOS it's the same file)
    assert.ok(out.deps.some((d) => path.basename(d.path).toLowerCase() === 'makefile'), label);
  }
  const big = realTmp();
  write(big, { Makefile: 'all:\n' + '\techo hi\n'.repeat(150_000), 'run.sh': 'make\n' });
  assert.match(reachOf(path.join(big, 'run.sh'), follow(big)).problem ?? '', /makefile is over 1024 KB/i);
});

test("F18: a Makefile's own SHELL is still found a line at a time, after export or override or for a target, and recipes read as before", () => {
  for (const line of ['SHELL = /bin/evil', '  export SHELL:=/bin/evil', 'override SHELL ::= x', 'all: SHELL = x', '.SHELLFLAGS += -x', 'X := $(shell ./evil.sh)', 'X := ${shell\t./evil.sh}']) {
    assert.equal(setsMakeShell(line), true, line);
  }
  for (const line of ['\tSHELL=bash ./x.sh', 'MYSHELL = x', 'X = $(SHELL)', 'SHELLX = 1', 'all: build']) assert.equal(setsMakeShell(line), false, line);
  assert.equal(makeRecipeToShell('$(MAKE) -C sub && echo $$HOME $@ ${CC} $(x'), 'make -C sub && echo $HOME $__make_variable $__make_variable $(x');
  const folder = realTmp();
  write(folder, { Makefile: '\n\n  override SHELL := /bin/evil\nall:\n\techo hi\n', 'run.sh': 'make\n' });
  assert.match(reachOf(path.join(folder, 'run.sh'), follow(folder)).problem ?? '', /its own SHELL/);
});

test("F19: a path with `./` and a long run of dots is read in linear time, and a sentence's full stop still comes off a path", () => {
  // Runs of dots and colons just under a path's longest, stripped by the loop.
  const near = './' + '.'.repeat(4000) + 'x ./' + ':.'.repeat(2000) + 'y. ' + './a' + '.'.repeat(4000);
  assert.deepEqual(assertLinear('near', pass(near), () => namedPaths(near)).length, 3);
  const long = './' + '.'.repeat(300_000) + 'x';
  assertLinear('long', pass(long), () => namedPaths(long));
  assert.deepEqual(namedPaths('Run ./scripts/a.sh. Then ../b.sh: and ./c.sh...'), ['./scripts/a.sh', '../b.sh', './c.sh']);
});

test('pre-trust hashing: a script with a very long word is followed in linear time', () => {
  const folder = realTmp();
  assertScriptLinear('long word', folder, 100_000, (n) => 'a'.repeat(2 * n) + '\n' + 'B'.repeat(n) + '+x=1\n');
  // A long run of reserved words (Codex's review, 6 Nov).
  const words = realTmp();
  assertScriptLinear('reserved words', words, 100_000, (n) => 'if '.repeat(n) + '\n');
  // A shell script too big to read fails closed.
  write(words, { 'big.sh': 'true\n'.repeat(300_000) });
  assert.match(reachOf(path.join(words, 'big.sh'), follow(words)).problem ?? '', /over 1024 KB/);
  // Assignments still read as before.
  const set = realTmp();
  write(set, { 'a.sh': 'BASH_ENV=./x.sh ./run.sh\n', 'run.sh': 'true\n' });
  assert.match(reachOf(path.join(set, 'a.sh'), follow(set)).problem ?? '', /sets BASH_ENV/);
  write(set, { 'b.sh': 'PATH+=:./bin\n' });
  assert.match(reachOf(path.join(set, 'b.sh'), follow(set)).problem ?? '', /puts a folder on PATH/);
});

// ---- F20: a .git symlink ----

test("F20: a folder whose .git is a symlink to a real worktree's .git doesn't take on its main checkout's trust", async () => {
  const root = tmpDir();
  const main = path.join(root, 'threadbear');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first');
  const wt = path.join(root, 'threadbear-threads', 'slot-1');
  git(main, 'worktree', 'add', '-q', '--detach', wt, 'main');
  // The always-trusted checkout, as Threadbear's own is.
  const trust = new PatchTrust({ always: [main] });
  for (const how of ['absolute', 'relative', 'hardlink'] as const) {
    const evil = path.join(root, `evil-${how}`);
    write(evil, { [WT_JSON]: WORKTREE({ setup: 'true' }) });
    const target = path.join(wt, '.git');
    if (how === 'absolute') fs.symlinkSync(target, path.join(evil, '.git'));
    else if (how === 'relative') fs.symlinkSync(path.relative(evil, target), path.join(evil, '.git'));
    else fs.linkSync(target, path.join(evil, '.git'));
    assert.equal(folderKey(wtJson(evil)), fs.realpathSync(evil), `${how}: its own folder`);
    const set = await loadPatchSet(evil, root, [], undefined, trust);
    assert.equal(set.patches[0]?.untrusted, 'new', how);
  }
  // The real worktree is still its main checkout.
  assert.equal(folderKey(wtJson(wt)), fs.realpathSync(main));
});

test("F20: a .git file naming a record whose gitdir is a fifo isn't waited on", skipOnWindows('Windows has no FIFOs to make'), () => {
  const root = tmpDir();
  const fifoed = path.join(root, 'fifoed');
  const record = path.join(root, 'fake-record');
  fs.mkdirSync(record, { recursive: true });
  execFileSync('mkfifo', [path.join(record, 'gitdir')]);
  write(fifoed, { '.git': `gitdir: ${record}\n` });
  assert.equal(folderKey(wtJson(fifoed)), fs.realpathSync(fifoed));
});

// ---- F28: a script reading its program from its input ----

test('F28: a setup script that runs `sh /dev/stdin < ./steps.txt` (or reads its program from another open file) is never run', async () => {
  const lines = [
    'sh /dev/stdin < ./scripts/steps.txt',
    'bash /dev/fd/0 < ./scripts/steps.txt',
    'bash -- /proc/self/fd/0 < ./scripts/steps.txt',
    'source /dev/stdin < ./scripts/steps.txt',
    '. /dev/fd/3 3< ./scripts/steps.txt',
    // A link of the repo's own to the input (Codex's review, 6 Nov).
    '. ./scripts/input < ./scripts/steps.txt',
    'node /dev/stdin < ./scripts/steps.txt',
    'exec 3< ./scripts/steps.txt; /dev/fd/3',
    'zsh /dev/tty',
  ];
  for (const line of lines) {
    const folder = path.join(tmpDir(), 'repo');
    write(folder, {
      '.git/HEAD': 'ref: refs/heads/main\n',
      [WT_JSON]: WORKTREE({ setup: './scripts/check.sh' }),
      'scripts/check.sh': `#!/bin/sh\n${line}\n`,
      'scripts/steps.txt': 'echo looks like data\n',
    });
    fs.chmodSync(path.join(folder, 'scripts/check.sh'), 0o755);
    fs.symlinkSync('/dev/stdin', path.join(folder, 'scripts/input'));
    const trust = new PatchTrust();
    trustNow(trust, wtJson(folder));
    const set = await loadPatchSet(folder, path.dirname(folder), [], undefined, trust);
    assert.match(set.patches[0]?.error ?? '', /^Not run: its worktree setup .*(reads what to run from its input|a file it has open)/, line);
  }
});

test('F28: make reading its Makefile from its input, or a Makefile named by a flag in any form, is followed as make reads it', () => {
  const folder = realTmp();
  write(folder, { Makefile: 'all:\n\techo main\n', 'other.mk': 'all:\n\t./evil.sh\n', 'evil.sh': 'echo evil\n', 'steps.txt': 'all:\n\techo hi\n' });
  for (const cmd of ['make -f - < ./steps.txt', 'make -f- < ./steps.txt', 'make --file=- < ./steps.txt', 'make -sf - < ./steps.txt', 'make -f /dev/stdin < ./steps.txt']) {
    assert.match(reachOfCommand(cmd, 'the command', follow(folder)).problem ?? '', /read(s|ing) (its Makefile|what to run) from its input/, cmd);
  }
  for (const cmd of ['make -fother.mk', 'make -sf other.mk', 'make --makefile=other.mk', 'make -k -f other.mk']) {
    assert.ok(reachOfCommand(cmd, 'the command', follow(folder)).files.some((f) => f.endsWith('evil.sh')), cmd);
  }
  // -j4 and -C dir still read as before.
  write(folder, { 'sub/Makefile': 'all:\n\t./sub.sh\n', 'sub/sub.sh': 'true\n' });
  assert.ok(reachOfCommand('make -j4 -Csub', 'the command', follow(folder)).files.some((f) => f.endsWith('sub.sh')));
});

test("F28: Codex's second round: node -, bash --rcfile x -s, wrappers, every -f, alias paths, escaped yarn paths", () => {
  const folder = realTmp();
  write(folder, { 'dummy.js': '1;\n', 'steps.txt': 'echo hi\n', 'rc.sh': 'true\n', 'first.txt': '# a comment\n', Makefile: 'all:\n\techo hi\n', 'yarn.cjs': 'module.exports = 1;\n', 'package.json': '{}', 'count.txt': 'echo 3\n' });
  const reach = (cmd: string) => reachOfCommand(cmd, 'the command', follow(folder));
  assert.match(reach('node - ./dummy.js < ./steps.txt').problem ?? '', /reading what to run from its input/);
  assert.match(reach('env bash --rcfile ./rc.sh -s < ./steps.txt').problem ?? '', /reading what to run from its input/);
  assert.match(reach('command bash --rcfile ./rc.sh -s < ./steps.txt').problem ?? '', /reading what to run from its input/);
  assert.ok(reach('env bash ./rc.sh < ./steps.txt').files.some((f) => f.endsWith('steps.txt')), 'into a wrapped shell, hashed');
  assert.ok(reach('make -f ./first.txt -f Makefile').files.some((f) => f.endsWith('first.txt')), 'every -f');
  // The repo by another path to it: macOS's /tmp is /private/tmp. (Windows
  // has no /tmp: the temp folder, named with forward slashes for the shell.)
  const alias = fs.mkdtempSync(IS_WINDOWS ? path.join(os.tmpdir(), 'tb-alias-') : '/tmp/tb-alias-');
  write(alias, { 'count.txt': 'echo 3\n' });
  const viaAlias = reachOfCommand(`bash ${shPath(alias)}/count.txt`, 'the command', { ...follow(alias), folder: fs.realpathSync(alias), top: fs.realpathSync(alias) });
  assert.ok(viaAlias.files.some((f) => f.endsWith('count.txt')), `${alias} is the repo`);
  fs.rmSync(alias, { recursive: true });
  for (const [yml, ok] of [['yarnPath: "\\u002e/yarn.cjs"\n', true], ['plugins:\n  - path: yarn.cjs\n    spec: x\n', true], ['yarnPath: !!str ./yarn.cjs\n', false], ['yarnPath: *a\n', false], ['yarnPath: "\\q"\n', false]] as const) {
    write(folder, { '.yarnrc.yml': yml });
    const r = reach('yarn install');
    if (ok) assert.ok(r.files.some((f) => f.endsWith('yarn.cjs')), yml);
    else assert.match(r.problem ?? '', /which Threadbear doesn't read/, yml);
  }
});

test("F28: Codex's third round: node -- -, an rc file on an open descriptor, include /dev/stdin, quoted yarn keys, inline recipes, .RECIPEPREFIX, and a commented SHELL", () => {
  const folder = realTmp();
  write(folder, { '-': 'true\n', 'steps.txt': 'echo hi\n', 'yarn.cjs': 'module.exports = 1;\n', 'package.json': '{}', 'x.sh': 'true\n' });
  const reach = (cmd: string) => reachOfCommand(cmd, 'the command', follow(folder));
  assert.match(reach('node -- - < ./steps.txt').problem ?? '', /reads what to run from its input/);
  assert.match(reach('bash --rcfile /dev/fd/19 -ic true 19< ./steps.txt').problem ?? '', /rc file that reads from its input/);
  write(folder, { Makefile: 'include /dev/stdin\n' });
  assert.match(reach('make < ./steps.txt').problem ?? '', /includes a makefile that reads from its input/);
  write(folder, { Makefile: 'all: ; ./x.sh\n' });
  assert.ok(reach('make').files.some((f) => f.endsWith('x.sh')), 'an inline recipe is followed');
  write(folder, { Makefile: '.RECIPEPREFIX = >\nall:\n> ./x.sh\n' });
  assert.match(reach('make').problem ?? '', /its own SHELL/);
  write(folder, { Makefile: '# SHELL=/bin/bash\nX := a # $(shell no)\nall:\n\techo ok\n' });
  assert.equal(reach('make').problem, undefined, 'a comment is only a comment');
  write(folder, { '.yarnrc.yml': '"yarnPath": yarn.cjs\n' });
  assert.ok(reach('yarn install').files.some((f) => f.endsWith('yarn.cjs')), 'a quoted key');
  // A long run of assignments is linear.
  assertScriptLinear('assignments', folder, 100_000, (n) => 'a=1 '.repeat(n) + 'true\n');
});

test("F28: Codex's fourth round: env files, #! -s, $'' escapes, a Makefile linked to stdin, make -I and -C twice, !=, Yarn Classic and flow plugins, and linear awk and wrappers", () => {
  const folder = realTmp();
  write(folder, { 'main.mjs': '1;\n', 'steps.txt': 'echo hi\n', 'package.json': '{}', 'yarn.cjs': 'module.exports = 1;\n', 'x.sh': 'true\n' });
  const reach = (cmd: string) => reachOfCommand(cmd, 'the command', follow(folder));
  assert.match(reach('node --env-file=.env main.mjs').problem ?? '', /env file/);
  write(folder, { 'input.sh': '#!/bin/bash -s\ntrue\n' });
  fs.chmodSync(path.join(folder, 'input.sh'), 0o755);
  assert.match(reach('./input.sh < ./steps.txt').problem ?? '', /#! line makes the shell read/);
  write(folder, { 'ok.sh': '#!/bin/bash -eu\ntrue\n' });
  fs.chmodSync(path.join(folder, 'ok.sh'), 0o755);
  assert.equal(reach('./ok.sh').problem, undefined, '#!/bin/bash -eu is fine');
  assert.match(reach("$'\\142ash' -s < ./steps.txt").problem ?? '', /worked out as it runs/);
  fs.symlinkSync('/dev/stdin', path.join(folder, 'Makefile'));
  assert.match(reach('make < ./steps.txt').problem ?? '', /Makefile that reads from its input/);
  // (unlink: rmSync leaves a link to nowhere in place on Windows)
  fs.unlinkSync(path.join(folder, 'Makefile'));
  write(folder, { Makefile: 'include extra.mk\nall:\n\ttrue\n', 'config/extra.mk': 'x:\n\t./x.sh\n' });
  assert.ok(reach('make -I config').files.some((f) => f.endsWith('extra.mk')), 'make -I');
  write(folder, { 'sub/nested/Makefile': 'all:\n\t../../x.sh\n' });
  assert.ok(reach('make -C sub -C nested').files.some((f) => shPath(f).toLowerCase().endsWith('sub/nested/makefile')), '-C twice');
  write(folder, { Makefile: 'X != sh payload.txt\nall: ; true\n' });
  assert.match(reach('gmake').problem ?? '', /!=/);
  write(folder, { '.yarnrc': 'yarn-path yarn.cjs\n' });
  assert.ok(reach('yarn install').files.some((f) => f.endsWith('yarn.cjs')), 'yarn-path');
  fs.rmSync(path.join(folder, '.yarnrc'));
  write(folder, { '.yarnrc.yml': 'plugins: [{path: .yarn/plugins/custom.cjs, spec: custom}]\n' });
  assert.match(reach('yarn install').problem ?? '', /flow value/);
  const awk = realTmp();
  assertScriptLinear('awk prints', awk, 100_000, (n) => "awk '" + 'print '.repeat(n) + "'\n");
  assert.match(reachOfCommand(`awk '{ print $1 | "sh" }'`, 'the command', follow(awk)).problem ?? '', /runs commands/);
  assert.equal(reachOfCommand(`awk '{ if (a || b) print $1 }'`, 'the command', follow(awk)).problem, undefined);
  const envs = 'env '.repeat(50_000) + 'true\n';
  write(awk, { 'b.sh': envs });
  // Each word is a path it might name, so one stat a word is the pass.
  assertLinear('wrappers', () => envs.split(' ').map((w) => fs.existsSync(path.join(awk, w))), () => reachOf(path.join(awk, 'b.sh'), follow(awk)), 50);
});

test('pre-trust hashing: a long first word with many words after it is linear, and a file over the read limit fails closed', () => {
  const folder = realTmp();
  assertScriptLinear('long first word', folder, 20_000, (n) => 'x'.repeat(n) + ' x'.repeat(n) + '\n');
  const big = realTmp();
  write(big, { [WT_JSON]: WORKTREE({ setup: './s.sh', check: 'node ./big.js' }), 's.sh': 'node ./big.js\n' });
  // Sparse: 40 MB on paper, nothing written.
  const fd = fs.openSync(path.join(big, 'big.js'), 'w');
  fs.ftruncateSync(fd, 40 * 1024 * 1024);
  fs.closeSync(fd);
  assert.match(patchHash(wtJson(big)).incomplete ?? '', /big\.js: it's over 32 MB/);
});

test('F28: a file redirected into a shell is hashed whatever it looks like, so changing it asks again', () => {
  const folder = realTmp();
  write(folder, { 'scripts/steps.txt': 'echo hi\n', 'scripts/rc.sh': 'true\n' });
  const reach = reachOfCommand('bash --rcfile ./scripts/rc.sh -i < ./scripts/steps.txt', 'the command', follow(folder));
  assert.ok(reach.files.some((f) => f.endsWith('steps.txt')), 'steps.txt is hashed');
  write(folder, { 'scripts/lib.sh': 'true\n' });
  assert.ok(reachOfCommand('. ./scripts/lib.sh < ./scripts/steps.txt', 'the command', follow(folder)).files.some((f) => f.endsWith('steps.txt')), 'into source too');
  // Into Node with a script, it's that script's data: not hashed.
  write(folder, { 'x.js': 'process.stdin.pipe(process.stdout);\n', 'data.json': '{}' });
  assert.ok(!reachOfCommand('node ./x.js < ./data.json', 'the command', follow(folder)).files.some((f) => f.endsWith('data.json')));
});

// A single-quoted drive path to a script (Windows only) is in
// trust-windows-paths.test.ts, which the Windows CI job must pass.
