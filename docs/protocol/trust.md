# Runner protocol: Trusting a repo's worktree setup and a folder's hooks

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

### Trusting a repo's worktree setup

A repo's `.threadbear/worktree.json` (docs/thread-worktrees.md) is only
data, but the `setup` and `teardown` it names run by themselves, so without
a gate, starting a thread in a repo someone else wrote would run that repo's
code before you'd said a word. It counts only once you've said yes to it
(`src/patch-trust.ts`, which held patch files until 29 Dec 2026, when they
went: [Patches](patches.md)). Until then it's in the thread's `patches` as
`worktree-setup`, with `untrusted` and `hash`, and new threads there get no
worktree. A plugin a repo carries (`.threadbear/plugins`) asks in its own way,
on the Plugins page ([plugins.md](plugins.md)).

**Developer trust.** Saying yes to a repo's setup is running its code: it
runs as you, with everything you can do, so "a trusted setup can do X" is
never a bug. What the runner does guard is who can put code into it: you, an
agent on Full access (it could run anything already) and commits you pull.
Code written by anyone you didn't approve, above all an agent on Ask, Auto
or Plan, must never run as you through it. That is what the rest of this
section holds, and it holds the same for a folder's Claude Code hooks and a
schedule's check where it says so.

- Trust is kept per repo: the folder holding `.threadbear/`, a git
  worktree counting as its main checkout, so every checkout and worktree
  of a trusted repo is trusted with it. Only a worktree git made counts:
  its `.git` file and the repo's record of it must name each other, so a
  folder can't claim to be a worktree of a trusted repo. The `.git` must
  be a plain file (a symlink to another worktree's, from a zip say, makes
  no worktree), and the record must name that very entry,
  `<folder>/.git`. Repos are kept in `patch-trust-repos.json` in the data
  dir (`src/patch-repos.ts`): when each was trusted, the scripts its setup
  and teardown run as approved (below), and for each `.threadbear` folder seen
  (by real path) when it was trusted, what it held and whether it waits.
  A repo trusted there only for its patches, before they went, has no yes
  for its worktree.json: that was always asked for by itself.
- Once trusted, later versions of the file count without asking: your edits, a
  Full access agent's, a pull, a new worktree. `untrusted` is `"new"` when the
  repo's isn't trusted, and `"changed"` when it is but this folder waits
  again (`changes.note` says why, below) or a script its `setup` or `teardown`
  runs changed (`changes.files`).
- `patches.trust` trusts the one the app showed, checked by hash, so it's what
  you were shown that you said yes to. A waiting one's `hash` is of its version
  and of everything its `.threadbear` folder holds (`cardOf`): a folder changed
  after the card was drawn doesn't match, and is shown again. A folder that
  waits again (below) is taken only as it was when it
  started waiting, unless nothing below Full access could have written it
  since: one changed again after the card was drawn isn't trusted, and
  waits again saying so ("and changed again after it was shown", with the
  files), so the next yes is to what's there then. Clients show it with a way
  to read its files. `patches.untrust` (`tb untrust-patches`) takes it back: it waits
  for a yes again.
- An agent is never the yes: one on Full access can write the file, and you're
  still asked. In a repo you've said yes to, a script the setup runs stays
  approved as a Full access Claude thread's Edit or Write in its own folder
  leaves it (an Edit only of bytes approved before): the agent could run
  anything in the folder already. Only an edit the CLI says it made counts, as the file
  still holds it, never the diff shown to approve one.
- It has to be the file itself, in the repo's own `.threadbear`, not a link or
  in a folder that's one, and home's never counts.
- Always trusted: Threadbear's own checkout (the release's `checkout`, else the
  one the runner runs from), whatever it holds, except that a `.threadbear`
  folder of its changed while an agent below Full access could have written it
  waits too (below, counted from before its first look).
- On Windows, for now, none of it runs by itself: a `teardown` is dropped as it
  loads (its `liveError` says so), and a worktree's `setup` is left
  to the thread's agent (Mike, 25 Dec 2026): a `system.note` says so, and
  the agent is told to run it, once (again if that message is edited and nothing it approved has changed), in
  front of its first message that isn't a slash command, with whatever access the thread has, so in Ask
  it's an ordinary approval and on Full access it just runs. It's asked
  only when the worktree's own copy of the file, and the scripts in
  the repo it's seen to reach, are as they were approved, and never for a thread moved
  from another machine, and only if each script in the repo its command
  names was approved; otherwise the note says why it didn't run. What
  can't be followed doesn't stop it, as it would a command the runner ran:
  on Windows the look stops at npm, so a change to what npm starts, or to
  what a script runs after npm, isn't noticed, and on Full access runs. Following a script there still
  has gaps a repo written against it could use (`clicksOnly` in
  `src/platform.ts`).
  A schedule's check in a repo's folder (outside Threadbear's own
  checkout) doesn't run there either, approved or not: the run goes ahead
  without it and says why. The rule is read once as the runner starts.

**Who can change a trusted repo's setup.** Nothing below Full access
may write a `.threadbear` folder, in any folder or worktree: not its
files, and not the folder itself (making, renaming or linking one).
The repo's worktree.json and its own plugins are in it. The tools are refused it,
and where more could write one a change is caught instead (the last
item). A Claude shell below Full isn't confined (Mike, 17 Dec 2026): on
Linux and Windows its whole session is such a window, but on a Mac it
isn't, so there a shell below Full can write one without
anything noticing. That is part of the same-user gap SECURITY.md
accepts; in Auto, Claude's classifier is told never to write one.

