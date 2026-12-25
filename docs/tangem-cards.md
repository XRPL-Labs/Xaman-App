# Tangem cards: the right card

How the app makes sure that a card operation runs on the card it asked for, and what happens when the user holds
another card to the phone. Issue #564, app 5.5.0.

## The rule

**The app does not give the card id of the expected card to the session of the Tangem SDK.**

With a card id, the SDK handles another card itself: it shows its own "wrong card" text, keeps the NFC session
open, waits, and starts the NFC polling again. On some Android phones that restarted polling never finds the next
card: the prompt spins until the user closes it (issue #564). The app gets no event in that state.

Without a card id, another card **ends the session**. The app then shows its own alert ("Different card", with the
name of the card it asked for), and the user starts a new scan with the button they came from. A new scan is a new,
clean NFC session.

## How each operation knows the card

| Operation | Where | How the card is checked |
|---|---|---|
| Scan | add account, import, identify, back-up set-up | Nothing is asked of a specific card. The app checks the answer |
| Sign | vault overlay (every signature), import verify step, back-up (the original card signs) | The sign names the wallet key. A card without that wallet answers "wallet not found" (30008) and the session ends. The app also compares the card id in the answer (`TangemCard.sign`) |
| Create wallet | add account, back-up set-up (after a scan) | Native check, see below |
| Set access code, set passcode, reset codes | card security screen | Native check, see below |

### The native check (operations that write to the card)

A write cannot be checked afterwards, so the card id is checked before it. `patches/tangem-sdk-react-native+2.3.1.patch`
adds `ExpectedCard` (Kotlin and Swift): it wraps the operation of the SDK, the session starts without a card id, and
after the SDK read the card, `ExpectedCard` compares the card id. Another card ends the session with "wrong card
number" (50005) and nothing is sent to that card. The operation itself is the unchanged operation of the SDK.

On Android the same patch closes the sheet of the SDK when a session ends with one of these two errors, so the
alert of the app is not under it.

iOS `resetUserCodes` is the one operation that still gives the card id to the SDK: the SDK does not make the reset
command public. iOS does not have the problem of issue #564.

## Where the code is

| File | Part |
|---|---|
| `src/common/utils/tangemSession.ts` | `TangemCard` (every card operation goes through it), `TangemWrongCardError`, `isTangemWrongCard`, `stopTangemSessionLater` |
| `src/common/helpers/tangemWrongCard.ts` | `showTangemWrongCard(name)`: the alert |
| `src/common/helpers/tangemCardNotRead.ts` | `showTangemCardNotRead()`: the alert for a prompt that ended with no card read |
| `patches/tangem-sdk-react-native+2.3.1.patch` | `ExpectedCard`, sign without a card id, the sheet closes on Android, `TangemNfcSession` (the state of the NFC manager on Android) |
| `src/common/libs/tangemBackup/native.ts` | Back-up flow: another card at the sign is `wrongSource`, at the wallet creation `cardChanged` |

A new card operation: call it through `TangemCard`, and handle `isTangemWrongCard(error)` with
`showTangemWrongCard`. A test (`tangemSession.test.ts`) fails when a file calls the SDK directly.

### The stop of the session

On Android `RNTangemSdk.stopSession` turns the NFC reader off. The vault stops the session 10 seconds after a sign
(the prompt needs time to close). A plain timer would end the scan of a new try that starts inside those 10 seconds,
which is the normal thing to do after "Different card". `stopTangemSessionLater` drops the planned stop when a new
session starts.

### The NFC manager of the SDK on Android (issue #651)

`NfcManager` of the Tangem SDK has two calls. `onStart()` registers a broadcast receiver, turns the NFC reader on
and sets the listener of the reader. `onStop()` removes the receiver, ends the reader session, turns the reader
off and clears the listener, in that order; it stops at the first step that throws, and a second `onStop()` throws
"Receiver not registered". The module calls them from two threads: `startSession` / `stopSession` on the native
modules thread, the pause and resume of the activity on the UI thread. An exception in the pause stops the app.

The module did not know the state of the manager: it took "a session is started and the listener is set" as "the
receiver is registered". That is wrong in the middle of an `onStop()` on the other thread, and after an `onStop()`
that threw part way. A `stopSession` while the app was in the background threw too, so the session stayed
"started" and the reader came on at every resume with no card screen open.

`TangemNfcSession` (Kotlin, in the patch of the module) now keeps that state under one lock:

| Rule | How |
|---|---|
| `onStart()` / `onStop()` run at most once per state, never two at a time | `managerStarted`, changed only under the lock |
| A step of `onStop()` that throws does not leave a half state | After the call the receiver counts as gone; the steps that are left (reader session, reader mode, listener) are done one by one |
| An `onStart()` that throws is taken back | `onStop()` after it, so no receiver stays registered |
| No exception of the manager leaves a pause, resume or destroy | Caught and written to logcat (tag `RNTangemSdk`) |
| A step that throws is not lost | Once per step and app run the module sends the event `TangemNfcManagerFailure`; `tangemSession.ts` records one non-fatal error "Tangem NFC manager: <step>" with the class of the exception and the place in the code. No message text, no card data |
| The UI thread does not wait long for the lock | Under the lock on the native modules thread there is only `onStart()` / `onStop()`; the parts of the SDK (secure storage, view delegate) are made before the lock |
| `stopSession` in the background ends the session | The manager is stopped already; only the state changes. The next resume does not turn the reader on |
| A new activity | At a resume the manager must belong to the activity that is in front. If its activity is gone, or is another one, the old manager is stopped and a new one gets the started session |

The JavaScript API and its answers (`ALREADY_STARTED`, `ALREADY_STOPPED`, `NOT_INITIALIZED`) are the same. The
module keeps its field `sessionStarted`: the NFC transport module of the app reads it by name
(`docs/nfc-transport.md`). iOS has no such manager and is not changed.

JVM tests: `android/app/src/test/java/libs/tangem/TangemNfcSessionTest.java`
(`./gradlew :app:testDebugUnitTest --tests 'libs.tangem.*'`). They run the state class with a fake manager that
does what `NfcManager` 3.7.2 does, in every order of start / stop / pause / resume, with each step throwing and
from two threads, and they run the same cases on a copy of the logic before the fix, where they must fail.

### Every card prompt ends (Android, issue #659)

The reader of the Tangem SDK (`NfcReader.transceiveApdu`) answers a command with the answer of the card or with
"tag lost". For every other failure of Android it gives **no answer at all**: for example "Transceive failed", which
is what Android reports when a command got no answer and the card is still at the phone. The session of the SDK then
waited for ever: the sheet went back to "Ready to scan" with no time limit and no error text, and a card that came
again was not read. After "tag lost" the SDK waits for the card to come back, also with no time limit.

The module now puts its own reader between the SDK and the reader of the SDK (`TangemGuardedReader`, in the patch):

| Case | What happens now | Code for JavaScript |
|---|---|---|
| A command gets no answer and the phone does not say "tag lost" | The command fails with an error that is not "tag lost", so the session of the SDK ends | `90001` |
| A prompt is open and the card was not in contact for 60 seconds (`TangemPromptWatch`; the same time as an iOS card prompt) | The module closes the prompt as a close by the user and answers the operation itself | `90002` |
| The SDK asks the user for a code, or a command runs | The time does not count | |
| "Tag lost" | As before: the SDK waits for the card and sends the command again; the 60 seconds apply | |

For both codes the module closes the sheet of the SDK, and `TangemCard` (`tangemSession.ts`) turns them into one error,
`TangemCardNotReadError`. Every card flow shows the same alert for it (`showTangemCardNotRead`: "Card not read", with
what to do); the button that started the scan works again. A new card flow must handle `isTangemCardNotRead(error)`
(a test lists the screens).

JVM tests: `android/app/src/test/java/libs/tangem/TangemCardPromptTest.java`. iOS is not changed: the system ends a
card prompt there.

## How to test

### Unit tests

```bash
npx jest --forceExit src/common/utils/__tests__/tangemSession.test.ts src/common/libs/tangemBackup src/screens/Overlay/Vault/__tests__/tangemSigning.test.tsx src/screens/Account/Edit/ChangeTangemSecurity src/common/helpers/__tests__/tangemWrongCard.test.ts
```

The mock card (`src/common/utils/__tests__/helpers/mockTangemCard.ts`) answers like the SDK does without a card id:
a card without the asked wallet rejects with code 30008.

### With real cards (two cards, A and B, both in Xaman)

No simulator or emulator has NFC: these checks need a phone and cards. Do them on Android and on iOS.

| Step | Expected |
|---|---|
| Sign a request of A, hold A | Signed, as before |
| Sign a request of A, hold B | The prompt closes. Alert "Different card" with the name of A. Sign again, hold A: signed |
| The same, and sign again inside 10 seconds | The second scan sees the card |
| Back-up card removal of A (the screen of the issue), hold B | Alert "Different card". The button starts a new scan, hold A: it continues |
| Card security of A (Settings → account → card security), hold B | Alert "Different card", nothing changed on B. Save again, hold A: changed |
| Add account, new card: scan card A, then hold B for the wallet creation | Alert "Different card", no wallet on B |
| A card with an access code or passcode | The code is asked as before |

## Known limits

- A card that is the right card but lost its wallet also answers "wallet not found", and gets the "Different card"
  alert.
- A card with an access code: the SDK asks for the code of the card that is held to the phone before it can read
  it, also when it is the wrong card.
- On iOS the system NFC sheet shows the text of the SDK for a moment before it closes; the alert of the app comes
  after it.
- The Huawei nova 13 can read a card, but it can not get a signature from it: the phone stops waiting about 925 ms
  after a command and the card needs longer for a signature. The app can not move that limit (issue #662).
