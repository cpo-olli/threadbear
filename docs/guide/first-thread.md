## Your first thread
<!-- slug: first-thread -->

<!-- picture: /clips/decisions.mp4 alt: A thread ends with what it needs from you, and one tap answers each -->

Press ⌘N, or click New thread (the pencil beside the search at the top of
the list), type a message and press Return.

When the pane is narrow, the cards below the box show one pool at a time.
Click its name to change pools, or **+N** to see the other logins in that
pool. Clicking a login pins this thread to it.

The activity chart starts collapsed. Click the summary at the bottom to
open it. In a narrow pane, click the chart type to change it and **…** to
choose the time interval or breakdown. Threadbear remembers whether you
left the chart open or clicked **Hide**. If a long draft pushes the chart
below the window, scroll the page beside the message box to reach it.

New threads start in the `ThreadbearThreads` folder in your home folder
(`~/ThreadbearThreads`), which setup makes for you. You can pick another folder for
one thread from the composer's + menu, or change the default in Settings
(⌘,). If a thread's folder is deleted later, its next message moves it to the
default folder and the transcript says so; the agent is told it's in a different
folder, and nothing that was in the old one comes with it. It doesn't move, and
asks you to pick a folder, when the folder was its own worktree, is on a disk
that isn't plugged in, or the default folder is inside a git checkout. A thread
whose agent is still running when the folder goes carries on there until it
stops for being idle; the move comes with the message after that.

The agent starts while you write that first message, so its first reply
comes about half a second sooner. If you change the folder, login, model,
effort or mode before sending, it starts again to match, and if you don't send
within ten minutes it stops. This is for Claude threads in a folder as it is;
one that gets a worktree, or a thread started in a project, starts when you send.

A safe first message is one that only reads, such as "What's in this
folder?" or "Explain what you can do for me here." When you're ready for it
to make something, try "Make a file called hello.txt that says hi" and watch
it appear in `~/ThreadbearThreads`.

Return sends and Shift-Return (or Option-Return) adds a new line. In a list, Shift-Return
starts the next item ("2. " after "1. milk", "- " after "- milk"), and
Shift-Return on an empty item ends the list. On a Mac, ↑ on the box's first
line goes to the start of what you've typed and ↓ on its last line to the
end, as in other Mac apps. You can paste or drop images
into the composer, or add them with + (⇧⌘A). Each one goes in where the cursor
is as a small chip, "Picture 1", "Picture 2", with
its thumbnail, which drops into a strip over your words as the box opens
for it, and the agent gets each picture right there in your words.
+ > Attach images or Markdown… also takes `.md` files: each
goes in as its path, as a dropped file does, and the agent reads it from
there.
Choosing, dropping or pasting an SVG file adds both its path and a PNG
picture of it, so the agent can see the design and edit the file. The SVG
itself stays on your computer: an agent on another computer needs access to
the original to edit it. If the picture can't be drawn, you can still send the
path. This can happen with SVGs over 4 MB or ones containing text or embedded
pictures.
Let go of a file over the box's words and it goes in right there. You can
also let go of it anywhere else over the thread: the thread's outlined while
it'll take it, and the file goes in where the cursor is. A picture or file
dragged out of the app itself (a picture in the transcript, a Highlights
file) only goes in when you let go over the box, so a drag out that changes
its mind doesn't land in your message.
So "this one [Picture 1] should look like this one [Picture 2]" says which
is which. Thumbnails wrap to the box's width; after three
rows, their strip scrolls so the words stay in view.
The thumbnails show over the text too; the cross on one takes it
and its chip out. Hover a chip to see its picture, in the composer or once
it's sent. Click a chip or a thumbnail, in the composer or in the thread,
to open the picture, with the arrows to step through the others.
On the Mac, screenshots dragged from the floating thumbnail, pictures dragged
from a browser, HEIC pastes and photos copied from Photos work here too.
Threadbear keeps image data and temporary screenshots before the source can
take them back. It opens and copies ordinary files in the background, showing
a loading chip while it waits. Keep those files in place until their
pictures finish loading.
A picture being copied from another app or fetched from a web URL shows a dim
chip while it arrives. Send spins until the picture is ready. If a running
thread's draft contains only a loading picture, Stop stays available instead.
The Stop keyboard shortcut still works. A web URL
is fetched by Threadbear without the browser's cookies or sign-in, using public
internet addresses only. For a picture on a local or private-network server,
copy the picture itself.
Any other file you paste or drop in (a video, a PDF, a folder) goes in as
its full path where you drop it, for the agent to open where it is.
Nothing's copied, so a big one is fine. On the Mac app it shows as a chip
with the file's name and a small dot, which means it isn't uploaded: only
an agent on that Mac can open it. Click the chip to open the file.

