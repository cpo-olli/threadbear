# The backend's state machines

Drawn from the rules the backend runs (`convex/machines.ts`), as the website's Machines page draws them, by `npm run machine-docs` in runner/: don't edit it by hand. docs/lifecycles.md says which lifecycles are machines so far, and which are next.

## command

Something the phone, the website or the main Mac asked a runner to do: it waits for its runner, which takes it once, runs it and says how it went.

```mermaid
stateDiagram-v2
  direction LR
  state "pending" as pending
  note right of pending
Waiting for its runner to take it: the
runner may be asleep. The phone can
still take a message back.
  end note
  state "taken" as taken
  taken : takenAt, attempt?
  note right of taken
Its runner has it and is running it.
Asked again by the same take (its answer
was lost), it says yes; nobody else gets
it.
  end note
  state "done" as done
  done : doneAt
  note right of done
Its runner ran it and it worked.
  end note
  state "failed" as failed
  failed : doneAt
  note right of failed
It didn't happen or didn't work: its
runner said so, the phone took it back,
nobody took it in time, its thread moved
or went, or the phone or browser that
asked was signed out.
  end note
  state "lapsed" as lapsed
  lapsed : doneAt, lapsedAt
  note right of lapsed
Its runner never said how it went within
the lease. Shown as failed; its runner's
late answer still settles it.
  end note
  [*] --> pending : QUEUE (sender) / queue
  pending --> taken : TAKE(attempt?) (runner) / take
  pending --> failed : CANCEL (phone) / cancel
  pending --> failed : WAKE_FAILED (server) / failed
  pending --> failed : THREAD_ELSEWHERE (runner) / elsewhere
  pending --> failed : SENDER_GONE (runner) / senderGone
  pending --> failed : TOO_LATE (runner) / tooLate
  pending --> pending : EXPIRED after 14 days [1. kept]
  pending --> failed : EXPIRED after 14 days [else] / expire
  pending --> done : REPLACED (sender) / done
  pending --> done : FINISH(ok) (runner) [1. worked] / done
  pending --> failed : FINISH(ok) (runner) [else] / failed
  pending --> failed : EXPIRE (server) / expire
  taken --> taken : TAKE(attempt?) (runner) [sameAttempt]
  taken --> done : FINISH(ok) (runner) [1. worked] / done
  taken --> failed : FINISH(ok) (runner) [else] / failed
  taken --> pending : RESTARTED (runner) [kept] / again
  taken --> pending : LEASE_LAPSED after 3 hours [1. kept] / again
  taken --> lapsed : LEASE_LAPSED after 3 hours [else] / lapse
  taken --> pending : LAPSE (server) [1. kept] / again
  taken --> lapsed : LAPSE (server) [else] / lapse
  lapsed --> done : FINISH(ok) (runner) [1. worked] / done
  lapsed --> failed : FINISH(ok) (runner) [else] / failed
  done --> [*]
  failed --> [*]
```

How a row is born:

- `QUEUE (sender)` → `pending`. The phone, the website or the main Mac asks a runner to do something: a message, a new thread, a setting.

From `pending`:

- The clock sends `EXPIRED` after 14 days. Two weeks have passed and its runner never took it.
- `TAKE(attempt?) (runner)` → `taken`. Its runner takes it, once: any other take is refused.
- `CANCEL (phone)` → `failed`. The phone takes the message back before its runner has it.
- `WAKE_FAILED (server)` → `failed`. The personal cloud runner could not be reached before it took this command.
- `THREAD_ELSEWHERE (runner)` → `failed`. Its thread moved to another runner or was deleted before it was taken, so this runner never runs it.
- `SENDER_GONE (runner)` → `failed`. The sending device lost access or the owner key changed before the runner took the command.
- `TOO_LATE (runner)` → `failed`. It's no use any more, so it never applies: a change to a thread's access that wasn't taken within seconds, whose app has shown the old one again, or a sign-in's call to the cloud runner that nobody waits for now.
- `EXPIRED after 14 days` [1. kept] stays put. Tidying of a Cloud thread that its rows already show: it waits for Cloud however long that sleeps.
- `EXPIRED after 14 days` [else] → `failed`. Nobody took it in two weeks.
- `REPLACED (sender)` → `done`. A later change to the thread makes no odds of it (its name, given twice).
- `FINISH(ok) (runner)` [1. worked] → `done`. Its runner says it worked.
- `FINISH(ok) (runner)` [else] → `failed`. Its runner says it didn't work, and why.
- `EXPIRE (server)` → `failed`. The sweep finds it waiting past two weeks (rows from before timers).

