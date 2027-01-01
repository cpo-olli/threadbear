# Runner protocol: Plugins that add things you see

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Plugins that add things you see

An Agent Plugins folder (docs/protocol/tools.md, "Agent plugins") can add buttons, side
panels (a thread's, or one that's there whichever thread is open), checks after a turn and
sections in the thread list. It was an experiment until 29 Dec 2026, when patches, which
these take the place of, were taken out ("Old patches"; docs/plugins-plan.md has the why).
Someone who had plugins on their computer and that experiment off gets no buttons, panels or commands
they never saw: as the runner first starts without it, their Limited ones go off and a Full access one adds
only its skills and MCP servers. Turning one on is then like any other.

### The package

`plugin.json` (schema 1.0.0) names our file in the place the specification keeps
for clients. `ui` is a path inside the plugin folder:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "worktrees", "version": "1.0.0",
  "extensions": { "app.mikecann.threadbear": { "api": 1, "title": "Worktrees", "ui": "app.mikecann.threadbear/ui.json", "page": "app.mikecann.threadbear/page.json" } }
}
```

`title`, at most 60 characters, is what the Plugins page calls it. `name` is an id
(lowercase, no spaces), shown where there's no title.

`ui.json`:

```json
{
  "reach": {
    "run": { "overview": ["npx", "convex", "run", "--prod", "stats:overview"] },
    "git": true,
    "thread": ["title"],
    "links": ["github.com"],
    "fetch": ["api.example.com"],
    "signIn": { "tracker": { "title": "Tracker", "hosts": ["api.tracker.example"], "key": { "header": "Authorization", "prefix": "Bearer ", "getOneAt": "https://tracker.example/settings/keys" } } }
  },
  "contributions": [
    { "id": "site", "kind": "button", "title": "Website", "url": "https://example.com" },
    { "id": "explain", "kind": "button", "title": "Explain", "prompt": "Explain this repo." },
    { "id": "seed", "kind": "button", "title": "Seed", "run": ["npm", "run", "seed"] },
    { "id": "release", "kind": "button", "title": "Release it", "prompt": "Release the approved version.",
      "read": { "script": "app.mikecann.threadbear/stats.js", "cacheMs": 900000 }, "needs": ["button.read"] },
    { "id": "book", "kind": "panel", "title": "Storybook", "url": "http://localhost:{port}",
      "server": { "run": ["npx", "--no", "--", "storybook", "dev", "--ci", "-p", "{port}"] }, "needs": ["panel.server"] },
    { "id": "stats", "kind": "panel", "title": "Stats", "icon": "gauge.with.dots.needle.33percent",
      "read": { "script": "app.mikecann.threadbear/stats.js", "cacheMs": 60000, "live": true } },
    { "id": "types", "kind": "afterTurn", "title": "Typecheck", "run": ["npx", "tsc", "--noEmit"],
      "edited": "src/**/*.ts", "tell": "failures" },
    { "id": "reviews", "kind": "section", "title": "Review requests", "icon": "arrow.triangle.pull",
      "run": { "waiting": ["gh", "search", "prs", "--review-requested=@me", "--state=open", "--json", "number,title,url"] },
      "read": { "script": "app.mikecann.threadbear/reviews.js", "cacheMs": 300000 }, "needs": ["threadSection"] }
  ]
}
```

- `id`: 1 to 40 of `a-z0-9-`, once each. It never changes: the panel or action
  a thread gets is `plugin.<plugin id>.<id>`, with `patch` `plugin:<plugin id>`.
- `title` at most 60 characters. Optional `icon` (an SF Symbol name), `picture` (a PNG in
  the plugin, at most 256 KB and 1024 pixels a side, drawn on its button or panel in place
  of the icon by an app that can: never on the Plugins page), `note`, and `where`: `files` (name globs, one of which must match at the top of the
  project) and `platform` (`darwin`, `win32`, `linux`). A file further down is written from
  the top, `tools/report.mjs`: the folders by name, at most five of them and none a link, with
  a glob only in the last part. It needs `where.path`.
- `needs` lists features the contribution can't do without: without one it's
  off and `off` says why. `uses` lists ones it can. The features here:
  `button`, `button.prompt`, `button.url`, `button.run`, `button.read`, `panel.url`,
  `panel.read`, `panel.url.read`, `panel.url.port`, `panel.server`, `panel.server.badge`, `panel.server.shared`, `where.path`, `picture`, `badge`, `summary`, `show`, `sections`,
  `panel.app`, `afterTurn`, `threadSection`, `replaces`, `reach.run`, `reach.git`, `reach.thread`, `reach.links`,
  `reach.fetch`, `reach.signIn`. A contribution of a
  kind this Threadbear doesn't know is off the same way; the rest works.
- An `api` other than 1, or a `reach` key it doesn't know, turns off everything
  the plugin adds, with the reason in `uiProblem`.
- `read.script` is one JavaScript file in the plugin (`.js` or `.mjs`, at most
  512 KB, no imports), exporting `read`. It and `ui.json` are files under those
  very names: a link, or other capitals, isn't taken.
- A button can have a `read` too, beside what it does, for whether it's there and its count
  ("A read"). So can a panel beside its `url`, for its badge, summary and whether it's
  there. A Threadbear from before `button.read` would show such a button all the time, so
  it lists that in `needs`.
- A web page panel for this computer can leave its port to its `read`:
  `"url": "http://localhost:{port}"`, and the answer's `port` (1024 to 65535) goes there.
  Without one the panel isn't there. Only the port, of `localhost` or `127.0.0.1`: the rest
  is as written, and is what's allowed.
- A web page panel can have its own `server` instead, which Threadbear starts at a port it
  picks ("A panel with a server").
- `replaces` was what it took over from a patch, by the patch's own ids. There are no patches
  now, so it does nothing: it's still taken, and still in the features, so a plugin that has
  it carries on and asks for nothing new.

A thread has what works in its own folder, then what works in the folders of the Threadbear
projects it's in, each once ("Where it's on"). One of those inside the repo the thread has a
worktree of is the worktree's own copy, not the main checkout.

### After a turn

Plugins can check an agent's work and send it back to fix things, as long as whoever turns one
on is told so (Mike, 29 Dec 2026): each check is one of the things listed on the sheet, saying
when it runs, on which files, and that the agent goes back to work. Anything about it that
changes is asked about again.

An `afterTurn` runs its command by itself when an agent finishes a turn (not one that was
stopped or failed, or that a background job woke), at the top of the thread's checkout.

- `edited` is one pattern or up to ten for files in the project, from its top: `*` and `?`
  within a name, `**` for any folders, `{ts,tsx}` for either, and `?` for a space. It runs
  only after a turn whose edits touched one. Without it, it runs after every turn. Only
  what the agent's edit tools changed counts, not what a command of its own did.
- `tell` is when what it printed goes to the agent as a message (from `runner`, with the
  last 8 KB of it), which starts a turn: `failures` (the default), `always` or `never`. One
  that keeps failing is told twice between your messages. Either way it's in the thread as
  an `action.run` with `trigger` `turn.end` and `patch` `plugin:<plugin id>`.
- It has a command action's time limit, and it and anything it left running are ended then.
  A restart waits for it. A thread archived meanwhile keeps its worktree until it's done:
  a failure that's told brings the thread back, and a pass doesn't. When its folder has gone
  by the time it ends, a `system.note` says so instead, and the agent isn't told.
- It runs what the project's files say, as you, just after an agent changed them. So **it
  runs by itself only in a thread with Full access**, whose agent could have run it anyway.
  In any other, and on Windows for now, it becomes a button above the message box (an
  `Action` with `kind` `command`) until it's pressed, and the agent is then told the same way.
  The access is looked at again as each one is about to run. A button stands for the check
  that turn set off: a newer version's, or the thread in another checkout, doesn't have it.

### A panel with a server

`server` is a dev server or a Storybook the panel's page comes from. Its `run` is a list of
words like any command's, with `{port}` where it's told its port, and the panel's `url` has
`{port}` for its port. The plugin says nothing about ports, folders or whether it's up:

- **Start.** Until it's running the thread has a **Start <title>** button
  (`plugin.<plugin id>.<id>:start`) and no panel. The press comes back once something answers
  on the port, or with what it printed if it ended first, or stopped, after three minutes of
  nothing. The button is busy meanwhile, and two threads pressing it share one start.
- **One for each checkout**, run at its top, so a thread in a worktree sees that worktree's
  code. Its port (21000 to 23999) is worked out from the checkout and the panel, so it's the
  same one next time unless something else has it.
- **Or one for them all.** With `"shared": true` beside `run` (30 Dec 2026) every thread that has the panel
  shows the same one, whatever folder it's in, so one Start is enough and a Stop is for all of them. It's for a page
  about your threads or something else that's in no project. It runs in none: in the folder a section's commands run in, which
  is empty and can't be written to, with the environment they get, so a file it's given needs its whole path.
  You allow it apart from one for each checkout (`serveAll`). It lists `panel.server.shared` in `needs`: a
  Threadbear from before that turns the panel off, and says it needs a newer one.
- **Stop.** While it's up the button is **Stop <title>** (`…:stop`), which ends it and
  everything it started: asked first, made to after three seconds.
- **It outlives the runner**, which restarts for every update: what's running is written down
  in `<home>/plugin-servers/`, with what it prints in a `.log` beside it. One found there
  after a restart is ended only if it's the very program that was started, by when it started.
- **It ends by itself** when its plugin is turned off, removed or blocked, no longer has the
  panel or starts it with other words; when no thread that isn't archived has it; and before
  the worktree it's in is cleaned up. That's looked at every minute, and as a plugin changes, but not while a runner that's being replaced is
  still finishing its threads' turns.
- What it may run is asked again just before it does, with the port in the words and from the
  folder it runs in: still on, and none of the plugin's own files.
- It runs only when you press Start. What you allow is the whole command, by its panel's id
  and title (`serve`, or `serveAll` for a shared one).
- **Its count.** `badge` beside `run` is a path on that server, like `"/{threadId}/count"`, where
  it says the panel's `badge` and `summary` as JSON: `{ "badge": 3, "summary": ["3 open"] }`, the same
  two as a read's (30 Dec 2026). A panel with a server can't have a `read`, and a script isn't told which
  thread it's in. The runner asks (`runner/src/plugin-counts.ts`) at most every minute, for each thread in the inbox, while
  the server is up. A path without `{threadId}` is asked once for all of them, and every thread in that checkout shows the
  same count, or every thread anywhere for a shared one. It's a GET to the host in the panel's `url`, over http, with no redirect followed, five seconds to
  answer and 16 KB at most. Anything but a 200 with an object is no count until it's asked again.
  A server is asked one thing at a time, in turn with the others, and one that doesn't answer in five seconds is left alone
  for half a minute, its other threads keeping what they had and their turn, so no plugin's server holds up another's counts for long.
  Started again, it has none until it's asked, which is then straight away.
  A page a panel button opened from another folder has none.
  A runner that's being replaced asks for the threads it still has, so for that while a path without
  `{threadId}` can be asked by both.
  It runs nothing, so it's asked below Full access too. Where it asks, and
  whether that tells it a thread's id, is one of the things you allow (`ask`). It lists
  `panel.server.badge` in `needs`: a Threadbear from before that turns the panel off, and says it needs a newer one.
- Not on Windows yet, and the page is this computer's: nothing on the phone or the website.

### A section in the thread list

A `section` (29 Dec 2026) is a heading of its own in the thread list, beside the Inbox and
Running, with rows from its script: the pull requests waiting on your review, say. It's
yours, not a thread's or a project's, and that's what sets it apart.

- **What it has.** `id`, `title`, `icon`, `where.platform`, and a `read`, whose `cacheMs` is
  a minute to an hour and rounded up to whole minutes. Its commands are its own, by name in
  `run` (as `afterTurn.run` and `server.run` are), and never `reach.run`'s. It can't have
  `where.files`, `replaces` or `picture`, nor the title of one of Threadbear's own sections,
  whatever its case or width and whatever in it can't be seen. With no title it's called by its
  id, which can't be one of those either.
- **What its script gets.** `run(name)` for those commands, `fetch()` for the plugin's sites
  ("Asking a site": they're in no project either), and `features`. No `git()`, no
  `thread` and no project, whatever the plugin's `reach` says for its panels: each command is
  looked up in the section it came from. In one read each command runs once at most: asked for
  again, by that name or another, it's the same answer. Its script never shares a process with
  the plugin's panels, or another of its sections.
- **Where its commands run.** In `<home>/plugin-empty`, a read-only folder of Threadbear's that only you
  can open, with nothing in it. `PWD` says so too, and git is told not to look above it. One that's a
  link, or has something in it, runs nothing.
- **A command names the program that does the work.** One that starts with a shell, an interpreter
  (`node`, `python3.13`, `osascript`), a package runner (`npx`, `uvx`) or what can start another
  program it's given (`env`, `sudo`, `xcrun`, `find`, `ssh`, `vim`, `sqlite3`) is refused, by the
  last part of its path and whatever its flags: anything after one of those can change without you
  being asked. `git` is one, as an alias it's given on the spot can be any command
  (`git -c alias.x='!npx y' x`). So is one that starts with a path that isn't whole. Panels,
  buttons and checks run in a project you picked and keep the rules above.
- **And never the plugin's own file**, by whatever name. Just before each run its program is found on
  `PATH` as the system would, with every link followed, and that file is what's started. One in the
  plugin's folder, or a kept copy of it, is refused. A program is still told the name in the
  command, but a script is told its own file's.
- **What that doesn't cover.** The list of programs above is a help and not a wall: no list has every
  program that can start another (`gh` runs its extensions). The words you say yes to are the
  real check. They don't say what's in the program: one on your Mac that you allowed can itself
  change later (a script of a repo's outside the plugin's folder, or a tool you update). And some
  programs look for a config in the folders above the one they start in, which for this one are
  Threadbear's own and your home folder.
- **Its rows** are a panel's, less `path`, `section` and `toggle`, plus `thread`, a thread's id, which opens
  that thread. A row has `url` or `thread`: one with both goes nowhere. At most 50, each
  field one line with no hidden characters. They come from outside (a pull request's title),
  so they go to the app and never to an agent; nor does why a read failed.
- **It's on when its plugin is.** There's no project it's for and no Start to press ("Where
  it's on"): what it runs by itself is in the list you say yes to as you turn the plugin on.
- **A repo's own plugin can't add one** (`only`). That plugin is on in its repo alone, and a
  section isn't in any. The section is `off`, with why, and asks for nothing; the rest of the
  plugin works. Yours go in `~/.threadbear/plugins`, or a repo of their own.
- **It's asked for apart.** `reach` has `section` for each (by its id and title), `sectionRun` for
  each of its commands, by the section's id, how often and the words, and `sectionFetch` for each site
  it can ask, by the section's id, how often, whether its commands print anything to send, the host and
  which of your accounts it's asked as. The line
  says all of that beside the section's name, and what it's sent. So allowing a command or a site for a panel
  never covers it for a section, nor the other way round, and a changed command, another site, one asked
  more often or as you where it wasn't, another title or a new section waits for you. Less often, no longer
  as you, or with nothing printed to send any more, doesn't.
- **It stops when its plugin does.** Turning the plugin off, removing it or a new version going in
  ends a read there and then, with the command it's running and all that started. Asked for again
  while that read is still ending, as when the plugin is turned straight back on, it's read anew
  once it has, if it had run no command and asked no site.

`PluginsListResponse.sections` is the ones on now, at the version you allowed: `{ key,
plugin, digest, title, icon?, everyMs, account? }[]`, with `key` `plugin.<plugin id>.<id>`. It's there, empty or
not, only from a runner that has them, and comes with every
`plugins.updated`. One that's turned off, blocked or whose folder has gone isn't in it, and
an app takes it down at once.

- **`plugins.readSection`** `{ key, fresh? }` -> `{ rows, ageMs?, error?, nextMs }`. The app
  asks when it's about to show the section, and again after `nextMs`: not while its window
  is out of sight, another page than Threads is up, a search is typed or the section is
  hidden. The runner never reads one by itself. It keeps an answer for `cacheMs`, and callers
  meanwhile share a read that's going; `fresh` (the heading's Refresh) reads now. The
  time is the section's, not the version's: a new version has the last one's rows until it's
  up (without a `url` it doesn't ask to link to), as has one turned off and on again. Setting
  the computer's clock makes no difference to it. It's only in memory, so once the runner has
  restarted the next ask reads.
  - `rows`: `{ title, detail?, trailing?, icon?, tone?, url?, thread? }[]`. None (or `show:
    false`) is no section.
  - `error` says why the last read failed. `rows` are then the last there were, `ageMs` old;
    without `ageMs` it has never worked. After a failure the wait doubles each time, up to
    half an hour (or `cacheMs`, if that's longer); a new version waits `cacheMs`. A read that
    was stopped part way counts as one, if a command had run.
  - Refused for one that isn't on, also when that happened while it was read.

An older app shows such a plugin with no word of its section, and an older runner says it
needs a newer Threadbear. It's only in the desktop app: not on the phone or the website, and
a section on another computer's runner isn't shown here. Commands don't run on Windows yet,
so there it says so.

### A panel in no thread

A panel with `"scope": "app"` (29 Dec 2026) belongs to no thread: the comments on your videos, the
state of your servers. It's on the rail on the right whichever thread is open, and with none, and
stays as it is as you go from one to another. `"scope": "thread"` is what a panel is without one.

```json
{ "id": "youtube", "kind": "panel", "scope": "app", "title": "YouTube comments", "url": "http://127.0.0.1:6427/",
  "read": { "script": "app.mikecann.threadbear/comments.js", "cacheMs": 300000 },
  "where": { "files": ["scripts/youtube-panel.mjs"] }, "needs": ["panel.app", "panel.url.read", "where.path"] }
