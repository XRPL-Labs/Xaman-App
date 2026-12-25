// The suite is one story: a scenario uses what the scenarios before it made (an account, a passphrase).
// So a failure after a scenario that failed in every attempt is often a result of that one, not a fault
// of its own. The evidence of the later failure says so, so that one fault is not read as two.

/**
 * @param after the first scenario of the run that failed in every attempt (`{ name, where }`), if any
 * @returns the lines for error.txt of a later failure
 */
const laterFailureNote = (after) =>
    after
        ? [
              `an earlier scenario failed in every attempt: "${after.name}" (${after.where})`,
              'the suite is one story: this failure can be a result of that one; look at that one first',
          ]
        : [];

module.exports = { laterFailureNote };
