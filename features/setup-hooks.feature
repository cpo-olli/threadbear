Feature: Setup and hooks waiting for a yes
  As someone working in repos other people write to
  I want to read what a repo would run on my computer before it does
  So nothing it brings with it runs until I've agreed to it

  # Two things a folder has of its own run code: its setup for new threads
  # (.threadbear/worktree.json) and its Claude Code settings. In the mock,
  # "Pick a colour for the new Share button" has a setup that changed since it
  # was trusted, and "Tidy up the build scripts" has hooks never trusted.

  Background:
    Given the app is connected to a runner with the demo threads

  @setup.hooks
  Scenario: Setup and hooks is in the ... menu, only when the thread's folder has some
    When I open the thread "Pick a colour for the new Share button"
    Then the ... menu has "Setup and hooks: Waiting for you"
    And the right rail has no "Setup and hooks" button
    When I choose "Setup and hooks" from the ... menu
    Then Setup and hooks is open
    # Its Convex panel is built in, so there's nothing to agree to.
    When I open the thread "Add dark mode to the dashboard"
    Then the right rail has a "Convex" button
    And the ... menu has no "Setup and hooks"

  # Nightly retro, 20 Nov 2026: asked most days after his own merges, Mike
  # trusted in a second without reading. A re-ask says which file changed,
  # in which commits, and shows the lines.
  @setup.hooks
  Scenario: A setup that changed since it was trusted says what changed and where from
    When I open the thread "Pick a colour for the new Share button"
    And I show the "threadbear.patches" section of the pane
    Then "Setup for new threads" is waiting, saying "Changed since you trusted this repo's setup"
    And "Setup for new threads" says ".threadbear/setup.sh changed, in a commit: 5c3fc77 Copy the simulator settings into new worktrees (#57)"
    And "Setup for new threads" shows the changed lines of ".threadbear/setup.sh"
    When I trust "Setup for new threads"
    Then "Setup for new threads" isn't waiting
    And the ... menu has "Setup and hooks"

  @setup.hooks
  Scenario: Claude Code hooks wait until they're trusted, then there's nothing left to show
    When I open the thread "Tidy up the build scripts"
    And I show the "threadbear.patches" section of the pane
    Then "Claude Code settings" is waiting, saying "Hooks, commands and environment settings skipped until you trust them"
    When I trust "Claude Code settings"
    Then the pane is back on Highlights
    And the ... menu has no "Setup and hooks"

  @composer.trust
  Scenario: What's waiting is said above the message box, and its chip opens it to read
    When I open the thread "Pick a colour for the new Share button"
    And I press the chip over the message box saying ".threadbear/setup.sh" changed
    Then Setup and hooks is open

  @setup.hooks
  Scenario: A project's heading in Setup and hooks opens the project
    When I open the thread "Pick a colour for the new Share button"
    And I show the "threadbear.patches" section of the pane
    And I follow the project's heading in Setup and hooks
    Then the project page "Walkies" is open
