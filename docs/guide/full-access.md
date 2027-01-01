## Full access or Ask before edits
<!-- slug: full-access -->

<!-- picture: /docs-img/full-access.webp alt: Ask before edits: the agent waits for Allow, Always allow or Deny before it runs a command -->

Read this before your first thread. Every thread runs in one of four modes,
shown on the composer (the box you type in) and changed by clicking it.

- **Full access**: the agent edits files and runs commands
  without asking. It can do anything your Mac user account can do, in any
  folder, including deleting files. This is how Threadbear is meant to be
  used day to day, and it's fine for a folder you trust it with.
- **Ask before edits**: the agent stops for your OK before it edits a file
  or runs a command. A card shows in the thread with Allow, Always allow and
  Deny. Always allow only lasts for that thread. A Codex thread in this mode
  can read files but not change them unless you agree. It also asks before
  it does anything to Threadbear itself: messaging or starting another
  thread, changing this one, schedules, projects, pins and panels.
  Reading threads, asking you for a secret and ending its turn
  never ask. When a Claude agent sends several things that ask at once
  (say four edits), they come on one card, each with a tick and a cross:
  Allow lets through the ticked ones and refuses the rest, and Deny all
  refuses them all. The iPhone shows the first and asks about the rest one
  at a time.
- **Auto**: on Claude threads this is Claude Code's own auto mode: its
  safety check approves or blocks each action, and a card shows only when it
  can't decide. The card says
  why it couldn't, in the check's own words, and an action it stops
  outright leaves a note in the thread saying why. It's for work on
  text you didn't write, like an error report or a web page. It catches a lot
  but it's no guarantee. On Codex, Gemini, Grok, OpenCode and Cursor threads there is
  no built-in safety check, so tools still ask Threadbear first.
  Before a card reaches you in an Auto thread (Claude's safety check unsure,
  a Codex command, a Gemini, Grok, OpenCode or Cursor command, MCP call or edit with
  its full change, an edit to a file Threadbear runs as code, a message to a
  thread with more access, a project's brief), a reviewer looks at it first on
  your small-jobs pool (Opus when Claude has room, falling back to the pool's
  next small-job provider otherwise, with no tools), shown the card in full
  and what the thread was asked to do. If it fits the task and can't do real
  harm, it goes ahead and the thread says "Allowed by the reviewer" with its
  reason. If the reviewer has doubts, or can't run (no pool, a private folder,
  a card or brief too long to read whole), the card comes to you after a note
  with its reason. If it ran out of time or failed, the note says just that. It treats everything it reads as data, and text trying to
  tell it what to answer is a reason to hand you the card. Cards that hand out
  access lasting past the one action (switching a thread to more access,
  starting a thread with more, a schedule, moving a thread, changing its
  logins, or Codex's turn permissions) always come to you, and so do cards
  whose full action isn't shown (Codex's file change and `writeStdin` cards,
  or an ACP edit without its change).
- **Plan first**: the agent looks around and writes a plan, but changes
  nothing yet. The plan shows as a card with Go ahead and Send back. Go
  ahead (or Return in an empty message box) lets it start, back in the mode
  the thread had before. Send back, or just writing what you'd change, has
  it plan again. Once it's working, the same card ticks off its steps.
  While it plans, your saved Always allow rules don't apply and its cards
  offer no Always allow, and only you take it out of Plan first (Go ahead,
  or changing its mode): the agent can't switch itself, or another thread.
  On the iPhone app the plan shows as a card in the thread: tap it to read
  the whole plan, copy it, or share it as a Markdown file (Save to Files,
  Notes, AirDrop). Typing what should change sends it back. Go ahead is
  on the Mac.

