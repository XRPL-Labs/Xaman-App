@nodeDetailsFixture
Feature: Review a request that uses a field with changed node details
    # Build the throwaway simulator or emulator with E2E_NODE_DETAILS_FIXTURE=yes.
    # Run it as 01 + 02 + 31 only: with the fixture, each request that has an InvoiceID gets this warning
    # (the runner refuses the value for each other selection of features).
    # The first step reads the files of the clone: a build with no fixture skips the scenario.
    # The fixture marks InvoiceID as changed without changing the signing bytes.
    Scenario: Show the field in the review and ask for confirmation before signing
        Given the node details fixture is installed
        Then I open the node details review request
        Given I should have 'node-details-warning'
        Then the node details warning names InvoiceID
        Then I scroll the review to the slide button
        Then I slide to the node details confirmation
        Given I should have 'node-details-confirm'
        Then I tap 'node-details-confirm-cancel-button'
        # "Cancel" is back on the review, and nothing is signed
        Given the node details question is gone and no signing started
        Given I should have 'review-transaction-modal'
        Then I close the Remit review and decline the request
        Given the node details request is declined, not signed