From `taken`:

- The clock sends `LEASE_LAPSED` after 3 hours. Three hours have passed and its runner never said how it went: it stopped partway, or has been away too long.
- `TAKE(attempt?) (runner)` [sameAttempt] stays put. The same take asking again after its answer was lost: told yes, and nothing changes.
- `FINISH(ok) (runner)` [1. worked] → `done`. Its runner says it worked.
- `FINISH(ok) (runner)` [else] → `failed`. Its runner says it didn't work, and why.
- `RESTARTED (runner)` [kept] → `pending`. Cloud has started again without saying it did it: it's asked again, before anything asked since.
- `LEASE_LAPSED after 3 hours` [1. kept] → `pending`. Tidying of a Cloud thread can be done twice, so it waits again.
- `LEASE_LAPSED after 3 hours` [else] → `lapsed`. It lapses, shown as failed. It is never handed out again, as it may have run.
- `LAPSE (server)` [1. kept] → `pending`. Likewise.
- `LAPSE (server)` [else] → `lapsed`. The sweep finds it taken past its lease (rows from before timers).

From `lapsed`:

- `FINISH(ok) (runner)` [1. worked] → `done`. Its runner says it worked.
- `FINISH(ok) (runner)` [else] → `failed`. Its runner says it didn't work, and why.

## move

A thread moving from the runner that has it (S) to another (T): T says it can take it, S freezes and packs it sealed to T, and T unpacks and claims it. At any moment one runner has the thread.

```mermaid
stateDiagram-v2
  direction LR
  state "asking" as asking
  asking : askBy
  note right of asking
S describes the thread (its folder,
repo, login), and T works out where it
can put it.
  end note
  state "ready" as ready
  ready : readyAt, giveUpAt
  note right of ready
T can take it. S freezes the thread once
its turn is over, which can take a
while: there's no short limit while S is
online.
  end note
  state "packing" as packing
  packing : frozenAt, giveUpAt
  note right of packing
The thread is frozen on S, which packs
it and uploads it sealed to T.
  end note
  state "unpacking" as unpacking
  unpacking : frozenAt, giveUpAt
  note right of unpacking
T downloads and unpacks the bundle. The
thread is still S's, frozen, and Mike
can no longer cancel.
  end note
  state "claimed" as claimed
  claimed : claimedAt, doneAsked
  note right of claimed
T has the thread. Its mirrored rows go
over to T a page at a time; the move
ends only after the last, so the thread
can't start another move a late page
would muddle.
  end note
  state "handedOver" as handedOver
  handedOver : claimedAt, rehomedAt
  note right of handedOver
Every row is T's. Waiting for T to say
it's running the thread.
  end note
  state "done" as done
  done : endedAt
  note right of done
The thread is on T, with its history.
  end note
  state "failed" as failed
  failed : endedAt
  note right of failed
The move didn't happen: the thread stays
on S, unfrozen, and its uploads are
deleted.
  end note
  state "cancelled" as cancelled
  cancelled : endedAt
  note right of cancelled
Mike cancelled it: the thread stays on
S, and its uploads are deleted.
  end note
  [*] --> asking : START (owner) / start
  asking --> asking : DESCRIBE(info) (runner) / describe
  asking --> ready : READY(plan, sealKey) (runner) [described] / ready
  asking --> cancelled : CANCEL (owner) / cancel
  asking --> failed : FAIL(note) (runner) / fail
  asking --> failed : NO_ANSWER at askBy / noAnswer
  ready --> packing : FREEZE (runner) / freeze
  ready --> cancelled : CANCEL (owner) / cancel
  ready --> failed : FAIL(note) (runner) / fail
  ready --> failed : SOURCE_GONE (server) / sourceGone
  ready --> failed : WAITED_TOO_LONG at giveUpAt / waitedTooLong
  packing --> unpacking : PACK(chunks, sha256, bytes) (runner) / pack
  packing --> cancelled : CANCEL (owner) / cancel
  packing --> failed : FAIL(note) (runner) / fail
  packing --> failed : TOO_SLOW at giveUpAt / tooSlow
  unpacking --> claimed : CLAIM (runner) [1. stillOnSource] / claim
  unpacking --> failed : CLAIM (runner) [else] / sourceLost
  unpacking --> failed : FAIL(note) (runner) / fail
  unpacking --> failed : TOO_SLOW at giveUpAt / tooSlow
  claimed --> claimed : DONE (runner) / doneAsked
  claimed --> done : REHOMED (server) [1. doneAsked] / done
  claimed --> handedOver : REHOMED (server) [else] / rehomed
  handedOver --> done : DONE (runner) / done
  done --> [*]
  failed --> [*]
  cancelled --> [*]
```

