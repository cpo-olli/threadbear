## Open Anything
<!-- slug: open-anything -->

⌘K or ⌘P (or Go > Open
Anything…) from anywhere in the main window puts a box over it, with the rest
dimmed. Type part of a name and it finds threads, panels, live pages, projects
and the app's own pages, with a tab for each: Threads, Panels, Live pages,
Projects and App. ← and → change tab, ↑ and ↓ move through the one showing, and
each says how many it found. Letters in order are enough
("ytcm" finds yt-channel-manager).

It shows Threads unless no thread matches, or something else has exactly the
name you typed: "usage" shows App, so Return opens Usage. A tab you go to
yourself stays as you type, until nothing in it matches. ← and → don't move
the cursor in the box; ⌥ or ⌘ with them still does.

- Threads are found the way the sidebar's search finds them (the title, the
  last reply, the librarian's search words), archived and hibernating ones
  too, and it says so on the right. Whole words in a title come first,
  so "bus" finds "Night bus" ahead of "Buses". For equally good matches,
  the thread with the latest activity comes first. A shorter title wins
  a tie. A thread you didn't start has the
  sidebar's symbol for who did where its icon goes (a clock for a schedule,
  a paw for another thread, a tool's own), and hovering the row says who
  and why.
- A panel shows its count and the folder or project it comes from. If the
  open thread hasn't got it, it opens on the project's page when its folder
  is in a project, otherwise on the newest thread in that folder.
- App has Inbox, Scheduled, Projects, Librarian, Usage, Updates and each
  section of Settings ("keyboard" finds Settings › Keyboard, "runners"
  Settings › Runners).
- Live pages finds an HTML page on the Live pages list by its title, with its project and Shared or Private on the right. Return shows
  it on the Live pages page, and ⌘Return opens it beside the thread you're in.
- What Return opens is the first one in the tab named for what you typed, even
  below others.

With nothing typed each tab has what you've opened lately (through the box or
not) first, then the rest, and App has the pages with their keys. Return
opens, and ⌘Return opens beside: a thread in a panel of its own, or a panel
next to the main one. Esc or a click outside puts it away, and ⌘K again does
too.

You can also describe a thread when its name won't come: "the thread uploading the footage
from filming today". A sentence, or words nothing matches, is handed to the
librarian's small model once you stop typing, with a Looking row under a
Librarian heading in Threads while it works, about two seconds. Then up to three threads
are listed there, each with the librarian's line on where it's up to, and the
ones it isn't sure of dimmer. Press Return while it's looking and the first
opens by itself if the librarian is sure of it; a maybe waits for you to pick
it. Words that find things without naming any ("footage") get one quiet last
row instead, Ask the librarian, asked with Tab from any tab. A name you're sure of ("usage",
the start of a thread's title) opens exactly as before, with no model asked.
Only this runner's threads are looked through, and never one in a private
folder. Each ask is one small model call on your own login, about half a
cent of your plan, written down in `models/usage.ndjson` (`feature: "ask"`)
without your words.
