# Runner protocol: Patches

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Patches

A thread can have panels (shown beside the transcript) and actions (chips above
the composer). Nearly all of them come from plugins ([plugins.md](plugins.md)),
and a few are built in (below). The runner works them out (`src/patches.ts`,
`src/plugin-panels.ts`), nothing is stored, and they come in the summary's
`panels` and `actions`, so a client learns of them like any other change. Each
says where it's from in `patch`: `plugin:<plugin id>`, or the name of what's
built in.

The word is what's left of patches: files in a repo's `.threadbear/patches` that
Threadbear imported and ran. They went on 29 Dec 2026, when plugins could do
their work. The runner never imports or runs one now, or goes by what's in one,
wherever it is and whatever its repo was trusted for (their bytes still count in
the `.threadbear` folder's fingerprint, [trust.md](trust.md)). Plugins says where any are left
([plugins.md](plugins.md), "Old patches"). What still has the name in the
protocol:

- **`patches`** in the summary: what of the thread's folder has a say of its
  own. The repo's `.threadbear/worktree.json` (`worktree-setup`, found by walking
  up from the thread's folder to, not including, the home folder), the folder's
  Claude Code settings while they wait (`claude-settings`), and what's built in.
  An app shows the first two, waiting, broken or in use, as Setup and hooks.
- **`patches.trust`** and **`patches.untrust`**: saying yes to one of those two,
  and taking it back ([trust.md](trust.md)).
- **`patch`** on a panel, an action and an `action.run`: where it's from.

The runner reads the folder again in the background when it changes and otherwise
every 15 seconds at most (on the next summary it sends), and what a plugin reads
as often as that says ([plugins.md](plugins.md), "A read"). It sends a new summary
if anything differs, so a `.env.local` that `convex dev` has just written shows up
within seconds. A worktree.json that comes to wait, or can't be used, after the
first read is said in the transcript as a `system.note`.

Panels that would share a title, like the Convex dashboards of two of a project's
folders, each get their folder's name after it (`Convex · web`, or
`Convex · apps/web` when the folder names are the same too), so their tabs and
rail buttons say which is which.

A client shows what it can: a `url` panel in a web view, an `image` panel
by asking `panels.render` now and then while it's on screen, a `list`
panel the same way (when it's shown and every 15 seconds while it is),
and an unknown `kind` as a page if it has a `url`. A link in a `url` panel's page
to another site (another scheme, host or port) opens as a link from a
highlight does, not over the page, and the app pauses a web panel's sound
and video while it's out of sight. An action with a `url` is a page the app opens
in the browser, with nothing added to the transcript.

**Built in**, from the thread's folder and its projects' folders:

| `patch` | when | what |
|---|---|---|
| `convex` | a folder with `convex/` and a `package.json` or `convex.json` beside it (a bare folder called `convex` isn't enough) | `convex.dashboard`, a `url` panel: `https://dashboard.convex.dev/d/<name>` for the `CONVEX_DEPLOYMENT` in `.env.local` (then `.env`), `http://127.0.0.1:6790` for an anonymous local deployment, the dashboard's front page with no deployment yet. A cloud deployment's panel also has `convex`, with the deployment's URL from the `.env.local` (then `.env`) line ending `CONVEX_URL` (`CONVEX_URL`, `VITE_CONVEX_URL`, ...). Only those lines of the file are read, and a file over 64 KB is skipped as if it weren't there |
| `xcode` | a folder with an `.xcodeproj` or `.xcworkspace` | `xcode.simulator`, an `image` panel drawn by `panels.render` |
| `worktree` | a thread with a worktree of its own (see Worktrees) | no panel: the action `worktree.land`, "Land", which runs `tb land` |
| `council` | a thread waiting on the user with a choice while the `council` experiment is on, with no council running (threads.md, "A council") | no panel: on a card with a choice, `council.ask`, "Ask the council", whose message asks the thread's agent to put the open question to the council |

### The Convex panel

Convex's own dashboard wants Mike's Convex login, a browser session the
panel's web view doesn't have. So a client that can shows Convex's
[embedded dashboard](https://docs.convex.dev/platform-apis/embedded-dashboard)
instead, `https://dashboard-embedded.convex.dev`, which takes a deployment
and a deploy key rather than a login: the deployment's pages (data,
functions, files, schedules, logs, history, settings), without the team's.
The client gets the key with `panels.convexKey` and answers the page's
`dashboard-credentials-request` message with `{ type:
"dashboard-credentials", adminKey, deploymentUrl, deploymentName }`. The
Mac app does it from a script in that web view alone, which only answers
on that origin, with a website data store that isn't saved to disk. Open
in browser opens the selected deployment's full dashboard.

The Mac panel's deployment menu lists the configured deployment plus
Development and Production from `panels.convexDeployments`, showing both
the label and deployment name, after the Convex project's name when the
panel has one. It remembers the choice on this Mac by
the configured deployment, so threads in the same project share it.
Switching changes only the panel; `.env.local` and the runner's mirror
settings stay as they are. Older runners without the listing method
keep showing the configured deployment.

A deploy key is admin of its one deployment, so it never goes into a
thread's events, the summary, the log or the Convex mirror: only
`panels.convexKey`'s answer, on the local connection. The runner makes
one per deployment, named `threadbear-panel-<host>-<6 hex>` (names are unique on a deployment), and Mike can revoke
it in the deployment's settings on the Convex dashboard (the runner notices
the next time the panel opens and makes another; the panel's "New deploy
key" button does it at once).

A local deployment (`CONVEX_DEPLOYMENT=local:...`, a project's own
deployment that `convex dev` runs on this Mac) gets the embedded dashboard
too, as `Local` in the menu beside the project's Development and
Production. Before 11 Dec 2026 it got `dashboard.convex.dev` in a plain web
panel, which asked for a sign-in the panel can't finish: Continue with
Google went to the browser and failed there. Its key is the admin key the
Convex CLI keeps beside the deployment's data (the project's
`.convex/local/default/config.json`), read when the panel asks and never
copied or renewed, and its address is only ever `http://127.0.0.1:<port>`.
The project's folder may be a stranger's clone, so only the CLI's own file
counts: a plain file, not a link or through a linked folder, naming this
deployment (`local-...`, as the CLI names every one) and this port, with a
key in the deployment's name. The runner hands the key over only while the
backend at that address says it's that deployment (`/instance_name`), so
with `convex dev` stopped, or another project's backend on the port, the
panel says so and how to start it, and the menu still has the cloud ones.
Chromium asks before a public page talks to this Mac, so the Mac app
answers yes for this one page: the embedded dashboard's own origin, a local
deployment's key, the loopback permission and nothing else.

The runner's Convex CLI is signed in once by setup, but a login can be
missing (a fresh Mac, another runner) or expire. Then `panels.convexKey`
fails with `-32040` and the Mac panel offers Sign in to Convex instead of
the CLI's error: it calls `panels.convexLogin`, opens the `url` it answers
with, shows the `code`, and polls with `check` until it's done, then loads
the dashboard. The app opens `url` only if it's Convex's own device page
(`https://auth.convex.dev/device`, no other port or user name): a runner,
maybe another Mac's, sends it, and any other answer, first or on a later
`check`, stops the sign-in with that said rather than opening it. `-32041` (the login can't reach the deployment) gets Sign in
as someone else, the same with `force`. No terminal either way.
