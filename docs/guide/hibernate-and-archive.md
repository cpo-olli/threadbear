## Hibernate and archive
<!-- slug: hibernate-and-archive -->

<!-- picture: /docs-img/archive.webp alt: An archived thread, still there to read, search and pick up again -->

To put a thread away for a while, hibernate it: hover its row and press
the moon, or use the Thread menu or the ... menu. Pick when it should
come back: in an hour, this evening, tomorrow, next Monday, or a day on a calendar and a
time of your own. Pick a time on the calendar and the desktop app keeps
it in the Hibernate menu until it passes. You can wake several threads
together without opening the calendar again. If it matches a fixed
choice such as Tomorrow, 9 am, that choice appears only once.

A hibernating thread leaves the list, its agent stops, and it comes back marked unread
when the time comes. Its row says Woke up until you open it, and the
thread says how long it was away, beside a bear that's only just got up. Hibernating threads wait in the Hibernating section at
the foot of the list, soonest to wake first. Hibernate the thread you have
open and its page sinks into the moon on that heading as the next thread
comes in.

To have it back sooner if you clear everything else first, hover a time
in the menu and click the inbox icon at the end of its line: it comes back
then or when your Inbox empties, whichever is first. The Inbox has to stay
empty for 10 seconds, and starred threads don't count. Put away the last
thread in your Inbox this way and it waits for the Inbox to fill and empty
again, rather than coming straight back. With several waiting, the one put
away longest ago comes back first, and the next waits for the Inbox to
empty again. The icon is there for threads on the Mac you're using.

Or pick Wake when… and say it in your own words: "tomorrow morning",
"Friday 9am", "at the weekend", "in a few weeks", "next time I talk about
woodworking". Plain times are worked out locally right away, even with no
model room left; topics and fuzzy phrases go to the model (the row says
Thinking… for a few seconds) and the thread says what it settled on. A
topic waits for you to bring it up: when the librarian sees you talking
about it in another thread, it wakes this one and says where. Give it a
limit as well ("or Saturday at the latest") and, if you haven't brought it
up by then, it comes back saying so. Waiting on a person works too ("until
Sam replies about the fence, or Friday"): with the
[Email watcher](email-watcher.md) on, their email or message wakes it, and
Friday is only the latest it waits (a week if you give no limit and none
fits). An agent that ends a turn waiting on someone hibernates its thread
the same way, and at the latest time it checks for itself. A thread in a
private folder isn't listened out for at all, so it comes back at the limit,
or in a week.

A thread waiting on a person ends in a card that says so: "Waiting for Sam
to say what the fence costs", with what wakes it and the latest it waits.
Edit changes the words and Wake now brings it back. If nothing is watching
for the reply (the email watcher is off, or the thread is in a private
folder), the card says that too. In the list its row says the same, with
"by Fri" where the time goes. When Sam writes, the card gives way to what
they said, with the app it came from and a link to it, the thread moves to
the Inbox saying "Sam replied", and its agent gets on with it. If it's the
wrong message, press "Not it, keep waiting" under it: the agent stops and
the thread goes back to waiting for the same thing. A Codex thread shows
the message, but its agent doesn't start on it until you write. The phone
and the website show the message and its link the same way; "Not it, keep
waiting" is only on the Mac.

Whenever a thread is hibernated, woken, archived or brought back, a grey
line in it says who did it (you, an agent or Threadbear), when, and why
if there's more to say: "Hibernated by you on Tue 24 Nov, 3:32 pm, until
Wed 25 Nov, 9:00 am." A thread that's done with a check-in booked moves
under Hibernating by itself, with no snooze, and its line says so and
names the check-in; it goes back to the Inbox, saying so, if the check-in
is deleted or paused. A thread Quiet inbox archived says so, with the
model's reason, and hovering the line says what Quiet inbox is; one brought
back because Quiet inbox shouldn't have hidden it says that, and whether you
or an agent brought it back. These lines never fold into the turn's work
above them. The phone app shows them too, and so does another Mac.

When a thread is done, archive it: press ⌘E, hover its row and press the
box, or swipe the row left with two fingers on the trackpad (right with
natural scrolling off), or drag it left with the mouse, and let go once the
space behind it turns blue (a quick flick works too). However it's archived (⌘E, a button, or an agent
or your phone doing it), its row slides off the same way. Archive the
thread you have open and its page drops into the Archived heading as the
next thread comes in. If it was the last one in the Inbox (archived or
hibernated), confetti pops from the empty Inbox. When you archive one, a note saying so floats at
the top of the thread panel for a few seconds (longer while the pointer's
on it): Undo puts the thread back, and a click anywhere else on it opens
the thread. Hibernating a thread that was awake shows the same note, saying
Hibernated, and its Undo wakes it. Its x, or a sideways two-finger swipe on it, puts the note
away early. In the desktop app on a Mac, ⌘Z brings back the last thread you
archived or hibernated, then the one before, up to seven, even after the note has
gone. It works outside a text box or in an empty message box; while
there's typing in the box to undo (words, or ones you've just cleared),
⌘Z undoes that first. The Archived section at the foot of the list has
them, most recently archived first, with the older ones behind Show more
(the search at the top finds any of them). Unarchive, or the same swipe
there, puts one back.
To get rid of one for good, hover it there and click the trash, or
right-click it and choose Delete…; after you confirm, it goes to the
runner's trash folder, with no Undo in the app. Another Mac's thread can
only be deleted on that Mac, so there the trash is greyed out and its tip
names the Mac.

