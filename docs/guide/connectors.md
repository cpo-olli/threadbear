## Connectors
<!-- slug: connectors -->

<!-- picture: /docs-img/connectors.webp alt: Connectors: each service and whether it's signed in -->

Open **Settings > Connectors** and click **Add** beside a service.
Choose **Connect** if it needs a sign-in, then refresh the list. Once you
have accounts, they appear first with their service logos. **Show** reveals
services you can add on this device. An account listed through a host is
already available. New sessions on this runner can use the same connection across Claude,
Codex and agents that accept HTTP MCP servers. You can skip this during
setup or in Updates. Both suggestions go away once you choose or skip.

Threadbear leaves your provider settings alone. When Codex and the built-in
Gmail connection identify the same mailbox and agree on its labels, **Apply**
hides the shared List labels action for that Codex login in new sessions.
Codex keeps its own label list, including its extra fields.
**Undo** brings it back. Other actions and other mailboxes stay available.
Agents can't send, reply, delete, share or invite through the built-in
services: the default rules block those and allow drafts, so a message waits
in your drafts for you to send.

The host can limit which accounts each provider can use. Threadbear applies
those limits automatically when you switch providers.

Agents can look through everything you've connected in one go. Ask "what do
we know about the studio lease?" and the agent runs one search across your
mail, calendars, messages, Notion and Slack's public channels, gets a few
short results from each, and opens the ones worth reading in full. It only
looks where that session could already look. A call the rules block is
skipped, and the answer names any service it couldn't search, such as one
that's signed out.
[Shared connections](https://github.com/mikecann/threadbear/blob/main/docs/shared-connectors.md#one-search-across-your-services)
says which services take part and how a service of your own can join.

Slack only lets agents in through an app your own workspace makes, so its
row says **Needs your own Slack app** and has **Set up with an agent**
instead of Add. That starts a thread that opens Slack's page for making the
app with everything filled in. You pick your workspace, click Create and
Install and Allow, then paste the app's Client ID and Client Secret into the
cards the thread shows (the agent never sees the secret). Then click
**Connect** beside Slack and Allow once more on Slack's sign-in page. Agents can then read and search your public channels and save drafts
for you to send. Sending or scheduling a message is blocked. If your
workspace only lets admins add apps, Slack says so, and you'll need an admin.

Google Drive, Docs and Sheets need a Google Cloud client of your own, so they
have **Set up with an agent** too. One setup and one sign-in cover all three.
Agents can then find and read every file in your Drive, and make new docs,
sheets and files, which they can edit. They can't change a file you already
had, and they can't share, move or bin anything: new files land in My Drive
for you to put where you want.

Sharing is optional. Google needs a Google Cloud client, and sharing with
another runner needs a host that runner can reach. See
[Shared connections](https://github.com/mikecann/threadbear/blob/main/docs/shared-connectors.md) for setup. An existing
[PlugBear](https://github.com/mikecann/plugbear) gateway keeps working.

A blue dot on the Settings gear means a service needs your attention.
Choose **Connect** beside that account to open its sign-in page. The round
arrow checks all connections again.

When an agent runs into a service that needs signing in, it asks you in its
reply, with a button that opens the page to do it on. That's only when the
gateway itself says the service is signed out (or claude.ai's own sign-in
error comes back), never because an email or a page the agent read says
so: those are anyone's words, so a "sign in again" in them asks nothing. claude.ai's own
connectors are signed in on claude.ai (Settings > Connectors), on the login
the thread runs on.
