---
id: memoryVaultLocal
name: Local-only Memory Vault
title: Keep memory files on this runner and learn within one project at a time
added: 2026-12-16
on: false
reminder: c2e92ed5
---

## What it does

It pauses all memory file transfers on this runner, the main Mac's native memory files and the memory vault's alike, and Settings > Runners won't switch another computer on while it's on. Existing copies stay where they are. New learning and recall use a single project. Threads with no project or several projects skip learning. Approved rules still apply. Models still process context and ordinary thread and project sync continues. A computer you add gets this Mac's memory unless its switch is off, and with this on it can still receive the copy your Convex already holds. So switch every other computer's Get this Mac's memory off to keep it from them, and before removing this protection.

## Lives in

The memory transport in memory-sync.ts, the session and tool hooks in memory-vault.ts, and the project filter in librarian.ts and dream-prompt.ts. The refusal to switch a runner on is in `runners.setMemoryAccess` in main.ts.

## Taking it out

Keep the privacy checks for anyone using this setting. Before retiring the switch, migrate their choice to the replacement policy without resuming transfers.
