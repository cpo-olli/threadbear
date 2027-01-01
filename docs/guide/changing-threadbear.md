## Changing Threadbear itself
<!-- slug: changing-threadbear -->

<!-- picture: /clips/fork.mp4 alt: Ask a thread to change Threadbear itself, and it lands on your own copy -->

You can change Threadbear by asking a thread to. Start one in your
Threadbear folder (your fork, the copy setup ran from) and say what you'd
like different. If a setting or a plugin would do it, the agent uses that
rather than changing Threadbear's own code, so Mike's updates come in
cleanly later. A thread there gets its own copy of the code to work in, and when
the change is ready and its checks pass, the agent lands it on your `main`
branch. When several threads are ready together, their landings wait for
one another and can be checked together against the latest landed work.
The landing's progress message says when it is already being checked with
its group, with a rough estimate of the time left in that check or a note
that it is taking longer than usual.
If the group has landed and the command is still waiting for the landing
lock, the message says it has already landed.

If a check of several landings fails, the command that ran it shows the end
of its output straight away, then runs only what failed on each landing by
itself to find the one that broke it. That one is told at once and left out,
and the rest are checked again together. When that can't tell, it checks
smaller groups instead.
The agent can read any logs named there while those checks run, but must wait
for the command to finish before editing the worktree it's using.

The same goes for settings. The Settings window (⌘,) shows what's set and has
controls for only a few common things, and the ⓘ beside each section says
what it is. Click it to read it, or hover for a quick look. The bear with a
plus at the end of each section's heading (and Start a thread,
under the ⓘ's words) opens a new thread with the section named in its box,
so you can ask an agent to change it or explain it. Where a section has its
own page in this guide, the ⓘ also has Read docs. Most settings live in `runner.json` in Threadbear's data folder,
and an agent can change them or set up anything more involved, so ask one
first. If you edit it by hand and leave it broken (a trailing comma, say),
the runner won't start until it's fixed, and never writes over it: `tb logs`
names the file and what's wrong.

Settings has its sections grouped down a sidebar on the left, like System
Settings, with a Search box at the top (⌘F) that filters settings across every
section, and each pane scrolls when it's taller than the window. Drag the
window wider or taller for more room.

When something goes wrong, the app says so in an orange bar at the top of
the thread, and the runner's own warnings show there too (a message it
couldn't start, an update to `main` that failed). Investigate on that bar starts a thread in your Threadbear
folder with the error, when it came up, the thread you had open and
which versions you're on, and asks it to find the cause and fix it. The new
thread opens and the bar goes once it's made.

Updates then arrive by themselves. Within a few minutes of a change landing
on `main`, the runner builds it and switches over without cutting off any
thread that's partway through a turn, and the app builds its new version in
the background. The app swaps in the new version when you next quit it, when
you choose Restart to Update in the Threadbear menu, or by itself when you've
left it alone for a few seconds. The window stays where it is
while it does: the new version opens the same thread underneath and takes
over, so you shouldn't see it go.

Automatic updates wait for busy terminals. If you choose **Restart to Update**
while a program is running or a command is still at the prompt, Threadbear
lists the affected terminals and their folders. Select a terminal to cancel
the restart and check it. **Stop and Restart** ends the terminal sessions
and discards any unfinished commands. Agent threads keep running.
On Windows, every open shell counts as busy.

Whatever's typed in a message box and not sent is kept through a quit or a
restart, and so are your own answers in a card's Something else boxes, so
neither holds the new version back: it swaps in and puts them back in their
boxes. A few things still hold it: a picture still being copied into a box,
an earlier message you're editing, a message still on its way, and words on
the new-thread page (its folder and account choices aren't kept). When something else typed does (a
title being renamed, say), the Updates panel names the box and the thread,
with a button that opens the thread. While a runner restart waits for threads to finish, a quiet line at
the top says how many it's waiting for, and hovering it names them. A message
you send while the runner is restarting waits under its bubble and goes once
the new one is up. If one can't be sent, its words go
back in that thread's box and a note above the thread says which thread,
until you dismiss it.

If the runner hits an unexpected error, it restarts itself the same way, so
you may see that restart line with no update behind it; busy threads finish
their turns first, as in an update. If that happens three times in ten
minutes it stops restarting for it and says so in the error bar, and carries
on until an hour goes by without another.

If the old runner is slow to answer during an update, the new one retries
before starting. If it still cannot connect, it leaves the old runner and its
active threads alone.

A runner update lets a job a thread left running in the background finish, for
up to about 4 hours after the thread's last turn. If one goes on longer it's
stopped, and the thread gets told and wakes by itself to check on it, so you'll
see it pick back up rather than go quiet. A card nobody answers holds a thread
on the old runner for 30 minutes; then it lapses, the thread moves to the new
runner, and its agent asks again there.

