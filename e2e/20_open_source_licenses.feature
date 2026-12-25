Feature: Open Source Licenses
    # Settings > Open Source Licenses (issue 645): the list opens, an entry shows its licence text, and the list
    # scrolls to its last entry. Run it after 01_setup.feature (it needs an app that is set up).
    Scenario: Open the list from Settings
        Then I tap 'tab-Settings'
        Given I should have 'settings-tab-screen'
        Then I scroll the settings to their end
        Given I should see 'oss-licenses-button'
        Then I tap 'oss-licenses-button'
        Given I should have 'open-source-licenses-screen'
        Given I should see 'oss-license-row-0'

    # The first entry shows the first paragraph of its licence text, as the data file has it.
    Scenario: An entry shows its licence text
        Then I tap 'oss-license-row-0'
        Given I should see 'oss-license-text-0'
        Given paragraph 0 of the first entry of the Open Source Licenses list should be the start of its licence text
        Then I close the first entry of the Open Source Licenses list
        Given I should not have 'oss-license-text-0'

    Scenario: The list scrolls to its last entry
        Then I scroll the Open Source Licenses list to its last entry
        Given I should see 'oss-license-row-last'
        Then I tap 'oss-license-row-last'
        Then the last entry of the Open Source Licenses list should show its licence text

    Scenario: Back to Settings
        Then I tap 'back-button'
        Given I should have 'settings-tab-screen'
        Then I scroll the settings back to the start
        Given I should see 'general-button'
        Then I tap 'tab-Home'
