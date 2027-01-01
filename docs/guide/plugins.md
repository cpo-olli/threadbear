## Plugins: your own buttons and panels
<!-- slug: plugins -->

<!-- picture: /clips/plugins.mp4 alt: Plugins add buttons over the message box and panels beside a thread -->

A plugin adds buttons, panels and checks to your threads. It can add a section
to the list of them too, and a panel that's there whichever thread is open.
A button can run a command, like your tests, send the agent a
message you use a lot, or open a web page in your browser (App Store
Connect, say), without adding anything to the thread. The web page
buttons show on the iPhone too, over the message box, and open there. A panel
can show a web page, such as your app running on localhost, or a list. A
check runs a command after a turn, a typecheck say, and tells the agent if it
fails.

You don't need to write one yourself. In a thread in that folder, ask
"add a button that runs the tests" or "add a panel showing localhost:3000",
and the agent writes the plugin into the folder's `.threadbear/plugins/`.
Nothing in it runs until you turn it on, on the Plugins page.
[How to write one](https://github.com/mikecann/threadbear/blob/main/docs/writing-plugins.md)
has the format.

### The Plugins page

**Plugins** in the left bar (⌘7) has the plugins you've added and the ones you could:

- **Get a plugin**, at the top of the list, asks what you'd like Threadbear to do. Say it in your own words and it shows the plugins you have, or that are suggested, that would do it. If none does, or you'd rather have your own, **Make it** starts a thread where an agent makes one, for every project or the one you pick. It's kept in `~/.threadbear/plugins`, just for you, and turns up under Suggested when it's ready. Nothing in it runs until you turn it on. The page opens here unless a plugin needs you.
- The list has the ones you've added, then under **Suggested** the ones suggested by the repos in your projects or that you have a thread in, and any of your own listed in `~/.threadbear/plugins.json`. Pick one to see its screenshots (press a small one to see it big, and the big one to fill the window), what it's for, how you use it and how it works. One with no screenshots has a drawing of it in a thread, with made-up rows. For one that's a clone of a GitHub repo, **See it on GitHub** and **Suggest a change** are at the foot of its page.
- **Turn on** asks once: it lists everything the plugin will be able to do, with each command in full, and what it can't. Nothing runs before you say yes, and a list too long to fit is read to its end first. It's then on wherever it works, with no projects to pick: a Storybook plugin shows up in the threads of any project with a Storybook, and nowhere else. One a repo keeps in its own `.threadbear` folder works only in that repo, and says so. **Open a thread with it** takes you to one that has it, and **Open its panel** opens one that's in no thread. With more than one suggested, **Turn on all** beside Suggested lists what each can do and turns them on together (not one with Full access, which has a page of its own).
- **Add a folder** adds one of your own. Each has a switch, its earlier versions with **Go back**, and **Remove** at the foot.
- One that runs commands by itself, to fill its panel say, waits for you in each project: press **Start** and its name above the message box there, once. That way a project you've just downloaded can't have its code run by opening it. Turning the plugin off forgets where you've pressed it. (A panel that's in no thread needs only opening, in most projects: see below.)
- A check runs a command by itself after a turn that changed the files it's about, and tells the agent if it fails. In a thread without Full access it waits as a button above the message box instead, and a panel that runs a command to fill itself is only filled when you open it.
- A plugin can add a **section to your thread list**: pull requests waiting on your review, say. It sits below Running until you drag it somewhere else, folds and hides like the others, and has its count beside its name. It shows five rows, then the rest with **Show 3 more** (or however many there are), and isn't there when it has none. A row with an arrow opens a web page in your browser (its tooltip says which site), and one without opens a thread. Its rows aren't threads, so they never count on the Threads icon. It keeps itself up to date while your threads are on screen, as often as it said when you turned it on: right-click its heading for **Refresh** to do it now. A small warning beside the heading means the last try failed. Hover it for why, and how old the rows are. It's there from the moment you turn its plugin on, with no **Start** to press: what it runs, and how often, is in the list you said yes to. Its commands run in an empty folder, never in one of your projects. A plugin a repo keeps in its own `.threadbear` folder can't add one. Sections are only in the desktop app, for plugins on this computer: not on your phone, the website or another computer's threads, and on Windows one that runs a command can't.
- A plugin can also add a **panel that's in no thread**: the comments on your videos, or whether your servers are up. Its button is at the bottom right, in the same place in every thread and with none open. There's one of it: open it and it stays just as it is, scrolled where you left it, as you go from thread to thread, until you close it. Its tooltip says which project it's for and what it last found, and **Refresh** at the top of a list looks again now. If it runs that project's commands, they run once you've opened it, and from then on by themselves. In a project where no agent has worked with Full access, one you've just downloaded say, you press **Start** in the panel first, which shows each command and the project's folder (a page shows before that, with a line over it offering **Start** for its count). It's the same while an agent there asks before it runs things, and it's the same Start as the one above the message box in that project's threads. While an agent in that project asks before it runs things, the panel is only read when you open it or press **Refresh**, and it says so. One that's in no project has no Start: like a section, what it runs and how often is in the list you said yes to. It can't be pinned, as it's everywhere already, and these too are only in the desktop app, for plugins on this computer.
- A plugin can **use an account of yours** on another site: your issue tracker, say. What it asks for, and which sites it's sent to, is in the list you say yes to. Once it's on, its page has a card to **Sign in**, and so has its panel until you do. For a key, paste it in the box that comes up (**Make one at** the site's name goes to the page to get one). For a sign-in in your browser, the page opens there and the card waits, with **Open it again** and **Cancel**. Threadbear keeps the key or the sign-in on this computer and puts it on what the plugin asks those sites for, and the plugin never sees it. If the site stops taking it, the card comes back and says so. **Sign out** is at the foot of the plugin's page. It makes Threadbear forget it, but the site still has it until you remove it there. Removing the plugin signs you out too.
- One with no skills or MCP servers updates itself, and only asks when a new version wants to do more. The left bar's button gets a dot, **Review** shows what's new, and until you say yes you keep the version you have. **Stay on** that version and it stops asking until there's another.
- A plugin with skills or MCP servers is **Full access**: it can do anything you can do on this computer, and it waits for you to trust it again whenever its files change. A suggested one is only added, turned off, and turning it on warns you and lists what it starts.

### Buttons and panels in a thread

Buttons sit on shelves along the top edge of the message box, one shelf
for each place they came from, starting with a badge that says which: a
jigsaw piece for plugins, or one of the panels' (below). Buttons that don't fit go under a "+2" (or however many)
at the end, which lists them.

Each panel has a button on the right-hand rail. One that isn't a plugin's has
a small badge in its bottom corner (and on the panel's tab) saying where it
came from: a box for one built into Threadbear, and the project's
own icon when it's for one of the thread's projects' folders.
Hover over the button to see it in words.

A link in a panel's page to another site opens in your browser, so the
panel's page stays put; if the page moves on to another of its own pages, a
Back shows in the panel's bar, and Reload goes back to where it started. A
link in a reply to a panel's own site (a Storybook story, say) opens in that
panel; ⌘-click it, or use its right-click menu, to open it in your browser
instead. Closing a panel, or picking another thread, pauses anything it's
playing. A panel's address can carry the thread it's beside, as
`{threadId}`, and an agent that has changed a panel's page can have it load
afresh as it shows you (`show_panel` with `reload`). The desktop app shows a
panel's page, and the Convex dashboard, with the same Chromium it draws
diagrams with: until that's installed the panel asks for it (Install web
runtime, or Not now) and has Open in browser, and there a link to another
site always opens in your browser.

To tell the agent what to change on a panel's page, press the pin on the
panel's bar and click anything on the page to pin a note to it (Return
saves a note, Esc drops it). Use page switches back to clicking through the
page as usual, with your pins kept, and Esc in the page switches between
the two. Send, on the page or the bar, puts the notes in the message box
with a picture of the page and its numbered pins. Each note names the
element under its pin (its words and, in a React app, its components), and
on Storybook the story and its file, so the agent knows what you meant.
Nothing goes until you send the message.