How a row is born:

- `START (owner)` → `asking`. The main Mac starts a move, for Mike or an agent: to an online runner, one move per thread at a time.

From `asking`:

- The clock sends `NO_ANSWER` at askBy. Ten minutes have passed since the move started, or since S described the thread, and T hasn't said it can take it.
- `DESCRIBE(info) (runner)` stays put. S describes the thread once, and T's ten minutes start again.
- `READY(plan, sealKey) (runner)` [described] → `ready`. T says where it will put the thread and gives the key to seal it to.
- `CANCEL (owner)` → `cancelled`. Mike changes his mind.
- `FAIL(note) (runner)` → `failed`. S or T says it can't go on: the thread stays where it is.
- `NO_ANSWER at askBy` → `failed`. T didn't answer in time.

From `ready`:

- The clock sends `WAITED_TOO_LONG` at giveUpAt. Twelve hours have passed and S's thread is still busy.
- `FREEZE (runner)` → `packing`. S's thread has finished its turn and is frozen: packing starts.
- `CANCEL (owner)` → `cancelled`. Mike changes his mind.
- `FAIL(note) (runner)` → `failed`. S or T says it can't go on: the thread stays where it is.
- `SOURCE_GONE (server)` → `failed`. The sweep finds S has been offline ten minutes (asleep or switched off): the thread stays where it is.
- `WAITED_TOO_LONG at giveUpAt` → `failed`. The thread stays where it is.

From `packing`:

- The clock sends `TOO_SLOW` at giveUpAt. Thirty minutes have passed since S froze the thread.
- `PACK(chunks, sha256, bytes) (runner)` → `unpacking`. S has uploaded the sealed bundle: T's turn.
- `CANCEL (owner)` → `cancelled`. Mike changes his mind: S unfreezes the thread.
- `FAIL(note) (runner)` → `failed`. S or T says it can't go on: S unfreezes the thread.
- `TOO_SLOW at giveUpAt` → `failed`. The move is given up, so the thread isn't left frozen on S for good.

From `unpacking`:

- The clock sends `TOO_SLOW` at giveUpAt. Thirty minutes have passed since S froze the thread.
- `CLAIM (runner)` [1. stillOnSource] → `claimed`. The switch: from here the thread and its share link are T's, commands for it go to T, and its rows start going over.
- `CLAIM (runner)` [else] → `failed`. The thread isn't on S any more (deleted, or moved some other way), so there's nothing to take.
- `FAIL(note) (runner)` → `failed`. S or T says it can't go on: S unfreezes the thread.
- `TOO_SLOW at giveUpAt` → `failed`. The move is given up, so the thread isn't left frozen on S for good.

From `claimed`:

- `DONE (runner)` stays put. T says it's running the thread, before every row has gone over: it ends once they have.
- `REHOMED (server)` [1. doneAsked] → `done`. The last row has gone to T, which has already said it's running the thread.
- `REHOMED (server)` [else] → `handedOver`. The last row has gone to T, which hasn't said it's running the thread yet.

From `handedOver`:

- `DONE (runner)` → `done`. T says it's running the thread.

## request

A runner on a runner key asking for a new thread on another runner. It can't start one there itself, so Mike sees exactly what it asked for on the main Mac, whose runner starts it if he allows it.

