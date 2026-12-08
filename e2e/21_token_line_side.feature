Feature: Tokens: a trust line from the side of the holder and from the side of the issuer
    # A trust line has two sides. The token list shows a line of the account when the own side of the account
    # is not in the default state: for a holder that is each token, for an issuer it is a line where its own
    # side has a setting. The token sheet has a configuration warning with a "Fix": a TrustSet with a limit of
    # 1,000,000,000 and tfSetNoRipple (issue 702).
    #
    #   holder   rippling is on at its side of the line: the warning is right, and the ledger takes the Fix.
    #   issuer   owes the balance. Its own repair (issue 725) clears No Ripple on its side and keeps its own limit.
    #
    # Accounts, made for this run on Xahau Testnet (see e2e/helpers/tokenLineLedger.js):
    #   issuer   DefaultRipple, transfer fee 1 %, No Ripple at its own side of the line, owes 1234.56 ABC
    #   holder   holds 1234.56 ABC, transfer fee 2 %, rippling on at its side of the line
    #
    # The app must be on Xahau Testnet, as for features 13, 15, 17 and 19: feature 02 puts it there. A run of
    # this feature alone is 01 + 02 + 21.

    Background:
        Then I leave account import if open

    Scenario: Prepare the issuer, the holder and the token
        Then I prepare an issuer and a holder of its token

    Scenario: Import the holder with its family seed
        Then I use the "holder" of the token line
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'add-account-button'
        Given I should see 'account-add-screen'
        Then I tap 'account-import-button'
        Given I should see 'account-import-access-level-view'
        Then I tap 'next-button'
        Given I should have 'account-import-secret-type-view'
        Then I tap 'family-seed-radio-button'
        Then I tap 'next-button'
        Then I enter my seed in the input
        Then I tap 'next-button'
        Given I should have 'account-import-show-address-view'
        Given I should see same account address
        # the account is on the ledger already: the import does not explain the activation
        Then I tap 'next-button'
        Given I should have 'account-import-security-view'
        Then I tap 'next-button'
        Given I should have 'account-import-label-view'
        Then I enter 'TL-Holder' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: The holder: the token has the configuration warning
        Then I open the token sheet of the line to the "issuer"
        Given the token sheet should name the other account as "issuer"
        Given the token sheet should show the balance "1234.56"
        Given the token sheet should show the transfer fee of the "issuer"
        Given the token sheet should have the configuration warning
        Then I close the token sheet
        Given I should have 'home-tab-view'

    Scenario: The holder signs the Fix: the ledger takes it, and the warning is gone
        Then I open the token sheet of the line to the "issuer"
        Given the token sheet should have the configuration warning
        Then I tap 'token-configuration-info-button'
        Then I tap 'token-configuration-fix-button'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the ledger should have No Ripple and a limit at the side of the holder
        Then I open the token sheet of the line to the "issuer" until it has no warning
        Given the token sheet should show the balance "1234.56"
        Then I close the token sheet
        Given I should have 'home-tab-view'

    Scenario: Import the issuer with its family seed
        Then I use the "issuer" of the token line
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I tap 'accounts-button'
        Given I should have 'accounts-list-screen'
        Then I tap 'add-account-button'
        Given I should see 'account-add-screen'
        Then I tap 'account-import-button'
        Given I should see 'account-import-access-level-view'
        Then I tap 'next-button'
        Given I should have 'account-import-secret-type-view'
        Then I tap 'family-seed-radio-button'
        Then I tap 'next-button'
        Then I enter my seed in the input
        Then I tap 'next-button'
        Given I should have 'account-import-show-address-view'
        Given I should see same account address
        # the account is on the ledger already: the import does not explain the activation
        Then I tap 'next-button'
        Given I should have 'account-import-security-view'
        Then I tap 'next-button'
        Given I should have 'account-import-label-view'
        Then I enter 'TL-Issuer' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: The issuer sees its own transfer warning on a line that blocks payments
        Then I open the token sheet of the line to the "holder"
        Given the token sheet should have the configuration warning
        Given the token sheet should name the other account as "holder"
        Given the token sheet should show the balance "-1234.56"
        Given the token sheet should show the transfer fee of the "issuer"
        Then I close the token sheet
        Given I should have 'home-tab-view'
        Given the line of the issuer should be as before on the ledger

    Scenario: The issuer can enable Default Ripple from the first holder
        Then the issuer turns off Default Ripple for this test
        Then I open the issuer settings from the one-holder warning
        Then I tap 'enable-default-ripple'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Then I tap 'back-button'
        Given I should have 'home-tab-view'

    Scenario Outline: An empty trust line with a peer limit identifies the counterparty
        Then I prepare the zero-balance "<currency>" line with own limit "<limit>"
        Then the "<currency>" token sheet should identify the holder account as the counterparty

        Examples:
            | currency | limit      |
            | ZER      | 0          |
            | FIX      | 1000000000 |

    Scenario: Three holders are accessible from the issued total
        Then the issuer has three holders and one frozen line
        Then the total opens its three holders and the frozen holder opens the existing sheet

    Scenario: The issuer reviews the line repair and its holders can pay each other
        Then a payment between holders fails while both lines block transfers
        Then I open the token sheet of the line to the "holder"
        Given the token sheet should have the configuration warning
        Then I tap 'token-configuration-info-button'
        Then I tap 'token-configuration-fix-button'
        Given I should have 'review-transaction-modal'
        Then I bring 'issuer-repair-holder-label' on screen in the review
        Given I should have 'issuer-repair-holder-label'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Then I open the token sheet of the line to the "holder" until it has no warning
        Then I close the token sheet
        Then the same payment between holders succeeds
