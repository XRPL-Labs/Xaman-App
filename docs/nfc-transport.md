# NFC transport

A native NFC transport for JS: command APDUs (ISO 7816-4, short and extended length) and NDEF, on iOS and
Android, with one JS API. Issue 586.

The module is **dormant**: no screen and no service of the app uses it; only its test page in the developer
panel does (issue 745), after the user opened that page. It is in the build so that a feature
can be written in JS later and can change with an OTA update. The Tangem flow of the app (the Tangem SDK and
its React Native module) does not use this module and is not changed.

| Part | File |
| --- | --- |
| JS API | `src/common/libs/nfcTransport.ts` |
| iOS | `ios/Xaman/Libs/Common/NFCTransport/` (`NFCTransportModule.m`, `NFCTransport.swift`, `NFCTransportCodec.swift`) |
| Android | `android/app/src/main/java/libs/nfc/` (`NFCTransportModule` = the Android side, `NFCTransportCore` = the session and its rules, plain Java) |
| Tests | `src/common/libs/__tests__/nfcTransport*.test.ts`, `ios/XamanTests/NFCTransportTest.swift`, `android/app/src/test/java/libs/nfc/` |

## What "dormant" means here

- Nothing in `src/` imports `nfcTransport.ts` (a jest test fails when a file does), with one exception: the test
  page of the developer panel (issue 745, `FeatureTests/NfcTransport/`). That page calls the transport only
  after the user opened it, and nothing of it runs when the app starts.
- The wrapper looks the native module up at the first call, not at import.
- iOS: the module (JS name `NFCTransportModule`) has no constants and `requiresMainQueueSetup` is `NO`, so
  React Native makes the module object when JS first asks for it. The Swift object that holds the session is
  made at the first call. The Objective-C class names are `XamanNFCTransportModule` and `XamanNFCTransport`:
  `NFC` is the class prefix of Core NFC, and a later class of the OS with the same name would be a duplicate.
- Android: `NFCTransportPackage` is a `BaseReactPackage` with `needsEagerInit = false`: React Native makes the
  module object when JS first asks for it, not when the app starts. The module has no `initialize()`. Its
  lifecycle listener and its look at the Tangem state (one time each 250 ms) exist only while a session is
  open.
- No new permission, entitlement or manifest entry. iOS: the list of application identifiers in `Info.plist`
  changes (see below).

## JS API

```ts
import NfcTransport, { NfcCardConnection, NfcTransportError, NfcTransportErrors } from '@common/libs/nfcTransport';
```

Binary values are **hex strings**. Input: upper or lower case, no separators; a `Uint8Array` or a number array
is accepted too. Output: upper case.

| Call | Result |
| --- | --- |
| `isSupported()` | `boolean`. False on a simulator / emulator, on a device without NFC, in a binary without the module. |
| `isEnabled()` | `boolean`. Android: NFC is switched on. iOS has no switch: the same as `isSupported()`. |
| `getStatus()` | `{ supported, enabled, sessionActive, sessionId, tagConnected, tagAvailable, tag, otherSession, otherSessionDetail }` |
| `startSession(options)` | `{ sessionId }` when the reader looks for tags. iOS shows the system sheet. |
| `waitForTag({ timeoutMs, restart })` | The connected tag, or the next tag (`NfcTagInfo`). See "Waiting for a tag". |
| `connect(options)` | `startSession` + `waitForTag`: `{ sessionId, tag }`. Ends the session when no tag comes. |
| `transceive(apdu)` | `{ response, data, sw1, sw2, sw }`. `response` = data + SW1 SW2. |
| `transceiveSync(apdu)` | The same, as a blocking call (see "Blocking exchange"). |
| `setMessage(text)` | iOS: the text of the system sheet. Android: no sheet, resolves `false`. |
| `restartPolling()` | Lets go of the tag and looks again. A tag that is still there is found again. Android: when reader mode does not start again, the call rejects and the session ends (`sessionEnded` with reason `failed` and the error). |
| `endSession({ errorMessage })` | Ends the session. iOS: with `errorMessage` the sheet closes with that text as an error. |
| `ndefRead()` | `{ status, capacity, records }` |
| `ndefWrite(records)` | Writes an NDEF message (it takes the place of the message on the tag). |
| `addListener(event, handler)` | Returns the function that removes the listener. |

`startSession` options:

| Option | Meaning | Default |
| --- | --- | --- |
| `message` | iOS: text of the system sheet. | the text of the OS |
| `poll` | `'iso14443'`, `'iso15693'`, `'iso18092'` (list). | `['iso14443']` |
| `ndef` | `true`: `ndefRead` / `ndefWrite` can be used in this session. | `false` |
| `timeoutMs` | Android: time limit of one exchange (100 to 600000). | 10000 |
| `syncTimeoutMs` | Time limit of the blocking call `transceiveSync` (100 to 10000). | 3000 |
| `platformSounds` | Android: system sound when a tag is found. | `false` |