To rename a thread, click its title in the panel's bar, or choose Rename
from its ... menu or by right-clicking its row: that asks for the new name
in a small box and leaves you on whatever you were reading. Return saves
and Escape cancels; the new name shows straight away.

**Regenerate title**, under Rename in the same menus, has a small model
write a new title from the thread's first and latest messages, which takes
a few seconds. It replaces a title you typed too, and then counts as yours,
so nothing else renames the thread. It's only there for threads on this
computer.

A thread another thread's agent started archives itself when it finishes
with nothing left for you: nothing asked, no follow-ups suggested, nothing
uncommitted, unlanded or unmerged, no background job running and no
check-in booked. If threads it started itself are still going, it waits for
them first. A note in the thread says why it went, and it shows as archived
under "Threads it started" in the Highlights of the thread that started it.
It stays in the inbox if you've written in it, starred it or brought it back
out of the archive, and so does one that failed or was stopped. So does one
you asked for as its own thread, rather than as part of the work that
started it: the reply is often what you wanted to read. Threads you
started, and ones a tool or a schedule started, don't archive this way,
unless you turn on Settings > Notifications > Quiet inbox (`"quietInbox": true`
in `runner.json`, off by default).

Any thread, yours too, can archive itself when another thread messages it
that its work is done or handled there and it has nothing left for you: the
thread that fixed what a Sentry thread was asking about tells it so, and it
goes. Not over a reply to your own message you haven't read yet: that one
stays in the inbox, with a note saying why.