- Claude: in Ask, Auto and Plan an Edit, Write, MultiEdit or
  NotebookEdit into a `.threadbear` folder is denied (`inPatchFolder` and
  `PATCH_FOLDER_REFUSED` in `src/code-writes.ts`; a path starting `~` is
  checked both as home's and as a folder named `~`), as is an MCP tool that
  isn't Threadbear's with a `.threadbear` path in its input. Its shell
  isn't sandboxed (Mike, 17 Dec 2026): in Auto, Claude's classifier is
  told never to write one (`src/auto-mode-rules.ts`), and on a Mac
  nothing else stops or notices one (above).
- Codex: below Full, a file change into a `.threadbear` folder (by its
  paths or its `grantRoot`) and an old-style patch call are declined
  (`src/adapters/codex/approvals.ts`).
- ACP agents (OpenCode and the rest): below Full, an edit into a
  `.threadbear` folder, and any other tool call whose input names one, is
  refused.
- Where that can't hold, a change is caught instead
  (`src/patch-exposure.ts`). The runner keeps a record of the windows in
  which an agent below Full access could have written somewhere unchecked:
  each Claude edit or outside MCP call from its hook to its result (on
  Linux and Windows a Claude session's whole time below Full, as they
  always were; on a Mac not, as when Claude's sandbox covered its shell
  there, so a Mac shell's write isn't caught), a Codex turn from its
  first accepted write, command, permission or outside MCP call, and an
  ACP turn from its first allowed call past reading (left open past the
  turn while background shells or subagents it started run, as a Codex
  turn's is while a subagent's turn runs). A Codex file
  change below Full that makes a folder writable for the session
  (`grantRoot`) makes the rest of the session one. They're kept in
  `patch-exposure.json` across restarts (one left open by a runner that
  stopped ends when it did). A trusted repo's `.threadbear` folder with
  anything in it changed inside a window waits again with "Changed while
  a thread without Full access could have written it" and up to three of
  the files. On a Mac and Linux that's by ctime, which only the kernel
  sets, after the repo or folder was trusted (a folder made since, from
  ten seconds after it was made, as a checkout takes a while, unless a
  window was open then, when from when it was made; a birth time later
  than the earliest change of anything in it was set, as its owner can,
  so it's not used). A folder with more
  than 2000 entries, or one it can't list, waits whenever a window was
  open since, and a card for it can't be said yes to (`unchecked`), as
  what it holds past that wouldn't change the card. On Windows, where a program can set
  ctime, it's by what the folder holds (each entry's name and kind and
  each file's bytes, read afresh each time): changed since last seen with
  any window since, so a change there while a lower access agent ran
  always asks again, as does any window at all for a folder too big to
  read whole. The wait holds until you
  trust the repo again, or until Threadbear makes a worktree there afresh
  from a main it landed or fetched itself (a new slot, or a spare reset to
  main) and its `.threadbear` holds exactly that commit's files, each
  hashed afresh against its blob, and the commit and trees on the way
  against their ids, nothing more (no link, no submodule):
  the look then starts from that moment, less two seconds for a coarse
  disk (THREADBEAR-3P). Not on Windows, where it goes by what the
  folder holds. A held folder's record is never dropped to make room.
- A worktree moved in from another Mac (below, "Moving a thread") waits
  with "This worktree came from another Mac with changes to what
  Threadbear trusts" until you trust it as it is.

**What runs by itself.** `setup` runs when a thread's worktree is made and
`teardown` when it's cleaned up, with no one pressing anything, so what they
run has to be approved by its bytes: the scripts outside `.threadbear` they
reach (a `./scripts/x.sh`, what that runs in turn, a program of yours on
`PATH`), which an agent below Full access may edit, are approved by their
SHA-256, per repo, as you say yes (or as a Full access agent's edit leaves
one). One changed since waits: it's `"changed"` with the file listed, and
nothing runs it unasked until you say yes. It's checked again just before such
a command runs (`verify`), and so is a script it runs in another repo, which
has to be as that repo's own yes has it (`PatchTrust.outsideProblem`: an agent
below Full access working there could otherwise change it and have this one run
it as you). A new thread's `setup` runs from the worktree's own copy of the
file, with the files it names as they are there, only when that copy counts,
and a worktree's `teardown` the same way as the thread's branch has it when
the thread is archived or deleted. Otherwise it's skipped, with a
`system.note` (a notice, for a deleted thread) saying why. `check` isn't held
to it: it runs when a land is asked for, as written, as you, like a command
you type.

The runner can only see a path written in the file, so each of the two must be
one script and plain words: a `./` or `../` path from
the folder holding `.threadbear/`, to an existing file inside the repo
(the git toplevel) that was approved, then arguments made only of
letters, digits and `_ @ % + = : , . / -`. Anything a shell would work
out first (`cd scripts && ./setup.sh`, `FOO=1 ./x`, `sh -c`, `bash x.sh`,
`npm run x`, `npx tsc`, pipes, `;`, `$(...)`, quotes, globs) could run a file
nobody approved, so the file doesn't count at all, trusted or not: its `error`
starts `Not run:`, names the command and says to put the steps in a script. The
runner then runs the script by its absolute path, every word
quoted, from the folder holding `.threadbear/` (`cd '<folder>' &&
'<script>' ...`), so it's the approved file that runs, and the folder its
own relative paths were followed from. Threadbear's own checkout is trusted
whatever it holds, so its commands run as written.

They start (as schedule checks and plugins' commands do) without anything in the environment that
makes a program load other code: `RISKY_ENV`, the shells' startup variables,
`NODE_OPTIONS`, any `LD_*`, `DYLD_*` or `BUN_CONFIG_*`, and the like for
Python, Ruby, Perl and Java, in any case (`isLoaderEnv` in
`src/script-trust.ts`).

So trust covers what runs by itself, checked right
before it runs. What a trusted script does as it runs (the files it
reads, copies or generates, like `cp ./payload.txt ./stage.sh && sh
./stage.sh`) is trusted with it, and a change another process makes
while it runs isn't caught: the same as running a shell script you've
reviewed.

**Only code is followed.** A file a script merely names (an argument,
`$(cat VERSION)`, `< data.txt` into anything but a shell) is approved
with it only if it looks runnable: an extension of `.sh`, `.bash`,
`.zsh`, `.ksh`, `.command`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`,
`.cts`, `.tsx`, `.jsx`, `.py`, `.rb` or `.pl`, the executable bit, or a
`#!` first line; a missing one counts only with one of those
extensions, or with no extension in a command's place (`./bin/tool`).
Anything else is data. What something runs, sources or loads is
followed whatever it looks like: an import, a file `sh`, `bash`, `node`
or `bun` is given, a `source`d file, the `package.json`, `.npmrc` and the
like a package script runs from, a Makefile. A script's behaviour can
still depend on the data files it reads, which can change without
asking, so a script that runs what a data file says (`sh -c "$(cat
cmd.txt)"`) fails closed, as below. Packages npm installed aren't
followed: they're the folder's dependencies (Mike's call, 7 Nov). A
package the repo commits under `node_modules`, or links there from a
workspace, is the repo's own code, so a script that imports packages
follows those as its own files (`src/tracked-packages.ts`), and one it
can't follow (a link, a native addon, more than 100 committed files, a
folder git can't list) refuses the lot. git runs with
`core.fsmonitor` off, so a folder's own `.git/config` can't make that
run anything; so does every other git the runner runs in a thread's
folder, all through `runner/src/safe-git.ts`. A move's git goes further
(`untrustedGit`, below under "Moving a thread", Git).

**The scripts a repo's setup runs.** A trusted `./setup.sh` that runs `./helper.sh`
must not run a changed helper unasked, so from every script a worktree.json
names, the runner follows what it can run or read in the repo and hashes
it too (`runner/src/script-trust.ts`), up to 300 files and 12
scripts deep. A schedule's check and a folder's Claude Code hooks are followed
the same way:

- Shell scripts (by `#!` or `.sh`/`.bash`/`.zsh`), read with a small
  shell lexer: a command that's a path (`./helper.sh`,
  `"$(dirname "$0")/x.sh"`, `${0%/*}/x`, `"$DIR/x"` after
  `DIR="$(cd "$(dirname "$0")" && pwd)"` or `$(git rev-parse
  --show-toplevel)`), `source`/`.`, `sh`/`bash`/`zsh` with a file or a
  literal `-c`, `node`/`bun`/`deno`/`tsx` with a file, what `env`,
  `exec`, `nice`, `nohup`, `timeout`, `taskpolicy`, `xargs`,
  `find -exec` and the like run, `trap` with literal code, and the
  `$(...)`s in words, assignments and unquoted here-docs. A `cd` to a
  path it can work out is followed, so later relative paths resolve.
- Package scripts by a literal name: `npm run x`, `npm test`,
  `yarn x`, `pnpm x`, `bun run x` hash the nearest `package.json` and
  follow that script (and its `pre`/`post`) as shell from the package's
  folder, a program in it that `node_modules/.bin` leads to a file of the
  repo's included; `npm ci`/`install` (any package manager) follows the
  lifecycle scripts (`preinstall`, `postinstall`, `prepare`...) of the
  package, its workspaces and its `file:` dependencies; `npx x`/`bunx x`
  hash `package.json`. `.npmrc`, `.yarnrc(.yml)`, `bunfig.toml`,
  `.pnpmfile.cjs` and `pnpm-workspace.yaml` beside it are hashed, and
  code they load followed. They're read a line at a time (a multiline
  regex over the whole file was quadratic in a run of blank lines, so
  a few MB of newlines held the runner before anyone was asked: Gautam's
  scan, 6 Nov), each once per hash, and one over 1 MB fails closed, as
  does a quoted path with an escape that can't be read or a YAML value
  that isn't a plain path (a tag, anchor, alias, block, or a flow value
  with a path in it). A plugin's `- path:` counts, and so does Yarn
  Classic's `yarn-path ./x.cjs`.
