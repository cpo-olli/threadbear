## Privacy
<!-- slug: privacy -->

<!-- picture: /img/bear-patch.webp alt: What goes where, and what stays on your Mac -->

Your threads are mirrored to a Convex deployment in your own Convex account,
which setup made: the thread list, the text of each message, one line for
each thing an agent did, and your logins' emails and usage. Anything that
looks like a secret is scrubbed out of the text on the way up, which helps
but isn't a guarantee. Full sync is off to start. Turned on,
your phone, the website and your other machines can show each tool's output and
diffs too, even when your Mac's asleep: its output, its input and diffs go up, after
the same scrubbing, and are kept 30 days; output from files and commands that
usually hold secrets stays on your Mac, and so do tool screenshots. Send tool output to Convex in Settings
(⌘,) > Phone & browser > Full sync, or `tb settings full on|off`, sets it any time, from the
runner's next start. The
[Thread search](experiments.md) experiment, once you turn it on yourself, sends whole threads
and their tool output to that same deployment too, scrubbed the same way, so your other
computers can search them; threads in a private folder stay out. `tb status` estimates how much of Convex's Free plan you're using and
warns before you get near its limits. Each of your other computers can keep
150 MB of pictures and other files there. If one fills up, its new pictures wait on that
computer, and it and your main Mac both say so. `tb runner pictures 500M` on your main
Mac lets each keep more (Convex's Free plan holds 1 GB of files in all), and
`tb runner pictures` shows how full each is. Pictures you paste into
a message go up as they are, so your website can show them, and nothing can
scrub a secret out of a picture: `"sync": { "pastedPictures": false }` in
`runner.json` keeps them on your Mac. A photo you send from your phone passes
through that deployment on its way to the Mac and is deleted once the Mac has
it; one you picked and never sent goes after a day. A message from the phone
waits up to two weeks for its Mac to take it.
Your name and your GitHub account's picture go up too, for the top of the
Inbox on your phone.
Once you've added another computer, so do your global `CLAUDE.md` and your
memory notes, with known secrets masked, unless you switch off
[Get this Mac's memory](librarian.md) for it.
An [agent outside Threadbear](outside-agents.md) that you connect, an experiment
that's off to start, can read the titles, folders and messages of your threads
from that deployment, so what it reads goes to whoever makes that agent.
Archived threads and ones in a private folder stay out.
A thread you share can be read by anyone with its link, and only that thread.
Its pictures are included unless you turn off Include pictures. The pictures are uploaded only while it's shared,
and only real pictures from its own media folder: your attachments, the
screenshots its tools took, and pictures the agent copies in there on
purpose (it's told where, as `THREADBEAR_MEDIA_DIR`). One an agent points
at anywhere else, the thread's own folder or a temp folder included,
stays on your Mac and the page shows its caption instead.
Notifications to your phone go through a small relay Mike runs, because
Apple only delivers notifications for his app through his key. The text is
locked with a key only your phone and your deployment have, so the relay
never sees what a notification says. The activity log (see
[Changing Threadbear itself](changing-threadbear.md)) is off unless
you turn it on, and it stays on your Mac.