Paste a thread's id (Copy thread id in its ... menu or its right-click
menu in the sidebar), or drag its row from the sidebar onto the open
thread, and it goes in as a chip with that thread's title. Dragging a row
left still archives it; any other way drags the thread. The agent gets a `thread:<id>` link it can
read the thread from, and clicking the chip once it's sent opens that
thread. An id that isn't one of your threads pastes as plain text.

Or type `#` at the start of a word and a list of your other threads opens
above the message box, the latest first. What you type after the `#`
narrows it by title or folder, or by the start of a thread's id (a number
is only looked for in titles until it's six digits long), and archived
threads show once you've typed something, after the rest. Up and
Down move, Return, Tab or a click puts the thread in as its chip, and Esc
closes the list until you start another `#`. The search can have spaces in
it, as titles do (`#photo sync`), and while it matches something, Return
picks from the list rather than sending. A Markdown heading, a space after a
number (`#27 `) or a search with no matches leaves it shut.

With **Tasks** on, the same list includes tasks. Type `#27` or part of a
title like `#upload`, then press Return or Tab, or click a result. An exact
number comes first. Check the project beside the status if two tasks have the
same number. The pill keeps the ID of the task you chose. To send a plain
`#27` instead, press Esc to close the list, then Return. `issue #27` stays
plain text. On desktop, a blue ring turns beside the task number while the
task is in progress.

Pull requests are in the list too, by the start of their number or part of
their title or repo: the ones this thread links to first, then any others
the app has come across since it opened. Type `PR #638` to see only pull
requests, or `PR #` for this thread's latest. The one you pick goes in as its chip, a link the agent can open. A
bare `#` leaves them out. Desktop app only.

On the desktop app, type `:` and the start of an emoji's name, like `:hea`,
and a list of the emoji it could be opens above the message box. Up and Down
move, Return, Tab or a click puts one in, and Esc leaves what you typed as it
is. If you know the whole name, close it with a second colon (`:tada:`) and it
turns into the emoji by itself; undo turns it back. The names are the ones
Slack and GitHub use, and the emoji you pick most come first. It stays out of
the way inside backticks and code blocks.

When an agent's reply links another of your threads (one it started, say, or
one it's waiting on), a small copy of that thread's tile sits just before the
link and shows how it's getting on, changing as it does: a turning ring while
it works, an orange dot when it needs you, a red one if it failed, and a tick
once it's done. Rest the pointer on it for the words, or drag the link into the
message box to put that thread in as a chip. The Mac app shows these;
the phone and the website show the link alone.
Stop (⌘.) ends a turn that's running.
If you stop before the agent starts reading your message, Threadbear saves
it and its pictures and leaves a note under that turn's Worked for line.
They go with your next message, including after you switch models or restart
Threadbear. Stop on its own doesn't retry them. Clearing the conversation
discards them. Moving the thread to another runner keeps the original messages
in its history, but you need to send the stopped request again there.

The caret stays visible after ten seconds without editing or moving it,
and starts blinking again when you continue typing or refocus the box.