- `make`: the Makefile (and literal `include`s) is hashed and every
  recipe line followed as shell, `$(MAKE)` as `make`, read a line at a
  time, and one over 1 MB fails closed. `-f`/`-C` count however they're
  written (`-fx.mk`, `-sf x.mk`, `--file=x.mk`), and `-f -` (the Makefile
  from make's input) fails closed, as does an `include` of one; every
  `-f` is read, a rule's recipe after `;` is followed, a comment is only
  a comment, `-I` folders are searched for includes, each `-C` goes on
  from the one before, and `.RECIPEPREFIX` and `X != cmd` fail closed as
  `SHELL` does. A shell script
  over 1 MB fails closed too, and so does any file over 32 MB (its
  hash can't be made). A path into the repo by another
  name (`/tmp` for `/private/tmp`) counts as the repo's.
- JavaScript and TypeScript: local imports (a package the repo
  commits too, "Only code is followed" above), and every
  plain string that's the path of a file of the repo's that looks
  runnable (`spawnSync('bash', ['scripts/x.sh'])`). One whose code can't all
  be seen can't be followed: one that loads code by a name worked out as it
  runs (`import(name)`, `` import(`./${x}`) ``, `require(name)`,
  `createRequire`, `node:module`, `node:vm`, `eval`, `Function`, a `data:` or
  `#` specifier, and the rest `src/module-scan.ts` lists), or that can't parse.
- A file redirected into a shell or `source`/`.` (`bash ... < ./steps.txt`), whatever it
  looks like: a flag that makes the shell read commands from its input
  would run it.
- Any other file of the repo's a script names (an argument, `< file`,
  a `./` path anywhere in its text) is hashed if it looks runnable
  (above, "Only code is followed").

It holds what a script writes against what it runs: a file it (or a
script it reaches) writes and also runs, sources, loads or hashes as code
can't be followed, as the bytes that will run were never hashed (`cp
payload.dat run.sh; sh run.sh`, `cat x > run.sh`, `tee`, `mv`, `dd of=`,
`sed -i`, `curl -o`, `${dest:-run.sh}`'s default; a folder copied over
one's folder counts), in any order, and so can't a write to somewhere
worked out as it runs or named by the data once it runs anything at all:
a path from a `$(...)`, `read`, a loop or what a script was handed that
was, a pattern or brace the shell expands, `find -exec ... {}`, `xargs`, a
link the check makes (`ln`), `tar x`, `unzip`, `patch`, `curl -O`, `git
checkout`, `pull`, `reset --hard` and the like. A variable's value is
followed through what sets it, across the scripts a check reaches: one
set to a known path counts as a write to that path, and one set from
something worked out as it runs (`export 'x=..'`, `printf -v`,
`${x:=..}`, `let`) as a write anywhere. What follows a step it can't
follow is still read for what it writes, and written files are matched
by inode too, so a link made before counts. A schedule's check that's
known to write a file it then runs can't be approved, an owner's
included; one that writes somewhere it can't tell is one it can't follow,
like `python3 x.py`. A file in the temp folder from a plain `$(mktemp)`,
and a variable nothing it follows sets (the runner's own, like
`$THREADBEAR_CHECK_STATE`, or a positional handed only those), aren't the
repo's to steer, though the path one makes if it's empty
(`"${UNSET}run.sh"`) still counts. What a program on PATH writes by its
own rules beyond those isn't known (below), and nor is what a JavaScript
or other language's script writes.

What it can't follow, it doesn't guess at: `eval`, `alias`, `bash -c` or
`trap` with code worked out as it runs, `$(cat "$f")` or `$(< "$f")`, a
shell, `node` or `bun` reading its program from a pipe or a here-doc
(`curl ... | sh`), `node --env-file`, a `$'...'` with an escape in a
command or file's place, more than 8 wrappers deep, or from a path that's its input or a file it has
open (`sh /dev/stdin < ./steps.txt`, `node -`, `bash -s` after
`--rcfile`, a `#!` with `-s`, `-c` or `-i`, `/dev/fd/N`, `/proc/self/fd/N`,
`/dev/tty`, or anything outside the repo that isn't a plain file), a
program on PATH for a check a thread that asks first wants approved on a
card unless it's one a Claude Code hook may run (the hook's strict follow,
`checkCardProblem`: a program handed a data file can run it as code by its
own rules, `git -c alias.x='!sh data.txt' x`, `sqlite3 :memory: '.read
data.txt'`, `apply`; an owner's check isn't held to that, and the digest
doesn't change; `case` and `[[ ]]`, bare and at the command's start, are
the shell's own and run nothing, `[[` only in a script bash, zsh or ksh runs
(by its `#!` or by name: dash, a Linux `sh`, runs a program called `[[`),
but there a number compared with `-eq` and
the like, or a name tested with `-v` or `-R`, must be plain and known now,
as bash works them out as arithmetic, whose `a[$(cmd)]` runs a command
from the data; and a program may come only from a folder programs are
installed in, on PATH, by its path or in a hook's settings `env` (the
system's, Homebrew's, `~/.local/bin`, `~/bin`, `~/.bun/bin`, `~/.cargo/bin`,
`~/.nvm/versions/node/*/bin` and the like, and the runner's own PATH, never
the repo or a temp folder; `trustedProgramDirs`), with nothing written in
one or where its programs are installed (`/opt/homebrew`, `~/.local`),
and no `BASH_CMDS`, zsh `commands`, `functions` or `hash name=file`, `set
-A`, `typeset -T`, PATH set in an expansion or arithmetic, `unset PATH`, a
`#!` from another folder, IFS set beyond empty, or an unquoted `$x` whose
value splits into words), `npm version` (its version scripts are followed) and
`npm explore`, any of npm's own commands that could run something of the
folder's for a check or hook, `MAKEFILES`, `MAKEFLAGS`, `AWKPATH` or
`AWKLIBPATH` set, `make --eval`, gawk's `--include`, `-i`, `--load` or
`@include`, a write to a file of your home folder that shells and tools
read as they start (a dot file or folder, a launch agent), for checks and
hooks an interactive or login shell (`bash -ic`, `zsh -l`), a program's
name in another case on a Mac
(`Env`, `Node`: the disk finds them all the same), a
JavaScript file for a schedule's check, however it's run (a `.js` or
`.ts` file, `node`, `nodejs`, `bun`, `deno`, `tsx` or `ts-node`, through
`env`, `npx`, `bunx` or `npm exec` too): what JavaScript runs or loads can
turn on files no hash covers by more routes than a scan can close
(`globalThis.valueOf()` hands out the global object by another name), so
it's followed as far as it can be, its imports hashed, and the check is
one it can't follow (Daybreak 165, after three rounds of review). For a
Claude Code hook, JavaScript is still read, and one that starts programs
itself (an import of
`child_process`, `cluster`, `bun` or a package known to wrap them, like
`execa`, `cross-spawn`, `zx` or `shelljs`; `Bun` or `Deno` other than
under `typeof`; `execve`, by any name, `Reflect.get` included), as what it
runs isn't followed and may be read from data no hash covers
(`execSync(readFileSync('payload.txt'))`, Daybreak 165; for schedule
checks and Claude Code hooks, while a setup or teardown is still followed past
one, and the rest of a check is still followed). For those two, also
what finds its code by its own rules: a test runner (`node --test`, `bun
test`, `deno test`), a `bunfig.toml`, `--preserve-symlinks`, an import
without its extension that more than one file could answer (`helper.ts`
and `helper.js`, a folder's `package.json`, a `.node` addon), and a bare
import beside a `tsconfig.json` or `jsconfig.json` with `paths`,
`baseUrl` or `extends`. Everywhere: `bun` with a flag that loads code or
reads a config (`--preload`, `-r`, `--config`, `--cwd`), `node --run x`
followed as package.json's script `x`, and `NODE_OPTIONS`, `BUN_OPTIONS`
or `PATH` set in quotes (`export 'NODE_OPTIONS=...'`), with a loading
flag in quotes, by `+=`, or any way but a plain assignment (`read`,
`for`, `printf -v`, `${X:=...}`), a variable whose name is worked out as
it runs (`export "${x}NAME=..."`), `bun` or `deno` with a flag not known
to load nothing, `node` with short flags run together (`-pe`), a test
reporter or `--define`, Node's `--env_file` spellings, `npm` with
`--userconfig`, `--node-options` or `--script-shell`, `npx -p` from a
folder, a JavaScript file run by a `#!` with flags beyond a few known to
load nothing, and a relative import with `%` in it. For checks and hooks,
also `--tsconfig`, a `deno.json`, a `bunfig.toml` that preloads or
defines, a `.env` beside `bun` that sets `NODE_OPTIONS` or the like (read
for the names only, never kept), `npm start` with no start script, an
import of a file that isn't there (Bun and tsx load `x.ts` for `./x.js`),
and `this` in a plain function of a script that isn't an ES module
(globalThis, in sloppy mode). Whether a `.js` is one is read from the
nearest `package.json`, only for such a script, through the look's own
reads: hashed with the script, watched (one turning up nearer counts),
and one over 1 MB isn't read at all and fails closed (Daybreak 254).
Every read of a file for trust (`readUpTo` in `src/script-trust.ts`) takes
at most the cap and a byte from one open file, whatever its size says,
opened without waiting, and reads nothing but a plain file (a pipe or
device fails closed); the settings, `.mcp.json` and agent and skill files
are held to 32 MB, and a tsconfig's comments come out in one pass. `node:process` imported whole,
`globalThis.process` as a value, `process.mainModule`, `module.children`,
`module.parent`, `require.main` and `require.cache`, `import.meta` handed
on whole, and `node:sqlite` count as loading code by a name worked out as
it runs (below). What a JavaScript script writes with `fs` isn't tracked
(a check that writes a file it then imports), as before. A
command in a variable or a pattern (`$CMD`,
`"$f"` in a loop, `./s/*.sh`), `source "$1"`, relative paths after a
`cd` to somewhere worked out as it runs, `npm run "$x"`, `npx "$x"`,
workspace-wide runs (`-w`, `--filter`, `-r`), `node -e`, `--require`
of a module worked out as it runs, a file that isn't there yet
(`./build/out.sh`), another language (`python3 x.py`, a `#!` that isn't a
shell or Node), an awk program that runs commands, `$(shell ...)` or
`SHELL` or `.SHELLFLAGS` set in a Makefile (after `export` or
`override`, or for a target), and setting `PATH` to a folder in the repo,
`BASH_ENV`, `NODE_OPTIONS` that loads code and the like. (An empty `PATH`
entry, a leading or trailing `:` or `::`, is the current folder, so that's in
the repo too; a package's `node_modules/.bin` is followed instead.) A worktree
`setup` or `teardown` that names such a script fails closed: the worktree.json
doesn't count, trusted or not, and its `error` starts `Not run:` with the file,
line and what it couldn't follow.

Programs on PATH and installed packages aren't followed: what one
loads from the repo by its own rules (a test runner's tests, a linter's
config, `npx bddgen`'s config) is the folder's to change, as
`node_modules` is. So a script should run only tools
it's fine to run on the repo as it is then.

**The short list of shell.** A folder's Claude Code hooks and settings
commands run by themselves too, their text written by the repo, and the
follower above looks for the shell tricks it knows: every review round
found one it didn't (here-docs, `$'\142ash'`, `sh /dev/stdin`, `env -S`,
a `}` that zsh reads as the end of a group). So those commands are also
parsed into a small grammar and held to an explicit list of programs, and
anything outside it isn't run (`src/shell-allowlist.ts`; Mike's call,
7 Nov, narrowed the same day after an outside review). On the list:

- Grammar: simple commands of literal words, `'...'` and `"..."`
  strings, `\x`, `$NAME`, `${NAME}`, `$?`, `$!`, `$#`, `$$`, `$0`-`$9`,
  `$@`, `$*`, `~` and `~/x`, and `$(...)` whose commands are on the list
  too; pipes, `&&`, `||`, `;` and new lines, but no `&`; `{ ...; }`, `( ... )`
  and `!` before a pipeline; `name=value` on its own, for a lower-case name that
  isn't in the environment or one of zsh's own (`path`, `fpath`...).
  A lone `{` or `}` anywhere but opening or closing a group is refused,
  after a redirect or as a redirect's target too, as zsh and bash read it
  differently. In a script it runs (and a package script)
  also `if`, `while`, `until`, `for ... in`, `case`, comments, `set -e`, `-u`,
  `-x`, `-o pipefail` and zsh's `setopt` of those. A script's `#!` must be a
  shell run plainly (`-e`, `-u`, `-x` at most). A `cd` to a known folder must
  be able to work now; one through a link, or based on `${BASH_SOURCE[0]}` or
  a sourced file's `$0`, which differ between shells, loses track of where it
  is, so a relative path after it is refused.
- Redirects, in every script too: `>` and `>>` only to
  `/dev/null`, written just so, `<` from a literal path, and `N>&M`. Nothing
  writes a file.
- Program names are compared in lower case, by the name they run as (a
  path's last part, which must be what the path resolves to), so `GIT`,
  `/usr/bin/git` and `git` are held to the same, and a link named `cat` to
  `/bin/sh` is refused. A builtin or reserved word in another case or by a
  path (`CD`, `/usr/bin/cd`, `IF`) isn't the shell's own, so it's refused.
- Builtins: `cd`, `echo`, `printf` (a number format only with plain numbers,
  as zsh's reads them as arithmetic), `true`, `false`, `:`, `test`/`[`
  (numbers compared only when they're plain), `exit`, `return`, `shift`,
  `break`, `continue` (a plain number), `read -r`, `wait` and `kill` (`$!`, a
  variable only ever set from it, a plain number or `%1`), `pwd`, `which`,
  `type`, `command -v`, and `.`/`source` of a file of the repo's by a path
  (`./lib.sh`), followed as part of the same shell.
- A file of the repo's (a shell script or JavaScript, followed, and hashed);
  `sh`, `bash`, `zsh`, `dash` or `ksh` with a script, and `node`, `bun` or
  `tsx` with a file (`node` with `--no-warnings` and the like at most; `bun`
  and `tsx` not beside a `bunfig.toml` or a `tsconfig.json` with `paths`, and
  `bun` not beside a `.env` that sets `NODE_OPTIONS` and the like); `npm run
  x`, `npm test`, `pnpm run x`, `yarn run x` and `bun run x` for a script
  that's in `package.json`, followed (with `pre` and `post`) as a script with
  the package's `node_modules/.bin` first on PATH, and not beside an `.npmrc`
  with a key outside a short list that only say where packages come from, a
  `.pnpmfile.cjs`, or a Yarn `yarnPath`
  or plugin; `env`, `nohup`, `nice` and `timeout` only around a script of the
  repo's.
- A script outside the repo, run by an interpreter or by its path, only if
  nobody but you or root could have written it (`ownedPathProblem`), and not a
  package's own program (a path through `node_modules`, as `npm-cli.js exec x`
  runs what it's told). From the path as written, each folder it passes through
  must be yours or root's and not writable by its group or others (a sticky one
  like `/tmp` aside, where only an entry's owner can rename it); each link,
  followed as the system does, yours or root's; the file yours or root's, a
  plain file, and not writable by its group or others; and the whole path must
  resolve, with no `.` or `..` as written. On macOS, `ls -led` must show no
  access list entry that allows anyone else to write, add to or delete from any
  of them (a deny entry, as macOS puts on your home folder, is fine). On Linux
  an access list's mask is the group bits, so the mode covers it; on anything
  else it's refused.
- Otherwise only programs that load no code from the folder, run nothing
  they're handed and write no file, every word literal (`HOOK_PROGRAMS`):
  `cat`, `head`, `tail`, `ls`, `date`, `sleep`, `say` (`-v` and `-r` only, as
  `-o` writes), `afplay`, `jq`, `grep`, `tr`, `wc`, `cut`, `uniq` (one file, as
  a second is written), `basename`, `dirname`, `realpath`, `readlink`, `stat`,
  `pbcopy`, `pbpaste`, `whoami`, `hostname`, `uname`, `tput`, `notify-send`,
  `logger`. `find` with literal words and none of `-exec`, `-execdir`, `-ok`,
  `-okdir`, `-delete`, `-fprint`, `-fprintf`, `-fls`. `awk` with a literal
  program with no `system`, `getline`, `|`, `>`, `@` or `ENVIRON`, and only
  `-F` and `-v`. Not `tee`, `cp`, `mv`, `rm`, `mkdir`, `touch`, `ln`, `chmod`,
  `mktemp`, `curl`, `wget`, `sed`, `sort`, `git`, `gh`, `ssh`, `npx` or `bunx`.

Refused: here-docs and here-strings, process substitution,
backticks, `$((...))`, `[[`, `((`, globs and brace expansion outside a
`case` pattern, `~user`, zsh's `=cmd`, `$x[1]` and `$x:h`, `${x:-...}`
and every other `${...}` form, an unquoted `#`, `^` or `!` in a word, `&>`,
`>|`, `|&`, `&|`, a redirect with no command, functions, `alias`, `eval`,
`exec`, `trap`, `export`, `VAR=x cmd`, any other builtin of bash or zsh
(`emulate`, `zmodload`, `r`...), a command named by a variable whose value
isn't known, and a word worked out as it runs anywhere a program's words are
checked.

#### What changed

A worktree setup asked about again says why, in `PatchInfo.changes`. A folder
that waits again (above) has a `note`: "Changed while a thread without
Full access could have written it" and the files, "This worktree came
from another Mac with changes to what Threadbear trusts", "This worktree's
.threadbear folder didn't match its git commit" or "This worktree checked out
.threadbear changes from an unvouched main branch". A script that changed has the files (`src/patch-changes.ts`): the ones
whose bytes differ (`changed`), that it now runs and didn't (`added`) or
no longer runs (`removed`); for each, the commits since then that
touched it and whether what's on disk is committed; and the lines, for a
changed file both of whose versions could be checked against their
hashes (the old side read with `git cat-file` from the commit trusted
then, or HEAD's, only when it hashes to what was trusted; the new side
only when it still hashes to what the ask is for). The thread's note
names the files too. When git takes more than five seconds, the rest are
named without commits or lines, and git isn't asked again for a minute.
A file outside the folder, or a symlink, gets no commits or "not
committed", as git can't speak for its bytes; a diff line over 1000
characters is cut with a note saying so, never silently.

Each trusted version (when, its files by SHA-256, the repo's HEAD) is kept
in `patch-trust-versions.json` beside the trust file, the last five a
repo. It only describes: nothing in it trusts anything, and a missing or
unreadable one only means the ask says less. Commit subjects, paths and
lines are the repo's text, shown as plain lines with control and
direction characters replaced, so they say who wrote a change only as
far as git can be believed: the lines are what to read.

### Trusting a folder's Claude Code hooks

The runner starts Claude in a thread's folder with that folder's own
settings, `.claude/settings.json` and `.claude/settings.local.json`, and
its `.mcp.json` (the folder's, and those of the folders above it, up to
home), and Claude loads the agents, skills and commands in `.claude/agents`,
`.claude/skills` and `.claude/commands` of the folder and the folders above
it (up to home), and a skill in `.claude/skills` anywhere under the folder
once the agent works on a file beside it (CLI 2.1.318). Some of what they
hold is a command Claude runs by itself: `hooks` (a SessionStart hook runs
as the CLI starts), `statusLine`, `subagentStatusLine`, `fileSuggestion`,
`apiKeyHelper`, `proxyAuthHelper`, `awsCredentialExport`, `awsAuthRefresh`,
`gcpAuthRefresh`, `otelHeadersHelper`, `extraKnownMarketplaces` (and its
alias `additionalMarketplaces`), an MCP server with a `command` or a
`headersHelper`, and the `hooks` and `mcpServers` in an agent's, skill's
or command's frontmatter. The settings' `env` counts too, as a whole:
nothing in it runs, but any variable can send Claude's traffic and the
user's login elsewhere (`ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`,
`HTTPS_PROXY`, `CLAUDE_CODE_USE_BEDROCK` and its endpoint, `OTEL_*`
exporters) or load code (`NODE_OPTIONS`, `PATH`). In a thread that asks
before tools run (Ask or Auto), so do the parts that let tools run without
asking, as Claude applies them before the runner's approval card: the
settings' `permissions` (allow rules, `additionalDirectories`,
`defaultMode`, anything but `deny`, `ask`,
`blockReadsOutsideWorkingDirectories` and `disableBypassPermissionsMode`,
which only narrow), `sandbox` (turning it on lets sandboxed Bash run
unasked), a skill's or command's `allowed-tools` and an agent's
`permissionMode`. In Full they grant nothing more, so they don't count
there. Claude Code in a terminal asks before trusting a folder; the SDK
never does, so the runner asks instead (`src/claude-trust.ts`), with
the worktree setups' store and rules.

- On Windows, for now, a folder whose settings have any of those starts
  Claude without them whatever's been trusted, as one that can't be
  checked does, with nothing to trust (`clicksOnly` in `src/platform.ts`;
  "Trusting a repo's worktree setup" says why).
- A folder whose settings have none of those (a model, plugins switched
  on, deny rules; allow rules in a Full thread) asks nothing, and nothing
  changes. Nor does home, whose `.claude/settings.json` is the user's own;
  a thread there starts with the user and local settings only
  (`settingSources: ["user", "local"]`, home named as an extra directory
  for its CLAUDE.md), as the project source would have Claude pick up the
  `.claude/skills` of any folder under home as the agent works there.
  Similarly, a non-git container folder (a folder outside any git checkout
  with no `.claude/settings.json`, `.claude/settings.local.json`,
  `.mcp.json`, `.claude/agents`, `.claude/commands`, `.claude/skills`,
  `.claude/rules`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, or ancestor
  `CLAUDE.md` up to home) that holds nested git repositories or more than
  500 subfolders stops the nested-skills walk early and starts Claude
  without project or local settings (`settingSources: ["user"]`, with the
  folder named as an extra directory for its `CLAUDE.md`), with no
  `patches` entry or thread `system.note`.
  Frontmatter is read as top-level keys at the left margin.
- Otherwise the hash covers those parts, by file, and every file inside
  the repo that they reach: each word in them that is a file there, with
  a `/` or without (`node hook.mjs`, a server's `"args": ["server.js"]`,
  `NODE_OPTIONS=--require ./x.js`, an allow rule's
  `Bash(./scripts/x.sh:*)`), and what each command runs in turn, followed
  as a setup's commands are (`src/script-trust.ts`:
  imports, shell scripts, `npm run`, `make`). Each command (a hook's,
  `statusLine`'s, a helper's, an MCP server's) is also held to the short
  list of shell ("The short list of shell", above); both must pass.
  Settings with commands and
  no `env` or grants hash as they did before those counted, so trusting
  them holds. It's kept in `patch-trust.json` in the folder's list, as `claude:<hash>`,
  under the same folder key, so a worktree counts as its main checkout and
  Threadbear's own checkout is always trusted.
- What the hash can't cover can't be trusted, whatever's stored: a
  command that runs code it can't follow (`python -m x`, `node .`, `curl
  ... | sh`, a command in a variable, a dynamic `import()` in a script it
  runs), a package run by name (`npx`, `bunx`, `pnpm dlx`, `npm exec`), a
  test runner finding its own tests (`node --test`, `bun test`), an MCP
  server that sets its own `cwd` (its files are followed from the folder), a
  program on PATH, anywhere in what a command runs, that may load or run code from
  the folder by its own rules (a formatter, a test runner, a build tool,
  `git`, which an alias or `core.hooksPath` makes run anything) rather
  than a script, a shell, a JS runner, a package script, a function the
  script defines or a program known to do neither (`echo`, `say`,
  `afplay`, `jq` and the like, `INERT_PROGRAMS` in `src/script-trust.ts`,
  which the short list narrows to ones that write nothing), a
  file or folder in the repo named in an environment variable, or any
  named there by a relative path (`PATH=./bin`, `PYTHONPATH=.`,
  `BASH_ENV=./startup` or `BASH_ENV=startup`, `NODE_OPTIONS=--require
  ./x.js`: whatever reads the variable loads it from wherever it runs),
  `--preserve-symlinks` for Node, a settings file that isn't
  plain JSON, `hooks` or `mcpServers` frontmatter that isn't YAML in the
  one shape read line by line (block mappings and lists, each nested
  deeper than its key, with one-line plain or unescaped quoted values or
  one-line `[a, b]` lists: no block scalars, escapes, anchors, tags,
  comments, flow mappings or quoted keys), other frontmatter that can't be
  read key by key, more than 300 files, or more than 20,000 folders to
  look through for agents, skills and commands (nested skills, outside
  git, or through a link to a folder). Nor can an allow rule (or `allowed-tools`) that covers
  Threadbear's own tools (`mcp__threadbear...`, `mcp__*`, `*`, or
  bypassing permissions: `defaultMode` or an agent's `permissionMode`), in
  a thread that asks first. JavaScript a hook reaches that runs commands
  itself (`child_process`, `Bun.spawn`) is one too: what it runs isn't
  followed.
- While that version isn't trusted, a Claude thread's `patches` has
  `{ id: "claude-settings", source: "claude", file, untrusted, hash,
  helpers?, grants? }`: `file` is the first file with something that runs,
  `helpers` the other files and the scripts, `grants` (a thread that asks
  first) what they'd let run without asking, in words ("Allows Bash
  without asking (.claude/settings.json)"). One that can't be trusted is
  `{ id: "claude-settings", source: "claude", file, error }` instead, with
  no hash to trust. Codex threads don't get it.
- A Claude session starts without the folder's project and local
  settings (`settingSources: ["user"]`), and gets back, as flag settings
  (the SDK's `settings`), only what can't run anything or widen access,
  merged as Claude merges them: the narrowing `permissions` above,
  `model`, `effortLevel`, `alwaysThinkingEnabled`, `outputStyle`,
  `language`, `attribution`, `includeCoAuthoredBy`,
  `includeGitInstructions`, `respectGitignore`, `cleanupPeriodDays`,
  `enabledPlugins`, `deniedMcpServers`, `disabledMcpjsonServers`,
  `claudeMdExcludes` and `skillOverrides`. Flag settings sit above project
  ones, and Claude takes some keys from them that it ignores from a repo
  (`processWrapper`, `autoMemoryDirectory`, `sandbox` paths), so the copy
  is a list of what's kept, not of what's dropped. The folder is named as
  an extra directory with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`,
  which brings its CLAUDE.md back without its settings. What doesn't
  come: the folder's `.claude/skills`, `agents` and `commands`, CLAUDE.md
  files above the folder, and `.mcp.json` servers. The thread gets a
  `system.note` saying so, once per version.
- `patches.trust` with that `file` and `hash` trusts it. Trusting the
  version a thread that asks first was shown also trusts what it runs for
  a Full thread there. A session that started without them is replaced by
  a fresh one (resuming the same conversation) at the next message, as is
  one that started with them when a new version arrives that isn't
  trusted, or when the thread leaves Full and the folder's grants aren't
  trusted. A CLI's own turns between messages keep what it started with,
  except that a session started in Full with grants that aren't trusted
  for a thread that asks first (`heldGrants`) sends every tool call to the
  approval check, past the CLI's allow rules, from the moment the thread
  leaves Full (a PreToolUse hook answering `ask`).
- **Looking ahead**: a first message may use the look taken as its page opened, if it found
  nothing and all it touched stats the same; else it looks afresh (runner/src/look-ahead.ts).
- What a command reaches is hashed up to the top of the repo, or of the
  outer repo when an `.mcp.json` or `.claude` folder above the thread's
  folder is in one (a thread in a submodule).
- Once trusted they load in every mode, as in Claude Code (Mike, 19 Dec
  2026). From 13 to 19 Dec they loaded only on Full access (Daybreak
  253: a hook runs in the session as soon as it fires, so below Full a
  shell could rewrite what it runs before the next message's look). That
  is now an accepted gap under SECURITY.md's same-user boundary.
- An agent's Edit or Write to one of the settings files trusts them as it
  leaves them; to a script they name, only when an earlier version was
  trusted, as with a setup's scripts. Either only with the file as that
  edit left it, and every other file the settings' hash covers bytes
  trusted before or another such edit's. Only on Full access, only a file inside the thread's
  folder, and an Edit only of a file that was trusted bytes (or none).

**Agent writes that run as code** (`src/code-writes.ts`). Outside Full
access, permission to edit a file isn't permission to run it, so an Edit,
MultiEdit or Write by a Claude thread in Ask or Auto, or a Codex patch
outside Full access, of a file Threadbear runs by itself always asks: anything in a
`.threadbear` folder, a repo's or home's (which is refused outright, above),
`.claude/settings*.json`
(home's too), an `.mcp.json`, any file in an added agent plugin's folder
(its skills and MCP servers, used once trusted again: Daybreak 249), a
script the thread folder's Claude settings name, the runner's own data dir (`patch-trust.json` is the trust itself),
where a link straight in it leads and the email watcher's scripts with
their folders (`protectedOutside`, secrets-guard.ts; a Claude thread's edit
of those is refused outright, as of the data dir),
every file a schedule's check on this runner reaches from its folder (the
check's scripts, what they run in turn, absolute and linked ones, one it
names that isn't there yet; a check still running though its schedule was changed or deleted since,
here or in the runner handing over (its running marker says what and where;
an older release's that doesn't makes every edit ask until it ends),
paused and finished schedules too, as Resume and
Run now run them again unasked; read afresh at each edit, so a new or changed
check counts at once, and a check that runs something it can't follow makes
every edit in its repo ask): its approval is a digest taken just before the
shell opens them, so an edit after that would run unattended (Daybreak 126),
and every Claude login's user settings (`settings*.json` and `.claude.json` in
its config folder, and `~/.claude.json`, by their names whether they're
there yet or not, and what a link from them points at) and the paths their commands and the thread folder's
settings' name, there yet or not, from the login's folder or the thread's
(where hooks run), with what each command reaches as a shell runs it (the
script, quoted names included, and what it imports or runs in turn).

A trusted repo's setup and check don't count: setup runs what's committed, in a new
worktree, and the check when a land is asked for, so neither runs what an agent
just wrote until it has got past a step that's asked about. In Threadbear's own
checkout, where a changed script is never asked about again, an edit to its
worktree.json, or to a script its setup, check or teardown names, does ask, and
a teardown there that can't be followed makes every edit ask: the thread says
so (a `system.note`, once per command, the first time an edit asks for it),
with the file, the command, why, and what to change. Land itself runs
nothing else from the branch on this Mac: a format command in the branch's
`.git-blame-ignore-revs` runs only when main's list has the same command,
paths and config, with config the branch didn't change, and stops the land
before anything runs otherwise; a branch adding a command to main's list,
or changing a config file one runs with, lands only with `tb land
--allow-format <id>` for exactly what's shown (docs/thread-worktrees.md). A repo's setup has to
keep that true: `worktree-setup.sh` won't `npm install` in the main checkout while
it has uncommitted changes. A settings hook that can't be followed all
the way doesn't make every edit ask: those are the user's own hooks, so what they load by a
name worked out as they run, or from outside the repo they're followed
in, isn't guarded. What such a hook runs by name (`npm test`, a tool on PATH)
is the folder's own code, run as its owner set it up, and isn't followed.
Names are matched as written and as the disk has them (through symlinks,
a link to a file not there yet included, and without case, as macOS names
a file either way). The runner's PreToolUse hook answers `ask` for these,
which reaches the approval card whatever an "Always allow" rule, the
user's own allow rules or Auto's classifier would have said. The card's
`title` ends "(Threadbear runs this file as code)", or "(Threadbear can't tell
whether this file runs as code)" when only something it can't follow made it ask, and
its `options` have no
`allowAlways`, and an `allowAlways` answer counts as `allow` once (Codex:
the thread's file-change rule is passed over for it, and isn't added). What
it writes still isn't trusted (above): Mike trusts it in Setup and hooks. On Full
access none of this changes anything.

### Git used for worktrees and deployment

Worktree creation, landing and format replay use the same hostile-repository Git
boundary as moves: no configured hooks, filters, signing or merge programs run.
A configured merge driver is replaced by Git's text merge. Repository-scoped
includes (`include.*` and conditional `includeIf.*`) are refused: they can add a driver only after a new
worktree exists. Local settings must be passive or explicitly neutralized by this
wrapper: a setting in a section whose settings run nothing here (`branch.*`,
`core.*`, `lfs.*` and the like, as tools write them) passes unless its name
says it names a program or moves a transfer (`*command`, `*helper`, `*proxy`,
`*hook`, `*filter`, `*bundleuri`); any other setting fails closed with guidance to move it
to global configuration. `core.protectNTFS` and `core.protectHFS` are always on,
and a repository that switches either off is refused. Owner-global configuration remains the owner's choice. Network operations
refuse repository-local URL rewrites and HTTP configuration; move those settings
to the owner's global configuration when needed. Setup's upstream check uses
that boundary too.

A fetch, clone, ls-remote or push to a repository on the same machine starts
git-upload-pack or git-receive-pack there, which read that repository's own
config (command-line settings don't reach them) and, for a push, run its
hooks. So the wrapper names that server itself, as a fixed command with its
own settings (no hooks, no alternate-refs program, no transport of its own),
and refuses one a caller names (`--upload-pack`, `--receive-pack`, `--exec`,
clone's `-u`, in any spelling),
and refuses a transfer that could reach repositories both on this machine and
across the network. Before any transfer, as a second layer, the wrapper reads every repository the command could
open: each word of the command and each option's value, and for a fetch, push
or ls-remote every remote the repo has (including `.git/remotes` and
`.git/branches` ones), found as Git finds them (`~/` under HOME, `file://`
decoded, trailing slashes dropped, a relative one read from the repository's
top folder and `.git` too, each `.git` suffix Git tries, `.git` files followed;
a `file://` address with `?`, `#` or `%`, or one a URL parser would change, is
refused). A fetch or push
whose repository is a path or address uses no remote, so then only it is read.
It refuses the
transfer when one says it's a partial clone, has conditional includes or a
setting it hasn't been checked for; a local push target must be a bare
repository of its own with only plain settings (no `receive.*`, `lfs.*` or
`core.worktree`) and no hooks. With no repository named, the ones the branch's
settings name (`branch.*.remote`, `branch.*.pushRemote`, `remote.pushDefault`)
are read too. Another user's `~name` path isn't followed, so it
is refused.

A prepared release merge verifies tip/history and recursive merge-base objects,
recomputes its stored preview tree in a fresh bare repository without
configuration or attributes, applies the settled conflict blobs there, and
fast-forwards to a commit of exactly that tree. Deployment refuses replacement
refs and grafts, reads the selected commit's original blobs with commit-graphs
disabled, hashes every traversed commit/tree/blob against its object ID, and
verifies the installed snapshot's SHA-256 before recording it in
release.json. Archive export attributes cannot change which files are installed.

Automatic updates verify both object identities and the materialized tracked files
before executing deployment modules. Automatic launcher restaging starts a helper
from the trusted running release, materializes committed main in
`<home>/runner/reinstall/source`, and runs only that snapshot's installer with
`--stage`. Uncommitted installer or launcher changes in the original checkout
are not imported by this automatic path.

### Sandboxed threads (taken out)

An experiment from 6 Nov 2026 ran a thread's Claude Code in a Docker
container when its folder was under one of `runner.json`'s `sandbox:
{ folders }`. It was taken out on 16 Nov 2026, unfinished and before
anyone relied on it. What's left fails closed for a copy that had it on:
a thread in a folder `sandbox.folders` still names, or one whose record
says it ran shut in one (`confined`), isn't started (`threads.create`
refuses, and a message to an old one gets a note saying why) rather than
running on the machine instead; taking `sandbox` out of runner.json says
that's fine. Such a thread counts as the least access there is, below
even Ask, so its title and words reach no other thread without a card
(a quiet-inbox wait), and it gets no lab review (which would run its
tests on the machine). `threads.create` with `confined: true` (an older runner
handing over a sandboxed agent's call) is refused. A thread's move still
says `unconfine: false` for an agent's to an older runner across a
handover (the phone's path too), and the runner reads `unconfine: false`
from one as `byAgent`.
