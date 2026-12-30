Feature: A plugin that uses an account of yours
  As someone with a plugin that reads my issues from another site
  I want to give Threadbear the key, not the plugin
  So it can read them without ever having it

  # docs/protocol/plugins.md, "Signing in": the GPUI app only. The mock
  # (@plugin-sign-ins) has two more plugins on: Issues, which wants a key for
  # Tracker, and Film diary, which wants a sign-in to Films in the browser. A
  # site only turns a key down once something's read with it: the key "wrong"
  # is taken, then refused.

  Background:
    Given the app is connected to a runner with the demo threads

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: What it can do says which account it uses, over what it only links to
    When I open the Plugins page
    And I pick the plugin "Issues"
    Then the plugin can do these in order:
      | Read and change things in your “Tracker” account, with a key you make at tracker.example/settings/keys. The key is sent only to api.tracker.example |
      | Talk to this site by itself, and send it whatever the plugin reads api.tracker.example |
      | Show links to tracker.example |
      | See the thread's title |
    When I pick the plugin "Worktrees"
    Then the plugin's page has nothing to sign in to

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: A key is pasted into a sheet, and nothing the app says has it
    When I open the Plugins page
    And I pick the plugin "Issues"
    Then the sign-in card says "Sign in to Tracker" and "Issues needs a key of yours. It's sent only to api.tracker.example."
    When I press "Paste your key for Tracker" on the sign-in card
    Then the sign-in sheet says "Threadbear keeps it on this computer and sends it only to api.tracker.example. The plugin never sees it."
    When I press "Open https://tracker.example/settings/keys in your browser" on the sign-in sheet
    Then "https://tracker.example/settings/keys" was opened in the browser
    When I press "Paste your key first" on the sign-in sheet
    Then the sign-in sheet has no problem
    When I paste "clé-mock-1234" into the sign-in sheet
    And I press "Sign in to Tracker" on the sign-in sheet
    Then the sign-in sheet's problem is "That doesn't look like a key: it should be one line of plain characters."
    When I paste "key-mock-1234" into the sign-in sheet
    And I press Return in the sign-in sheet
    Then the sign-in sheet is gone
    And the plugin's page says it's signed in to "Tracker"
    And nothing the app says has "mock-1234" in it
    When I press "Forget your key for Tracker on this computer. Tracker still has it until you remove it there" on the sign-in card
    Then the sign-in card says "Sign in to Tracker"

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: Closing the sheet leaves the key nowhere
    When I open the Plugins page
    And I pick the plugin "Issues"
    And I press "Paste your key for Tracker" on the sign-in card
    And I paste "key-mock-1234" into the sign-in sheet
    And I press "Close this without signing in" on the sign-in sheet
    Then the sign-in sheet is gone
    When I press "Paste your key for Tracker" on the sign-in card
    And I press "Paste your key first" on the sign-in sheet
    Then the sign-in sheet has no problem

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: A key the site turns down is asked for again
    When I open the Plugins page
    And I pick the plugin "Issues"
    And I press "Paste your key for Tracker" on the sign-in card
    And I paste "wrong" into the sign-in sheet
    And I press "Sign in to Tracker" on the sign-in sheet
    Then the sign-in sheet is gone
    And the sign-in card says "Tracker didn't take your key. Sign in again."

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: One in the browser waits for you there, and can be opened again or stopped
    When I open the Plugins page
    And I pick the plugin "Film diary"
    Then the sign-in card says "Sign in to Films" and "Film diary needs your account. It's used only at api.films.example."
    When I press "Sign in to Films in your browser" on the sign-in card
    Then "https://films.example/oauth/authorize?client_id=mock&state=mock" was opened in the browser
    And the sign-in card says "Sign in to Films" and "Finish signing in in your browser."
    When I press "Open the page to sign in to Films again" on the sign-in card
    Then "https://films.example/oauth/authorize?client_id=mock&state=mock" was opened in the browser
    # You've been to the page, so there's none to open: it's being finished.
    When the browser has been to the page for "film-diary"
    And I press "Open the page to sign in to Films again" on the sign-in card
    Then the sign-in card says "Sign in to Films" and "Finish signing in in your browser."
    And nothing was opened in the browser
    When I press "Stop signing in to Films" on the sign-in card
    Then the sign-in card says "Sign in to Films" and "Film diary needs your account. It's used only at api.films.example."
    When I press "Sign in to Films in your browser" on the sign-in card
    And the browser comes back to "film-diary" saying "It was turned down in the browser."
    Then the sign-in card's problem is "It was turned down in the browser."
    When I press "Sign in to Films in your browser" on the sign-in card
    And the browser comes back to "film-diary" signed in
    Then the plugin's page says it's signed in to "Films"

  @plugins.signin @plugins @plugin-sign-ins
  Scenario: A press while Threadbear is updating says so, and can be made again
    When I open the Plugins page
    And I pick the plugin "Film diary"
    And the runner is handing over to a new one
    And I press "Sign in to Films in your browser" on the sign-in card
    Then the sign-in card's problem is "Threadbear is updating. Try again in a moment."
    And nothing was opened in the browser
    When I press "Sign in to Films in your browser" on the sign-in card
    Then the sign-in card says "Sign in to Films" and "Finish signing in in your browser."

  # A list on show is asked for every 15 seconds: signing in doesn't wait for that.
  @plugins.signin @panel.list @plugins @plugin-sign-ins
  Scenario: Its panel asks where its rows would be, and has them as soon as you're in
    When I open the thread "Rebuild the three landing pages"
    And the thread gets the panels of the plugins that sign in
    And I show the "plugin.issues.mine" section of the pane
    Then the panel's sign-in card says "Sign in to Tracker", over no rows
    When I press "Paste your key for Tracker" on the sign-in card
    And I paste "key-mock-1234" into the sign-in sheet
    And I press "Sign in to Tracker" on the sign-in sheet
    Then the list panel has the row "Uploads stop at 99%" straight away
    And the panel has no sign-in card
    And nothing the app says has "mock-1234" in it

  @plugins.signin @panel.list @plugins @plugin-sign-ins
  Scenario: What a panel can read without it stays under the card
    When I open the thread "Rebuild the three landing pages"
    And the thread gets the panels of the plugins that sign in
    And I show the "plugin.film-diary.watched" section of the pane
    Then the panel's sign-in card says "Sign in to Films", over the row "Night Ferry"
    When I press "Sign in to Films in your browser" on the sign-in card
    And the browser comes back to "film-diary" signed in
    Then the list panel has the row "The Long Walk Home" straight away
    And the panel has no sign-in card