In Ask before edits and Auto, an edit to a file Threadbear runs by itself
(a repo's setup for new threads, a script it uses, a plugin's files, or Claude
Code's settings) always asks, with no Always allow, and the card says
Threadbear runs the file as code. Even once you allow it, a setup from a repo
you haven't trusted waits for you in [Setup and hooks](plugins.md).

Threadbear doesn't sandbox the shell commands of a thread in Ask before
edits, Auto or Plan first: they run as your Mac user account, as they do in
Full access. In Auto, Claude's safety check is told that Threadbear's keys and
the files it runs or trusts by itself (its settings, releases, records and
`.threadbear` folders) are off limits, so it blocks the agent's own
attempts to read or change them, while running `tb` and reading Threadbear's
logs and threads stay allowed. A secret you type into an agent's card is
saved in a folder of its own beside Threadbear's data folder, so the agent's
commands can use it in every mode (where that folder can't be made yours
alone, it's kept with Threadbear's keys, and only Full access can use it).
Claude's check sees each action that your saved rules don't already allow,
so a command an Always allow rule covers runs without it.
Threadbear itself also refuses a command or file tool that names its secrets,
and an edit to its files or a `.threadbear` folder. None of this stops a program or
script the agent runs from reaching them, just as it could reach your SSH
keys: Auto is a check on what the agent does, not isolation. To sandbox shell
commands, turn on Claude Code's own sandbox in your Claude `settings.json`
(`~/.claude/settings.json`, or that login's own config folder if it isn't
linked); Threadbear leaves it as you set it. For work you don't trust at all,
use a separate machine or a cloud runner. Auto mode also guards extra folders
outside the thread's folder: add them to `permissions.additionalDirectories`
in Claude's settings, or switch the thread to Full access.

The mode belongs to one thread. On the Mac a new thread starts on the
mode you last picked for one, as it does the model (Plan first aside, which
is for one task), so if you're unsure about a task, switch it to Ask before
edits before you send. Until you've picked one it's your default mode. On a
new install the default is Auto; an install from before 9 Nov 2026 keeps
Full access. Threads you start from the phone, the website, `tb new` or a
schedule with no mode of its own start on the default. It's `"defaults": { "permissionMode": "auto" }` in `runner.json`
in the data folder (`"full"`, `"ask"` or `"auto"`; none is Full access), so
ask any thread to change it. It applies once the runner next restarts. The
threads Threadbear starts by itself, to bring in Mike's releases or fix a
failed update, start on it too, so on Ask before edits (or Auto on Codex,
which asks before edits) they wait for you to allow what they need. Deleting
a thread is one thing an agent always has to ask about, whatever the mode.

With **Nested threads** on, a thread on Full access passes it to new
threads it starts under itself on this Mac, even if its agent picks Ask
or Auto. Plan first still waits for your approval. A thread started
separately keeps its own settings. Moving a thread in or out of a group
leaves its access alone.

An agent in Ask before edits or Auto can't give itself more room, with its tools or with `tb`: `tb` in a thread signs in with that thread's own key and gets what the thread can do, and anything more is refused with a pointer to the tool that can ask you on a card. Switching
any thread or schedule to more access, starting a thread with more access
than its own (the threads it starts get its mode), messaging or moving a
thread that has more, changing the brief of a project such a thread is in,
lowering a thread that has more access, adding a schedule check, or deleting,
lowering, moving to another login, model or time zone, or taking the check off a
schedule that has one or whose runs have more access all show a card for that one call, with
no Always allow. The card shows the whole message or brief, and the
folder where it really is. On a Codex thread, Always allow on a command allows that
exact command again in that folder, not anything that starts the same way,
and it's only offered for simple commands like `ls` or `grep`: one that
runs the repo's own code (`npm test`, `make`, `cargo run`) asks every
time, as the repo can change what it runs. On any thread, an always-allowed
command asks again if a file or folder it names has become a link since
(a pull can do that), so it can't be pointed at a file outside the folder.

What such a thread wrote for another thread to read later stays at the
access it was allowed at. If you raise the other thread before it arrives
(a report from a thread it started, a reply from a thread it started on
another Mac, a schedule it set up for that thread), its agent doesn't get
it: the thread comes to Needs you with a note saying what wasn't passed on
and where to read it, and a repeating schedule pauses until you resume it
(resuming it, or Run now, is your OK). A project's brief works the same way:
what such a thread changed in it with no card (no thread with more access
was in the project then) isn't put in the instructions of a thread with
more access, one you raise or put in the project later. That thread is told
the brief as it last stood at its access, with what you and threads with
that access changed since, and a line saying `read_project` has the newer
one. Once you've rewritten in the app what the other thread wrote, every
thread is told the brief whole again. And a thread you lower
while it's starting a thread or setting up a schedule makes neither.

A card shows the whole command. On the phone, one that's too long to read
there in full, one with anything but plain ASCII in it (an accent, an
emoji, an invisible or text-reversing character), one asking for more
access, or any file edit (the phone shows only its path) has only Deny:
allow it in the Threadbear app on the machine the thread runs on (the
card names it), which shows every line an edit writes and writes an
invisible character out by name (like `⟨U+2028⟩`). On a machine with no
Threadbear app of its own (none has connected in two weeks), such a card
couldn't be allowed anywhere, so it isn't put up: the agent is told to
do it another way, and a note in the thread says so.

A thread on another machine shows its real access in the composer
(Auto, Ask before edits and so on), or "Access unknown" while that
machine runs a Threadbear from before 18 Nov 2026. Click it on your main
computer to switch the thread to Full access, Auto or Ask before edits. The
other machine has to be online. Only you can: an agent asking is refused,
whatever its own access. Plan first is still picked on that machine, and so
is Full access while an email or other outside content holds the thread
back, as that's where you can see why.

### When an agent needs a password or a key

An agent that needs a secret (your Mac's administrator password for a
`sudo` command, an API key, a token) asks for it in a card in the thread
instead of in its reply. Type it into the card and click Save securely, or
Decline. You can answer it on your phone too, where it's sealed so only your
Mac can read it on the way through. The phone only sends secrets to Macs
it learned about from a pairing code, so if it says it doesn't know this
Mac yet, answer on the Mac, or pair the phone again from the code in that
Mac's Settings > Phone & browser.

It never goes into the chat: the agent gets a private file holding it,
which its commands can read for 24 hours, and then it's deleted. That's
not the same as hiding it from the agent. A command that prints the file
would put it in the transcript, so only give a secret to a thread you'd
trust with it.

If a key does end up in a thread's words, Threadbear takes out what it can
recognise before the text reaches your phone or the website, which show
`[REDACTED]` there; the Mac keeps every word. It goes by the shapes keys
usually have and the values in your `.env` files, so it won't catch
everything, and it can't read pictures. Treat a key that showed up in a
thread as leaked and replace it, since the AI provider has seen it too.
`tb status` says what this runner does.