```mermaid
stateDiagram-v2
  direction LR
  state "pending" as pending
  note right of pending
Mike hasn't answered. The asking
thread's card waits up to an hour.
  end note
  state "claimed" as claimed
  claimed : claimedAt, claim?
  note right of claimed
The main Mac's runner is starting the
thread. Nobody else can claim it, and
the asking runner can't close it, as it
may be starting now.
  end note
  state "allowed" as allowed
  allowed : decidedAt
  note right of allowed
The thread was started, on the runner
`result` names.
  end note
  state "denied" as denied
  denied : decidedAt
  note right of denied
Mike said no.
  end note
  state "closed" as closed
  closed : decidedAt
  note right of closed
The asking runner gave up on it before
anyone started it.
  end note
  [*] --> pending : FILE (asker) / file
  pending --> claimed : CLAIM(claim?) (owner) / claim
  pending --> denied : DENY (owner) / deny
  pending --> closed : CLOSE (asker) / close
  claimed --> claimed : CLAIM(claim?) (owner) [sameClaim]
  claimed --> allowed : ALLOW(result) (owner) / allow
  claimed --> pending : HAND_BACK (owner) / handBack
  allowed --> [*]
  denied --> [*]
  closed --> [*]
```

How a row is born:

- `FILE (asker)` → `pending`. A runner files a request from one of its own threads, which shows a card for it there.

From `pending`:

- `CLAIM(claim?) (owner)` → `claimed`. Mike allowed it: the main Mac's runner claims it before starting the thread, so a retry or another click can't start a second.
- `DENY (owner)` → `denied`. Mike said no.
- `CLOSE (asker)` → `closed`. The asking runner gave up on it: its card expired, or was declined there. It stops counting against that runner's limit.

From `claimed`:

- `CLAIM(claim?) (owner)` [sameClaim] stays put. The same claim asking again after its answer was lost: told yes, and nothing changes.
- `ALLOW(result) (owner)` → `allowed`. The thread started: the request says where.
- `HAND_BACK (owner)` → `pending`. Starting it failed on the main Mac: it waits for Mike again, and the next claim is a new one.

## clear

A thread id's old rows going a run at a time, after the thread was removed or taken over by the main Mac. Nothing is written under the id until they've gone.

```mermaid
stateDiagram-v2
  direction LR
  state "clearing" as clearing
  clearing : moving, retryAt
  note right of clearing
Its rows going, a run at a time. Every
write under the id is skipped meanwhile
(the main Mac sends its again).
  end note
  state "awaitingOwner" as awaitingOwner
  note right of awaitingOwner
Its old rows are gone. The id stays
closed to the runner that had it until
the main Mac's write of the thread takes
it over.
  end note
  state "cleared" as cleared
  note right of cleared
Done with: the row goes in the same
mutation, and the id opens.
  end note
  [*] --> clearing : CLEAR(moving) (backend) / start
  clearing --> clearing : PROGRESS (server) / progress
  clearing --> clearing : STALLED at retryAt / restart
  clearing --> clearing : REMOVED (backend) / removed
  clearing --> awaitingOwner : DRAINED (server) [1. moving] / awaiting
  clearing --> cleared : DRAINED (server) [else]
  awaitingOwner --> cleared : OWNER_WROTE (backend)
  awaitingOwner --> cleared : REMOVED (backend)
  cleared --> [*]
```

How a row is born:

- `CLEAR(moving) (backend)` → `clearing`. A thread removed, or taken over by the main Mac, with more rows than one mutation may read: the rest go in runs of their own.

From `clearing`:

- The clock sends `STALLED` at retryAt. Ten minutes with no run moving it on: a run threw, or was lost.
- `PROGRESS (server)` stays put. A run deleted what it could read; another follows, and the ten minutes start again.
- `STALLED at retryAt` stays put. The runs start again from where the rows are: each deletes what it reads.
- `REMOVED (backend)` stays put. The thread is removed while its rows go: no takeover to finish, so the id opens once they have.
- `DRAINED (server)` [1. moving] → `awaitingOwner`. All gone, for a takeover: the main Mac's next write of the thread goes through.
- `DRAINED (server)` [else] → `cleared`. All gone: the id opens again.

From `awaitingOwner`:

- `OWNER_WROTE (backend)` → `cleared`. The main Mac's write of the thread goes through: it's the main Mac's now.
- `REMOVED (backend)` → `cleared`. The thread is removed before the main Mac wrote it: the id opens.

## relayInstall

