## Panels
<!-- slug: panels -->

<!-- picture: /docs-img/panels.webp alt: A panel beside the thread: this one lists a project's previews -->

The window is made of panels you can move around: the list of threads,
the thread you're reading, Highlights, a project's panels, and
the ones you open from the left-hand rail, such as Usage and Updates. Each
panel has a bar along its top with its title, and panels that share a
space show as tabs in it. To begin with there are three side by side:
the list, the thread and Highlights. Highlights, Files and a
project's panels each show their own content wherever they are, so you can
keep Files open beside Highlights; a file opened from one opens over that
one.

To move a panel, press and hold on it for a moment, then drag. That works
on its title, one of its tabs or the empty part of its bar, and on its
background too if you turn on Settings > Appearance > Move panels by their
background (a panel with its title hidden always moves from its
background). On a title or tab a plain drag works too. A quick drag on the empty part of a
bar moves the whole window instead, as there's no title bar, and a
double-click there zooms it (another puts it back). While you drag, the panel shrinks under the
pointer and shows where it will go when you let go:

- Over another panel's bar, a tab with its name shows there: let go to
  add it as a tab.
- Near one side of another panel, that side lights up: let go to split
  that panel's space in half.
- In the middle of another panel, a compass shows. Drop on one of its
  arrows to dock above, below, left or right of it, in the middle to add
  it as a tab, on Swap to change places, or on Window to give it a
  window of its own.
- Along the window's own edge, it docks across that whole side.
- Past the edge of the window, it opens in a window of its own. Right-click
  a panel's title for Open in New Window too, and Put Back in Main Window
  to bring it home.

Escape, or letting go anywhere else, puts it back where it was. Drag the
line between two panels to resize them, and click × on a tab to close it.
⌘W closes the panel you're in: the one you last clicked in or are typing in.
In the main thread or the Threads list it closes the window, which quits
the app.
Right-click a title for Hide Title, which leaves the panel without a bar
while it's on its own; a thin strip along its top still lets you drag it.
The same menu closes the panel, or folds the sidebar away with Collapse
Sidebar, and shows the key for each that has one.

Click **Hide Panels** at the top of the right edge (⌥⌘P) to give the
conversation more room. The side pane slides out with all its tabs,
including files saved with the window. The icons stay put. With Reduce
Motion on, the pane opens and closes instantly.
Click **Show Panels** in the same spot to bring back your tabs at the same width,
with the same one selected. If there are no tabs to restore and Highlights
is in a separate window, **Show Panels** opens Files on the right. If Files
also has its own window, it moves back into the main window. Highlights
stays separate. Clicking another icon opens that panel straight away.
Files you dragged into their own split or window stay visible.

The icons below it open and close the thread's own
panels: Highlights at the top, one for each panel its plugins add, the
Browser while it has pages for the thread, and Files. At the foot are the ones
that are there whatever's open, which plugins add too (see [Plugins](plugins.md)),
so they stay put as you go from thread to thread. To open a thread
in a panel of its own, beside the one you're reading, right-click it in the
list and pick Open in New Panel. The × at the end of its title bar closes
it, and Move to Main Panel, on the same right-click menu, brings it back to
the main panel.

Open in New Tab, under it on the same menu, opens the thread as a tab in
the main panel's group instead, so threads sit behind one another like a
browser's tabs rather than side by side. ⌘T (File > New Tab, Ctrl-T on
Windows and Linux) does it for the thread you're reading: it moves to a tab
of its own and the main panel comes to the front on a new thread, the
cursor in its message box. Click a tab to go back to its thread, or drag it
out to put it beside the others.

Right-click a tab and choose Close Other Tabs to keep that tab and close
its neighbours, or Close All Tabs to clear the group. Both leave pinned
panels and the main thread open. You can still close a pinned panel with its ×.