With Quiet inbox on, one of your own threads that finishes with nothing for
you is archived too when a strong model (Opus, or Codex when your pool's
Claude logins are out of room) judges you didn't need to read the reply, with
a note in the thread giving its reason. One that asked you something is judged
the same way once you've settled everything it asked in another thread. Not one with anything left
open, a design review waiting for you, a pinned preview or visuals made in the
turn (diagrams, HTML previews, generated or embedded images), one you've starred, one you had open
as it finished, one holding an earlier reply to your last message you haven't read yet
(say another lab's review woke it after it answered you), one you've brought back out of the archive before, one you
asked for as its own thread, or a reminder you set yourself (a thread an X
bookmark started). Right-click an archived thread and pick Should Have Shown
Me (or run `tb unarchive <id> --wrong-hide`) to bring it straight back to your
inbox and record that Quiet inbox got that one wrong. Its decisions,
corrections and revives (when you write to an archived or hibernating thread)
are written to `inbox-guess.jsonl` in the runner's data folder.

Back and Forward (⌘[ and ⌘], in the Go menu, or the ‹ and › beside the share
icon at the top right of a thread) step through the threads and
pages you've had open, as a browser does. Hover either arrow to see which
thread it goes to. A mouse's side buttons do the same,
and so does a trackpad swipe, as in Safari: with natural scrolling right for
Back and left for Forward, and the other way round without it. A card in the
middle of the window says which thread or page you'll land on, and fills the
way your fingers go, turning blue once letting go will go. With nowhere to go
that way, it says so. A swipe that starts mostly up or down is a scroll, so a long thread still
scrolls. It follows Swipe between pages in System Settings > Trackpad (two or
three fingers). Over a thread's row a swipe left still archives it, and over a
wide table that still has room to scroll that way, the swipe scrolls the table
first. A thread
you start takes the place of the new-thread screen, so Back from it goes to
wherever you were before you pressed New thread.

Hibernating or archiving a thread that's partway through a turn stops
that turn. It also stops any background jobs that thread's agent left running,
including shell jobs waiting their turn in a queue. From the row's hover buttons,
Threadbear asks first. A scheduled message can bring the agent back later,
but it does not keep those jobs alive. To let a job finish, leave its thread
awake; the agent can end its reply while the job carries on. A Claude agent that
only needs to wait for something (a merge, CI, another thread) is stopped
from doing it with a background job, and uses a scheduled check instead,
so its thread can still hibernate. Codex threads aren't checked for this.

You can also ask a thread to do it to itself ("hibernate this until
Thursday", "archive this when you're done"). It finishes its reply first,
then goes, with a note in the thread saying when it'll be back. A time
works, or words like "until the phone arrives", read the same way as Wake
when…. When the words are something to happen ("until the new
release ships"), the librarian wakes it once another thread shows
it has, not just when it's talked about (a second, stronger model checks
that thread's messages against the wait first, so an unrelated thread
can't wake it), and the thread gets a turn to
check for itself: if it hasn't really happened, it goes back to sleep.
While it checks it isn't marked unread and nothing notifies you or your
phone, so a wrong guess passes unnoticed. It comes to your inbox, unread,
only if it doesn't go back to sleep: the thing has happened and it has
carried on, or its agent needs you.
Such a wait often has a latest time too ("or Sunday 9:30 am at the
latest"). When that comes with no sign of the thing, the thread doesn't
land in your inbox: it gets the same turn to check, says in a line what's
still missing and sleeps again, for at least twice as long as last time (a
week at most). After three of those checks in a row without a word from
you, the next latest time brings it to your inbox with a note saying what
it's waiting for, how long it has waited and that it's yours to decide:
chase it, give up, or tell it to keep waiting. Its agent is told why it
woke, so you can ask it. It won't put itself away while it's waiting on you. A thread
whose next step waits on other threads hibernates by itself until they
finish, then wakes with what they said and carries on; its row says
Waiting on and which. If it was given more access while it slept, and
one of them has less, it wakes for you instead, with a note, and what
they said isn't passed on until you send a message. It can also say what it's waiting for a thread to
do ("until it reports the I/O saving"), and then the librarian reads
what that thread says from then on (not what it said before) after each
of its turns, and wakes it once it has. On the
iPhone and the website a hibernating row starts "Until …" when it waits
for more than a time. A thread can also hibernate until the runner
updates to a new release (a restart on the same one leaves it asleep).
One that has landed a change to the app and is waiting to check it
hibernates by itself when it's done for now, and wakes once the app has
restarted onto a build with the change. One waiting on a job that will message it does the
same until the message comes. Either way it has a time it comes back
anyway, a day unless it says otherwise.
