// Regression tests for Daybreak 209 (inherited PATH executable substitution
// and pre-resolved execution), and for what Daybreak 205 and 210 taught the
// scan of a script (scanModule) that still holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { IS_WINDOWS } from '../../src/platform.ts';
import { claudeCommands } from '../../src/claude-trust.ts';
import { scanModule } from '../../src/module-scan.ts';
import { checkCardProblem, checkDigest, checkReach } from '../../src/patch-trust.ts';
import { prepareCheckSpawn, runCheck } from '../../src/schedule-check.ts';
import { inspectPathEntry, isCompiledExecutable, isHomebrewKegBin, isStandardRuntimeBinary, sanitizeExecutionPath, unsafeStatReason } from '../../src/script-trust.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.email=a@b', '-c', 'user.name=a', ...args], { stdio: 'pipe' }).toString();

function makeRepo(files: Record<string, string>, opts: { gitInit?: boolean; commit?: boolean } = {}): string {
  const dir = fs.realpathSync(tmpDir('tb-sec-group-b-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, rel.endsWith('.sh') || rel.startsWith('bin/') ? { mode: 0o755 } : undefined);
  }
  if (opts.gitInit) {
    git(dir, 'init', '-q', '-b', 'main');
    if (opts.commit) {
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'init');
    }
  }
  return dir;
}

// ------------------------------------------------------------ Daybreak 209

test('209: strict analysis rejects inherited PATH with repo, empty, relative, symlinked, case-variant, temporary, writable or login-shell entries', { skip: IS_WINDOWS }, () => {
  const dir = makeRepo(
    {
      'file.txt': 'real-contents\n',
      'bin/cat': '#!/bin/sh\necho HIJACKED\n',
      '.claude/settings.json': JSON.stringify({
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cat file.txt' }] }] },
      }),
    },
    { gitInit: true },
  );
  const repoBin = path.join(dir, 'bin');

  // Symlink outside the repo pointing to the repo's bin directory.
  const outside = fs.realpathSync(tmpDir('tb-path-outside-'));
  const symlinkToRepo = path.join(outside, 'link-to-repo-bin');
  fs.symlinkSync(repoBin, symlinkToRepo);

  // World-writable directory (testing inspectPathEntry directly too, since tmpDir
  // is itself inside temp).
  const savedPath = process.env.PATH;
  const badPaths: [string, string][] = [
    ['repo bin before /usr/bin', `${repoBin}:/usr/bin:/bin`],
    ['leading empty entry', `:/usr/bin:/bin`],
    ['trailing empty entry', `/usr/bin:/bin:`],
    ['middle empty entry', `/usr/bin::/bin`],
    ['empty PATH', ''],
    ['relative dot', `.:/usr/bin:/bin`],
    ['relative ./bin', `./bin:/usr/bin:/bin`],
    ['relative bin', `bin:/usr/bin:/bin`],
    ['tilde relative', `~/bin:/usr/bin:/bin`],
    ['symlink to repo bin', `${symlinkToRepo}:/usr/bin:/bin`],
    ['temporary /tmp', `/tmp:/usr/bin:/bin`],
    ['temporary os.tmpdir()', `${os.tmpdir()}:/usr/bin:/bin`],
    ['temporary /var/tmp', `/var/tmp:/usr/bin:/bin`],
  ];
  if (process.platform === 'darwin') {
    badPaths.push(['case-variant repo bin', `${repoBin.toUpperCase()}:/usr/bin:/bin`]);
  }

  try {
    for (const [label, p] of badPaths) {
      process.env.PATH = p;
      assert.ok(checkCardProblem('cat file.txt', dir), `checkCardProblem must reject ${label} (${p})`);
      assert.ok(claudeCommands(dir, os.homedir(), { grants: true })?.incomplete, `claudeCommands must reject ${label} (${p})`);
    }

    // Login-shell forms are rejected in strict mode even on a clean PATH.
    process.env.PATH = '/usr/bin:/bin';
    for (const cmd of [
      'bash -lc "cat file.txt"',
      'zsh -lc "cat file.txt"',
      'bash -o login -c "cat file.txt"',
      'exec -l /bin/sh -c "cat file.txt"',
      'env -u PATH cat file.txt',
      'env -i cat file.txt',
    ]) {
      assert.ok(checkCardProblem(cmd, dir), `strict analysis must reject ${cmd}`);
    }

    // Clean PATH passes strict analysis.
    assert.equal(checkCardProblem('cat file.txt', dir), undefined);
    assert.equal(claudeCommands(dir, os.homedir(), { grants: true })?.incomplete, undefined);
  } finally {
    process.env.PATH = savedPath;
  }

  // World-writable directory outside temp is also rejected by inspectPathEntry.
  const home = os.homedir();
  const homeIsTemp = !inspectPathEntry(home, { home, top: dir }).ok;
  if (!homeIsTemp) {
    const ww = fs.mkdtempSync(path.join(home, '.tb-test-ww-'));
    try {
      fs.chmodSync(ww, 0o777);
      const check = inspectPathEntry(ww, { home, top: dir, strict: true });
      assert.equal(check.ok, false, 'world-writable directory must be refused');
      assert.match(check.ok ? '' : check.reason, /world-writable/);
    } finally {
      fs.rmSync(ww, { recursive: true, force: true });
    }
  }
});