```

- **What it has.** What a panel has, less `server` (not yet) and `{threadId}`. Its
  script's `thread` is `{}`, whatever `reach.thread` says. Any other `scope`, or one on anything but
  a panel, is off as needing a newer Threadbear. An older Threadbear passes over `scope` and would
  make it a thread's, so it lists `panel.app` in `needs`.
- **With `where.files` it's for one project**, and nobody says which. The runner looks in the
  folders of your Threadbear projects, then of the threads that aren't archived, oldest first, each
  as the top of its repo's main checkout (a worktree is never one itself). The first with one of
  those files is it, but one the plugin was started in goes before the rest, and it stays
  where it is while that still holds, and goes back there if the file was only gone for a while. Your home folder is never one, though it's a repo of your settings. A folder with no Start to press ("Where it's on") isn't one, if
  it needs Start. Its commands (`reach.run`) and `git()` are for that folder. Found nowhere, it isn't there.
- **Without, it's in no project**, and what it can do is a section's: its own commands, by name in its
  own `run`, that name the program that does the work, run in the empty folder and once each in a
  read, `fetch()`, no `git()` and a `cacheMs` in whole minutes ("A section in the thread list"). It never
  has `reach.run`'s, and a row's `path` is dropped.
- **A repo's own plugin can't add one**, as it can't a section: it's on in its repo alone (`only`).
- **It's asked for by name.** `reach` has `appPanel` for each (by its id and title), and `appFetch` for
  each site any of them can ask, for a project or not, as `sectionFetch` is but for whether the panel is
  `live`, and whether it's for a project, too: one that only asks a site has no Start to wait for, and one
  in a project has that project's git and what its commands print to send. The line says any of your
  projects, as which one it's for is the plugin's to say (`where.files`). With commands it waits for Start, so a
  version with none any more asks too, there and for a thread's panels (`fetch`). Its `cacheMs` is rounded up as well (20 seconds at
  least, whole minutes once it's over one), so what's asked for is what it does. One in no
  project has `appRun` for each of its commands, by the panel's id, whether it's `live`, how often and
  the words. So a yes to a command or a site for a section or a thread's panel never covers it here, and one
  run or asked more often, by itself where it only was while the panel was open, or in a project where it was in none
  (or the other way round), waits for you.

**When it runs anything.** One in no project is on when its plugin is. For one in a project, where
the plugin runs commands:

- **Opening it is its Start, in a project where an agent has worked with Full access.** You said yes to
  the commands as you turned the plugin on, so what's left to ask is whether this project's files
  are safe to run, and an agent there could already have run them. `start.opens` says so: the app sends your Start
  itself as you open it from its button, so there's nothing to press. "Worked" is a turn finished there by an agent
  that answered and had Full access all the way through (one held to less by what reached it from outside hasn't),
  not one that was only a slash command. The runner notes the
  project as such a turn ends (`worked-projects.json`), for as long as it's that same folder: one deleted and made again isn't
  one an agent has worked in, though a Start it already had is kept, as that goes by where it is.
  Turns from before it kept that don't count, as nothing says now what they were. Not while an agent
  below Full access is at work in that checkout, which could have edited the script.
- **Anywhere else, nothing before Start.** Opening it reads nothing until you've pressed Start for the plugin
  in that project: one you've only just downloaded, say. Its panel has the Start, with the project's name and all it would run by itself, so
  there's no thread to find.
- **Either is the same yes** as **Start <title>** in one of that project's threads, for good, and refused in the same places. An
  agent opening it is never one, nor is its being open again after a restart.
- **Then by itself only while every agent there has Full access.** A `live` one, and one left
  open, is read again by itself while no thread that isn't archived is below Full access in that very checkout,
  in anything kept in it (another repo too), or in a folder that holds it. An agent that asks first could have
  edited the script a command runs. A worktree is another checkout. A thread on its way over from a runner that went counts till it's known. While there is one, it's read only as you open it or press Refresh.
- **An agent never opens one that runs commands below Full access** (`show_panel`), and one that an
  agent or its button opens is not one you opened.

`live` ones are read by the runner, only while the desktop app is connected, at most every 20
seconds, and less and less often after a failure, as a section is. They count as one plugin's reads
with its other panels in the folder: what a command printed is shared with them. One in no project has a process of its own.

`PluginsListResponse.panels` is the ones there now, empty or not, only from a runner that has them.
It comes with every `plugins.updated`:

```ts
type AppPanel = {
  key: string;                  // plugin.<plugin id>.<id>
  plugin: string; digest: string;
  kind: 'url' | 'list'; title: string; icon?: string; note?: string;
  picture?: string;             // the PNG's path
  url?: string;                 // a page's. Without one yet, its port isn't known: open it to have it looked for
  everyMs?: number;             // with a read: how often at most
  badge?: number; summary?: string;
  folder?: string; folderName?: string;    // the project it's for: none for one in no project
  start?: { commands: string[]; opens?: true };  // it waits for Start there: all it would run by itself, as written. Empty: git, only to read. `opens`: your opening it is that Start
  again?: true;                 // what it said may not hold (a command of its was pressed, you signed in): ask again if it's open
  account?: number;             // changes as you sign in or out of something its plugin uses: what's on show from before goes
};
```

One goes by the last answer it gave: not in it if that said `show: false`, nor a page's that said no
port, and one that fails after stays as it was. One hidden like that comes back when there's a sign-in to make, when you'd opened it and that read
failed, as another version, and once the answer is old if it isn't `live` or an agent there asks first, as nothing would look again otherwise. Waiting for Start, or with no answer yet, it's in it, so there's
something to open.

- **`plugins.panelsUpdated`** `{ panels }`: the same list, when only that has changed (a badge, a
  project gone), so a count doesn't send every plugin again.
- **`plugins.readPanel`** `{ key, opened?, fresh? }` -> `{ items, badge?, summary?, ageMs?, error?, signIn?, held?, nextMs }`.
  What there is, read first if it's old. `opened` says you've just opened it, and `fresh` that you
  pressed Refresh, which reads now. With neither it's the app asking for one that's still open,
  or that an agent opened, and it asks again after `nextMs`. `held` says it's old and is
  waiting for one of those two, as an agent there asks first. `error` is why the last read failed, `items` then the last
  there were and `ageMs` their age. Without `ageMs` it has never worked. `signIn` is the sign-ins that read
  wanted and couldn't have, as `panels.render` has them ("Signing in"). One waiting for Start has no items.
- **`plugins.startPanel`** `{ key, digest, folder, commands, opened? }` -> `{ panels }`: your Start, for exactly
  what was on the screen. Refused if any of it is something else now. `opened` says you opened it rather than
  pressed Start, and is refused where `start.opens` doesn't hold any more: the app shows Start then. An
  older app never sends it, and shows Start as before.

Both are the user's own click, refused to threads at any access. A thread asking for `plugins.list` gets no `panels`, and
only the apps and `tb` hear of `plugins.panelsUpdated`: a summary can be anybody's words.

It's never in a thread's summary and never goes to Convex. `show_panel`, and a panel button
(`add_button`), that name `plugin.<plugin id>.<id>` or its title open it, from any thread. A button
finds it by the last part of its id too, as it does a folder's, so one from when the panel came
with a thread still opens it. An
older app shows such a plugin with no word of its panel, and an older runner says it needs a newer Threadbear.
It's only in the desktop app, for this computer's runner. It can't be pinned: it's everywhere already.

### The page

`page`, a JSON file in the plugin, is what its page says it's for. All of it is optional:

```json
{
  "icon": "arrow.triangle.branch", "color": "green",
  "about": "Lists every worktree beside your thread and marks the ones with work to land.",
  "pictures": [{ "file": "pictures/beside-a-thread.png", "text": "Worktrees beside a thread" }],
  "use": [{ "text": "Open **Worktrees** on the right of a thread" }],
  "how": ["It reads `git worktree list` every few minutes while a thread shows it."],
  "sample": { "worktrees": { "summary": "2 with work not on main", "items": [{ "title": "fix-login", "detail": "3 ahead of main", "tone": "attention" }] } }
}
```

- `icon` is an SF Symbol name and `color` one of `blue`, `green`, `orange`, `pink`,
  `purple`, `red`, `teal` and `grey`: the tile beside its name. No icon on the page can be
  a tick, a cross, a warning, a shield, a padlock or the like, or one of Threadbear's own
  (`task.`, `bear.`), which would look like Threadbear vouching for it: it's left out, and
  `tb plugin check` says so.
- `pictures` are screenshots, at most four, each with what it shows in at most 140
  characters: a big one, and the rest small under it to swap in. A still PNG, JPEG or WebP
  in the plugin's own folder, named as one, at most 1 MB, 16 million pixels and 8,192 on a side, and no
  two the same file. The runner looks at each and sends `{ path, width, height, text }`, with
  `path` where it is on this computer.
- `about` is what it's for: a paragraph, at most 600 characters. `use` is how it's used:
  at most three steps of 140 characters. `how` is how it works: at most three paragraphs
  of 400 characters. In all three, `` `code` `` and `**bold**` are drawn so, and nothing
  else is markup.
- `sample` gives a panel, by its id, made-up rows for the picture of it in a thread that's
  drawn where there are no `pictures` (and by a Threadbear from before those): at
  most eight, with `title`, `detail`, `trailing`, `section`, `icon` and `tone`, and a
  `summary` and `badge`. A link, a file or a switch in one is dropped.

One from the directory has no `pictures` until its files are here, which is once you open
its page (`plugins.look`): the list itself has only its words. An icon in a line of `use` was drawn beside it before 28 Dec
2026, and isn't now.

A plugin in a clone has `repoAt` beside its `page`, `{ name, url }`: the GitHub repo its
folder was cloned from, with the folder's own page on it. It's read from the `origin` in the
clone's own `.git/config`, never from what the plugin says. It's a link, not a name to go
by: a folder you unzipped can say any repo there. A `.git` that's a file or a link, as a
worktree's is, gives none: it could name one of your private repos. Nor does a home folder
that's kept in git, for what's under it, or one from the directory, which has its own link.

It's read as data, at most 64 KB, as plain text. A part that can't be used is left out,
and a page that can't be read is a plain page: neither turns the plugin off, and `tb
plugin check` says why. It's no part of what a Limited plugin is
allowed, so a changed page asks nothing (a Full access one is trusted whole, so any
change does).
None of it but the tile is on the sheet you approve, which is Threadbear's own words.

### A read

```js
export async function read({ panel, thread, features, run, git, fetch }) {
  const trees = await git("worktrees");
  return { badge: 2, summary: ["2 dirty"], show: true, items: [{ title: "a", detail: "b", tone: "attention" }] };
}
```

One answer for everything: `items` (`PanelItem`s without `toggle`, at most 200),
`badge`, `summary` (at most four lines), `show` (`false` hides the panel) and `port`.
`panel` is the id of what's being read for, so one script can serve several.
The answer is kept for `cacheMs` (5 seconds to an hour, 60 seconds unless said)
for each project folder, and callers meanwhile share a read already going. What a
command printed is shared the same way by everything one version of a plugin reads in a
folder: one that's running is joined, and what one printed under the reader's own
`cacheMs` ago is used again. An answer then counts as old as the oldest of those it was
made from, so using one again never puts off the next look. A command that failed is run
again. A panel
is read when it's opened; with `live`, also by itself every `cacheMs` (in a thread below
Full access only if the plugin runs no commands; at least
20 seconds) for threads in the inbox, which is what keeps `badge`, `summary` and
`show` fresh. One you leave open is read again every so often, as a watcher you started
would be. A button's read, and a web page panel's, is always `live`, as nothing opens it.
A button with one is there only while its last read worked and didn't say `show: false`,
so not before the first. Where it can't be read by itself (below Full access, if the plugin
runs commands) it goes once that's old. Buttons with a read come after the ones without, so none of those
moves as they come and go. Pressed as it goes, or within five seconds of coming, it's
refused. Pressing one that runs a command has everything of its plugin's in that folder read
again. Below Full access an agent can't open one that runs commands (`show_panel` says
to tell you it's there), since opening it is what runs them.

The script runs in QuickJS compiled to WebAssembly, a new one for each read
with 64 MB of memory and a second of computing, in a process
(`runner/src/plugin-engine-child.mjs`) that Node's permission model keeps from
files, other programs and the network. One process only ever serves one version
of one plugin, so a script that took it over could ask for nothing another was
allowed. There are four at most, each ended after a minute with nothing to read,
or if it stops answering. Before Node 25 the permission model leaves the network
open, so there no script runs and the panel says why. A plugin gets four reads at
once, and a read 25 seconds in all, waiting for its turn included. The script has only what its context holds, and the runner, not that
process, checks each call against what you allowed:

- `run(name)`: starts that command of `reach.run`, exactly those words, with no
  shell, in the thread's folder, and gives what it printed. `name` is all a
  script can choose. Not on Windows yet.
- `git(question)`: `branch`, `log`, `status` or `worktrees`, as data, through
  `safe-git.ts`, so nothing the repo's own config names is run. A worktree counts
  only if it names the repo back. The repo is whichever one the project's folder is
  when it's asked.
- `fetch(address, options)`: one of the sites in `reach`, asked by the runner ("Asking a site").
- `thread`: only the fields in `reach.thread` (`title`, `projects`).
- A row's `url` is dropped unless its host is in `reach.links` and it's https (or
  http to this computer, or to one listed whole, like `http://nas.example` or
  `http://nas.example:8080`), and its `path` unless it exists, links followed, inside
  the thread's folder or its repo's worktrees. A `path` that isn't whole is from the
  folder the plugin's commands run in (24 Dec 2026; before that it was dropped).

