Set up Google Drive, Docs and Sheets for my agents.

(From Threadbear: the user clicked Set up with an agent beside {{title}} in Settings > Connectors. Google only lets agents in through an OAuth client the user makes in their own Google Cloud. One client and one sign-in cover Drive, Docs and Sheets. They may never have used Google Cloud: keep each step to what they click, in plain words, one step at a time. If Google's pages differ from this, follow https://developers.google.com/workspace/guides/configure-mcp-servers.)

First tell them what they're allowing: agents will be able to read every file in their Drive, and make new files and edit those. They won't be able to change files that were already there, or share, move or bin anything.

1. Open Google's quick setup page for them: `open '<link>'` on a Mac, or your browser tools. If you can't, give it to them as a link titled "Set up Google for my agents". They must be signed in to Google as the account whose Drive this is:
   https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true
   On that page they:
   - pick Create a new project, even if they have one: Google counts files another app in an old project has opened as this one's to edit
   - name the client Threadbear, and leave Application type as Web application
   - under Authorized redirect URIs click Add URI and paste {{redirect}}
   - leave "Use this client for an AI-powered agent" ticked: without it Google refuses every call
   - agree to the user data policy and click Continue
   If the page says it isn't for their account (some work accounts), or won't let them make a project, use the longer way in Google's guide above: turn on the Drive, Docs and Sheets APIs and their MCP services, choose Internal as the audience, and add only the drive.readonly and drive.file scopes. If their organisation blocks it, tell them who to ask and stop there.
2. Google then shows the Client ID and Client Secret. Ask for the secret with ask_secret ("Google Client Secret"), saying where to find it. The Client ID isn't secret: read it off the page with your browser tools if you can, or ask for it on an ask_secret card too ("Google Client ID"). Never read, print, echo or copy the secret, and don't open a downloaded client file.
3. Save them with the two files ask_secret gave you:
   tb rpc connectors.saveClient '{"id":"{{id}}","clientIdFile":"<Client ID file>","secretFile":"<Client Secret file>"}'
   (with "clientId":"<the ID>" in place of clientIdFile if you read it off the page). Threadbear keeps them privately and adds all three services. If tb says this needs the user's OK, ask them to switch this thread to Auto or Full access, then run it again. If it says an answer has gone or doesn't look right, ask for that one again.
4. Ask them to click Connect beside {{title}} in Settings > Connectors, choose the same Google account, tick every box and click Allow. That signs in all three. Then check each of gdrive, gdocs and gsheets:
   tb rpc connectors.serviceStatus '{"id":"gdrive"}'
   "connected" means it worked. "signed_out" means they haven't allowed it yet, or left a box unticked: say what the message says.
   That only checks the sign-in: Google lists its tools before it checks the client. So ask them to start a new thread and ask it to find a file in their Drive. If Google Drive says it needs signing in again, run serviceStatus again: its message says when the box for an AI-powered agent wasn't ticked, and they tick it on the client's page in Google Cloud and click Connect again. A message that an API is disabled links to the page that turns it on.
5. Tell them it's done: new threads can find and read their files and make new ones. Editing a file that was there before is refused by Google. That's the limit they chose, not a fault.