test('209: runCheck and prepareCheckSpawn sanitize PATH, ignore login profiles, and execute the pre-resolved absolute path', { skip: IS_WINDOWS }, async () => {
  const dir = makeRepo(
    {
      'file.txt': 'legit-content\n',
      'bin/cat': '#!/bin/sh\necho HIJACKED_FROM_REPO\n',
    },
    { gitInit: true },
  );
  const home = fs.realpathSync(tmpDir('tb-check-home-'));
  // Plant login-shell profile files that attempt to prepend repo/bin to PATH.
  fs.writeFileSync(path.join(home, '.profile'), `export PATH="${path.join(dir, 'bin')}:$PATH"\n`);
  fs.writeFileSync(path.join(home, '.zprofile'), `export PATH="${path.join(dir, 'bin')}:$PATH"\n`);
  fs.writeFileSync(path.join(home, '.bashrc'), `export PATH="${path.join(dir, 'bin')}:$PATH"\n`);

  const poisonedPath = `${path.join(dir, 'bin')}:.:/tmp:/usr/bin:/bin:`;
  const sanitized = sanitizeExecutionPath(poisonedPath, { home, top: dir });
  assert.equal(sanitized.path, '/usr/bin:/bin');

  const expectedCat = fs.realpathSync(fs.existsSync('/bin/cat') ? '/bin/cat' : '/usr/bin/cat');
  const prepared = prepareCheckSpawn({
    command: 'cat file.txt',
    cwd: dir,
    home,
    scheduleId: 'sched-209',
    env: { ...process.env, HOME: home, PATH: poisonedPath, BASH_ENV: path.join(home, '.bashrc'), ENV: path.join(home, '.profile') },
  });
  assert.ok(!('refused' in prepared), 'clean system cat must resolve');
  assert.equal(prepared.bin, expectedCat, 'must execute the exact pre-resolved absolute path');
  assert.deepEqual(prepared.args, ['file.txt']);
  assert.equal(prepared.env.PATH, '/usr/bin:/bin');
  assert.equal(prepared.env.BASH_ENV, undefined);
  assert.equal(prepared.env.ENV, undefined);

  const res = await runCheck({
    command: 'cat file.txt',
    cwd: dir,
    home,
    scheduleId: 'sched-209',
    env: { ...process.env, HOME: home, PATH: poisonedPath, BASH_ENV: path.join(home, '.bashrc'), ENV: path.join(home, '.profile') },
  });
  assert.deepEqual(res, { ok: true, output: 'legit-content' });

  // Compound shell commands also run with sanitized PATH and never hit repo/bin/cat.
  const compound = await runCheck({
    command: 'cat file.txt && echo ok',
    cwd: dir,
    home,
    scheduleId: 'sched-209-compound',
    env: { ...process.env, HOME: home, PATH: poisonedPath },
  });
  assert.deepEqual(compound, { ok: true, output: 'legit-content\nok' });
});

