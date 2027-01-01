---
id: outsideAgents
name: Agents outside Threadbear
title: Agents outside Threadbear: one you connect over MCP (the Claude app on your phone, say) can list threads, read them, write in them and start new ones, held back as an email is
added: 2026-12-31
on: false
reminder: 5bc459de
---

## What it does

Lets an agent that isn't in Threadbear, like the Claude app on your phone, work with your threads over MCP. Connect an agent, in Connected agents in the website's gear menu, copies the address to give it and lets one connect in the next ten minutes: it opens a page on your site where you press Allow. After that it can list your threads, read them, write in one and start a new one, in a folder or project you already have threads in. Connected agents lists the ones you've allowed, and Disconnect stops one reading or sending anything more (a message already waiting in a thread still runs). What it sends is never taken as yours: the message says which agent it came from, and the thread works on no more than Auto and asks you before sending, posting or reaching another thread, until you next write there yourself. That holds even with "Hold a thread after an email" off. A Codex thread keeps the message for your next one instead of acting on it, and a thread it starts always runs on Claude. Threads in a private folder, in a project that has one, and archived threads are left out. It needs Convex connected and the website deployed, and each computer has its own switch: this one also has to be on where your main Mac's threads are, or nothing connects at all. Turning it off there stops every connected agent, and keeps the list for when you turn it on again.

## Lives in

`runner/src/outside-agents.ts` (what's on offer, and taking a message), `runner/src/connected-agent.ts` (the message's shape and its first line, shared with the backend), the `mcp` source in `runner/src/runner/outside.ts` (`heldWhatever`, `strictest`), `outsideAgents` on the heartbeat, `offered` on a thread's row and the `outside` command in `runner/src/sync.ts`; `convex/mcp.ts` (the tools and the sign-in), `convex/mcpThreads.ts` (what they read and send), `convex/outsideAgents.ts` (whether it's on, and stopping what's waiting), the `@convex-dev/mcp` component in `convex/convex.config.ts` and its routes in `convex/http.ts`; `web/src/connect.tsx` (the Allow page and Connected agents). The contract is docs/protocol/outside.md, "Agents connected over MCP". Tests: `runner/test/unit/outside-agents.test.ts` and `mcp-threads-backend.test.ts`.

## Taking it out

Delete the files above and their tests, the component and its routes, the `/connect` page and the menu row, the `outside` command kind and `offered` and `outsideAgents` in `convex/schema.ts` and `sync.ts` (once no row has them), and their lines in `runner/src/sync.ts` and `main.ts`. Leave the `mcp` source in `runner/src/runner/outside.ts` until no thread is held by one (`outside.source` in its record), or those threads would go free. Then `npm run experiment-docs` in `runner/`.
