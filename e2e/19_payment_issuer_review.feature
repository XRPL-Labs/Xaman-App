Feature: Payment: the review names the issuer of each amount
    # A currency code alone does not say which token an amount is: two issuers can issue the same code
    # (issue 613). The two sign requests here are the same Payment, 100 USD of issuer B to the destination,
    # and differ in the issuer of SendMax only: at most 110 USD of issuer A, or at most 110 USD of issuer B.
    # The sender holds 110 USD of each, so amount, currency code and available balance are the same in both
    # reviews. The review must show which token leaves the account: the issuer under each amount, and a
    # warning when one code comes from two issuers.
    #
    # Accounts, made for this run on XRPL Testnet (see e2e/helpers/issuerLedger.js):
    #   sender       imported in the app. Holds 110 USD of issuer A and 110 USD of issuer B.
    #   issuer A, B  both issue "USD". Issuer B takes USD of issuer A (a trust line, and an offer 1 for 1),
    #                so a payment can spend USD of A and deliver USD of B.
    #   destination  takes USD of issuer B
    #
    # The sign requests are real payloads of the Xaman platform API. They need an API key and secret in
    # .e2e-xaman-api.json (see e2e/helpers/signRequests.js); without it every scenario here is skipped.

    Background:
        Given sign requests can be created through the Xaman API
        Then I leave account import if open

    Scenario: Prepare the accounts and the two tokens on XRPL Testnet
        Then I prepare two issuers of the same currency code

    # The app is on Xahau Testnet here: the account is not activated there, so the import explains it
    Scenario: Import the sender with its family seed
        Then I use the sender of the two tokens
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
        Then I tap 'next-button'
        Given I should see 'account-import-explain-activation-view'
        Then I tap 'next-button'
        Given I should have 'account-import-security-view'
        Then I tap 'next-button'
        Given I should have 'account-import-label-view'
        Then I enter 'IS-Sender' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

    Scenario: Switch the app to XRPL Testnet
        Then I tap 'network-switch-button'
        Given I should have 'switch-network-overlay'
        Then I tap 'network-TESTNET'
        Then I should wait 60 sec to see 'account-native-balance'

    Scenario: A payment that spends the USD of issuer A: both issuers show, with a warning
        Then I create a payment request that spends the token of issuer "A"
        Then I open the payment request
        Given I should have 'review-transaction-modal'
        Then I scroll the payment review to its amounts
        Given the review should warn that one currency code has two issuers
        Given the review should name issuer "B" for the "amount"
        Given the review should name issuer "A" for the "Send Max"
        Then I close the Remit review and decline the request
        Given I should have 'home-tab-view'

    Scenario: The same payment that spends the USD of issuer B: only issuer B shows, no warning
        Then I create a payment request that spends the token of issuer "B"
        Then I open the payment request
        Given I should have 'review-transaction-modal'
        Then I scroll the payment review to its amounts
        Given the review should name issuer "B" for the "amount"
        Given the review should name issuer "B" for the "Send Max"
        Given the review should not name issuer "A"
        Given the review should not warn about the issuers
        Then I close the Remit review and decline the request
        Given I should have 'home-tab-view'

    Scenario: The payment that spends the USD of issuer A, signed: the ledger takes that token and no other
        Then I create a payment request that spends the token of issuer "A"
        Then I open the payment request
        Given I should have 'review-transaction-modal'
        Then I scroll the payment review to its amounts
        Given the review should name issuer "A" for the "Send Max"
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the ledger should have spent the token of issuer "A" only

    # The rest of the suite is on Xahau Testnet
    Scenario: Switch the app back to Xahau Testnet
        Then I tap 'network-switch-button'
        Given I should have 'switch-network-overlay'
        Then I tap 'network-XAHAUTESTNET'
        Given I should have 'home-tab-view'