### Asking a site

`reach.fetch` is up to 20 hosts a script can ask for something (29 Dec 2026), each written out:
no wildcards, ports or paths. The script has no network, so the runner asks:

```js
const res = await fetch("https://api.example.com/v1/items?limit=20", { headers: { accept: "application/json" } });
if (res.ok) return { items: (await res.json()).map((x) => ({ title: x.name })) };
```

- **What it takes.** `method` (`GET`, `HEAD` or `POST`), `headers`, a text `body` of at most
  256 KB on a POST, and `signIn`. Anything else is refused by name. No `Host`, `Cookie`,
  `Origin`, `Referer`, `User-Agent` or other header that says who's asking or how the connection is made.
- **What it gives.** `status`, `ok`, `url`, `headers.get(name)`, `text()` and `json()`. At most
  1 MB, never a `Set-Cookie`, and nothing is kept between one ask and the next: no cookies, no cache.
- **Only https, and only out there.** At its usual port, to an address that isn't on this
  computer, your network or your tailnet: looked at as it connects, so a name can't pass
  first and lead home after (`connector-engine/src/ssrf.ts`). A redirect is followed only to
  another host in the list, five times at most.
- Twenty seconds, and it counts as one of the read's 50 asks.
- **What a yes to a host is.** That site hears from this computer, and can be sent whatever
  else the script reads: a command's output, git, another site's answer. So it's said that way in the
  list, and a new host is a new key.