While a panel beside the thread shows a Storybook story, a chip over the
message box names it, and your next message tells the agent which story
you're looking at and its address. Click × on the chip to leave it out.
Either way the chip comes back only when you move to another story.

A thread in a Convex project gets a built-in Convex panel: the
deployment's own dashboard (data, functions, logs and so on), with a menu
to switch between Development and Production. A project set up on a
local deployment (the one `npx convex dev` runs on your Mac) shows that
too, as Local, while it's running; when it isn't, the panel says how to
start it, and the menu still has the cloud ones. It uses the Convex CLI on
the thread's Mac, signed in to your Convex account. If that isn't signed
in, the panel says so and has a Sign in to Convex button: your browser
opens Convex's page to approve it (for a thread on another of your Macs,
it opens on the Mac you're at), and the dashboard loads by itself once you
have. If the signed-in account can't reach the project, Sign in as someone
else switches to one that can.

On a Mac, a thread in an Xcode project gets a built-in Simulator panel, with a
picture of the running simulator. Click it to open Simulator.

A project's page has its own panels on the right-hand rail: the built-in ones
for its folders, and the ones plugins add to its threads.

### Setup and hooks

Two things a repo can bring with it run code on your computer, so they're not
used until you've read them and said yes. They wait in **Setup and hooks**, in
the thread's ••• menu when its folder has either (on a project's page, in the
page's), and a chip above the message box says when one is waiting.

