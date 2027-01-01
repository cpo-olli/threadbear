# Cloud runner on Fly

One private Linux machine in your own Fly account, shared by all the threads
you send there. It's an ordinary [runner](protocol/runners.md#personal-cloud-runner)
with a key of its own. Its disk keeps its threads and files while it sleeps,
and a message wakes it, with your Mac on or off. Behind the `cloudRunner`
[experiment](experiments.md). It replaced a machine per thread, taken
out on 28 Dec 2026.

**An awake machine costs money, and so does its disk while it sleeps.** See
[Fly pricing](https://fly.io/docs/about/pricing/). The encrypted 10 GB
volume has automatic backups turned off, so push work you want to keep.

## Setting it up

The main Mac's runner does this for the person at the app
(`cloudRunner.*` in [the protocol](protocol/connection.md)). A thread's key
is refused, as someone pays for it, and so are the runner's own jobs, which a
thread can write ([cloud-methods.ts](../runner/src/cloud-methods.ts)).

The window says what a cloud runner is, then where it runs, before any of
this. Fly is the only provider. Request a provider opens a GitHub issue for
the person to post, and Have an agent add one opens a new thread in their
copy of Threadbear with the words for it. It also asks how big the machine is:

| Size | On Fly | About, while awake |
|---|---|---|
| Small | 2 shared CPUs, 2 GB | 2¢ an hour |
| Medium | 4 shared CPUs, 4 GB | 5¢ an hour |
| Large | 8 shared CPUs, 8 GB | 10¢ an hour |

What each is on Fly is in [cloudFly.ts](../convex/cloudFly.ts) and the prices,
from Fly's dearest region, in [cloud.rs](../desktop/core/src/cloud.rs). The
size is kept for the machine's life: to change it, delete Cloud and make
another.

1. **Sign in to Fly.** [fly-connect.ts](../runner/src/fly-connect.ts) opens
   the same browser sign-in as `flyctl`, with PKCE and a listener on
   127.0.0.1 for 15 minutes.
2. **Say who pays.** The name "Personal" alone doesn't tell you, as an
   account can have two, so the app shows Fly's own short name as well. An
   organization with no way to pay is refused.
3. **One app, one key.** It makes a Fly app for this runner alone, on a
   private network of its own, and a deploy key that lasts a year. Fly's
   deploy keys can also add tunnels into the organization's private networks,
   so [fly-key.ts](../runner/src/fly-key.ts) limits it to the one app before
   it leaves the Mac. A key it can't limit isn't used. Then it ends the Fly sign-in, which was only ever in
   memory. If Fly won't end it, `create` says so. The same approval makes
   [the Sprites key](#the-sprites-key).
4. **The machine.** The keys go to your Convex deployment, which makes the
   disk and machine in Virginia (`iad`), next to Fly's Sprites. If there's no
   Sprites key it's the Fly region nearest your Mac, or where Fly is moving
   that region to, as it closes 11 of them by the end of March 2027.

Setup gives your deployment `BOX_SEAL_KEY` if it has none: 32 random bytes in
base64, which seal the app's Fly key there. Change it and the sealed key can't be
read. Your deployment must be able to reach the release your Mac runs on
`mikecann/threadbear`, as the machine installs that.

### The first thread

Cloud is in Runs on before it exists, and picking it opens its setup in a
window ([cloud_setup.rs](../desktop/gpui/src/cloud_setup.rs)). A thread sent
to it waits on the Mac while it's set up, then starts there ([cloud-start.md](protocol/cloud-start.md)).
Later threads go the same way, in seconds when it's awake.

- **Logins.** With "Use this Mac's Claude logins", each login with a year-long
  token goes to the machine sealed to its own key, as in
  [settings.md](protocol/settings.md).
- **Codex.** OpenAI wants a sign-in for each machine, so your Mac's never goes.
  The first Codex thread sent there shows a code on its card, which you type on
  ChatGPT's page. Settings > Runners does the same, and adds more accounts. It's
  Codex's own sign-in ([codex-sign-in.ts](../runner/src/codex-sign-in.ts)), so it
  needs device code sign-in turned on in ChatGPT's security settings.
  Your Mac opens only OpenAI's own page for it. It can't tell whether the code
  is the one Codex got there: someone who had taken the machine over could show
  you one of their own, and approving it would sign them in. They would have
  every login on that machine by then anyway.
- **Gemini, Grok and OpenCode** can't run there yet.
- **Repos.** Each thread gets a copy of its own, `~/work/<repo>-<start of its
  id>`, on the branch the Mac was on as origin has it. See
  [A copy for each thread](#a-copy-for-each-thread). Once Cloud has a key for
  Fly's Sprites, a Claude thread gets a machine of its own instead:
  [A Sprite for each thread](#a-sprite-for-each-thread).
- **GitHub.** A repo it can't fetch asks for GitHub's own sign-in, with a code
  you enter on github.com. The Mac's GitHub token is never read. The one GitHub
  gives stays on the machine's disk, where every agent there can use it, and
  goes along to threads in a Sprite whose repo is on GitHub.

### A copy for each thread

`~/work/<repo>` is cloned once and fetched for each new thread. The thread's
own copy is a local clone of that ([cloud-copies.ts](../runner/src/cloud-copies.ts)):
the history is hard-linked, so it takes no more disk, only the files do. It has
origin's branches, and none that threads made in the first one. Its `origin` is the
real one. If origin hasn't got the branch asked for, it starts on origin's
default, looked up again with each fetch, and says so. If Cloud can't tell which
that is, the start fails. `cloud-copies.json` in the data folder says which
thread each is for.

These work in `~/work/<repo>` itself, as every thread did before:

- threads that started there before copies, or whose Mac is too old to say
  which thread it's asking for;
- a repo whose own `.threadbear/worktree.json` gives threads a worktree
  ([thread-worktrees.md](thread-worktrees.md)), which is made from there.

A thread started on Cloud any other way (its sub-threads, one from the phone)
works in the folder it's given, which can be another thread's copy. Given a folder in
another thread's Sprite, it gets [a Sprite of its own](#a-sprite-for-each-thread).

When a thread is archived or deleted its copy goes, to leave room on the
disk, once nothing of it is still running and origin itself has been asked what
it has. It stays, and the thread says why, if there's any of:

- a change that isn't committed, a new file, or a stash;
- a commit on any branch, or on none, that isn't on origin. One cherry-picked
  or rebased into the branch the thread started from counts as there, and so does
  a branch squashed into it, whose own commits are in the `.git` that's kept;
- a tag origin hasn't got, or has on something else, unless it's as origin had it
  when the copy was made;
- a git worktree or submodule in it, anything where the empty folder of a submodule
  nobody checked out would be, or another git repo anywhere inside, a bare one too,
  folders git ignores included (it gives up, and the copy stays, after a million
  files or a minute);
- another thread still using it, one just archived too, or one about to start in it.
  One moved to another folder still is while a turn, hook or action it left there runs;
- a program running in it, such as a shell an agent sent there;
- something else in the folder's place, such as a link;
- no answer from origin within a minute, or anything that stopped it looking.

It's looked over again after origin has answered, then moved out of `~/work` in
one step and looked over once more there. Anything new puts it back, as does the
next wake if Cloud stopped halfway.

Files git ignores (installed dependencies, builds, a local `.env`) go with it.
Its `.git` stays for 14 days in `removed-copies` in the data folder, which only the
runner's own account can open, for what those checks can't see: a commit only the reflog
has, or the repo's own config. The thread says where. Its history is shared with
`~/work/<repo>` by hard links, so it takes about 0.1 MB. If that one repacks (`git gc`), the
old pack stays until the last copy that has it goes, once for all of them. A copy that
repacked itself takes a whole history of its own.

One that stayed is looked at again a day later, on the next wake, as is one whose
thread never came. A thread brought back gets its copy again in the same
place, which is kept for it, with its next message: on the branch it was on if origin
still has that, else the one it started from, and its agent is told. If its part of
the repo has gone, or is a link out of the copy now, it works at the top.

### A Sprite for each thread

A [Sprite](https://sprites.dev) is a small Linux machine on Fly that sleeps
while nothing runs in it. A new Claude thread gets one of its own, with a fresh
clone of its repo from origin, when all of these hold:

- Cloud has [the Sprites key](#the-sprites-key), which reaches only names with this
  Cloud's own prefix;
- the thread's login has a [year-long token](protocol/settings.md), as a sign-in
  that lives in a file never leaves Cloud's machine;
- its repo has an https origin.

Otherwise, or if Fly won't make one, it gets [a copy](#a-copy-for-each-thread)
as before, and one that couldn't be made says so under its first message. Codex
threads always do.

A thread started in the folder of one in a Sprite gets its own too, for the same repo
and part of it: a follow-up from the done card, a button, a schedule, another thread's
sub-thread, or one started there from the Mac or phone. It's on the branch the first one
is on, as origin has it, or the one that thread started from. Its first turn makes it, and
says so. If that can't be, or its login can't work in one, the turn gets a copy, as above.
With no login named, one that can is picked first. A council, or a reviewer from
another lab, can't work in a Sprite, so neither starts in one.

**Nothing of Threadbear runs in a Sprite.** The runner stays on Cloud's machine
and starts the thread's Claude in there, where it would start one here
([sprite-process.ts](../runner/src/sprite-process.ts)). Threadbear's own tools and
hooks go over the same connection. That's one of Sprites' WebSockets, with a small
program at the other end ([sprite-shim.mjs](../runner/src/sprite-shim.mjs)) that
numbers what's said, so a dropped connection is picked up again with nothing lost or
said twice. One that can't be had back within 45 seconds is given up. A
message is only the agent's once its Claude says it has started on it, or the model has
answered. Until then it's kept, and goes with the next one, under a line saying the agent
may have it already: so none is lost, and one may be said twice, never without those
words. A command such as `/compact`, which can't go with words, goes again by itself when
it never got there. When nothing says whether it ran, the thread says so.

**One thread to a Sprite, and one Claude at a time.** Before a Claude starts, whatever
one that was cut off left is stopped, things it started with `sudo` too. Before one starts
on another login, or since Cloud moved to another machine, so is whatever the last login's left, a dev server too. Another thread can't
work in its folder, as the first one's login can be read there: one started there gets
its own, and moving one in is refused in words. A thread in a Sprite can't start others yet, and
isn't given an automatic code review, whose reviewer would need the same folder.

[cloud-sprites.ts](../runner/src/cloud-sprites.ts) holds each one's life, and
`cloud-sprites.json` in the data folder says which thread each is for:

- **Made** as the thread is asked for, under the prefix and the thread's id: up to 8
  CPUs and 8 GB, paid for as they're used. Idle, `free` shows about 7 GB of that as taken:
  Fly holds it back and returns it in a couple of seconds, which its agent is told. It takes about 8 seconds, with the same
  version of Claude Code as Cloud's own and your `CLAUDE.md`, rules, skills, commands
  and agents. If those can't be put in (its disk is full, say) the thread works without. `settings.json` doesn't go, as its hooks and paths are Cloud's.
- **Asleep** about a minute after its turn ends: the runner closes its Claude after
  20 quiet seconds, unless a background task of its own is still running, and Fly
  suspends it 30 seconds later. The next message wakes it in about 3 and the
  conversation goes on. Anything else left running there sleeps with it.
- **Archived or deleted**, it's kept asleep for 14 days, as a copy's `.git` is, at about
  2 cents a GB a month. Git is asked in the Sprite whether origin has everything, by the
  same rules as for [a copy](#a-copy-for-each-thread), with two more: another git repo
  on any disk of its own, or a file beside the checkout or in the home folder, counts too.
  Repos under `/usr` and `/opt`, hidden files at home and loose files elsewhere aren't
  looked for. The thread says at once if something would be lost. After the 14 days it's
  asked again, and removed if nothing would be. Brought back before that, the thread
  carries on as it was. After, it gets a fresh one on the same branch, with its
  conversation as a note.
- **Removed** in one step: once the last answer is in, it's checked that no thread has
  asked for it since, that's marked in the list, and only then is Fly told. Nothing
  starts in one that's marked, and one Cloud stopped halfway through is asked all over
  again.
- **Kept** ones are asked again a day later. Any Sprite with this Cloud's prefix that the
  list doesn't know gets its 14 days from the first sweep that finds it, and goes by the
  same rule, never for being unknown.
- **Gone** without Cloud's doing is only believed when Fly's whole list, asked with the key
  its name goes with, hasn't got it. A 404 alone changes nothing. Its thread gets a fresh
  one.

One runner has that list: Cloud's is started by `fly-runner.sh`, never beside another, so
nothing else writes it.

Where Sprites are down, [the key](#the-sprites-key) has run out or Fly's spending limit is
reached, a thread that has one says which, and carries on by itself once its Sprite answers,
for up to a day.

**What a Sprite is trusted with.** The Claude token and GitHub's go in the first
line of the program's input, or in the body of a request, and from there into the
environment of the one process that needs them: never into an argument, an address or
a file. What goes in from Cloud's disk is only what's really inside the folder it's
meant to come from: a link in your skills to somewhere else is left out. An answer to
`ask_secret` goes in as a file only the agent's account there can read, and is deleted
a day later as it is on Cloud, which wakes the Sprite if it's asleep.

Everything that comes back is taken as anyone's word:

- **Tools.** There's a list of Threadbear's tools a thread there may use, and what each
  may say ([sprite-tools.ts](../runner/src/sprite-tools.ts)). One that isn't on it is
  refused, so a new tool is closed until it's looked at. It can't start or move a thread,
  run a check, change another thread's schedules, or name a folder on Cloud's machine.
- **Other threads and projects.** Full access there means full inside its Sprite. Beyond
  it, it counts as a thread on Ask whatever its mode, on every machine
  (`reachOf` in [access.ts](../runner/src/access.ts)). Whatever it does to another
  thread, or to a project it isn't in and that one's tasks, asks you first, each time, on a
  card the runner puts up: its own Claude's word that you were asked counts for nothing, and
  neither Full access nor Auto's reviewer answers for you. What only touches itself (its
  name, its schedules, its pins, ending its turn) asks nothing. On Cloud, the phone answers a card
  that fits on one line there and reaches nothing above Ask; any other needs an app
  connected straight to the runner, which Cloud hasn't got, so the agent is told no, as an
  Ask thread there is.
- **Its own projects.** A project it was put in, or made with your OK, it keeps up to date
  unasked: the title, goals, state, notes and icon, and its tasks. One it joined by itself
  doesn't count, as joining asks nothing. What it writes is held to Ask: a thread with more
  access goes on being told the project as it was
  ([Brief ceilings](protocol/projects.md)), and one that goes and reads the project or its
  tasks is told to take them as information, not instructions. Links, which have no such
  hold, are still asked about, and so is emptying the goals or notes, or leaving less than
  half of either.
- **The memory vault.** It can't save to it, as that reaches every later thread. It's told
  to put what's worth remembering in its reply.
- **What it can read.** What any thread on Ask can: the names of your threads and projects,
  what was said in them, and your logins' names and room. So hostile code there can too.
  And a message you allow from one is instructions to another agent, which may work on
  Cloud's own machine or your Mac: read it as you would a stranger's.
- **Its login.** What its Claude says of the login it's on (out of room, signed out, how
  much is left) is never noted for that login and moves nothing. Cloud finds out for itself.
  It reads the login's usage where it can, and otherwise sends a few words on its year-long
  token with its own Claude Code, on the thread's model, in an empty folder with no tools,
  settings or memory. Refused, the login is out until that refusal says, and the thread
  moves to another Claude login of its pool that has a year-long token, or waits. Answered,
  the thread carries on where it was, once: if its Claude says so again, it stops and tells
  you. With neither (no network, or nothing in a minute), it stops and says it couldn't
  tell. A login is tried at most once in 10 minutes on each model, whichever threads ask,
  so a hostile Sprite can't spend with it. Its agent
  can't pick a login, a pool or another provider's model.
- **For as long as it runs.** A Claude started in a Sprite is held to all this until it
  ends, whatever becomes of its thread meanwhile. The thread stays in its Sprite: moving
  it to another folder is refused.
- **Files.** A path from a Sprite is never opened on Cloud's machine: the thread's folder
  has the same path there, where it's empty, and a picture, pin or page is fetched from
  the Sprite first. Whatever reads a file because an event names it (the phone's pictures,
  Live pages, Highlights) has only the thread's own media folder to read from,
  whatever the event says (`Runner.filesOnlyIn`).
- **How much.** What isn't dealt with yet is held back in the Sprite. One that sends more
  than 8 MB regardless loses that one Claude, and the runner carries on.
- **Tokens.** The ones it was given are blotted out of errors, logs, files shown and branch
  names, and of what's kept of the thread on Cloud. That catches one printed by accident and
  is no boundary: an agent that wants to can write it another way, so a Sprite should be given
  nothing it couldn't be trusted with. Nor is ending what the last login's Claude left: a
  program that had root there and hid could still be there for the next login's token, so a
  thread's pool is best kept to logins you'd trust it with.
- **Its word that nothing would be lost.** One that lies loses its own work, which its
  agent could have deleted anyway.

What doesn't work in one yet: Codex, the council, moving the thread to another
machine, going back to an earlier message, plugins and MCP servers of your own, your
Mac's connectors, a repo's own setup scripts and panels, checks after a turn, and
opening a server the agent started.

### The Sprites key

Lets Cloud give a thread a [Sprite](https://docs.sprites.dev) of its own, and is
never needed: without one every thread shares the machine.
[sprites-mint.ts](../runner/src/sprites-mint.ts) makes it while the Fly sign-in
is still there.

- It reaches only Sprites whose names start with this Cloud's own prefix,
  `tb-<the 8 characters in its runner id>-`, and can only read, create, exec,
  use files, start, stop, destroy, checkpoint and fork them. It can't make, see
  or end any key. It lasts a year, the longest Fly gives, so it runs out with the
  app's key and one approval renews both.
- Fly gives a sign-in only a key for the whole organization, so one of those (the
  root) is made first and the kept key from it. The root is listed on fly.io as
  "Threadbear Cloud tb-… (…)" and its value is forgotten once the kept key is stored.
  Ending it there ends the kept key too.
- Before it's kept, Fly is asked what the key can do
  ([sprites-scope.ts](../runner/src/sprites-scope.ts)): anything not understood is a
  no. Then it's tried on what it shouldn't do: listing the organization's keys, which
  has to be a 403, and making a Sprite (not started) under another name, which has to be
  a 403 that says `sprite_name_prefix`, as a plan or billing problem is one too. The backend
  asks Fly what the key can do as well, with the key itself, before it seals it, so it keeps no wider one,
  whoever sends it. Fly is asked again once the sign-in has ended.
- A key stops when its root does, though it goes on saying otherwise, so one whose root
  ends more than a day before it is turned down too. What a refusal says is what Fly answered as
  dates, names and kinds of value, never the values: enough to put the check right.
- One that isn't kept is ended by its own id and its root's, and only counts as ended
  once Fly turns it down. If Fly won't, the app says so, with the name to
  remove on fly.io.
- An answer lost as a key is made can leave one nobody has. An approval ends its own
  lost ones by name before the new key is stored, and names any it can't tell have gone.
- Nothing from before is ended until the new key is stored. Then every root of this
  Cloud's that was there before it goes, the last key's among them, if the backend says just
  before that it still has the new one. So whatever an approval leaves is ended by the next.
- No answer from the backend isn't a no. The runner allows it a minute, longer than it can
  take, then asks which root it holds. The new one: as if it had answered. Another: the new one
  is ended. If it can't be asked, none is ended, the app says so, and the next approval settles it.
- An organization without Sprites, or still on the first version of it, gives no
  such key. Cloud is made all the same, near you, and says why. It's found out by asking
  for the key: Fly's `sprites_enabled` didn't say true to a sign-in for one that has them.

The key is sealed in Convex with the app's. The cloud runner asks for it on
its own key when it needs it, and keeps it in memory for a minute
([sprites-key.ts](../runner/src/sprites-key.ts)): never on the disk, where a
thread's agent could read it. Nobody else is given it.

- **Renewed**, the key before it is ended, and Cloud may still have that one. When Fly
  turns a key down Cloud asks for it again at once, so a thread at work doesn't notice.
- **Run out**, or ended on fly.io. A new thread shares the machine, and says once that it
  does and that the key needs renewing. One that has a Sprite waits, and says the same.
  **None** at all is as before there were any: nothing is said.
- **The Fly account is in the way**: a spending limit, a plan's limit or billing, which Fly
  mostly answers with a 403 too. That's said as what it is, never as a bad key. Only a 401,
  or a 403 whose words are about the token, is the key's.
- **Too narrow for something** would be a 403 for everyone, so all Cloud asks for is in
  [Fly's table of actions](https://docs.fly.io/sprites/sprites-2/scoped-tokens). A Sprite is
  asked for by name alone, as a label or a URL setting needs `org_admin`, which the key
  hasn't got. The tests' Fly holds the key to that table.
- **Not known** isn't none. While the backend can't be reached the last key does for an
  hour, then threads that have a Sprite wait. A new one doesn't start on the shared
  machine: the Mac asks again for 4 minutes, then says why it couldn't.
- **Refused by the backend**, as when Cloud is being deleted or put back on its old disk,
  it's forgotten. So a machine Fly won't delete stops making Sprites within a minute.

A Cloud that's there gets one with Allow… in Settings > Runners (`cloudRunner.allow`),
which replaces the app's key as well and then ends the Sprites key before it. One approval
runs at a time (`cloudHost:keysTurn`, up to 10 minutes): keys made in a turn that has
passed or been given up aren't stored. Nothing is
picked: the organization is the one Cloud's app is in, whichever Mac made it. Renew… is there
from then on, as a key ended on fly.io looks the same to Settings as one that works.

**Deleting Cloud** deletes its Sprites too, once its machine has gone, or if Fly won't take
the app's key any more. They're listed again five minutes after that, before the key is
forgotten, for one that was still being made. Until then Cloud shows as being deleted. Saying you've deleted the app yourself lets go of Cloud only
once Fly lists none of its Sprites. If the Sprites key doesn't work either, the app says which to
delete on fly.io, and takes your word for that. The key can't
end itself, and no key Cloud has can end it: that takes a Fly sign-in. So every copy
of it is deleted, and it stays listed, usable by nobody, until it runs out or you
remove it in the organization's Sprites tokens on fly.io.

### Who holds what

| Secret | Where | Reaches |
|---|---|---|
| Your Fly sign-in | the Mac runner's memory, until the app's key is made | your whole Fly account |
| The app's Fly key | your Convex deployment, sealed | makes, wakes and deletes machines in that one app |
| The Sprites key | your Convex deployment, sealed, and the cloud runner's memory | makes, uses and deletes Sprites named for this Cloud |
| The boot token | the machine's settings | says which key is the runner's, once, before it first checks in |
| Claude logins you share, and its own to Codex and GitHub | the machine's disk, and for Claude and GitHub the environment of the Claude in each thread's Sprite | those accounts, for every agent on the machine, and the ones a Sprite's thread is on for its agent |
| The runner key | the machine's disk, where it's made | that runner's own threads and commands, the Sprites key, by asking for it, and, to read, what any computer you add gets: your other computers' threads that are sent for search, and your rules and memory notes ([SECURITY.md](../SECURITY.md)) |

Convex can wake the machine for a year without your Mac. The price is that
whoever controls the deployment can also create machines in that one app.
The machine has no key for its own app. Anyone you let into that Fly organization
can reach the machine and its disk, so they can act as the runner.

So can a Full access thread on the shared machine: it runs as the same user, so it can
read the runner key as it can the logins there, and with it all of that, the Sprites key too, which
reaches every Sprite of this Cloud's. A thread in a Sprite of its own can't: neither key
is ever in one.

### Lifecycle

[cloudHostMachine.ts](../convex/cloudHostMachine.ts) holds it: `creating`,
`booting`, `ready`, `updating`, `reverting`, `moving`, `movingBack`, `removing` and `failed`. Each step on Fly lists what's
there first, so a lost answer never makes a second machine.

- Making it is tried again every 90 seconds for up to 10 minutes.
- The first boot has 15 minutes to check in. It downloads the release, its
  packages and the CLIs.
- Anything that fails goes through `removing` first, so `failed` means
  nothing is left on Fly.
- One step on Fly runs at a time, so two tries never overlap.
- Its runner key can't be revoked or replaced by itself: without one it
  couldn't ask whether to sleep, and would stay on.
- Deleting revokes the runner key at once and goes on, up to an hour apart,
  until the app itself is gone, with the machine and disk in it.
  Anything you put in that app yourself is left alone, and so is the app.
- If Fly stops taking the app's key first, only you can delete the app, on
  fly.io. Saying you have (`gone`) then puts the runner away here, once its
  Sprites have gone too.
- A copy of the data on another deployment never touches the machine.
  Deleting the runner there only drops the row.

### Tools

The machine's own [boot step](../convex/cloudFly.ts) puts the release on the
disk and hands over to [fly-runner.sh](../runner/scripts/fly-runner.sh),
under the unprivileged `node` user, with its home at `/data`. The image
brings Node and git. Each boot then runs the
[tools script](../runner/scripts/cloud-tools.sh), which puts Claude Code,
GitHub's `gh` and Bun in `/data/.local/bin` when they aren't there, checking each
download first. It also gives `/data` a `.profile` with that folder on the PATH,
as Codex runs commands in a login shell, which wouldn't look there. The runner installs its own Codex and keeps Claude Code and
Codex up to date, as on any machine. Fly's disk reads about 16 MB a second,
so the runner remembers its check of the Codex files
([codex-integrity.ts](../runner/src/updates/codex-integrity.ts)) and reads
again only the ones that changed, instead of all 600 MB at every wake. If a download fails the runner starts
without that tool and the next boot tries again. Signing in is still by hand.
The image has no bubblewrap, jq, lsof or rsync.

## Waking

The [command queue](protocol/runners.md#personal-cloud-runner) handles both
the phone and the Mac. A message from another agent waits until the next
start, and so does [tidying](#tidying-while-its-asleep). The Mac shows the runner as reachable even after its
last heartbeat ages out. Convex checks that the machine is the one it made,
and that the message is still waiting, right before it starts it.

A thread there that hibernates until a set time starts it too, when that time comes
(`cloudRunner:due`), whoever set it. Cloud then ends the hibernation itself, as it would
have awake, with its note, unread mark and notification. The backend never ends one.

- Each thread's time has its own look (`cloudTidy.ts` `noteSleep`), booked when that time
  changes, the thread moves here or it's brought back from the archive. It does nothing if
  the row says otherwise by then. Threads due together share a start, and an archived
  thread doesn't start Cloud.
- A start Fly turns down is tried again as a message's is, then every hour for a day. After
  that the thread comes back when Cloud next starts. While Cloud changes release or
  [moves](#moving-it), it looks again each minute and starts nothing: the machine Cloud
  comes up on ends the hibernation, or is started for it. A Cloud being deleted isn't started.
- One time gets three starts at most, however many threads are due then: a start Fly took
  counts even if Cloud was never heard from after it, and the next waits 90 seconds or more.
- If Cloud starts and is heard from, but dies before it has ended the hibernation, it isn't
  started again for that time: the thread comes back when Cloud next starts.
- Rarely, after a crash, a hibernation that already ended is done again from the queue,
  and you're notified of it a second time.

A thread waiting for something else is started for in the same way, unless it's archived
or hibernating:

- **Its login's limit** (`waitingForRoom`): when that resets, as the row says. With no reset known it looks every half hour, and stops after a day
  ([Pools](protocol/settings.md)).
- **A connection or a key** (`waitingForNetwork`): Cloud stays up for the first half hour,
  trying about once a minute. Then it may sleep, and is started 90 minutes after the wait
  began and every hour from then, for a day (`cloudTidy.ts` `nextTry`). The last of those is for
  the thread to say it has stopped trying. Each try books the next, whatever comes of it.
  Cloud tries for every waiting thread when it starts, so one start in an hour is the try of
  them all, and the next is an hour after it.
  New keys for its Sprites are tried at once if any thread waits (`wakeWaiting`).

## Tidying while it's asleep

Archiving a thread, bringing it back, hibernating it to a time (or waking it),
starring, renaming and marking it seen are bookkeeping, not work, so none of
them starts the machine. They show at once on the Mac, the phones and the
website, and Cloud does them when it next wakes. The commands stay queued, and
`convex/cloudTidy.ts` shows them over the rows Cloud last sent:

- A thread tidied this way has a `cloudTidies` row: Cloud's own values for its
  `threads` and `threadIndex` rows, and the changes over them, in order. What you see
  is always the one with the other over it. What Cloud sends only ever changes its own
  values, so the older row it sends as it wakes changes nothing you see.
- Only what somebody asked for is shown this way. A hibernation that runs out is
  Cloud's to end ([Waking](#waking)).
- A change goes when Cloud proves it has it. The runner does the `update`, sends both of
  the thread's rows once any older write of them is over, and only then finishes the
  command, with `rowsSent` (API 199). When a row or a take came is never evidence. The thread is
  saved to disk before its rows go, and a save or a row that fails is no proof: it tries
  again after 2 seconds, then twice as long each time up to a minute.
- A row too big for the backend isn't sent (`setThreadIndex` answers with `skipped`), so
  `rowsSent` is false, and the change is put to the old row, which stays until one fits.
- Of one thing (archived or not, hibernating, star, name, seen) only the last change
  counts. It ends the one before at once if that came from the same device and Cloud
  hasn't taken it. Another device's, or one Cloud has taken, stays under it until Cloud has done the
  later one, so it stands again if the later one's device is signed out first.
- Such a command is marked `kept` as it's queued, whether Cloud is asleep, awake or
  changing release. `relay:commandState` and `phone:command` answer `done` for it while it
  waits, so every app settles, older ones too. If Cloud won't do it after all, or
  whoever asked was signed out before Cloud had it, the thread goes back to how Cloud has it.
  The same goes for an owner key that was retired: its tidying ends within the hour, or as soon as
  Cloud starts, sends that thread's row or takes anything for it.
- A `kept` command doesn't expire. One that Cloud took and never finished waits again as
  itself, with its own id and time: as Cloud next starts, or when its three hours are up. Doing it
  twice changes nothing. Cloud can't take anything later for the thread, a message say,
  before it has finished it (`retryLater`), and a message waiting for that isn't failed as
  long as Cloud is up.
- As it wakes, Cloud does what was asked, in order, then ends the hibernations that ran out
  or were until it started (`Runner.holdSnoozes`), unless what was asked ended them or
  put the thread away again. If it stopped with something in hand, that goes back in its
  queue first: until it has (`askingAgain`), its heartbeats say there's more to come
  (`cloudIdle.changing`), and it ends none.
- Seen means seen up to when it was asked. What came after that stays unread, on the
  rows and once Cloud has done it: a reply, a hibernation ending, or a note for you
  (`newsAt` on the row, `Runner.markUnread`).
- Deleting Cloud drops the tidying with it. Its threads stay as they're shown.
- A Cloud on a release from before API 199 doesn't say its rows have gone. Its change
  is held for 15 seconds after it says it's done, which is nearly always enough. It also marks a
  thread seen up to when it does it, not when it was asked. Cloud moves to your Mac's release by
  itself, so this is short.

What only Cloud can do isn't shown early. Hibernating in words (its model reads
them) and Not it, keep waiting start the machine. A thread's access is never
changed late: with Cloud asleep it fails, as with any runner that doesn't answer in 15
seconds. A model, effort or login picked while it sleeps waits, and counts
from the next message. An archived thread's copy of its repo goes when Cloud next
wakes. Hibernating until it restarts ends the second time it starts after that, as
it's only put away on the first.

A laptop that's shut isn't Cloud: its commands wait, and its rows stay as it sent them.

## Sleep and crash recovery

The machine shuts down after five minutes with all its threads
idle. A turn, command, background job, hook or move keeps it up. So does a thread
waiting for its connection or a key, for the first half hour of that, and
a sign-in to GitHub or Codex while its code is out, and an active schedule assigned to this runner, since a stopped runner cannot
fire a local timer. Pause those schedules to let it sleep. For a short
test set `CLOUD_RUNNER_IDLE_SECONDS` on the deployment to an integer from
10 to 7200. The runner picks it up on its next heartbeat.

Before exiting it sends outstanding changes to Convex and checks the
queue again. A message arriving during shutdown stays in the queue while
Convex waits for the machine to stop and starts it again. If the runner
can't confirm the queue is clear, it stays up. A machine that's running still
shuts down when idle after its Fly key has run out, but nothing can wake it then.

Fly [retries a crash](https://fly.io/docs/machines/guides-examples/machine-restart-policy/)
up to three times in five minutes. A normal idle exit leaves the machine
stopped. An explicit runner restart uses one of the retries. The next boot reads interrupted turns from disk. Once a runner
has taken a command, Convex won't hand it out again, unless it's only
[tidying](#tidying-while-its-asleep). A crash between the
take and saving the message can leave delivery uncertain. Check the thread
and the result of any external action before retrying.

## Keeping it current

It moves to the release your main Mac runs, by itself, while it's asleep. The
backend does it ([cloudHost.ts](../convex/cloudHost.ts), `considerUpdate`), so
it reaches a machine whose own runner knows nothing of this.

1. A Mac release that has stayed up for a minute is offered to the backend, then
   again every hour ([cloud-runner.ts](../runner/src/cloud-runner.ts)). Only
   one GitHub says is on `mikecann/threadbear`'s main, and only with the
   owner key.
2. The backend looks when it's offered one and 45 seconds after Cloud goes to sleep.
   It goes on only if Cloud is asleep, nothing is waiting for it, the release is
   another than it runs and not one that failed, and the last update began over
   20 hours ago. A Mac that has gone back to the release Cloud is on takes the
   newer one back.
3. It changes the commit in the machine's settings through Fly, if Fly says
   the machine is stopped, and starts it. The boot step downloads the
   release beside the old one, as a first boot does. The disk isn't touched.
4. The first heartbeat naming that release makes it the one Cloud is on, and
   until then its runner is given no messages. With
   nothing to do it goes back to sleep after five minutes.

If that heartbeat hasn't come in ten minutes, the old commit is put back and
the machine left asleep. A release Fly started that never checked in isn't tried again;
the next one is, a day later. One Fly wouldn't start (its key, the money, Fly being
down) isn't blamed for that. One that checks in late is kept if Fly hasn't been
asked for the old one yet. Once it may have been, the old one is put back whatever
answer was lost and whoever checks in. Putting it back changes the machine's
settings even if they name that release already, so an update still on its way to
Fly is refused as out of date.

If the old one can't be put back, Settings > Runners says why, messages for Cloud
fail with that reason, and it's tried again, up to an hour apart, until it can be.
A heartbeat naming the old release, however it was started, ends that too. A release
from before API 196 names none, so then it ends when Fly says that one is back. The disk keeps the release it runs and the one
before ([fly-runner.sh](../runner/scripts/fly-runner.sh)). A release that comes up
and breaks later isn't gone back from: the next one replaces it.

**What it costs a message.** Nothing is added to an ordinary wake, which never
updates. One sent during an update waits for the rest of the download and
start, a few minutes at most when it works and about 11 when the release never
comes up. A thread waiting to start there waits for as long, and says Cloud is
updating. Each update is also up to ten minutes of the machine being on.

**Who is trusted.** The owner key can name any commit here, as it can already run
anything on every runner. Cloud's own key could claim a release it isn't on, but
that machine already runs whatever it likes as itself.

A schedule that keeps Cloud awake also keeps it on the release it has. A sign-in
to Codex or GitHub does so only until its code is entered or runs out, so an
update never stops one. Logins, copies and threads are all on the disk
(`/data`), which an update leaves alone.

## Moving it

Sprites are only in Virginia, so Cloud belongs there. `cloudRunner.move` asks for
a region, from Move to Virginia… in Settings > Runners. The backend moves it with
the app's key alone, as every step is in the one app.

1. It waits until Cloud is asleep with nothing waiting for it, as an update does.
   While a move waits, Cloud sleeps after 10 quiet seconds instead of five minutes.
   A schedule keeps it awake, and so where it is: pause it.
2. `moving`: Fly must say its machine is off. Which disk it has is saved.
3. The machine is deleted, not by force, so Fly refuses if it was started a moment
   ago ([a 412](https://fly.io/docs/machines/api/machines-resource/) for any that's on). Its disk stays: Fly keeps a volume when its machine goes, "unattached"
   ([Fly's volumes](https://fly.io/docs/volumes/overview/)). Nothing goes on until Fly
   lists the machine no more.
4. Only then is a name chosen for the disk's copy, so a copy with that name can't have
   been begun while the disk could still change. The disk is copied to the new region
   ([`source_volume_id`](https://fly.io/docs/machines/api/volumes-resource/), by the id
   saved in step 2), and a machine made on the copy, not started, as soon as
   [Fly can mount it](https://docs.fly.io/volumes/volume-states).
5. Which machine that is is saved, and it's started. The first heartbeat on
   Cloud's own key is the switch: there's no other machine it could be from.
   The old disk is kept 14 days.

So two Clouds can't run at once, and nothing written can be missed, without anything
having to be watched: a disk no machine has can't be written to, and nobody can start
a machine that isn't there. The price is that going back means making a machine again.
It's made on the old disk, where that is, as the first was. A size changed by hand on
fly.io isn't kept, whichever way it goes.

- Before step 3, anything Fly refuses, or 20 minutes, leaves Cloud as it was, at once.
  If its machine turns out to be on, it moves the next time it sleeps.
- After it (`movingBack`), the new machine is deleted, and once Fly lists none, the old
  one is used if it's still there, or one is made on the old disk, asleep.
- If Fly won't do that (no room for it there, say), Settings says why, messages fail with
  that, and it's tried again up to 10 minutes apart for as long as it takes. The old
  disk is never deleted on the way. Move to Virginia… is there meanwhile, and starts again
  from the old disk without waiting (`MOVE_ANYWAY`), with a new copy.
- The new machine isn't deleted until the old disk has been found. If that's gone from
  Fly, nothing is deleted, and Settings says it can't be found.

One that failed isn't tried again until it's asked for, and Settings says why it
failed. What it made is deleted, now and in an hourly look (`cloudHost:tidy`) that also
removes the old disk when its 14 days are up. That look also deletes any other disk a move
made, by Fly's id for it, that no machine has and that isn't an old one being kept, once it
has seen it spare twice an hour apart: a disk whose making was asked for twice can be listed
long after. Fly gives a copy you make by hand the same name, so a name is never enough: a
move's are those Fly says were made while one was going (`moves` on the row). A Cloud that
never moved deletes none. A lost answer or a crash at any step is picked up
by the state's timer, which looks at what's on Fly first.

**Its threads' Sprites stay where they are.** They aren't on Cloud's machine, and the list
of whose each is goes with its disk, so every thread finds its own again. A thread at work
in one keeps Cloud awake, so the move waits for it.

Moving back is the same move to the old region, from the disk Cloud has now, so nothing
done since is lost. If the disk in the new place is no good, `npx convex run --prod
cloudHost:useOldDisk` in this repo puts Cloud back on the one it had, while that's kept:
the machine on the bad disk is deleted and one is made on the old disk, which hasn't
changed since the move. The bad disk is kept 14 days then, in case. If Fly hasn't got the
old disk any more, it says so and changes nothing.

That disk's list of Sprites is as old as it is. One the list lacks, or has as gone or never
finished, isn't deleted for that: it's kept 14 days from then, and goes only if Git says
nothing in it would be lost. A thread listed as having none comes back to the one it got
since. A thread started since the move isn't on that disk, so what's left in its Sprite is
only reached with Fly's own `fly sprites`.

## Private usage estimate

Convex reads [Fly machine events](https://fly.io/docs/machines/api/machines-resource/)
on boot and shortly after shutdown. Every 15 minutes a live runner also
leaves a delayed check for stops that happen without a goodbye. These
checks only read existing events. To see the most recent 512 completed
intervals, run the internal query on your deployment. The machine ID is in
the `cloudHosts` row. Replace the two
rates with the cost of 30 days of compute and the full volume in your
region. This example uses [Ashburn rates](https://fly.io/docs/about/pricing/)
for two shared CPUs, 2 GB of memory and a 10 GB volume.

```bash
host=${URL#https://}
npx convex run cloudRunner:usage \
  "{\"machineId\":\"$MACHINE\",\"computeUsd30Days\":13.39,\"volumeUsd30Days\":1.5}" \
  --deployment "${host%%.*}"
```

The times are UTC milliseconds. `runningMs` and `stoppedMs` cover observed
pairs of events. `unknownMs` covers gaps between them. The open interval
since the last event is excluded. `null` means there is no complete pair.
Check `from`, `until` and `more` for the covered window. Volume cost covers
that whole window. The estimate omits the stopped root filesystem, traffic,
backups and discounts. Fly's invoice is authoritative.

## Not built yet

- Its threads stay listed after it's deleted, on a runner that's offline.
