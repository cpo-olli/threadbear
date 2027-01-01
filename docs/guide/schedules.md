## Schedules
<!-- slug: schedules -->

<!-- picture: /docs-img/schedules.webp alt: The Scheduled view: what runs next, what's paused, and what's done -->

A schedule sends a message at a set time, once or over and over: to a
thread, or to a new thread each time (a morning summary, say). Make one in
the Scheduled view (⌘2), or ask an agent ("look at this again every weekday
at 9"). To send what's in the message box later, click the small arrow in
the bottom right of Send or right-click Send. **Send tonight at 9 pm…**
(until 9 pm), **Send
tomorrow at 9 am…** and **Send when tokens reset…** each open the schedule
editor on Once with that time filled in, ready to check and save, and
**Schedule…** opens it for any other time or a repeat. When tokens reset is
a minute after the thread's login has room again (or, on a pool, the first
of its logins of that kind), or with room left, after the next reset of a
limit it has used. With old readings, or none saying when, it's greyed out.
To hide the arrow, turn off Settings > Appearance > Message box > Show
the corner arrow on Send. Right-clicking Send still opens the same menu.
A schedule sends only words, so pictures in the box stay there.

For one quicker reply, open the Send menu on a local, idle
thread or a new one with a draft. If the model supports Fast, **Send fast
once** sends immediately and applies only to that reply. Claude uses paid
credits and Codex uses more of your allowance. Return sends as usual.

The Scheduled view lists them under Active, Paused and Done, with
when each runs next. One that starts a new thread each time keeps the
pool the composer was on when you made it, so each run starts on
whichever of that pool's logins it would pick then. Its model and effort
start as the composer's too. To change them, click the schedule and open
**Settings**. **Model** opens the same picker as the message box, with
its pools, logins, models and effort. In a pool with logins of several
kinds, each run starts on the kind you picked its model under. A schedule with a named pool and
model falls back to another model in that pool when the selected one runs
out of room, as any pool thread does. An agent can turn that off for a
schedule that must use its model. Tick **Star each new thread** in its
editor (or ask the agent setting it up) and each thread it starts lands in
Starred, above the Inbox, as a daily brief might. Click a heading to fold it away (Done starts folded); a
folded one shows how many are under it. Its page
says what's coming up next with a few numbers: how many are on, due in the
next day, repeating, set by threads, paused, and how often they've run.

On desktop, click a schedule to open its **Run log**. It shows the last
100 attempts this runner saw, newest first. Filter by **Sent**,
**Skipped** or **Failed**. **Sent** means the message reached a thread,
which may still be working. Open it to see the result. **Details** shows
the time and the reason a message didn't go out. The log starts with the
latest known attempt and can miss runs on other machines while disconnected.
Use **Settings** to edit the schedule, or right-click its row and choose
**Edit**. **New schedule** still opens the editor directly.

With Convex sync on, schedules need a connection to your backend. If the
first connection fails after a restart, the runner tries again after a
second, then waits longer between attempts, up to a minute. Try saving
again once the connection is back.

A schedule's message brings an archived thread out of the archive while it
runs. If the run ends with nothing for you, the thread goes back into the
archive, so a watcher you've put away only lands in your inbox when it has
something you need to act on.

A reminder due while an agent is working waits until that turn ends. A
newer run from the same schedule replaces its older queued reminder, so
repeated check-ins don't pile up. Your messages and other threads' messages
can still reach the agent while the reminder waits.
Repeated Run now requests also replace a pending reminder from that schedule.
Runner notifications also wait behind your messages and other threads' messages.
If the agent answers a later message by archiving or hibernating the thread,
older queued reminders wait with it. They don't start another turn immediately.
New inputs arriving after the agent receives that later message still need handling.

Pausing, deleting or editing a schedule doesn't take back a reminder already
queued. Ordinary messages go ahead of reminders. Reminders carrying check
output are kept separately so new items found by a check aren't lost.

If an update leaves a thread on the old runner while a command finishes,
its scheduled messages can still start turns there. An old runner from before
this feature was added may have to finish moving the thread before its next
scheduled message arrives.

A schedule can have a check: a shell command that runs first, in its
folder, each time it's due. If the check prints nothing, that run is
skipped and no agent starts, so a schedule that looks for new Sentry
issues every five minutes only uses a login when there's something to look
at. What it prints is added to the message. If the check itself fails, the
run goes ahead with the error, so you hear about it. A check has a minute
to finish, or up to five if its schedule says so, for one that reads
something slow like Slack. What a check prints is kept until a run
carrying it has been sent, so a runner restart in between doesn't lose it.
A runner update keeps the check in its thread's folder; during handover,
it waits until that folder is known.
Ask a thread to "only run when there's something new" and it writes the
check. Run now skips it. It's bound to what it runs: if a script it
reaches changes, or you move the schedule to another folder, it doesn't
run until the same check is passed to the schedule again (ask a thread to
pass it), and the thread is told once. Changing a schedule's words, time or
folder in the app never approves its check.