On Windows and Linux the desktop app doesn't update itself yet, only the
runner does. To get the newest app, run `./threadbear setup --app-only` in your
checkout (`node scripts\setup.mjs --app-only` on Windows). The app's
updates below are a Mac's.

The desktop app follows `main` too, from the
checkout you installed it from. Its build takes every core of a Mac for
minutes. It waits until the desktop app has had no changes for two minutes before
asking for a build (`updateQuietMinutes` in `runner.json` sets how long), so
several landings close together become one update. If every Mac on your
build list is busy, it waits its turn on the first one, ahead of any tests or
timings queued there, and builds as soon as what's running ends. While
changes keep landing, the update keeps waiting. A build already
running finishes before anything else uses that Mac.
It builds on another Mac you name for it (`updateBuildHosts`
in `runner.json`, a list of ssh hosts) and only the finished app comes
back. That Mac's build is what yours runs next, so name one you trust as
much as this one: a check host (`checkHosts`) only runs tests and never
builds the app by being one. With neither set it builds on this Mac in the
background. With check hosts set but no update build host it builds
nothing, and its Updates panel says to name one. With update build hosts
set but none answering, the panel says it's waiting for a Mac and it tries
again later. When that Mac is busy with other builds and tests, the panel
names it and says how long it's been busy, then, once the build has taken
its place in that Mac's queue, how many runs are ahead of it and how long
it's waited; once it starts, how long it's been building. A new version waiting to go in that a Mac off that list built
is thrown away. An app installed before 12 Nov 2026 built its updates on a
check host, so it can't update itself past then: install it again once
(`desktop/scripts/install-app.sh`, with `--build-on <host>` to build on a
Mac you choose). The new version goes in when you quit it, when you choose Restart to
Update in its app menu or Updates panel, or by itself once nothing would be lost
and nothing's open that a restart would close (a menu, a dialog, a drag, a
field you're typing in another of its windows, a Terminal shell running
something or with words at its prompt, a web panel you've used in the last
minute): straight away while you're in another app, and with it in front
once you haven't touched the Mac for five seconds, and not while Voice Type
is taking down what you say. Words in a message box or a card's answer
don't hold it: they come back in their boxes, with a card of several
questions on the one you were answering. What does
is the same as above, plus a schedule being edited or words in another box
that aren't saved yet (a project's goals, say). It opens again on the list and the thread you had, behind
the app you're in if that's where you were, with every thread you'd
scrolled up in where you left it rather than at its end. On a Mac its
window stays where it is: the new version opens the same thread underneath
and takes over.

The Updates icon on the left-hand rail shows what's on its way for the app,
the runner and the Claude Code and Codex tools. While the app's next
version (or a runner release) is building, a short arc goes round the
icon; once the app's next version is ready to restart into, the icon turns
green. A grey dot means something else is in progress and will sort itself
out, and a coloured dot means it needs you. Right-click it for a quick
Restart to Update. Threads waiting for the app to restart onto what they
landed are listed in the panel's App section, each saying whether its fix
is in the version that's building, in the one that's ready, or still to
come in the next build; click one to open it.

If the app's build of a new version fails, it isn't tried again by itself
until another change to the desktop app lands on `main`, so the icon gets the coloured dot and
the panel says what went wrong (the line in the build's output that says
why, like `cargo: command not found`). Try Again builds it again straight
away, turning while it builds, and Show the Log opens the whole build log.
Right-clicking the icon offers Try Again too.

A few parts of the runner (the program that keeps it going, and the small
Threadbear Runner app macOS names in its privacy prompts) don't come with
its updates. When one of them is behind, the runner updates it by itself,
in the background. That stops nothing: the new ones are put in place and
take over the next time your Mac restarts or you log in again, and until
then the Updates panel says they're waiting for that. If it doesn't work,
the panel says why, with Try again and the log. A failed one isn't tried
again by itself until a newer version comes along.

Threadbear also clears its own stale build caches automatically so a full
disk doesn't break saves, checks or runner updates. Every hour it removes
git-ignored Cargo build folders (such as `desktop/target`) from spare and
kept-archived worktrees, and from open threads idle for two days, plus
week-old update, check and non-App-Store iOS build caches. When free space
drops below 10 GiB (checked every ten minutes and before each runner update
build), it clears non-busy build caches (including open worktrees idle for
two hours) until 20 GiB is free. Anything with an active build lock, a live
process inside it or a write in the last 30 minutes is skipped, and main
checkouts, borrowed worktrees and your own files are never touched.

If the disk fills up anyway, Threadbear saves in 64 MB it keeps aside for
that (the `spare-room` folder in its data folder), so what your agents say
and do is still kept, and warns you that the disk is full. When that
runs out too, what an agent says next can't be saved and you get an error
saying so. The room is set aside again, within minutes, once more than 1 GB is free.
Pictures and single saves over 4 MB aren't covered, nor is a data folder
you've moved.

