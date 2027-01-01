# Starting a thread on Cloud

Cloud is the owner's [personal cloud runner](../cloud-runner.md). In Runs on it's
one entry, there before it has been set up. A thread for it is always asked for
the same way, and the main Mac's runner does the rest: it holds the thread while
Cloud is set up, then starts it there with its repo. Behind the `cloudRunner`
experiment, on the main Mac only (`cloudRunner.state` is refused anywhere else,
and the apps then show no entry).

## `threads.create` with `cloud: true`

`cwd`, `accountId` or `poolId`, `model`, `effort`, `permissionMode`, `text` and
`images` are this Mac's, as for a thread here. `runnerId`, `serviceId` and
`startedBy` don't go with it, and a thread's own key can't use it.

The answer is always a thread of this Mac's with `cloudStart` set, at once,
whether Cloud is ready or has still to be made. Its message is in its queue, and
no turn starts. `cloudStart` is in the thread's record, so it waits through a
restart of the app or the runner.

What goes with it:

- **The repo.** `{ origin, subfolder, baseBranch }`, read by
  `repoOf` (`runner/src/clone-repo.ts`): an https address, or
  GitHub's ssh form as its https one, never with credentials. Cloud makes
  the thread a copy of its own, on the base branch as origin has it
  ([cloud-runner.md](../cloud-runner.md#a-copy-for-each-thread)). If origin
  hasn't got that branch it starts on the default one, and if Cloud can't fetch,
  on what it had; the thread says so. A repo whose patch gives threads a worktree
  uses the one copy in `~/work`, as does a Mac or a Cloud from before API 197: there it
  starts from what's there if that has changes, commits or a thread of its own on another
  branch, or a thread at work in it, and says so. Work that hasn't been
  pushed stays on this Mac, which the thread says too. A Claude thread gets a
  [Sprite of its own](../cloud-runner.md#a-sprite-for-each-thread) with a fresh clone
  instead, once Cloud has a key for them; `cwd` is then a folder in it, and if one
  can't be made `note` says so and it's the copy. Only that thread can work there:
  `threads.create` and `threads.update` with that folder for another fail with
  `badParams`. A folder in no repo
  starts in `~/work`. A repo Cloud can't reach is `failed`.
- **The login.** By its provider and email, as ids differ between machines. A
  pool's thread can go on any of the pool's logins with that provider. A Claude
  login Cloud doesn't have is `failed`, and a Codex one is `codex` (below). Only
  those two run there: with another provider's login it's `failed`, and the app's
  new-thread box says so before it's sent.

## `ThreadSummary.cloudStart`

`{ step, message?, repo?, login?, other?, signIn? }` while a thread waits. `step`:

| Step | Means | The card |
|---|---|---|
| `setup` | Cloud isn't set up | one line, by `cloudRunner.state`, with the way to the window that sets it up |
| `starting` | it's ready, and the thread is being started there. `message` when it waits for Cloud to finish updating | a spinner, and the message |
| `github` | Cloud can't fetch `repo` until it's signed in to GitHub. The code, once asked for, is `cloudRunner.state`'s `github` | the code, and a button that copies it and opens `url` |
| `codex` | Cloud has no Codex login with this thread's email, `login` (`a@x or b@x` for a pool's). `other` is the email of one it does have. `signIn`, `{ message, setting? }`, is why the sign-in this thread waited for didn't work, until another's asked for. The code, once asked for, is in `cloudRunner.state`'s `codex`. `message` is for an app that doesn't know the step | the code, a button that copies it and opens `url`, and Cancel; or with none out, Sign in to Codex and Use `other` |
| `failed` | `message` says why | Try again, or run here |

`repo` is `owner/name` or the address without its scheme.

`threads.cloudStart { threadId, action, email? }` answers `{ thread? }`. Only the
user's own connections can use it, as `cloudRunner.*`
([connection.md](connection.md)):

- `here`: runs it on this Mac. The hold goes and its message starts a turn.
  Once Cloud has been asked for it, Cloud is first asked to promise it won't
  start it, which can take a minute or two if it has to wake: it's refused if
  Cloud has started it already or can't say, so it never runs in both places.
- `retry`: from `failed`, tries again.
- `github`: from `github`, asks Cloud for a code. One code does for every thread
  waiting for it.
- `codex`: from `codex`, asks Cloud for a code to sign in to Codex with, or for
  another in place of the one that's out. One does for every waiting thread.
- `other`: from `codex`, runs it on the Codex login Cloud has, `other`, sent back
  as `email`: refused if it's another by now. It's for what the thread is on now:
  with another login or pool picked, that is asked for, and going back to the
  first doesn't bring it back.

Its login or pool can be changed while it waits, and it begins again with what
it's on now: it never starts on one it was on before. It can't be moved to another
runner while it waits. A message with pictures is only sent if nothing about the
thread has changed by the time they're up. Archived, it waits until it's brought back, then looks
again.

When it has started on Cloud, the thread here is deleted, and every client gets
`thread.deleted { threadId, movedTo }`: `movedTo` is the new thread's id, already
ready to open, so an app showing the old one opens it. Its messages go
in order, each once, whatever is lost or restarts on the way: the thread's new id
is chosen and saved before anything is sent, each message keeps the id it has
here, and Cloud takes an id once. Each goes with what held it back here (who
wrote it, outside content, the most access its sender had).

## What Cloud is asked

`call`s of the main Mac's only, through `relay:queueCommand`, which wake it:

- `cloud.prepare { id?, repo?, logins: [{ provider, email }] }` gets the repo
  ready for the new thread `id` (the one its `create` will have) and picks a login: `{ state: "ready", cwd, accountId, note? }`,
  `{ state: "working" }` (ask again), `{ state: "github", repo }`,
  `{ state: "noLogin", other? }` (`other`: the email of a login it has with that
  provider) or `{ state: "failed", message }`. Safe to repeat: the same `id`
  gets the same folder. A backend before API 197 drops `id` and an older Cloud
  ignores it; without one, threads share the repo's one copy.
- `cloud.thread { id, refuse? }`: `{ had, refused? }`, whether it has started that
  thread, even one moved or deleted since. With `refuse: true` it never starts it
  from then on if it hasn't, and says so (`refused`) each time it's asked.
- Then a `create` for each message, with that `cwd` and `accountId` and `cloud:
  { id, messageId, note?, notOwner?, outside?, ceiling?, origin? }`: the new
  thread's id, the message's, and a line shown under the first. It makes the
  thread if it isn't there, and gives it the message if it hasn't had it.
  A Codex thread with no `model` or `effort` picked goes with what its login
  here is set to in `config.toml`, as Cloud's own sign-in has no such file.

## `cloudRunner.changed`

`{ state }`, `cloudRunner.state`'s answer, to the Mac app each time it changes.
`state` also has `logins`: the emails of this Mac's Claude logins that Cloud
would get (`login-share.ts` says which can go), `sharing`, whether they do, and
`github`: `{ code, url }` while GitHub waits for a code to be entered. It isn't on
the thread, as agents' connections get those. `codex` is how signing Cloud in to
Codex is going, there for the same reason: `{ step: "starting" }`,
`{ step: "code", code, url }`, `{ step: "failed", message, setting? }` (`setting:
true`: it can be ChatGPT's own switch) or `{ step: "signedIn", email }`.
`cloudRunner.create` takes `shareLogins: true` to send them once it's up, which
is Use this Mac's Claude logins for that runner, and can be switched off in
Settings > Runners.

## GitHub

A `call` of `github.signIn { action: "start" | "check" | "cancel" }`, the main
Mac's only, answers `{ state, code?, url?, login?, message? }` with `state` one of
`signedIn`, `waiting`, `idle` and `failed`. Cloud runs GitHub's own `gh auth
login` in its browser form. The code goes to the person and the token it makes
stays on Cloud's disk, where agents there can use it, as on a Mac. For a thread in a
[Sprite](../cloud-runner.md#a-sprite-for-each-thread) whose repo is on github.com, the
runner reads it (`gh auth token`) and gives it to git and Claude there. It goes nowhere
else, and never to the Mac.

## Codex

Cloud signs in to Codex by itself: OpenAI says not to share one `auth.json`
between machines, so the Mac's logins never go there. It's asked for on a waiting
thread's card, or with `cloudRunner.codex { action: "start" | "cancel" }`
([connection.md](connection.md)) from Settings > Runners.

A `call` of `codex.signIn { action: "start" | "check" | "cancel", attempt?,
replaces? }`, the main Mac's only and from API 198, answers `{ state, attempt?,
code?, url?, email?, reason? }`, with `state` one of `starting`, `waiting`,
`signedIn`, `idle` and `failed`, and `reason` one of `off`, `expired` and `other`.

`attempt` is the id Cloud gave that go, in every answer but `idle`. A `cancel` or
`check` names the one it's for, and does nothing to another, however late it
comes. A `start` with one going answers with that one, unless `replaces` names it:
then it's stopped, and a new one begins once its Codex has gone. So a `start` can
be asked again after a lost answer. Once Codex says a
sign-in was approved, that one can't be stopped: a `cancel` or `replaces` for it
answers with how it ends, and `signedIn` counts as any other.

Cloud runs Codex's own sign-in with
a device code (`account/login/start` on its app server, what `codex login
--device-auth` does) in a new folder. Once it's approved, the sign-in file is
moved, unread, to the login with the same email, or else becomes a login of its
own: another account never takes an existing one's place. Codex is asked whose
login is there right before, and if that isn't the same account, can't be told, or
the folder is a link or somewhere else, the new one gets its own folder. Neither the token nor
Codex's own error text is ever in an answer, and what Codex writes to stderr then
isn't logged. A `start` wakes Cloud, and it stays awake while a code is out: 16
minutes at most, as Codex gives up on one after 15, or 2 to get a code at all.
Cloud only changes release while it's asleep, with no `start` waiting for it, so an
update never stops a sign-in. While it's updating, `cloudRunner.codex`'s `start` is
refused, saying so, and one Cloud hadn't taken yet is asked for again after.

The answers of `codex.signIn` and `github.signIn` have a code or an email in them,
so the backend clears each two minutes after it was asked for, when the Mac no
longer waits for it. One Cloud hasn't taken by then fails, so a sleeping Cloud
never runs it late. A Mac that has restarted asks once with `check`, with no
`attempt`, whether one is going, which doesn't wake Cloud: no answer means there's
none.

The main Mac follows it, checks that the code looks like one and that `url` is
`https://auth.openai.com/codex/device`, the only page it shows, and then asks `cloud.prepare` again for each waiting thread. So one
signed in as somebody else's account still waits, with that account as `other`.

**ChatGPT's switch.** Codex only works with a device code if it's allowed in
ChatGPT's security settings. With it off OpenAI still gives a code and says so on
the page only: Cloud hears nothing until the code runs out, 15 minutes later. So
the card with the code always says where the switch is.

**An older Cloud** doesn't know the call. The card says it updates by itself while it's asleep.
