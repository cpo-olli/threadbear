import path from 'node:path';

// One word of a command as a POSIX shell reads it back: as it is when it's
// plain, else in single quotes. What a plugin's approval shows and what a
// pressed button hands the shell are this same text (plugin-ui.ts).
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * Whether a file's path in the project (with `/`) matches a pattern: `*` and
 * `?` within a name, `**` for any folders, `{ts,tsx}` for either. `*` and `**`
 * leave hidden files and folders alone.
 */
export function pathMatch(pattern: string, file: string): boolean {
  const names = file.split('/');
  return (eitherOf(pattern) ?? []).some((p) => {
    const parts = p.split('/');
    // Which of the names' ends each part can reach, one part at a time: a
    // pattern from a stranger takes no longer than its length times the path's.
    let at = names.map(() => false);
    at.unshift(true);
    for (const part of parts) {
      const from = at;
      let going = false;
      at = from.map((here, i) => {
        if (part !== '**') return i > 0 && from[i - 1]! && globMatch(part, names[i - 1]!);
        return (going = here || (going && !names[i - 1]!.startsWith('.')));
      });
    }
    return at.at(-1)!;
  });
}

const EITHER_MAX = 64;

/** A pattern with each `{a,b}` in it written out: nothing if that's over 64 of them. */
export function eitherOf(pattern: string): string[] | undefined {
  let done = [''];
  for (const bit of pattern.split(/(\{[^{}]*\})/)) {
    const ways = /^\{.*\}$/.test(bit) ? bit.slice(1, -1).split(',') : [bit];
    if (done.length * ways.length > EITHER_MAX) return undefined;
    done = done.flatMap((d) => ways.map((w) => d + w));
  }
  return done;
}

/** Whether a file name matches a glob of `*` and `?`. A hidden name only matches one that starts with a dot. */
export function globMatch(glob: string, name: string): boolean {
  if (name.startsWith('.') && !glob.startsWith('.')) return false;
  // By hand, two pointers: a pattern from a stranger made into a regular
  // expression could take for ever.
  let g = 0, n = 0, star = -1, from = 0;
  while (n < name.length) {
    if (g < glob.length && (glob[g] === '?' || glob[g] === name[n]) && glob[g] !== '*') g++, n++;
    else if (glob[g] === '*') star = g++, from = n;
    else if (star >= 0) g = star + 1, n = ++from;
    else return false;
  }
  while (glob[g] === '*') g++;
  return g === glob.length;
}

// Commands whose job is fetching code at run time: what they run isn't in the
// folder and a version pin doesn't fix its dependencies, so a server naming
// one is refused (bundle the package into the plugin folder instead). Also
// wrappers that look a program up on PATH again after Threadbear has (`env`,
// `nice`, `timeout` and the like). A list, so not every way there: what a
// trusted program does once it runs is the program's own behaviour.
const PACKAGE_RUNNERS = new Set([
  'npx', 'npm', 'pnpm', 'pnpx', 'yarn', 'yarnpkg', 'bun', 'bunx', 'deno', 'corepack', 'npm-exec',
  'uv', 'uvx', 'uv-tool', 'pip', 'pipx', 'poetry', 'pdm', 'hatch', 'rye', 'pixi', 'pkgx', 'conda', 'mamba', 'micromamba',
  'docker', 'podman', 'nerdctl', 'go', 'cargo', 'gem', 'bundle', 'bundler', 'dotnet', 'dnx',
  'mise', 'asdf', 'volta', 'nix', 'nix-shell', 'nix-env', 'brew',
  'env', 'genv', 'nice', 'gnice', 'nohup', 'gnohup', 'timeout', 'gtimeout', 'stdbuf', 'gstdbuf', 'arch', 'caffeinate', 'xargs', 'gxargs',
  'sudo', 'doas', 'su', 'runuser', 'time', 'gtime', 'command', 'exec', 'coreutils', 'busybox', 'toybox', 'script', 'sandbox-exec', 'setsid', 'flock',
  'chrt', 'ionice', 'taskset', 'unshare', 'nsenter', 'prlimit', 'setarch', 'linux32', 'linux64', 'chroot', 'systemd-run', 'firejail', 'bwrap',
]);

/** Whether a program is one of those, however it's named: a whole path, `npx.cmd`, `npx-cli.js`. */
export function isPackageRunner(command: string): boolean {
  const base = programName(path.basename(command).toLowerCase());
  return PACKAGE_RUNNERS.has(base) || /^pip\d/.test(base);
}

const programName = (file: string) =>
  file
    .replace(/[. ]+$/, '')
    .replace(/\.(?:exe|cmd|bat|ps1|com|js|cjs|mjs)$/, '')
    .replace(/-cli$/, '');