This deployment's install with the push relay, which sends its Android phones' notifications, and its iPhones' when it has no Apple key of its own: registered by one send at a time, as each registration replaces the install's key, and again when the relay refuses the key.

```mermaid
stateDiagram-v2
  direction LR
  state "registering" as registering
  registering : attempt, giveUpAt
  note right of registering
A send is registering with the relay.
Other sends wait for its key rather than
register too, which would replace it.
  end note
  state "registered" as registered
  registered : attempt, installId, installKey, at
  note right of registered
Every send uses this install's id and
key.
  end note
  state "unregistered" as unregistered
  unregistered : at, retryAt
  note right of unregistered
No usable key: the next send registers,
after a while if the relay turned the
last registration down or refused a new
key.
  end note
  [*] --> registering : REGISTER(attempt) (backend) / register
  [*] --> registered : ADOPT(attempt, installId, installKey) (backend) / adopted
  registering --> registered : REGISTERED(attempt, installId, installKey) (backend) [sameAttempt] / registered
  registering --> unregistered : FAILED(attempt) (backend) [sameAttempt] / failed
  registering --> registering : REGISTER(attempt) (backend) [lapsed] / register
  registering --> unregistered : LAPSED at giveUpAt / unregistered
  registered --> unregistered : REFUSED(attempt) (backend) [sameAttempt] / refused
  unregistered --> registering : REGISTER(attempt) (backend) / register
```

How a row is born:

- `REGISTER(attempt) (backend)` → `registering`. The first send through the relay registers this deployment with it.
- `ADOPT(attempt, installId, installKey) (backend)` → `registered`. An install registered before this machine (the relayInstall table) is taken over as it is, without registering again.

From `registering`:

- The clock sends `LAPSED` at giveUpAt. Forty seconds and the registering send hasn't answered: its action died, or the relay hung.
- `REGISTERED(attempt, installId, installKey) (backend)` [sameAttempt] → `registered`. The relay gave the install its id and a new key: every send uses them from now on.
- `FAILED(attempt) (backend)` [sameAttempt] → `unregistered`. The relay turned the registration down: sends fail at once for a minute, then the next tries again.
- `REGISTER(attempt) (backend)` [lapsed] stays put. The registering send ran out of time before the timer said so: this send registers instead, and the other's answer is dropped.
- `LAPSED at giveUpAt` → `unregistered`. Nothing came of the registration: the next send registers.

From `registered`:

- `REFUSED(attempt) (backend)` [sameAttempt] → `unregistered`. The relay refused this key (it forgot the install after 90 days unused, or a registration replaced it): the send that saw it registers again and sends once more. A key refused within two minutes of being given waits five minutes.

From `unregistered`:

- `REGISTER(attempt) (backend)` → `registering`. A send registers again.

## artifactAccessRequest

A visitor request to view a private hosted HTML page, waiting for the owner to make the page public or ignore it.

```mermaid
stateDiagram-v2
  direction LR
  state "pending" as pending
  pending : requestedAt, expiresAt
  note right of pending
Waiting for the owner to make the page
public or ignore the request.
  end note
  state "approved" as approved
  approved : resolvedAt
  note right of approved
The page was made public.
  end note
  state "ignored" as ignored
  ignored : resolvedAt
  note right of ignored
The owner dismissed the request without
changing visibility.
  end note
  state "expired" as expired
  expired : resolvedAt
  note right of expired
The request expired or the page was
unpublished.
  end note
  [*] --> pending : REQUEST (backend) / startPending
  pending --> approved : APPROVE (backend) / approve
  pending --> ignored : IGNORE (backend) / ignore
  pending --> expired : EXPIRE (backend) / expire
  pending --> expired : TIMED_OUT at expiresAt / expire
  approved --> [*]
  ignored --> [*]
  expired --> [*]
```

How a row is born:

- `REQUEST (backend)` → `pending`. A visitor on a private page asks the owner for access.

From `pending`:

- The clock sends `TIMED_OUT` at expiresAt. 24 hours passed without owner action, so the request expires.
- `APPROVE (backend)` → `approved`. The owner made the page Anyone with link.
- `IGNORE (backend)` → `ignored`. The owner ignored the request.
- `EXPIRE (backend)` → `expired`. The page was removed before the owner answered.
- `TIMED_OUT at expiresAt` → `expired`. 24 hours passed without owner action.

## cloudHost