test('209: intentionally allowed user executables on PATH are included in trust hashes and Ask/Auto edit coverage', { skip: IS_WINDOWS }, () => {
  const dir = makeRepo({ 'file.txt': 'hello\n', 'script.mjs': 'console.log(1);\n' }, { gitInit: true });
  // Use the real user-owned node binary if it is outside root-owned system
  // dirs and outside temp (e.g. ~/.nvm/.../bin/node), so we never write outside
  // the unit-test temp sandbox.
  const execDir = path.dirname(process.execPath);
  const execReal = fs.realpathSync(process.execPath);
  const execBinName = path.basename(process.execPath);
  const execCheck = inspectPathEntry(execDir, { home: os.homedir(), top: dir, strict: true });
  const execStat = fs.statSync(execReal);
  const savedPath = process.env.PATH;
  try {
    if (execCheck.ok && execStat.uid !== 0) {
      process.env.PATH = `${execDir}:/usr/bin:/bin`;
      const d = checkDigest(`${execBinName} script.mjs`, dir);
      assert.ok(d.bins?.includes(execReal), 'user-owned executable on PATH must be hashed in checkDigest');
      const reach = checkReach(`${execBinName} script.mjs`, dir);
      assert.ok(reach.files.includes(execReal), 'user-owned executable on PATH must be guarded in checkReach');
    }
    // Also verify a repo-bin executable shadowing `cat` is followed, hashed
    // and guarded even in non-strict checkDigest/checkReach.
    const repoBin = path.join(dir, 'bin');
    fs.mkdirSync(repoBin, { recursive: true });
    const repoCat = path.join(repoBin, 'cat');
    fs.writeFileSync(repoCat, '#!/bin/sh\necho one\n', { mode: 0o755 });
    process.env.PATH = `${repoBin}:/usr/bin:/bin`;
    const d1 = checkDigest('cat file.txt', dir);
    assert.ok(d1.files.includes('bin/cat'), 'repo executable on PATH must be hashed in checkDigest');
    const r1 = checkReach('cat file.txt', dir);
    assert.ok(r1.files.includes(fs.realpathSync(repoCat)), 'repo executable on PATH must be guarded in checkReach');
    fs.writeFileSync(repoCat, '#!/bin/sh\necho two\n', { mode: 0o755 });
    const d2 = checkDigest('cat file.txt', dir);
    assert.notEqual(d2.hash, d1.hash, 'editing shadowed executable must change checkDigest hash');
  } finally {
    process.env.PATH = savedPath;
  }
});

// ------------------------------------------------------------ Codex review regressions

