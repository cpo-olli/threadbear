## Claude and other agents outside Threadbear
<!-- slug: outside-agents -->

This is an experiment, off until you turn on **Agents outside Threadbear** in
Settings > Advanced > Experiments, on your main computer. Each other computer
has the same switch for its own threads.

Say you're in the Claude app on your phone and want to know how a thread on
your Mac is getting on, or have it run the tests again. Claude can do that
once it's connected to your Threadbear backend, which is also an MCP server.
A connected agent can list your threads, read their messages, write in one and
wait for the reply, and start a new thread in a folder or project you already
have threads in. It can't pick the new thread's model, login or access: that
runs on Claude, as your new threads do.

To connect one:

1. Open the website's gear menu, choose **Connected agents** and press **Connect
   an agent**. That copies an address ending in `/mcp`, and lets one agent
   connect in the next ten minutes.
2. Add the address to the agent: in claude.ai as a custom connector, in Claude
   Code with `claude mcp add --transport http threadbear <address>`.
3. The agent opens a Threadbear page in your browser. It shows what the agent
   calls itself, where allowing sends the connection, and what it asked to do.
   Press **Allow**. Nobody has checked that name, so only do it for an agent
   you're connecting yourself.

If you see that page without having pressed **Connect an agent** first, there's
nothing on it to allow: somebody may have sent you a link to connect an agent of
theirs. If it was you, press the button, then connect again from the agent.

The browser has to be signed in to the website first (Settings > Phone &
browser > Open signed in, on the Mac). An app that opens the page in a browser
of its own needs signing in there too.

An agent that takes a key instead of signing in gets one from the same page:
name it, tick **Read only** if it should never write, and press **Make a key**.
The key shows once, with the `claude mcp add` command that uses it.

**What it sends is never taken as yours.** The message says which agent it came
from, on the Mac, your phone and the website. From then on the thread works on
no more than Auto, and asks you on a card before it sends, posts or reaches
another thread, until you write there yourself or pick Full access. A thread it
starts begins that way. This holds even with "Hold a thread after an email"
off, which is about emails. It can't answer a question or an approval that's
waiting for you, and a thread that's busy gets its message afterwards. A thread
on Codex or Grok doesn't act on one: it's kept there and goes in with your next
message, and the agent is told so.

A connected agent sees what your phone does, your messages and the agent's
replies with no tool output, and less of it. Threads in a private folder, in a
project that has one, and archived ones are left out. So Quiet inbox leaves a
thread one has written in where it is, for the agent to read the reply, until
you write there or archive it yourself. It still reads whatever a
thread says, and a thread it writes to can look at files on your Mac and tell it
what's in them, so connect only agents you'd trust with that. Give a read-only
key to one that only needs to look.

If the thread's computer is asleep, a message waits and goes when it wakes.
There are limits on how much each connection can send, start and read.

Connected agents lists each connection and key with when it was last used.
**Disconnect** stops it reading or sending anything more at once, and drops
anything it sent that your computer hasn't picked up. A message already waiting
in a thread there still runs, held as above, unless you make the thread's
folder private. Turning the experiment off stops all of them, that kind of
message too, and keeps the list for when you turn it on again. One already
waiting in a thread on another of your computers stops only once you turn it
off there too. A connection also ends when the browser you allowed it from is
signed out in Settings > Phone & browser, or when that browser's sign-in runs
out.
