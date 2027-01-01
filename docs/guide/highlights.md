## Highlights
<!-- slug: highlights -->

<!-- picture: /docs-img/highlights.webp alt: Highlights: what the thread pinned, the files it wrote, its links and its changes -->

Highlights is the panel beside the thread that collects what the thread
has made and shared, so you can find it without scrolling back through
the conversation. It fills in by itself as the agent works. Its icon is
the pin below the panel toggle on the right. It gets a dot while the
last reply has things for you to do.

From the top, and only when there's something to show:

- A line or two from the librarian on where the thread is up to.
- The thread's projects, each under its icon and name as an inline project
  brief: the project's live state, its open questions and tasks (together
  with open Needs you asks from other open threads in the project), other open threads in the project, and its links
  in a compact row (see [Projects](projects.md)). The state shows its first two
  lines; click it for the rest. Each question and task is one line, open
  questions first with a question mark and never hidden behind Show all;
  hover one for what's happening with it. Click a live Needs you thread row to
  jump straight to that thread; click a standalone project question or task to
  unfold it inline to resolve it with an optional note, start a linked
  discussion thread, or drop it (hovering also offers quick resolve and drop
  buttons, with Undo). **All →** opens its Tasks view. When a thread is in
  more than one project, secondary projects start folded to a one-line
  summary until clicked. The ⓘ beside a project's name says who put the
  thread there and why ("Shortlists photos for the calendar entry"). If the
  librarian guessed wrong, press Take out there and it won't put it back;
  Keep stops it ever taking the thread out. The librarian also renames a
  project whose name has gone out of date (a tool it's about was renamed,
  say), but never one you named or renamed yourself.
- **Scheduled**: messages booked to come to this thread. Click one to
  change it.
- **Sub-agents**: helpers the agent started, one line each. Hover one for
  what it's doing or found; click it to read what it did.
- **Threads it started**: other threads its agent started, and any it's
  waiting on, each with where it's up to: the ones that need you first,
  then failed, working, hibernating, done and archived. Click one to open
  it. Their questions still come to your inbox like any thread's.
- **Pinned**: what the agent pinned for you (below).
- **Files**: documents, pages, pictures and videos the thread wrote, opened
  or mentioned, one line each (hover for its folder), with a small preview: the picture itself, a frame of
  a video or a PDF's first page, or a document's first lines. Dotfiles,
  hidden folders in your home folder (`~/.convex`, `~/.ssh`) and files
  named like they hold a key show their icon instead, as the previews are
  on screen whenever Highlights is. Another Mac's files show their icon.
- **Pull requests**: the GitHub pull requests it made, linked to or
  mentioned. Each row has the title and number, how long since it changed,
  and what decides whether it can merge: CI passing, failing or running,
  approved, changes asked for or waiting for review, a merge conflict, and
  how many review threads are still open. Its icon is red when CI fails or
  changes are asked for, yellow while it waits on something, green when
  it's ready to merge, and grey as a draft. Merged and closed ones fold
  under a "Show merged or closed" row. Threadbear asks the `gh` command
  you're signed into, at most every 30 seconds while Highlights shows.
  Without `gh`, the rows show without their status. Desktop app only.
- **Auto-fix**: each open pull request has a wand, at the right of its row
  here and as a button at the top of the PR's own tab. The button reads
  Auto-fix on, in green, or Auto-fix off, and its menu turns it on or off
  for that PR; the menu's Default sets whether a pull request a thread opens
  starts with it on (the same switch as Settings > Code review > Pull
  requests), and its Choose repos opens that setting. While it's on,
  Threadbear looks at the PR every minute at first, and less often the
  longer it has been quiet: every 5 minutes after an hour, every 15 after a
  day, hourly after a week. A merge conflict, a failing
  check, an open review thread, changes asked for, or a new review or
  comment from someone else goes to the thread as a message. The thread
  fixes what has an obvious fix, pushes, replies and resolves that review
  thread. A comment whose fix isn't obvious (a matter of taste, a change to
  what you asked for, several ways to do it) it leaves alone and asks you
  about. If `~/.threadbear/pr-auto-fix.md` is there, the message says to
  follow its rules. A merge conflict is resolved by merging the base branch
  into the PR branch rather than rebasing or force-pushing. Once the PR is
  approved, the thread asks you whether to merge it: it never merges by
  itself. The wand stays on until you turn it off or the PR is merged or
  closed: an archived thread is brought back for a new problem, and archives
  itself again when it's dealt with.
  A pull request a thread opens itself (with `gh pr create`) in one of your
  own repos has its wand on from the start, unless you turn off Settings >
  Code review > Pull requests (`"prAutoFix": false` in `runner.json`). Your
  own repos are the ones under the login `gh` is signed in as. Under the
  switch, "Also in these repos" names others where it should start by itself
  and "Never in these repos" ones where it shouldn't, each an owner (`acme`)
  or a repo (`acme/api`) with commas between; `*` in the first means every
  repo, and Never wins (`prAutoFixAlso` and `prAutoFixNever` in
  `runner.json`). For those, comments from people who can't push to the repo
  start nothing, as on a public repo that is anyone, and one whose PR has
  been quiet for 30 days is let go. Turning the setting off, or taking a
  repo out, lets go of the ones it turned on there. A wand
  you click works for any PR the thread links to; there, while all the PRs
  the thread watches wait for review, the thread snoozes for a day. A thread
  on Auto can turn the wand on for its own PRs.