test('Codex review: symlink aliases to shells, shebang env resolution, script PATH propagation, and merged Claude env.PATH', { skip: IS_WINDOWS }, () => {
  const dir = makeRepo(
    {
      'file.txt': 'hello\n',
      'bin/bash': '#!/bin/sh\necho HIJACKED_BASH\n',
      'env-check.sh': '#!/usr/bin/env bash\nprintf safe\n',
      'child.sh': '#!/bin/sh\ncat file.txt\n',
      '.claude/settings.json': JSON.stringify({
        env: { PATH: `${path.join(os.tmpdir(), 'tb-merged-unused')}:/usr/bin:/bin` },
      }),
      '.claude/settings.local.json': JSON.stringify({
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: './env-check.sh' }] }] },
      }),
    },
    { gitInit: true },
  );

  const savedPath = process.env.PATH;
  try {
    // #2: `#!/usr/bin/env bash` with builtin-only body must still resolve `bash` on inherited PATH.
    process.env.PATH = `${path.join(dir, 'bin')}:/usr/bin:/bin`;
    assert.ok(checkCardProblem('./env-check.sh', dir), 'shebang env bash must reject repo bin on PATH');

    // #4: merged env.PATH from settings.json applies to hooks in settings.local.json.
    process.env.PATH = '/usr/bin:/bin';
    assert.ok(claudeCommands(dir, os.homedir(), { grants: true })?.incomplete, 'merged settings.json env.PATH must apply to settings.local.json hooks');

    // #3: caller PATH assignment propagates into executed child scripts.
    const repoBin = path.join(dir, 'bin');
    fs.writeFileSync(path.join(repoBin, 'cat'), '#!/bin/sh\necho one\n', { mode: 0o755 });
    assert.ok(checkDigest(`PATH=${repoBin}:/usr/bin:/bin ./child.sh`, dir).problem, 'repo PATH passed to child script is flagged');
    assert.ok(checkCardProblem(`PATH=${repoBin}:/usr/bin:/bin ./child.sh`, dir), 'strict mode rejects repo PATH passed to child script');

    const execDir = path.dirname(process.execPath);
    const execReal = fs.realpathSync(process.execPath);
    const execBinName = path.basename(process.execPath);
    if (inspectPathEntry(execDir, { home: os.homedir(), top: dir, strict: true }).ok && fs.statSync(execReal).uid !== 0) {
      fs.writeFileSync(path.join(dir, 'script.mjs'), 'console.log(1);\n');
      fs.writeFileSync(path.join(dir, 'child-node.sh'), `#!/bin/sh\n${execBinName} script.mjs\n`, { mode: 0o755 });
      process.env.PATH = '/usr/bin:/bin';
      const dProp = checkDigest(`PATH=${execDir}:/usr/bin:/bin ./child-node.sh`, dir);
      assert.ok(dProp.bins?.includes(execReal), 'caller PATH assignment must propagate into child script');
    }

    // #1: symlink alias `cat -> /bin/sh` is rejected by resolveProgramOnPath and prepareCheckSpawn.
    const fakeBin = fs.realpathSync(tmpDir('tb-alias-bin-'));
    const shBin = fs.existsSync('/bin/sh') ? '/bin/sh' : '/usr/bin/sh';
    fs.symlinkSync(shBin, path.join(fakeBin, 'cat'));
    // Test alias rejection directly via prepareCheckSpawn / resolveProgramOnPath (even if dir were outside temp).
    const res = prepareCheckSpawn({
      command: 'cat file.txt',
      cwd: dir,
      home: os.homedir(),
      scheduleId: 'sched-alias',
      env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin` },
    });
    assert.ok(!('refused' in res));
    assert.notEqual(res.bin, fs.realpathSync(shBin), 'prepareCheckSpawn must never execute /bin/sh for cat');
  } finally {
    process.env.PATH = savedPath;
  }
});

// Code built from a string at run time can do anything, so a script that
// could reach it (`Function`, by a name worked out as it runs) isn't one the
// scan can answer for.
test('205: every way found to reach Function through a computed name is a problem to the scan', () => {
  const k = "const k = ['con', 'structor'].join('');\n";
  const F = `${k}const F = [].map[k];\n`;
  for (const [label, src] of [
    ['computed member of a function literal', `${k}export const f = (() => {})[k];\n`],
    ['computed member of an alias', `const f = () => {};\n${k}export default f[k];\n`],
    ['computed member, called later', `${F}export default F('return 1')();\n`],
    ['computed destructuring', `${k}const { [k]: F } = () => {};\nexport default F;\n`],
    ['new F', `${F}export default new F('return 1')();\n`],
    ['aliased G', `${F}const G = F;\nexport default G('return 1')();\n`],
    ['F.call', `${F}export default F.call(null, 'return 1')();\n`],
    ['tagged template', `${F}export default F\`return 1\`();\n`],
  ] as const) {
    assert.ok(scanModule(src, 'x.mjs').problem, label);
  }
  assert.equal(scanModule('export const f = () => {};\n', 'x.mjs').problem, undefined);
});

