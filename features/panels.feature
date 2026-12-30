Feature: A thread's own panels and buttons
  As someone whose project has its own tools
  I want its lists, pictures and buttons beside the thread, each where I put it
  So I can see how things are and act on them without leaving it

  # A panel's or a button's plugin gives it; the Simulator is built in. Web
  # pages are web-panels.feature's, and what a plugin may do plugins.feature's.

  Background:
    Given the app is connected to a runner with the demo threads

  @panel.list
  Scenario: A list panel draws its rows under their headings
    When I open the thread "Rebuild the three landing pages"
    And I show the "plugin.deploys.previews" section of the pane
    Then the list panel has the heading "This branch" with the rows "Home | Pricing | Docs"
    And the list panel has the heading "Elsewhere" with the rows "Local | Production"
    And the list row "Pricing" says "12m" and "Waiting on the plan prices"

  # Issue #67: a red-green colour-blind eye can't tell orange from red, so
  # each tone has a shape of its own as well as its colour.
  @panel.list
  Scenario: Each tone in a list panel has a mark of its own
    When I open the thread "Rebuild the three landing pages"
    And I show the "plugin.deploys.previews" section of the pane
    Then the list panel has the heading "Checks" with the rows "Preview sign-in | Lint | Bundle size | Typecheck | Deploy"
    And the list rows "Preview sign-in | Lint | Bundle size | Typecheck | Deploy" have the marks "exclamationmark.circle.fill | xmark.diamond.fill | exclamationmark.triangle.fill | circle.dashed | checkmark"
    And the list row "Docs" has its globe and the mark "xmark.diamond.fill" beside its title

  # A list on show is asked for every 15 seconds, so without this it went on
  # saying to press the button you'd just pressed.
  @panel.list @plugins
  Scenario: Pressing a plugin's Start fills its open list straight away
    When I open the thread "Rebuild the three landing pages"
    And the thread gets a plugin list that waits for its Start
    And I show the "plugin.walkies-stats.stats" section of the pane
    Then the list panel only says "Press Start Walkies stats above the message box to fill this. It runs a command in this project."
    When I run the chip "plugin.walkies-stats:begin"
    Then the list panel has the row "On now" straight away
    And the chip "plugin.walkies-stats:begin" is gone

  @panel.image
  Scenario: An image panel draws its picture
    When I open the thread "Pick a colour for the new Share button"
    And I show the "xcode.simulator" section of the pane
    Then the image panel shows a picture

  @panel.image @windows-pending @linux-pending
  Scenario: The simulator picture opens Simulator
    When I open the thread "Pick a colour for the new Share button"
    And I show the "xcode.simulator" section of the pane
    Then the image panel shows a picture
    When I open Simulator from the picture
    Then Simulator was opened through the app

  @manual @panel.web
  Scenario: A url panel's link to another site doesn't take over the panel
    When a plugin's url panel shows its page on localhost with a link to a video on another site
    And I click the link
    Then the video opens where Default says, in the browser or over the panel with Back
    And the panel still shows the plugin's page
    When I click a link to another of the plugin's own pages
    Then the panel's bar has Back, which goes back to the first page

  @manual @panel.web
  Scenario: Closing a url panel stops what it's playing
    When a plugin's url panel is playing a video
    And I close the panel's tab
    Then the video stops

  @actions.run
  Scenario: A chip runs its action and it lands in the transcript
    When I open the thread "Add dark mode to the dashboard"
    Then the chip "plugin.tools.reseed-dev-db" is offered
    When I run the chip "plugin.tools.reseed-dev-db"
    Then the transcript shows a line about "Reseed dev DB"

  # Each section of the pane draws its own wherever the dock puts it; the
  # pane drew one section for both until 13 Nov.
  @pane.sections
  Scenario: Highlights beside Files shows both, each its own
    When I open the thread "Rebuild the three landing pages"
    And I show the "threadbear.files" section of the pane
    And I move the "files" panel to the "right" edge
    Then the "threadbear.highlights" section draws "highlights"
    And the "threadbear.files" section draws "files"
    When I show the "threadbear.highlights" section of the pane
    And I click the highlight "copy-review.md"
    Then the file "docs/copy-review.md" is open as a normal panel beside Highlights
    And the "threadbear.files" section draws "files"
