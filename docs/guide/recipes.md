## Recipes
<!-- slug: recipes -->

<!-- picture: /docs-img/recipes.webp alt: The Recipes view: each recipe with its picture, its switch, what it does and how often it has run -->

A recipe is a way of using your agents that's worth keeping: a note each
morning, a draft of your standup, a look back each night at what you had to
correct. Someone has already worked out how it should go and written it down,
so you switch it on and an agent sets it up around your calendar, email and
other tools. Switch it off and on whenever you like.

The book icon in the left rail opens Recipes. Each card has the recipe's
picture, its switch (or **+ Add**), what it does, and how often it has run in
the last 30 days and how many of those runs needed you. The sidebar lists the
ones you've added under **Active** and **Paused**.

There are two kinds:

- **Scheduled recipes** run on a timer. Each run is a new thread, started by
  the recipe's schedule, that does its job and ends with a card: it lands in
  your Inbox when it needs you, and the rest you can read when you like.
- **Habits** are a way of working rather than a job. While one is on, every
  thread's agent is told its few lines, beside your
  [standing instructions](instructions.md). It starts no threads of its own.

What every agent should do to use Threadbear well is built in, so a new
thread gets it without you switching anything on. Recipes are the extras that
not everyone wants.

### The recipes that come with it

- **Daily brief** (every day at 6:30): a short note with today's calendar, the
  emails that need you, the threads waiting on you and a few headlines.
- **Daily standup** (weekdays at 8:00): a draft of your standup from what you
  actually did yesterday, for Slack, Discord, Teams, email or X. You check it
  and post it.
- **Email watcher** (every few minutes, or within seconds with a doorbell): a new email wakes the thread that was
  waiting on it, goes straight to the open thread it answers, or goes on a
  list of emails to look at twice a day.
  [Email watcher](email-watcher.md) says more.
- **Nightly retro** (every night at 21:30): reads what you told your agents
  that day, finds where you had to correct or repeat yourself, and fixes the
  instruction or memory that should have caught it.
- **Weekly step back** (Sundays at 19:00, on a stronger model): looks over
  the whole week for problems that keep coming back, fixes that didn't hold,
  what is burning the most weekly quota, and things that have stopped being
  worth having.
- **Birthday reminders** (Mondays at 8:00): the birthdays coming up, family
  three weeks out with gift ideas, friends that week.
- **Stay in touch** (Saturdays at 9:00): picks a friend you haven't spoken to
  in a while and drafts a short message, with a photo or two. You send it.
- **Show a few options** (a habit): when you're exploring something new
  (a design, a name, an approach), agents show you about three directions
  that really differ and say which they'd pick, rather than one polished
  answer.
- **Split separate threads** (a habit): when a message mixes two jobs that
  don't depend on each other, the agent offers a button that starts the side
  job in a thread of its own.
- **Cheaper research subagents** (a habit): uses smaller, faster models for
  read-only search, exploration, web lookup and log-gathering subagents while
  keeping your top model on coding, debugging, security and architecture.
  Your explicit model choice comes first. If that model is unavailable, the
  agent should ask before switching.

None of them send, post or buy anything by themselves. The standup, the
birthday and stay in touch messages are drafts for you to send.

### A recipe's page

<!-- picture: /docs-img/recipe-page.webp alt: A recipe's page: what it's for, what turning it on sets up, and made-up examples of its runs -->

Click a card to open its page. It says what the recipe is for, what turning it
on sets up (its schedule, its folder, what it reads, and what it will never
do), and shows two or three made-up runs as their threads would look, so you
can see what you'd get on a busy day and a quiet one. Once it's added, the
page also has its runs over the last 30 days and a log of them: click one to
open that thread.

### Adding one

<!-- picture: /docs-img/recipe-habit.webp alt: A habit's page: switched on, with the exact words every thread's agent is told -->

- **A scheduled recipe:** **Add recipe** starts a thread in the recipe's own
  folder, `~/ThreadbearThreads/recipes/<recipe>`. Its agent asks what it needs
  to know (what time, which calendar, which Slack channel), checks the
  [connectors](connectors.md) and tools it will use are signed in, writes down
  what each run should do in that folder's `TASK.md`, and makes the
  [schedule](schedules.md). The recipe shows as setting up until that schedule
  exists. Later runs keep notes in the same folder (a `memory.md`, say), so
  they get better at what you want.
- **A habit:** its page shows the exact words agents will be told and how
  much they add to each thread. **Add recipe** switches it on at once, with
  no setup thread, and every thread hears it from its next message. Nothing
  is written to your `CLAUDE.md` or `AGENTS.md`. If the recipe's wording
  changes later (you edit it, or an update changes a built-in one), agents
  keep getting the words you agreed to until you take the new ones on its
  page.

The switch on a card pauses and resumes a scheduled recipe's schedule, or
stops and starts a habit. **More > Remove recipe** on its page deletes the
schedule it made and forgets it, leaving its folder and notes in place in
case you add it again.

Each run is an ordinary thread on your logins, so a scheduled recipe uses
tokens each time it runs, and a habit adds its few lines to every thread.

### Your own recipes

**New recipe** at the top of the Recipes view starts a thread that writes one
with you: say what you'd like done and how often, and it asks the rest. It
writes the file and, if it can, a header picture. **Customise** at the top of a recipe's page
changes one; for a built-in recipe that makes your own copy, which is used in
its place.

Your recipes live in `~/ThreadbearThreads/recipes`, a folder each, beside the
working folders of the ones you've set up (`"recipes": { "folder": "..." }`
in `runner.json` moves it). A recipe is one `RECIPE.md`: a few lines on top
for its name, icon, card text and how often it runs, then sections for what
it's for, what it sets up, a few made-up example runs, how to set it up and
what each run does, or for a habit, the few lines agents are told.
[FORMAT.md](https://github.com/mikecann/threadbear/blob/main/runner/src/recipes/FORMAT.md)
has the whole format, and the built-in ones in
[runner/src/recipes](https://github.com/mikecann/threadbear/tree/main/runner/src/recipes)
are worked examples to copy from.
