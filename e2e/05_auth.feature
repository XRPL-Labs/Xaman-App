Feature: Lock
    Scenario: Change lock timeout to zero
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'security-button'
        Given I should see 'security-settings-screen'
        Then I tap 'auto-lock-button'
        Given I should have 'picker-modal'
        Then I tap '0-item'
        Given I should see 'security-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'

    # Issue 660: "0 seconds" locks after more than 5 s away, not at each pause.
    Scenario: With lock timeout zero a short pause does not lock
        Then I send the app to the background
        Then I wait 0 sec and then bring the app to foreground
        Then the app should stay unlocked for 6 sec
        Given I should see 'home-tab-view'

    # While the app is locked, the lock screen is the only content that takes input and that assistive
    # technology gets. The looks before the lock are the control: the same looks find the content.
    Scenario: With lock timeout zero a pause of 8 seconds locks
        Given the main screen is content for assistive technology
        Then I move the keyboard focus to 'account-switch-button'
        Then I note the screen before the lock
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Given the keyboard reaches only the lock screen
        Then I enter my passcode
        Given I should see 'home-tab-view'
        Given the main screen is content for assistive technology again
        Given the screen is as it was before the lock
        Given the keyboard reaches the main screen again

    Scenario: The lock screen is the only content also with an overlay under it
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Home'
        Given the account switcher is open
        Then I note the screen before the lock
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Given the keyboard reaches only the lock screen
        Then I enter my passcode
        Given the account switcher is open
        Given the screen is as it was before the lock
        Then I close the account switcher
        Given I should have 'home-tab-view'
        Given the main screen is content for assistive technology again

    Scenario: The lock screen is the only content also with a modal under it
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Actions'
        Given the scanner is open, not the actions sheet
        Given the scanner is not paused
        Then I note the screen before the lock
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Given the keyboard reaches only the lock screen
        Then I enter my passcode
        Given 'scan-modal' is content for assistive technology again
        Given the scanner is not paused
        Given the screen is as it was before the lock
        Then I close the scanner
        Given I should have 'home-tab-view'
        Given the main screen is content for assistive technology again

    Scenario: Unlock the app after coming from background
        Then I send the app to the background
        Then I wait 20 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Then I enter my passcode
        Given I should see 'home-tab-view'

    Scenario: Unlock the app after cold start
        Then I close the app
        Then I launch the app
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Given the keyboard reaches only the lock screen
        Then I enter my passcode
        Given I should see 'home-tab-view'
        Given the main screen is content for assistive technology again
        Given the keyboard reaches the main screen again


    Scenario: Change passcode
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'security-button'
        Given I should see 'security-settings-screen'
        Then I tap 'change-passcode-button'
        Given I should have 'change-passcode-screen'
        Then I type my passcode
        Then I type my new passcode
        Then I type my new passcode
        Then I tap alert button with label "OK"
        Given I should see 'security-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'

    Scenario: Add a asset for testing signing
        Then I tap 'add-token-button'
        Given I should have 'add-asset-overlay'
        Given I should wait 10 sec to see 'add-and-sign-button'
        Then I tap 'add-and-sign-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should see 'submitting-view'
        Given I should wait 20 sec to see 'success-result-view'
        Then I tap 'close-button'

    Scenario: Unlock the app after cold start
        Then I close the app
        Then I launch the app
        Given I should have 'lock-overlay'
        Then I enter my passcode
        Given I should see 'home-tab-view'

    # Issue 660: the app locks by the time it was away, not by the time since the last unlock.
    Scenario: Change lock timeout to 1 minute
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'security-button'
        Given I should see 'security-settings-screen'
        Then I tap 'auto-lock-button'
        Given I should have 'picker-modal'
        Then I tap '1-item'
        Given I should see 'security-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'

    Scenario: A short pause after more than the auto lock time in the app does not lock
        Then I use the app for 70 sec
        Then I send the app to the background
        Then I wait 3 sec and then bring the app to foreground
        Then the app should stay unlocked for 8 sec
        Given I should see 'home-tab-view'

    Scenario: A pause that is longer than the auto lock time locks
        Then I send the app to the background
        Then I wait 70 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Then I enter my passcode
        Given I should see 'home-tab-view'

    # Here the lock comes at the return to the app (not while the app is away, as with "0 seconds"): what is
    # under the lock screen goes on after the unlock.
    Scenario: The scanner is in use again after a lock that came at the return to the app
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Actions'
        Given the scanner is open, not the actions sheet
        Given the scanner is not paused
        Then I send the app to the background
        Then I wait 70 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Given the keyboard reaches only the lock screen
        Then I enter my passcode
        Given 'scan-modal' is content for assistive technology again
        Given the scanner is not paused
        Then I close the scanner
        Given I should have 'home-tab-view'

    # (This scenario proves that the tab is in the tree again. It does not prove that the list loads again.)
    Scenario: The Events tab is content again after a lock that came at the return to the app
        Then I tap 'tab-Events'
        Given 'events-tab-view|events-tab-empty-view' is content for assistive technology
        Then I send the app to the background
        Then I wait 70 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given 'events-tab-view|events-tab-empty-view' is content for assistive technology again
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'

    Scenario: Change Lock Timeout To 1 Week
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'security-button'
        Given I should see 'security-settings-screen'
        Then I tap 'auto-lock-button'
        Given I should have 'picker-modal'
        Then I scroll up 'picker-item-list'
        Then I tap '10080-item'
        Given I should see 'security-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'

    Scenario: Coming from background should not lock the app
        Then I send the app to the background
        Then I wait 1 sec and then bring the app to foreground
        Given I should see 'home-tab-view'

    Scenario: Coming from cold start should not lock the app
        Then I close the app
        Then I launch the app
        Given I should see 'home-tab-view'




