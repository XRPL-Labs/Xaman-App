# Passkeys

The native part of [issue 585](https://github.com/WietseWind/Xaman-App/issues/585): the app can make a passkey for
`xaman.app` and sign a challenge with it, in the passkey provider of the phone or on a hardware security key. This
is the module only. No screen uses it yet, but its test page in the developer panel (issue 745), and no code of it
runs until JS calls it.

| Part | Where |
| --- | --- |
| JS API, types, validation, error values | `src/common/libs/passkey.ts` |
| iOS module | `ios/Xaman/Libs/Security/Authentication/Passkey/` (AuthenticationServices) |
| Android module | `android/app/src/main/java/libs/security/authentication/Passkey/` (Credential Manager) |
| iOS entitlement | `webcredentials:xaman.app` in `ios/Xaman/Xaman.entitlements` |
| Check of results (a server's view) | `scripts/passkey-verify.js` |

## JS API

```ts
import { Passkey, PasskeyError, PasskeyErrors } from '@common/libs/passkey';

await Passkey.isSupported();           // boolean, never rejects
await Passkey.isPrfSupported();        // boolean, never rejects
await Passkey.isLargeBlobSupported();  // boolean, never rejects
const registration = await Passkey.create(creationOptions, { authenticators: 'platform' });
const assertion = await Passkey.get(requestOptions, { preferImmediatelyAvailableCredentials: true });
const done = await Passkey.cancel();   // ends the open request; that call rejects with CANCELLED
                                       // 'ENDED' | 'CANNOT_CLOSE' | 'FORCED' | 'NOTHING_OPEN' | 'FAILED',
                                       // never rejects
await Passkey.cancel({ force: true }); // Android 9 to 13: end a request whose sheet the app cannot close
```

Settings (the second value of `create` and `get`). They are JS values, so a flow can change them without a new app
binary:

| Setting | Meaning |
| --- | --- |
| `authenticators` | `'platform'` (default), `'security-key'` or `'any'`: see "Which authenticator". |
| `timeoutMs` | A time limit, 1 ms to 24 hours (a value outside is moved to the nearest end). When it passes, the module closes the sheet and the call rejects with `TIMED_OUT`, also when the system does not answer. See "One request at a time". |
| `forceTimeout` | Android 9 to 13 only, default `false`: what the time limit does where the app cannot close the sheet. See "One request at a time". |
| `unsupportedExtensions` | `'fail'` (default) or `'skip'`: see "Extensions an authenticator cannot do". iOS only. |
| `preferImmediatelyAvailableCredentials` | `get` only: do not offer a passkey on another device; with no passkey on this device end with `NO_CREDENTIAL` and show no sheet. |

The options and the results are WebAuthn JSON (WebAuthn level 3): `create` takes
`PublicKeyCredentialCreationOptionsJSON` and gives `RegistrationResponseJSON`; `get` takes
`PublicKeyCredentialRequestOptionsJSON` and gives `AuthenticationResponseJSON`. Binary values are base64url
without padding. `bytesToBase64Url` and `base64UrlToBytes` convert.

The server makes the challenge and checks the result. The app only passes them on.

```ts
const creationOptions = {
    rp: { id: 'xaman.app', name: 'Xaman' },
    user: { id: '<base64url, 1 to 64 bytes>', name: 'shown in the sheet', displayName: '' },
    challenge: '<base64url, from the server>',
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    attestation: 'none',                                                    // optional
    excludeCredentials: [{ type: 'public-key', id: '<credential id>' }],   // optional
    extensions: { prf: {}, largeBlob: { support: 'preferred' } },          // optional, see below
};

const requestOptions = {
    rpId: 'xaman.app',
    challenge: '<base64url, from the server>',
    allowCredentials: [{ type: 'public-key', id: '<credential id>', transports: ['nfc', 'usb'] }],  // optional
    userVerification: 'required',
    extensions: { prf: { eval: { first: '<base64url salt>' } } },           // optional, see below
};
```

Rules the JS wrapper checks before it calls native (the same options then work on both platforms):

- `rp.id` / `rpId` is `xaman.app`. No other domain.
- `rp.name`, `user.id`, `user.name`, `user.displayName` (can be empty), `challenge` and `pubKeyCredParams` are there.
- A platform passkey needs ES256 (`-7`) in `pubKeyCredParams`: Apple passkeys have no other algorithm. A security
  key takes the algorithms of the list.
- The extensions are well formed (see PRF and largeBlob).

Always call through `Passkey`. It does the field checks for both platforms. The iOS module does them again; the
Android module only checks that the options are JSON and gives the rest to the provider.

### Which authenticator: the phone or a security key

The settings of `create` and `get` have `authenticators`. It is a JS value, so a flow can change it without a new
app binary.

| `authenticators` | Meaning |
| --- | --- |
| `'platform'` (the default) | A passkey in the passkey provider of the phone (iCloud Keychain, Google Password Manager, another provider the user chose). |
| `'security-key'` | A FIDO2 hardware security key (NFC, USB, Bluetooth). |
| `'any'` | Both in one sheet. |

- `create` without the setting: `'security-key'` when the options have
  `authenticatorSelection.authenticatorAttachment: 'cross-platform'`, else `'platform'`. With the setting, the
  setting wins.
- iOS reads the setting. Android reads `authenticatorSelection.authenticatorAttachment` of the request, so the
  wrapper writes the asked kind there (`'platform'`, `'cross-platform'`, or no value for `'any'`).
- `get` on Android has no such field: the sheet of the provider offers what the provider has. `authenticators` of
  `get` is for iOS.
- A security key request uses these fields, a platform request does not: `attestation`, `residentKey` (or
  `requireResidentKey`), the algorithms other than ES256, and `transports` of `excludeCredentials` /
  `allowCredentials` (`usb`, `nfc`, `ble`; none of these: all transports of the device).
- The result of a security key has `authenticatorAttachment: 'cross-platform'`.

### Error values

`create` and `get` reject with a `PasskeyError`. Its `code` is one of `PasskeyErrors`; its `message` has the native
detail (for logs, not for the user); its `native` has the raw values of the error the OS gave (see below).

| Value | Meaning |
| --- | --- |
| `CANCELLED` | The user closed the sheet, or `Passkey.cancel()` did. |
| `NO_CREDENTIAL` | `get`: there is no passkey for this request. |
| `NOT_SUPPORTED` | The OS version, the device or the app binary has no passkeys, or the request asks what the asked kind of authenticator cannot do (a platform passkey without ES256). |
| `NOT_CONFIGURED` | The device can have passkeys but is not set up (no screen lock, no passkey provider). |
| `DOMAIN_NOT_ASSOCIATED` | The OS found no association between this app and `xaman.app` (see "Server files"). |
| `DOMAIN_CHECK_PENDING` | iOS has not checked the association yet. Seen on the first request after an install or an update. Try again after a few seconds. |
| `INVALID_OPTIONS` | The options are not valid. No sheet was shown. |
| `CREDENTIAL_EXCLUDED` | `create`: a passkey of `excludeCredentials` is on this device. |
| `PRF_NOT_SUPPORTED` | The options ask for PRF and this OS version does not have it for the asked kind of authenticator. No sheet was shown. |
| `LARGE_BLOB_NOT_SUPPORTED` | The same for the largeBlob extension. |
| `IN_PROGRESS` | Another `create` or `get` is open. |
| `TIMED_OUT` | The time limit of the settings passed; the module ended the request. |
| `FAILED` | Anything else. |

How the native errors map:

| Value | iOS (`ASAuthorizationError`) | Android (Credential Manager exception type) |
| --- | --- | --- |
| `CANCELLED` | 1001 | `TYPE_USER_CANCELED`, WebAuthn `NotAllowedError`, `AbortError` |
| `NO_CREDENTIAL` | `get`: 1001 with a failure reason (a user who closes the sheet gives 1001 without one) | `TYPE_NO_CREDENTIAL` |
| `NOT_CONFIGURED` | 1010 (iOS 26) | `TYPE_NO_CREATE_OPTIONS`, provider configuration |
| `DOMAIN_NOT_ASSOCIATED` | 1004 with the text "not associated with domain" | WebAuthn `SecurityError`; `DataError` with the text "RP ID cannot be validated" |
| `DOMAIN_CHECK_PENDING` | 1004 with the text "Unable to verify webcredentials association" | not seen |
| `CREDENTIAL_EXCLUDED` | 1006 (iOS 18) | WebAuthn `InvalidStateError` |
| `NOT_SUPPORTED` | below iOS 16 | below Android 9, no provider, `NotSupportedError` |

The OS gives no own code for some of these, so the mapping reads more than the code:

- iOS reports "no passkey" as 1001, the code of a cancel. The system adds a failure reason ("No credentials
  available for login."), and that text comes in the language of the device: on a simulator in Dutch it is "Geen
  inloggegevens beschikbaar.". A user who closes the sheet, and `cancel()`, give 1001 without a failure reason
  (checked with a real tap on the close button). So the rule does not read the text: a `get` that ends with 1001
  and a failure reason is `NO_CREDENTIAL`.
- iOS reports "domain not associated" and "association not checked yet" as 1004, the code of any failure. Only the
  text tells them apart. On the simulator in Dutch both texts came in English (the app declares English only, and
  these are texts for developers), so the rule reads the English text. If Apple changes or translates them, the
  value becomes `FAILED` until a JS rule is added (next section).
- Google Play services reports a domain it cannot match with the app as a `SecurityError` or as a `DataError` with
  the text "RP ID cannot be validated" (seen on a Samsung with Android 12, Play services 26.45).

### The raw error, and how to correct a mapping with an over-the-air update

The native modules give the error value and also the raw values of the error of the OS. The wrapper puts them on
the error as `native`:

```ts
// iOS: the NSError of the system
{ platform: 'ios', domain: 'com.apple.AuthenticationServices.AuthorizationError', code: 1004,
  description: '…',
  failureReason: '…',            // only when the system gives one
  debugDescription: '…',         // NSDebugDescriptionErrorKey, only when there is one
  userInfo: { … },               // every other entry of the error's userInfo: texts, numbers, URLs (as text),
                                 // errors (in this same shape), lists of these
  underlying: { domain, code, description, … },   // NSUnderlyingErrorKey, the same shape, to a depth of 4
  underlyingErrors: [ { … } ] }                   // NSMultipleUnderlyingErrorsKey

// Android: the exception of Credential Manager (or another one that was thrown)
{ platform: 'android',
  type: 'android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL',   // not there for another exception
  message: '…', class: 'androidx.credentials.exceptions.NoCredentialException',
  causes: [ { class: '…', message: '…' } ] }      // the cause chain, to a depth of 5

// Both: the module itself ended the request (Passkey.cancel, the time limit)
{ platform: '…', endedBy: 'module', … }           // with the answer of the OS to the close, when it gave one
```

- A text is cut at 500 characters; a userInfo has at most 30 entries. A value JSON cannot hold (data, an object)
  is left out.
- No value of a request or a result is in it (no credential id, user handle, PRF output or blob): the system
  errors do not hold these.
- `native` is not there for an error the module made before a sheet (`INVALID_OPTIONS`, `IN_PROGRESS`, the other
  checks).
- When the module itself ended the request (`cancel()`, the time limit), `native` has `endedBy: 'module'`. The
  other values are then the answer of the OS to the close (iOS: "canceled", 1001), or are not there when the OS
  did not answer. They are not the cause of the end.

`errorCodeFromNative(nativeCode, native, operation)` in `passkey.ts` has the last word about the error value.
Without a rule that fits, the value of the native module stays. A rule there corrects it. So when the OS changes an
error text or adds a code, the mapping can change with an over-the-air update: add a rule that reads the raw
values. The rules above are in that function too.

The rules never change a value that the module decided: `TIMED_OUT` and `IN_PROGRESS` (no error of the OS has
them), and any value with `endedBy: 'module'`. (The answer of iOS to a close is 1001, and on a `get` that is also
the shape of "no passkey": without this, a time limit could come out as `NO_CREDENTIAL`.)

On the native side the shape is: the promise is rejected with the error value as `code`, and the raw values as
`userInfo`.

### One request at a time: cancel, the time limit, a system that never answers

The module has at most one open request; a second `create` or `get` rejects with `IN_PROGRESS`. Each request is
answered once.

- `cancel()` asks the system to close its sheet. The system then answers the request, and the call rejects with
  `CANCELLED`.
- `timeoutMs` does the same when the time passes, with `TIMED_OUT`. A time limit acts on its own request only: one
  that fires late does not touch a newer request.
- When the system does not answer within 1 second after that, the module ends the request itself (the promise
  rejects, the module is free for the next request). So a system that never answers cannot block the module until
  the app restarts.
- An answer of the system that comes after such a forced end is dropped. It never reaches JS and never touches a
  newer request. A result that comes before the forced end is kept (the call resolves).
- After a forced end of a `create` a passkey can exist that JS did not get (the user confirmed in that last second).
  The server sees it only when the user uses it; a flow that ended a `create` this way should start over.

A request has its own timers (the time limit, the 1 second after a close). They are stopped when the request has
its answer, and they do not hold the request: the request and its promise are free at once, not at the end of a
long time limit.

A reload of JS (an over-the-air update that starts, a reload in development) ends the native module while a
request can be open. The old JS side is gone, so nobody waits for the answer:

- iOS: the module asks the system to close the sheet, as `cancel()` does. The request ends when the system
  answers, or after 1 second. A call of the new JS side inside that time gets `IN_PROGRESS`.
- Android 14 and later: the sheet is closed and the request is ended at once.
- Android 9 to 13: the sheet cannot be closed. The request stays the open one until the user ends the sheet, so
  that no second sheet can start over the first. (The open request is kept for the app, not for one module
  instance.) So after a reload the JS side must be ready for `IN_PROGRESS` on its first request; it can end the
  old request with `cancel({ force: true })`. A passkey that the user makes in the old sheet exists on the phone
  and at the provider, and no JS side gets it.

A module instance ends only the request that it started. When the old instance is torn down late and the new JS
side has a request open by then, that new request is not touched.

`cancel()` says what it did:

| Value | Meaning | Where |
| --- | --- | --- |
| `ENDED` | The system closes its sheet; the open call rejects with `CANCELLED`. | iOS; Android 14 and later |
| `CANNOT_CLOSE` | A request is open and the app cannot close its sheet. Nothing was done: the request stays open until the user ends the sheet, and its real result reaches JS. | Android 9 to 13, `cancel()` without `force` |
| `FORCED` | The open call was rejected with `CANCELLED` now, and the next request can start. The sheet stays on the screen. | Android 9 to 13, `cancel({ force: true })` |
| `NOTHING_OPEN` | No request is open. | all |
| `FAILED` | The call to the native module failed, or it gave a value this JS does not know: whether a request is open is not known. (An app binary without the module has no request: `NOTHING_OPEN`.) | all, made in JS |

Android 9 to 13 is different: the sheet is the one of Google Play services, and the library gives the app no way
to close it (`androidx.credentials` 1.3.0 looks at the cancellation signal only before it starts and before it
gives the result). So there are two choices, and JS makes the choice:

- Without force (the default: `cancel()`, and `timeoutMs` alone): the request stays open until the user ends the
  sheet, and its real result reaches JS. No result is lost. But a request that never answers keeps the module
  busy (`IN_PROGRESS` for every later request) until the app restarts.
- With force (`cancel({ force: true })`, or `timeoutMs` with `forceTimeout: true`): the call rejects now
  (`CANCELLED` / `TIMED_OUT`) and the module is free. The sheet can still be on the screen, and **what the user
  does in it after this is lost**: the result is dropped, and a passkey that the user makes in it exists on the
  phone and at the provider but never reaches JS or the server. Use it for a request that does not answer (for
  example: the app is in front again, no sheet is on the screen, and the call is still open), not as the normal
  way to close a sheet.

On iOS and on Android 14 and later `force` and `forceTimeout` change nothing: the system closes its sheet.

Android: while the system sheet is open the app's activity is paused, and React Native runs no JS timers. A
`setTimeout` around `create` / `get` does not fire until the sheet is closed. Use `timeoutMs` (a native timer), or
call `cancel()` from an event.

### Extensions an authenticator cannot do

On iOS the OS version decides what an authenticator can do (table in "OS limits"). The setting
`unsupportedExtensions` says what to do when a request asks an extension that a kind of authenticator cannot do:

| Setting | PRF, largeBlob read / write |
| --- | --- |
| `'fail'` (default) | The request ends before any sheet with `PRF_NOT_SUPPORTED` / `LARGE_BLOB_NOT_SUPPORTED` when one of the asked kinds cannot do it. A flow that needs the extension then never ends with a passkey without it. |
| `'skip'` | Each kind gets the extensions it can do. With `authenticators: 'any'` this gives, for example, a platform passkey with PRF and a security key without, in one sheet. |

- `largeBlob.support: 'preferred'` is always `'skip'`, and `largeBlob.support: 'required'` is always `'fail'`, as
  WebAuthn says.
- The result says what was left out: `skippedExtensions` (for example `['prf']`) names the extensions of the
  request that the authenticator that answered did not get. It is not a WebAuthn field. An extension that was sent
  but not done by the authenticator is not in that list: read `clientExtensionResults` for that.
- Android: the passkey provider gets the whole request and decides. The setting is not used, and there is no
  `skippedExtensions`.
- An extension the module does not know (not `prf`, not `largeBlob`) is not sent on iOS; Android passes it on to
  the provider.

### PRF (a key from a passkey)

`extensions.prf` asks the passkey for a 32-byte output that is the same for the same passkey and the same salt
(`eval.first`). It never leaves the device except in the result.

- `create` with `prf: {}`: the result has `clientExtensionResults.prf.enabled` (true: this passkey can do PRF).
- `get` with `prf: { eval: { first } }`: the result has `clientExtensionResults.prf.results.first`.
- `get` can give values per credential: `prf: { evalByCredential: { '<credential id>': { first } } }`, only for
  credentials of `allowCredentials`.

`isPrfSupported()`:

- iOS: true on iOS 18 and later (a platform passkey). A security key can do PRF from iOS 26.4. Below these, a
  request with `extensions.prf` ends with `PRF_NOT_SUPPORTED` before any sheet (or goes on without PRF with
  `unsupportedExtensions: 'skip'`).
- Android: the passkey provider decides (for example Google Password Manager), not the Android version. True means
  "ask". The answer is in the result: no `prf` in `clientExtensionResults` means no PRF.

### largeBlob (data kept with the passkey)

`extensions.largeBlob` stores a small blob with the passkey. The blob syncs with the passkey.

- `create` with `largeBlob: { support: 'required' | 'preferred' }` (`{}` is `preferred`): the result has
  `clientExtensionResults.largeBlob.supported`.
- `get` with `largeBlob: { read: true }`: the result has `clientExtensionResults.largeBlob.blob` (base64url). No
  `blob`: the passkey has none.
- `get` with `largeBlob: { write: '<base64url>' }`: the result has `clientExtensionResults.largeBlob.written`.
  A write needs `allowCredentials` with exactly one credential. `read` and `write` do not go together.

`isLargeBlobSupported()`:

- iOS: true on iOS 17 and later, for a platform passkey. Below that, and for a security key on every iOS version
  (AuthenticationServices has no largeBlob for security keys): `support: 'required'`, and a read or write with
  the default setting, end with `LARGE_BLOB_NOT_SUPPORTED` before any sheet; `support: 'preferred'` goes on
  without it.
- iOS, seen on the iOS 26.5 simulator with a real passkey: the system gave no largeBlob answer at all (not for
  `create` with `support: 'required'`, not for a write, not for a read), and the passkey was made. The result then
  has no `largeBlob`. So read the result: no `largeBlob` means "not done". Whether an iPhone with iCloud Keychain
  answers is not known yet.
- Android: the passkey provider decides. The module passes the extension on and the answer back, unchanged. True
  means "ask"; no `largeBlob` in `clientExtensionResults` means the provider did not do it. Google's developer pages
  for Credential Manager and passkeys do not say whether Google Password Manager does largeBlob (read
  2026-12-02), so this must be found with a real passkey.

## OS limits

| | iOS | Android |
| --- | --- | --- |
| `isSupported()` true | iOS 16 and later | Android 9 (API 28) and later, with the system Credential Manager (Android 14 and later) or Google Play services (Android 9 to 13) |
| `isSupported()` false | iOS 15 (the deployment target) | Android 8 (API 26, 27: `minSdkVersion` is 26), or no provider |
| Security key | iOS 16 and later (the same check) | by provider (see "What ran on a device") |
| PRF, platform passkey | iOS 18 and later | by provider |
| PRF, security key | iOS 26.4 and later | by provider |
| largeBlob, platform passkey | iOS 17 and later | by provider |
| largeBlob, security key | no | by provider |
| `excludeCredentials` | platform: iOS 17.4 and later, ignored below; security key: yes | yes |
| `transports` in the result of a security key | iOS 17.5 and later | by provider |
| `preferImmediatelyAvailableCredentials` | platform passkeys | yes |
| `cancel()`, `timeoutMs` close the sheet | yes | Android 14 and later. Android 9 to 13: the sheet cannot be closed; the request can be ended with `force` / `forceTimeout`, and its late result is lost |
| Algorithm | platform: ES256 (P-256); security key: the list of the request | the provider decides |

Other notes:

- An app binary from before this module has no `PasskeyModule` (a newer JS bundle over the air on an older store
  build): `isSupported()` is false and `create` / `get` reject with `NOT_SUPPORTED`. A settings value an app binary
  does not know counts as the default (`'platform'`).
- iOS: the passkey is saved in the user's passkey provider (iCloud Keychain, or another one the user chose in
  Settings). iOS gives no attestation for these: `attestationObject` has format `none`. `timeout` is not used.
- iOS security keys: the sheet is the system's, in another process. The app needs no extra Info.plist key and no
  extra entitlement for it: the module uses AuthenticationServices only, not CoreNFC. The Tangem card code is not
  changed and shares nothing with this module. iOS has one NFC reader at a time, so do not start a Tangem card
  session while a passkey sheet is open.
- iOS gives `clientDataJSON` with origin `https://xaman.app`. Android gives origin
  `android:apk-key-hash:<base64url SHA-256 of the signing certificate>`: the server must accept that origin for the
  certificate of the store app.
- Android: only the callback methods of Credential Manager are used. Its Kotlin suspend methods need a newer
  `kotlinx-coroutines` than the 1.5.2 the app pins for the Tangem SDK.
- Android: `androidx.credentials` 1.3.0 and `credentials-play-services-auth` 1.3.0 have no native library (no
  16 KB page size question) and ask no permission.
- Android without a passkey provider that is set up (no Google account, no screen lock): the system still shows a
  sheet ("Create passkey on another device?"). The user closes it: `CANCELLED`.
- Dormant: nothing calls the module at start-up. iOS makes the module at the first JS call. Android makes every
  module of a package when React Native starts; the constructor of this one only keeps the context.

## No AutoFill on the app's own fields

`webcredentials:xaman.app` is also what lets iOS connect the Passwords app with this app. The app has no field that
the system may save or fill: its fields hold secrets (passphrase, passcode, family seed, private key, mnemonic),
addresses, amounts and labels. The rule: on no screen does the system offer to save, suggest or fill a secret.

The guard has two parts:

| Part | What it stops | Where |
| --- | --- | --- |
| Content type `oneTimeCode` on every secret field (`secretNoAutofillProps`) | The "Passwords" key that iOS puts above the keyboard of a secure text field. `textContentType: 'none'` does not stop it. With this type the field is no password field for iOS: no strong-password proposal, no "save password" question. What iOS can still offer on such a field is a one-time code (see below). | `src/components/General/TextInput/noAutofill.ts`; used by `PasswordInput`, `PinInput`, `SecurePinInput`, the secure `TextInput` (family seed) and the mnemonic word fields |
| The "AutoFill" item taken out of the edit menu of every native text field of the app (also the fields without a secret) | iOS 17 and later show "AutoFill" in the edit menu of an empty text field. Under it (seen on iOS 26.5, in a build without this guard): "Contact", "Credit Card", "Passwords" and "Scan Text". React Native and SwiftUI have no setting for it. | `ios/Xaman/Libs/UI/TextInputAutoFillGuard`: the two text input classes of UIKit (`UITextField`, `UITextView`) get an edit menu method that removes the item. Every subclass has it: the text inputs of React Native, the SwiftUI fields of the Tangem SDK, a search field, the field of an alert |

- Android: `importantForAutofill: 'noExcludeDescendants'` and `autoComplete: 'off'` on every field keep it out of
  the autofill framework and of Credential Manager (both were there before this change).
- Both offers of iOS were in the app before the entitlement: a build without `webcredentials` shows the same
  "Passwords" key and the same "AutoFill" item. The guard is new.
- `src/components/General/__tests__/secretFieldGuard.test.tsx` has the list of every secret field and of every
  other text field of the app. It fails when a secret field loses the guard or when a new text field is in no
  list. `ios/XamanTests/TextInputAutoFillGuardTest.m` checks the edit menu.
- What the user loses with the edit-menu part, on every native text field of the app (label, address, memo, tag, search,
  amount): the menu way to put in a value from a contact card ("Contact": name, phone, mail, address), a saved
  credit card, a saved password, and text read by the camera ("Scan Text"). Paste, Select and the other items
  stay. The app has no field for a contact value, a card or a password; "Scan Text" for an r-address is the one
  that a user could miss (the app has its own QR scanner).
- A one-time code is what iOS can still offer on a secret field (that is what the content type is for): a code
  from a text message or a mail that just came in, or the verification code that the Passwords app holds for a
  login of `xaman.app`. It is not a secret of the user, and nothing is saved. See the run below; a real phone is
  still to check.
- The screens of the Tangem SDK where the user types the access code or passcode of a card are not React Native
  fields. They have their own guard (see "The Tangem code screens").
- The rule for the app's own screens is: no AutoFill at all. Not covered: a web view (xApps). The text fields of
  a web page are not UIKit text fields, and the page decides about its own forms.

What a run on a device showed (iOS 26.5 simulator, Settings → General → AutoFill & Passwords: "AutoFill
Passwords and Passkeys" on, "Suggest Strong Passwords" on, three passkeys for `xaman.app` in Passwords, the
association with `xaman.app` live; every field typed with the real keyboard, a second tap for the edit menu, the
keyboard closed, the screen left):

| Field | Before the guard (also in a build without the entitlement) | With the guard |
| --- | --- | --- |
| Family seed / private key | "Passwords" key above the keyboard; "AutoFill" in the edit menu | neither |
| Passphrase set-up, both fields | "Passwords" key; "AutoFill" in the edit menu | neither |
| Change passphrase: current, new, repeat | not run | neither |
| Passphrase question (the field of a sign request) | not run | neither |
| Mnemonic words | not run | neither |
| Passcode set-up and lock screen, secret numbers | the app's own number pad, no keyboard of the system | the same |
| Account label (no secret) | "AutoFill" in the edit menu | not there |
| After each screen | no "save password" question, no strong-password proposal | the same |

The edit-menu guard was first on the two React Native classes only; then "AutoFill" stayed on the SwiftUI fields
of the Tangem screens. With the guard on the UIKit classes (iOS 26.5 simulator): no "AutoFill" item on the Tangem
"Enter access code" and "Change access code" fields, on SwiftUI test fields (plain and secure), and on a React
Native field (the account address).

Not shown on a device: "Paste" in the edit menu of a guarded field (the clipboard of the simulator could not be
set from outside; the XCTest shows that the guard removes the AutoFill item and nothing else). Not run on a real
iPhone, and not on iOS below 26.5: iOS 17 and iOS 18 have the "AutoFill" item too, and the fleet has no simulator
for them, so the guard is not proven there (the class that SwiftUI puts behind a field can differ per iOS
version; `SwiftUITextFieldAutoFillTest` is the test to run on such a runtime).

A second run, for the one-time code (iOS 26.5 and iOS 27.2 simulator; in Passwords a login for `xaman.app` with
a verification code; the same settings):

| Field | What iOS offered |
| --- | --- |
| Family seed / private key; passphrase set-up, both fields; mnemonic words (focus, second tap, typed) | nothing: no key above the keyboard, no code, no menu item |
| Control (a test build only): a secure field without a content type | "Use Strong Password?" with "Fill Strong Password" |
| Control: a secure field with the content type `password`, a plain field with `username` | the "Passwords" key (iOS 27.2: not on the `username` field) |
| Control: a plain and a secure field with `oneTimeCode`, right after the saved login was filled in the fields above | nothing above the keyboard |

For the last row iOS had checked the association of the app with `xaman.app` (a passkey request before it), and
it filled the saved login without a question; before that check it asked "Use the password for “xaman.app” with
the app “Xaman”?". Not shown: a code from a text message or a mail (a simulator gets none), and a real iPhone,
where the bar above the keyboard can show more than the simulator did.

### The Tangem code screens

The access code and the passcode of a Tangem card are typed on screens of the Tangem SDK, not in React Native
fields. They have their own guard:

| Platform | Guard | Where |
| --- | --- | --- |
| iOS | The field of the SDK has the text content type `oneTimeCode` (one more modifier in the vendored source; the hash list has the new hash). | `vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/UI/Views/Common/FloatingTextField.swift`, `vendor/tangem/manifest.json` |
| Android | The app has its own copy of the two code-entry layouts of the SDK with `android:importantForAutofill="noExcludeDescendants"` on the root. A layout of the app takes the place of a library layout with the same name; the vendored archive is not changed. | `android/app/src/main/res/layout/pin_code_request_layout.xml`, `pin_code_change_layout.xml` |

Both guards are checked by `scripts/check-tangem-sdk.js`, which runs in the Gradle build, in `pod install` and in
the Tangem workflow (also when one of the two layouts changes): each copy must be the layout of the archive, to
the byte, plus that one attribute on the root (so every id and every view of the SDK is there: the SDK looks each
id up when it shows the screen); the archive must have no other layout with a text field and no variant of these
two in another folder, and it must be readable; the iOS field file must be there with
`.textContentType(.oneTimeCode)` as the first modifier of the field (the hash list alone would not see a new
snapshot without it); and no other file of the iOS SDK may make a text field.
`scripts/tests/tangem-recovery.test.cjs` has the failure cases.

A test build that shows these screens without a card gave (Android 16 emulator with the autofill service of
Google, no account; a Samsung SM-M215F with Android 12 and the autofill service of Google with an account; the
iOS simulators as named in the row):

| Screen | Without the guard | With the guard |
| --- | --- | --- |
| iOS "Enter access code", "Change access code" (both fields): shown, focus, second tap, typed, "Continue" | iOS 26.5 and 27.2 simulator: the "Passwords" key above the keyboard; "AutoFill" in the edit menu. No "save password" question after "Continue" | The "Passwords" key: gone on the iOS 26.5 and the 27.2 simulator; no question. The "AutoFill" item: gone on the iOS 26.5 simulator (the guard on the UIKit classes; one run). On iOS 27.2 the unit test with real SwiftUI fields covers it, not a look at the screen |
| Android access code dialog, change dialog | the fields are important for autofill, with the hint `passwordAuto`: they are in the view structure that a password manager gets | the fields are not important for autofill, as the app's own fields |
| Samsung (Android 12): the same two dialogs, a code typed in every field, the dialog closed | the system opens an autofill session for the fields (the service of Google gets them). It showed no offer to fill and no question to save in this run | no autofill session, no offer, no question |

Android 16 (seen on the emulator) still sends the autofill service a request when a password field gets the
focus, also for a field that is not important for autofill; by the same rule that is so for the app's own secret
fields. The view structure of that request has only the views that are important, so the service is not given
the field or its text. Android 12 (the Samsung) starts no session at all for such a field. Not shown: Android 14
and later with a password manager that has an account; the iOS screens on a real iPhone; a real card (the test
build shows the screens of the SDK without one, the code never goes to a card).

## Server files (not part of the app)

Without these two files `create` and `get` end with `DOMAIN_NOT_ASSOCIATED`. Both are live since 2026-12-02.

### iOS: `https://xaman.app/.well-known/apple-app-site-association`

The `webcredentials` part is what passkeys need. `applinks` is as it was.

```json
{
    "applinks": {
        "apps": [],
        "details": [{
            "appID": "LK5BBJNJZ6.com.xrpllabs.xumm",
            "paths": ["/detect/*", "/tx/*", "/pair/*", "/sign/*" ]
            }
         ]
    },
    "webcredentials": {
        "apps": ["LK5BBJNJZ6.com.xrpllabs.xumm"]
    }
}
```

- Serve it over HTTPS, status 200, no redirect, no sign-in. The same file is also at
  `https://xaman.app/apple-app-site-association`.
- iPhones do not read the file from `xaman.app`. They read Apple's copy:
  `https://app-site-association.cdn-apple.com/a/v1/xaman.app`. An iPhone reads it when the app is installed or
  updated, and now and then after that.
- Developer portal: no change. `webcredentials` is part of the Associated Domains capability, and the App ID has
  that capability for `applinks`. The provisioning profiles stay valid.

### Android: `https://xaman.app/.well-known/assetlinks.json`

The relation `delegate_permission/common.get_login_creds` is what passkeys need.

```json
[
  {
    "relation": [
      "delegate_permission/common.handle_all_urls",
      "delegate_permission/common.get_login_creds"
    ],
    "target": {
      "namespace": "android_app",
      "package_name": "com.xrpllabs.xumm",
      "sha256_cert_fingerprints": [
        "D1:62:97:A4:98:EC:8A:2B:88:F0:27:52:2F:C1:2F:4C:21:82:7B:C7:7A:F0:10:AD:3E:D7:A5:25:BC:EC:8A:1F",
        "87:C2:B2:19:0D:1C:83:E8:02:70:0F:C8:B1:7A:E7:E0:1E:FC:84:1C:B8:89:72:48:65:E4:86:01:70:86:FE:26"
      ]
    }
  }
]
```

- A fingerprint must be the one of the certificate that signed the installed app. Check an APK with
  `apksigner verify --print-certs <apk>`. The second fingerprint is the one of the release APKs that the store
  build puts on the network share (checked on build 581). The first one was in the file before; confirm in the Play
  Console (App integrity) that it is the certificate Google Play signs with.
- A build with another key (a debug build, an e2e test build) is not associated. Never add a debug key to the file.
- Serve it over HTTPS, status 200, `Content-Type: application/json`, no redirect.

## Tests

| Test | What it covers |
| --- | --- |
| `src/common/libs/__tests__/passkey.test.ts` | The JS wrapper with a mock of the native module: validation, which authenticator, extensions, error values, the raw error and the JS rules, results, no native look-up at import. With a software authenticator: the results can be verified by a server (P-256 signature, PRF passed through). |
| `ios/XamanTests/PasskeyTest.swift` | iOS: base64url, options, settings, which requests a call makes, what each OS version can do and the strict / lenient plan for the extensions, the security key request values, error mapping and the whole raw error, responses, the one-request state machine (answered once, cancel, time limit, a system that never answers, a late answer), the requests that end before the sheet. |
| `ios/XamanTests/TextInputAutoFillGuardTest.m` | iOS: the edit menu of every native text field has no "AutoFill" item: the UIKit classes, the React Native classes, a search field, a secure field, the field of an alert; a subclass has no edit menu method of its own; a view that is no text field is not touched. |
| `ios/XamanTests/SwiftUITextFieldAutoFillTest.swift` | iOS: a real SwiftUI `SecureField` and `TextField` on the screen (the Tangem code screens are SwiftUI). The `UITextField` that SwiftUI puts behind each uses the guarded edit menu method, not one of its own, and loses `UIMenuAutoFill`. Run on iOS 26.5 and 27.2. |
| `android/app/src/test/.../PasskeyErrorsTest.java`, `PasskeyRequestSlotTest.java` | Android (JVM, `./gradlew :app:testDebugUnitTest`): the error value for every Credential Manager exception type and message; the one-request state machine. |
| `src/components/General/__tests__/secretFieldGuard.test.tsx` | Render: the native field of each field component has the guard. Source scan: every text field element of the app, one JSX element at a time (also under another import name or the React Native namespace), must be in the list of secret fields or in the list of fields without a secret; a secret field has the guard as its last spread with no guarded prop after it; a new text field, a text field of another package, `require('react-native')` or a wrapper made from the React Native `TextInput` fails the test until the lists change on purpose. |
| `scripts/tests/tangem-recovery.test.cjs` (`node --test`), `android/.../__tests__/tangemCodeLayouts.test.ts` (Jest) | The checks of `scripts/check-tangem-sdk.js` for the Tangem code screens: a layout copy that loses an id, a view or the autofill attribute fails; a missing copy fails; the iOS code field without the content type fails, also with a manifest that matches. |
| `android/.../Passkey/__tests__/passkeyErrors.test.ts` | The same table in Jest (compiles and runs `PasskeyErrors.java`), and: Java and JS have the same error values. |

### What ran on a device

Release builds of this module, with calls made through a temporary test hook that is not in the repository.
The server files were live. The simulator build is associated with `xaman.app`; the Android test builds are
signed with a debug key, which is not in `assetlinks.json`.

Real passkey, iOS 26.5 simulator (enrolled Face ID, sheets driven by a script):

| Step | Result |
| --- | --- |
| `create` with `prf: {}` | A passkey for `xaman.app` in "Passwords"; `prf.enabled` true; origin `https://xaman.app` |
| `get` twice with the same PRF salt | Two assertions; `scripts/passkey-verify.js`: registration OK, both P-256 signatures valid with the sent challenges, the same PRF output; a wrong challenge fails |
| `create` with `excludeCredentials` of that passkey | `CREDENTIAL_EXCLUDED` (1006) |
| `get` for an unknown credential, immediately available only | `NO_CREDENTIAL` (1001 with a failure reason), in English and in Dutch |
| First request after an install | `DOMAIN_CHECK_PENDING`; the next one works |
| largeBlob (`support: 'required'`, write, read) | The passkey is made and used; no `largeBlob` in any result |

One request at a time:

| Device | Step | Result |
| --- | --- | --- |
| iOS 26.5 simulator | `create` (security key) and `get` with `timeoutMs: 6000` | the sheet closes, `TIMED_OUT` after 6.3 s. The raw values have `endedBy: 'module'` and the answer of iOS to the close (1001); the value stays `TIMED_OUT`, also for the `get` |
| iOS 26.5 simulator | `cancel()` with nothing open; a second request while a sheet is open; then `cancel()`; then `cancel()` again at once | `NOTHING_OPEN`; `IN_PROGRESS`; `ENDED`, and the first request ends with `CANCELLED`; `ENDED` again (the end is under way) |
| Android 16 emulator (API 36) | `create` (security key) and `get` with `timeoutMs: 6000`, screen not touched | the system replaces its sheet by "Request cancelled by Xaman" and goes back to the app; `TIMED_OUT` after about 7 s. The system gives no answer to the request after the cancel (system log: "Cancellation invoked from the client"), so the answer is the forced end of the module |
| Samsung SM-M215F (Android 12, Google Play services, Google account) | `get`: the sheet "Sign in another way" of Google Play services is open and not touched. `cancel()`, then `cancel({ force: true })`, then `cancel()` | `CANNOT_CLOSE`, and the sheet stays; `FORCED`, and the `get` ends at once with `CANCELLED` (raw values `endedBy: 'module'`); `NOTHING_OPEN`. The sheet was still on the screen; it was closed by hand after that, its late result reached nothing, and the app went on |
| Samsung SM-M215F | `get` with `timeoutMs: 6000` and `forceTimeout: true`, sheet not touched | `TIMED_OUT` after 6.1 s (`endedBy: 'module'`); the sheet stays until it is closed by hand |
| Samsung SM-M215F | `get` with `timeoutMs: 6000` only, sheet closed by hand after 11 s | the request stays open after the 6 s; its real result comes when the sheet is closed: `CANCELLED` (`TYPE_USER_CANCELED`) after 11.7 s |

On Android 16 the message "Request cancelled by Xaman" stays for about 4 seconds. A request that starts in that
time can end at once with an error of the system; start the next request after it.

Other calls:

| Device | `create` | `get` |
| --- | --- | --- |
| iOS 26.5 simulator, English and Dutch | platform: sheet "Save a passkey?"; security key: sheet "Set Up Security Key"; `any`: one sheet; closed by a tap or by `cancel()`: `CANCELLED`. Another domain than `xaman.app` (native call): `DOMAIN_NOT_ASSOCIATED`. Security key with `largeBlob.support: 'required'`: `LARGE_BLOB_NOT_SUPPORTED`, no sheet; with `'preferred'`: the sheet | sheet "Sign In"; closed: `CANCELLED` |
| Android 16 emulator (API 36, system Credential Manager, no account) | platform: `NOT_CONFIGURED` ("No create options available"); security key and `any`: system sheet "Create passkey on another device?", Back: `CANCELLED` | no passkey: `NO_CREDENTIAL`; else sheet "Sign in another way", Back: `CANCELLED` |
| Android 13 emulator (API 33, Google Play services 23.18) | every kind: `DOMAIN_NOT_ASSOCIATED` (`SecurityError`, before any sheet) | `NO_CREDENTIAL` |
| Samsung SM-M215F (Android 12, Google Play services 26.45, Google account), before the server files were live | `DOMAIN_NOT_ASSOCIATED` (`DataError` "RP ID cannot be validated") | no passkey: `NO_CREDENTIAL`; sheet closed: `CANCELLED` |

Not run on a device:

- A real passkey on a phone (iPhone, Android), and a real security key.
- A largeBlob that the provider stores; PRF of a security key; `skippedExtensions` in a real result (iOS 26.5 can do
  every extension of a platform passkey).
- Android 9 to 13: a late result that is a passkey (the user finishes the sheet after a forced end). The run on
  the Samsung had no passkey for the app, so the late result was a cancel; that a late result of any kind is
  dropped is in the JVM tests of the request slot.
- A reload of JS with a request open, on a device: the rule is in the unit tests of the request slot (both
  platforms); no device run made a reload under an open sheet. On iOS that includes: that the system sheet
  closes when the module asks for it at a reload.
- A system that never answers (iOS): the forced end is tested in the unit tests of the state machine; on the
  simulator the system always answered within the second.
- iOS 15 to 18 and Android 8 (no simulator or emulator image for them on the build Mac); the "no passkey" rule
  with a security key; what Google Password Manager does for a security key request and for largeBlob.

### A check with real phones

A unit test cannot make a real passkey. Do this once per platform, with a build that has this module and is signed
with a certificate of the server files, on a phone with a screen lock and a passkey provider (iCloud Keychain;
Google Password Manager).

1. Confirm the server files: both URLs above give the JSON above, and for iOS Apple's copy has `webcredentials`.
   Install or update the app after that.
2. `Passkey.isSupported()` is true. `Passkey.isPrfSupported()` is true on iOS 18 and later and on Android.
   `Passkey.isLargeBlobSupported()` is true on iOS 17 and later and on Android.
3. `Passkey.create(...)` with a new random 32-byte challenge, `extensions: { prf: {}, largeBlob: {} }`. Expect the
   system sheet, then a result. Save the result as `create.json`. Expect `clientExtensionResults.prf.enabled` true;
   note `clientExtensionResults.largeBlob.supported`.
4. `Passkey.get(...)` with a new challenge, `allowCredentials` with the id of step 3, and
   `extensions: { prf: { eval: { first: '<a fixed base64url salt>' } } }`. Save the result as `get1.json`.
5. Do step 4 again with a new challenge and the same salt. Save as `get2.json`.
6. Check the three results:

   ```bash
   node scripts/passkey-verify.js --registration create.json --assertion get1.json --assertion get2.json
   ```

   Expect `registration OK`, two lines `assertion OK ... P-256 signature valid`, and `PRF OK: 2 assertions gave the
   same output`. The origin in the output is `https://xaman.app` on iOS and `android:apk-key-hash:...` on Android.
7. largeBlob, when step 3 gave `supported: true`: `get` with `allowCredentials` of that one id and
   `largeBlob: { write: '<base64url of some bytes>' }` (expect `written: true`), then `get` with
   `largeBlob: { read: true }` (expect `blob` with the same bytes).
8. Error values: close the sheet (`CANCELLED`); `Passkey.cancel()` while the sheet is open (`CANCELLED`); `get` with
   `allowCredentials` of an unknown id and `preferImmediatelyAvailableCredentials: true` (`NO_CREDENTIAL`); `create`
   with `excludeCredentials` of the id of step 3 (`CREDENTIAL_EXCLUDED`, iOS 18 and later, Android).
9. Older OS: on an iOS 15 device or simulator `isSupported()` is false and `create` rejects with `NOT_SUPPORTED`;
   on iOS 16 or 17 a request with `extensions.prf` rejects with `PRF_NOT_SUPPORTED`; on iOS 16 a request with
   `extensions.largeBlob` rejects with `LARGE_BLOB_NOT_SUPPORTED`.
10. Delete the test passkey in the phone's password settings.

### A check with a real security key

With a FIDO2 key that has NFC or USB-C (and a PIN set on the key for `userVerification: 'required'`):

1. `Passkey.create(options, { authenticators: 'security-key' })`. Expect the system sheet that asks for the key;
   hold the key to the phone or plug it in. Save the result. Expect `authenticatorAttachment: 'cross-platform'`
   and, on iOS 17.5 and later, `response.transports` with `nfc` or `usb`.
2. `Passkey.get(options, { authenticators: 'security-key' })` with `allowCredentials` of that id. Save the result
   and check both with `scripts/passkey-verify.js` (the public key is in the attestation object as for a passkey;
   the script takes ES256 keys).
3. `Passkey.create(options, { authenticators: 'any' })`: expect one sheet that offers the phone and the security key.
4. iOS: start a Tangem card flow after the passkey sheet is closed, and the other way round: both work as before.
5. Android: note what the sheet offers for `'security-key'` (`authenticatorAttachment: 'cross-platform'`) and for
   `get`; it depends on the provider and the Android version.
