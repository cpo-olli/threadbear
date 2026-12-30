Feature: A plugin's section in the thread list
  As someone who has pull requests waiting on them
  I want a plugin to list them beside my Inbox
  So I see them where I work, and can put them where I like

  # docs/protocol/plugins.md, "A section in the thread list": the GPUI app only.
  # The mock (@plugin-sections) has PR reviews on, with Review requests and
  # Your reviewed PRs, and Handoffs under Suggested, one of your own. The Inbox
  # is folded, as a heading under all its rows may be off the screen, where
  # nothing can be dragged or right-clicked.

  Background:
    Given the app is connected to a runner with the demo threads
    When I click the "Inbox" heading
    Then the "Inbox" section is folded

  @plugins.sections @plugins @plugin-sections
  Scenario: Its rows are under a heading after Running, with how many there are
    Then the "Review requests" section has the rows "Fewer approvals when a fork updates | Pricing page copy"
    And the "Your reviewed PRs" section has the rows "Faster uploads on slow wifi | Remember the last tab"
    And the "Running" section comes before the "Review requests" section
    And the "Review requests" section comes before the "Your reviewed PRs" section
    And the "Your reviewed PRs" section comes before the "Archived" section
    And the "Review requests" heading says "2"
    And the Inbox heading matches the Threads badge

  @plugins.sections @plugins @plugin-sections
  Scenario: A row opens its page in the browser, and says which site first
    Then the row "Pricing page copy" says "Opens github.com in your browser"
    When I click the row "Pricing page copy" in a plugin's section
    Then "https://github.com/acme/site/pull/31" was opened in the browser

  @plugins.sections @plugins @plugin-sections
  Scenario: It folds, and is dragged and hidden like any other section
    When I click the "Review requests" heading
    Then the "Review requests" section is folded
    And the "Review requests" heading says "2"
    When I start dragging the "Review requests" heading to "Inbox"
    And I drop the dragged section heading
    Then the "Review requests" section comes before the "Inbox" section
    When the app is quit and opened again
    Then the "Review requests" section comes before the "Inbox" section
    And the "Review requests" section is folded
    When I right-click the "Your reviewed PRs" heading
    And I choose "Hide Your reviewed PRs" in the menu
    Then the sidebar has no "Your reviewed PRs" section
    When I right-click the "Inbox" heading
    And I choose "Your reviewed PRs" in the menu
    Then the sidebar has a "Your reviewed PRs" section

  @plugins.sections @plugins @plugin-sections
  Scenario: Turned off it's gone at once, and turned on again it's back where it was
    When I start dragging the "Review requests" heading to "Inbox"
    And I drop the dragged section heading
    Then the "Review requests" section comes before the "Inbox" section
    When I open the Plugins page
    And I pick the plugin "PR reviews"
    And I switch the plugin off
    And I go back to the threads
    Then the sidebar has no "Review requests" section
    And the sidebar has no "Your reviewed PRs" section
    When I open the Plugins page
    And I pick the plugin "PR reviews"
    And I switch the plugin on
    And I go back to the threads
    Then the "Review requests" section comes before the "Inbox" section

  @plugins.sections @plugins @plugin-sections
  Scenario: Five rows, then the rest with a click
    Given the "waiting" section's next read finds 12 rows
    When I refresh the "Review requests" section
    Then the "Review requests" heading says "12"
    And the "Review requests" section draws 5 rows and offers 7 more
    When I click "Show 7 more in Review requests"
    Then the "Review requests" section draws 12 rows and offers 0 more
    When I click "Show fewer in Review requests"
    Then the "Review requests" section draws 5 rows and offers 7 more
    Given the "waiting" section's next read finds 0 rows
    When I refresh the "Review requests" section
    Then the sidebar has no "Review requests" section

  @plugins.sections @plugins @plugin-sections
  Scenario: A read that fails keeps its rows, and a mark on the heading says why
    Then the "Review requests" section has the rows "Fewer approvals when a fork updates | Pricing page copy"
    Given the "waiting" section's next read fails with "gh isn't signed in"
    When I refresh the "Review requests" section
    Then the "Review requests" heading warns "Couldn't be read: gh isn't signed in. These rows are from 12 min ago. Click to try again."
    And the "Review requests" section has the rows "Fewer approvals when a fork updates | Pricing page copy"
    Given the "waiting" section's next read finds 1 rows
    When I click the "Review requests" heading's warning
    Then the "Review requests" heading has no warning
    And the "Review requests" heading says "1"

  @plugins.sections @plugins @plugin-sections
  Scenario: One that has never been read has its heading, with why
    Given the "left" section has never been read, with "it took too long"
    When I turn on the plugin "Handoffs", which asks "Turn on Handoffs?"
    And I go back to the threads
    Then the "Left for you" heading warns "Couldn't be read: it took too long. Click to try again."

  # The runner reads nothing by itself, so what isn't on show isn't read.
  @plugins.sections @plugins @plugin-sections
  Scenario: Turning one on says what it runs by itself, and it's read once it's on show
    When I open the Plugins page
    And I pick the plugin "Handoffs"
    And I press "Turn on" on the plugin's page
    Then the plugin's sheet asks "Turn on Handoffs?"
    And the sheet lists under "It will be able to":
      | Run by itself every 5 minutes while Threadbear is open, in no project handoffs list --mine |
      | Add “Left for you” to your thread list                                                     |
    And the sheet adds "A section in your thread list has no Start to press: its commands run by themselves from the moment it's on."
    When I press "Turn on" on the sheet
    Then the plugin's switch is on
    And the "left" section has been read 0 times
    When I go back to the threads
    Then the "Left for you" section has the rows "Pick up the dark mode work"
    And the "left" section has been read 1 times
    When I click the row "Pick up the dark mode work" in a plugin's section
    Then the open thread is "Add dark mode to the dashboard"

  @plugins.sections @plugins @plugin-sections
  Scenario: The arrow keys go from thread to thread past its rows
    When I start dragging the "Review requests" heading to "Inbox"
    And I drop the dragged section heading
    Then the "Review requests" section comes before the "Inbox" section
    When I click the "Inbox" heading
    And I click the first row in the sidebar
    And I press the down arrow until the last thread in the sidebar is open

  @plugins.sections @plugins @plugin-sections
  Scenario: A search finds threads, not its rows
    Given the "Review requests" section has the rows "Fewer approvals when a fork updates | Pricing page copy"
    When I search the threads for "Pricing page copy"
    Then the sidebar has no "Review requests" section
    When I clear the search
    Then the "Review requests" section has the rows "Fewer approvals when a fork updates | Pricing page copy"

  @plugins.sections @plugins
  Scenario: With no plugin's section there's none, and the menu has Threadbear's five
    When I right-click the "Inbox" heading
    Then the open menu ticks "Starred | Inbox | Running | Hibernating | Archived"
