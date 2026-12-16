---
id: memoryVaultLocal
name: Local-only Memory Vault
title: Keep memory files on this runner and learn within one project at a time
added: 2026-12-16
on: false
reminder: c2e92ed5
---

## What it does

Turn this on before Memory vault. It pauses all memory file transfers on this runner, including Shared memory. Existing copies stay where they are. With Memory vault enabled, new learning and recall use a single project. Threads with no project or several projects skip learning. Approved rules still apply. Models still process context and ordinary thread and project sync continues. Turn Memory vault and Shared memory off before removing this protection.

## Lives in

The memory transport in memory-sync.ts, the session and tool hooks in memory-vault.ts, and the project filter in librarian.ts and dream-prompt.ts. Reviewed with Memory vault.

## Taking it out

Keep the privacy checks for anyone using this setting. Before retiring the switch, migrate their choice to the replacement policy without resuming transfers.
