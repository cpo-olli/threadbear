## Threads
<!-- slug: threads -->

<!-- picture: /clips/inbox.mp4 alt: Your threads down the left, the one you picked in the middle, and its Highlights on the right -->

A thread is one conversation with an agent, working in one folder on your
Mac. You say what you want done, the agent does it (reading files, running
commands, making changes) and replies. You can have as many threads going as
you like, and each one remembers its whole conversation, so you can come
back to it days later and carry on.

### The list

The threads view has four sections. Inbox holds the threads for you, with
the ones that need you at the top. The number in brackets beside Inbox
matches the count on the Threads icon in the left-hand rail. Starred
threads sit under Starred and don't count towards that total. Each icon
in that rail has its name under it. In a window too short for all of them,
the names go and the icons stay, with their names in their tooltips.
Right-click an icon in the rail to choose when it shows: **Always Show**,
**Only When It Needs Me** (while its blue dot or star is lit, for the
icons that have one) or **Hide**. Right-click the rail itself, or Threads
or Settings (which always show), or choose **Edit Left Bar…**, to set them
all at once and bring a hidden one back. A hidden page still opens from
its shortcut or ⌘K, and its icon shows while it's open.
To give the whole rail's room to your threads, turn on **Settings >
Appearance > Hide the left bar until hover**: it's out of sight until you
move the pointer to the window's left edge, below the title bar, and goes
again when you move off it. You can't see its counts and dots while it's
hidden.
The arrows at the end of the Inbox heading
sort it newest first or oldest first instead, which is handy for working
through a long inbox from the bottom up. With Tasks on, **Priority first**
goes by the task linked to each thread: urgent, overdue or due today first,
then high, then due in the next three days, then medium. Threads with a
low-priority task or none keep the Needs you first order below them. A
subtask with no priority or due date of its own takes its parent's. A thread
whose task has a priority or due date shows it as a small pill at the start
of its second line (priority bars or a red **!**, the task's number, and the
day it's due, amber today and red when late); click it to open the task.
Right-click a thread for **Priority** to change its task's (a heading per
task when it has several), or **Track as Task…** on one with no task, which
opens New task with the thread's title, linked to it when you save. Whatever the order, a thread that's
stopped mid-turn on a card for you (a password, a question, a permission)
stays at the top, as the card closes if nobody answers it. The icon left
of the arrows groups the Inbox by project, folder or machine (machine once
you have more than one): each group sits where its first thread would, so
the group with the most urgent thread still leads. Groups start folded,
with a blue dot on one holding a thread that needs you; click one to open
it, or shift-click (or ⌘- or ⌥-click) to open or fold them all. A thread in two projects goes under its first. Threads in no
project go last, unless one of them needs you. ⌥⌘↓ (Go > Next Inbox Thread)
opens the thread below the open one in the Inbox, or the Inbox's first if
the open one is somewhere else; past the last one, a note says you're
caught up. ⌥⇧⌘↓ (Go > Next Thread That Needs You) goes to the next thread
waiting on your answer instead, in Starred or the Inbox, and back to the top
after the last; it sends nothing, and a note says when no other thread is
waiting. Once you've clicked the list, the up and down arrows move through
the threads, and Esc in the Scheduled, Projects or Librarian view goes back
to the Inbox. The list scrolls to keep the open thread's row in sight,
whether you got there by the arrows, ⌥⌘↓ or a thread named in a reply. When your threads pass 100, and each thousand after (archived ones
count), a note says so once, the next time you're at the app, with a burst of confetti. Running holds threads whose agent is
working now, and one you've just sent a message to: while your message
still has its spinner (a busy Mac can take a while to pick it up), the
thread has already left the Inbox. If the message can't go, it comes back. A thread that
asks you something keeps its place in the inbox, wake-up or not, and so does
one that has left a job running while it waits for you (a preview server
you need, a job watching for you to do the step): a small grey
arc turning by its time says the job is still going, and hovering it says what it is. Sub-agents are
different: while they're working the thread stays in Running, even if it has
asked you something, as what they find can change what it asks. It comes to
the inbox when they're done, and you can still open it and answer early.
The same goes for a job the thread is itself waiting on, like a landing or a
build: the agent is asked which kind its job is when it has a question for
you with one still running, and if the job has to finish first, the thread
stays in Running until it has.
Hibernating and Archived, at the foot, hold the threads that are put away
(see [Hibernate and archive](hibernate-and-archive.md)). They start folded,
showing only how many; click a heading to open or fold it. A thread whose agent
is waiting on its own work stays under Running too, with a grey spinner and
what it's waiting for: on other threads to finish (a fix it needs, a review of
its change), for something it's watching for while its commits aren't on
main yet ("Waiting to land"), for your app to restart onto what it landed, or
for something else it started, such as an upload or a render ("Waiting for the
YouTube upload"). Its card says that rather than Done, as the job isn't over
until it is, and for an upload or a render how often it's checked. A thread
waiting on someone else, such as a PR review, is under Hibernating. Hibernating also
has the threads that have booked a message to themselves for later (an
agent saying "I'll check again in 20 minutes") and have nothing for you
until then. Each row says when it wakes, soonest first. When the time comes
one of these runs again, and lands in the inbox when it's done.

Your runner decides which of these a thread is in, so the Mac, the iPhone,
Android and the website all sort it the same way, and so does another Mac
looking at this one's threads. A thread still asking you something counts in
the badge until you've done it, whether or not you've read it. One whose login
has run out of usage stays in the inbox and counts too, as you may want to move
it to another login; it carries on by itself when the limit resets.

To keep a thread at the very top, star it: hover its row and press the star,
or use its right-click or ... menu. Starred threads sit in a Starred section
at the top by default (above Inbox), whatever they're doing,
hibernating ones too, in the order you starred them, so they don't jump around.
Archiving one moves it to Archived; bring it back and it's starred again.
You can drag any section heading up or down to rearrange the sidebar's
sections; open sections fold while you drag and reopen in the new order when
you drop, and Threadbear remembers your order. To leave a section out of the
list altogether, right-click the list's background or any section heading and
untick it; a heading's menu starts with **Hide** and its name. The number by
each section is how much it holds, and **Show All Sections** brings
them all back. A plugin can add a section of its own, below Running until you
move it ([Plugins](plugins.md)). Search still finds threads in a hidden section, the number on
the Threads icon still counts a hidden Inbox, and Show Hibernating or Show
Archived in the Go menu brings that one back until you fold it. While scrolling through a long
section, its heading pins to the top of the list (click it to fold the section
and snap back to the top, or press the up arrow on the right to scroll to the
top without folding), alongside a fading overlay scrollbar; clicking the
Threads icon in the left rail while already on Threads also jumps back to the
top, and at the top it folds the list away. Folding Archived resets its list back to the newest 20 rows.

With Tasks on, the Inbox can list tasks too, above its threads.
On desktop, right-click the list, open **Tasks in the Inbox** and tick the views whose
open tasks you want there, or right-click a view in Tasks and choose **Show in
Inbox**. None are ticked to begin with. A task in several of those views is
listed once, and one that a thread in the Inbox is already working on isn't
listed again when it's that thread's most pressing task: that thread's row
shows the task's number and due date instead. The most pressing
come first, past the first few there's a line to show the rest, and they
count in the Inbox's number. Click a task to open it beside the thread, click
its circle to mark it done, or right-click it for its menu.

The iPhone and Android apps and the website list the same tasks in their
Inboxes, from the views you ticked on desktop. On a phone, tap one to open it, tap
its circle or swipe it left to mark it done, or hold it for its menu. On the
website, click one to open it on the Tasks page, or its circle to mark it done.

The search box at the top, beside the New thread button, looks through
every thread, the put-away ones too. Type part of a title, or of a thread's
last reply, and each section shows only the threads that match, with folded
ones opened. It also matches a few search words the librarian gives each
thread, so "dentist" finds a thread called "Wisdom tooth meeting location".
The x clears it.

On the iPhone, Android and the website the search box also finds threads by a
word in any message, yours or the agent's, and by an agent's one-line tool
calls (not what the tools printed). It takes whole words, or the start of the
last one. Threads that match by name come first, and there's always room for
ten more found only by a message. On the website those are at the end, under
**Inside threads**, archived ones too: each has up to two lines of what was
said, who said it and when, with your words marked, and a click opens the thread
at that message. Offline, Android and the website search the
threads they have loaded and say older messages weren't searched.

The iPhone has **Inside threads** too, and says the same offline. Tap one and
the thread opens at that message, with a bar beside it and your words marked.
In a long thread it says "Finding the message" while the older part loads. After
about 600 messages it stops and says "This is further back", and **Keep
looking** goes back through as many again. Scrolling, tapping, typing or closing
that note stops it. New messages don't move you unless the end of the thread is
on screen: **Go to latest** takes you there.

Android has **Inside threads** as well, and opens a thread at the message in the
same way. It looks back through about 2,000 messages before it stops, and
**Load older** goes on from there.

On the Mac, with the [Thread search](experiments.md) experiment on, the search
also looks inside this computer's threads. Under the threads that match by
name, **Inside threads** lists those where your words were said, archived ones
too: when it was said, who said it (you, the agent or a tool) and the line
itself, your words marked. It starts from three letters. Click one, or press
Return for the first, and the thread opens at that message with a bar beside
it; the up and down arrows go through the rows. In a long thread it says
"Finding the message" while the older part loads, and if that's a lot it stops
and asks whether to keep looking. **Go to latest** takes you back to the end.
When a search runs out of time it says there may be more, and when the messages
couldn't be searched and no name matches, it says that. The ⌘P box looks at
names only.

With the same experiment on, agents can search every word of this computer's
threads, tool output included, with `search_threads`, and open what they find
with `read_thread`. Ask one "find the thread where we fixed the land queue" and
it looks there. Text is scrubbed of secrets first, and threads in a folder
marked private are left out. With Convex connected, turning it on yourself also
sends that text to your own Convex, tool output included, so your other
computers can be searched too: secrets are masked, which can miss one, and
private folders stay out. Each computer has its own: turn it off there and that
computer stops sending, and what it sent is in no search. An update never starts
sending. If `tb status` on a computer says its threads aren't sent, turn it off
and on again there. On the main Mac
agents search all
your computers, asleep or not, and the answer names each one that wasn't
searched (`tb runner archive` lists them). On your other computers they do too,
once you turn Thread search on there: it's the one switch, for sending that
computer's threads and for searching the rest. A thread started by an email or
another tool doesn't get `search_threads`.

### What a row tells you

Each row has the thread's title, with its project under it (or its folder,
when it's in none). Hover that line to see the last thing you said to it
(for a thread you didn't start, who started it and why).
The tile before the title shows the project too. Your phone's list shows the
same line. A title in bold needs you or has a reply you haven't read.

A thread you didn't start has a small mark before its project: a ladybug
or other tool symbol for a tool such as Sentry, a clock for a schedule, a
pawprint for another thread's agent, books for the librarian. Hover the line
to see who started it and why.

Before the title, in the gap at the left:

- **A blue dot**: the thread has finished and is waiting on you, with a
  reply you haven't read yet. It stays near the top of the inbox.
- **A tick**: the thread has finished and said there's nothing needed
  from you. It shows until you open the thread, so you can see at a
  glance what got done while you were away.

At the right of the row:

- **Working**, with a spinner and a timer: the agent is busy. In the
  Running section the spinner and timer are enough, so the word is left
  off.
- A grey spinner with something like "2 sub-agents": the turn has ended
  but helpers or jobs it started are still going.
- A small dot with "In line 57m", "Working 9m" or "Gone quiet 34m": the turn
  has ended, and that's what the job it left running is doing. In line (grey)
  means waiting for its turn on a shared build machine or to land. Working
  (blue) means it's writing output or using the computer. Gone quiet (amber)
  means neither for half an hour, so it may have hung. With several jobs it
  counts them, "6 working 20m", with the longest one's time. Hover it to see
  each job. When Threadbear can't tell, it says "1 job".
- The blue dot, with an approval card at the end of the thread and no
  grey line: a sub-agent is waiting on your answer. It waits as long as it
  takes, whatever the agent does in the meantime, and carries on when you
  answer. Stop closes the card and stops that sub-agent.
- A time: the thread is idle, or the blue dot on the left says it's
  waiting on you. After a while Threadbear stops an idle
  thread's agent to save memory, and your next message starts it again
  where it left off.
- **Failed**: the last turn ended with an error. Read the thread to see why,
  and send a message to try again.
- **Waiting for connection** (on the Mac and the iPhone): its turn failed
  because your internet, or its provider's API, went.
  It carries on by itself once the connection is back, so there's no need
  to tell it to continue. A thread cut off mid-turn because the Mac or
  Threadbear restarted carries on by itself too, once it's back up.
  Threadbear asks the agent to check what already happened before trying
  again. If it can't tell whether an action went through and a duplicate
  could matter, it should ask you first.
- **Stopped**: the runner restarted while the thread was busy.
- **Waiting for room**, with a time (on the Mac and the iPhone): every login it could use has hit its
  limit (see [Accounts, pools and Usage](accounts.md)). It carries on by
  itself when one has room again. A box at the top of the message field
  says so, with Continue now, which opens the model picker on the login
  with the most room, and Carry on by itself (Yes or No) to have it wait
  for you instead.

Your messages from the phone app have a small phone beside the words or
pictures. Hover or click it to see where the message came from.

### Reading a reply

When an agent finishes a piece of work, its reply is the message it
writes at the end: what it did and what it found. While it's being
written, each new piece fades in as it arrives. Everything it did to
get there, its notes, thinking, commands and edits, is one line above the
reply, "Worked for 2m 13s": click it to open it. Pictures it made stay
out, as they're often the answer. When the agent carries on by itself
after that (to check its change once the app restarts, say), the
follow-up joins the same line, so there's still one reply to read. When
it picks up again because a sub-agent or a background job finished, a
pill with a clock between its messages says how long it waited and what
finished ("6 min later · Mine the repo finished"), or what Threadbear told
it when its own message started the turn ("5 min later · Codex answered");
on the desktop, click it to see everything that finished.
The iPhone and Android apps and the website draw the same line. When
it needs something from you, a card under the reply asks, and each answer
says what happens if you pick it. If you'd rather have a few short
bullets in place of the agent's message, ask a thread to turn off One
reply (`"oneReply": false` in runner.json). A link with ↑ after it goes
to the step it's about: click
it and the work opens there, with that step lit up. A link to another
thread opens that thread.

A message from a schedule or from another thread's agent shows as one
line on the desktop, the iPhone, the Android app and the website: the schedule's name or the sending thread, then what
the schedule's check found (its words, not the raw fields after them) or the message's first sentence. On the desktop a
schedule's line is a pill with a calendar, like Threadbear's own notes (an agent can
give its message a subject, which then comes first). Click the line
to read the whole message, and click its top line to fold it again. The
message a thread starts with stays open, since it says what the thread is
for.

What Threadbear did to a thread between replies (put it to sleep, woke it,
archived it, moved it to another login or folder) shows as a small pill on a line across the thread: an icon in that kind's colour, a
few words and the time, in amber when something went wrong. Click it and
the line opens into a box with the whole sentence, what it names (when,
who asked, which login) and buttons for what you can do about it now, such
as Wake now while the thread is still asleep or Should've shown me while
Quiet inbox still has it archived. The iPhone and Android apps and the
website draw the same pills and boxes, except that on the phones a pill
that opens leaves its time out, to fit more words, and shows it in the box. On the website a box has Wake now,
Should've shown me, Show schedules (on a schedule's note or message) and Open
Usage (on a login's note) too, and on the iPhone and Android Wake now and
Should've shown me. They show only the notes that sync (a login or folder move, a saved message,
putting a thread to sleep, waking or archiving it), and a thread on an
older runner shows its notes as plain pills with the sentence.

To find something said earlier, press ⌘F (Ctrl-F on Windows and Linux): a
find bar comes up over the thread and counts the
matches as you type. Return or ⌘G goes to the next one and Shift-Return or
⇧⌘G to the one before, going round at either end; Escape or Done closes it.
It finds words in the work too, so a match in a command's output, a
thought or a folded message opens that line, and the "Worked for" line it's folded into, and
folds them again when you move on. Matches in a reply are marked in its
words, and a bar beside the row says which one you're on. It searches the
part of the thread that's loaded: going back past the first match loads
the earlier part. With a file showing in the pane and clicked into, ⌘F
finds in the file instead.

An agent can draw a diagram or a small page in its reply: a ```` ```mermaid ````
block shows as the diagram (drawn with [Pele](https://pele.run/), in
Threadbear's colours, light or dark), and an ```` ```html ```` block as the
page. On the desktop app the box's controls stay out of the way until the
pointer is over it: then a small toolbar appears over its top-right corner
with the language, and the zoom pill and resize handle show. Its Diagram / Source
switch (Preview / Source for a page) flips it to the code, the copy button
copies the code, the horizontal arrows widen the box past the reading column
(or fit it back), and the diagonal arrows open it full size in a window of its
own. Inside the box, drag to pan, pinch or ⌘-scroll (or use the floating zoom
pill) to zoom, click to scroll a tall page with the trackpad, and drag the
bottom handle to resize its height (dragging taller also widens it past the
reading column; double-click the handle to reset). A diagram that can't be
drawn says why above its code. A page is only shown,
never run: its scripts are off, it can't reach the internet or your files,
and it can't open anything, so only its own styles, SVG and `data:`
pictures appear. Your phone draws up to four rich blocks per message; further blocks show their source. The phone captures each preview into a static image and releases its browser within three seconds, with at most two drawing at once. Embedded raster pictures pass the phone’s size and frame checks and become still thumbnails; embedded fonts use the system font. The arrows open a preview full screen. The new desktop app draws
them with Chromium, which it downloads the first time one needs it: the box
asks "Show this diagram? It needs the web runtime, a 141 MB download, once."
with Install web runtime and Not now, and shows the code until then (or
after Not now, until the app restarts). Settings > Advanced > Web runtime
says where it's got to and installs it too. If Chromium doesn't start, a
web panel and that row say why, with Try again, or Restart Threadbear when
only a new run of the app can try again (Chromium starts once per run);
the window and what you've typed stay. Its own log is `web-runtime.log` in
the `web-runtime` folder of Threadbear's data folder.

For something that moves or that you can turn around (a 3D model, an
animation, a small simulation), an agent can show a **live page**: one
self-contained HTML file it puts in its reply like a picture,
`![Garden lights](/path/garden.html)`. On the Mac the reply shows a compact
bar with its title and filename; clicking it opens (or focuses) the page in
the side pane beside the thread, where you can widen it and open or share a
web copy. On the iPhone the thread shows it as a card with Run (it goes up
the way pictures in replies do, at most 10 MB; the Android app and the
website don't run them yet). It stays sealed off: it can't reach the internet
or read any file but its own. On the Mac, clicking a web link in it shows the
whole address and asks before opening it; on the iPhone links in it
don't open (use **Open on web**). On the Mac its
scripts run only once the web runtime is inside the app, where macOS seals
Chromium off from your files too: the app puts it there at its next update
after you install the runtime, and until then the side pane says so. A page
an agent only pins stays on the Mac.

The installed Mac runner checks the web runtime's CEF pin daily while a
runtime is installed. Updates and
`tb status` warn if it is two weeks behind stable, or the check has failed
for three days, when an agent can update it. While it's only waiting on
cef-rs, the Rust bindings Threadbear needs for the newer CEF, that's a quiet
line in the Updates panel, with nothing flagged. Bringing in a Threadbear update carries a newer pin when
one is available. When an update moves the pin, the app downloads the new
build by itself if you'd installed the runtime before, rather than ask
again. Chromium's sandbox is on once the
runtime is inside the app's own bundle, which the app's updates do, but its
browser process isn't sandboxed, so keep these updates current.

Text an agent writes for you to send somewhere else (a Slack message, an
email) comes in a ```` ```slack ````, ```` ```email ```` or
```` ```draft ```` block. It shows in a box the way it'll go out: every
line where the agent put it (the rest of a reply joins single lines up,
as Markdown does), and a Slack draft's `*bold*`, `_italic_`, `~strike~`
and `<url|label>` links drawn as Slack draws them. Copy, at the box's
top right, puts it on the clipboard with its links and bold, so it
pastes into Slack or Mail as it looks. The phone and the website show it
the same way.

To change a draft before the agent sends it for you, press Edit beside
Copy, change the words and press Done (or ⌘Return). The box says
"edited" and shows your version, and Undo puts the agent's back. Your
version goes on the end of your next message to that thread (an answer
on its card counts, from the thread or a project page), with a line
asking the agent to use your words, so picking "Post and close" posts
what you wrote. Until then a chip over the message box says so ("Your
edited email · 2 lines changed"): View shows the draft in its reply,
and × puts the agent's back, as Undo does. Once sent, your message
shows the same chip under your words in place of that line, and Show
opens the draft you sent; the website and the phone show it that way
too. The change is kept on your Mac, in the desktop app.

A reply that needs nothing from you ends with a Done card at the bottom
of the transcript, with an Archive button to put the thread away. Like a
Needs you card, it scrolls naturally with the transcript so follow-ups
and loose ends don't crowd the reply above it; once it scrolls out of
view, a slim sticky bar appears over the message box with a Jump ↓ button
and Archive (and any follow-ups you've ticked show as chips over the box
so nothing goes unseen). While a
job or sub-agent it started is still going in the background, the card
says Still running instead, with no Archive, and turns into Done when the
work is over. When something it talked about is
still worth doing (a piece it didn't get to, a check that's due), the
card lists them under "Or carry on". Click any of them to tick them
(click again to untick), add anything you like in the message box, and
send: the ticked ones go to the agent together, with your words. When
the follow-ups are mutually exclusive directions rather than independent
steps, the card shows them under "Or pick one" with radio buttons (and
a Recommended badge if the agent recommends one) so clicking one picks
just that direction. Each follow-up has a faint ⋯ at its right (always
there on a phone) with the rest of what you can do with it: **Add to my
next message** (the same as clicking the row), **Start it in a new
thread**, **Save as a task**, and **Ask what this means**. Start it in a
new thread hands that follow-up to a fresh thread of its own, in the same
folder (a fresh worktree, if the repo uses them), login, model and
projects, with a line pointing back at this thread so the agent can read
it for context. You stay where you are, so you can start two or three,
and this thread gets a note for each. Click or tap the note to open the new one, on any Mac, the phone or the website. The follow-up itself says "Started in a new thread" from then on, and that opens it too. Asking again for the same follow-up opens the thread it already started. Not sure what one means?
Ask what this means toggles the same way as ticking, so you can ask about
several, tick others, and send them all together. A PR, thread or task a follow-up
names is a chip in its words, as in your own messages: click the chip to
open it (a PR opens beside the thread), and the row stays as it was.

Before you archive, the Done card says what's still open, so you don't
have to ask the agent first. Threadbear checks it itself: commits on the
thread's worktree branch that aren't on main, files in its worktree that
aren't committed (or, for a thread with no worktree of its own, files it
changed that aren't committed and commits it made that aren't pushed),
work it pushed that isn't on main yet (naming the PR when one is open on
GitHub, as a chip that opens it), threads it started that are still working or waiting for you,
and a background job it's still running (archiving would stop it). The
agent adds the things only it knows, like a reply it's waiting on from
someone. They're listed under "Still open": a thread opens from its line,
and Land is the chip above the message box. A check-in it booked shows
under "Coming back", as the thread comes back by itself when it runs.
Once the check is back, a line under Done says where things stand. With
nothing left it reads "Nothing left to follow up. You can archive this
thread." and Archive is filled in. With something open it says how many
things, and the button reads Archive anyway. With only a task of yours
left to tick, it says so, as archiving leaves that task open. Before the check is back, the
card shows Done with no line, so no line means it hasn't checked yet. The
website shows the same line. The phone doesn't yet. It checks
again when you open the thread, after an action like Land, and when a
thread it started finishes. The phone's and the website's Done cards
show the same list, and so does this Mac for a thread on another Mac.

When
the reply does need you, a Needs you card sits at the bottom of the
transcript, outlined, listing what to do; the same list is near the top of the
thread's [Highlights](highlights.md), with a box to tick off beside each
one. Its heading says what's wanted ("Decisions needed" when every ask
has answers to pick). When there are several asks and they'd take a lot
of room, the card shows one at a time, with ‹ 1 of 3 › by the heading;
picking an answer moves on to the next ask still waiting for one. The card
scrolls naturally with the transcript so you have the full screen to read
the reply above it; once it scrolls out of view, a slim sticky bar appears
over the message box with a Jump ↓ button to take you back down (and any
answers you've already picked show as chips over the box so nothing goes
unseen). Once you reply, the card goes.

Each answer on a Needs you card has its own row. The line underneath
explains what happens if you pick it. Older cards may have only the answer.
Click a row to tick it. Your picks go with your next message. To answer an ask in your own
words, click Something else under it and write in the box that opens
there. You can paste or drop screenshots in that box too, or use its
picture button, and each goes in where the cursor is as a chip, as in
the composer. Each ask can have a box of its own. Return in a box takes
you on to the next ask that hasn't got an answer yet (a box left empty
doesn't count as one; Shift-Return adds a line), and once they all have one it sends the lot as one message, with
anything you wrote in the message box at the end. Return in an empty
message box does the same with your picks. To send with some left
unanswered, press ⌘Return.

If the agent finishes another turn before you've sent what you wrote, your words
stay. When the new card asks the same thing, even as "Still open: ..." or
with other answers to pick, they're in that ask's box. Any whose question
has gone move to the message box, each on its own line after what you'd
typed there. One that would start the message with ! or / gets its question
on the line above, so it isn't run as a command. Your words stay too if you
send something else while that other turn is still running, and go once
you've replied to the card, here or on your phone. An answer you only ticked isn't kept, so tick it again if it's
still right.

You can answer with the number keys too. While the message box is empty and
the card's on screen, each answer shows its number: press it to pick that
answer, or 0 for Something else, then Return to send. With several asks the
numbers are on the one that's next. Once there's something in the box,
numbers type as usual.

When an ask is about pictures the agent put up to compare, its button can
open the review pane straight from the card.

A reply can have buttons partway through it, beside the line they're
about, so you can set jobs off as you read without typing: one starts a
new thread with a brief the agent wrote ("Fill in the form"), another
sends a message to a thread that's already going, and a third opens a
web panel from another folder's plugin beside the thread (the Daily brief's
"Go through comments" opens the YouTube panel), as often as you like. Hover over a button to
see the brief and where it runs. Nothing happens until you press it, and
it only runs once: after that it turns green and opens the thread it
started. The agent hears which you pressed with your next
message, so a go ahead in your reply doesn't set the same job off twice. It works the same on your phone and the website, except a panel button, which only works on the Mac. A thread
without Full access can't make a button that does more than it could
itself, and that's checked again when you press it.

On the iPhone and the Android app, tap Reviews in the thread's top bar, or a
review link in a reply. You see one option at a time, as in the Mac's pane: its
pictures one under the other, with the agent's marks drawn on them and its notes
underneath. Swipe sideways, or tap a small picture along the bottom, for the next
option, and tap a picture to see it full screen and zoom in. Tap the ring on a
small picture to pick that option, write a reply if you like, then Send. A star
is the agent's pick. Reference options are there to compare and can't be picked.
The pen at the top hides the agent's marks, and then tapping a note shows just its
own. When the thread runs on a Mac, an HTML option's still is the page once its
scripts have run and its fades have finished. Videos and sounds play in place, up
to 10 MB each. On iPhone, a delivered HTML option has **Interact**: it opens full
screen in the sealed offline view, with **Stop** at the top. Android keeps HTML
static. Bigger media shows its still, so open it on the Mac.

The mark button at the top puts a circle, a highlight or a pin on a picture and
its number in your reply, as on the Mac. The thread's Mac has to be on to load
the review and take the answer, and it sends the stills, videos, sounds and
single HTML files only once you open the review, so they can take a moment to
turn up. Pictures pasted into an answer on the Mac stay with it, though the phone
doesn't show them, and so do marks made on the Mac: yours from the phone are added
to them, up to 20 in all. Reviews need your backend on API 86 or newer; marks,
videos and sounds need API 106 or newer. If the review changes on the Mac while
you're answering, your answer stays in the sheet while it reloads, ready for you
to check and send again.

The website has the same pane over the whole window: click Reviews in the thread's
header, a review link in a reply, or the card's button. In a wide window it's laid
out as on the Mac, and in a narrow one as on the phone. ← and → go between
options, and ⌘Return sends. Your answer stays while the review is closed, until
you reload the page.

In the thread, a review's card shows the agent's lead and each option's
small picture and name. Click one to open the review pane on that
option, or the card's button to start at the beginning. Reviews from threads on
other runners (API 131+) load and answer in the same pane through Convex.

On the desktop, a review opens in the pane beside the thread, which widens to
fit a page and restores the widths when you send a reply or close it. You see
one option at a time: its pictures, pages, clips and sounds one under the other,
with the agent's notes under each. On macOS 14+, HTML pages run live (sealed
offline); one that freezes the review, or keeps the Mac's processor or memory
busy, is stopped within a few seconds and shows its picture with a line saying
why. Clips play in place and sounds have a play bar; once you've clicked in
the pane, Space plays or pauses the clip or sound you're on. Pinch or
⌘-scroll a picture to zoom in on it, drag or scroll with two fingers to move
around it once it's zoomed, and double-click for actual size and back; once
you've clicked it, ⌘=, ⌘- and ⌘0 zoom it too. A live page zooms the same way,
but while it's zoomed a click doesn't reach it: pinch back out, double-click or
press ⌘0, and you can use the page again. Another option starts fitted. On Windows and
Linux, pictures, marks and notes render natively in the pane and clips, sounds
and pages open in their own apps. A note with a small coloured ring points at
part of the picture, circled there in the same colour; the pen on the pane's bar
hides those marks, and then one shows only while you point at its note. Along
the bottom is a small picture of every option, with a star and Recommended on
the agent's pick: click one to see it, and tick the ones you want. Ticks show as
chips over the message box, each with × to take it back, and your next message
(or Return with nothing typed) sends them as the review's answer with whatever
you wrote or pasted. Another chip names the option you're looking at, the
picture, and how far into a clip: your next message tells the agent, so it knows
which one you mean, and × leaves it out. A message sent with nothing ticked is
an ordinary message, as before.

An agent can also ask several visual questions in one review. On desktop, a review with two questions or more has an answer
tray along the bottom of the pane (one with a single question shows as an
ordinary review), with a row for each question: the question and its answer so far on the left, then a
small picture of each of its options. Click a picture to look at that option
above; click the ring on its corner to pick it (a new pick replaces the old
one for that question). The **⋯** at the end of a row offers **None of these**,
which tells the agent none of them work, and **Decide later**, which keeps that
question for a new review while you send the rest (both for local reviews).
Once you've clicked a picture, ← and → move between that question's options
and Return picks the one on show. Under the rows, write a note for the agent
if you like; **Send** says how many questions are left and sends every answer
and the note together once each has a pick, None or Decide later. The thread's
own message box stays an ordinary one: a message sent there leaves the review
waiting, and says your picks so far rather than the option on show. On the phone,
and on the website in a narrow window, you go through the questions one at a time:
the numbers along the bottom go between them, with a tick on the ones you've
answered, and the **⋯** beside them has None of these and Decide later (both need
your backend on API 189 or newer).

Short tables in replies stay aligned with the prose and as wide as their words
need. Wide tables, wide Mermaid diagrams, and wide or expanded HTML pages grow
symmetrically past the reading column when the window has room, and wide tables
scroll sideways inside the reply on narrower panes (with a visible horizontal
scrollbar, edge fades, two-finger trackpad swipes, Shift-scroll, and dragging
with the middle mouse button held) so words don't snap mid-word. List items
have space between their lines.

Inside a thread, rest the pointer on a link for a moment, in a reply or on a
Needs you card's buttons, to see where it goes: a picture of the file, or
the page's address. On a Mac a local PDF shows its first page and a video
its first frame. A PDF over 16 MB or a file that can't be previewed keeps
its file symbol. Click it to open it (the middle mouse button works
too). A file the side pane can draw opens there: Markdown, text, a page, a
picture, a PDF, a video or sound file on a Mac, data and logs (JSON, YAML, TOML, CSV, `.log`) and code
(TypeScript, Python, Rust, shell scripts and the rest), data and code
coloured. Anything else opens in its own app, and ⌘-click opens any file
there. A path with lines after it, in a link or in a reply's code
(`server.ts:12` or `server.ts:121-125`), opens with those lines tinted,
marked beside their numbers and scrolled to. If an agent already has that page
open in Chrome through [BrowserBear](https://github.com/mikecann/browserbear)
(say, a sign-in page it wants you to use), the click brings the agent's tab
into your Chrome window rather than opening a second one. When Chrome is
your browser, you have BrowserBear, and Chrome has more than one window
open, a web link's right-click menu has **Open in Chrome**. It lists every
window by its profile's name, with the icons of the tabs open in it, so the
page opens as a new tab in the one you pick. The windows stay in the same
order whichever you used last. A link to a file
without its whole path (`shorts-plan/candidates.md`) is looked for from the
thread's folder, as a path in a reply's code is. On the phone and the web,
links to files on the Mac only say so. A link that isn't a web page (one
that would open Slack, System Settings or another app) asks before it opens,
naming the app, on the Mac and the phone, and so does a file that isn't a
plain document (a `.command`, an app, a kind Threadbear can't place).
For a kind it can't place, the question names the app it opens in and
offers to always open that kind there ("Always open .tandem in Tandem"),
so your own apps' files stop asking. To take that back, remove the entry
from `trustedOpeners` in `desktop-links.json` in the data folder and restart the app.
Another Mac's program never opens here, and its replies never show
pictures from this Mac: a picture in one comes from that Mac, through your
Convex backend. If it couldn't be got, its place says so, and a click tries
again.

On a Mac, selected words offer Look Up, Translate, Services and, where the
Mac supports it, Writing Tools. The app menu's Services uses the selection
in the focused text box, or the selected words in a reply. Passwords and
one-time codes stay out of these menus. A Service can replace an unchanged
selection in a text box, and Undo restores it. Replies, picture selections,
multiple cursors and an active input-method composition are copy-only.
Control-Command-D looks up selected words. Writing Tools opens the Mac's
native commands, including Show Writing Tools, Proofread and Rewrite.

On Windows, file links and their hover cards only read local drives. A UNC
share, mapped network drive or device path is refused, including through a
local symbolic link or junction. A local link to another local file works.
WSL's `\\wsl$` and `\\wsl.localhost` paths count as shares too. Files on
ordinary disk and CD/DVD volumes work; third-party virtual drives such as
VeraCrypt and RAM disks are refused until the app can verify them. An open
Terminal shell holds off an automatic update restart on Windows: the app
cannot yet tell whether PowerShell is waiting or running a command. On
Windows, for now, a plugin's buttons run when you click them, but its checks
after a turn wait as a button, and a panel filled by a command stays empty.
A repo's worktree teardown doesn't run either, even once you've trusted it.
A new worktree's setup is run by the thread's agent instead, as its first
step and with the access the thread has, so on Ask before edits you approve
it like any other command. A folder's Claude Code hooks and the settings
that run commands stay off too. Setup and hooks says so beside each one it
affects, and a new worktree's thread says who runs its setup, or why it
didn't run. A schedule's check doesn't run in a repo's folder either.

The Browser panel, the globe on a thread's right-hand rail, lists the pages a
thread's agents have open through [BrowserBear](https://github.com/mikecann/browserbear):
in the agents' own browser ([Helium](https://helium.computer), which runs with
no window) or in one of your Chrome profiles. Each page has a still of how it
looks and what the agent is doing in it. One with a window also has Show window,
which brings it to the front. The panel doesn't draw the live page or take
clicks for it: you use the page in its own window. `browserbear agent-window on`
gives the agents' browser real windows, which open behind yours without taking
the focus.
An address typed at the top opens a new page in the agents' browser.

When the agent needs you to do something in a page (sign in, approve, pay),
handoff brings that page's window to the front. For a page in the agents'
browser, when that has windows, it also opens this thread's Browser panel, with the page first in the
list, marked with an amber dot, and a Done button, even if the panel was closed; your selected thread
stays yours. The agent waits for Done or for the page to settle after your step.
Normal browsing by the agent doesn't open the panel.

A file or folder link clicked in a reply or Highlights opens as a normal panel
tabbed beside Highlights (with its controls, Reveal and Open buttons in the
panel bar), rather than replacing Highlights. Un-moved file and folder panels
follow their thread: they close when you switch threads and come back when you
return or relaunch, while dragging one into another split or a window of its
own keeps it open across threads.

A link to a folder opens a folder panel that works like a Finder
window (a link to an app, such as `/Applications/Bearmail.app`, launches it instead). Double-click a folder to go in, or a file to open it in its own tab.
Press the space bar to open the picked file in the pane, or use the path along the bottom
to go up. Its back and forward arrows take you back to where you were and on again, and
after going up, the folders you came from stay in faint grey after the one you're in, to
click to go back down. ⌘↑ goes up too, and ⌘⇧.
shows hidden files. The button in the bar, or Show as in the right-click menu, swaps the list for
icons, with thumbnails of pictures, and the list sorts by whichever column
you click. Right-click the empty space under the list to open the folder in
Finder or copy its path. It works for folders on your other Macs too, though only this
Mac's pictures have thumbnails.

When a reply names a file or folder that isn't on this Mac, clicking it looks on your
other computers. If one has it, the folder opens with that computer's name on its tab
("YouTube on bruce"). A file there opens its folder with the file picked, as its
contents stay on that computer. If none has it, the thread says where it looked.

A file open in the pane has the same path along its bottom, ending with the file's
folder. Click a folder in it and the tab shows that folder with the file picked, and the
file in faint grey at the end of the path; the back arrow takes you back to the file. If
that folder already has a tab, it comes to the front instead.

On a Mac, Office and iWork documents in the pane show a read-only Quick Look
thumbnail. Videos and sound files (WAV, MP3, M4A, AIFF, CAF, FLAC, AAC) have
playback controls, and PDFs can be read and scrolled.
The thumbnail cannot follow links or run document actions. Open the document
in its own app to work on it. Files from another Mac stay on that machine.
Documents over 256 MB can be opened in their own app instead.

Files, the folder on a thread's right-hand rail, opens the thread's own
folder that way, without a link to it. Click it again to close it.

Code and plain text in the side pane open ready to type in, with line
numbers down the side; the check mark in its bar puts the file away to
read, and the pencil brings it back. Nothing is written until you type.
Lines a link named lose their tint as soon as you do. What you type is saved a moment after you stop, and ⌘S saves it straight
away. If the file changes on disk while you have unsaved edits (an agent
rewrote it), nothing is written over: a bar asks whether to take the
file's version or keep yours.

A `.patch` or `.diff` file opens in Unified. Each file shows how many
lines were added and removed. Click its name to fold it or open it again.
The two columns of numbers refer to the old and new files. ⌘F searches
the changes and their surrounding lines, even in folded files. Pick Raw
in the tab bar to see the patch itself or edit a local copy. Editing
the patch doesn't apply it. A link to a specific patch line opens in Raw.
Large patches (400,000 bytes or more, or over 20,000 lines) and patches
Threadbear can't read as changes open as text.

A Markdown file opens drawn, as a page to read: headings, lists, tables,
code and pictures, with the lines kept to a comfortable width. In place
of the pencil, a menu in its bar switches between Preview (drawn) and
Markdown (the raw text, ready to type in, saved as above), and the next
Markdown file you open shows the way you last picked.

An HTML file opens in the side pane with the styles,
pictures, fonts and media beside it that its markup names. Script files,
SVGs and other pages beside it don't load, so a mockup made of several
HTML or JS files shows only its main page. It's kept off the internet
too, so a font or picture from the web is left out, and its links don't
open. Inline scripts run straight away inside that same offline seal once
the web runtime is inside the app itself, where macOS seals Chromium off
from your files too: the app puts it there at its next update after you
install it, and until then a page with scripts stays static with a bar
saying "Can't run yet". Open the file in your browser to see it with
everything. The GPUI app shows these pages with its web runtime: until
that's installed, the pane asks for it where the page would be.

When your Threadbear deployment is connected, opening a local HTML preview
uploads it automatically to your deployment's file storage (UTF-8, up
to 10 MB) as a **Private** link that only you can open when signed in to
Threadbear in your browser (if you open it in a browser that isn't signed in
yet, **Owner? Sign in with Threadbear** opens an approval modal in Threadbear
on your Mac and signs you straight back into the page). If you send a private
link to someone else, they can click **Request access** (with an optional name);
Threadbear alerts you on your Mac, phone, and web with a one-click **Make
public** or **Ignore** button, and their page opens automatically once you make
it public. Choose **Open on web** to open it in your browser,
**Copy link** to copy the address, or switch the visibility menu between
**Private** and **Anyone with link** when you want to share it. The menu also
lets you **Update web copy** after local edits or **Remove web copy** to take
the link down. The hosted page keeps inline styles, embedded media and inline
scripts inside a sandbox isolated from your Threadbear sign-in, with background
requests, subresources, forms and WebRTC blocked. Frames inside the page (an
`<iframe>`, even one with `srcdoc`) and declarative shadow roots
(`<template shadowrootmode>`) don't work there: the page has them taken out.
Files beside the page stay on your Mac.

When you paste an **Anyone with link** URL into a chat, the chat app can
show the page title, a short description and a picture with the Threadbear
bear. Switching back to **Private** stops new previews. A chat app may
still show a copy it saved earlier.

#### Pages with data

A hosted page can keep data of its own, such as RSVPs, votes or a running
log, in tables stored in your deployment apart from Threadbear's own data.
Declare them once in the page:

```html
<script id="threadbear-tables" type="application/json">
{ "rsvps": { "access": "public-write", "maxRows": 200,
             "fields": { "name": "string", "coming": "boolean" } } }
</script>
```

and the page's scripts get `window.threadbear.data` on the web copy:
`list(table, {limit, order})`, `add(table, data, {id})`, `update(table, id,
patch)` and `remove(table, id)`, each a promise. `list` returns the newest 100 rows unless `limit` (up to 200) and `order: 'asc'` say otherwise, with a `cursor` when there are more: pass it back as `cursor` for the next page. An `id` makes a repeated add
a no-op, and works on tables the caller can list; `null` in a patch clears
that field. `window.threadbear` is missing in the app's own preview, so a
page should check for it.

Each table has an `access`: `owner` (only you), `public-read` (anyone with
the link can list), `public-write` (anyone can add, only you can list) or
`public-read-write`. Anyone else only reaches a table while the page is
**Anyone with link**; you always can. On a public page, **Owner sign-in** in
its header opens it with your access, for reading the RSVPs, say. A table
holds at most `maxRows` rows (500 unless set, 1000 at most) of up to 8 KB
each, and `fields`, when given, fixes each row's fields and their types
(`string`, `number`, `boolean` or `any`). So one visitor can't fill a table,
changes from anyone without your access are limited: one place can hold a
tenth of a table's rows (at least 5, never more than half) and make 30
changes every ten minutes (100 a day), and a page takes 200 changes every
ten minutes and 400 a day. Past that the
call fails with status 429 and says how long to wait. Yours don't count
against those, and deleting rows makes room again. So a page's own scripts
can't flood your deployment either, your writes through the page stop at 1000
every ten minutes (5000 a day; the Data view in the app never counts), reads
at 1200 every ten minutes from each place (3000 across pages, 6000 for a
page, yours apart),
and the page itself sends at most 4 requests at once, about 2 a second after
a first 40, each given up after 20 seconds. Taking a table out of the
declaration deletes its rows, but only when the page names `threadbear-tables` in just that one declaration (or nowhere): anything less clear keeps the stored tables and says why. **Remove web copy** deletes them all.

In the Mac app, a page with tables gets a **Data** button beside **Copy link**, with how many rows it holds. It swaps the page for its saved rows: a tab per table, newest first, **Export CSV** (every row, to Downloads), **Refresh**, and the bin on a row to delete it (a second click confirms). While it's open, new rows show up by themselves within a second or so; if you've loaded older rows with **Load more**, only the counts update, so you don't lose your place, and **Refresh** brings in the newest.

To share a file somewhere else, drag it out of the app: a file link in a
reply, a picture in the transcript, a file in Highlights, a row in a folder
in the side pane, or the picture showing there. It drops as the file itself, so you can
drag a clip straight into a post on X, or onto the Finder.
To paste a picture instead, right-click it in the transcript, or once it's
open over the window, and choose Copy image, or in the side pane and choose Copy Image. Reveal in Finder is
in the panel's bar.

On the desktop, a picture on its own line in a reply (or several, one per
line) shows full size, with a thin frame that lights up under the pointer. Click it and it
grows to fill the window; press Escape and it goes back to its place. When you open a picture from a grid,
use the arrows or the left and right keys to see the others in the grid.

In the viewer or the side pane, pinch
or ⌘-scroll to zoom in on the point under your fingers, up to eight times
the fitted size (or the picture's actual size, if that's bigger). Once it's
zoomed in, drag or scroll with two fingers to move around it. Double-click
goes between fitting and actual size, and ⌘=, ⌘- and ⌘0 zoom in, out and
back to fitting while the picture has the keys (click the side pane's
picture first; everywhere else they zoom the app's text). A new picture
starts fitted. Fitted, dragging the side pane's picture still drags out the
file.

#### The quilt

The desktop app keeps two quilts for you, with 16 felt squares to earn on each.
On the first: your 100th, 1,000th, 5,000th and 10,000th thread, a thread every
day for 30 or 100 days, one started at 3 am, and so on. Ones you managed before
you had the quilt are already there. The second starts empty and counts from
the day you get it: ask the council, finish 100 tasks, take a whole day off.
Switch between them at the top.

A new square is a small note at the top, and **Quilt** shows in the left bar
with a blue dot. Open it and the square drops in and is sewn on, with confetti.
With more than one waiting they go on one after another. Click to skip along,
and Esc closes it: any you didn't get to are still there next time. 1,000
threads and up doesn't wait for you to open it, and takes the window over once
you're at the app and have stopped typing.

**Quilt** goes from the left bar once every new square is sewn on. Right-click
it and pick **Always Show** to keep it there. The rest of the time it's in ⌘K as
**Quilt and achievements**. Point at a square and a tag on a thread says what
it's for and how far along you are. It starts on the one closest to done.

**Share** plays that quilt's squares going on one by one, with the ones you
haven't earned greyed out. **Copy video** copies it as a video to paste into X,
Slack or a message. **Copy picture** copies the finished picture, **Save video**
puts the video in Downloads, and **Post on X** copies the video and opens a post
for you to paste it into. On Linux, copying the video puts it in Downloads too,
as a browser there often can't read it anywhere else. Nothing leaves your
computer until you paste it somewhere.

Deleting threads or missing a day never takes a square away. The iPhone app, the
Android app and the website don't have the quilt.

#### Live pages

The app keeps one list of every HTML page an agent has shown you in a reply or
pinned, and every one you've opened, so you can find a page again without
remembering its thread. **Live pages** in the left bar (⌘6) shows it where the
threads usually are. The overview counts all your pages and projects, even while
you search. It also shows how many pages are shared, have private links, use data
tables or only have a web copy. Click **Live pages** again to return to it.

The most recently opened, shown or saved page comes first.
The project name sits below the title when Threadbear knows it. Hover over
a row for sharing details, its file and the threads it came from. Search by
title or use the filter beside the search box to hide one-offs.

Click a page to use it in Threadbear. If the file is missing or on another
Mac, Threadbear loads the saved web copy into the same viewer. Use **Open on
web** to open it in your browser, including when you want to use the page's
online data. **Copy link** copies the address. For pages linked to a file,
the visibility menu lets you share the page, make it private or remove the
web copy. If both copies are gone, you can remove the row from the list.

When a Live page on the web offers a file, its name and size appear at the
bottom of the window. Choose **Save** or **Dismiss** for each file. Only
save files you recognise. The tray holds up to eight files (32 MiB each,
64 MiB together). Reloading the page clears it.

On the iPhone, **Live pages** in the bar at the bottom of the Inbox lists the
pages that have a web copy, newest first. On Android it's the window button at
the top of the Inbox. Each shows its project, as on the Mac. Search by title, and tap a page to run it on the phone,
with no internet. A page that saves data says so: **Open on web** opens it with
its data. Share sends its link, and someone opening a private page's link has to
ask you first. Pages you've never opened on the Mac have no web copy, so they
aren't on the phone.

A project's Live pages panel opens local files beside the thread. A page
with only a web copy opens in the main area. Open Anything (⌘K) finds a
page by title too.

Looking at a page from the list doesn't count as opening it, so a page you
opened once stays hidden by the filter however often you check on it there.
The list is kept by the runner on your Mac. Only the web copies come from your
deployment. Local files are recorded from the time you upgrade on (older local
files appear once you open or pin them again); hosted web copies from before
show up straight away.