`NfcTagInfo`: `type`, `uid`, `historicalBytes` (Type A), `applicationData` (Type B), `selectedAid` (iOS: the
identifier of the build's list that the tag selected). More facts per platform: Android `techs`, `atqa`,
`sak`, `maxTransceiveLength`, `extendedLengthSupported`; iOS `proprietaryApplicationDataCoding`.

`type` has one list of values on both platforms:

| `type` | iOS | Android |
| --- | --- | --- |
| `iso7816` | a tag that selected an application of the identifier list | a tag with ISO-DEP |
| `mifare` | a MIFARE tag, and an ISO 14443-4 Type A tag that selected no listed application. `family`: `ultralight`, `plus`, `desfire`, `unknown` | a MIFARE Classic or Ultralight tag without ISO-DEP. `family`: `classic`, `ultralight` |
| `iso15693` | an ISO 15693 tag | a tag with NfcV |
| `felica` | a FeliCa tag (not found by this build, see below) | a tag with NfcF |
| `unknown` | — | any other tag (for example NfcA only) |

The same card can have another `type` on the other platform: a Type A ISO-DEP card that is not in the
identifier list is `mifare` on iOS and `iso7816` on Android. `transceive` works for it on both.

NDEF record: `{ tnf, type, id, payload }`, the last three hex (no value and `null` are "empty"). `tnf` is the
NFC Forum type name format, 0 to 5: 0 (empty) has no type, id or payload; 5 (unknown) has no type; 6
("unchanged") is for a chunk and 7 is reserved, so they are not a record of their own. JS, iOS and Android
check a record with the same rules. Text and URI records are made in JS from these.

### Waiting for a tag

The native side connects to a tag only when exactly one is found, and does nothing else on its own.
`waitForTag` (and `connect`) does the rest in JS:

- A tag that is gone is not given again: a tag that was lost (an exchange gave `TAG_LOST`), and a connected
  tag that the OS reports as not available (`tagAvailable: false` in the status). The native side keeps
  that tag until polling starts again, so `waitForTag` calls `restartPolling()` and gives the next tag.
- After `multipleTags` and `tagConnectFailed` it calls `restartPolling()` (after 500 ms). With
  `restart: false` the caller does this.
- Android: it asks for the status one time each second. When the Tangem SDK took the reader, the native
  module ends the session at that status call and sends `sessionEnded` (reason `otherSession`); `waitForTag`
  rejects with `OTHER_SESSION_ACTIVE`.
- Without `timeoutMs` it waits until a tag comes or the session ends. iOS ends a session after 60 seconds;
  Android has no limit of its own: give `timeoutMs` / `tagTimeoutMs` there.

### Events

| Event | Payload | Note |
| --- | --- | --- |
| `tagFound` | `{ sessionId, tag }` | The tag is connected. |
| `tagLost` | `{ sessionId, error }` | Made by the JS wrapper when an exchange fails because the tag is gone. iOS and Android have no event for a tag that leaves the field. |
| `multipleTags` | `{ sessionId, count }` | iOS. Nothing is connected: call `restartPolling()`. |
| `tagConnectFailed` | `{ sessionId, error }` | Call `restartPolling()`. |
| `sessionEnded` | `{ sessionId, reason, error }` | `reason`: `ended` (endSession), `userCancelled`, `timeout` (iOS: 60 seconds), `systemBusy`, `background` (Android), `otherSession` (Android), `failed`. On both platforms the event of `endSession` is sent before `endSession` answers. Android: `endSession` answers after reader mode is off (or left to the Tangem SDK). |

Events come for a session that was started through the wrapper. Each event has the `sessionId` of its
session: the wrapper and `waitForTag` do not act on an event of another session (the end of an older session
can come late). Which tag to use, when to look again and what
text to show is for JS to decide: the native side connects to a tag only when exactly one is found, and does
nothing else on its own.

### Errors

Every failure is an `NfcTransportError` with a stable `code` (`NfcTransportErrors`), and with what the native
side knows:

```ts
error.code        // stable value, see the table
error.nativeCode  // the value the native module gave; NATIVE_ERROR = the stable value was made from the facts
error.native      // iOS: { platform, stage, domain, code, description, underlyingDomain?, underlyingCode? }
                  // Android: { platform, stage, exception, message, cause?, causeMessage? }
```

**The stable value for an OS error is made in JS** (`valueForFacts` in `nfcTransport.ts`), from the error
domain and code (iOS) or the exception class and the stage (Android). The native modules pass the facts and
do not interpret them, so that this mapping can change with an OTA update.

| Value | When |
| --- | --- |
| `NOT_SUPPORTED` | No NFC reader for the app (device, OS, binary). iOS `NFCError` 1, 2. |
| `NOT_ENABLED` | Android: NFC is switched off. iOS `NFCError` 6. |
| `INVALID_OPTIONS`, `INVALID_APDU`, `INVALID_NDEF` | The input is not valid. Nothing was started or sent. |
| `SESSION_ACTIVE` | This module has a session. |
| `OTHER_SESSION_ACTIVE` | The Tangem SDK has the NFC reader. |
| `NO_SESSION`, `NO_TAG` | No session / no connected tag. |
| `TAG_NOT_SUPPORTED` | The tag has no ISO 7816 commands (Android: no ISO-DEP; iOS: FeliCa, ISO 15693, MIFARE Ultralight), or no NDEF. |
| `TAG_LOST` | The tag left the field or the connection broke. iOS `NFCError` 100, 102, 104. Android `TagLostException`, `IOException` in an exchange, `SecurityException` (tag out of date). |
| `APDU_TOO_LONG` | Android: the command is longer than `maxTransceiveLength`. iOS `NFCError` 105. |
| `TIMEOUT` | No tag in time (`waitForTag`); a blocking exchange without answer in `syncTimeoutMs`; Android: an exchange that took as long as its time limit (`elapsedMs` ≥ 95 % of `timeoutMs` in the facts), reported by the OS with an exception or with an empty answer (see "After a time-out"). |
| `USER_CANCELLED`, `SESSION_TIMEOUT`, `SYSTEM_BUSY` | iOS `NFCError` 200, 201, 203. |
| `SESSION_ENDED` | The session ended (`NFCError` 103, 202; `waitForTag` when the session ends first). |
| `NDEF_NOT_AVAILABLE` | The session was not started with `ndef: true`, or the tag has no NDEF. |
| `NDEF_READ_ONLY`, `NDEF_TOO_LARGE` | iOS `NFCError` 400, 402; Android: checked before the write. |
| `FAILED` | Anything else: see `error.native`. Also: a start while the app is not in front (`nativeCode: NO_ACTIVITY`), and an answer of less than a status word inside the time limit (`responseLength` in the facts). |

### Blocking exchange

`transceiveSync` (and `NfcCardConnection.transmit`) is a blocking native call: the JS thread waits until the
tag answers. It exists because protocol code written for a PC/SC reader calls its transport without `await`.

The JS thread waits `syncTimeoutMs` at most: 3 seconds when not given, never more than 10 seconds (the native
modules cut a larger value). Then the call gives `TIMEOUT`. Android: the limit is for the wait for another
exchange that is going and the exchange together (the exchange gets the time that is left); the OS ends the
exchange, and it does not keep the limit to the millisecond (a Samsung with Android 12: 4.0 seconds for a
limit of 3 seconds, see "Limits of the OS"), so the JS thread can wait longer than `syncTimeoutMs`. iOS: the call
returns after the limit; Core NFC goes on with the exchange until it ends it. The long limit `timeoutMs` is
for `transceive` only.

It does not work with a remote JS debugger (no blocking native calls there). Code that can `await` uses
`transceive`.

### Differences between the platforms

The same call with the same input gives the same result on both platforms, with these exceptions:

| Case | iOS | Android |
| --- | --- | --- |
| An exchange without answer in time | `transceive`: Core NFC ends the exchange after about 5 seconds with `NFCError` 102: `TAG_LOST`. `transceiveSync`: `TIMEOUT` after `syncTimeoutMs` | `TIMEOUT` when the exchange took as long as its time limit, else `TAG_LOST`. A Samsung with Android 12 ends such an exchange about 75 ms after the limit, with an empty answer and no exception: `TIMEOUT` too. With a limit above about 5 seconds the same phone ends the exchange before the limit (see "Limits of the OS"): `FAILED` with `responseLength: 0`, or `TAG_LOST` |
| A MIFARE tag that is not Ultralight and has no ISO 7816 commands | The command is sent; Core NFC gives an error: `FAILED` (see `error.native`) | The tag has no ISO-DEP: `TAG_NOT_SUPPORTED` |
| `setMessage` | changes the sheet | resolves `false` |
| `poll: ['iso18092']` | `NOT_SUPPORTED` | polls for FeliCa |
| Session end by the OS | `userCancelled`, `timeout`, `systemBusy` | `background`, `otherSession` |
| Tag information | `selectedAid`, `family` | `techs`, `atqa`, `sak`, `maxTransceiveLength`, `extendedLengthSupported` |
| NDEF on a tag that can be formatted | not known to Core NFC | `status: readWrite`, no records; `ndefWrite` formats the tag |
| `tagAvailable` of `getStatus()` during an exchange | the state of the tag object | the last answer of the tag: the NFC service is not asked while an exchange is going |

## One NFC session at a time

The phone has one NFC reader. The rules:

| Situation | iOS | Android |
| --- | --- | --- |
| This module has a session, `startSession` again | `SESSION_ACTIVE` | `SESSION_ACTIVE` |
| The Tangem SDK has a session, `startSession` here | `OTHER_SESSION_ACTIVE`, nothing is started | `OTHER_SESSION_ACTIVE`, nothing is started |
| This module has a session, the Tangem flow starts | The OS allows one session. On an iPhone 12 the Tangem SDK tried its start for 5 seconds and then gave its own error 10006 (`nfcStuck`); the session of this module went on. | The reader mode of the Tangem module takes the place of the reader mode of this module (Android has one reader mode for each activity). This module looks at the Tangem state one time each 250 ms while its session is open, and at every call: it ends its session, `sessionEnded` with reason `otherSession`; a call fails with `OTHER_SESSION_ACTIVE`. |
| A session of this module ends while the Tangem SDK has the reader (`endSession`, app to the background, reload) | The session of this module is its own object: the Tangem session is not touched. | Reader mode is NOT switched off and the tag is NOT closed: they belong to the Tangem prompt now. Every path that ends a session comes to one place (`NFCTransportCore`, its pass on the native modules thread), which looks at the Tangem state first; the reason of `sessionEnded` is `otherSession`. |
| `startSession` here, and the Tangem flow starts before reader mode is on | not a case: the OS decides | The Tangem state is asked again on the native modules thread, directly before reader mode goes on: `OTHER_SESSION_ACTIVE`, reader mode is not touched. |
| `await endSession()` here, then the Tangem flow starts | The OS needs a moment after a session (see "Limits of the OS") | `endSession` answers after reader mode is off: the reader mode of the Tangem module comes after it and stays on. |

How the module knows about a Tangem session: the Tangem SDK and its React Native module have no API for it,
and they are not changed. The state is read from their stored properties:

- iOS: `RNTangemSdk.sdk` → `TangemSdk.cardSession` → `CardSession.state` (`active`), with Swift `Mirror`.
- Android: the field `sessionStarted` of `RNTangemSdkModule` (true from its `startSession` to its
  `stopSession`), with Java reflection. The R8 rules of the app keep the names of `com.tangem` classes.

When a property is not found (an SDK update that renames it), the answer is `unknown`: the module does not
refuse, and the OS decides. `getStatus()` gives `otherSession` (`none`, `tangem`, `unknown`) and
`otherSessionDetail` (where the answer comes from; for `unknown`: what could not be read). With `unknown`
the end of a session on Android switches reader mode off, as it must when there is no Tangem session.

The look is a look-up of the module in a map and one field read (Android) or three property reads (iOS). On
Android it is done before every exchange; a JVM test measures it (less than 20 microseconds for one look).

Android, threads. React Native calls every asynchronous module method on one thread, the native modules
thread, one call after the other: the methods of this module, and `startSession` / `stopSession` of the
Tangem module. The Tangem module switches its reader mode on first and sets its flag after that, inside one
such call. So the rules are:

- Reader mode and the lifecycle listener change on the native modules thread only, in one method that makes
  them fit the session state of that moment (`NFCTransportCore.reconcile`). On that thread no start or stop
  of the Tangem module can come between the look at the Tangem state and the reader mode call that follows
  it. The Tangem SDK and its React Native module are not changed for this.
- A call from another thread (the UI thread when the app goes to the background, the JS thread of
  `transceiveSync`, the thread of the exchanges, the thread that brings a tag) changes the session state at
  once and leaves reader mode, the tag of the session and the `sessionEnded` event to the native modules
  thread.
- A start and an end that come close together cannot leave reader mode or the listener in the state of a
  session that is no more. A start switches reader mode off and then on (a card that stayed on the phone is
  found again). A `startSession` whose session was ended before reader mode was on, or while it went on,
  starts nothing and rejects with `NO_SESSION` (no event); a start while the app is not in front rejects
  with the native value `NO_ACTIVITY` (`error.nativeCode`; the stable `error.code` is `FAILED`).
- No call into the NFC service is made on the UI thread. `close()` of a tag runs on a thread of its own:
  the NFC service can make it wait for an exchange that is going. The native modules thread waits for that
  close for 250 ms at most (in the usual case the tag is closed before reader mode goes off and before
  `endSession` answers). `getStatus()` does not ask the tag while an exchange is going.
- Only the close is off the native modules thread. The reader mode calls (`enableReaderMode`,
  `disableReaderMode`) are made on it, and they can wait for an exchange too (see the limits below).

Limits. Measured on a Samsung with Android 12 (see "Check with a real card"): with short exchanges (140 to
190 ms) and with exchanges that got no answer for 5.3 to 6.1 seconds (a card at the edge of the field). The
plan of that check is issue 630:

- **A reader mode call during an exchange that gets no answer.** In the NFC service of Android (read in the
  source of Android 11 and 13: `setReaderMode` → `applyRouting` → `isTagPresent`) a reader mode call takes
  the lock of the tag, which a running exchange holds. So `endSession()`, `restartPolling()`, or the app
  that goes to the background, DURING an exchange with a card that does not answer, can wait until that
  exchange ends. For `endSession()` and `restartPolling()` the wait is on the native modules thread: every
  native module call of the app waits behind it (the UI thread does not). For the app that goes to the
  background the wait is on the UI thread, and it is not in the code of this module: Android itself
  switches reader mode off there (`NfcActivityManager.onActivityPaused` → `setReaderMode`, read in the
  source of Android 12), for every app that has reader mode on. What bounds the wait is the time limit of
  the exchange: `timeoutMs`, 10 seconds by default, 600 seconds at most (and the limit of the phone, when
  that is shorter). For JS that uses this module: keep `timeoutMs` short (the
  default or less), and do not give a long limit to a command that a card can leave without an answer.
  Measured on a Samsung with Android 12, exchanges of 140 to 190 ms: `endSession()` and
  `restartPolling()` answered only after the exchange ended (24 to 57 ms after it), at whatever moment
  they were called; `getStatus()` (3 to 7 ms) and a call to another native module (1 to 9 ms) did not wait.
  The same phone, exchanges that got no answer (they ended after 5.3 to 6.1 seconds; the call was made
  1.5 seconds after the start of the exchange; each case two times): `getStatus()` 6 to 10 ms and another
  native module 2 to 6 ms, so these do not wait. `endSession()` answered after 3.8 and 4.6 seconds,
  `restartPolling()` after 3.8 seconds: at the end of the exchange. Home: the launcher showed at once and
  there was no "app is not responding", but the UI thread of the app waited 3.8 and 4.2 seconds, until the
  exchange ended (`Choreographer: Skipped 225 frames` and `253 frames` in logcat); `sessionEnded` with
  reason `background` came then. This phone ends an exchange without answer after about 6 seconds at most,
  so the wait stayed below the 5 seconds of "app is not responding" here. A phone that keeps an exchange
  open for the full `timeoutMs` can pass it: a `timeoutMs` of a few seconds is the safe value.
- **A close that takes longer than 250 ms** (for the same reason: an exchange is going) is done after
  `endSession()` answered. When the Tangem flow starts directly after that answer, this late close can come
  during the Tangem session; on Android 8 to 12 a close of a tag object of an earlier discovery can reset
  the connection that the Tangem SDK has to the same card. Without an exchange that is going the close
  takes a few milliseconds and is done before the answer.

Limit: the Tangem module tells nobody about its session. A Tangem session that starts and stops between two
looks (250 ms) and between two calls of this module is not seen: the session of this module stays open
without a reader. `restartPolling()` (or `waitForTag({ restart: true })`) gives it the reader back. A real
Tangem flow shows its prompt for longer than that.

Android: a call into a tag can throw at any time. From Android 13 the OS throws a `SecurityException` for a
tag object of an earlier discovery, also from `isConnected()`. No such exception leaves the module: an
exchange gives a failure with the facts, and the status reports the tag as not there (the tag is released).

A feature that uses this module must not start the Tangem flow while its session is open, and must end its
session before it does.

## Limits of the OS

iOS (Core NFC):

- A session lives for 60 seconds at most, then `sessionEnded` with reason `timeout` (`NFCError` 201).
- With a tag connected and no exchange, the OS ends the session sooner: after about 23 seconds on an
  iPhone 12, with `NFCError` 202 (reason `failed`, value `SESSION_ENDED`). `restartPolling()` starts that
  time again.
- A card that is taken away: `transceive` gets `NFCError` 102 after about 5 seconds (`TAG_LOST`). The
  blocking call has given up before that, after `syncTimeoutMs`: `TIMEOUT`, and no `tagLost` event. In both
  cases the status has `tagAvailable: false`, and `waitForTag` looks again.
- The system sheet is on screen during the session. Its text is `message` / `setMessage`.
- After a session ends the OS needs a moment (the sheet closes) before the next one can start: a start too
  soon is reported as `NFCError` 203 (`SYSTEM_BUSY`) or 202 (`SESSION_ENDED`). Wait about 2 seconds and try
  again.
- The OS reports "the app ended the session" and "the user tapped Cancel" with the same code (200). The
  module keeps its own flag: `endSession` gives reason `ended`, Cancel gives `userCancelled`.
- A tag that answers ISO 7816 commands is given to the app only when it selects an application of the
  identifier list in `Info.plist` (see below). An ISO 14443-4 **Type A** card that selects none of them comes
  as type `mifare`: `transceive` works for it too (the command goes through the MIFARE path of Core NFC).
- Core NFC does not take the bytes of a command: the module gives it the parts (class, instruction, P1, P2,
  data, Le) and Core NFC writes the bytes that go to the tag. The data and the Le value are those of the
  command; the form can change (a command in extended form with data of 255 bytes or less and Le of 256 or
  less can go to the tag in the short form). The module makes the parts with its own parser and not with
  `NFCISO7816APDU(data:)`: that parser read a short command with data and Le = `00` as "expected length 0"
  on the iOS 26.5 simulator, where ISO 7816-4 says 256.
- FeliCa (`iso18092`) needs a list of system codes in `Info.plist`. The build has none: `startSession` with
  `iso18092` gives `NOT_SUPPORTED` on iOS.
- The simulator has no Core NFC reader: `isSupported()` is false, `startSession` gives `NOT_SUPPORTED`.
- `NFCReaderUsageDescription` in `Info.plist` says "Use NFC to read Tangem Cards". A feature for other cards
  needs another text, and that needs a store build.

Android:

- Reader mode works only while the activity is in front: when the app goes to the background the session ends
  (`sessionEnded`, reason `background`).
- No system sheet: the app must show its own UI.
- `endSession()`, `restartPolling()` or the app that goes to the background, during an exchange that gets no
  answer, can wait until that exchange ends (its `timeoutMs`); a close of the tag that takes longer than
  250 ms is done after `endSession()` answered. See "One NFC session at a time" (limits, with the times of a
  Samsung with Android 12) and issue 630. Keep `timeoutMs` short.
- The time limit of an exchange is kept by the OS and the NFC chip, not to the millisecond and not above the
  maximum of the phone. A Samsung with Android 12: limit 100 ms, end after about 175 ms; limit 3 seconds
  (blocking call, card taken away), end after 4.0 seconds; limit 10 seconds, end after 4.8 seconds (card
  taken away, `TagLostException`) and after 5.3 seconds (card at the edge of the field, empty answer, no
  exception) or 6.1 seconds (`TagLostException`). An exchange that the phone ends before `timeoutMs` is not
  a `TIMEOUT`: it is `TAG_LOST` (exception) or `FAILED` (empty answer: `responseLength: 0`, stage
  `transceive`, `elapsedMs` below `timeoutMs` in the facts). JS that uses this module handles that `FAILED`
  as "no answer", with the rules of "After a time-out" below.
- A card that is taken away: the exchange that was going gives `TAG_LOST` (blocking call: `TIMEOUT`) only
  when the phone ends it (4 to 5 seconds on the Samsung); the next exchange gives `TAG_LOST` at once. The
  status can have `tagConnected: true` and `tagAvailable: true` for a moment after that (measured 15 to 40
  ms after the failure, Android 12): the module keeps the tag until polling starts again and the OS has not
  seen the loss yet. `waitForTag` does not give that tag again.
- After a time-out. An exchange that gets no answer in `timeoutMs` ends with `TIMEOUT`; the tag stays
  connected and the session stays open. What a Samsung with Android 12 did with a limit close to the answer
  time of a command (limit 122 to 136 ms, answer after about 140 ms; 1440 exchanges): the answer came late
  (150 to 176 ms) and was given to its own command, and the exchange directly after it got no answer one
  time (`TIMEOUT`); the exchange after that was good. An answer was never given to another command than its
  own. For JS that uses this module:
  - Keep `timeoutMs` well above the answer time of the slowest command (the default is 10 seconds).
  - After a `TIMEOUT`, call `restartPolling()` and `waitForTag()` before a command that must not fail: the
    tag is connected again and the next exchange is a normal one.
  - A command that got a `TIMEOUT` can have run on the card or not: the module cannot know. Do not send a
    command that changes the card again without a look at the state of the card.
- NFC that is switched off during a session: the status gives `enabled: false`, the next exchange gives
  `TAG_LOST`, and there is no `sessionEnded` event; JS ends the session.
- One connection to a tag at a time: for an NDEF call the module closes the ISO-DEP connection and opens it
  again after the call. A card can lose its selected application by this. The tag stays "available"
  (`tagAvailable: true`), as on iOS.
- Without `ndef: true` the OS does not look for NDEF on a tag (`FLAG_READER_SKIP_NDEF_CHECK`): no command goes
  to the card before the app gets it. With `ndef: true` the OS sends its NDEF commands first.
- A command longer than `maxTransceiveLength` of the phone cannot be sent (`APDU_TOO_LONG`). Responses longer
  than 256 bytes do not need extended length support of the phone.
- The emulator has no NFC: `isSupported()` is false.

## iOS: the list of application identifiers

`com.apple.developer.nfc.readersession.iso7816.select-identifiers` in `ios/Xaman/Info.plist` is fixed in the
build. Core NFC sends a SELECT for the identifiers when it finds an ISO 7816 tag, and gives the tag to the app
with the identifier that the tag selected. An identifier that is not in the list cannot be added with an OTA
update.

What Apple documents, and what developers report:

- Core NFC sends the SELECT commands in the order of the list and stops at the first one that the tag
  accepts. That identifier is `selectedAid` of the tag.
- The app can send a SELECT for another identifier of the list after that (`transceive`). A SELECT for an
  identifier that is not in the list can be refused by the OS (`NFCError` 2).
- Core NFC sends the bytes of the list as they are. If a shorter value (a prefix) selects an application is
  for the card to decide. An Apple engineer wrote that the identifiers must match exactly; shipped apps list
  prefixes (Yubico Authenticator: `A000000308`).
- Payment identifiers are not supported, and identifiers "of restricted nature (payment, identification)"
  need the approval of Apple. No list of them is published.
- No maximum number of identifiers is documented.

The list of this change. The first two are the list of before, in the same order: a Tangem card selects the
first identifier as before, so the Tangem flow sees the same tag. An XCTest fails when they move.

| # | Identifier | Application | Why |
| --- | --- | --- | --- |
| 1 | `A000000812010208` | Tangem | The Tangem SDK needs it. First, as before. |
| 2 | `D2760000850101` | NFC Forum NDEF (Type 4 tag) | Was in the list. NDEF on ISO 7816 tags. |
| 3 | `A0000006472F0001` | FIDO (CTAP over NFC) | Hardware security keys from JS (the passkey work names them). Source: CTAP 2.1, 11.3.3. |
| 4 | `A000000308` | PIV (NIST SP 800-73), prefix | Security keys with P-256 / Ed25519 keys; Ed25519 is an XRPL curve. The value Yubico's iOS app lists. |
| 5 | `D27600012401` | OpenPGP card, prefix | Security keys with secp256k1 and Ed25519 keys (both XRPL curves), open specification. Listed by the iOS app Pass. |
| 6 | `A00000080400010101` | Keycard | Open source secp256k1 wallet card (BIP 32). The value of the Status iOS app. |
| 7 | `5361746F43686970` | Satochip | Open source secp256k1 wallet card. The value of the Satochip iOS apps. |
| 8 | `F0436F696E6B697465434152447631` | Coinkite TAPSIGNER / SATSCARD | Open protocol; TAPSIGNER signs a hash with a secp256k1 key. The value of Coinkite's protocol document. |

No feature uses 3 to 8 today. They are in the list because a card that is not in the list cannot be made
usable with an OTA update. Each of 3 to 7 is in the `Info.plist` of an app in the App Store. For 8 no iOS
app `Info.plist` with the value was found: that the OS accepts it is not checked.

The cost of a longer list:

- A card that selects none of the identifiers gets one failed SELECT more for each identifier. A Tangem card
  selects the first identifier: no change.
- During a Tangem scan, a card of 3 to 8 is now given to the Tangem SDK as an ISO 7816 tag (as an NDEF Type 4
  tag is today), where before it came as a MIFARE tag or not at all. The SDK reads it and reports that it is
  not a Tangem card. Not checked with real cards.

Not in the list, for the owner to decide:

| Identifier | Application | Why not |
| --- | --- | --- |
| an own identifier, for example `F058414D414E0101` | A future card applet of the app | A proprietary identifier (first digit `F`) needs no registration, but the value must be chosen one time and then kept. |
| `A0000002471001` | ICAO passport (eMRTD) | An identification document: Apple may see it as restricted. Only with a real KYC plan. |
| `415243554C5553010157` | Arculus | Not documented by the vendor, protocol not open. |
| payment identifiers | EMV | Not supported by Core NFC. |

## The Tangem NFC CLI utility on top of this transport

`https://github.com/WietseWind/Tangem-NFC-CLI-Utility` talks to Tangem cards through a USB reader. Its
transport is `src/pcsc.ts` (`CardConnection`: `transmit(apdu)`, `present()`, `uid()`, `disconnect()`); its
protocol code (`session.ts`, `tlv.ts`, `crypto.ts`, `card.ts`, `constants.ts`) calls `conn.transmit(apdu)`
without `await` and gets the full response with the status word.

`NfcCardConnection` has that form:

```ts
const conn = await NfcCardConnection.open({ message: 'Hold your card near the phone' });
const session = new Session(conn, { encryption: 'auto' });   // the Session class of the utility, not changed
session.uid = conn.uid();
const response = await session.send(INS.READ, [[TAG.PIN, session.accessCodeHash], [TAG.INTERACTION_MODE, u8(1)]]);
conn.disconnect();
```

`src/common/libs/__tests__/nfcTransport.tangem.test.ts` proves it: the five protocol files of the utility are
in `tests/fixtures/tangem-nfc-cli` without any change (the test compares their SHA-256), and they run on top
of `NfcCardConnection` with a mock of the native module and a simulated card behind it: READ with plain, fast
and strong encryption, the step from plain to fast to strong, the security delay, a response above 256
bytes, a command with extended length, a card that goes away in the middle of a command.

What a port to the app still needs (not in this change):

- `node:crypto` (AES-256-CBC, PBKDF2, SHA-256, random bytes) and `@noble/curves` 2 for the app's JS engine,
  and `Bun.sleep`.
- A `Buffer` whose `subarray` gives a `Buffer`, as in Node. The `buffer` package of the app (4.9) gives a
  plain `Uint8Array` there, and the protocol files then fail (`readUInt16BE is not a function`,
  `"list" argument must be an Array of Buffers`).

The check on a phone (below) did this with a temporary hook: shims for the two packages and a changed
`Buffer.prototype.subarray`, the five protocol files without change.

## Tests

| Test | What it covers | How to run |
| --- | --- | --- |
| jest `nfcTransport.test.ts` | The wrapper: options, APDU structure, error mapping, events, NDEF, `NfcCardConnection`, dormant | `npx jest src/common/libs/__tests__/nfcTransport` |
| jest `nfcTransport.tangem.test.ts` | The protocol code of the Tangem CLI utility on top of the transport | the same |
| XCTest `NFCTransportTest` | iOS: hex, APDU structure (and that Core NFC accepts the same commands), NDEF records, error facts, the Core NFC codes the JS mapping uses, the Tangem state look (also on the real `RNTangemSdk` object), the module on a device without a reader | `xcodebuild test … -only-testing:XamanTests/NFCTransportTest` |
| JVM `libs.nfc.*` | Android: the session code itself (`NFCTransportCore`) with a fake host: start and end in every order and on two real threads at the same time, reader mode on the native modules thread only, every Tangem case with the real order of the Tangem module (reader mode on, then its flag; calls from other threads at the point between the two), the answer of `endSession` after reader mode is off, a tag that throws at every call (the Android 13 case), a session that ends while a tag connects, the exchange and its time limits, no call into the tag on the UI thread or during an exchange, polling (also when reader mode does not come back), the order of an NDEF call. Also hex, APDU structure, NDEF record rules, tag types, error facts, the Tangem state look (and the field of the real `RNTangemSdkModule` class). Not covered: `NFCTransportModule`, the adapter to the Android classes (NFC service, activity, React Native types); it needs a phone. | `cd android && ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'` |

The APDU test vectors are the same in the three languages.

## Check with a real card

Tracked in issue 605. A simulator and an emulator have no NFC reader.

### Done: iPhone 12, iOS 27.2.1, 2026-12-02

A development-signed Release build of commit `ba870ad27` with a temporary hook (not in the repository), a
Tangem card (firmware 3.06) and the protocol files of the Tangem NFC CLI utility without change. Only READ
and OPEN_SESSION went to the card.

| Check | Result |
| --- | --- |
| `getStatus` | `supported` and `enabled` true; Tangem state `none` |
| Session, tag found | `type: iso7816`, `selectedAid: A000000812010208` |
| READ, no encryption | status word 9000, card data parsed (card ID with a valid check digit, firmware, settings) |
| READ, fast encryption | the same card data |
| READ, strong encryption | the same card data |
| A response above 256 bytes | 375 bytes, complete |
| Time of one blocking READ | 40 to 60 ms (OPEN_SESSION: 15 ms fast, 110 ms strong) |
| NDEF read (of the Tangem card) | `readOnly`, capacity 801, one record (`tnf` 4, type `android.com:pkg`) |
| Cancel on the sheet | `sessionEnded`, reason `userCancelled` (`NFCError` 200) |
| A start directly after that end | started (0.5 s), no `SYSTEM_BUSY` |
| `endSession` | reason `ended` |
| 60 seconds without a tag | reason `timeout` (`NFCError` 201) after 63 s |
| A connected tag, no exchange | the OS ended the session after 23 s (`NFCError` 202) |
| Card taken away, `transceive` | `NFCError` 102 after 5.0 s; status `tagAvailable: false`; `waitForTag` found the card again after 3.9 s and the READ worked |
| Card taken away, `transceiveSync` | `TIMEOUT` after 3.0 s (`syncTimeoutMs`); status `tagAvailable: false`; `waitForTag` found the card again and the READ worked |
| Tangem scan open, then `startSession` here | `OTHER_SESSION_ACTIVE`; the status gave `otherSession: tangem` (`active`) during the scan and `none` (`inactive`) after it |
| Session of this module open, then a Tangem scan | the Tangem SDK gave its error 10006 ("NFC does not work properly") after 5 s; the session of this module went on with its tag; no crash |

Two faults were found and corrected with this check: `waitForTag` did not look again for a connected tag that
the OS reports as gone, and `NFCError` 102 was not `TAG_LOST`.

2026-12-03, the same phone, a development-signed Release build of commit `f4ff08cde` without a hook (the 8
application identifiers in `Info.plist`), the normal app: the import of a Tangem card and a transaction
signed with the Tangem card work as before (checked by the owner).

### Done: Samsung Galaxy M21, Android 12, 2026-12-06

Tracked in issue 616 (the full result with all values is there). A Release build of the release branch
(commit `6405823f4`; the time limit rows also with the correction of issue 616) with a temporary hook (not in
the repository) and a Tangem card (firmware 4.52r) that lay under the phone. Only READ and OPEN_SESSION went
to the card: the hook refused every other command before the module, on the JS wrapper and on the native
module object. The Tangem scan is the read-only "Identify card" scan of the app.

| Check | Result |
| --- | --- |
| `getStatus` | `supported`, `enabled` true; `lifecycle: RESUMED`; Tangem state `none`; 5 ms for one call |
| NFC switched off | `startSession` gives `NOT_ENABLED` |
| Session, tag found | `startSession` 20 to 70 ms, `tagFound` 46 to 68 ms later. `type: iso7816`, `techs: IsoDep,NfcA`, `atqa: 0400`, `sak: 32`, `maxTransceiveLength: 65279`, `extendedLengthSupported: true` |
| READ, no / fast / strong encryption | status word 9000 and the same card data each time; the data is what the Tangem SDK scan of the app gives for the card (card ID, firmware, batch, wallet count, access code state) |
| A response above 256 bytes | not done: this card answers a READ with 216 bytes |
| Time of one blocking READ | 50 to 59 ms (not blocking: 55 to 66 ms; OPEN_SESSION 24 to 27 ms fast, 139 to 147 ms strong) |
| `endSession` | reason `ended`, the event before the answer in 117 of 117 ends; 33 to 97 ms. A new session directly after it found the card that stayed: 10 of 10 |
| App to the background (Home) during a session | `sessionEnded`, reason `background`, 20 ms after the app state change; a new session starts after the return |
| `startSession` while the app is not in front | native value `NO_ACTIVITY` (`lifecycle: BEFORE_RESUME`), `code: FAILED` |
| An exchange over its time limit (limit 100 ms, a command that the card answers after 140 ms) | the OS throws nothing and gives an empty answer about 75 ms after the limit, every time. Before the correction of issue 616: `FAILED`. With it: `TIMEOUT`, facts `elapsedMs: 161`, `timeoutMs: 100`, `responseLength: 0`; the blocking call the same. The tag stays connected, the next READ works |
| A limit close to the answer time (122 to 136 ms) | the answer comes late and to its own command; the exchange directly after it gets `TIMEOUT` one time. 1440 exchanges: no answer was given to another command. See "After a time-out" |
| Tangem scan open, then `startSession` here | `OTHER_SESSION_ACTIVE` after 3 ms; the status gave `otherSession: tangem` during the scan and `none` after it |
| Session of this module with a connected card, then the Tangem scan, no call to this module | `sessionEnded`, reason `otherSession`, 261 ms after the Tangem session started; the Tangem scan found and read the card |
| The same, and `endSession()` here during the Tangem scan | reason `otherSession`, answer in 5 to 19 ms; the Tangem scan found the card, 4 of 4 |
| `waitForTag` is waiting when the Tangem scan starts | rejects with `OTHER_SESSION_ACTIVE` |
| `await endSession()`, then the Tangem scan directly after it | the scan found the card 10 of 10, and 10 of 10 directly after an exchange without answer |
| `restartPolling()` 20 times | `tagFound` 20 of 20, 36 to 66 ms after the answer of `restartPolling` (53 to 72 ms) |
| The Tangem scan of the app on this build | 33 of 33 scans found the card |
| During an exchange of 140 to 190 ms (issue 630, short case) | `getStatus()` 3 to 7 ms; another native module 1 to 9 ms; `endSession()` and `restartPolling()` answer 24 to 57 ms after the exchange ended. Home and the app switcher during exchanges without answer: no "app is not responding", `sessionEnded` with reason `background` after 6 to 47 ms |
| Sessions started and ended without pause while Home is pressed (10 runs, 184 starts) | the last start was refused with `NO_ACTIVITY` or ended normally; no session stayed open; the Tangem scan found the card after it |
| A session ends with the card still on the phone | the NFC service finds the card again after 57 ms and keeps a presence check; no activity starts, no pause of the app. After 60 seconds this phone stops its discovery for the tag that stays; a new session still finds the card. `NfcAdapter.ignore` is not needed on this phone. A person at the phone, 3 session ends: no sound, nothing on the screen |
| Card taken away during a READ loop, `transceive` (limit 10 s) | `TAG_LOST` after 4.8 s (`TagLostException`), `tagLost` event; the app went on; the next exchange `TAG_LOST` after 7 ms; `getStatus` and `isSupported` answered (status 15 to 40 ms after the failure: `tagConnected: true`, `tagAvailable: true`). Card held again: `waitForTag` gave it after 2.9 s (`tagFound`), READ 9000. No NDEF call was made (read-only rule of the check) |
| Card taken away, `transceiveSync` (limit 3 s) | `TIMEOUT` after 4.0 s (`TagLostException`, `elapsedMs: 3981`, `timeoutMs: 3000`); the next exchange `TAG_LOST` after 4 ms. Card held again: found after 2.0 s, READ 9000 |
| Card at the edge of the field, 90 s, limit 10 s | 292 exchanges, 284 good. 8 got no answer: 5 ended after 5.3 s with an empty answer (`FAILED`, `responseLength: 0`, `elapsedMs` 5259 to 5298), 3 after 6.1 s with `TagLostException` (`TAG_LOST`). None reached its limit, so none was `TIMEOUT` |
| During these 8 exchanges without answer (issue 630, long case; each case two times) | `getStatus()` 6 to 10 ms, another native module 2 to 6 ms. `endSession()` 3.8 and 4.6 s, `restartPolling()` 3.8 s two times: they answered when the exchange ended; `sessionEnded` (reason `ended`) came before the answer. Home: launcher at once, no "app is not responding", but the UI thread of the app waited 3.8 and 4.2 s (the reader mode switch-off of Android at the pause); then `sessionEnded` with reason `background`. After each case a new session found the card and READ worked |

One fault was found and corrected with this check (issue 616): the failure for an empty answer had no time
facts, so an exchange over its time limit was `FAILED` and not `TIMEOUT`.

Not corrected, written down as limits (see "One NFC session at a time" and "Limits of the OS"): the waits of
`endSession()`, `restartPolling()` and the pause of the app during an exchange without answer; the phone that
ends an exchange before a long `timeoutMs` (`FAILED` with an empty answer, not `TIMEOUT`); a blocking
exchange that the phone ended 1 second after `syncTimeoutMs`. The card position in the edge check was set by
hand and is not exact; the times are those of the exchanges that got no answer.

### Not done

- Android: a phone with Android 13 or later (a card that is taken away: the tag object throws there; the
  session code has JVM tests for it, the adapter does not; and the times of issue 630); a response above
  256 bytes; NDEF on a real tag; issue 630 with a card that stays silent for the full `timeoutMs` (10 and
  60 seconds: this Samsung ended each exchange after 6.1 seconds at most) and with the app switcher.
- iOS: the new application identifiers with real cards; a Type A card without a listed application
  (`mifare` path); NDEF write.

### Steps

**Rules for this check: READ only.** Only these commands go to the card: `OPEN_SESSION` (`FF`) and `READ`
(`F2`). No command that writes (no `CREATE_WALLET`, `PURGE_WALLET`, `SET_PIN`, `SIGN`, no personalize, no
back-up command), no key change, nothing after "back-up card ready". Use a card whose access code is known,
or a card with the default code, and do not try access codes.

A throwaway build with a temporary hook that is not in the repository; the owner is present and gives his OK
for the phone:

1. Build a Release app from the commit under test, with a temporary hook in `index.js` that imports the
   wrapper and runs the steps below from a hidden entry point. Install it as an update (never uninstall the
   app from the phone).
2. `getStatus()` → `supported: true`, `enabled: true`, `otherSession: 'none'`. On Android after one normal
   Tangem scan in the app: `otherSession` follows the Tangem session (`tangem` during, `none` after). A value
   `unknown` means the look at the Tangem state does not work in this build: write down
   `otherSessionDetail`, stop and report.
3. `NfcCardConnection.open({ message })`, hold the card: write down the tag info.
4. READ, no encryption, with the `Session` class of the utility. Compare card ID, firmware, settings with the
   card details that the app shows for the same card.
5. The same with `encryption: 'fast'` and `encryption: 'strong'`.
6. Write down the length of the READ response. When it is below 256 bytes on this card, read the wallet list
   (READ with interaction mode 3) to get a longer one.
7. Start a session and tap Cancel (iOS) / send the app to the background (Android): `sessionEnded` with
   `userCancelled` / `background`. Start again: the session starts.
8. Start a session, hold the card, take it away during a READ loop: `TAG_LOST`, `tagLost` event. Call
   `restartPolling()`, hold the card: READ works.
9. iOS: let a session run for 60 seconds: `sessionEnded` with `timeout`.
10. Start the Tangem scan of the app while a session of this module is open, and the other way round. Write
    down what each side reports. No crash on either side. Android: with the Tangem prompt open, call
    `endSession()` of this module, then hold the Tangem card: the Tangem scan must still find it.
11. Android: the times of `getStatus()`, `endSession()`, `restartPolling()` and Home during an exchange
    that gets no answer. A card that is taken away is not that case (Android reports it at once). The
    plan, how to make a card not answer, and the numbers for a pass and a fail are in issue 630. Expected
    from the code: `getStatus()` answers at once; `endSession()` and `restartPolling()` can wait for the
    reader mode call until the exchange ends; Home does not block the screen.
12. Android: `await endSession()` and directly after it the Tangem scan of the app, 10 times: the Tangem
    scan finds its card every time. End a session with the card on the phone and leave it there: write down
    what the OS does (a sound, a system sheet, an app that opens).
13. End: a normal Tangem scan and a sign with the app's own flow on the same build.

## Not proven

See "Not done" above and the pull request of issue 586 for the list at the time of the change.