The owner's cloud runner: one machine and disk in a Fly app of its own, made from the app, woken for messages, and deleted when the owner says or when it never came up.

```mermaid
stateDiagram-v2
  direction LR
  state "creating" as creating
  creating : retryAt, giveUpAt
  note right of creating
Fly is being asked for its disk and
machine.
  end note
  state "booting" as booting
  booting : machineId, giveUpAt
  note right of booting
The machine is on, installing the runner
and the CLIs. It checks in once they are
there.
  end note
  state "ready" as ready
  ready : machineId, at
  note right of ready
In use: asleep when idle, and woken by a
message (cloudRunner.ts).
  end note
  state "updating" as updating
  updating : machineId, commit, retryAt, giveUpAt, tries, started?
  note right of updating
Being started on another release, which
it downloads as it boots. Messages for
it wait.
  end note
  state "reverting" as reverting
  reverting : machineId, commit, retryAt, tries, blame, asked?, error?
  note right of reverting
The new release never came up: the last
one that worked, still on its disk, is
being put back. A release that was
started and never checked in isn't tried
again. No runner on it takes a message
meanwhile.
  end note
  state "moving" as moving
  moving : machineId, to, volume?, disk?, made?, retryAt, giveUpAt
  note right of moving
Its machine is deleted, then its disk is
copied to another region and a machine
made and started on that. Nothing can
write to the disk once its machine has
gone, so the copy has everything.
Messages for it wait.
  end note
  state "movingBack" as movingBack
  movingBack : machineId, to, volume?, disk?, why?, retryAt, tries, error?
  note right of movingBack
Whatever is on the disk it is not to use
is deleted, then it is put on its own
disk again where that is, on the machine
it had or one made the same.
  end note
  state "removing" as removing
  removing : settledAt, retryAt, tries, error?, refused?, appGone?, goneAt?
  note right of removing
Its key is dead, and its machine, disk
and app are being deleted. This goes on
until Fly says they are gone.
  end note
  state "failed" as failed
  failed : error, at
  note right of failed
It never came up, and nothing of it is
on Fly. The owner can see why, and set
one up again.
  end note
  state "removed" as removed
  removed : at
  note right of removed
Gone: the row is deleted in the step
that put it here.
  end note
  [*] --> creating : CREATE (owner) / create
  creating --> booting : CREATED(machineId) (server) / created
  creating --> removing : FAILED(error) (server) / failed
  creating --> creating : RETRY at retryAt [1. timeLeft] / createAgain
  creating --> removing : RETRY at retryAt [else] / createTimeout
  creating --> removing : REMOVE (owner) / cancel
  booting --> ready : READY (runner) / ready
  booting --> removing : BOOT_TIMEOUT at giveUpAt / bootTimeout
  booting --> removing : REMOVE (owner) / remove
  ready --> updating : UPDATE(commit) (server) / update
  ready --> moving : MOVE(region) (server) / move
  ready --> movingBack : USE_OLD_DISK(disk) (server) [isKept] / useOldDisk
  ready --> removing : REMOVE (owner) / remove
  updating --> ready : READY (runner) / updated
  updating --> ready : AWAKE (server) / leftAlone
  updating --> updating : STARTED (server) / started
  updating --> reverting : FAILED(error) (server) / notItsFault
  updating --> updating : RETRY at retryAt [1. timeLeft] / updateAgain
  updating --> reverting : RETRY at retryAt [else] / revert
  updating --> removing : REMOVE (owner) / remove
  reverting --> ready : REVERTED (server) / reverted
  reverting --> ready : READY (runner) [notAskedYet] / updated
  reverting --> reverting : ASKING (server) / asking
  reverting --> ready : BACK (runner) / reverted
  reverting --> reverting : STUCK(error) (server) / stuck
  reverting --> reverting : RETRY at retryAt / revertAgain
  reverting --> removing : REMOVE (owner) / remove
  moving --> moving : ASLEEP(volume) (server) / asleep
  moving --> moving : CLEARED (server) / cleared
  moving --> moving : MADE(machineId) (server) / made
  moving --> ready : ARRIVED (runner) [itIsMade] / arrived
  moving --> ready : AWAKE (server) / putOff
  moving --> ready : FAILED(error) (server) [1. notClearedYet] / moveFailed
  moving --> movingBack : FAILED(error) (server) [else] / moveRefused
  moving --> moving : RETRY at retryAt [1. timeLeft] / moveAgain
  moving --> ready : RETRY at retryAt [2. notClearedYet] / moveTimeout
  moving --> movingBack : RETRY at retryAt [else] / neverArrived
  moving --> removing : REMOVE (owner) / removeMoving
  movingBack --> ready : RETURNED(machineId) (server) / returned
  movingBack --> movingBack : STUCK(error) (server) / stuck
  movingBack --> movingBack : RETRY at retryAt / goBackAgain
  movingBack --> moving : MOVE_ANYWAY(region) (owner) [stuckOnItsDisk] / moveAnyway
  movingBack --> removing : REMOVE (owner) / removeMoving
  removing --> failed : GONE (server) [1. neverCameUp] / gone
  removing --> removed : GONE (server) [2. settled] / removed
  removing --> removing : GONE (server) [3. mayMakeSprites] / goneOnce
  removing --> removing : APP_GONE (server) [appWasThere] / appHasGone
  removing --> removing : SPRITES_REFUSED (server) / spritesRefused
  removing --> removing : REFUSED (server) / refused
  removing --> removing : RETRY at retryAt / removeAgain
  removing --> removed : FORGET (owner) [1. outOfReach] / removed
  removing --> removing : FORGET (owner) [2. appOutOfReach] / appGone
  failed --> removed : REMOVE (owner) / removed
  removed --> [*]
```

