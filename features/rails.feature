Feature: The rails down the window's edges
  As someone moving between threads, pages and panels all day
  I want one column of buttons down each side
  So I can see where I am and get anywhere in one click

  Background:
    Given the app is connected to a runner with the demo threads

  @rail.activity
  Scenario: The Threads button counts the Inbox and is lit by default
    Then the activity bar's "Threads" button is lit
    And the activity bar's "Threads" button shows how many threads are in the Inbox

  @rail.activity
  Scenario: Picking a view in the activity bar shows it
    When I click "Projects" in the activity bar
    Then the sidebar shows the "projects" view
    And the activity bar's "Projects" button is lit
    When I click "Threads" in the activity bar
    Then the sidebar shows the "inbox" view

  # Mike picked a name under every icon from four sketches on 11 Dec, and
  # 10 pt between buttons later that day. Even after Connectors and Runners
  # went into Settings, the eight left need 498 points, so in the shortest
  # window (480) they all go bare rather than only some of them.
  @rail.activity
  Scenario: The activity bar's buttons have their names under them, in a window with room
    Then the activity bar's buttons have their names under them
    When the window is short
    Then the activity bar's buttons are bare icons
    And the activity bar has a "Updates" button

  @rail.activity
  Scenario: The foot of the bar opens Updates under the threads
    Then the activity bar has a "Updates" button
    When I click "Updates" at the foot of the activity bar
    Then the Updates panel is open
    And the activity bar's "Updates" button is lit
    When I click "Updates" at the foot of the activity bar
    Then the Updates panel is closed

  # Mike asked to choose which buttons show, and when, on 19 Dec 2026, and
  # picked a small right-click menu per button plus one Edit left bar
  # popover of switches (B of three). Threads and Settings always show, and
  # their right-click opens the popover straight away.
  @rail.activity
  Scenario: A button's right-click hides it, and Edit left bar brings it back
    When I right-click "Recipes" in the activity bar
    And I choose "Hide" in the menu
    Then the activity bar has no "Recipes" button
    When I right-click "Threads" in the activity bar
    And I press the control "Always show Recipes"
    Then the activity bar has a "Recipes" button

  # Connectors and Runners were buttons here until 11 Dec 2026: Mike rarely
  # opened them, so they are sections of Settings.
  @rail.activity
  Scenario: Connectors and Runners are in Settings, not on the bar
    Then the activity bar has no "Connectors" button
    And the activity bar has no "Runners" button
    When I open Settings on "connectors"
    Then Settings › Connectors lists "Notion: Signed in"
    When I open Settings on "runners"
    Then Settings › Runners says "All online"

  # The gear's dot is the one thing only I can do there: sign a service back
  # in. A gateway that can't be reached is not mine to fix, so it has none.
  @rail.dots
  Scenario: The Settings gear has the accent dot while a Connectors service is signed out, and its click opens Connectors
    Then the activity bar's "Settings" button has the accent dot
    When I click the Settings gear
    Then Settings shows "connectors"
    When the gateway can't be reached
    Then the activity bar's "Settings" button has no dot
    When every service on the gateway is signed in
    Then the activity bar's "Settings" button has no dot

  @rail.dots
  Scenario: Updates has a grey dot while a CLI has a new version, and the accent one when only I can act
    Then the activity bar's "Updates" button has the grey dot
    When the runner says its launcher has changed
    Then the activity bar's "Updates" button has the accent dot
    When the runner says it is updating Threadbear Runner by itself
    Then the activity bar's "Updates" button has the grey dot

  # The frozen Swift app keeps its grey dot (AGENTS.md, "The GPUI port").
  @rail.dots
  Scenario: The Updates icon shows the next version coming and ready without a click
    When the app has no update on its way
    Then the Updates icon shows "nothing"
    When the app's next version is building
    Then the Updates icon shows "a turning ring"
    When the app's next version is waiting for main to settle
    Then the Updates icon shows "a turning ring"
    When the app's next version, def5678, is ready
    Then the Updates icon shows "green"
    And the activity bar's "Updates" button has the grey dot

  @rail.right
  Scenario: The right rail has the thread's Highlights and Files
    When I open the thread "Morning brief"
    Then the right rail has a "Highlights" button
    And the right rail has a "Files" button

  @rail.right
  Scenario: A rail button shows its panel, and hides it again
    When I open the thread "Morning brief"
    Then the panels are laid out as "row[threads (no title) 29% | thread 47% | highlights 24%]"
    When I click "Highlights" in the right rail
    Then the panels aren't laid out as "row[threads (no title) 29% | thread 47% | highlights 24%]"
    When I click "Highlights" in the right rail
    Then the "Highlights" button in the right rail is lit

  @rail.right
  Scenario: Show Panels opens Files when Highlights has its own window
    When I open the thread "Rebuild the three landing pages"
    And I put Highlights in a window of its own
    Then the right rail has a "Show Panels" button
    When I click "Show Panels" in the right rail
    Then the right rail has a "Hide Panels" button
    And the "Files" button in the right rail is lit
    And the panels are laid out as "row[threads (no title) 29% | thread 46% | files 25%] + window[highlights]"
    When I click "Hide Panels" in the right rail
    Then the right rail has a "Show Panels" button
    When I choose "Show Panels" from the menu bar
    Then the "Files" button in the right rail is lit
    And the panels are laid out as "row[threads (no title) 29% | thread 46% | files 25%] + window[highlights]"

  @rail.right
  Scenario: Show Panels brings Files back when both panels have their own windows
    When I open the thread "Rebuild the three landing pages"
    And I click "Files" in the right rail
    And I put Highlights in a window of its own
    And I put the "files" panel in a window of its own
    Then the right rail has a "Show Panels" button
    When I choose "Show Panels" from the menu bar
    Then the right rail has a "Hide Panels" button
    And the panels are laid out as "row[threads (no title) 29% | thread 47% | files 24%] + window[highlights]"

  @rail.right
  Scenario: Show Panels restores a hidden file first when Highlights has its own window
    When I open the thread "Rebuild the three landing pages"
    And I click the highlight "copy-review.md"
    And I put Highlights in a window of its own
    And I click "Hide Panels" in the right rail
    Then the right rail has a "Show Panels" button
    When I click "Show Panels" in the right rail
    Then the pane shows a "markdown" page with the words "Copy review: home, pricing, docs"
    And the right rail has a "Hide Panels" button

  @rail.right
  Scenario: Hiding the side pane keeps the rail and restores the selected tab
    When I open the thread "Rebuild the three landing pages"
    And I click the highlight "copy-review.md"
    And I open "src/hero.ts" in the thread's folder in the pane
    And I open "docs/copy-review.md" in the thread's folder in the pane
    Then the pane shows a "markdown" page with the words "Copy review: home, pricing, docs"
    When I click "Hide Panels" in the right rail
    Then the file tabs are still open but out of sight
    And the right rail has a "Files" button
    When I open the thread "Morning brief"
    Then the right rail has a "Show Panels" button
    When I open the thread "Rebuild the three landing pages"
    Then the file tabs are still open but out of sight
    When I click "Show Panels" in the right rail
    Then the file "docs/copy-review.md" is open as a normal panel beside Highlights
    And both "docs/copy-review.md" and "src/hero.ts" are open as normal panels

  @rail.right
  Scenario: Hiding the side pane also hides file tabs saved with the window
    When I open the thread "Rebuild the three landing pages"
    And I reopen the app with "src/hero.ts" and "docs/copy-review.md" saved beside Highlights
    And I open the thread "Rebuild the three landing pages"
    Then the file panel "docs/copy-review.md" stays open across threads
    When I click "Hide Panels" in the right rail
    Then the file tabs are still open but out of sight
    When I open the thread "Morning brief"
    Then the file tabs are still open but out of sight
    When I click "Show Panels" in the right rail
    Then the file panel "docs/copy-review.md" stays open across threads
    When I click "Hide Panels" in the right rail
    And I click "Files" in the right rail
    Then the "Files" button in the right rail is lit
    And both "src/hero.ts" and "docs/copy-review.md" are open as normal panels

  @rail.right
  Scenario: Picking a rail button reopens the pane even for the tab just hidden
    When I open the thread "Morning brief"
    And I click "Hide Panels" in the right rail
    And I click "Highlights" in the right rail
    Then the "Highlights" button in the right rail is lit
    And the panels are laid out as "row[threads (no title) 29% | thread 47% | highlights 24%]"
    When I click "Hide Panels" in the right rail
    And I click "Files" in the right rail
    Then the "Files" button in the right rail is lit
    And the right rail has a "Hide Panels" button
    When I choose "Hide Panels" from the menu bar
    Then the right rail has a "Show Panels" button
    When I click "Show Panels" in the right rail
    Then the "Files" button in the right rail is lit

  @rail.dots
  Scenario: Highlights carries a dot while the agent's asks are open
    When I open the thread "Ship the beta to TestFlight"
    Then the "Highlights" button in the right rail has a dot
    When I open the thread "Morning brief"
    Then the "Highlights" button in the right rail has no dot
