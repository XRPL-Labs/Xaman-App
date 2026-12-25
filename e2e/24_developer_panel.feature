Feature: Developer panel
    # Settings > Advanced: 7 fast taps on the version open Developer settings, only while developer mode is on
    # (issue 745).
    # Run it after 01_setup.feature: that feature sets the app up and turns developer mode on.
    # The first scenario turns developer mode off and on again. With the app on a test network, the app goes
    # to the main network of that ledger when developer mode goes off, and it stays there: a feature after
    # this one that needs a test network selects it again.
    # A test page of "Feature tests" gets its own feature file for what it does: here a page only opens and goes back.
    Scenario: 7 fast taps on the version open nothing while developer mode is off
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'advanced-button'
        Given I should have 'advanced-settings-screen'
        Then I turn developer mode off
        Given I should see 'app-version-taps'
        Then I tap 7 times fast on 'app-version-taps'
        Given 'developer-settings-view' should not come in 3 sec
        Then I close a text selection on 'advanced-settings-screen'
        Given I should have 'advanced-settings-screen'
        # on again, as in 01_setup.feature: the question shows only while developer mode is off
        Then I tap 'developer-mode-switch'
        Then I tap 'developer-mode-alert-continue-button'
        Then I type my passcode
        Given I should have 'advanced-settings-screen'

    Scenario: 6 fast taps on the version do not open the developer panel
        Given I should have 'advanced-settings-screen'
        Given I should see 'app-version-taps'
        Then I tap 6 times fast on 'app-version-taps'
        Given 'developer-settings-view' should not come in 3 sec
        Then I close a text selection on 'advanced-settings-screen'
        Given I should have 'advanced-settings-screen'

    Scenario: 7 fast taps on the version open the developer panel
        Then I tap 7 times fast on 'app-version-taps'
        Given I should have 'developer-settings-view'
        Given I should see 'clear-resolver-cache-button'

    # The dialog has the text about the restart. "Cancel" closes it and the panel stays.
    Scenario: Clear resolver cache asks first, and Cancel closes the question
        Given no system dialog of the app is on the screen
        Then I tap 'clear-resolver-cache-button'
        Given a system dialog of the app is on the screen
        Given the question of the developer panel should say 'A restart is required for these changes to take effect'
        Then I answer the question of the developer panel with 'Cancel'
        Given no system dialog of the app is on the screen
        Given I should have 'developer-settings-view'

    Scenario: Clear resolver cache with Proceed
        Then I tap 'clear-resolver-cache-button'
        Given a system dialog of the app is on the screen
        Given the question of the developer panel should say 'A restart is required for these changes to take effect'
        Then I answer the question of the developer panel with 'Proceed'
        Given no system dialog of the app is on the screen
        Given I should have 'developer-settings-view'

    Scenario Outline: The test page '<page>' opens and goes back to the panel
        Then I bring the row 'feature-test-<page>-button' of the developer panel on screen
        Then I tap 'feature-test-<page>-button'
        Given I should have 'feature-test-<page>-view'
        Then I tap 'back-button'
        Given I should have 'developer-settings-view'
        Given I should not have 'feature-test-<page>-view'

        Examples:
            | page              |
            | bluetooth         |
            | nfc-transport     |
            | age-range         |
            | passkeys          |
            | vault-store       |
            | post-quantum      |
            | biometrics        |
            | front-record      |
            | crypto-primitives |
            | screen-facts      |

    Scenario: Back to Home
        Then I tap 'back-button'
        Given I should have 'advanced-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'
