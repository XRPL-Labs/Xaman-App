Feature: Generate Account
    Scenario: Generate account with passcode as security
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'add-account-button'
        Given I should see 'account-add-screen'
        Then I tap 'account-generate-button'
        Given I should see 'account-import-secret-type-view'
        Then I tap 'next-button'
        Given I should see 'account-generate-explanation-private-view'
        Then I tap 'next-button'
        Given I should see 'account-generate-show-private-view'
        Then I write down secret numbers
        Then I tap 'next-button'
        Given I should have 'account-generate-confirm-private-view'
        Then I enter my secret number
#        Then I tap 'next-button'
        Given I should have 'account-generate-show-address-view'
        Then I read my account address
        Then I tap 'next-button'
        Given I should have 'account-generate-explain-activation-view'
        Then I tap 'next-button'
        Given I should have 'account-generate-security-view'
        Then I tap 'next-button'
        Given I should have 'account-generate-label-view'
        Then I enter 'G-Passcode-1' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-generate-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: Change node to testnet
        Then I tap 'network-switch-button'
        Given I should have 'switch-network-overlay'
        Then I tap 'network-XAHAUTESTNET'

    Scenario: Activate Account
        Given I should see 'not-activated-account-container'
        Then I activate the account
        Then I should wait 30 sec to see 'account-native-balance'
        Given I should see '99' in 'account-native-balance'

    Scenario: Test signing by adding a asset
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
        Given I should not have 'tokens-list-empty-view'


    Scenario: Generate account with passphrase as security
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'add-account-button'
        Given I should see 'account-add-screen'
        Then I tap 'account-generate-button'
        Given I should see 'account-generate-explanation-private-view'
        Then I tap 'next-button'
        Given I should see 'account-generate-show-private-view'
        Then I write down secret numbers
        Then I tap 'next-button'
        Given I should have 'account-generate-confirm-private-view'
        Then I enter my secret number
#        Then I tap 'next-button'
        Given I should have 'account-generate-show-address-view'
        Then I read my account address
        Then I tap 'next-button'
        Given I should have 'account-generate-explain-activation-view'
        Then I tap 'next-button'
        Given I should have 'account-generate-security-view'
        Then I tap 'passphrase-radio-button'
        Then I tap 'next-button'
        Given I should have 'account-generate-passphrase-view'
        Then I enter my passphrase in 'passphrase-input'
        Then I enter my passphrase in 'passphrase-confirm-input'
        Then I tap 'next-button'
        Given I should have 'account-generate-label-view'
        Then I enter 'G-Passphrase-2' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-generate-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: Activate Account
        Given I should see 'not-activated-account-container'
        Then I activate the account
        Then I should wait 30 sec to see 'account-native-balance'
        Given I should see '99' in 'account-native-balance'

    Scenario: Test signing by adding a asset
        Then I tap 'add-token-button'
        Given I should have 'add-asset-overlay'
        Given I should wait 10 sec to see 'add-and-sign-button'
        Then I tap 'add-and-sign-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I enter my passphrase in 'passphrase-input'
        Then I tap 'sign-button'
        Given I should see 'submitting-view'
        Given I should wait 20 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given I should not have 'tokens-list-empty-view'

    Scenario: Change Passphrase
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap my account in the list
        Given I should have 'account-settings-screen'
        Then I tap 'change-password-button'
        Given I should have 'account-change-passphrase-view'
        Then I enter my passphrase in 'current-passphrase-input'
        Then I enter my new passphrase in 'new-passphrase-input'
        Then I enter my new passphrase in 'new-confirm-passphrase-input'
        Then I tap 'save-button'
        Then I tap alert button with label "OK"
        Given I should have 'account-settings-screen'
        Then I tap 'back-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'

    Scenario: Add a asset for testing signing
        Then I tap 'add-token-button'
        Given I should have 'add-asset-overlay'
        Then I tap 'currency-rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq.USD'
        Given I should wait 10 sec to see 'add-and-sign-button'
        Then I tap 'add-and-sign-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I enter my new passphrase in 'passphrase-input'
        Then I tap 'sign-button'
        Given I should see 'submitting-view'
        Given I should wait 20 sec to see 'success-result-view'
        Then I tap 'close-button'

    # Issue 580. A real sign request of the Xaman API (skipped without the key file, see
    # e2e/helpers/signRequests.js). Nothing is signed: the steps tap "Back" and decline the request.
    Scenario: The warning before an AccountDelete shows its two buttons with their labels
        Given sign requests can be created through the Xaman API
        Then I create a sign request for an AccountDelete that is not sent to the ledger
        Then I open the AccountDelete sign request
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide to accept and the AccountDelete warning shows
        Given the buttons 'account-delete-back-button' and 'account-delete-continue-button' should be next to each other with the labels "Back" and "Continue"
        Then I go back from the AccountDelete warning and decline the request
        Given I should have 'home-tab-view'
        Given the AccountDelete sign request is declined, not signed

    # Issue 709. A real sign request of the Xaman API (skipped without the key file, see
    # e2e/helpers/signRequests.js). Nothing is signed: the steps close the review and decline the request.
    # The "Security sensitive" warning is for a request that changes who controls the account. A Payment
    # does not get it, also when the platform marks the request as one that needs more care.
    Scenario: A Payment sign request shows no "Security sensitive" warning
        Given sign requests can be created through the Xaman API
        Then I create a sign request for a Payment that is not sent to the ledger
        Then I open the sign request for the warning check
        Given I should have 'review-transaction-modal'
        Then I scroll the review to the slide button
        Given the review should not show the "Security sensitive" warning
        Then I close the review of the warning check and decline the sign request
        Given I should have 'home-tab-view'
        Given the sign request of the warning check is declined, not signed

    # Issue 672. The two long presses on the tab bar. Nothing is signed or sent.
    Scenario: A long press on the Home tab opens the account switcher
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Home'
        Given the account switcher is open
        Then I close the account switcher
        Given I should have 'home-tab-view'

    Scenario: A long press on the centre tab opens the scanner, and a tap still opens the actions sheet
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Actions'
        Given the scanner is open, not the actions sheet
        Then I close the scanner
        Given I should have 'home-tab-view'
        Then I tap the tab 'tab-Actions'
        Given I should have 'home-actions-overlay'
        Then I close the actions sheet
        Given I should have 'home-tab-view'

    Scenario: A long press on a tab that has no long press stays a tap
        Given I should have 'home-tab-view'
        Then I long press the tab 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
