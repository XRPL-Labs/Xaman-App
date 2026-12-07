Feature: Tokens: a token that the issuer froze, in the send flow
    # An issuer can freeze the trust line of one holder. That holder can then pay the issuer only: the ledger
    # refuses each other payment out of the line (tecPATH_DRY, and the fee is gone). The send flow of the app
    # has a check for that ("frozen by the issuer"), which reads the freeze from the trust line (issue 718).
    #
    #   before the freeze   the holder sends 1 FRZ to another holder: the app signs, the ledger takes it
    #   after the freeze    the same payment: the app refuses with the text about the freeze, before the
    #                       passcode, and nothing goes to the ledger
    #
    # Accounts, made for this run on Xahau Testnet (see e2e/helpers/frozenLineLedger.js):
    #   issuer   DefaultRipple; freezes the line of the holder in the middle of the feature
    #   holder   holds 10 FRZ; the account in the app
    #   other    a second holder with a trust line: the destination
    #
    # The app must be on Xahau Testnet, as for features 13, 15, 17, 19 and 21: feature 02 puts it there. A run
    # of this feature alone is 01 + 02 + 22.

    Background:
        Then I leave account import if open

    Scenario: Prepare the issuer, the two holders and the token
        Then I prepare a token with two holders

    Scenario: Import the holder with its family seed
        Then I use the holder of the token that gets frozen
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
        Then I enter 'FZ-Holder' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: A holder of a line that is not frozen sends its token: as before
        Then I start to send the token of the issuer
        Then I enter '1' in 'amount-input'
        Then I tap 'next-button'
        Given I should have 'send-recipient-view'
        Then I pick the "other holder" as the recipient
        Then I slide the send button
        Then I type my passcode
        Given I should wait 90 sec to see 'send-result-view'
        Then I tap 'close-button'
        Given I should have 'home-tab-view'
        Given the other holder should have "1" of the token on the ledger

    Scenario: The issuer freezes the line of the holder
        Then the issuer freezes the line of the holder

    Scenario: The frozen holder sends its token: the app refuses, and nothing goes to the ledger
        Then I start to send the token of the issuer
        Then I enter '1' in 'amount-input'
        Then I tap 'next-button'
        Given I should have 'send-recipient-view'
        Then I pick the "other holder" as the recipient
        Then I slide the send button
        Given the app should say that the issuer froze the line
        Then I close the alert and leave the send flow
        # the timer of the validation (15 seconds) must not show a second alert
        Given no other alert should show in the next 20 sec
        # the ledger refuses the same payment too (a script sends it): the app does not stop a payment that works
        Given the ledger should refuse the same payment of the holder to the other holder
        Given the holder should still have "9" of the token on the ledger
        Given the other holder should have "1" of the token on the ledger

    Scenario: The frozen holder redeems one token directly with its issuer
        Then I start to send the token of the issuer
        Then I enter '1' in 'amount-input'
        Then I tap 'next-button'
        Given I should have 'send-recipient-view'
        Then I pick the "issuer" as the recipient
        Then I slide the send button
        Then I type my passcode
        Given I should wait 90 sec to see 'send-result-view'
        Then I tap 'close-button'
        Given I should have 'home-tab-view'
        Given the holder should still have "8" of the token on the ledger

    Scenario: A deeply frozen destination cannot receive a transfer
        Then the issuer moves the freeze to a deep freeze on the destination
        Then I start to send the token of the issuer
        Then I enter '1' in 'amount-input'
        Then I tap 'next-button'
        Given I should have 'send-recipient-view'
        Then I pick the "other holder" as the recipient
        Then I slide the send button
        Given the app should show the "Deep Freeze" refusal
        Then I close the alert and leave the send flow
        Given the ledger should refuse the same payment of the holder to the other holder
        Given the holder should still have "8" of the token on the ledger
        Given the other holder should have "1" of the token on the ledger

    Scenario: A global freeze blocks a transfer between holders
        Then the issuer replaces the destination freeze with a global freeze
        Then I start to send the token of the issuer
        Then I enter '1' in 'amount-input'
        Then I tap 'next-button'
        Given I should have 'send-recipient-view'
        Then I pick the "other holder" as the recipient
        Then I slide the send button
        Given the app should show the "Global Freeze" refusal
        Then I close the alert and leave the send flow
        Given the ledger should refuse the same payment of the holder to the other holder
        Given the holder should still have "8" of the token on the ledger
        Given the other holder should have "1" of the token on the ledger
