---
id: cloudRunner
name: Cloud runner
title: Cloud runner: one machine of your own on Fly, made from the app, that works while your Mac is off
added: 2026-12-22
on: false
reminder: c86fb8d5
---

## What it does

Adds Cloud to Runs on. Pick it and a window sets it up: you sign in to Fly in the browser and say which organization pays. Send your message whenever you like: the thread waits on your Mac until Cloud is ready, then starts there by itself, with its repo. Threadbear makes one Linux machine with a 10 GB disk in your Fly account, for all the threads you send there. It can use your Mac's Claude logins if you say so. A private repo asks you once to sign in to GitHub, with a code, and a Codex thread asks you to sign in to Codex the same way. It sleeps when nothing is running and wakes for your next message, even with your Mac off. Fly charges about 2 cents an hour while it's awake and about US$1.50 a month for the disk. The same Fly approval lets it give each Claude thread a small machine of its own, on Fly's Sprites, and Cloud then lives in Virginia, next to them. Settings > Runners allows that for a Cloud you already have, and moves it there. Deleting it removes the machine, everything on its disk and its threads' machines. You do that in Settings > Runners.

## Lives in

`runner/src/fly-connect.ts` and `sprites-mint.ts` (signing in to Fly, and the keys that makes), `sprites-scope.ts` (what the Sprites key may do, which the backend checks too), `sprites-key.ts` and `sprites-access.ts` (the Sprites key on the machine) and `runner/src/cloud-runner.ts`, with `cloud-methods.ts` (the `cloudRunner.*` methods), `runner/src/cloud-starts.ts` (threads waiting on the Mac to start there) and `runner/src/cloud-codex.ts` (following its sign-in to Codex), wired in `runner/src/main.ts`; `runner/src/cloud-folders.ts`, `cloud-copies.ts`, `github-sign-in.ts`, `codex-sign-in.ts` and `cloud-arrivals.ts` (its repo and each thread's copy of it, GitHub's and Codex's sign-ins and taking each message once, on the machine); `runner/src/cloud-sprites.ts`, `sprite-process.ts`, `sprite-shim.mjs`, `sprite-scripts.ts`, `sprite-tools.ts`, `sprites-api.ts`, `runner/sprite-logins.ts` and `runner/unheard.ts` (a Fly Sprite for each Claude thread there); `desktop/gpui/src/cloud_setup.rs`, `desktop/gpui/src/cloud_card.rs`, `desktop/core/src/cloud.rs` and `desktop/gpui/src/settings_window/cloud.rs` (the setup window, the card and settings); `convex/cloudHost.ts`, `cloudHostMachine.ts`, `cloudHostStates.ts`, `cloudFly.ts` and `cloudSprites.ts` (making, moving and deleting the machine, and its Sprites), `convex/cloudRunner.ts` and `cloudControl.ts` (waking it), `convex/cloudTidy.ts` and `runner/src/in-words.ts` (its threads tidied while it sleeps); `runner/scripts/fly-runner.sh` and `cloud-tools.sh` (what the machine runs).

## Taking it out

Delete your cloud runner first, or Fly goes on charging for it, and remove its key (“Threadbear Cloud tb-…”) in your organization's Sprites tokens on fly.io. Then delete the files above, the lines for the `cloudRunner.*` and `threads.cloudStart` methods in `main.ts` and `rpc-gate.ts`, `cloudStart` on threads (`store.ts`, `protocol.ts`), `sprites` on the runner and `sprite` in the Claude adapter's options, the `cloud.prepare`, `cloud.thread`, `github.signIn` and `codex.signIn` calls in `convex/relay.ts` and `sync.ts`, `holdSnoozes`, `heldRestarts` and `letSnoozesEnd` on the runner, `readQueue`, `sendRows` and `rowsOf` in `runner/src/sync.ts`, the `cloudHosts`, `cloudIntervals` and `cloudTidies` tables once they're empty, `kept` on commands, `rowsSent`, `newsAt` on threads and on the runner, and the `cloudPlace` and `cloudTidy.ts` uses in `convex/machines.ts`, `sync.ts`, `relay.ts`, `phone.ts` and `moves.ts`.