How a row is born:

- `CREATE (owner)` → `creating`. The owner has connected Fly and said who pays: its disk and machine are asked for.

From `creating`:

- The clock sends `RETRY` at retryAt. This try has had long enough, and hasn't said the machine is made.
- `CREATED(machineId) (server)` → `booting`. The machine is made and is starting.
- `FAILED(error) (server)` → `removing`. Fly said no in a way that trying again won't change.
- `RETRY at retryAt` [1. timeLeft] stays put. Another try, which finds whatever the last one made.
- `RETRY at retryAt` [else] → `removing`. Ten minutes of trying: whatever was made is deleted.
- `REMOVE (owner)` → `removing`. The owner cancels: whatever was made is deleted.

From `booting`:

- The clock sends `BOOT_TIMEOUT` at giveUpAt. Fifteen minutes, and its runner hasn't checked in.
- `READY (runner)` → `ready`. Its runner's first heartbeat. Its boot token stops working.
- `BOOT_TIMEOUT at giveUpAt` → `removing`. It never came up, so it is deleted rather than left on.
- `REMOVE (owner)` → `removing`. The owner cancels.

From `ready`:

- `UPDATE(commit) (server)` → `updating`. It is asleep with nothing waiting for it, and the main Mac runs another release: it is started on that one.
- `MOVE(region) (server)` → `moving`. The owner wants it in another region, and it is asleep with nothing waiting for it.
- `USE_OLD_DISK(disk) (server)` [isKept] → `movingBack`. By hand, when its disk in the new place turned out bad: the one it had before is the one in use, and the bad one is kept two weeks.
- `REMOVE (owner)` → `removing`. The owner deletes it, with everything on its disk.

From `updating`:

- The clock sends `RETRY` at retryAt. It hasn't checked in on that release yet.
- `READY (runner)` → `ready`. Its first heartbeat on the new release, which is now the one to go back to.
- `AWAKE (server)` → `ready`. Fly says it's on after all, so nothing was changed. It's updated another time.
- `STARTED (server)` stays put. Fly has started it on that release. If it never checks in now, the release is why.
- `FAILED(error) (server)` → `reverting`. Fly said no (its key, the money) in a way that trying again won't change. That says nothing of the release.
- `RETRY at retryAt` [1. timeLeft] stays put. Fly is looked at again, and started if it stopped.
- `RETRY at retryAt` [else] → `reverting`. Ten minutes, and the new release never checked in.
- `REMOVE (owner)` → `removing`. The owner deletes it.

From `reverting`:

