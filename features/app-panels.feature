Feature: A plugin's panel that's in no thread
  As someone who keeps an eye on comments or servers while working on other things
  I want a plugin's panel on the right whichever thread is open, and with none
  So I don't have to find the thread that has it, or lose my place in it

  # docs/protocol/plugins.md, "A panel in no thread": the GPUI app only. The
  # mock (@plugin-app-panels) has two plugins on. Server health is in no
  # project, so it's read at once. Channel is for northwind, with a list (Video
  # comments) and a page (Video numbers), both waiting for its Start there.

  Background:
    Given the app is connected to a runner with the demo threads

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Its button is at the foot of the rail in every thread, in the same place
    When I open the thread "Add dark mode to the dashboard"
    Then the right rail ends with "Files | Video comments | Video numbers | Server health"
    And the rail's "Server health" button counts 1 and says "1 of 4 is slow"
    And the rail's "Video comments" button is for "northwind"
    And I note where the rail's "Server health" button is
    When I open the thread "Rename the Settings tabs"
    Then the right rail ends with "Files | Video comments | Video numbers | Server health"
    And the rail's "Server health" button hasn't moved
    When I start a new thread
    Then the rail's "Server health" button hasn't moved

  @plugins.panels @plugins @plugin-app-panels
  Scenario: With no thread open the rail is there for it, and it opens
    When I start a new thread
    Then the right rail has only "Video comments | Video numbers | Server health"
    When I click "Server health" in the right rail
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    When I click "Server health" in the right rail
    Then the app-wide panel "Server health" is closed

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Clicked while the panels are hidden, it's shown rather than closed
    When I open the thread "Add dark mode to the dashboard"
    And I click "Server health" in the right rail
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    When I click "Hide Panels" in the right rail
    Then the right rail has a "Show Panels" button
    When I click "Server health" in the right rail
    Then the right rail has a "Hide Panels" button
    And the app-wide panel "Server health" shows "api | web | docs | mail"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: It stays as it is from one thread to another, and isn't read again for it
    When I open the thread "Add dark mode to the dashboard"
    And I click "Server health" in the right rail
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    When I open the thread "Rename the Settings tabs"
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    When I start a new thread
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    And the app-wide panel "Server health" has been read 1 time, 1 of them as I opened it

  @plugins.panels @plugins @plugin-app-panels
  Scenario: It's open again after a restart, and can't be pinned to a thread
    When I open the thread "Add dark mode to the dashboard"
    And I click "Server health" in the right rail
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    And the "plugin.server-health.servers" panel's menu offers nothing
    When the app is quit and opened again
    Then the app-wide panel "Server health" shows "api | web | docs | mail"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Nothing runs in its project before Start, which is in the panel itself
    When I start a new thread
    And I click "Video comments" in the right rail
    Then the app-wide panel "Video comments" offers Start for "node scripts/comments.mjs --waiting | node scripts/numbers.mjs"
    And the app-wide panel "Video comments" has been read 0 times, 0 of them as I opened it
    When I press Start in the panel for "northwind"
    Then the app-wide panel "Video comments" shows "Which keyboard is that? | Could you do one on testing? | The link in the notes is broken | Thanks, this helped a lot"
    And the rail's "Video comments" button counts 3 and says "3 waiting for a reply"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: A page is there before Start, under a line that offers it for its count
    When I open the thread "Add dark mode to the dashboard"
    And I click "Video numbers" in the right rail
    Then the app-wide panel "Video numbers" shows its page under "Start: node scripts/comments.mjs --waiting, node scripts/numbers.mjs"
    When I press Start in the panel for "northwind"
    Then the app-wide panel "Video numbers" shows its page with no line over it
    And the rail's "Video numbers" button counts 12 and says ""

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Where an agent has worked with Full access, opening it is all there is to do
    When I start a new thread
    Given an agent has worked with Full access in the project of the app-wide panel "Video comments"
    When I click "Video comments" in the right rail
    Then the app-wide panel "Video comments" shows "Which keyboard is that? | Could you do one on testing? | The link in the notes is broken | Thanks, this helped a lot"
    And the rail's "Video comments" button counts 3 and says "3 waiting for a reply"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: A page there has nothing over it, and counts once I've opened it
    When I open the thread "Add dark mode to the dashboard"
    Given an agent has worked with Full access in the project of the app-wide panel "Video numbers"
    When I click "Video numbers" in the right rail
    Then the app-wide panel "Video numbers" shows its page with no line over it
    And the rail's "Video numbers" button counts 12 and says ""

  @plugins.panels @plugins @plugin-app-panels
  Scenario: It has Start to press if an agent there has begun asking first, and no error
    When I start a new thread
    Given an agent has worked with Full access in the project of the app-wide panel "Video comments"
    And an agent that asks first has just started there
    When I click "Video comments" in the right rail
    Then the app-wide panel "Video comments" offers Start for "node scripts/comments.mjs --waiting | node scripts/numbers.mjs"
    And there's no error bar
    When I press Start in the panel for "northwind"
    Then the app-wide panel "Video comments" shows "Which keyboard is that? | Could you do one on testing? | The link in the notes is broken | Thanks, this helped a lot"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: A read that fails keeps its rows, with why over them and Refresh beside it
    When I open the thread "Add dark mode to the dashboard"
    And I click "Server health" in the right rail
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    Given the app-wide panel "Server health" next says it's 12 minutes old, with "no answer from the servers"
    When I press the control "Refresh Server health"
    Then the app-wide panel "Server health" has the line "Couldn't be read: no answer from the servers. These rows are from 12 min ago."
    And the app-wide panel "Server health" shows "api | web | docs | mail"
    Given the app-wide panel "Server health" next has only the row "All well"
    When I press the control "Read it again now"
    Then the app-wide panel "Server health" shows "All well"
    And the app-wide panel "Server health" has no line over it

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Where an agent asks first it's read when I say, and the panel says so
    When I open the thread "Add dark mode to the dashboard"
    And I click "Video comments" in the right rail
    And I press Start in the panel for "northwind"
    Then the app-wide panel "Video comments" shows "Which keyboard is that? | Could you do one on testing? | The link in the notes is broken | Thanks, this helped a lot"
    Given the app-wide panel "Video comments" next says it's waiting for me
    When I press the control "Refresh Video comments, for northwind"
    Then the app-wide panel "Video comments" has the line "These rows are from 12 min ago. An agent in northwind asks before it runs things, so this is read only when you ask."

  @plugins.panels @plugins @plugin-app-panels
  Scenario: An agent shows it from its thread, which isn't my opening it
    When I open the thread "Add dark mode to the dashboard"
    And I'm looking at the app
    And the agent asks to show the "plugin.server-health.servers" panel
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    And the runner heard the panel was shown
    And the app-wide panel "Server health" has been read 1 time, 0 of them as I opened it

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Nor is it a Start where my opening it would be one
    When I open the thread "Add dark mode to the dashboard"
    And I'm looking at the app
    Given an agent has worked with Full access in the project of the app-wide panel "Video comments"
    When the agent asks to show the "plugin.channel.comments" panel
    Then the app-wide panel "Video comments" offers Start for "node scripts/comments.mjs --waiting | node scripts/numbers.mjs"
    When the app is quit and opened again
    Then the app-wide panel "Video comments" offers Start for "node scripts/comments.mjs --waiting | node scripts/numbers.mjs"
    And the app-wide panel "Video comments" has been read 0 times, 0 of them as I opened it
    When I press Start in the panel for "northwind"
    Then the app-wide panel "Video comments" shows "Which keyboard is that? | Could you do one on testing? | The link in the notes is broken | Thanks, this helped a lot"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: Its plugin's page opens it, and turned off it's gone from the rail
    When I open the Plugins page
    And I pick the plugin "Server health"
    And I press the control "Open Server health on the right"
    Then the app-wide panel "Server health" shows "api | web | docs | mail"
    When I switch the plugin off
    Then there's no app-wide panel "Server health"
    When I go back to the threads
    And I start a new thread
    Then the right rail has only "Video comments | Video numbers"

  @plugins.panels @plugins @plugin-app-panels
  Scenario: One that turns out to have nothing to show closes by itself, with no error
    When I start a new thread
    Given the app-wide panel "Server health" next has nothing to show
    When I click "Server health" in the right rail
    Then there's no app-wide panel "Server health"
    And the "plugin.server-health.servers" panel has closed, with no error
    Given the app-wide panel "Server health" is back on the list
    Then the app-wide panel "Server health" is closed

  @plugins.panels @plugins.signin @plugins @plugin-app-panels @plugin-sign-ins
  Scenario: One that reads an account of mine asks me to sign in right there, with no thread open
    When I start a new thread
    And I click "All issues" in the right rail
    Then the app-wide panel "All issues" asks "Sign in to Tracker" for "Issues needs a key of yours. It's sent only to api.tracker.example."
    When I press "Paste your key for Tracker" on the sign-in card
    And I paste "key-mock-1234" into the sign-in sheet
    And I press "Sign in to Tracker" on the sign-in sheet
    Then the app-wide panel "All issues" shows "Uploads stop at 99% | New empty states | Dates are a day out"
    And the app-wide panel "All issues" asks for no sign-in
    And nothing the app says has "mock-1234" in it

  @plugins.panels @plugins
  Scenario: With no such panel there's no rail when no thread is open
    When I start a new thread
    Then the right rail has nothing

  @plugins.panels @plugins @plugin-app-panels @web-runtime
  Scenario: Its page isn't loaded again as I go from thread to thread
    Given the web runtime is installed
    When I open the thread "Add dark mode to the dashboard"
    And I click "Video numbers" in the right rail
    Then the page "Video numbers" is on show, loaded 1 time
    When I open the thread "Rename the Settings tabs"
    Then the page "Video numbers" is on show, loaded 1 time
    When I start a new thread
    Then the page "Video numbers" is on show, loaded 1 time