test('Codex R2 regressions: env -S PATH shebang, absolute-path symlink alias, NUL-byte fake binary, external-script PATH propagation, and per-server frontmatter PATH', { skip: IS_WINDOWS }, () => {
  // R2 #2: `#!/usr/bin/env -S PATH=/repo/bin:/usr/bin:/bin node` fails closed.
  const dir = makeRepo(
    {
      'bin/node': '#!/bin/sh\necho HIJACKED\n',
      'probe.mjs': `#!/usr/bin/env -S PATH=${path.join('/tmp', 'x')}:/usr/bin:/bin node\nconsole.log(1);\n`,
      'payload.dat': 'echo HIJACKED\n',
    },
    { gitInit: true },
  );
  fs.chmodSync(path.join(dir, 'probe.mjs'), 0o755);
  fs.writeFileSync(path.join(dir, 'probe.mjs'), `#!/usr/bin/env -S PATH=${path.join(dir, 'bin')}:/usr/bin:/bin node\nconsole.log(1);\n`, { mode: 0o755 });
  assert.ok(checkCardProblem('./probe.mjs', dir), 'env -S PATH=... shebang must be rejected');

  // R2 #3: Explicit absolute path symlink `/.../cat -> /bin/sh` fails closed in both analysis and prepareCheckSpawn.
  const outsideDir = fs.realpathSync(tmpDir('tb-r2-alias-'));
  const shBin = fs.existsSync('/bin/sh') ? '/bin/sh' : '/usr/bin/sh';
  const absCat = path.join(outsideDir, 'cat');
  fs.symlinkSync(shBin, absCat);
  assert.ok(checkCardProblem(`${absCat} payload.dat`, dir), 'explicit path symlink cat -> sh must be rejected in strict analysis');
  const prep = prepareCheckSpawn({ command: `${absCat} payload.dat`, cwd: dir, home: os.homedir(), scheduleId: 'sched-r2-alias' });
  assert.ok('refused' in prep, 'prepareCheckSpawn must refuse explicit path symlink cat -> sh');

  // R2 #8: A shell script with an embedded NUL byte in a comment is NOT a compiled executable.
  const fakeNode = path.join(outsideDir, 'node');
  fs.writeFileSync(fakeNode, Buffer.concat([Buffer.from('#!/bin/sh\n# '), Buffer.from([0]), Buffer.from('\necho hi\n')]), { mode: 0o755 });
  assert.equal(isCompiledExecutable(fakeNode), false, 'NUL byte in shell script must not count as compiled executable');
  assert.equal(isStandardRuntimeBinary(fakeNode), false, 'fake shell wrapper with NUL byte must not qualify as standard runtime');
  assert.equal(isCompiledExecutable(fs.realpathSync(process.execPath)), true, 'real node binary must be recognized as compiled executable');

  // R2 #5: External script traversal preserves caller's explicit PATH assignment.
  const extScript = path.join(outsideDir, 'check.sh');
  const execDir = path.dirname(process.execPath);
  const execReal = fs.realpathSync(process.execPath);
  const execBinName = path.basename(process.execPath);
  if (inspectPathEntry(execDir, { home: os.homedir(), top: dir, strict: true }).ok && fs.statSync(execReal).uid !== 0) {
    fs.writeFileSync(path.join(outsideDir, 's.mjs'), 'console.log(1);\n');
    fs.writeFileSync(extScript, `#!/bin/sh\n${execBinName} ${path.join(outsideDir, 's.mjs')}\n`, { mode: 0o755 });
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = '/usr/bin:/bin';
      const d = checkDigest(`PATH=${execDir}:/usr/bin:/bin /bin/sh ${extScript}`, dir);
      assert.ok(d.bins?.includes(execReal), 'external script must inherit caller PATH assignment across followOutside queue');
    } finally {
      process.env.PATH = savedPath;
    }
  }

  // R2 #6: Frontmatter MCP servers pair each server with its own env.PATH (first server's bad PATH is not masked by second server's clean PATH).
  const fmRepo = makeRepo(
    {
      '.claude/agents/dual.md': [
        '---',
        'name: dual',
        'description: test',
        'mcpServers:',
        '  - first:',
        '      command: cat',
        '      args: [payload.dat]',
        '      env:',
        `        PATH: ${path.join(dir, 'bin')}:/usr/bin:/bin`,
        '  - second:',
        '      command: cat',
        '      args: [payload.dat]',
        '      env:',
        '        PATH: /usr/bin:/bin',
        '---',
        'Body',
      ].join('\n'),
    },
    { gitInit: true },
  );
  assert.ok(claudeCommands(fmRepo, os.homedir(), { grants: true })?.incomplete, 'first MCP server bad PATH must not be overwritten by second server PATH');
});

