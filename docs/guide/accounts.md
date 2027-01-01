## Accounts, pools and Usage
<!-- slug: accounts -->

<!-- picture: /docs-img/usage.webp alt: The Usage panel: how much of each login's limits your threads have used -->

Threadbear uses the Claude Code and Codex logins already on your Mac: the
Claude Code login in `~/.claude` and the Codex login in `~/.codex`. It never
reads their passwords or tokens. The account and model a thread runs on are
small menus on the composer. Whatever you picked last is what the next
thread starts on.

Once a thread has run a turn, a small ring beside the send button shows
how full its context is: how much of the model's window the conversation
takes up. It turns orange when it's nearly full, as Claude and Codex
compact the conversation by themselves soon after. Click it for the
tokens used out of the window, the model and login the thread really ran
on, and what it has cost so far. On a Claude thread it also shows what
fills the context, as Claude's `/context` counts it: the conversation,
memory files, skills, tools, the system prompt, MCP servers, the room
Claude keeps for compacting and what's free, with the tool definitions it
loads only when needed listed below. Claude is asked when you open it and
when you click its refresh button. Once a thread has sat idle for half an
hour its Claude has stopped, so it shows the last breakdown and how old
it is until your next message.

A Claude thread keeps its conversation in the provider's prompt cache for
about an hour after its last model call. Wake a long thread after that
(your message the next morning, a schedule, a report from a thread it
started) and the whole conversation has to be read in again, which on a
thread past 200k tokens costs about three times a warm turn. So a Claude
thread with 200k tokens or more of context that has been idle for over an
hour and five minutes compacts first: Claude Code summarises the
conversation, asked to keep what was decided, what you asked for that
isn't done, what's still running or waited on, the files, branches and
threads involved, and how you said you want the work done. Then your
message runs on the summary, in the same turn. It takes a minute or so
before the turn starts, and a quiet line in the thread says it happened
and why. Messages you send meanwhile show a clock until it's done, then go
into the same turn after the first, as they would have without it. A thread
that's still warm, a shorter one, a slash command and Codex threads are
left alone.

To add another Claude account, such as a second subscription, open Usage
on your Mac and click **Add a Claude account** at the bottom of the Claude
card. It opens Terminal to sign in, then makes a token so the login lasts a
year. The row waits until you've signed in, and the account then shows in
Usage and the account menu. If you've made pools of your own it starts
under Not in a pool: add it to one in Settings > Pools.

Cancel, closing Terminal or 15 minutes without a sign-in stops the wait. An
account nobody has signed in to isn't listed anywhere and no thread is given
it. The next time you add one, it carries on with that sign-in. If you
finish it in Terminal after cancelling, or with Threadbear closed, the
account turns up by itself.

The row is only there when the app and its runner are on the same Mac and
both up to date. The app on Windows and Linux doesn't have it yet. There, for a Codex
login, or to add a Claude one by hand, give it a folder of its own
under `accounts` in Threadbear's data folder, named `codex-1` or `claude-1`
(then `claude-2` and so on), and sign in there in Terminal:

```
CLAUDE_CONFIG_DIR=~/Library/Application\ Support/Threadbear/accounts/claude-1 claude
```

then type `/login` (for Codex, `CODEX_HOME=<the folder> codex login`). It
shows up in the account menu within a few seconds. A Codex login's threads
get the same instructions, hooks, skills and settings as `~/.codex`: the
runner links them in before its first thread starts.