On a Mac the composer checks your spelling as the Mac's own text boxes do. A
misspelled word gets a red wavy line once you've finished typing it. Words
aren't changed for you: Correct Spelling Automatically is off to start with,
whatever your Mac's Keyboard settings say (right-click the box, then Spelling
and Grammar, to turn it on). With it on, the Mac's correction goes in as you
start the next word, as your text replacements do either way (those start
as your Mac's Keyboard settings have them); ⌘Z puts back what you typed. A
correction you
take back (⌘Z straight after it, or deleting into the word and typing it
your way again) isn't made again while the app runs, and the word stops
being marked. "Threadbear" is never marked or corrected. Right-click a marked
word for the Mac's guesses, Ignore Spelling and Learn Spelling. The same
menu has Spelling and Grammar (a green line under grammar, off until you
turn it on), Substitutions (smart quotes and dashes, off to start with, and
text replacement), Transformations (upper case, lower case or capitalized,
for the selection or the word the cursor's in) and Speech, which reads the
selection, or the whole message, aloud. Edit > Paste and Match Style (⌥⇧⌘V)
pastes only the words, leaving out any picture or file that was copied with
them. Windows and Linux have no spell checker here.

A message shows in the thread as soon as you send it, faded, with a
spinner beside it until the runner has it (a busy Mac can hold the runner
up for a few seconds). A clock instead means it's waiting for the turn
that's running to finish, and it starts its own turn then. Either way the
thread moves out of the Inbox to Running at once. If it can't be
sent, it goes and its text is back in the composer. Starting a new thread
keeps your message in the composer, greyed, with a spinner in place of
Send, until the thread exists.

### Going back to an earlier message

Hover over one of your own messages and click the pencil to change it. Its
text goes into the composer; send it and the thread goes back to that
point. The agent forgets that message and everything after it, the
changes it made to files since then are put back, and your new version is
sent as if the rest had never happened. A turn that's running is stopped
first. What was cut is gone from the thread, and a line where it was says
how many files were put back.

Going back stops anything the agent left running in the background (an
upload, a long build), even if it started it before the message you're
changing. When something is, the app asks first and says what: Cancel
keeps it running, and you can send your change as a new message instead.

Files changed by commands the agent ran (a script, `git`, `npm install`)
aren't put back, only ones it edited or wrote itself. If you've changed one
of its files yourself since, that file may be left as it is, and the line
says so. A message you sent while the agent was working went into that
turn, so edit the message that started it instead.

### Slash commands

A message that starts with a command, like `/compact`, runs it rather
than going to the agent as words. In a Claude thread Claude Code runs its
own commands and your skills (`/compact`, `/context`, `/cost`, `/clear`,
`/code-review`). A Codex thread runs `/compact`, `/review` (the
uncommitted changes, or what you write after it), `/clear` or `/new`,
`/status`, and `/` with the name of one of your Codex skills.

Two are Threadbear's own, on both: `/model` and `/effort` change the
thread's model and effort level, the same as the menus under the message
box, so the change sticks. On their own they say what the thread is on and
what you can pick. `/clear` starts the agent on a fresh session; the
transcript above stays for you to read.

Type `/` in a thread's message box, a new thread's included, and a
palette opens above it with every command the thread can run: Threadbear's, the CLI's and your
skills, with Recent for the ones you picked lately. What you type narrows
it, and the one picked is described on the right: how to use it, its
other names, what `/model` and `/effort` are set to now, and where it
comes from (yours, this folder's, a plugin's) with its file and an Open
button that shows the file beside the thread.
Up and Down move, Return runs it, Tab puts it in the box so you can type
its details after it, and Esc closes the palette. Clicking a category
shows only those; double-clicking a command runs it.
Drag the palette's top edge or sides to make it bigger or smaller (the
border lights up where it will drag), as wide as the window, and the
lines between its columns to size them. It keeps the sizes for next
time. Right-click it for its default size or column widths, or
double-click a line to put that column back.

Type `/` partway through a message ("then use /td") and the palette
lists the skills the agent can run when it reads one named there. Return
or Tab puts the skill in your words, and nothing is sent until you send
the message. Claude Code's own commands, and skills set to run only when
you type them (`disable-model-invocation: true`), work only at the start
of a message, so they aren't listed there.

The iPhone app has it too: type `/` in a thread's reply box and a list of
its commands opens above it, with the categories as buttons along the top.
Tap one to put it in the box, then send it (add details first if it takes
any). It comes from the thread's Mac, so with that Mac asleep it says so,
and a command typed in full still runs.

A command waits for a running turn to finish rather than going into it.
Commands that only make sense in a CLI's terminal (`/resume`, `/rewind`,
`/login`) get a line saying how to do that here. Anything else starting
with a slash, such as a file path, goes to the agent as words.
