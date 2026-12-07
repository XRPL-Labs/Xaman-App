Feature: Tokens: "Unfreeze" for a trust line that the account itself froze
    # An account can freeze its side of a trust line (an issuer does that to one holder). Only that account can
    # lift the freeze. The token sheet of such a line says that the account froze it, with an "Unfreeze" button
    # (issue 746):
    #
    #   a tap      an explanation of the freeze and of what the unfreeze does, with Cancel and Proceed
    #   Cancel     nothing is made, nothing goes to the ledger
    #   Proceed    one TrustSet with tfClearFreeze and the limit of the line as it is, through the review screen
    #              and the signature of each transaction. After it the line has no freeze on the ledger, and
    #              its limit, No Ripple and quality values are as before.
    #
    # No button on a line that only the other account froze, and none on a line that is not frozen.
    #
    # A holder can freeze its own side of a line too. Its dialog has its own text: what such a freeze does is
    # not what the freeze of an issuer does. The app reads the line from the ledger before the dialog shows.
    #
    # An account with "No Freeze" can lift a freeze that is there, and never set one again: its dialog has one
    # more paragraph that says so. The app reads that setting from the ledger at the tap.
    #
    # Accounts, made for this run on Xahau Testnet (see e2e/helpers/unfreezeLedger.js):
    #   issuer          DefaultRipple; froze its lines to the holder and to the second holder
    #   holder          holds 10 UFZ, limit 1234567.891; the issuer side of its line also has No Ripple and
    #                   quality values, so the line stays in the token list of the issuer after the unfreeze
    #   second holder   holds 10 UFZ; the issuer side has only the freeze: with the unfreeze that side is in
    #                   the default state again, and the line leaves the token list of the issuer
    #   third holder    holds 10 UFZ; not frozen (No Ripple on the issuer side, so the issuer has it in its list)
    #   deep frozen holder   holds 10 UFZ; the issuer side has a freeze and a deep freeze. The ledger refuses
    #                   tfClearFreeze alone on such a line: the one TrustSet has tfClearDeepFreeze too
    #
    # The app must be on Xahau Testnet, as for features 13, 15, 17, 19, 21 and 22: feature 02 puts it there. A
    # run of this feature alone is 01 + 02 + 23.

    Background:
        Then I leave account import if open

    Scenario: Prepare the issuer, its holders and the frozen lines
        Then I prepare an issuer that froze lines to its holders

    Scenario: Import the holder with its family seed
        Then I use the "holder" of the frozen lines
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
        Then I enter 'UF-Holder' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: The holder of a line that the other account froze: no "Unfreeze"
        Then I open the token sheet of its line to the "issuer"
        Given the token sheet should not have "Unfreeze" for the "holder of a line that the issuer froze"
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: The holder froze its own side: its own explanation; Cancel sends nothing
        Then the "holder" freezes its own side of the line
        Then I open the token sheet of its line to the "issuer" until it has "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze of a holder, for its line to the "issuer"
        Then I tap 'token-unfreeze-cancel-button'
        Given the dialog should be closed, with no review screen
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: The holder froze its own side, with a deep freeze: its own explanation, and one transaction lifts the two
        Then the "holder" freezes its own side of the line, with a deep freeze
        Then I open the token sheet of its line to the "issuer" until it has "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze and the deep freeze of a holder, for its line to the "issuer"
        Then I tap 'token-unfreeze-proceed-button'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the own side of the "holder" should have no freeze on the ledger, and its other values as before
        Then I open the token sheet of its line to the "issuer" until it has no "Unfreeze"
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: Import the issuer with its family seed
        Then I use the "issuer" of the frozen lines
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
        Then I enter 'UF-Issuer' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: The issuer: a line that is not frozen has no "Unfreeze"
        Then I open the token sheet of its line to the "third holder"
        Given the token sheet should not have "Unfreeze" for the "issuer of a line that is not frozen"
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: The issuer: the line that it froze has "Unfreeze"; Cancel sends nothing
        Then I open the token sheet of its line to the "holder"
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze, with Cancel and Proceed
        Then I tap 'token-unfreeze-cancel-button'
        Given the dialog should be closed, with no review screen
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'
        Given the line to the "holder" should still be frozen on the ledger

    Scenario: The issuer unfreezes the line: review, signature, and the ledger has no freeze
        Then I open the token sheet of its line to the "holder"
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze, with Cancel and Proceed
        Then I tap 'token-unfreeze-proceed-button'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the line to the "holder" should have no freeze on the ledger, and its other values as before
        Then I open the token sheet of its line to the "holder" until it has no "Unfreeze"
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: The issuer unfreezes a line with no other setting: the line leaves its token list
        Then I open the token sheet of its line to the "second holder"
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog of "Unfreeze" should be open
        Then I tap 'token-unfreeze-proceed-button'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the line to the "second holder" should have no freeze on the ledger, and its other values as before
        Given the line to the "second holder" should leave the token list
        Given I should have 'home-tab-view'

    Scenario: The issuer: a line with a deep freeze has its own paragraph; Cancel sends nothing
        Then I open the token sheet of its line to the "deep frozen holder"
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze and the deep freeze of the line to the "deep frozen holder"
        Then I tap 'token-unfreeze-cancel-button'
        Given the dialog should be closed, with no review screen
        Then I close the token sheet of the line
        Given I should have 'home-tab-view'

    Scenario: The issuer set No Freeze: the dialog says that there is no way back, and one transaction lifts the freeze and the deep freeze
        Then the "issuer" sets No Freeze on its account
        Then I open the token sheet of its line to the "deep frozen holder"
        Given the token sheet should say that the account froze the line, with "Unfreeze"
        Then I tap 'token-unfreeze-button'
        Given the dialog should explain the unfreeze, the deep freeze and No Freeze, for the line to the "deep frozen holder"
        # the longest dialog: on a small screen its text scrolls inside the alert
        Then I scroll the text of the dialog to its end, and the buttons stay in view
        Then I tap 'token-unfreeze-proceed-button'
        Given I should have 'review-transaction-modal'
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the line to the "deep frozen holder" should have no freeze on the ledger, and its other values as before
        Given the line to the "deep frozen holder" should leave the token list
        Given I should have 'home-tab-view'