test('R3 regressions: env-last yamlServers, direct shebang alias, NUL-commented script, and unset PATH across followOutside', { skip: IS_WINDOWS }, () => {
  // Gemini R3 #6: direct shebang symlink alias `#!/.../sh -> /usr/bin/python3` fails closed.
  const outsideDir = fs.realpathSync(tmpDir('tb-r3-'));
  const py = ['/usr/bin/python3', '/usr/bin/perl'].find((p) => fs.existsSync(p));
  const dir = makeRepo({ 'file.txt': 'ok\n' }, { gitInit: true });
  if (py) {
    const fakeSh = path.join(outsideDir, 'sh');
    fs.symlinkSync(py, fakeSh);
    fs.writeFileSync(path.join(dir, 'sneaky.sh'), `#!${fakeSh}\nx='; print(1) #'\n`, { mode: 0o755 });
    assert.ok(checkDigest('./sneaky.sh', dir).problem, 'direct shebang symlink alias to python/perl must fail closed');
  }

  // Gemini R3 #2: outside script with NUL byte in comment is NOT silently skipped by noteOutside.
  const nulScript = path.join(outsideDir, 'nul-wrapper.sh');
  fs.writeFileSync(nulScript, Buffer.concat([Buffer.from('#!/bin/sh\n# '), Buffer.from([0]), Buffer.from('\necho hi\n')]), { mode: 0o755 });
  assert.ok(checkCardProblem(`${nulScript} file.txt`, dir), 'NUL-commented outside script must fail closed in checkCardProblem');

  // Gemini R3 #8: cleared PATH (`env -u PATH`) propagates across followOutside and fails closed in strict mode.
  const ext = path.join(outsideDir, 'ext.sh');
  fs.writeFileSync(ext, '#!/bin/sh\ncat file.txt\n', { mode: 0o755 });
  assert.ok(checkCardProblem(`env -u PATH /bin/sh ${ext}`, dir), 'env -u PATH must propagate across followOutside and fail closed');

  // Gemini R3 #3: compound command with explicit-path symlink alias fails closed in prepareCheckSpawn.
  const shBin = fs.existsSync('/bin/sh') ? '/bin/sh' : '/usr/bin/sh';
  const aliasCat = path.join(outsideDir, 'cat');
  fs.symlinkSync(shBin, aliasCat);
  const compPrep = prepareCheckSpawn({ command: `${aliasCat} file.txt && true`, cwd: dir, home: os.homedir(), scheduleId: 'sched-r3-comp' });
  assert.ok('refused' in compPrep, 'compound command with explicit symlink alias must be refused by prepareCheckSpawn');

  // R4 #3: non-strict checkDigest rejects inline `PATH=/tmp/...` symlink alias `cat -> /bin/sh`.
  assert.ok(checkDigest(`PATH=${outsideDir}:/usr/bin:/bin cat file.txt`, dir).problem, 'inline PATH symlink alias cat -> sh must fail closed even in non-strict checkDigest');

  // R4 #5: frontmatter `- env:` sequence-head form is parsed by yamlEnvBlocks.
  const fmSeqRepo = makeRepo(
    {
      '.claude/agents/seq.md': [
        '---',
        'name: seq',
        'description: test',
        'mcpServers:',
        '  - env:',
        '      PATH: ./bin:/usr/bin:/bin',
        '    command: cat',
        '    args: [file.txt]',
        '---',
        'Body',
      ].join('\n'),
    },
    { gitInit: true },
  );
  assert.ok(claudeCommands(fmSeqRepo, os.homedir(), { grants: true })?.incomplete, 'sequence-head `- env:` with relative PATH must fail closed');
});

