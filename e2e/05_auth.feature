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
        Given the pause was not longer than 5 sec for certain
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

    # A dialog of the system is a window over every screen of the app, also over the lock screen.
    Scenario: A dialog of the system that is open goes when the lock comes
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'advanced-button'
        Given I should have 'advanced-settings-screen'
        Then I tap 'session-log-button'
        Given I should have 'session-log-view'
        Then I note the screen before the lock
        Then I tap 'session-log-menu-button'
        Given a system dialog of the app is on the screen
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given no system dialog of the app is on the screen
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given I should have 'session-log-view'
        Given no system dialog of the app is on the screen
        Given the screen is as it was before the lock
        Then I tap 'back-button'
        Given I should have 'advanced-settings-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'

    # A link that comes while the app is locked does nothing then. It is handled after the unlock, one time.
    Scenario: A link that is opened while the app is locked waits for the unlock
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Then I open the url 'https://xumm.app/sign/2d87bba7-12f8-4b69-a9ac-8bccfbd3d04b' with the app locked
        Given I should have 'lock-overlay'
        Given no system dialog of the app comes in 6 sec
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given I should see alert with content 'Payload handled by another client'
        Then I tap alert button with label 'OK'
        Given no system dialog of the app comes in 4 sec
        Given I should have 'home-tab-view'

    # A dialog of a page in a web view (alert()) is a window of the system too.
    Scenario: A dialog of a page that is open when the lock comes
        Then I open the url 'https://xumm.app/detect/xapp:xumm.support'
        Given I should have 'xapp-browser-modal'
        Given I should wait 60 sec to see 'xapp-webview'
        Then the page of the xApp asks alert in 1 sec, with the name 'open at the lock'
        Given a system dialog of the app is on the screen
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Then I enter my passcode
        Given I should have 'xapp-webview'
        Then I answer the alert of the page if it is on the screen
        Given no system dialog of the app is on the screen
        Given the page of the xApp has the answer for its alert 'open at the lock'

    Scenario: A page that asks for a dialog while the app is locked gets no dialog
        Then the page of the xApp asks alert in 14 sec, with the name 'asked while locked'
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given no system dialog of the app comes in 10 sec
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given I should have 'xapp-webview'
        Given no system dialog of the app is on the screen
        Given the page of the xApp has the answer for its alert 'asked while locked'
        Then the page of the xApp asks alert in 1 sec, with the name 'in the unlocked app'
        Given a system dialog of the app is on the screen
        Then I tap alert button with label 'Ok'
        Given the page of the xApp has the answer for its alert 'in the unlocked app'
        Then I tap 'close-button'
        Given I should have 'home-tab-view'

    # The message of the app about the connection ("Looks like you're offline") waits for the user in the
    # unlocked app too: it does not come over the lock screen, and when it is on the screen at the moment
    # of a lock, the lock screen is over it. The node is blocked on the device: an Android emulator with
    # root only, on every other device this scenario is skipped.
    Scenario: The connection problem message does not come over the lock screen
        Given this device can block the node of the network
        Given I should have 'home-tab-view'
        Given the node connection should say "Connected" within 90 sec
        Then I leave the app, the node gets blocked, and I come back to the lock screen
        Given I should have 'lock-overlay'
        # the attempts of the client fail in this time: the app has its connection problem while locked
        Given no connection problem message comes over the lock screen in 60 sec
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given the connection problem message should show within 30 sec
        # the message is on the screen when the lock comes
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given the connection problem message should show within 10 sec
        Then I close the connection problem message if it shows
        Then I unblock the node of the network
        Given the node connection should say "Connected" within 90 sec

    # An alert and a prompt of the app that are open when the lock comes: they go, with the answer "no".
    Scenario: An alert of the app that is open when the lock comes
        Then I open the url 'https://xumm.app/tx/1200032280000000240000003241833237B8665D2F4E00135E8DE646589F68400000000000000C732103709723A5967EAAED571B71DB511D87FA44CC7CDDF827A37F457A25E14D862BCD74473045022100C6A6999BD33153C6A236D78438D1BFEEEC810CFE05D0E41339B577560C9143CA022074F07881F559F56593FF680049C12FC3BCBB0B73CE02338651522891D95886F981146078086881F39B191D63B528D914FEA7F8CA2293F9EA7C06636C69656E747D15426974686F6D7020746F6F6C20762E20302E302E337E0A706C61696E2F74657874E1F1'
        Given I should see alert with content 'Signed transaction detected, submit to the ledger?'
        Given a system dialog of the app is on the screen
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given no system dialog of the app is on the screen
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given no system dialog of the app comes in 4 sec
        Given I should have 'home-tab-view'

    # Information with one way out (one button) has no "no": it comes again after the unlock.
    Scenario: An alert with one button that is open when the lock comes, comes again after the unlock
        Then I open the url 'https://xumm.app/sign/2d87bba7-12f8-4b69-a9ac-8bccfbd3d04b'
        Given I should see alert with content 'Payload handled by another client'
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given no system dialog of the app is on the screen
        Then I enter my passcode
        Given I should see alert with content 'Payload handled by another client'
        Then I tap alert button with label 'OK'
        Given no system dialog of the app comes in 4 sec
        Given I should have 'home-tab-view'

    Scenario: A prompt of the app that is open when the lock comes
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap my account in the list
        Given I should have 'account-settings-screen'
        Then I tap 'account-label-button'
        Given a system dialog of the app is on the screen
        Then I send the app to the background
        Then I wait 8 sec and then bring the app to foreground
        Given I should have 'lock-overlay'
        Given no system dialog of the app is on the screen
        Given the lock screen is the only content for assistive technology
        Then I enter my passcode
        Given I should have 'account-settings-screen'
        Given no system dialog of the app comes in 4 sec
        Then I tap 'back-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'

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




