# Writing a plugin

How to make a Threadbear plugin that adds buttons above the message box, panels beside a
thread or beside every one, a section in the thread list, or a check that runs after an agent's turn. Written for agents as much as people. Every field is in
[protocol/plugins.md](protocol/plugins.md); this is how to get one working.

## Start one

```sh
tb plugin new .threadbear/plugins/build-times   # a working example, in the repo it's for
tb plugin new ~/.threadbear/plugins/reviews --section   # or one that adds a section to the thread list
tb plugin check .threadbear/plugins/build-times    # what it adds, what it can reach, what's wrong. Runs nothing
tb plugin preview .threadbear/plugins/build-times  # runs the panel's script here and draws its rows on a page
```

`preview` prints the rows, the page's path and anything the script passed to `console.log`.
It reads the folder you're in, or the one `--in` names, so try it on a real project.
`--out` says where the page goes and `--panel` which one to draw. Look at the page before
you call it done, and put it in your reply so the user can too: `![Build times](/the/page.html)`.

## Where it shows up

A plugin is on or off, and nobody picks projects for it: once it's on, it's in every thread
where it can work. So say where that is. `"where": { "files": [".storybook"] }` on a button,
panel or check is there only with a `.storybook` at the top of the checkout. Leave it out for
one that's useful in every thread.

A command it runs by itself (`reach.run`, or an `afterTurn` without `edited`) waits, in each
project, until the user presses **Start <your plugin>** above the message box there once, as
it runs whatever that project's files say. Read git with `git` rather than a command, and say
which files a check is about, and there's nothing to press.