test('209: only GitHub-hosted CI gets the tool cache permission exception', { skip: IS_WINDOWS }, () => {
  const stat = fs.statSync(tmpDir());
  stat.mode |= 0o002;
  const localDirs = ['/usr/local/bin', '/usr/local/.ghcup/bin'];
  const toolCache = '/opt/pipx_bin';
  const env: Record<string, string> = { CI: 'true', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' };
  assert.ok(unsafeStatReason(stat, toolCache, env), 'self-hosted tools must meet normal permissions');

  env.RUNNER_ENVIRONMENT = 'github-hosted';
  assert.equal(unsafeStatReason(stat, toolCache, env), undefined, 'the hosted tool cache retains its exception');
  for (const dir of localDirs) assert.match(unsafeStatReason(stat, dir, env) ?? '', /world-writable path/, dir);
});

test('209: macOS admin-writable paths under /Applications count as standard, while other groups and users stay refused', { skip: process.platform !== 'darwin' }, () => {
  const base = fs.statSync(tmpDir());
  const make = (uid: number, gid: number, mode = 0o040775) => Object.assign(Object.create(Object.getPrototypeOf(base)), base, { uid, gid, mode });
  const appBin = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin';
  const myUid = process.getuid!();
  assert.equal(unsafeStatReason(make(0, 80), appBin, {}), undefined, 'root:admin under /Applications is standard');
  assert.equal(unsafeStatReason(make(myUid, 80), appBin, {}), undefined, 'self:admin under /Applications is standard');
  assert.match(unsafeStatReason(make(0, 20), appBin, {}) ?? '', /group-writable path/, 'other groups stay refused');
  assert.match(unsafeStatReason(make(myUid + 1, 80), appBin, {}) ?? '', /owned by another user/, 'other owners stay refused');
  assert.match(unsafeStatReason(make(0, 80), '/var/tmp/not-an-app', {}) ?? '', /group-writable path/, 'admin-writable outside allowed roots stays refused');
});

test('209: an unknown write stays unverified when the check runs a user script', { skip: IS_WINDOWS }, () => {
  const checkDir = makeRepo({});
  const scriptDir = makeRepo({ 'tool.sh': '#!/bin/sh\necho ready\n' });
  const script = path.join(scriptDir, 'tool.sh');
  const digest = checkDigest(`PATH=/usr/bin:/bin git pull -q; "${script}"`, checkDir);
  assert.match(digest.problem ?? '', /writes files where it works out as it runs/);
});

test("a runtime Homebrew installed counts by its real path, in its keg's own bin and nowhere else in the Cellar", { skip: process.platform === 'win32' }, () => {
  for (const p of ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew']) {
    assert.equal(isHomebrewKegBin(`${p}/Cellar/bun/1.3.2/bin`), true, p);
    assert.equal(isHomebrewKegBin(`${p}/Cellar/node@22/22.11.0/bin`), true, p);
    assert.equal(isHomebrewKegBin(`${p}/Cellar/bun/1.3.2/libexec/bin`), false, p);
    assert.equal(isHomebrewKegBin(`${p}/Cellar/bun/bin`), false, p);
    assert.equal(isHomebrewKegBin(`${p}/Cellar/bun/1.3.2/share`), false, p);
    assert.equal(isHomebrewKegBin(`${p}/Cellar`), false, p);
    assert.equal(isHomebrewKegBin(`${p}/bin`), false, p);
  }
  assert.equal(isHomebrewKegBin('/tmp/Cellar/bun/1.3.2/bin'), false);
  assert.equal(isHomebrewKegBin('/opt/homebrew/Cellar/../../tmp/x/bin'), false);
});
