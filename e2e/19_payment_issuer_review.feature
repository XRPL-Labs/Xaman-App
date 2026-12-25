Feature: Payment: the review names the issuer of each amount
    # A currency code alone does not say which token an amount is: two issuers can issue the same code
    # (issue 613). The two sign requests here are the same Payment, 100 USD of issuer B to the destination,
    # and differ in the issuer of SendMax only: at most 110 USD of issuer A, or at most 110 USD of issuer B.
    # The sender holds 110 USD of each, so amount, currency code and available balance are the same in both
    # reviews. The review must show which token leaves the account: the issuer under each amount, and a
    # warning when one code comes from two issuers.
    #
    # Accounts, made for this run on Xahau Testnet (see e2e/helpers/issuerLedger.js):
    #   sender       imported in the app. Holds 110 USD of issuer A and 110 USD of issuer B.
    #   issuer A, B  both issue "USD". Issuer B takes USD of issuer A (a trust line, and an offer 1 for 1),
    #                so a payment can spend USD of A and deliver USD of B.
    #   destination  takes USD of issuer B
    #
    # The app must be on Xahau Testnet, as for features 13, 15 and 17: feature 02 puts it there. (Home has no
    # network switch before the first account, so this feature can not do that itself.) A run of this feature
    # alone is 01 + 02 + 19.
    #
    # After the Payment scenarios: the same two tokens in the other transaction types with an issued amount
    # (issue 638). A Check, an escrow and a payment channel name the issuer of their amount; a Remit with
    # both tokens gets the warning; a Clawback names the holder and the issuer.
    #
    # The sign requests are real payloads of the Xaman platform API. They need an API key and secret in
    # .e2e-xaman-api.json (see e2e/helpers/signRequests.js); without it every scenario here is skipped.

    Background:
        Given sign requests can be created through the Xaman API
        Then I leave account import if open

    Scenario: Prepare the accounts and the two tokens
        Then I prepare two issuers of the same currency code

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
        # the sender is on the ledger already: the import does not explain the activation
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

    Scenario Outline: A <type> with the USD of issuer <issuer>: the review names that issuer and no other
        Then I create a "<type>" request with the token of issuer "<issuer>"
        Then I open the request
        Given I should have 'review-transaction-modal'
        Given the review should name issuer "<issuer>" for the "<row>"
        Given the review should not name issuer "<other>"
        Given the review should not warn about the issuers
        Then I close the Remit review and decline the request
        Given I should have 'home-tab-view'

        Examples:
            | type            | issuer | other | row          |
            | Check           | A      | B     | Check amount |
            | Check           | B      | A     | Check amount |
            | escrow          | B      | A     | amount       |
            | payment channel | A      | B     | amount       |

    Scenario: The Check for the USD of issuer A, signed: the ledger has a Check for that token and no other
        Then I create a "Check" request with the token of issuer "A"
        Then I open the request
        Given I should have 'review-transaction-modal'
        Given the review should name issuer "A" for the "Check amount"
        Then I bring the slide button of the payment review on screen
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 90 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the ledger should have a Check for the token of issuer "A" only

    Scenario: A Remit with the USD of both issuers: both tokens show, with a warning
        Then I create a Remit request with the tokens of both issuers
        Then I open the request
        Given I should have 'review-transaction-modal'
        Given the review should warn that one currency code has two issuers
        Given the Remit review should show the token of issuer "A"
        Given the Remit review should show the token of issuer "B"
        Then I close the Remit review and decline the request
        Given I should have 'home-tab-view'

    Scenario: A Clawback: the review names the holder, and the account itself as the issuer
        Then I create a Clawback request with the destination as the holder
        Then I open the request
        Given I should have 'review-transaction-modal'
        Given the review should name the "destination" as the holder
        Given the review should name the "sender" as the issuer of the amount
        Then I close the Remit review and decline the request
        Given I should have 'home-tab-view'
