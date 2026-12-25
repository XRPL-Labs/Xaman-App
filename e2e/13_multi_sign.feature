Feature: Multi sign: the accounts the review offers, and what the ledger says about the result
    # A multi signature is made by a member of the signer list of the transaction Account, never by
    # that Account itself: the ledger refuses it ("Invalid multisigner"), also when the regular key of
    # the Account signs (issue 504). The review asks the ledger for the signer list and offers only the
    # accounts that can sign (issue 511).
    #
    # Accounts, made for this run. S, M, N and A are imported in the app with full access:
    #   A  the transaction Account. Signer list: S and M (quorum 1). Regular key: S.
    #   S  signer of A, and the regular key of A
    #   M  signer of A. Its own signer list: Q.
    #   Q  not in the app
    #   B  not in the app. Signer list: A (so A signs for B, with its own key or with its regular key S)
    #   D  not in the app. Signer list: S and M, quorum 2 (both have to sign)
    #   N  a third signer in the app (full access), only a signer of T
    #   T  not in the app. Signer list: S, M and N, quorum 3 (all three have to sign; issue 704)
    #
    # The sign requests are real payloads of the Xaman platform API on Xahau Testnet. They need an API
    # key and secret in .e2e-xaman-api.json (see e2e/helpers/signRequests.js); without it every scenario
    # here is skipped. Each signed result is read back from the API and goes to the ledger.

    Background:
        Given sign requests can be created through the Xaman API
        Then I leave account import if open

    Scenario: Prepare the accounts
        Then I prepare the multi sign accounts "A,S,M,N,Q,B,D,T"

    Scenario Outline: Import account <name> with its family seed
        Then I use the multi sign account "<name>"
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
        Then I enter '<label>' in 'label-input'
        Then I tap 'next-button'
        Given I should have 'account-import-finish-view'
        Then I tap 'finish-button'
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Given I should see same account address

        Examples:
            | name | label |
            | S    | MS-S  |
            | M    | MS-M  |
            | N    | MS-N  |
            | A    | MS-A  |

    Scenario: Activate A and give it the signer list and the regular key
        # A was imported last: it is the account on Home, and the default account
        Given I should see 'not-activated-account-container'
        Then I give account "A" the signers "S,M" and the regular key "S" on the ledger
        Then I should wait 60 sec to see 'account-native-balance'
        Then I give account "M" the signers "Q" on the ledger
        Then I give account "B" the signers "A" on the ledger
        Then I give account "D" the signers "S,M" with quorum 2 on the ledger

    # Not multi sign: must stay as it is (issue 67). It also proves that the app knows the regular key of A.
    Scenario: A normal request with the regular key as forced signer is signed for A with the key of S
        Then I create a sign request for account "A" with forced signers "S"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "A"
        Given the review should offer no other account
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I pick the regular key "S" to sign with
        Then I type my passcode
        Given I should see 'submitting-view'
        Given I should wait 30 sec to see 'success-result-view'
        Then I tap 'close-button'
        Given the sign request should have a normal signature for account "A" with the key of account "S"
        Given the ledger should accept the signed transaction

    # Issue 504: the review used to switch to A here, and the signature was made as A
    Scenario: A multi sign request with the regular key of A as forced signer is signed as S
        Then I create a multi sign request for account "A" with forced signers "S"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "S"
        Given the review should offer no other account
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "S" with the key of account "S"
        Given the ledger should accept the signed transaction

    Scenario: With two forced signers the review offers both and not A, and the picked one signs as itself
        Then I create a multi sign request for account "A" with forced signers "S,M"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "S"
        Then I open the account list of the review
        Given the account list should offer account "S"
        Given the account list should offer account "M"
        Given the account list should not offer account "A"
        Then I pick account "M" in the account list
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "M" with the key of account "M"
        Given the ledger should accept the signed transaction

    # Issue 511. A is the default account here and the app has many more accounts: the review used to
    # start with A, and offered every account.
    Scenario: Without forced signers the review offers only the signers of A and starts with one of them
        Then I create a multi sign request for account "A" without forced signers
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "S"
        Then I open the account list of the review
        Given the account list should offer account "S"
        Given the account list should offer account "M"
        Given the account list should not offer account "A"
        Then I pick account "S" in the account list
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "S" with the key of account "S"
        Given the ledger should accept the signed transaction

    # A signer that signs with its regular key: the signer is A, the key is the key of S
    Scenario: A signer picks its regular key and the request is signed as the signer
        Then I create a multi sign request for account "B" with forced signers "A"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "A"
        Given the review should offer no other account
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I pick the regular key "S" to sign with
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "A" with the key of account "S"
        Given the ledger should accept the signed transaction

    # Two signers for one transaction: each signs its own request for the same transaction
    Scenario: Quorum 2, the first signer signs
        Then I start collecting signatures
        Then I create a multi sign request for account "D" with forced signers "S"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "S"
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "S" with the key of account "S"
        Then I keep the signed transaction

    Scenario: Quorum 2, the second signer signs and the ledger accepts both signatures together
        Then I create a multi sign request for account "D" with forced signers "M"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "M"
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should be multi signed as account "M" with the key of account "M"
        Then I keep the signed transaction
        Given the ledger should refuse one kept signature alone, below the quorum
        Given the ledger should accept the kept signatures combined

    # Issue 704. A request for one of several signers can have the signatures of the signers before it
    # (Signers): they stay, and the signer of the app is put next to them in the order that the ledger needs
    # (the number of the account id). T needs all its three signers. T0, T1 and T2 are S, M and N in that
    # order: which is which differs per run.
    # The review of a request with signatures in it is longer: it is scrolled to its end before the slide.
    Scenario: Three signers, quorum 3: give T its signer list
        Then I give account "T" the signers "S,M,N" with quorum 3 on the ledger
        Then I name the signers "S,M,N" in the order of the ledger "T0,T1,T2"

    Scenario Outline: Quorum 3, the <place> signer signs a request that has the signatures of the two others
        Then I create a multi sign request for account "T" with forced signers "<signer>" and the signatures of "<others>"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "<signer>"
        Then I scroll the review to the slide button
        Given the review should show the signers "<others>"
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should have the signatures of accounts "T0,T1,T2", the last one of account "<signer>"
        Given the ledger should accept the signed transaction

        # the middle signer: the signing library alone put it at the end, and the ledger refused the result
        Examples:
            | place   | signer | others |
            | middle  | T1     | T0,T2  |
            | lowest  | T0     | T1,T2  |
            | highest | T2     | T0,T1  |
            | middle (signatures in the request not in the ledger order) | T1 | T2,T0 |

    # the request has a signature of this signer already: one entry for it in the result, not two
    Scenario: Quorum 3, a signer signs a request that has its own signature already
        Then I create a multi sign request for account "T" with forced signers "T1" and the signatures of "T0,T1,T2"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "T1"
        Then I scroll the review to the slide button
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should have the signatures of accounts "T0,T1,T2", the last one of account "T1"
        Given the ledger should accept the signed transaction

    # One transaction goes from signer to signer: each request has the signatures of the requests before
    Scenario: Quorum 3, the chain: the first signer signs a request without signatures
        Then I create a multi sign request for account "T" with forced signers "T0"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "T0"
        Then I scroll the review to the slide button
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should have the signatures of accounts "T0", the last one of account "T0"

    Scenario: Quorum 3, the chain: the second signer gets the signature of the first
        Then I create a multi sign request for the signed transaction with forced signers "T2"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "T2"
        Then I scroll the review to the slide button
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should have the signatures of accounts "T0,T2", the last one of account "T2"

    Scenario: Quorum 3, the chain: the third signer gets both signatures and the ledger accepts the result as it is
        Then I create a multi sign request for the signed transaction with forced signers "T1"
        Then I open the sign request
        Given I should have 'review-transaction-modal'
        Given the review should sign as account "T1"
        Then I scroll the review to the slide button
        Given the review should show the signers "T0,T2"
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 30 sec to see 'signed-result-view'
        Then I tap 'close-button'
        Given the sign request should have the signatures of accounts "T0,T1,T2", the last one of account "T1"
        Given the ledger should accept the signed transaction

    Scenario: A request that only an account outside the app can sign stops with a message
        # the signer list of M is Q, and Q is not in the app
        Then I create a multi sign request for account "M" without forced signers
        Then I open the sign request
        Given the review should say that none of my accounts can sign
        Then I close the stopped review and decline the request
        Given I should have 'home-tab-view'

    Scenario: An account can not multi sign for itself: the request stops with a message
        Then I create a multi sign request for account "A" with forced signers "A"
        Then I open the sign request
        Given the review should say that none of my accounts can sign
        Then I close the stopped review and decline the request
        Given I should have 'home-tab-view'

    # Issue 617: many accounts outside the app can sign. They show as account blocks in a list that scrolls;
    # the icon, the text and the add account button stay on screen. A sign request takes at most 32 forced
    # signers (platform API): A and 31 accounts outside the app.
    Scenario Outline: A request that <count> accounts outside the app can sign shows them in a list that scrolls
        Then I prepare <count> signer accounts outside the app
        Then I create a multi sign request for account "A" with itself and the signers outside the app as forced signers
        Then I open the sign request
        Given the review should say that none of my accounts can sign
        Given the add account button and the first signer outside the app should be on screen
        Then I scroll the account list of the stopped review to the end
        Given the last signer outside the app and the add account button should be on screen
        Then I close the stopped review and decline the request
        Given I should have 'home-tab-view'

        Examples:
            | count |
            | 8     |
            | 31    |