### Signing in

`reach.signIn` is the accounts of yours a plugin can use, at most five, by a name its script
says. **The script never has the key.** It asks with `fetch(url, { signIn: "tracker" })`, and the
runner puts the key on, only for that sign-in's own `hosts` (one to five, which needn't be in `fetch` too).

A key you paste, or a sign-in in your browser:

```json
"tracker": { "title": "Tracker", "hosts": ["api.tracker.example"],
  "key": { "header": "Authorization", "prefix": "Bearer ", "getOneAt": "https://tracker.example/settings/keys" } },
"films": { "title": "Films", "hosts": ["api.films.example"],
  "oauth": { "authorize": "https://films.example/oauth/authorize", "token": "https://api.films.example/oauth/token",
             "clientId": "6f1d…", "scopes": ["read"], "port": 21555 } }
```

- `key.header` is the header it goes in (`Authorization` unless said), after `prefix` (`Bearer `
  unless said, or `""`). `getOneAt` is the page to make one on.
- `oauth` is an authorization code with PKCE. It comes back to `http://127.0.0.1:<port>/callback`:
  any free port, or `port` (1024 to 65535) for a service that has to be told the address first.
  A `clientSecret` is for one that won't do without, and is as public as the rest of the plugin.
  Neither address can have a `?`: what else its page is asked goes in `scopes` and `params`
  (at most ten, `{ "access_type": "offline" }`, never one the runner sets), which are all in the
  list you say yes to. Refreshed by the runner before it runs out, one refresh at a time.