- **Links**: web pages it opened or mentioned.
- **Runs**: GitHub Actions workflow runs its pushes, `gh workflow run`
  dispatches and `gh run rerun` calls set off, each queued, running,
  passed or failed. Click one to open it on GitHub. An agent can also
  pass `waitForRuns` to `end_turn` to hibernate until its GitHub workflows
  finish (staying under Running as "Until its GitHub workflows finish")
  and wake with each run's result and link.
- **Changes**: its commits, and a line such as "4 files edited" that
  opens to the code it changed.

Click a heading to fold that section away, and again to bring it back. A
folded heading shows how many rows it's hiding. Threadbear remembers what
you've folded, between launches and for every thread: fold Sub-agents once
and it stays folded everywhere. A project's heading folds for that project.

Click a file and it opens in the panel, with Back to return to the list
(code and text open there ready to type in). A link opens in your browser,
unless you change Default in its right-click menu to open pages in the
panel. Choose Open in Panel for a single link. A new web preview has its
own sign-ins, which go away when you press Back to return to Highlights.
If you just installed the web runtime, previews work after Threadbear's
next update. Until then, use Open in browser.
A Tandem project opens in Tandem and an app launches, here and in a reply. Right-click any of them for more,
such as Reveal in Finder, or Remove to take it off the list. You can drag
files out of Highlights into other apps.

### Pull requests

A GitHub pull request link clicked in a reply,
or a row under Pull requests in Highlights, opens as a panel beside Highlights instead of your
browser, as does Open in Panel in its right-click menu (⌘-click still goes to
the browser). In the desktop app only, and it needs the `gh` command line
tool installed and signed in (`gh auth login`); it acts on GitHub as
whoever that is, or as the login the PR's project uses (see GitHub logins
below). A PR a reply names (`#72`) is a pill with its number and the
first words of its title. The tab at its front is green while it's open, grey as
a draft, purple once merged and red if closed, and it's what tells a PR from a
task with the same number. Click it to open the PR, or drag it into the message
box to talk about it. A PR link that's part of a sentence ("fixed in this one")
stays a link, with a small mark in the same colours before it, and drags too.
The iPhone app and the website draw the same pills, and a tap opens the PR on
GitHub. They ask the thread's Mac for its title and colour, so while that's
offline, and on a page you've shared, a pill has only its number.

The panel has the PR's title, who opened it and when, its branch with lines
added and removed, its status (approved, changes asked for, conflicts,
merged, closed) and its checks, naming any that failed. Below that are the
description, then Activity, and a box to comment on GitHub. Activity runs
down a line in time order, each entry with its author's GitHub picture. A
person's comment or review shows in full. A bot's is one line saying what
it's about: click it for the rest. A bot's run of the same kind (four
reviews in a row, say) is one row with how many, which opens to a line for
each. As on GitHub, a `<details>` block shows only
its summary until clicked, small print is small and an alert (`> [!NOTE]`)
has a coloured bar. Diff
shows every changed file, each folding open or shut, with the code coloured
and the changed words marked (as are the diffs in a thread's edits and
approval cards); Checks lists each
check with its time, and clicking one opens its log. Refresh and Open on
GitHub sit at the right end of the panel's bar.

A comment someone left on a line of code sits among the rest in time order,
with the file, the lines it's about, the replies under it, and Reply and
Resolve. Resolving it marks it resolved on GitHub and folds it to a line, which
you can open again (Unresolve is in there too). A bot's comment on code is a
line from the start, saying where it is and whether it's unresolved.

At the right of the Activity heading are Filter and Sort. Filter shows only
what people said, only what's new since you last looked, or only the comments
on code still unresolved, with how many there are of each. It goes when you
leave the PR, or press Show all. Sort is oldest or newest first, kept for every
PR. A line marks what's new since you last had the PR open, and a new reply on
an older line of code says New. Rest the pointer on a comment for Quote, a
reaction, and a menu with Copy link, Copy as Markdown, Start a thread about
this, Open on GitHub and, on your own, Edit. Select some of a comment's words
to quote or copy only those.