### Mike's updates

Your copy is a fork of Mike's, and it doesn't change unless you say so.
About once a day Mike publishes a release. Your runner checks for new ones
every few hours, and only trusts a release signed with the key setup saved
and already on Mike's main (not one signed on a side branch). Mike can
replace that key through a signed release: a new key counts a week after a
release signed with the old one names it, and a key he revokes stops
counting at once. When there's one your copy doesn't have, the Updates icon
gets a coloured dot, and its From Mike section shows what's new: the
biggest changes as cards from the [What's new page](https://threadbear.mikecann.app/changelog),
each with its picture or clip (hover one for what it does, click it to see
it on the page), how many things were added, changed and fixed, with See
all for the whole page, and how many important fixes there are (hover for
which). A release the page doesn't have yet, or any release when the page
can't be reached, is listed in plain words instead, and older releases
without notes show their commit subjects. Bring Them In starts a thread that works out how Mike's
changes merge with your own, without checking anything out, tells you what
they bring and how it would settle any clashes, and asks. Nothing from the
release runs until you say go: then it merges, runs the checks and lands. Let's Discuss starts one that
talks the release through first, what's in it and what it means for your
own changes, and changes nothing until you say. From a thread, `tb updates`
says the same, and `tb updates check` looks again now.
Once your app and runner are running the update, a small invitation offers
a tour of what's new. View shows the public highlights the update thread confirmed were new to
your copy. If it couldn’t confirm any, there's no invitation. If you
updated before Mike's pictures were out, a short background thread checks which
ones your copy kept once they are, and the invitation comes then. With threads
set to ask first, that thread may ask you to approve a step.
Use the arrow keys to move between highlights and Escape to close the tour.
You can dismiss the invitation and replay the tour later from Updates.

Once a release is in, the thread offers to send Mike a short check-up: which
release came in, how far behind you were, and how often Threadbear's own errors
came up, and how long your landing checks took, with anything of yours only
counted. You see the whole draft first,
and it goes as a comment on a public Discussion on Mike's repo, under your
GitHub login, only if you say Send. Never ask turns it off
(`"releases": { "checkup": false }` in `runner.json`).

You don't have to remember to look. Every 5 days, if Mike has a release
your copy doesn't have, Threadbear starts that thread for you: it reaches
your inbox with what's new and one question, whether to go ahead, and runs
nothing from the release before you answer. There's only ever one; if you leave it open,
a newer release goes into the same thread. A release Mike marks important
(a security or data fix) starts one straight away. Change how often, or
turn it off, in Settings (⌘,) > General > Updates from Mike.

The runner starts at login and can open an update thread even
after you quit the app. To stop the runner altogether, follow the
[Mac uninstall guide](https://github.com/mikecann/threadbear/blob/main/docs/uninstall-mac.md)
or [the steps for Windows and Linux](https://github.com/mikecann/threadbear/blob/main/INSTALL.md#taking-it-off-again-on-windows-or-linux).
You can keep your threads and working folders.

### Moving off the old Mac app

`./threadbear setup` installs the desktop app (`~/Applications/Threadbear.app`).
This part is for a Mac that still has the old Mac app, the one built in
Swift.

Until 11 December 2026 the desktop app was called Threadbear GPUI, as the
old app had the plain name. It renames itself to Threadbear the next time
it restarts for an update or is opened, and if the old app is still in
`~/Applications` it moves that to the Trash first, where you can put it
back from. While the old app is running it waits, and keeps its old name
until a later restart.

The desktop app replaced it: it looks and works the same and runs on
Windows and Linux too. The old app's code left the repo on 2 December 2026,
so a copy still on it keeps its installed app, but that app no longer
updates. To move across, run `./threadbear setup` in your checkout. It
builds the desktop app from your checkout's `main`
(`desktop/scripts/switch-from-swift.sh`, at background priority), which
takes 20 to 40 minutes the first time and fetches the exact Rust the repo
pins (docs/on-your-mac.md says what that puts where). It needs about 5 GB
free the first time, 4 after, and says so before it starts if there isn't
that much. If your `runner.json` has check hosts, it builds on a Mac named
in `updateBuildHosts` instead, as its updates do. Then it makes the desktop
app the one `threadbear://` links open, and opens it.

The first time the desktop app opens on a Mac that had the old one, it
brings across what the old app remembers: the zoom, folded sections, the
Inbox's order, the appearance, the panel layout, where the window was, the
ding, Ask before quitting, the activity log switch, what a click on a link
does, how files and folders show, and anything typed in a message box and
not sent. It only fills in what it hasn't got of its own, does it once, and
a note at the top says what came across. It also brings across whether
you finished the old app's tour, which of its pages have shown you their
intro, and whether you hid Finish setting up, so you only get the tour there
if you never finished it.

If your copy had changes of your own to the old Mac app (commits to `app/`
or `dock/` that Mike's copy doesn't have, from before it was deleted), they can't come across by
themselves: the new app is different code, so each has to be rebuilt in it.
The first time the new app connects, Threadbear looks for them, and if there
are any it starts one thread that tells you in plain words what you changed
and asks whether to rebuild them. It changes nothing until you say yes, then
rebuilds each one in `desktop/` and shows you the new app before and after.
Whatever's still to do is in the Updates panel under Not in the new app
yet: Port this starts a thread for that one change, and Dismiss leaves it
out. You can still dismiss a change after starting a port. The thread stays
open. A change leaves the list once a commit that rebuilds it says so with a
`Ports: <commit>` line at the end of its message (the threads add one), or
once you dismiss it. A change you made in both apps at once (its commit
changed `desktop/` too) is already in the new app, so it isn't listed. In
a copy with no changes of its own there's nothing
to see.

### Light and dark, accent, spacing and font

Settings (⌘,) > Appearance is how Threadbear looks, for Threadbear
alone. Each change shows straight away and stays picked the next time the
app opens.

- **Light or dark**: three pictures. Same as the Mac (Same as Windows on
  Windows) follows the system's own setting: System Settings > Appearance,
  or Settings > Personalization > Colors > Choose your mode on Windows.
- **Background**: the window and sidebar background for the look currently
  showing (Light and Dark each remember their own colour, so Same as the Mac
  switches between them). Pick the system default, one of four presets
  (Pure black, Midnight, Warm dark and Forest in Dark; Pure white, Paper,
  Mist and Blush in Light), or **+** to pick any custom hex colour. Colours
  whose text contrast falls below 4.5:1 are refused so text stays readable.
- **Accent**: the colour of buttons, ticks, the outline of a card that
  needs you and the tint behind your own messages. The first dot is the
  Mac's accent (blue elsewhere); the next eight are bear colours (Fur, Honey,
  Berry, Rose, Plum, Sky, Moss and Slate), from Wayne Sutton's fork; the
  last dot (**+**) picks any custom hex colour (kept per device). Text on
  accent fills switches automatically between white and near-black for
  contrast, and a line warns if the accent is under 3:1 against the active
  background.
- **Spacing**: Roomy, or Compact for shorter sidebar rows and less room
  around each of your messages, so more fits.
- **Text size**: Smaller, Normal or Larger, the same as View > Zoom
  (⌘= and ⌘-), which goes further either way.
- **Font**: Allo (the default, [a free font](https://allo.joshpuckett.me)
  that comes with the app), System, Serif, Monospaced or
  [OpenDyslexic 3](https://opendyslexic.org) (also built in) for everything
  but code, which keeps its own.

On Mac, Increase Contrast in System Settings > Accessibility > Display
also strengthens text and borders. It is read at launch and when you return
to Threadbear.

### A ding when a thread is done

To hear when a thread finishes, turn on Play a sound when a thread
finishes in Settings (⌘,) > Notifications. It's off until you
do. A soft ding then plays whenever a thread on this Mac stops working:
its reply is done, it's waiting for your answer, or it hit an error. It
plays wherever you are, in Threadbear or another app, and stays quiet for
a thread you stopped yourself. Several threads finishing at once make one
ding. Pick Chime, Bell or Droplet (each plays as you pick it), set the
volume, and press Play to hear it again.

### The activity log

Turn on Keep an activity log in Settings (⌘,) > Advanced and the app notes
down what you do in it, so the agents working on Threadbear can see how you
really use it: what you click, which threads and pages you open, the menu
items and shortcuts you use, the tooltips you stop to read, and when you
send a message or answer a prompt. It never notes what you type or the
words of a message, only which button, row or item it was, by its tooltip
or its name in the menu (so clicking a thread's row puts that thread's
title in it). An agent reads it with `tb activity`, or
`tb activity --summary` for what's used most.

It's off until you turn it on. It's kept in the `activity` folder of
Threadbear's data folder, a file a day, and each file is deleted after 30
days. Threadbear never sends it anywhere, though once an agent has read
some of it, that's part of its thread like anything else it reads. The new
desktop app keeps the same log in the same files,
with its own switch in its Settings, and marks its lines as its own.

### Keeping the Mac awake

While any thread is working, and for three minutes after, your Mac won't
go to sleep on its own, so a long turn, or one you started from your
phone, isn't cut off halfway. The same goes while Threadbear builds an
update for itself. The screen still dims and locks as usual.
It stops below 15% battery when you're not plugged in, and closing the
lid on battery still puts the Mac to sleep. It's on unless you turn off
Keep the Mac awake while threads work in Settings (⌘,) > General > Sleep.