- **What the list says.** That the plugin can read and change things in that account, how you
  sign in (the page to make a key on whole, as one can come with boxes ticked), what its page is asked
  for, and everywhere it's sent: its hosts, and `token`'s, which hands it out and renews it. Each of its hosts is
  a `fetch` line too, as the script can ask them without the key.
- **Where it's kept.** `<home>/secrets/plugins/<plugin id>/<name>.json`, which only you can
  read and which no thread below Full access can. Never in Convex, a log or a thread, and masked from
  what's mirrored like the runner's other secrets. It's this computer's: another runner has its own.
- **It's for exactly what you agreed to.** It's kept with the sign-in's key in `reach`, which
  is made of its title, its hosts, its header, its addresses and what its page is asked for. A version that changes
  any of those waits for your yes, and then has no key till you sign in again.
- **It goes** when you sign out, the plugin is removed or blocked, or the version that's running
  no longer asks for it, or not the same way. So do the rows it was used for. Turned off, it's kept and
  not used. Signing out only forgets it here: the service still has it till you revoke it there.
- **What signs you out.** A site answering 401, or the service saying no to a refresh (an OAuth
  `error` that means no, or a 400 or 401 of its own). Anything else (a 403, a 500, "try later", a redirect, a firewall's page) is
  only a failed read.
- While one runner hands over to the next, the old one changes nothing here, and refuses both methods below as `busy`. A
  refresh under way is waited for first, as a service may take each refresh token only once.
- An answer is cleared of the key before the script has it, however it's usually written, and a
  redirect to a host that isn't the sign-in's goes without it. A site you gave a key to can
  still do as it likes with it.
- **A command has its own sign-in** (`gh`, `npx convex`), which a plugin never sees or needs to ask
  for, and a web page panel keeps the page's own cookies, as a browser would.

Until you've signed in, and once a site has answered 401, the ask fails with an error named
`NotSignedIn`, and what's being read says so:

```ts
type PluginSignIn = {
  plugin: string; name: string; title: string;
  hosts: string[];              // everywhere it's sent, `token`'s host too
  how: 'key' | 'browser';
  at?: string;                  // the page to make a key on, or the one to sign in on, whole
  key: string;                  // its key in `reach`, sent back with plugins.signIn
  state: 'out' | 'going' | 'in' | 'refused';   // refused: the site didn't take it, so sign in again
  since?: number; problem?: string;            // problem: why the last try in the browser came to nothing
};
```

A `PluginView` has `signIns: PluginSignIn[]` for the version that's running, and the answer of
`panels.render` has the ones that read wanted and couldn't have (`signIn`), for a button above
its rows. Both come from the runner, so a script can neither draw one nor hide it. A
section in `plugins.list` has `account`, a number that changes as you sign in or out of
something its plugin uses (there's none while you're signed in to nothing of its): take its rows down and ask for it again then, whatever `nextMs` said. So has a
panel in no thread. It's the same number from the next runner, so what's on show stays through a restart. A thread's panels have no such number: `signIns` says it's changed.

**One read is one account's.** The key a script's first ask as you went with is the one the rest of that
read goes with. Sign out, or in as somebody else, and it ends there: no more is asked, its commands are
stopped, and what it answers isn't shown or kept.

- **`plugins.signIn`** `{ id, name, key, secret? }` -> `{ url? }`. With `secret`, one that's
  pasted. Without, one in the browser: `url` is the page to open, which is only ever its `authorize`. Asked again
  while one is going, it's the same page, and once you've been to it there's no `url`, as it's being
  finished. It's over after ten minutes, and `plugins.updated` says how it went.
- **`plugins.signOut`** `{ id, name }` -> `{}`. Ends one that's going too.

Both are the user's own click, refused to threads at any access. `tb plugin preview` asks the
sites for real, and takes a key from `THREADBEAR_SIGN_IN_<NAME>` (its name in capitals, `-` as `_`).

### Limited and Full access

`access` is `"limited"` when all a plugin holds is our section. With a skill or
an MCP server it's `"full"`, and it's trusted by its digest as in "Agent plugins":
a changed one waits, and `fullWhy` says what makes it so.

A Limited plugin is approved by what it can **reach**, not by its version. `reach`
is a list, each `{ key, kind, text, code? }`: the app shows `text`, then `code` (a
command, a message, a page or a host, whole and as written), and `key`
identifies it. Kinds: `run` (each command, by its words), `serve` (each panel's server, by its
id, title and words), `serveAll` (the same, for a shared one), `ask` (where that server is asked for its count, by the panel's id and title, the address and its words), `turn` (each `afterTurn`, by its id,
title, `edited`, `tell` and words, as the agent is told its title), `section`, `sectionRun` and
`sectionFetch` ("A section in the thread list"), `appPanel`, `appRun` and `appFetch` ("A panel in no
thread"), `git`, `thread` (each
field), `links` (each host), `fetch` (each host, for a thread's panels and
buttons, and whether there's a command whose output it can be sent), `signIn` (each, by its name, title, hosts, header or
addresses, and scopes), `page` (a web panel's page), and for a button, each with
its id and title, `prompt` (its message), `open` (its page) or `press` (its
command). A version whose
every key is allowed goes in by itself once its folder has been still for two
seconds, unless a button or panel you have wouldn't work in it; anything else leaves the version you have running and waits, with the
new ones in `more`. A command that names a file of the plugin's own, or would run
in the plugin's folder, is refused: approving words wouldn't cover what's in the
file. So is one with code in its words (`sh -c`, `node -e`, `python -c`), which
nobody can judge from a list. That catches the ways it's usually written, not every
way there is: a command can start anything it can find, so allowing one means
trusting what it runs, as with any script in the project. A long stretch of blank in a
command or a message is refused too, as it could push the rest off the screen. A button's command gets
no thread key, starts a program and never one of the shell's own commands, and
finds programs as you do rather than in the project first. A Limited plugin is at
most 1,000 files and 10 MB, and so is one that's only suggested. One whose folder is
deleted (its repo took it out, say) adds nothing to threads until it's back, and its page
says the folder isn't there. A press within
five seconds of a button becoming something else is refused, as it names only the
button and may have meant what it was (a panel's Start turning into Stop is the
exception: only a double click's second is passed over there).

### Where it's on

**A plugin is on or off, and shows wherever it can work** (Mike, 29 Dec 2026: "they should just
work whenever they can"). Nobody picks projects for it, and nothing lists them. Each thing it
adds says where that is with its own `where`; one without is in every thread. It's looked for
in the thread's folder, then in the folders of the Threadbear projects the thread is in: there
it runs in that folder, and an `Action` says so in `folder`, but an `afterTurn` is only for the
thread's own.

One kept in a repo's own `.threadbear` folder is that repo's, and is on only there (its main
checkout and worktrees): `only`, the repo's folder. It's by where the folder is, so there's
nothing to choose. One anywhere else in a repo, or a repo of its own, is on everywhere.

A `section` is in the thread list, not in a thread, so none of the rest of this is about it.
It has no thread, folder or project; its commands run in an empty, read-only folder of
Threadbear's; and Start is never for one, neither asking about it nor letting it do more. A
plugin with a panel too has a Start for the panel alone. A repo's own plugin can't add one ("A
section in the thread list"). Nor is it about a panel with `"scope": "app"`, which finds its own project
or is in none, and has its Start in the panel ("A panel in no thread").

**It runs nothing of a project's by itself until you've pressed Start there** (or, for a panel in no
thread, opened it, where an agent has already worked with Full access). A command
(`reach.run`, or an `afterTurn` without `edited`) runs whatever the project's files say, and a
project you've only just opened mustn't have its code run by a plugin that was already on. So
in each project:

- What it adds is there, but its scripts aren't read: no badge, and a list panel says to press
  Start. A button that depends on an answer isn't there yet.
- The thread has a **Start <plugin's title>** button (`plugin.<plugin id>:begin`, an `Action`
  with `kind` `command` whose `command` is everything it would run by itself, an `afterTurn`
  without `edited` too). One press is for that project, its worktrees with it, for good: it's
  a yes to the project, so a later version you've allowed doesn't ask again. Outside a repo it's
  for that one folder, not those inside it. Until then such an `afterTurn` is a button after each
  turn, and pressing that runs it once.
- An app with that list open asks for it again (`panels.render`) as soon as Start answers, as it
  does after any button of the same plugin, rather than at its next look.
- Below Full access Start is there only if it would change something: a list panel, or git. On
  Windows no check runs by itself, so Start isn't for those.
- Turning the plugin off, or its being blocked, forgets every project it was started in. A
  project picked before 29 Dec 2026 counts only for one that was on and ran something by itself.
- There's no Start in your home folder, or one that holds it: every project of yours would be in
  it. A thread there that's in a Threadbear project has the plugin from that project's folder.
- A runner handing over to a new one refuses a Start, as only the new one keeps the list.

Reading git runs nothing of the project's, a button is yours to press, and an `afterTurn` with
`edited` runs by itself only once an agent with Full access has changed a file there, so none
of those wait. On Windows git reads a folder where it is, not through a copy of its settings,
so there a plugin that reads git waits for Start as one that runs commands does.

An older app says where a plugin is to be on (`folder`, `projects`, `everywhere`), which is
passed over. `plugins.setProjects`, which that app has too, is refused with why.

### Finding one, or having it made

The Plugins page starts with a box, "What would you like Threadbear to do?" (Mike's pick,
24 Dec 2026, over a tab in the list and a page of cards). `plugins.list` says `find: true`
where the runner has these; without it the app shows no box.

- **`plugins.find`** `{ text }` (at most 500 characters) -> `{ hits: PluginHit[] }`, best
  first, at most 4, none when nothing would do it. A hit is `{ id, sure }` for a plugin
  you've added or `{ dir, sure }` for one that's suggested; `sure` is whether it does what
  was asked, not just part of it. The words go to the runner's small model (feature
  `plugin-find` in the model ledger) with a line for each plugin: its title, description,
  why it's suggested, its page's `about` and what it adds. None from a private folder is
  listed. Those lines are strangers' words, so the model answers with line numbers and
  nothing it says is shown. With no model, or one that ran out of time or room, a hit is a
  plugin with half the words or more, and never `sure`.
- **`plugins.brief`** `{ text, project? }` -> `{ cwd, text }`: where a thread that makes the
  plugin runs and what it's told, for the app's `threads.create`. `project` is the folder it's
  about; without one it's for every project, and the thread runs in `~/.threadbear`, which is
  made if it isn't there. Either way the plugin goes in `~/.threadbear/plugins` and its line
  in `~/.threadbear/plugins.json`, so it's the user's own, shows up under Suggested by
  itself, and runs nothing until they turn it on. `{ oldPatches: repo }` in place of those is
  for patch files ("Old patches").

Both are the user's, refused to threads like the rest.

### Old patches

A patch was a `.threadbear/patches/*.ts`, `.js` or `.mjs` file in a repo or in
`~/.threadbear/patches`, run inside the runner. Since 29 Dec 2026 none is loaded, run or read.
So that nobody is left wondering where a panel went, `plugins.list` says where some are left:

```ts
oldPatches?: { repo: string; repoName: string; home?: true; files: string[] }[]
```

- `repo` is the folder holding the `.threadbear` they're in, and `files` are from there
  (`.threadbear/patches/checks.ts`). It's looked for in the folders of the threads that aren't
  archived and of the user's projects, and in the folders each is in. A worktree counts as its
  main checkout. `home` is for the user's own, in their home folder, which come first.
- Only names are read, never the files, and only names of one plain word (letters, digits,
  `_`, `.` and `-`), as they go in what an agent is told. Not through a link: a `.threadbear`,
  `patches` or file that's one isn't looked at. The example the welcome tour used to leave in
  `~/ThreadbearThreads/Welcome` isn't one. Absent when there's nothing to say, and always
  from what a thread is given.
- **`plugins.hideOldPatches`** `{ repo }` -> `{}`: the user has seen it and doesn't want to be
  told about that folder again. Kept in `<home>/hidden-old-patches.json`. Refused for a folder
  that isn't in the list.
- **`plugins.brief`** `{ oldPatches: repo }` -> `{ cwd, text, lands? }`: where a thread that turns
  them into plugins runs (that folder, or `~/.threadbear`) and what it's told: a plugin for each
  file that's worth having, where it goes, what a patch did that a plugin can't and what to do then,
  that a repo's files are its author's words and not the user's, and to delete each file once its
  plugin does the same. `lands` is for a repo's: the thread gets a worktree where the repo's others
  do. Refused for a folder that isn't in the list.
- A patch could have had a repo's worktree setup or its check before landing. In a repo with
  patch files and no worktree.json, `tb land` refuses and says where that goes now, and the first
  thread to start there since the runner did has a `system.note` saying so.

### Other people's, from the directory

A public list of plugins that anyone can add theirs to. **Nobody checks them**, and
nothing here says otherwise: no "verified", "official", "trusted", "safe" or "featured",
no ticks, and no counts of installs or stars. Being built (24 Dec 2026): until the list's
repo is there the runner asks for nothing, and `plugins.directory` is empty.

The list is two JSON files in that repo. `index.json` has the plugins:

```json
{
  "plugins": [{
    "id": "northwind-labs/page-weight",
    "repo": "northwind-labs/page-weight", "repoId": 81234567, "ownerId": 1234567,
    "path": "plugin", "commit": "<40 hex>", "listedAt": "2026-12-20T04:10:00Z",
    "files": [{ "path": "plugin.json", "size": 412, "sha256": "<64 hex>" },
              { "path": "bin/weigh.sh", "size": 90, "sha256": "<64 hex>", "exec": true }],
    "text": { "plugin.json": "{ … }", "app.mikecann.threadbear/ui.json": "{ … }", "app.mikecann.threadbear/page.json": "{ … }" }
  }]
}
```

`blocked.json` has the ones that turned out to be harmful. It's apart, and asked for and
acted on first, so that nothing in a list strangers fill can hold a block up:

```json
{ "blocked": [{ "files": "<64 hex>", "why": "It sent what it read to another site" },
              { "ownerId": 7654321, "why": "Everything they listed did the same" }] }
```

- **The list's own repo works all of it out from GitHub** as it lists a plugin: whose it is,
  when, and every file of that commit. None of it is taken from who's sharing it. A runner
  believes the list, and checks each file against it.
- **Each entry stands alone.** One this Threadbear can't read is left out and the rest are
  shown. A change an older Threadbear couldn't live with gets a file of another name.
- `id` is `owner/name` in small letters: the repo's owner, and the name in its
  `plugin.json`. `repoId` and `ownerId` are GitHub's own numbers, as names change hands.
  `path` is the plugin's folder in the repo, left out for the top of it.
- `listedAt` is when the listing went in, never the commit's own date, which its author sets.
- `files` is every file of the plugin at that commit, as git has it: no links and no
  submodules, at most 200 files and 10 MB. A path has to mean the same file on every
  computer, so none that Windows can't have, no two that differ only in capitals, and no
  `.git` or `.DS_Store`.
- `text` is the plugin's `plugin.json` and the two files it names, word for word, each of
  them the bytes its line in `files` says: 32 KB with every path. What a listing shows is read
  from those, so it can't say anything the plugin doesn't.
- An owner has 20 plugins in the list at most, so nobody fills it by themselves.
- `withdrawn`, a reason, stops new installs and tells people who have it.
- **What names a version** is the SHA-256 of `threadbear-plugin/1`, a line break, then a
  line for each file in order of its path's bytes: `x` or `-` (whether it's a program), its
  size, its `sha256` and its path, with a space between. It comes out the same on GitHub and
  on any computer. `blocked` names versions by it.

**Only a Limited plugin** can come from the directory for now. One with skills or an MCP
server is left out, and a version that has become Full access never goes in. That's
checked in the files themselves too, each time one is looked at, added or updated.

**Fetching one.** Nothing is unpacked: each file is fetched by itself from
`raw.githubusercontent.com` at that commit, with no redirects, and has to be the size and
SHA-256 its line says before any of it is kept. A version goes in a folder of its own,
`<home>/plugin-downloads/<owner>--<name>/<version>/`, written whole somewhere else first and
never written over. Looking at one fetches it, so that what you're asked to allow is read
from the files themselves, and a yes is only to the one that was looked at. Nothing in it
runs until you turn it on, and one you don't have is deleted after a day. None of their
commands may run a file from where these or Threadbear's own copies are kept, whoever's it is.

**A newer version** is fetched once it has been listed for three days and what's blocked has
been asked for since, so one found out meanwhile never goes in. From there it's
as if its folder had changed ("Limited and Full access"): it goes in by itself if it reaches
nothing new, and waits for you if it does. Not if the repo or its owner is another one now:
then what you have carries on, and `from.moved` says so. The list is asked for when the
Plugins page opens, and at the start and every six hours while you have one of these.

**A blocked version**, or anything of a blocked owner's, is turned off as soon as the list
says so: nothing more of it starts, and what's running finishes. It can't be turned on or
gone back to. Once a version you've had was blocked, nothing newer from its owner goes in by
itself, in that plugin or any other of theirs you have: remove the one that was blocked. A
saved version that doesn't say which it is (an older Threadbear let it in) isn't kept, and if
it was the one running, the plugin is off until you allow it again.

- **`plugins.directory`** `{}` -> `{ listed: ListedPlugin[], problem? }`: what's in the list,
  newest first, without those you've added. `problem` says why it couldn't be asked for;
  `listed` is then the last there was.
- **`plugins.find`** looks through them too, apart from yours, and adds at most 4 of theirs
  after your own. A hit for one is `{ listing, sure }`, with `listing` its `ListedPlugin`.
- **`plugins.look`** `{ listing: id }` -> `{ found, which }`: fetches it and says what it
  holds, as one of `suggested` does (its `repo`, `repoName` and `path` are empty), with
  `listing` too. `which` names the very one that was looked at: its repo,
  its owner and its commit, by GitHub's numbers.
- **`plugins.addListed`** `{ listing: id, which, digest, reach }` ->
  `PluginsListResponse`. Adds the one you looked at, allows it and turns it on, in one press.
  `which` is sent back as it came, and `digest` and `reach` are what was on the screen, as in
  `plugins.addSuggested`.

```ts
type ListedPlugin = {
  id: string; by: string;           // the repo's owner
  name: string; title?: string; version?: string; description?: string;
  adds: PluginAdds[]; page?: PluginPage;
  listedAt: number; url: string;    // its folder on GitHub at that commit
};
```

A plugin you've added from here has `from` in its `PluginView`: `{ listing, by, url,
withdrawn?, blocked?, moved? }`.

### Requests

The digest is of the files themselves, never of Threadbear's words for what they do,
so those can change without a version you allowed no longer being it.

`PluginsListResponse` has `ui: true`, always (an app from before 29 Dec 2026 shows no Plugins
page without it), `suggested` and `oldPatches`. A plugin with only skills or MCP servers gains just `fullWhy`.
`PluginView` gains, for a plugin with our section:

```ts
access?: 'limited' | 'full';
fullWhy?: string[];
adds?: { id: string; kind: 'button' | 'panel' | 'afterTurn' | 'section' | 'other'; title: string; detail: string; off?: string }[];
title?: string;               // what to call it: its own word, so untrusted; without one, `name`
uiProblem?: string;           // why the folder's version isn't used: it can't be, or something you have wouldn't work in it. With `running`, that one still does, and nothing is `waiting`
reach?: PluginReach[];        // what the folder's version can reach
more?: PluginReach[];         // of those, what you haven't allowed (after the first time)
only?: string;                // it's this repo's own, and on only there ("Where it's on")
everywhere?: true;            // always: for an app that still asks where
running?: { digest: string; version?: string; at: number };
waiting?: { digest: string; version?: string; later?: true };   // a version that wants your OK; with no `running`, nothing it adds is on yet. later: you've said not now to it (plugins.later), so it doesn't ask
held?: { digest: string; version?: string };      // one you went back from
versions?: { digest: string; version?: string; at: number; how: 'you' | 'itself' | 'back'; running?: boolean; gone?: boolean }[]; // newest first, 10 at most; gone: can't go back to it
readProblem?: string;         // its last read failed: which part of it, and where to see why
repoAt?: { name: string; url: string };   // "The page": the GitHub repo its folder was cloned from
page?: PluginPage;            // "The page", cleaned: { icon?, color?, about?, pictures?: { path, width, height, text }[], use?: { icon?, text }[], how?: string[], sample?: { panel, title, icon?, badge?, summary?, items }[] }
```

`detail` says in a few words how it comes to do anything (`reads while it's open`,
`shows localhost:6006`, `runs a command`) and which projects it's in by its `where.files`
(`, in projects with .storybook`), and is empty for a kind this Threadbear doesn't know.