- The clock sends `RETRY` at retryAt. Fly hasn't said the old release is back.
- `REVERTED (server)` → `ready`. Asleep on the release it had, and woken by the next message as before.
- `READY (runner)` [notAskedYet] → `ready`. The new release came up late, before Fly was asked for the old one, so it is kept.
- `ASKING (server)` stays put. Fly is about to be asked for the old release. From here this goes on until that one is back.
- `BACK (runner)` → `ready`. A heartbeat from a runner that says it is on the old release, however it was started: there is nothing to put back.
- `STUCK(error) (server)` stays put. Fly won't let it be put back. The owner is told why, messages fail with that, and it goes on being tried.
- `RETRY at retryAt` stays put. Fly is asked again, up to an hour apart.
- `REMOVE (owner)` → `removing`. The owner deletes it.

From `moving`:

- The clock sends `RETRY` at retryAt. It hasn't checked in from there yet.
- `ASLEEP(volume) (server)` stays put. Fly says its machine is off. Which disk it has is kept, and then the machine is asked to go.
- `CLEARED (server)` stays put. Fly lists that machine no more, and its disk is still there. Only now is the name chosen for the copy.
- `MADE(machineId) (server)` stays put. The new machine is there, on the copy, not started. Which one it is is kept, and then it is started.
- `ARRIVED (runner)` [itIsMade] → `ready`. Its runner checks in, which only the new machine can: that is the one in use now. The old disk is deleted two weeks later.
- `AWAKE (server)` → `ready`. Fly says its machine is on after all, so nothing was changed. It is moved another time.
- `FAILED(error) (server)` [1. notClearedYet] → `ready`. Fly said no in a way that trying again won't change. It stays where it was, and the owner is told why.
- `FAILED(error) (server)` [else] → `movingBack`. Fly said no once its machine may have gone: one is made on the old disk.
- `RETRY at retryAt` [1. timeLeft] stays put. Fly is looked at again, and what is left to do is done.
- `RETRY at retryAt` [2. notClearedYet] → `ready`. Twenty minutes, and Fly never answered. It stays where it was.
- `RETRY at retryAt` [else] → `movingBack`. Twenty minutes, and the new one never checked in.
- `REMOVE (owner)` → `removing`. The owner deletes it, with both disks.

From `movingBack`:

- The clock sends `RETRY` at retryAt. Fly hasn't said it's back.
- `RETURNED(machineId) (server)` → `ready`. Its machine is there on its own disk, asleep, and no other is left.
- `STUCK(error) (server)` stays put. Fly won't delete the one or make the other. The owner is told why, messages fail with that, and it goes on being tried. Its disk stays as it is.
- `RETRY at retryAt` stays put. Fly is asked again, up to ten minutes apart, for as long as it takes.
- `MOVE_ANYWAY(region) (owner)` [stuckOnItsDisk] → `moving`. The owner would rather have it moved than wait for room where its disk is. The disk is copied again: what the first move made isn't used.
- `REMOVE (owner)` → `removing`. The owner deletes it, with both disks.

From `removing`:

- The clock sends `RETRY` at retryAt. Fly hasn't said it's all gone.
- `GONE (server)` [1. neverCameUp] → `failed`. Nothing is left on Fly. What went wrong is kept for the owner.
- `GONE (server)` [2. settled] → `removed`. Nothing is left on Fly, and the row goes in this step.
- `GONE (server)` [3. mayMakeSprites] stays put. Nothing is left, but a Sprite that was being made as its machine went may not be listed yet: they are looked for again a few minutes later.
- `APP_GONE (server)` [appWasThere] stays put. Fly says the app has gone, whatever comes of its Sprites. Its key isn't used again, as it can stop working then.
- `SPRITES_REFUSED (server)` stays put. Its machine, disk and app have gone, but its Sprites can't be deleted with the key for them: the owner is asked to delete those on fly.io. It goes on being tried.
- `REFUSED (server)` stays put. Fly turned the app's key down: the owner is asked to delete the app on fly.io. Its Sprites are deleted all the same. It goes on being tried.
- `RETRY at retryAt` stays put. Fly is asked again.
- `FORGET (owner)` [1. outOfReach] → `removed`. The owner says they have deleted what was left on fly.io themselves, or a copy of the data lets go of it.
- `FORGET (owner)` [2. appOutOfReach] stays put. The owner says they have deleted the app on fly.io themselves. Its Sprites are not in the app, so it is not let go of until Fly says they have gone too.

From `failed`:

- `REMOVE (owner)` → `removed`. The owner puts it away, or sets up another.
