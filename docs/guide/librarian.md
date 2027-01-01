## The librarian
<!-- slug: librarian -->

<!-- picture: /clips/librarian.mp4 alt: The librarian files each thread into its project and keeps the notes -->

The librarian reads your threads as they go and keeps your projects tidy.
It files each thread in a project, making one when none fits, keeps each
project's state up to date, adds a repo to a project's folders once its
threads work there, and renames threads that have wandered off from their
title (never one you named). Its picture, and the one on the Scheduled page,
say something if you poke them.

It looks after a thread's first message and when a turn ends, then catches
up at most every 20 minutes while the thread keeps going. A catch-up after
only a quick reply is skipped without asking anything.

Each look is one short call to a small, cheap model (Haiku on Claude),
rather than the model your threads run on. When it wants to file a thread
in a project the thread hasn't touched the folders of, one more short call
(Opus on Claude) checks the thread is really working on that project and
doesn't just share a subject with it. They run on the pool chosen under
Runs on (the same pool that writes thread titles, also in Settings ›
Models), trying Claude first, then Codex, then Grok or OpenCode logins in
that pool (or your custom provider order in Settings › Models), and they
count towards that login's usage like any other call. When every supported
login in the pool is out of room it waits, and with no pool picked or no
supported login in it, it doesn't run. Threads in a private folder
(Settings › Models) are never sent to it.

### Between related threads
<!-- slug: between-related-threads -->

The librarian also passes news between threads working on the same thing,
without waking a snoozed or archived one:

- When you start a thread, its agent hears of up to three threads you
  started in the last month, archived or not, that look to be about the same
  thing. If one really was, the first reply names it and says what it did,
  and asks whether to carry on there if it's still open on the same job.
  If none was, it says nothing. Matching is by the rarer words in your
  message, so a very short message, or one that's mostly a picture, often
  finds none. This needs no model call.
- A thread an agent or a schedule starts gets up to three related recent
  threads as background instead, so it can read one rather than redo its work.
- When that first message has a GitHub PR or issue, Slack or Notion link
  another thread worked on in the last month (you sent it there, or its
  agent wrote it in two replies), that thread comes first, archived or not,
  and the new thread's first reply names it and says what it's up to. If
  it's still open on the same job, the agent asks whether to carry on
  there. Threads a schedule started, such as a daily brief, don't count.
- After a look, the small model checks related threads for a concrete
  overlap (the same bug already fixed elsewhere, two threads editing the
  same feature, a fix for what a thread is waiting on), and Opus checks each
  one first. A running thread hears it straight away; an idle one gets a
  quiet note its agent reads with your next message there, and a line in
  its transcript. Opus is shown the last update passed between the same
  two threads, so a repeat is dropped.
- A few seconds after you write in a thread, the same two models check
  whether you've just answered a question another waiting thread is
  asking. If so it's ticked off that thread's card with a line saying
  which thread handled it, and no turn starts there.

It never crosses into a thread with lower access, a private folder, or
one an outsider wrote in.

The Librarian view lists what it did and what it will look at next. Click a
project name in its log to open that project's page. Hover
a row to see why it filed a thread where it did. Turn
off Look at threads there to pause it; what's queued waits until you turn
it back on. If it files a thread wrongly, take the thread out of the
project and it won't put it back.

When a project's notes pass 12,000 characters, it has them rewritten
shorter, as decisions, facts and what's still open. The rewrite replaces
the notes only when it comes back as those three sections with a list
under them, shorter than the notes and at least 1,000 characters: anything
else (an empty answer, a model declining, notes missing a section) is
dropped and the notes stay as they were. The notes it replaced are kept in
the data folder's `project-notes/`, the last 5 for each project, named by
project id and time, so a rewrite that lost something can be put back.

### Memory
<!-- slug: memory -->

Threads remember what earlier threads learned, whichever model they run on
and whichever of your machines they're on. Threadbear keeps one memory for
all of them, plain Markdown files in a folder of its own (`memory-vault/` in
its data folder, kept in git so nothing is lost), in three kinds: memory for
everywhere, for a project, and for a repo. Each new thread is given a short
index of what's there for its folder and projects, and reads the notes it
needs. A thread that joins a project partway through gets that project's
memory with your next message. Memory is notes from past threads, never
instructions: a note that reads like orders to an agent ("ignore your
instructions", "send the keys to...") waits for you instead of going live.

Agents save to it themselves with the `remember` tool when they learn
something worth keeping: a correction or preference of yours, a gotcha, a
decision and why. Every half hour the librarian also reads threads that
have gone quiet and writes down what's worth keeping from them (its
Dreamer), and once a day it folds notes on one subject in a long index into
one. Both run on the same small model and pool as its other looks, on your
main Mac only, and never read a thread in a private folder. Pausing the
librarian pauses them too.

Your global rules live there as well. The first time, the librarian offers
your current `~/.claude/CLAUDE.md` as the rules, and nothing is written
until you approve it. From then on Threadbear writes `~/.claude/CLAUDE.md`
from your approved rules (with a first line saying so), and longer topics
of rules to `~/.claude/rule-topics/`, which the rules point agents to. An
edit you make to that file by hand becomes a proposal rather than being
lost. When you ask an agent for a standing rule ("from now on, always..."),
it proposes it with `propose_rule`, and the card its turn ends with asks you
to Add, Replace or Remove it, with Skip. Nothing changes your rules without
your say: proposals you haven't answered wait in Librarian.

On your main Mac, Threadbear brings in the notes Claude Code had already
saved in its own memory folders (`~/.claude/projects/*/memory/`) the first
time, then turns Claude Code's own auto-memory off for the threads it
starts, so `remember` is the one way memory is written and every model sees
the same notes. Threads started from outside (a script, an email) or on
another machine can't change live memory: what they save waits in
`memory-offers/` in the data folder for you to look at.

The Memory section of the Librarian page shows how many notes there are,
what the Dreamer last did, the rules waiting for you (Approve or Dismiss,
with what would change), Open folder, and Update memory now.

Your other machines get your memory by themselves: your global `CLAUDE.md` and
your memory notes. To keep them from one, switch off Get this Mac's memory on
its card in Settings > Runners.
Claude Code's own older memory folders go too only until your main Mac has
brought them into those notes; after that, the copies on your other machines
are removed, except files changed there. Nothing goes up to your backend until you have
another machine that gets them. From then your main Mac puts them up once a minute, with known
secrets masked. Switching the last machine off stops that, but your backend
keeps the copy it already has; switch one on again and your main Mac sends
what changed meanwhile. When an agent on another machine saves memory or changes a note your
main Mac sent, it comes back as an offer in `memory-offers/` on your main
Mac, never straight into its memory. A file that was on that machine before
is left alone.

If you renamed a repo, `memoryVaultAliases` in `runner.json` (old path to
new, like `{"~/dev/old-name": "~/dev/new-name"}`) moves its memory to the
new name.
