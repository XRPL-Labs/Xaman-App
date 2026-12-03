/**
 * App Error Messages
 */

export default {
    // Defaults
    default: 'Hmm, an unknown error occurred',
    timeout: 'Server Timed Out. Check your internet connection',
    invalidJson: 'Response returned is not valid JSON',
    notImplemented: 'Not Implemented',

    unexpectedValidationError:
        'An unexpected error occurred while validating the transaction.\n\n' +
        'Please try again later, if the problem continues, contact Xaman support.',

    storageDecryptionFailed:
        'The secure Xaman datastore could not be decrypted. ' +
        'This is usually the case when you restored your phone from a backup or migrated to a new phone ' +
        'or your operating system does not allow us to access the database at this moment.\n\n' +
        'Try again later, or wipe Xaman and import your accounts with their secrets again.',
    storageNewerThanApp:
        'The data of Xaman on this device was saved by a newer version of the app, and this version cannot open it. ' +
        'Your data is safe: nothing was changed or removed.\n\n' +
        'Install the newest version of Xaman to continue.',
    appAlreadyRunningInDifferentProcess:
        'The secure Xaman datastore could not be opened. ' +
        'This can occur when the OS tries to update Xaman to a new version. Please force quit and relaunch Xaman.',

};