A [section in the thread list](#a-section-in-the-thread-list) isn't in a thread, so none of that is
for it: it's there while the plugin is on, with no `where` but `platform` and no Start. A
[panel that's in no thread](#a-panel-thats-in-no-thread) is beside every thread. Opening it starts it in most projects, and it has its Start in it for the rest.

## Where to put it

- **For one repo:** in the repo, at `.threadbear/plugins/<name>/`, with a line in
  `.threadbear/plugins.json` so it's suggested to anyone with a thread in the repo, or a project that has it:

  ```json
  { "suggests": [{ "path": "./.threadbear/plugins/build-times", "why": "How long each build took" }] }
  ```

  It's on only in that repo, being in its `.threadbear` folder, so it can't add a section to the thread list, or a panel that's in no thread. Threadbear reads the main checkout's copy. Written in a worktree, it shows up once it lands
  on main, so use `preview` until then.
- **For only you:** in your home folder, at `~/.threadbear/plugins/<name>/`, with a line in
  `~/.threadbear/plugins.json`. It's suggested to you and nobody else. If it's about one
  project, give what it adds a `where` that names a file only that project has
  (`"where": { "files": ["tools/report.mjs"] }`, and with a folder in it like that one,
  `"needs": ["where.path"]`):

  ```json
  { "suggests": [{ "path": "./.threadbear/plugins/app-store", "why": "Where it stands with Apple" }] }
  ```

  Add `"for": "~/dev/app"` (or a list of folders) if that project is private, so nothing about
  the plugin goes to the small model that answers "What would you like Threadbear to do?".
- **To share, or for anywhere:** a repo or folder of its own, added with **Add a folder**.

Nothing runs until the user turns it on, on the **Plugins** page. You can't do that for them:
tell them it's there, what it adds and what it can reach.

## A panel's script

```json
{
  "reach": { "git": true, "run": { "times": ["node", "scripts/build-times.mjs", "--json"] } },
  "contributions": [
    { "id": "times", "kind": "panel", "title": "Build times", "icon": "clock",
      "read": { "script": "app.mikecann.threadbear/times.js", "cacheMs": 60000 } }
  ]
}
```

```js
export async function read({ run }) {
  const builds = JSON.parse(await run("times"));
  const slow = builds.filter((b) => b.seconds > 300);
  return {
    badge: slow.length,
    summary: slow.length ? `${slow.length} over five minutes` : "All quick",
    items: builds.map((b) => ({ title: b.name, trailing: `${b.seconds}s`, tone: b.seconds > 300 ? "warning" : "done" })),
  };
}
```

- The script is one `.js` file with no imports, files, network or timers. It has `run(name)`,
  `git("branch" | "log" | "status" | "worktrees")` and the `thread` fields it asked for.
- A command is a list of words, run as they are with no shell: no pipes, `$VARS` or `~`. Put
  anything longer in a script in the repo and run that. `sh -c`, `node -e` and the like are
  refused: the user can't judge code in a list of commands.
- A command that exits with anything but 0 makes `run` throw `times failed (1): <the last line
  of its errors>`. `git grep` and `grep` do that when they find nothing, so catch it:
  `run("todos").catch((e) => { if (/failed \(1\)$/.test(e.message)) return ""; throw e; })`.
  Over 2 MB of output is refused too.
- A command can't run a file in the plugin's own folder yet. The user approves the command's
  words, and those don't say what's in the file.
- There's no `Intl`: times are this computer's, but `toLocaleString("en-AU")` leaves out the
  commas and takes no options. Write the few lines, or have the command print it ready.
- A row has `title` and any of `detail`, `trailing`, `section`, `icon`, `url`, `path` and
  `tone` (`attention`, `working`, `done`, `failed`, `warning`).
- A row's `path` opens that file. It can be as the command printed it, from the project's
  folder, and has to be there and in the project.
- A row's `url` needs its host in `reach.links` (`["github.com"]`). That's for https: one at
  home with only http is listed whole (`"http://nas.example"`).
- `"live": true` on the `read` keeps the badge and summary fresh while the panel is closed,
  for every thread in the inbox. Without it they're from the last time it was open. Leave
  it out unless the badge matters.
- A read gets 25 seconds in all, and each command 20.
- Scripts run only where the runner is on Node 25 or newer. Elsewhere the panel says so.

## Asking a site, and signing in to it

A script can ask a site for something with `fetch`, once its host is in `reach.fetch`. If the
site needs to know who's asking, name the account in `reach.signIn` and Threadbear does the rest:
it shows the user a **Sign in** button, keeps the key, and puts it on your requests. Your script
never sees it.

```json
"reach": {
  "links": ["tracker.example"],
  "signIn": { "tracker": { "title": "Tracker", "hosts": ["api.tracker.example"],
    "key": { "getOneAt": "https://tracker.example/settings/keys" } } }
}
```

```js
export async function read({ fetch }) {
  const res = await fetch("https://api.tracker.example/v1/issues?mine=1", { signIn: "tracker" });
  if (!res.ok) throw new Error(`Tracker said ${res.status}`);
  const issues = await res.json();
  return { badge: issues.length, items: issues.map((x) => ({ title: x.title, url: x.url })) };
}
```

- `key` is for a service that gives people a key to paste. It's sent as `Authorization: Bearer
  <key>` unless you say another `header` or `prefix`.
- `oauth` is for one people sign in to in their browser: its `authorize` and `token` addresses,
  the `clientId` you registered, and `scopes`. Anything else its page needs goes in `params`, not
  after a `?` (Google only lets you be signed in for longer than an hour with `{ "access_type":
  "offline" }`). The address it comes back to is `http://127.0.0.1:<port>/callback`. Ask for the fewest scopes that will do: they're on the list
  the user says yes to, and one more later asks again.
- Don't catch `NotSignedIn` unless your panel has something to show without it. Threadbear puts
  the button there either way.
- A command that has its own sign-in (`gh`, `npx convex`) needs none of this: use `reach.run`. A
  web page panel has its own cookies, so people sign in on the page.
- What the user says yes to names each site, and says the plugin talks to it by itself. For a section,
  or a panel in no thread, it says how often, for which one, and as which account. So asking more often, or a new site, waits for them.
- One read is one account's: if they sign out part way, the read ends there.
- List `reach.fetch` or `reach.signIn` in `needs`. A Threadbear from before 29 Dec 2026 turns the whole
  plugin off, and says it needs a newer one.
- To try one, `THREADBEAR_SIGN_IN_TRACKER="$(cat key-file)" tb plugin preview <folder>`. It asks the site for real.

A script can read a site and act on it too (a `POST`), and it runs by itself. Read with it. Leave
anything that changes something to a button, where the user has pressed something.

## A panel for a dev server

For Storybook, a docs site or the app itself, say how it's started and leave the rest to
Threadbear. This is a whole `ui.json`:

```json
{
  "contributions": [
    { "id": "app", "kind": "panel", "title": "App", "icon": "macwindow", "url": "http://localhost:{port}",
      "server": { "run": ["npx", "--no", "--", "vite", "--port", "{port}", "--strictPort"] },
      "where": { "files": ["vite.config.*"], "platform": ["darwin", "linux"] }, "needs": ["panel.server"] }
  ]
}
```

- Threads get **Start App**, then the page beside them and **Stop App**. Each worktree has its
  own, on its own port. Threadbear picks the port, waits for it to answer and ends the server
  when the thread's archived.
- `{port}` has to be somewhere in `run`. Turn off anything that opens a browser or asks a
  question (Storybook's `--ci`), as nobody's there to answer.
- `npx --no --` runs the project's own copy and never downloads one.
- For a count on its icon, have the server answer at a path of its own and name it in `badge`:
  `"server": { "run": [...], "badge": "/{threadId}/count" }`, with `"needs": ["panel.server", "panel.server.badge"]`.
  It answers `{ "badge": 3, "summary": "3 to look at" }`, and is asked once a minute at most for each
  thread in the inbox while it's running, one at a time, with five seconds to answer. This is also how a count can be about one thread, as a script isn't told which it's in.
- For a page that isn't about one project, like one about your threads, add `"shared": true` beside `run`
  and `"panel.server.shared"` to `needs`. Start is then pressed once for every thread, in any folder. It runs in an empty folder
  that can't be written to, so give the files it uses by their whole paths.
- [Storybook's](https://github.com/mikecann/threadbear-storybook) is one of these, with no code.

## A button that shows only when there's something to do

Give the button a `read` as well as what it does. It's there once the script says so, with
a count if it gives one:

```json
{ "id": "release", "kind": "button", "title": "Release it", "prompt": "Apple has approved a version. Release it.",
  "read": { "script": "app.mikecann.threadbear/app-store.js", "cacheMs": 900000 }, "needs": ["button.read"] }
```

```js
export async function read({ panel, run }) {
  const versions = JSON.parse(await run("versions"));
  if (panel === "release") return { show: versions[0]?.state === "PENDING_DEVELOPER_RELEASE" };
  return { items: versions.map((v) => ({ title: v.version, detail: v.state })) };
}
```

- `panel` is the id of whatever is being read for, so one script can serve a panel and its
  buttons. They share what a command printed for as long as `cacheMs`, so keep that the same
  on all of them and the command runs once.
- A script that fails hides its button. In a thread without Full access, one whose plugin
  runs commands doesn't show.
- A panel with a `url` can have a `read` beside it too, for a count and a summary
  (`"needs": ["panel.url.read"]`).

## A section in the thread list

A heading of its own beside Inbox and Running, for things that aren't a thread's or a
project's. This is the whole `ui.json` of one with two: pull requests waiting on your review,
and yours that have been reviewed.

```json
{
  "reach": { "links": ["github.com"] },
  "contributions": [
    { "id": "waiting", "kind": "section", "title": "Review requests", "icon": "arrow.triangle.pull", "needs": ["threadSection"],
      "run": { "waiting": ["gh", "search", "prs", "--review-requested=@me", "--state=open", "--limit=50",
        "--json", "number,title,url,repository,author,createdAt"] },
      "read": { "script": "app.mikecann.threadbear/reviews.js", "cacheMs": 300000 } },
    { "id": "mine", "kind": "section", "title": "Your reviewed PRs", "icon": "checkmark.circle", "needs": ["threadSection"],
      "run": {
        "changes": ["gh", "search", "prs", "--author=@me", "--state=open", "--review=changes_requested", "--limit=25",
          "--json", "number,title,url,repository,updatedAt"],
        "approved": ["gh", "search", "prs", "--author=@me", "--state=open", "--review=approved", "--limit=25",
          "--json", "number,title,url,repository,updatedAt"]
      },
      "read": { "script": "app.mikecann.threadbear/reviews.js", "cacheMs": 300000 } }
  ]
}
```

```js
const hours = (at) => Math.floor((Date.now() - Date.parse(at)) / 3600000);
const row = (p, at, more) => ({
  title: p.title,
  trailing: hours(at) < 24 ? `${hours(at)}h` : `${Math.floor(hours(at) / 24)}d`,
  url: p.url,
  ...more,
});
const name = (p) => `${p.repository.nameWithOwner} #${p.number}`;

export async function read({ panel, run }) {
  if (panel === "waiting") {
    const prs = JSON.parse(await run("waiting"));
    return {
      items: prs.map((p) => row(p, p.createdAt, {
        detail: `${name(p)} \u00b7 ${p.author.login}`,
        icon: "arrow.triangle.pull",
        tone: hours(p.createdAt) >= 72 ? "attention" : undefined,
      })),
    };
  }
  const [changes, approved] = await Promise.all([run("changes"), run("approved")]);
  return {
    items: [
      ...JSON.parse(changes).map((p) => row(p, p.updatedAt, { detail: `${name(p)} \u00b7 Changes requested`, icon: "pencil", tone: "attention" })),
      ...JSON.parse(approved).map((p) => row(p, p.updatedAt, { detail: `${name(p)} \u00b7 Approved`, icon: "arrow.triangle.merge" })),
    ],
  };
}
```

- Its commands go in its own `run`, by name, and it can't use `reach.run`. They run by
  themselves every `cacheMs` (a minute at least) while the threads are on screen, with no Start to
  press, so keep it as long as you can bear: the user sees "every 5 minutes" when asked.
- It's in the list whenever its plugin is on. A plugin kept in a repo's `.threadbear` folder is on only
  in that repo, so it can't add one: put it in `~/.threadbear/plugins`, or a repo of its own to share.
- Its commands run in an empty folder, in no project: no `git()`, no `thread`, no files to find.
  Name what you want in the command (`--repo acme/app`).
- A command names the program that does the work: `gh`, or a script of your own by its whole path.
  It can't start with a shell, an interpreter (`node`, `python3`), `npx`, or a program that can start
  another it's given (`env`, `sudo`, `xcrun`, `vim`, `sqlite3`, and `git`, whose aliases can be any
  command), as anything after one of those can change without the user being asked. Nor can it
  start a file in the plugin's own folder, by a link on `PATH` either. Panels, buttons and checks
  can still use those programs.
- That list is a help and not a wall, as no list has every such program (`gh` runs its extensions).
  The words the user says yes to are the real check, so make them say what happens.
- The yes is to those words, not to what's in the program. One on the user's Mac that they allowed
  can itself change later (a script in a repo, a tool they update), and some programs look for a
  config in the folders above the one they start in. So name one that does a single thing.
- Each command runs once in a read, however often the script asks for it.
- A new version shows the last one's rows until the next read is due. **Refresh**, on the
  heading's right-click menu, reads now.
- A row has `title` and any of `detail`, `trailing`, `icon`, `tone`, and one of `url` (its host in
  `reach.links`) or `thread`, a thread's id, which opens it.
- Fifty rows at most, one line each, best first: only five show until **Show more**. With none
  there's no section, so don't add a row to say so.
- `panel` is the section's id, so two can share a script. They don't share what a
  command printed.
- If a command fails, let it throw. The last rows stay with a small warning that
  says why, and it's tried less and less often.
- `tb plugin preview` runs one in an empty folder too, and says where each row would go. Name it with `--panel`.
- It's only in the desktop app, for a plugin on the computer it's running on.

## A panel that's in no thread

One panel, on the right whichever thread is open, and with none: the comments on your videos, the
state of your servers. Going from thread to thread leaves it as it is, scrolled where it was.
`"scope": "app"` makes a panel one of these:

```json
{
  "reach": { "run": { "waiting": ["node", "scripts/comments.mjs", "--waiting", "--json"] }, "links": ["www.youtube.com"] },
  "contributions": [
    { "id": "waiting", "kind": "panel", "scope": "app", "title": "Video comments", "icon": "bubble.left",
      "where": { "files": ["scripts/comments.mjs"] }, "needs": ["panel.app", "where.path"],
      "read": { "script": "app.mikecann.threadbear/comments.js", "cacheMs": 300000, "live": true } }
  ]
}
```

Its script is a panel's, but with nothing in `thread`. It can be a page too, with a `url`, and a `read`
beside that for a count.

**Which to pick:**

- **It's about the work in front of you** (this branch, this project's builds): a panel in the
  thread. It shows in that project's threads, says what's true there, and is out of the way in the rest.
- **You'd look at it whatever you're working on, and want to see all of it**, or it's a page: this.
  A button for it is on the right in every thread, so it's a lot to ask for something you look at once a week.
- **It's a few things waiting for you, each somewhere else to go**: a
  [section](#a-section-in-the-thread-list), which you see without opening anything.

**For a project, or for none:**

- **With `where.files` it's for one project**, the first with a file like that among your Threadbear
  projects and threads, wherever you are. Its commands and `git()` run in that project's main
  checkout. The panel says whose it is. Opening it is what starts it, in a project where an agent has worked with
  Full access and none that's there now asks first. Anywhere else it shows Start with every command it would run: press it there, or on
  **Start <your plugin>** in one of that project's threads, which is the same one.
- **Without, it's in no project**, and its commands are a section's: by name in the panel's own `run`
  rather than `reach.run`, each naming the program that does the work, in an empty folder, with no `git()` and
  `cacheMs` in whole minutes. There's no Start, so the user says yes to how often as well.

  ```json
  { "id": "servers", "kind": "panel", "scope": "app", "title": "Server health", "icon": "cloud", "needs": ["panel.app"],
    "run": { "status": ["uptime-check", "--json"] },
    "read": { "script": "app.mikecann.threadbear/servers.js", "cacheMs": 300000, "live": true } }
  ```

- List `panel.app` in `needs`, always. A Threadbear from before 29 Dec 2026 would make it a panel in every thread.
- `"live": true` keeps its badge fresh while it's closed. There's only one of it, so that costs
  less than in a thread's panel, but it's still a command every few minutes all day.
- While an agent that asks first (anything below Full access) is at work in the project's own checkout, or a
  folder that holds it, it's read only as the user opens it or presses Refresh. That agent could have changed the script.
- It can't have a `server`, use `{threadId}`, or be in a repo's own `.threadbear`
  folder. Put it in `~/.threadbear/plugins`, with a `where` that names a file only that project has.
- `tb plugin preview` draws it: from the project's folder (or `--in` it), or in an empty one if it's in none.
- It's only in the desktop app, for a plugin on the computer it's running on.

## A check after each turn

```json
{ "id": "types", "kind": "afterTurn", "title": "Typecheck",
  "run": ["npx", "tsc", "--noEmit"], "edited": "src/**/*.{ts,tsx}" }
```

- It runs at the top of the project once a turn has changed a file `edited` matches, and the
  agent gets what it printed if it fails. `"tell": "always"` tells it either way, `"never"`
  only leaves the result in the thread.
- Turning the plugin on says that it does this, on which files and with what command.
- Make it quick, and quiet when all is well: it runs after every matching turn.
- The same rules as any command: a list of words, no shell, no file of the plugin's own.
- In a thread without Full access it waits as a button instead of running by itself.

## Turning an old patch into a plugin

Threadbear ran patches, the code in `.threadbear/patches/`, until 29 Dec 2026. It doesn't now
([why](https://threadbear.mikecann.app/docs/plugins#what-happened-to-patches)),
and the Plugins page lists any that are left. One that isn't worth having can just be deleted.
For the rest:

- A patch's button or panel is one here with the same title. Its `when` and `badge` become a
  button's `read`; `items`, `summary` and `badge` a panel's. A hook on `turn.end` is an
  `afterTurn`.
- A cache of the patch's own goes: `cacheMs` does that.
- Shell in a command (`&&`, a pipe, `~`, `$HOME`), and anything that needs Node, files or the
  network, goes in a script in the repo that the plugin runs by name. Have it print JSON.
- `where.files` is the nearest to `appliesTo`. Rows can't have switches: leave them out, or
  make a button for the one or two that matter.
- A `worktree` block is `.threadbear/worktree.json` ([thread-worktrees.md](thread-worktrees.md)).
- Compare the rows `tb plugin preview` draws with what the patch would have given, then delete
  the patch.

## Ask for as little as you can

`reach` and every button's command, message and page are what the user reads before turning
it on. A new version that reaches nothing new goes in by itself. One that wants more waits
for them. So:

- Name the narrowest command that does the job, and prefer `git` to running git yourself.
- Don't add skills or an MCP server to a plugin that's only a panel: that makes it Full
  access, and then every change waits. Make two plugins.
- Give things ids you'll never change. The plugin's `name` is one too; the `title` beside
  `api` in `plugin.json` is what people see, so make it a proper name ("Build times").

## Give it a good page

The user decides from its page, so write that too. `tb plugin new` makes one to fill in, the
`page` file named beside `ui` in `plugin.json`, and `check` says what's missing.

- `description` in `plugin.json` is the line under its name: what they get, not how it works
  ("See which worktrees still have work that isn't on main").
- `pictures` come first on the page: one to four screenshots, the best first, each with a few
  words on what it shows ("The order screen in Storybook, beside the thread changing it").
  Take them of it working, at about 1600 pixels wide, all the same shape, with made-up names
  in them. `.png`, `.jpg` or `.webp`, up to 1 MB each, kept in the plugin's folder.
- `about` is what it's for: a short paragraph on when it helps. `use` is up to three steps,
  starting with where to find it ("Open **Worktrees** on the right of a thread"). `how` is how
  it works, in up to three short paragraphs: what it runs or reads, when, and when it stops.
  In all three, `` `code` `` and `**bold**` are the only markup.
- `sample` is made-up rows for the drawing of it in a thread or the list, which is there until it has
  pictures. Make them look real, but never copy real ones: names, numbers and paths there are
  public if the repo is. The same goes for the pictures.
- `icon` and `color` are its tile. Pick a symbol for what it's about. One this app doesn't
  have is drawn as a box.
- Leave out what it's allowed to do and how it updates. Threadbear says that itself.

Keep it in a public repo of its own when others might use it or want to improve it: whoever adds
it clones that and adds the folder, and its page has **See it on GitHub** and **Suggest a change**.
[threadbear-storybook](https://github.com/mikecann/threadbear-storybook) is one to copy.

## Old and new Threadbears

- `"api": 1` is the contract this is written to. New things are added to it, never changed.
- `needs` on any of them lists what it can't work without (`["badge"]`). A Threadbear
  that lacks one turns off that part and says why. Without `needs`, unknown extras are
  ignored.
- In a script, look in `features` before using something newer.
- A Threadbear from before 28 Dec 2026 shows no `pictures` or `how`, and the `**` and backticks
  of the rest as you typed them.

## Not yet

A plugin can't put a switch on a row, or run its own files for a panel.
[plugins-plan.md](plugins-plan.md) says what may come. How a repo sets up each thread's own
copy isn't a plugin at all: that's `.threadbear/worktree.json`
([thread-worktrees.md](thread-worktrees.md)).