// Programs that run what comes after them, or can: shells, interpreters and,
// with the ones above, what starts another program. A help and not a wall, as
// no list of names can be one (`gh` runs its extensions): what's asked for is a
// yes to the very words.
const RUNS_ANOTHER = new Set([
  'sh', 'ash', 'dash', 'bash', 'rbash', 'zsh', 'rzsh', 'ksh', 'mksh', 'oksh', 'csh', 'tcsh', 'fish', 'elvish', 'nu', 'xonsh', 'osh', 'ysh', 'yash', 'cmd', 'powershell', 'pwsh', 'pwsh-preview',
  'node', 'nodejs', 'tsx', 'ts-node', 'qjs', 'jsc', 'd8', 'python', 'pythonw', 'pypy', 'ipython', 'jython', 'micropython', 'ruby', 'irb', 'jruby', 'perl', 'raku', 'php', 'php-cgi',
  'lua', 'luajit', 'luau', 'tclsh', 'wish', 'expect', 'osascript', 'r', 'rscript', 'julia', 'java', 'jshell', 'jbang', 'groovy', 'kotlin', 'scala', 'swift', 'elixir', 'iex', 'erl', 'escript', 'ghci', 'runghc', 'runhaskell',
  'ocaml', 'sbcl', 'guile', 'racket', 'clojure', 'clj', 'bb', 'awk', 'gawk', 'mawk', 'nawk', 'wscript', 'cscript', 'mshta',
  'xcrun', 'builtin', 'eval', 'source', 'find', 'gfind', 'fd', 'parallel', 'gparallel', 'watch', 'entr', 'make', 'gmake', 'ninja', 'just', 'task', 'rake', 'ant', 'gradle', 'mvn', 'ssh', 'mosh', 'screen', 'tmux', 'open', 'xdg-open', 'launchctl',
  'pkexec', 'login', 'strace', 'ltrace', 'dtrace', 'gdb', 'lldb', 'direnv', 'dotenv', 'dotenvx', 'nodenv', 'rbenv', 'pyenv', 'nvm', 'fnm', 'rtx', 'hyperfine', 'unbuffer', 'rlwrap', 'daemonize',
  // On every Mac, or with Xcode: these start what they're given, or one of their options does.
  'taskpolicy', 'apply', 'lockf', 'ssh-agent', 'ssh-copy-id', 'slogin', 'sshd', 'scp', 'sftp', 'rsync', 'autossh', 'newgrp', 'security', 'lsappinfo', 'shortcuts', 'automator', 'at', 'batch', 'crontab', 'cron', 'fc', 'fcgistarter', 'rotatelogs', 'uux', 'pppd', 'kinit',
  'leaks', 'xctrace', 'sc_usage', 'ktrace', 'trace', 'estrace', 'lockstat', 'plockstat', 'dtruss', 'dapptrace', 'dappprof', 'procsystime', 'tcpdump', 'postlock', 'postmulti', 'ippfind', 'ippeveprinter',
  'vi', 'vim', 'nvim', 'gvim', 'mvim', 'rvim', 'view', 'rview', 'vimdiff', 'vimtutor', 'ex', 'ed', 'emacs', 'emacsclient', 'mg', 'nano', 'pico', 'less', 'more', 'zless', 'zmore', 'bzless', 'bzmore', 'man', 'perldoc', 'pydoc',
  'xcodebuild', 'xcdebug', 'xctest', 'simctl', 'devicectl', 'swift-run', 'swift-package', 'swift-build', 'swift-test', 'cc', 'c++', 'gcc', 'g++', 'clang', 'clang++', 'swiftc', 'c89', 'c99', 'gnumake', 'bmake', 'bison', 'yacc', 'm4', 'gm4', 'bm4', 'rpcgen', 'mib2c',
  'sqlite3', 'dc', 'tar', 'bsdtar', 'gtar', 'zip', 'sort', 'gsort', 'split', 'gsplit', 'gsed', 'diff3', 'sdiff', 'socat', 'ncat',
  'erb', 'rails', 'prove', 'cpan', 'par.pl', 'par', 'parl', 'parldyn', 'pp', 'jrunscript', 'jjs', 'jdb', 'tkcon',
  // An alias it's given on the spot can be any command: `git -c alias.x='!npx y' x`.
  'git', 'git-shell', 'git-upload-pack', 'git-receive-pack', 'git-upload-archive', 'scalar', 'hg', 'jj',
]);

/**
 * Whether a command only says what another program is to do, by the name of the
 * file it starts, wherever that is and whichever version (`python3.13`).
 */
export function runsAnother(command: string): boolean {
  const base = programName(sameLetters(command.split(/[\\/]/).filter(Boolean).at(-1) ?? ''));
  return [base, base.replace(/[-_@.]?v?\d[\d.]*[a-z]?(?:-[\w.-]+)?$/, '')].some((name) => RUNS_ANOTHER.has(name) || PACKAGE_RUNNERS.has(name));
}

/**
 * Words as they'd be told apart by someone reading them, or by a disk that
 * doesn't mind the case: no case, no width or ligature (a Mac opens `/bin/sh`
 * as `/bin/\u017fh`), and nothing that can't be seen.
 */
export function sameLetters(words: string): string {
  return words.normalize('NFKC').replace(/[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\s\u2800]/gu, '').toUpperCase().toLowerCase();
}