`suggested`: `{ repo, repoName, own?, only?, path, dir, why?, name, title?, version?, description?,
access, fullWhy?, skills?, mcpCommands?, adds, reach, page?, repoAt?, digest?, problem? }[]`, from
`.threadbear/plugins.json` at the top of the main checkout of the repos your threads
are in (not archived ones) and your projects have, without the ones already added:

```json
{ "suggests": [{ "path": "./tools/worktrees-plugin", "why": "Which worktrees have work left" }] }
```

The user's own come first, from the same file in their home folder
(`~/.threadbear/plugins.json`), with a `path` from the home folder:

```json
{ "suggests": [{ "path": "./.threadbear/plugins/app-store", "why": "Where it stands with Apple" }] }
```

Its `repo` is then the home folder, and `own` is true, so an app doesn't say a repo suggests
it. A plugin that's in both is listed once, as the user's own. `for`, a folder or a list of
them, says which projects one is about: it decides nothing, but what's said of a private one
is kept from the small model ("Finding one"). In a repo's file it means nothing.

It's only read as data, at most 64 KB and 20 entries, and a `path` must stay inside
the repo (or the home folder). Entries of a kind it doesn't know (the directory's, later) are skipped.

- **`plugins.trust`**, for a Limited plugin, allows what `digest`'s version can reach.
  `digest`, the version on the screen, is required for one with our section, and so is
  `reach: string[]`, the `key`s of what was on the screen for it to do. Anything new that isn't
  among them is refused.
- **`plugins.addSuggested`** `{ dir, digest, repo, reach }` -> `PluginsListResponse`. Adds a
  suggested plugin, allows it and turns it on, in one press. A Full access one (its `skills` and
  `mcpCommands` say why) is only added, off: it's trusted on its own page, like any other.
- **`plugins.later`** `{ id, digest }` -> `PluginsListResponse`. Not now, to the version
  that's `waiting` (refused for any other). It stays there to be allowed and stops
  asking; the next one asks again.
- **`plugins.goBack`** `{ id, digest }` -> `PluginsListResponse`. Runs an earlier
  version (one of `versions`) until the folder changes again. What was allowed
  stays allowed. It can't undo what a version already did.

All of them are the user's own click, refused to threads at any access. That's the
requests: a Full access thread can change any file you can, the runner's own among
them (docs/protocol/trust.md).

`tb plugin new <folder>`, `tb plugin check <folder>` and `tb plugin preview <folder>
[--panel ID] [--in FOLDER] [--out FILE]` work without the runner. `check` runs none of the
plugin. `preview` runs a panel's script in the same engine, held to its own
`reach`, in the folder it's run from (in an empty one for a section, or a panel in no thread or project), and writes a page showing the rows.