Already have a Claude folder you sign in to by hand, such as
`~/.claude-personal`? List it in `runner.json` rather than moving it:
`"claudeLogins": [{ "id": "claude-personal", "dir": "~/.claude-personal" }]`.
The id is optional (it defaults to the folder's name without the dot).
Write the path exactly as you do when you sign in (`~` is fine), trailing
slash or not: Claude names its Keychain item from that exact string, so
another spelling reads as signed out. Restart the runner after editing
the list; a folder that doesn't exist yet appears once it does.

To drop a login you no longer use, such as one whose plan has lapsed, add
its id to `hiddenLogins` in `runner.json` (`"hiddenLogins": ["claude-main"]`)
and restart the runner. It goes from the Usage panel and the account menu,
and its sign-in stops putting a dot on the Usage button. Take it out of
any pool first.

If a login stops working (you signed out, or its sign-in ended), the
thread's turn fails and a line above its messages says so, naming the login
and its email ("claude-1 (you@example.com) is signed out."). Sign in… opens Terminal on that login's own sign-in, and Send
again sends your last message again once you're done. A thread in a pool
moves and carries on if another login can run it. If you picked a
specific model, it goes to a login that offers it, or falls back to another
model in the pool when none can.
A schedule pinned to a signed-out login runs on another login in a pool
that login is in, and its thread says which. If no pool has another login
for it (a login kept apart for work, say), the run fails once with the
sign-in line, and later runs wait, rather than adding a failed thread each
day, until you sign it in or archive that thread.

From Claude Code 2.1.325 a Claude sign-in only lasts 28 days and can't be
renewed by itself. Three days before one ends, its row in the Usage panel
says "Sign-in ends" with the day, the Usage button gets a dot, and its
tooltip names the login; a signed-out login shows "Signed out" there.
Either way the row has Sign in…, so a scheduled job on that login doesn't
fail overnight. Once it's signed back in, confetti pops from its row
(or from the thread's sign-in line) if you're looking at it. Threadbear learns this from each login's own
`claude auth status`.

If a thread's login is missing, Threadbear names the runner that needs it.
For example, if your thread runs on Cloud, sign in to Codex on Cloud
(Settings > Runners) and send your message again. Signing in on your Mac only changes the
logins available on your Mac.

To stop signing in every month, a Claude login's row in Usage has
Year-long token…. It opens Terminal on `claude setup-token` for that login:
sign in once, and from then on the login runs on a token that lasts a year.
Threadbear keeps each login's token in a separate file under `secrets/`
in the runner's data folder. It moves older tokens there automatically
and gives each token only to that login's Claude Code. The row then says "Year-long token
until" the day, with a burst of confetti if Usage is open, and three days before that it warns as a sign-in does, with
New token…. A token can only run models, so claude.ai's own connectors and
Remote Control don't work on that login; MCP servers you set up yourself
still do, and so do the usage numbers. To go back to signing in, remove that login's `claude-year-…json`
file from `secrets/`. The file's `madeAt` date is one year before the
expiry shown in Usage.

A login on another of your machines (a second Mac, a Linux box, a Windows PC) gets
one from Settings > Runners: open that machine's card, and its Claude logins
are listed under its figures, each with Year-long token…. Your browser opens
on claude.ai's page for it; click Authorize, then Copy code on the page it
ends on, and Paste code back on the card. That machine makes the token and
keeps it, and it never leaves there. It needs `python3` on that machine,
and your main Mac's app (it goes through your Convex backend).

Or skip signing in there at all: a year-long token works on any machine, so
that machine's card in Settings > Runners also has Use this Mac's Claude
logins. Switch it on and your main Mac sends its Claude logins that have
year-long tokens there, each sealed so only that machine can open it, and
they show in its list of logins straight away. A renewed token goes again
by itself. Logins that are hidden, have a note (like "Convex work only"), or
are only in pools tied to folders stay on your main Mac. A login already
signed in on that machine with the same email is left as it is. Switch it
off and that machine removes the logins it got this way, and nothing else.
A machine that's offline gets them when it's back.

The sign-in command comes from the runner's provider list, so Cursor opens
`agent login`, for example. Sign in… is offered only when the login's own
details can be read.

A Claude login whose paid plan has run out (it's back on the free plan,
which has no Claude Code) shows faded with "Plan ended" in the Usage panel,
with no numbers, reset or Sign in…, and pools pass it over. Threadbear
learns this from the plan the CLI last saw for that login, which it checks
about once a day while it runs there.
If a runner sends an unreadable thread field or
row, readable threads still appear. An empty or partly unreadable local list
keeps the previous rows and their Terminal shells until a complete list arrives.

If Claude stops with a safeguards refusal, a small box above the message
field offers **Continue with Codex Sol**, when Sol is available on a Codex
login with room. Clicking it moves this thread to the latest Codex Sol model
and asks it to continue, with the conversation carried across. It pins the
thread to that Codex login. Anything you've typed in the message field stays
there. The switch happens only when you click.

Threadbear checks for a new stable version of its own Codex every five minutes.
With automatic updates on, it verifies the download and checks that Codex still
supports the commands Threadbear uses before switching. Running turns finish
on their current version.

Opening the desktop model picker refreshes local Claude, Codex and OpenCode
models in the background, at most once a minute per login. After a Claude or
Codex update, Threadbear checks that provider's models again straight away.
For another machine the picker reads its latest synced list.

For a long task, choose a Codex model that offers Persistent mode, such as
GPT-6.3-Astra. Type your message, then click the small arrow on Send or
right-click Send and choose **Send once in Persistent mode**. This sends
the message immediately. It can run for hours and use more of your login's
allowance. The next message uses your usual effort.

The option appears when starting a turn on this computer, including the
first message of a new thread. If an older thread already has Persistent
set as its effort, choose an ordinary effort in the model picker to turn
it off.

OpenCode, Cursor and Grok, and other agent CLIs that speak the Agent Client
Protocol, get threads of their own too. If one is installed and logged in
it turns up as a login and a pool, with its models in the picker. In the model picker, pools sit across the top, the chosen pool's providers down
the left, and that provider's models on the right (search looks across
every provider in the chosen pool). A pool lists every model any of its logins
offers. One that only some of them offer says which, such as **Only on
claude-1**, and picking it moves the thread to a login that has it. Hover any model and click its star to keep
your favourites under the ★ tab at the top of the provider rail, across all
providers in the active pool (synced across your Mac and phones, along with
your last-used pool/model picks, recent slash commands, accent colour and
dictation words); each provider's default model is marked Default.
When any login isn't in a pool, a **No pool**
tab appears after a divider so you can still pick its models and pin the thread
directly to it (or choose a specific login from the inline pills at the foot,
which stay on one row with `+N` to expand when a pool has many logins). OpenCode's
free models work with no login; Cursor needs `agent login` first, and Grok
`grok login`.
Gemini on a Google AI plan (Pro or Ultra) runs through Google's own
Antigravity agent. The `agy` command (Google's Antigravity CLI, which
installs to `~/.local/bin/agy`) is found by itself, and on Ultra it also
runs Claude Opus and Sonnet from your plan. Sign it in once by running
`agy` in Terminal. Or download the older `agy_acp_server.par` from the
[ACP Registry](https://agentclientprotocol.com) (1.4.5 works; it has only
Gemini models) and set its path as `antigravityPath` in `runner.json`; that
path, when set, is used instead of `agy`. Threadbear can't sign either in
for you yet: the login shows up once `~/.gemini/antigravity-cli/cache/onboarding.json`
(for `agy`) or `~/.gemini/antigravity-acp/acp_token.json` (for the `.par`)
exists. It then shows as a Gemini login with your plan's models. Usage
shows the plan's Gemini and Claude and GPT limits apart, and a thread waits
only when its own model's group is out. Every tool it uses asks Threadbear
first, and reads inside the thread's folder go ahead.
Everything the agent wants to do comes through Threadbear first: on Ask and
Plan first you get the usual cards, Auto sends cards whose full action is
shown past the card reviewer first, and Full access goes ahead without them. A folder's own OpenCode config and plugins aren't
read in these threads. These threads end with the same Done and Needs you
cards as Claude's: a turn that finishes without calling `end_turn` is sent
back once, in the same turn, to call it, so its follow-ups and task list
reach the card. Codex threads get the same follow-up (not after `/compact`
or `/review`). An agent that doesn't take MCP servers over HTTP never gets `end_turn`, so
its card is still read from the reply. Cursor can't be told to always ask, so its Ask, Auto
and Plan first threads run in its read-only modes and can't change
anything; to let Cursor change files, use Full access. Cursor also won't
open a folder you haven't trusted in it. A Full access thread trusts its
folder for you, as answering Cursor's own question would, and the folder
stays trusted. An Ask, Auto or Plan first thread in a folder Cursor doesn't
trust stops before Cursor starts and says so, as a trusted folder's own
Cursor settings take effect before anything asks you: use Full access, or
run `agent` in the folder in Terminal and pick Trust this workspace. Grok's own settings
(including your `~/.claude/settings.json`, which it reads) can tell it to
go ahead by itself, so Threadbear starts it with a hook of its own that
sends every write, command, web search and MCP tool call to you first,
whatever those say; reading files inside the thread's folder goes ahead,
and reading outside it asks. If Grok didn't load that hook (a folder's
`.grok/config.toml` can turn plugins off), the thread stops before Grok can
do anything. A folder you've trusted in Grok runs its own Grok hooks, which
could act before anything asks you, so there (and in your home folder, which
Grok always trusts) Grok threads need Full access;
take the folder out of Grok's trusted folders (`/hooks-untrust`) to use Ask
or Auto. Denying a card ends Grok's turn, as it does in Grok's own app. Grok,
Gemini and OpenCode models that support effort levels each list theirs in the
model picker, and the effort you pick is the one the thread runs at.
You can pick an OpenCode model while Threadbear checks its effort levels.
Previously known levels stay available during the check. Small jobs (titles,
summaries, the librarian and fuzzy Wake when…) run on the pool you pick in
Settings > Models, trying Claude first, then Codex, then Grok or OpenCode
logins in that same pool when a provider is out of room, or in any custom
provider order you drag them into in Settings > Models. Grok logins show their plan's room in
Usage, read from Grok itself (its weekly share and when it resets, a minute
after the runner starts and after Grok turns). When a Grok login runs out
of balance, the thread says so in plain words ("grok-main is out of Grok
usage...") and is treated like a Claude login at its limit: the login
counts as out until its week resets or a recheck finds room again (every
10 minutes, so a top-up is seen), and a pool thread moves to another login
with room in its own pool, or waits for room. Cursor shows its usage only once
you give it an API key, and OpenCode shows what it has spent rather than a
limit (see Usage below). None of these have a sandbox or
going back to an earlier message yet, and Threadbear only updates
their CLIs when you press Update in the Updates panel.

**Settings > Models > New threads** sets the default pool, model and reasoning
for new threads. Pick a provider's tab (Codex, Claude or another login), then
choose its model with the usual model picker and its reasoning level. Levels
follow the selected model; a provider without reasoning controls says so.
Use provider defaults clears that provider's model and reasoning choices.
Changes save automatically and take effect for new threads straight away.

Once you save here, a model, reasoning level or pool you pick in a new thread's
message box is for that thread only. The next thread goes back to these saved
defaults. A folder with its own pool still starts there, and existing threads
keep their settings. Before you save here, Threadbear keeps its previous
last-used behavior. Background jobs have their own settings below.

Titles, the librarian and Wake when… run on any small-job provider in the
pool you pick in Settings > Models (Claude, Codex, Grok or OpenCode); with
none picked or no supported login in the pool, threads keep the first line
of their first message as their title.

If an agent changes a thread’s login or model, open **Login changed** or
**Model changed** in the conversation to see what changed and when. On
the same machine, the note also names the thread that asked for it.
Your own picks don’t add a change note. Automatic switches show the
pool and time in the note that explains the move.

Logins are grouped into pools, one for Claude and one for Codex to begin
with (Settings > Pools). Picking a model starts the thread on a login
that offers it. A pool kept for certain folders is where new threads in
them start; picked for a thread anywhere else, it's for that thread only,
and the next one goes back to your usual pool.

To keep a folder's work on certain logins, such as a client's on local
models only, switch on **Keep their threads on this pool** under that pool's
folders. Those threads then only ever run on that pool's logins: when it runs
out they wait, and neither you nor an agent can move them to another pool or
another machine. A thread there that's on another login goes to the pool at
its next turn, and one that later moves to another folder stays kept. It's
about which logins do the work, not privacy: the threads still sync to your
phone and other threads can still read them, so mark the folder private in
Settings > Models too if the librarian and small jobs should stay out.

A new thread in a pool starts on the login with room whose
weekly limit resets soonest, so a week's leftover gets spent before it's
lost rather than draining the login with the most room. A login is used
until it's all but out (under 1% left), so none of a week goes to waste. When
the one it's on runs out, before a turn or partway through one, it moves to
another login in the pool with room, and carries on from where it was. A
line in the conversation says so each time: the login it moved to,
the one that ran out, and when that one is back (for a thread on another
of your machines too, and on the phone and the website). When a turn runs
out partway through, it's one amber note where that turn stopped, naming
what ran out and what the thread is on now: "Out of Claude · now on Gemini
Neon", say, when a Google login's Claude allowance runs out (Google keeps it
apart from Gemini's) and the pool carries on with Gemini on the same login,
or "Out of room · now on claude-3" when a whole login is used up. Before it
turns to Gemini, the thread tries the pool's other Google logins with Claude
left, then its Claude logins with room for the same model, where it stays
("Out of Claude on Google · now on claude-3"). Open it
for what happened in a sentence, the model or login before and after, and
when what ran out is back. **Move to…** in it opens the model picker, to put
the thread on another login, pool or model, and on the Mac and the website
**Open Usage** shows each login's room. The agent's own message saying it ran
out (Antigravity's "Third-party quota reached…") isn't shown as its reply, nor
in the error. A thread with Carry on by itself set to No (pinned, or in a pool
with no login left) gets the same note when it stops, saying when it's back ("Out of Claude · back Thu 2:36
pm"), with Move to… to carry on somewhere else now. When
no eligible login has room, the thread waits for a limit to reset. If
you picked a specific model, it moves to another login that offers it.
When none has room for that model, it falls back to the next model with
room: first on the same provider (Opus when Claude's Weekly Fable runs out,
say, on the same login), then the next provider in the pool. A pinned
thread waits for its own login's limit to reset. Either
way, the box at the top of the message field says what happened and offers
Continue now: it opens the model picker on the pool with the most room,
its logins listed, and whatever you pick there carries on at once, from
where the thread stopped. Set its Carry on by itself to No and the thread
waits for your next message instead.
When a Codex login it would carry on with has a usage reset left (Codex
gives out free ones, listed under Usage limit resets in its settings), the
box also offers Use a reset: it restores that login's 5-hour and weekly
limits at once, spending the reset that expires soonest, and the thread
carries on. Threadbear never uses one by itself.
You don't have to wait for a thread to stop to hear about one, though.
When a login with a reset left is out of room, or its soonest reset
expires within 3 days while it has used more than 30% of its week (so
using it still buys something back), Threadbear says so quietly where you
already look: the Usage button gets a dot and its tooltip names the login,
the login's row in Usage says how many resets it has, even when the row
is shut. You can also see the count in the message box's login lists.
For Codex, Use a reset redeems it in Threadbear. For Claude, Open Claude
Usage opens Claude's settings in your browser. Check which login is
active there, then choose Reset for free. A Codex subscription shares one
count across machines, so a reset used on one counts on all. The hint goes
when the runner sees the login has room again, the count drops to zero, or
the next reset expires. `tb accounts` and `list_accounts` say it too.
A Codex login that reads as used up is asked for its limits again every
10 minutes (free, no turn), so a reset you use in Codex itself shows up
here within minutes and that login is used again.
Picking a model on another login from the model menu after a limit stop
(a Codex one when Claude is out, say) carries on straight away too, on
the model you picked. When the thread is idle otherwise, it says the new
model takes over from your next message, as nothing runs until then.
The first time a pool has a second login, a card by the composer says
what pools do.

Your pools stay in the order you put them in: drag a pool's row (it has
three bars at its end) onto another's in Settings > Pools and it takes
that place, the rest shifting along, saved as soon as you let go. Let it
go back on its own row, or clear of every row, and the order stays as it
was. Usage shows its pool cards in that same order, so the pool you lean
on most is at the top of both.

With more than one machine, they all share the same pools, so you set them
up once from Settings > Pools on any of them. A pool knows its logins by
email, and each machine uses the ones it's signed in to: a pool of three
Claude logins is just one on a server signed in to one of them, and a pool
none of its logins are in doesn't show there. Two logins on one machine
signed in to the same account (two config folders, say) are told apart
there by which login you picked, and Settings > Pools shows the login's
note or id beside the email; other machines still match them by email.
`tb accounts` says when two logins share an email, and `tb accounts --json`
gives every login with the room it has left (each limit's percent and reset,
merged from all your machines' readings), for a script to check. A login signed in on several
machines is one subscription, so each machine shows the newest reading of
its room from your first Mac, and one that hit its limit there waits on
the others too. A Mac with a key of its own gets your first Mac's readings of only the
logins you list for it there: `tb runner logins` shows each one's list
beside the logins it says it has, and `tb runner logins <runnerId>
claude:you@example.com` sets it. Your first Mac goes by its own readings,
never that Mac's.

Usage, the honey pot near the bottom of the left-hand rail (it's filled to the
average room left across the open thread provider's main logins in its pool,
or its own login if pinned; other screens show the active/default pool), shows how much room each login
has left before it hits its limits: the weekly one, and the 5-hour one for
logins that still have it (Claude Team does, Max plans don't any more).
In Settings > Pools, each included login has a Backup checkbox. Grok and
OpenCode start as backups; you can change that per pool. Backups stay out of
the pot, and OpenCode always gets its own pay-as-you-go line. A thread running
on a backup leaves the main pot empty and says what it is using on hover.
The tooltip shows one line per provider, ready counts, and the next known
reset. Signed-out logins and ended plans do not count; unknown usage contributes
no honey. The tooltip distinguishes a short block from an empty week and
uses reset times from the provider, without burn-rate predictions.

If Claude reports an individual spend limit while the week still has room,
Threadbear allows another attempt after 30 minutes unless a known limit
gives a reset time. The spending cap can still refuse that attempt: each
refusal in a row doubles the wait, up to six hours. The wait covers the
whole login, whichever model the turn ran on, and lasts its full length:
usage readings measure the plan's windows, not the cap, so one that shows
room doesn't end it. Other machines that get this Mac's readings for the
same Claude login use the same retry time once they pick up the reading.
They check every five minutes.

Threadbear checks Claude usage a minute after it starts, then about
every ten minutes if the numbers need updating. This picks up work in
other apps without spending tokens. A year-long token needs a regular
Claude sign-in with the same email on this machine for background checks.
Without one, its bars still update from turns and shared readings.

Opening Usage checks Claude, Codex, Grok, Gemini and Cursor logins it
hasn't read in the last minute. The refresh button at the top checks
again and updates the token counts. When a reading is over fifteen
minutes old, the row says when it was taken ("Numbers from 11:55 am").

At the top it shows what you've spent: tokens today (and what a usual day
had spent by this time), in the last hour and over the last 7 days, with a
chart by the hour or by the day, each login in its own colour. The menu on
the chart picks Today, 7, 30, 90 or 365 days, or All time, and the third
number follows it. 90 and 365 days go by the week, and All time does too
until there's more than a year, then by the month. Token counts are kept for
good, starting with what your agents' files still had when Threadbear first
read them (up to 91 days). Hover a bar
to see who spent what. The tokens are read from the Claude, Codex,
OpenCode, Grok and Gemini (Antigravity) files on your Mac, so work done
outside Threadbear counts too; the first read takes a minute or so after the runner updates.

Below that, each pool has a card with a row for each login in it: a ring
with how much of its week is left, the provider's logo and the login, and
one line saying how it stands: in red, that it's used up and when it's
back; in orange, how early it will run out; in green,
how much of the week will go unused, so it's worth leaning on that login;
otherwise that it's on track, or when it resets. At the right is what it's
spent today.

On the new-thread page itself, your pools sit as a compact strip directly
under the message box, grouped by pool, with each login's provider logo
beside its name and slim bars for its 5-hour and weekly limits (calm grey
when empty, full numbers and reset times on hover; clicking a login still
pins the new thread to it). Along the bottom edge is a collapsible activity
horizon showing your thread counts (opened, closed, opened vs closed,
started by you) and token counts (total, input, output, input vs output) in
your Appearance accent colour: expand the floating pill to switch between
the full-width calendar **Grid**, transparent **Tiles**, **Bars**, and
**Graph**, break activity down by project, model, provider, pool or account,
and pick the date range and periodicity (hour, day, week or month). The
numbers above the chart add up what it shows: pick **Active** and "opened
(all time)" is every thread you have, pick **Last 7d** and it's the week,
and an hourly chart counts its last 24 or 48 hours. Tokens are counted for
Claude, Codex, OpenCode, Grok and Gemini (Antigravity) logins, going back
about 90 days. Your choices are remembered across launches.

Click a row to open it. Under it is a small chart of the last seven days,
rolling, with the days along the bottom: last week's readings stay on it
after a reset, and your current pace is dashed on to the next reset. Then
the 5-hour window as a small chip, where the login has one, and the
login's buttons. Hover the ring, the status line, the chart or the chip for its rate and exact times. In a
week's first half day the pace is the week before's, as a busy first hour
says little. A refill near the end of that week leaves the earlier measured
pace available; with no week before to go by, the line just says when it
resets. If a login's last two weeks of tokens show its weekends are quiet
(a weekend day using under a quarter of a weekday's), its week's pace is a
weekday's and the weekend counts for only what it really uses: a busy
Friday isn't said to run out on Sunday, a quiet Sunday doesn't make the
week look slow, and the dashed line goes flat across the weekend. The
rate's tooltip says "on weekdays, with quiet weekends" then. A sign-in
that's ending or has ended shows under its row even when it's shut.

A Gemini login on a Google AI plan shows the plan's 5-hour and weekly
windows, which Threadbear reads from Gemini's own `/usage` every 10 minutes
and after each Gemini turn (it costs nothing). The plan's Gemini models and
its Claude and GPT models have separate limits, so each gets a row of its
own, with its own ring, 5-hour chip and Limit reached: one running out leaves
the other's models running.

A Cursor login shows how much of its plan's included usage is used this
period (weekly or monthly, as Cursor says), read from Cursor every 10 minutes
and after each Cursor turn, with its account's email as its name. It needs a Cursor API key, as Cursor's CLI
doesn't say: make a User API key at cursor.com/dashboard/integrations, and
save it in a file named `cursor-api-key` in the `secrets` folder of
Threadbear's data folder (`~/Library/Application Support/Threadbear/secrets/`
on a Mac), readable only by you. Threadbear only uses it to read your usage.
Without one, the Cursor row says "Needs a Cursor API key".

A login with no number yet says why on its row, with a dashed ring: a
Claude, Codex or Grok login Threadbear hasn't read yet; Gemini,
before its first reading; Cursor, with no API key; or OpenCode, before any
spend is recorded. Once
OpenCode has run turns, its row replaces the dashed ring with today's
rounded dollar badge, shows today's and this week's estimated API spend
inline, and opens to a 7-day daily dollar bar chart with a breakdown by
upstream provider and model (such as Google vs OpenCode and free models),
read from OpenCode's own local database without changing it.

A Claude login with a limit of its own on Fable shows that week too,
"Weekly Fable", with its own chart beside the others, as Claude Code's
`/usage` does. Running out of it only stops Fable: the login can still run
other models, so it never makes a login look full. If you don't use Fable,
turn off "Show Weekly Fable" in Settings › General › Usage.

The panel's two settings, "Show Weekly Fable" and "Tell me when a week's
about to go unused", are also in a menu on the button at the right of its
header, each ticked while it's on.

When a login's week will go partly unused (the green line), its open row
has **Find work for it**. It starts a thread on that login that looks through
your projects and threads, suggests 2 to 4 jobs worth spending the rest of
the week on (a deep review, the tests a report said were missing, rough
options for something you're exploring), and asks before starting any.
Each one you say yes to starts on that login, so it spends the week that
would otherwise go to waste. Pressing it again while that thread is still
open takes you back to it.

That original thread collects the results too. It links to each independent
job's full report, waits for the jobs that are still running, then reads
their reports and gives a dated digest here. The jobs stay in your inbox
when they finish, and their reports still open from those links after you
archive them; desktop Highlights also lists **Threads it started**.

Each batch gets at most one fallback check, two hours after launch. If
everything is accounted for earlier, the agent cancels the check. Otherwise
it reports what is ready and what failed, stopped, needs you or is still
pending, then closes that collection round. Unfinished jobs carry on;
ask the original thread to collect them again later. This is guidance to
the agent using ordinary waits and schedules, not a guarantee against
duplicate summaries after an interrupted session. A repeat nudge does not
approve or launch the same jobs again.

Threadbear also does this by itself, with "Tell me when a week's about to
go unused" in Settings › General › Usage (on to begin with). A day before
a login's week resets, if at the rate it's going 30% or more of it would be
left, the same thread turns up in your inbox, and once more 8 hours before
the reset as a last call if 20% or more would still be left. It never
starts the jobs without asking.

### Review by another lab

When a thread changes code (five lines or more, not counting docs) and
finishes with nothing for you to do, Threadbear has another lab try to
break the change: Codex reviews a Claude thread's change, and Claude a
Codex one's, to begin with. Settings › Code review has two
lists. Every change lists who reviews, in order: drag them into the order you want, add a
reviewer by picking its model (Grok's, say) from Add Reviewer, which opens the same model
picker as the message box, and change each one's model and effort from its own. The first that isn't the thread's own provider and has a login
with room does the review, so when one runs out for the week, the next
takes over. A reviewer that only finds out it's out once it starts (a
spent Grok balance, say) hands the review to the next with room straight
away, and its login is passed over until it has room again (on a panel,
to a lab not already on it). You can list a provider more than once on different models.
Gemini reviews through the Gemini login on a Google plan (above), or
through OpenCode: give OpenCode a Google AI Studio key
(`opencode auth login google`) and its Gemini models show up under
OpenCode once the runner restarts.

For a big change (150 lines of code or more) or one to code about
sign-ins, passwords, secrets or payments, a review panel can look at it
instead: the reviewers under Big or risky changes, each on its own model
and effort, review at once, each in a thread of its own. A provider can be
in both lists, and one only on the panel (Gemini, say, which is paid for
every token it reads) never reviews a small change. Your thread waits for all of
them and gets their findings in one numbered list, each saying who found
it, and the round only passes if none of them found anything. Smaller
changes still get the one reviewer, so the panel's cost goes where it
pays. With fewer than two of the panel able to review, the one
reviewer does. `"labPanelLines"` in `runner.json` changes the 150. The review runs in a thread of its own in the same folder, with
the same permissions as the thread it reviews (Ask before edits for a Plan first thread), and is told not to edit
anything. Your thread says who is reviewing and waits. The reviewer gives a
verdict: a list of concrete findings, or nothing that holds up. Then your
thread wakes with them as a live checklist in the thread: one row per finding with
its severity dot, clickable file and line, and claim (click a row for the
reviewer's case and what the agent did about it, and Full reply for the
reviewer's own words). Your thread is asked to answer each one before it finishes,
and anything left for you comes as a question. Anything it fixed gets reviewed
again, just the new change, until a round finds nothing.

A review shouldn't grow the job. The reviewer says of each finding whether
your change caused it or it was already there, and one that was already
there, in code the change didn't touch, is set aside: not fixed, and listed
in the reply and on the checklist as Set aside, with what it is, so you can
ask for it as a job of its own. A
fix is reviewed by one reviewer unless the change itself went to the panel. Once the review rounds
finish, any round that ended quietly (nothing asked of you and no error) folds
into `Worked for …`, including its wait and wake lines, checklist, tool steps,
and fix reply (expanding `Worked for …` shows each round's checklist with Fixed,
Disputed, Set aside or Left for you), leaving one quiet line over the reply saying who
reviewed and how it came out (how many are still open); click it to see every
finding. A round that asks you something or hits an error stays visible. Either
way it stays off the done card, as it happens in the background. The review thread is archived when it's
done, so it stays out of your inbox. If the reviewer finishes without
a verdict, Threadbear asks it once more, then tries one backup if available.
If neither gives a verdict, the line says “Not reviewed · No verdict received”.
You can still read the feedback in the review threads. If the reviewer
asks you something or stops with an error, your thread wakes with what it said. A thread gets at most three reviews
between your messages, and if the last one's fixes weren't looked at, the
line over the reply says so. The iPhone, the Android app and the website show the same
line, folded the same way: tap it for the findings.

With no login of another provider, a fresh session of the same one
reviews, and the note says it isn't another lab. A folder a pool is kept
for is only ever reviewed on that pool's logins. Reviews cost tokens on the
reviewing login, so if you'd rather not have them, turn off Settings >
Code review (`"labReview": false` in `runner.json`).

Claude threads run through Claude Code's Agent SDK, and Anthropic's 5-hour
meter seems to count that traffic as more per token than the same work typed
into `claude` in a terminal. People have measured anywhere from about 1.6 to
2.9 times as much ([anthropics/claude-code#97074](https://github.com/anthropics/claude-code/issues/97074)),
while weekly limits come out about the same in most of their tests. Some apps
change the label the SDK sends to get around it. Threadbear leaves the label
as it is for now.

### Council
<!-- slug: council -->

With the [Council](experiments.md) experiment on, you can put a design
question to models from three labs at once. Type `/council` and the
question in a thread:

```
/council should search run on the phone or on the runner?
```

You can also ask in words, anywhere in a message: "run a council on
this", "ask the council whether search should run on the phone", or
`/council` partway through a sentence. The thread's own agent words the
question, starts the council and ends its turn. When the council is done
the agent is given the answer and carries on with what you asked for.
And while a thread waits on you with a choice to make, an **Ask the
council** button sits over the message box on the Mac: it has the agent
put that choice to the council.

Each lab's model gets the question and its own copy of the thread's
folder, with your work in progress in it, and works alone: it can read the
code, run things and build a rough version to test its idea. None of them
sees the others' answers or hears which way the thread's own agent leans.
Each has up to 20 minutes and must come back with a design, the strongest
rival to it, one claim that would sink it if false, and how to check that
claim.

Then what they said is tested before anyone picks:

1. **Fresh eyes.** A model with no tools, which has seen only the
   question and the answers, says what they all take for granted and
   what none of them proposed.
2. **One measurement.** A chair picks the cheapest thing to measure that
   would change the decision, and writes down what result would favour
   which answer before anything runs. The model that proposed it writes
   a script (often with its first answer, which saves a wait), and a
   model from another lab runs it in a fresh copy of the folder. What it
   printed is kept as Evidence 1.
3. **They attack each other's answers.** Each model reads the others as
   A, B and C, with the evidence and the fresh-eyes note, says where the
   strongest rival is wrong, and either holds its position or changes
   it. One that changes has to say what moved it, and the answer repeats
   that in its own words. If one of
   them names a new check worth running, there is a second measurement
   and one more round, and that is the most there can be.

Last, a fresh chair, which sees the answers by letter without the models'
names, picks one design to build on. It doesn't count votes or blend
them. It says which evidence decided it, marks each thing it leans on as
measured, checked by the chair, claimed by a seat or argument only, and
keeps what the others still disagree with.

While this goes on the thread sits under Running, with the threads that
are working listed under it. Open one to watch it work. On the Mac, the
iPhone, Android and the website, a bear for each model sits behind the
message box with its lab's logo on its head, and beside it (over it on a
phone) what it's doing ("Grok running Evidence 1"). They scribble while they
write, get out a ruler and a stopwatch to measure, and throw paper planes
at each other while they attack. One that held its position folds its arms,
one that dropped out sleeps, and the chair wears a wig and bangs a gavel.
With Reduce Motion on they sit still.

In the top of the message box are four dots for **Alone**, **Measuring**,
**Attacks** and **Chair** with the one it's at lit, how many minutes so
far, and two buttons, **Finish now** and **Stop**.

When the chair is done the thread comes to Needs you with **Council's
answer**: the decision, what decided it, what is worth taking from the
others, the dissent and the open questions. Under that is one line for
the whole run ("Council worked for 9 minutes: 2 models, 2 rounds, 1
measurement"), then who sat under each letter with a link to its thread
and whether it held or changed its position. The longer part is one
click away in the line of work above the answer: each piece of evidence
with what it measured, the pass mark set beforehand and what the script
printed, and the fresh-eyes note. The phone and the website fold it the
same way.

The thread's own agent takes no part, and is told the answer with your
next message. The card under the answer has a button for each thing it
can do next:

- **Write the plan.** It writes a plan to build the design the chair
  picked, says where it would depart from it, and builds nothing yet.
- **Test the disputed point.** It runs the first check under the
  answer's open questions and reports what it shows.

Or write your own question or instruction on the card, as on any other.

- **When the agent asks on its own.** An agent may also start a council
  without being asked, for a design decision that is costly to undo and
  has real rival designs. The thread says so and why. It gets one of
  those between two of your messages: past that the runner refuses and
  the agent has to ask you. `councilOwnLimit` in `runner.json` changes
  the number (0 means never on its own). A council you asked for, in
  words or with `/council`, never counts against it. The seats get the
  agent's wording of the question and what it says it has checked, never
  which answer it favours.
- **Finishing early.** Finish now, or `/council finish`, stops the models
  where they are and has the chair decide on what there is. A model that
  had a whole answer written keeps it, and the answer says which stages
  were left out. With only one answer in, you get that answer as it
  came. Once the chair is deciding there is nothing left to cut short.
- **Stopping.** Stop in the message box, `/council stop`, or Stop on the thread
  ends it at any stage with no answer and puts its threads away. So does
  archiving or deleting the thread.
- **Writing to the thread meanwhile.** Your message is kept as a fact
  for the council: the models read it at their next round and the chair
  after them, and a note says so. It doesn't go to the thread's own
  agent, and it gives nobody more time. Use it for something they
  couldn't know ("it has to run on Node 22"). Once the chair is
  deciding, a message goes to the thread's agent as usual.
- **Who sits.** One model per lab, on a login of yours with room: the
  models under Big or risky changes in Settings › Code review first, then
  your other labs. With logins on only two labs you get a council of two,
  and with one it doesn't start. A login billed per token (OpenCode) sits
  only if you name it. To pick the seats or the chair yourself, add
  `councilSeats` (a list) or `councilChair` to `runner.json`, each entry
  like `{ "provider": "codex", "model": "gpt-6.2-astra", "effort": "high" }`.
  Without `councilChair`, a Claude login chairs on its usual model. If a
  seat's login runs out of room early on, the next lab that isn't
  sitting takes its place with the time that is left.
- **What a seat may do.** What the thread itself may, and no more: a
  thread on Ask gets seats that ask (their approval cards are in their own
  threads). Seats work in copies, so nothing they change touches your
  folder, and `tb land` refuses to run for them. A folder that isn't a git
  repo can't be copied, so there the seats read it where it is and are
  told to change nothing, and nothing is measured. A folder a pool is
  kept for only gets seats on that pool's logins.
- **Code in another folder.** The seats get a copy of the thread's own
  folder and nothing else, so move the thread to the repo the question is
  about before you ask (an agent is told to do the same).
- **Work kept for one pool.** If the question names a path in a folder a
  [pool](accounts.md) is kept for, or a repo checked out in one, and the
  thread isn't in that folder, the council doesn't start: its seats would
  be on your other logins. Nothing is sent to anyone, and the thread says
  what it found and which folder to move to. A worktree of a repo in such
  a folder counts too, and so does a thread whose own checkout has such a
  folder inside it, as each seat's copy would include it. Only that exact
  repo counts, not everything by the same owner. A repo you also work on
  elsewhere, as this thread's own folder or one of your projects' folders,
  is yours to ask about by name even with a spare copy in a kept folder,
  but a path to the spare copy still counts. A message you write while a
  council runs is checked the same way, and one that names such work goes
  to nobody. A seat moved to a login outside the pool is sent nothing
  more, and an agent moved to one isn't told the answer, though you can
  still read it in the thread. If the check can't finish (a folder it
  can't read), it says so and doesn't start. It reads names only, so work
  you describe without a path or repo name isn't caught, and neither is
  the name of a repo more than four folders down in a kept folder.
- **If nothing can be measured.** The chair may find nothing worth
  measuring, the script may not arrive in time, or the model running it
  may fail to. The council carries on without it and the answer says
  what wasn't run and why. Only output the runner read from the script
  itself counts as evidence, never a model's account of it. A script can
  be up to 60,000 characters, and a longer one is sent back once. The
  model running it is told who asked for the council and that running the
  script is its job, but it can still refuse, and so can its CLI's own
  permission checks: then the answer says what was refused. The
  fresh-eyes check is skipped in a private folder and in one a pool is
  kept for, and the answer says that too.
- **If it runs short.** A seat whose answer leaves a part out is asked
  once more. One that still does, or that runs out of time, is left out of
  the chair's reading, and the answer says so. With one answer left there
  is nothing to choose between, so you get that answer as it came, under
  "The council ran short".
- **How long it takes.** A small question took about 10 minutes when tried.
  The limits are 20 minutes for the first answers, 5 to pick a
  measurement, 10 to write its script, 10 to run it, 15 for each round of
  attacks and 10 for the chair, with an hour in all before the chair
  starts. A stage that runs out of time is left behind and the rest
  carries on.
- **What it costs.** Three models working through two or three rounds, a
  chair asked twice and a few shorter jobs, each on its own login's
  limits, and a few CLIs running at once on your Mac. One council runs
  per thread at a time. Where a model's CLI reports what a turn would
  cost at API prices, the answer's one line adds the rough total. A
  login on a plan pays none of it.

The copies are kept while the thread is open, so a seat's thread still
opens on what it built, and deleted when you archive the thread or ask it
another question. What a script printed stays with the answer whatever
happens to the copies, and the script itself is in the thread of the
model that wrote it.

A council carries on when the runner restarts for an update. One an agent
asks for while it is restarting is queued, and starts by itself once the
runner is back. A `/council` you type then waits like any other message.
The thread shows under Running until it starts. One that has waited over
an hour isn't started, and the thread says so. Stop, `/council stop`,
going back to an earlier message, and archiving or deleting the thread
all drop it.