A plugin's panel, or a built-in one, follows the thread you pick, and steps
aside for a thread that doesn't have it. To keep one in view while you work
in another thread (one project's Convex dashboard while you're in another
project's thread, say), right-click its tab and choose Pin. It stays where
it is, with a pin on its tab, showing the thread it was pinned from
whichever thread you pick; hover over the tab to see which. That thread's
button on the rail brings it to the front. Unpin, on the same menu, puts the
ordinary panel back.

The View menu has the rest: Show or Hide Threads (⌃⌘S) for the list,
Collapse or Expand Sidebar (⌘/), which folds the list away while the bar
of icons on the left stays, gives its room to the thread, and brings it
back at the same width. The icons in that bar do it too: click the one
that's lit to fold its list away, and any of them to bring the list back.
If you've scrolled down Threads or opened something from the list, the
first click goes back to the top or closes it, and the next one folds.
Then there's
Show or Hide Sidebar Panels (⇧⌘B), which closes
whichever of Updates, Usage or Setup are open and
keeps the list, then brings the same ones back,
Show or Hide Panels (⌥⌘P) for the panels beside the thread, Show or Hide
Terminal (⌘J), and Reset Panel Layout, which puts everything back how it
started. Threadbear remembers your layout between launches.

### Terminal
<!-- slug: terminal -->

⌘J (or ⌘`) opens a terminal under the thread, and the same key again hides it. It's a real
one, with your login shell, its colours and full-screen programs like vim
or htop, and it takes the keyboard as it opens. Each thread has a shell
of its own, started in the thread's folder (its worktree, when it has
one), and it keeps running while you look at other threads, so going back
finds it as you left it. A thread on another Mac or the cloud gets a shell
on this Mac in your home folder, with a line saying so, and so do an
archived thread (its worktree may be another thread's by now) and the
new-thread page. If the shell exits, New Shell starts another. A shell
only starts when you ask for one, with ⌘J, a click on the empty panel or
a command's play icon (below), so looking through threads with it open starts nothing. A thread's shell
stops when the thread is archived or deleted, and they all stop when you
quit Threadbear. The Terminal is a panel like the others: drag it
beside the thread, into a tab, or out into a window of its own.

A project's page has a shell of its own too, started in the project's
folder, or in the first of its folders that's on this Mac when it has
several. It keeps running while you look at a thread or another project.
When none of them is here, or the project has no folder or is archived,
you get the shell in your home folder, with a line saying why. A
project's shell stops when you archive or delete the project, or merge
it into another.

⌘-click a web address, a file path or a labelled link printed in the
Terminal to open it (Ctrl-click on Windows and Linux). Programs and links
that start another app ask first, as they do elsewhere in Threadbear.

A shell command an agent gives you (a ```` ```bash ````, `sh`, `zsh` or
`shell` block, or a one-line block with no language) has a play icon and a copy icon at its top right. Play
opens the Terminal with the command typed at the prompt and the keyboard
there, and you press Return, so you see it before it runs. Pressing play
on another block while one is still waiting copies it instead, so run or
clear the first. If something is already running in that shell (or the
shell has become another program, as `exec ssh` does), or you've typed on
its prompt, nothing gets added: the command goes on the clipboard and a
bubble says so (a shell without bracketed paste, like macOS's old bash,
always copies). Pasting lines (or a Tab) into a shell like that asks
first, as each line would run as soon as it arrived. A paste leaves out control
characters (anything but Tab and line breaks), so copied text with a
hidden one in it can't run itself. Play isn't there on a thread
on another Mac or the cloud, or an archived one, as this Mac's shell
wouldn't be in the right place; Copy still is. Nor is it on a thread open
in a panel of its own, as the Terminal shows the main panel's thread's
shell: open the thread in the main panel to use it. It's in the desktop app only, not on the phone or the website.
A block with control or invisible characters in it has no play icon.

A message that starts with `!` is a command for the Terminal, not the
agent, as in Claude Code's bash mode. Type `!npm test` in the message box
and press Return: the Terminal opens, the command runs in the thread's
shell straight away, and the keyboard goes there. The agent never sees it,
and a card of questions waiting for you stays as it was. Only what you type
yourself runs like this: a command from a reply's play icon still waits for
your Return. If the shell is busy, or another command is waiting there for
Return, the command goes back in the box and the bar at the top says why.
It works where the play icon does (a thread on this Mac, open in the main
panel); anywhere else the words stay in the box and the bar says so. A
message with a picture in it, or one that starts with a markdown picture
(`![...](...)`), goes to the agent as usual.

A link in the Terminal (one a program prints, or a path you click) opens
the way a link in a reply does: a web page in your browser, a document in
its app, and anything that would run something, or start another app,
only once you've said yes.