If you run Threadbear on more than one Mac (or on a Linux server as well,
INSTALL.md section 6, or a Windows PC, section 7), a schedule that starts a new
thread can run on any of them: pick the Mac under Runs on. A new thread
can too: Runs on under the box lists the Macs, and its Folder lists that
Mac's folders, with Other… to type a full path there. It runs there
even while this one is asleep, in that Mac's folder (leave the folder
empty for its default). Its threads show on your phone and the website, and
threads made on another Mac show in your sidebar too, with that Mac's
icon in the row. Open one and this Mac reads it from your Convex backend
and sends what you do there (messages, approvals, Stop, archive) for that
Mac to pick up, the way your phone does, so there's no network link between
the two Macs to set up. Pictures you paste into a message, or into a new
thread there, go with it (up to 6, 10 MB each), held in Convex only until
that Mac has fetched them. You see its messages, with the pictures pasted
into them, and a line for each tool it used; the tool output, diffs and
tools' pictures stay on that Mac for now, and a tool row says so. A pasted
picture shows a moment after its message, once that Mac has sent it up
(not at all with `"sync": { "pastedPictures": false }` there, or for one
over 10 MB). Editing a message, its highlights, buttons and panels, and
changing its login or model are done on that Mac. Agents see them the
same way: `list_threads` lists and searches them (each row says which Mac),
`read_thread` reads them, `send_message` messages them, and they can stop,
snooze or archive them. A Mac that's off shows
its threads but can't take a message until it's back. Its archived
threads are in your Archived list with the rest, to reopen or unarchive.
To add a Mac, give it a key of its own from this one: `tb runner
add <name> --ssh <that Mac>` writes it there, and its runner uses it from
its next restart. Set that Mac up with `./threadbear setup --existing`, which
leaves out the Convex login and deploy key (either could do anything to your
backend) and ends by telling you to run that command, with that Mac's
`<user>@<name>.local`. It needs Remote Login on there (System Settings >
General > Sharing; setup says if it's off), and ssh from this Mac that asks
nothing: trust its host key once by hand (setup says how to check its
fingerprint) and `ssh-copy-id` it if it wants a password. If ssh fails,
`tb runner add` says which of those it was. `tb runner check` there says if
an older setup or an earlier `npx convex login` left a deploy key or Convex
login behind. Revoke and remove them, then rotate the main key unless that
Mac has only just joined, never had the main key and has run no threads yet.
Adding a Mac is trusting it: it gets your global rules and memory notes as it
starts, and with Thread search on there its agents can search and read every
thread your other computers send. To keep your rules and notes from it, run
`tb runner memory <runnerId> off` on your first Mac before you start it (`tb
runner add` prints it with the id). Its key can change only its own Mac's
threads and schedules: it can't pair a phone or put a schedule on another Mac,
and that Mac's app doesn't list the other Macs' threads. Only the first Mac's
key can. A new
thread from your phone starts on the first Mac in your order that's online.
If none is, it goes to your first Mac and waits for it, unless you pick
another Mac for it. Notifications from another
Mac's threads start with that Mac's name. After moving a Mac onto its own
key, `tb runner rotate-owner` on your first Mac changes the main key (it
won't while another runner it has seen lately is still on the main key:
it names each one with the `tb runner add` that gives it its own, or
`--lock-out` cuts it off on purpose), and
`tb runner audit` lists the phone tokens, schedules and messages the
old one could have made, to take out any you don't recognise.
An agent on one of those other Macs can still ask for a thread on this
one (to try something only your Mac can, say): a card in its thread shows
who's asking, the folder, its access and the whole brief, and Start it
starts it here, from this Mac. Answer it in the Mac app; the phone shows it
but can't start it. The agent can't see this Mac's folders, so a guess
like `/home/mike/x` or `/Users/mike/x` starts in `x` under your home here
if that's a folder; if no such folder is here, the card says so, and
Start it sends the request back for the agent to ask again with one that
is. The new thread is told which thread asked, and can
message it back. Agents on this Mac start threads on the other Macs
without asking, and each reply such a thread ends a turn with comes back
to the thread that started it as a message (the other Macs can't message
this one's threads themselves).
To start a thread on another Mac, pick it with the machine chip on the composer: the
folder, account and model are then that Mac's. New threads start on the
starred one: change it under Default in that chip's menu, or in
Settings > Runners, which also has a card for each of your runners, in your
order: drag one to change it. The
phone has the same order, and a new thread from it starts on the first
runner that's online in it. Adding or renaming a runner is done on its own machine,
so ask an agent to do it for you. Schedules need your
Convex backend: with no internet, they wait.

With the `cloudRunner` experiment on, several threads can share a private
machine in your own Fly account, the
[cloud runner](https://github.com/mikecann/threadbear/blob/main/docs/cloud-runner.md).
A message you send to that runner starts it even when your Mac is off.
It stops when the last thread finishes and the runner has been idle for
five minutes. An active schedule can keep it running. Fly charges about
2 cents an hour for a small one while it's awake and about US$1.50 a month
for its disk.

To set it up, start a new thread and pick Cloud under Runs on (it says "Set
up…" until it's ready). A window takes you through it, with the bear:

1. What it is says how Cloud differs from running threads on this Mac, and
   that all your Cloud threads share one machine.
2. Where it runs is Fly, the only provider for now, and how big a machine:
   small (2 CPUs, 2 GB), medium (4 CPUs, 4 GB, about 5 cents an hour) or
   large (8 CPUs, 8 GB, about 10 cents). To change the size later, delete
   Cloud and make another. For somewhere other than Fly, Request a provider
   opens a GitHub issue for you to post, and Have an agent add one opens a new
   thread in your copy of Threadbear, ready to send.
3. Connect Fly opens fly.io in your browser, to sign in or make an account.
4. Pick which of your Fly organizations pays. One with no card on file
   can't be picked.
5. Say whether Cloud may use this Mac's Claude logins. Without them, add a
   login for it in Settings > Runners.

Making the machine takes about 2 minutes. You can close the window and carry
on: Show setup, under the message box, opens it again. A message you send
meanwhile waits in its thread and goes by itself when Cloud's ready. New
threads go on starting where they did until Cloud is being made, so closing
the window before then changes nothing. After that a thread for Cloud
says "Starting on Cloud" for a moment, then opens there. Each thread there
gets its own copy of the folder's repo from GitHub (or wherever it's pushed to),
so threads don't get in each other's way, and work you haven't pushed stays on
your Mac. Archiving or deleting the thread removes its copy, unless it has
anything that isn't committed and pushed: then it stays, and the thread says why.
Its git history is kept for 14 days more, and the thread says where.
Bring an archived thread back and its copy is made again with your next
message, without files git ignores, such as installed dependencies.
A Claude thread there can have a small machine of its own instead, a Fly
Sprite. It sleeps while the thread is quiet, and goes 14 days after you archive or delete
the thread, by the same rule. Only that thread works in it. Full access there is full
inside its Sprite: anything it does to your other threads, or to a project it isn't in, asks
you first, even on Full access. Its own projects and their tasks it keeps up to date, but it
can't save to the memory vault. If its Claude login runs out, Cloud checks that for itself
and the thread moves to another. If the login turns out to be fine, the thread carries on,
and stops with a note if it happens again.
The first time it needs a private repo, a card on the thread's message box
shows a code: Copy code and open GitHub takes you to the page to type it on.
A Codex thread needs Cloud signed in to Codex, once for each ChatGPT account.
Its card has Sign in to Codex, which shows a code to type on ChatGPT's page,
and the thread starts by itself once you've approved it. If ChatGPT says
device code sign-in is off, ChatGPT security settings on the card opens where
to turn it on, then get a new code. If Cloud has another account's Codex, the
card says whose and you can use that instead. Cancel stops a sign-in. Gemini, Grok and OpenCode can't
run on Cloud, which the line under the message box says when you pick one.
Run on this Mac, on those cards and while a thread waits for the setup, starts
the thread here instead.

Archive, hibernate, star, rename or mark a Cloud thread as seen while Cloud is
asleep and it shows straight away, on your Mac, phone and the website. That
doesn't turn Cloud on: it catches up when it next wakes. When a hibernated
thread's time comes, Cloud turns on to bring it back, unless you've archived
it. Hibernating until something you describe does turn Cloud on, as it has to read it.

Cloud keeps itself up to date with your Mac's Threadbear, at most once a day
and only while it's asleep. That turns it on for a few minutes, which costs
less than a cent. A message sent in the middle of one waits for it. If an update
goes wrong it goes back to the version it had.

Cloud can give each of its Claude threads a small machine of its own, on Fly's
[Sprites](https://sprites.dev). It needs your say on fly.io once: a new Cloud
asks with the rest of its setup, and one you already have shows Allow… in
Settings > Runners. What you allow is a key that can only make, use and delete
machines named for this Cloud, for a year. The row warns you from a month before it
runs out. Renew… is the same one approval, at any time: use it too if you've
removed the key on fly.io. Each thread's machine costs from
about 3 cents an hour while its agent is thinking to about 50 cents flat out,
and next to nothing asleep. Without it, Cloud works as before, with all its
threads on one machine.

Sprites are only in Virginia, so a new Cloud that can use them is made
there. Move to Virginia… moves one that isn't, with its threads, logins and
repos: it waits until Cloud is asleep, takes about five minutes, and messages you
send meanwhile wait. If anything goes wrong Cloud goes back to where it was. If Fly
has no room for it there, Settings says so and offers the move again. Its old
disk is kept for 14 days (about 70 cents), and until then Move back… takes it back
to where it was, with what it's done since.

Cloud is one of your computers like the rest: it gets your rules and memory notes,
and with Thread search on there its agents can search your other computers'
threads. A Cloud you make after deleting one is a new computer, so switch off Get
this Mac's memory again if you had.

Settings > Runners says how Cloud is, who pays for it, where it is and which
Codex logins it has. Sign in to Codex there does so before any thread needs
it, and its models then show in the model picker of threads on Cloud.
Delete Cloud… there deletes the machine, everything on its disk and any
machines its threads have of their own, and says how many, so push
work you want to keep first. If Fly stops taking Threadbear's key, it names
the app to delete on fly.io yourself.

Each runner's card in Settings > Runners says whether it's online and for
how long, or when it was last heard from, the commit it runs, and the
threads running there, which open with a click. Click a runner's name to
see its CPU, memory and disk, what machine it is and how long that machine
has been up. A bar turns orange when CPU or memory is 90% used, or disk is
under 10 GB free. The figures come every 10 seconds while the details are
open and the window can be seen; a runner too old to send them says so. The
cards are in your order, the same as on the phone: drag one to change it.
(Until December 2026 the cards were a Runners panel, opened from a rack
icon at the bottom of the left-hand bar.)

Once your main Mac is connected to your backend, each other machine's card
also has Get this Mac's memory, under Memory in its details (see Memory,
under The librarian). It's on until you switch it off: a machine you add is
one you trust with your rules and memory notes. Off, it stops getting them and removes its
copy the next time it checks in: the files, the snapshots its threads were
reading and the memory vault's history there, keeping any file changed
there since. A machine on an older Threadbear removes it once it has
updated. `tb runner memory` on your main Mac lists each machine's switch, and
`tb runner memory <runnerId> off` sets one. The switch is your main Mac's
alone: a machine can't turn its own back on, and nor does giving it a new key
or removing it and adding it again. To keep them from a new machine, run that
command after `tb runner add` and before you start it there.

A thread can move to another of your machines whole: the same thread, with
its whole conversation, its pictures and Highlights, and the git work in
its own worktree (commits and uncommitted changes alike). Once you have more
than one machine, the machine a thread is on shows under its message box, by
name; click it and pick **Move to** a machine. You can also right-click the
thread (or use its **...** menu) and pick **Move to**, then the machine. Offline
ones are greyed. While it moves, the machine chip spins and its menu offers
**Cancel Move**. It waits for the turn it's on to end, and its message box
and any open card are locked until it lands or you cancel. A message sent
from your phone while it waits for that turn goes with it; once the thread
is packed, one sent from your phone fails with a note saying to send it
again when the move is done. It goes straight away, to the
folder and login that machine guesses. If it can't go, something won't
come (background jobs, changes in a checkout other threads share), or that
machine has no copy of the repo and would clone it (it says from where and
to where), a small window shows the folder and login with why; change
either and press Return to check again (pressing **Move** after a change
checks it too, and shows what it found), then press **Move**. The machine it
goes to picks the folder: its own copy of the repo, a new clone beside one
of its repos, or the same folder in its home, never anywhere else, and
never its home itself, a hidden folder or one tools load from, such as
`~/Library` or a `node_modules`, unless you type it in. A machine whose
Threadbear is from before moves were checked this way says so and takes no
move until it updates. If the
thread or where it would go changes between that look and the move, it
stays where it is and says so: move it again. The row says "Moving to" with a spinner, and the
message box stays locked, until the other machine has it (a moment after it
leaves the first), then the thread is listed under the other machine, in the same
place and still open, and its next message carries on in the same Claude
session there. If anything goes wrong before it lands, it stays where it
was: the bar at the top of the window says where it was going and why, and
the row says "Couldn't move" for a minute. Its schedules come
too, but not a schedule's shell check or the thread's "Always allow"
answers: set those again on the new machine. When you move a thread between
computers, Full access and Auto change to **Ask before edits**. Plan first
stays on until you approve the plan, then switches to Ask before edits.
You can change access again on the new computer. Agents can move threads
with `move_thread` and a `runner`, or with `tb move <thread> --to <machine>` (`--preview` to see where it would go).
Moves are started from your first Mac and need Threadbear's backend.