The comment box stays at the bottom of the panel, one line until you use it.
Reply on a line of code uses it too: it says which line you're replying on, and
the × there sends it as an ordinary comment instead. It takes GitHub's
Markdown, with buttons and shortcuts for the common marks (⌘B, ⌘I, ⌘E for code,
⌘K for a link), and Preview shows it as it will read. Drop, paste or pick
pictures and they're uploaded when you comment, which needs `gh` 2.99.0 or
newer (`brew upgrade gh`). They go with a comment, not with a review or a reply
on a line of code. ⌘↩ posts. A comment waits five seconds before it goes, with
Undo, and one you haven't posted is still there after a restart. If one comes
back while you're typing another for somewhere else (you pressed Undo, or
GitHub refused it), they're kept apart, and Put it in the box swaps them.

Draft reply writes a comment for you to edit. It never posts one. It answers
the comment you quoted, or the last one by someone else, and if you've typed
a few rough words it says those better. Where it needs something only you
know it leaves a [gap], and Comment asks before posting with one still in.
Undo draft puts your own words back. The switch beside it says what a draft
reads: the PR and the thread it's open beside, or the PR only. The thread is
private and the comment isn't, so read a draft before you post it. A thread
in a private folder is never read. To have drafts sound like you, say how
you write in `~/.threadbear/pr-reply.md`. A line in it that is only
`@path/to/file` brings that file in.

Review approves it or asks for changes, with what you typed in the comment
box. Merge merges it the way its menu's Default says (rebase, squash or a
merge commit, whichever the repo allows). A draft has Ready for review in
Merge's place: it marks the draft ready on GitHub, and Merge shows once the
PR is read again. Close without merging is at the
bottom. Every button spins until GitHub has answered, then the PR is read
again. Start a thread puts the PR in a new thread's message box in the same
folder (keeping the PR panel open beside it); Ask Claude to review starts a
thread there that reads the PR and says whether to merge it, without touching
it on GitHub.

Screenshots in a PR's description and comments show in place when they're
on GitHub (a file in the repo, or a picture dropped into a comment). A
picture from any other site is left out, so opening a PR can't tell that
site you looked.

PRs load ahead so they're usually ready when you click: when you rest the
pointer on a link, when you open a thread whose last few messages link to
PRs, and when a turn ends with one. A PR you've opened before shows
straight away as it was last time while it's read again, with its buttons
waiting until GitHub has answered. The app keeps the last 200 PRs it read
in its cache folder for this. Each PR you open sits as its own tab beside
Highlights and follows the thread you opened it from: it closes when you
switch to another thread and comes back when you return. Drag a PR panel
into another split or a window of its own and it stays open across threads
until you close it. To open pull request links like any other web link
instead, turn off Settings > Appearance > Panels > Open pull requests in the
pane.

### GitHub logins

With more than one account signed in to `gh` (`gh auth status` lists
them), `gh` uses the active one for everything. To have a project's threads
use another, name it for the project in runner.json in the data folder:

```json
"githubLogins": {
  "projects": { "p_4b413d77": "work-login" },
  "owners": { "Work-Org": "work-login" }
}
```

The project's id is in `read_project`'s answer (ask a thread). Then for
threads in that project, following workflow runs (Highlights' Runs and
`waitForRuns`), the done card's look for a pushed branch's PR, and PR auto-fix
run as that login. So does `gh` in the thread's own shell, from its next
start: the thread is told the login's name, and the `gh` Threadbear puts first
on its `PATH` reads that login's token from `gh` for each call, so the token
never sits in the thread's environment. The PR panel, the marks on PR links,
Highlights' Pull requests and a project's Pull requests list don't know which
thread asked, so they use the
login of a thread in such a project that has a PR or run in that repo, else
the repo owner's login under `owners`, else the active one. A thread in no
project with a login, or a login `gh` hasn't got, works as before. Changes to
runner.json count straight away; no restart.

### Pins

An agent can pin a file or link to Highlights, under Pinned, with its
`pin` tool and a short note on why you should look at it: a mockup it
made for you to check, a preview address, a pull request. It can also
open the pin in the panel beside the thread: straight away if you're
looking at that thread, or else when you next open it. Files it
writes and links it mentions show up by themselves, so pins are for the
few things that matter most. Each pin is one line; hover it for the note
and where it is. To have something pinned, ask the thread
("pin the mockup for me"). Pinned shows the five newest pins; the
others wait behind Show all, as in Links and Changes, and Show fewer
folds them away again. Pinning the same file or link again moves it to
the top, not into a second row.

A pull request pinned by its link alone shows the title it has on GitHub, with
its repo and number (`acme/app#84`) on hover. One pinned with a title keeps
that. A project's link to a pull request does the same: added without a title,
or as only "PR #84", it shows the pull request's own. Threadbear asks the `gh`
command you're signed into. Without it, or for a pull request you can't see,
the link keeps the name it has. Only pull requests are looked up: Threadbear
never opens a web page because an agent mentioned it.