A repo can have a script that sets up each new thread's own copy of its
code, named in `.threadbear/worktree.json`: the chip says "Setup script to
trust". Open its files to read them first. You say yes once for the repo, and
that covers each new worktree's copy. An agent writing one for you doesn't
count as your yes. To stop trusting it later, run
`tb untrust-patches <thread id> <repo>/.threadbear/worktree.json`.

The setup, and its teardown, each have to be one script in the repo with plain
words after it, like `./scripts/setup.sh --fast`. One like `cd scripts &&
./setup.sh` or `npm run setup` never runs, and Setup and hooks says to put the
steps in a script. That script, and what it runs in turn (another script, a
package.json script by name, a Makefile), are approved when you trust the
repo, and one that changes asks again, saying which files changed, in which
commits, with the changed lines. A script that runs something worked out as
it runs (`eval`, `bash -c "$x"`, `curl ... | sh`, a command in a variable)
can't be covered, so a setup naming it never runs, and Setup and hooks
says which line.

A thread in Ask before edits, Auto or Plan, or Codex or another agent
below Full access, can't write a `.threadbear` folder with its edit
tools, and in Auto Claude's safety check is told not to write one. Its
shell commands aren't confined, though. Where one could have changed that
folder (on Linux and Windows while a Claude thread is below Full,
and anywhere while a Codex turn has extra access or another agent runs a
command you allowed), the repo's setup waits for you
again, saying "Changed while a thread without Full access could have
written it". On a Mac, a Claude thread's shell command below Full can
change it without that being noticed, so for work you don't
trust, use a separate machine or a cloud runner.

A repo's own Claude Code settings are asked about the same way. When its
`.claude/settings.json` or `.claude/settings.local.json` has hooks, a
status line or another command Claude runs by itself, or environment
settings (`env`, which can change where Claude sends your messages and
login, like `ANTHROPIC_BASE_URL`, or which keys it uses), or its
`.mcp.json` starts an MCP server, or one of its agents, skills or slash
commands has hooks or MCP servers of its own, Claude starts without those
until you trust them: the chip says "Hooks to trust", Setup and hooks lists
"Claude Code settings" with the files and the scripts they run, and the
thread says they were skipped. In a thread set to "Ask before edits" or
Auto, its permission rules that let tools run without asking (allow
rules, extra folders, a default mode, the sandbox, a skill's
`allowed-tools`) wait too, and Setup and hooks lists what they'd allow; in Full
they change nothing, so they don't ask there. The rest of the folder's
settings (deny rules, a model) and its CLAUDE.md still apply; its own
skills, agents and slash commands, and CLAUDE.md files in the folders
above it, wait too. Trust them and your next message starts Claude afresh
with all of it, carrying on the same conversation. A change to them, or
to a script they run, asks again; ones the agent writes for you on Full
access are trusted as it wrote them. Ones that run something Threadbear can't
check (a package by name with `npx`, `python -m`, a formatter or test
runner that loads its own config and tests, a script that imports code by
a name worked out as it runs), or allow Threadbear's own tools,
can't be trusted at all, and Setup and hooks says why. Settings with none of this
in them never ask.

Once trusted, they load in every mode, Ask, Auto and Plan first
included, as they do in Claude Code.

### What happened to patches

Until 29 December 2026, a repo could give its threads buttons, panels and checks
with code in a `.threadbear/patches` folder. Those were called patches.
Threadbear doesn't run them any more. Plugins do the same jobs.

Patches had to go because of how much you had to trust them. You said yes to a repo
once, and from then on its patches could do anything on your computer that you can,
including ones added later. A plugin lists what it can do before you
turn it on, and asks again if an update wants to do more. Opening a repo never turns
one on. A plugin also needn't be tied to a repo, so you can keep one for yourself or
share it.

If any of your folders still has patches, nothing in them has been changed or deleted.
They're under **Old patches** at the end of the Plugins page's list:

- **Make them plugins** starts a thread that does that for you, and you turn the
  plugins on when they're ready. To do it yourself, see
  [Turning an old patch into a plugin](https://github.com/mikecann/threadbear/blob/main/docs/writing-plugins.md#turning-an-old-patch-into-a-plugin).
- **Hide** takes the folder off the list and leaves its files where they are.

A patch that set up each new thread's own copy of the code is now
`.threadbear/worktree.json` (Setup and hooks, above).
