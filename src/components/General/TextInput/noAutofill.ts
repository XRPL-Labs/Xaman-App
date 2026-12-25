/**
 * Stop iOS/Android from treating r-address / secret fields as postal addresses.
 * iOS infers street-address autofill from placeholders like "address" unless
 * textContentType is set explicitly. Never use this on a real street-address form.
 */
export const noAutofillProps = {
    autoComplete: 'off' as const,
    textContentType: 'none' as const,
    importantForAutofill: 'noExcludeDescendants' as const,
    autoCorrect: false,
    spellCheck: false,
};

/**
 * For every field that holds a secret (passphrase, passcode, family seed, private key, mnemonic word, secret
 * numbers): the system must never offer to save it, to suggest one, or to fill it from the Passwords app or the
 * keychain.
 *
 * iOS puts a "Passwords" key above the keyboard of every secure text field, whatever `textContentType: 'none'`
 * says (seen on iOS 26.5 with AutoFill Passwords on). The content type `oneTimeCode` is the one that keeps that
 * key away; the field then never counts as a password field, so there is also no strong-password proposal and no
 * "save password" question.
 *
 * What iOS can still offer on a field of this type is a one-time code: one from a text message or a mail that
 * just came in, or the verification code that the Passwords app holds for a login of the associated domain
 * (xaman.app). Such a code is not a secret of the user and nothing is saved. A run on the simulator (iOS 26.5 and
 * 27.2) with such a code saved for xaman.app showed no offer on any secret field, and none on a control field
 * of this type right after that login was filled; a code from a message cannot be made on a simulator, and a
 * real phone is still to check (docs/passkeys.md, "No AutoFill on the app's own fields").
 *
 * The "AutoFill" item of the edit menu is taken away natively: ios/Xaman/Libs/UI/TextInputAutoFillGuard.
 * Android: `importantForAutofill: 'noExcludeDescendants'` and `autoComplete: 'off'` keep the field out of the
 * autofill framework and of Credential Manager.
 *
 * src/components/General/__tests__/secretFieldGuard.test.tsx has the list of the secret fields, and fails when a
 * field of the list loses this guard or a new text field is not in a list.
 */
export const secretNoAutofillProps = {
    ...noAutofillProps,
    textContentType: 'oneTimeCode' as const,
};
