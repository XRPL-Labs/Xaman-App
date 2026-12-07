# Bluetooth LE

A native Bluetooth Low Energy module for JS: state and permission, the central role (scan, connect, discover,
read, write, notifications, MTU) and the peripheral role (advertise, a GATT server, answers to reads and
writes, notifications), on iOS and Android, with one JS API. Issue 587.

The module is **dormant**: no screen and no service of the app uses it; only its test page in the developer
panel does (issue 745), after the user opened that page. It is in the build so that a feature
can be written in JS later and can change with an OTA update. The purpose that the owner gave for it, and the
only one that the permission texts name: the exchange of information, such as a wallet (contact) address,
with a device near the user, when the user starts it.

**Read "Security" before you use it.** The link is open: not authenticated and not encrypted by the module.

| Part | File |
| --- | --- |
| JS API | `src/common/libs/bluetoothLe.ts` |
| iOS | `ios/Xaman/Libs/Common/BluetoothLE/` (`BluetoothLeModule.m` = the React Native module, `BluetoothLe.swift` = the rules, `BluetoothLeDriver.swift` = Core Bluetooth, `BluetoothLeCodec.swift`) |
| Android | `android/app/src/main/java/libs/bluetoothle/` (`BluetoothLeModule` = the Android side, `BluetoothLeCore` = the rules, plain Java) |
| Tests | `src/common/libs/__tests__/bluetoothLe.test.ts`, `ios/XamanTests/BluetoothLeTest.swift`, `android/app/src/test/java/libs/bluetoothle/` |

## Security

The module gives JS a radio link and no more. What that link is NOT:

- **Not authenticated.** A scan result is not proof of who the other device is. Any device near can advertise
  the same service UUID and the same name.
- **Not encrypted by the module.** There is no pairing and no bonding: the module has no call for it, and the
  services of the module never ask for an encrypted link (iOS: the attribute permissions are "readable" and
  "writeable" only; Android: `PERMISSION_READ` / `PERMISSION_WRITE` only). So the module itself never makes the
  OS show a pairing question.
- **Open to every device near.** While a service is advertised, any device near can connect to it, read what JS
  answers and write to it. JS gets each request (`readRequest`, `writeRequest`) and decides the answer.
- **Public in the air.** The advertised service UUID, the name and the service data go out without protection:
  every device near can read them. Radio traffic of an open link can be read by a listener near.

The rules for JS that uses the module:

1. Never send a secret over this link: no seed, no private key, no passcode, no access token.
2. Authenticate the other side and protect what you exchange at the level of your own protocol (for example:
   signed data, and a short value that the user compares on both screens). Treat every byte that comes in as
   input of a stranger: check its length and its form.
3. Do not put an account address, a user name or the device name of the user in the advertised name or data by
   default. The name is for something short that says nothing about the person (for example a random code of
   this session that the other screen shows).
4. Send an address or other personal data only after the user started the exchange, and only to the peer of
   that exchange.

What the module does for privacy by itself:

- **No list of all devices near.** A scan needs 1 to 8 service UUIDs (the JS wrapper and both native sides
  refuse a scan without one), and JS gets only devices that advertise one of them. The module has no call for
  the devices that the phone knows or is connected to.
- Foreground only, and everything ends when the app goes to the background (see "One rule for the end").
- Errors hold no device name, no value and no device id (see "Errors").
- Android: the scan has the flag `neverForLocation`, and the app has no location permission.

### What a stranger near can read while a phone advertises

The advertisement of this module is connectable: that is how a central reaches the services. A connection to
the phone is a connection to ALL that the phone offers over Bluetooth LE, not only to the services of this
module, and the app cannot change that:

- Every phone has its own "Generic Access" service (`1800`) with the characteristic "Device Name" (`2A00`).
  It is of the operating system, and a device that is connected can read it without pairing. So while a phone
  advertises with this module, a device near can connect and read the name of the phone as the system gives
  it there (it can be the name that the user gave the phone, such as "Phone of Anna"), next to what the app
  offers.
- The same device can list the other GATT services that the phone has (the services of the system, and of
  other apps that have a GATT server).
- And it can read every characteristic of this module that JS answers (see above).

Measured (2026-12-04, with no pairing, by a phone with this module as the central, while the other phone
advertised with this module):

| Phone that advertises | "Device Name" (`2A00`) | What else a stranger can read |
| --- | --- | --- |
| iPhone 12, iOS 27.2.1 | `iPhone`: the general name, NOT the name that the user gave the phone | appearance `0040` (a phone); "Device Information" (`180A`): `Apple Inc.`, model `iPhone13,2`; battery level (`180F`); the current time (`1805`); the list of services: `1800`, `1801`, `180A`, `180F`, `1805`, four services of Apple, and the service of the module |
| Samsung Galaxy M21, Android 12 | `Galaxy M21`: the name of the phone in its settings. It is the model name as long as the user did not change it; a user who gave the phone a name ("Phone of Anna") gives that name | appearance `0000`; the list of services: `1800`, `1801`, and the service of the module. No "Device Information" |
| Pixel 5, Android 14 | `Pixel 5`: the name of the phone in its settings (the same rule) | appearance `0000`; the list of services: `1800`, `1801`, two services of Google (`FCF1`, `FEF3`), and the service of the module |

So: an iPhone does not give the name of its user. An Android phone gives the name that is in its settings,
which many users changed to their own name. An iPhone as the central does not see these services of another
phone (iOS hides `1800`, `1801` and `180A` from apps); an Android phone, a computer or a scanner tool sees
them.

The owner knows this and decided (2026-12-04): it comes with the use of the feature, and the user accepts it
by starting it. Two rules for every feature follow from it:

1. Advertise only on an action of the user, and for a short time: stop the advertisement when the exchange is
   done or the user leaves the screen. (The module helps: it ends everything when the app goes to the
   background.)
2. Offer nothing in a readable characteristic that must not be public.

The module itself never puts the name of the phone in the advertisement (see "The name in an advertisement"):
a device must connect to read it.

One limit to know: when JS, as a central, reads or writes a characteristic of a device that is NOT this module
and that device asks for an encrypted link, the OS can start its own pairing by itself (iOS shows its
question; Android can do the same). The module cannot stop that and does not ask for it; the call then ends
with `NOT_PERMITTED` or its result. Between two phones with this module it does not occur.

A jest test reads the native sources of the module and fails when a pairing or bonding call, an "encryption
required" attribute or a call for a device list comes in (`bluetoothLe.test.ts`, "security").

## What "dormant" means here

- Nothing in `src/` imports `bluetoothLe.ts` (a jest test fails when a file does), with one exception: the test
  page of the developer panel (issue 745, `FeatureTests/Bluetooth/`). That page calls the module only after
  the user opened it, and nothing of it runs when the app starts.
- The wrapper looks the native module up at the first call, not at import. A listener alone does not touch it.
  The listener for native events is added by the first call that can start something, and a start that the
  native gate refuses takes it away again (see "Events").
- iOS: the module (JS name `BluetoothLeModule`) has no constants and `requiresMainQueueSetup` is `NO`, so React
  Native makes the module object when JS first asks for it. The Swift object with the rules is made at the
  first method call. The two Core Bluetooth manager objects are made later still: at the first call that needs
  one, and only with the permission given (see "Permission").
- Android: `BluetoothLePackage` is a `BaseReactPackage` with `needsEagerInit = false`: React Native makes the
  module object when JS first asks for it, not when the app starts. The module has no `initialize()`. Its
  thread is made at the first call. Its two listeners (the activity goes out of sight; the Bluetooth switch)
  are made at the first call that uses the radio and go at the next full stop (`stopAll()`, the app to the
  background, a reload); they stay after "Bluetooth off" (see "One rule for the end"). A permission question
  has its own listener for the activity while it is open.
- No permission question at the start of the app or in any flow of the app: the question comes from
  `requestPermission()` only, and only the test page of the developer panel calls it, from a button.

New in the build, also while the module is dormant: the permission entries (see "Permissions and what the
stores show").

## JS API

```ts
import BluetoothLe, { BluetoothLeError, BluetoothLeErrors } from '@common/libs/bluetoothLe';
```

Binary values are **hex strings**. Input: upper or lower case, no separators; a `Uint8Array` or a number array
is accepted too. Output: upper case. One value is 512 bytes at most (the limit of the protocol).

UUIDs: 16 bit (`180D`), 32 bit or 128 bit in; the 128 bit form in upper case out
(`0000180D-0000-1000-8000-00805F9B34FB`), the same on both platforms.

A device id is a value of this phone for the other device (iOS: a UUID that iOS makes; Android: an address).
It is not the same on another phone, and it changes. Do not store it.

### State and permission

| Call | Result |
| --- | --- |
| `isSupported()` | `true` or `false`: is there Bluetooth LE for the app on this device. Never rejects, never shows a question, starts nothing. |
| `getState()` | `{ supported, unsupportedReason, permission, poweredOn, adapterState, canAdvertise, scanning, advertising, connections, services, internalErrors }`. Never shows a question. |
| `getPermissionStatus()` | `granted`, `denied`, `notDetermined`, `restricted` (iOS), `notSupported`. Never shows a question. |
| `requestPermission()` | `{ status, blocked }`. **The only call that can show the permission question of the OS.** |
| `stopAll()` | Ends everything of the module (see "One rule for the end"). |

- Not supported: see "A device without support" below.
- iOS: `poweredOn` is `null` until the user gave the permission. iOS tells an app nothing about the radio before
  that, and the object that could tell it is the object that shows the question.
- Android does not tell "never asked" from "refused for good". `permission` is `denied` when the user said no
  one time (the OS asks again at the next `requestPermission()`) and after every answer "no" while the app
  runs; else it is `notDetermined`, also after a restart of the app with a refusal for good.
- `requestPermission()` gives `blocked: true` when the OS does not ask again: iOS after any "no"; Android after
  the second "no", or when the answer came with no question on the screen (also after a restart of the app,
  and at each later request). Then only the settings of the phone can give the permission. How Android is
  read, because it has no API for it: Android starts its permission screen for every request, also when it
  answers "no" at once, so the module measures for how long another window had the focus between the request
  and the answer. On a Samsung M21 (Android 12): 0 and 24 ms with no question, 7.5 and 9.0 seconds with a
  question that the user answered. The line is 400 ms.
- `requestPermission()` asks only with the app in front and nothing of the OS over it. Else it rejects with
  `STOPPED` (`native.reason: 'background'`) and asks nothing: on iOS when the app is not in front; on Android
  also when another window has the focus, which is the case while another permission question is open.
- Without the permission every call that starts or uses something rejects with `PERMISSION_REQUIRED` (not
  asked yet) or `PERMISSION_DENIED`: `startScan`, `connect`, `discover`, `read`, `write`, `subscribe`,
  `unsubscribe`, `requestMtu`, `readRssi`, `addService`, `startAdvertising`, `respond`, `notify`. It starts
  nothing and shows nothing: no manager object on iOS (the object that makes iOS ask), no call to the
  Bluetooth stack on Android. That is one gate at the start of each call.
- **The calls that only stop something never reject for "nothing to stop".** `stopScan()`, `stopAdvertising()`,
  `removeAllServices()`, `disconnect()` and `stopAll()` resolve (`false` / nothing) when nothing is going, also
  without the permission and on a device without support: nothing can be going then, and they touch nothing
  (no manager, no call to the stack, no listener, no timer, no event). A clean-up needs no `catch` for it.
- `internalErrors`: for diagnosis. The number of exceptions that the native module caught inside itself since
  it was made (Android; iOS gives 0). Not 0 is a fault in the module; the call that it was in got `FAILED`.
- Android, the permission question always has an end. The module asks through the result registry of the
  activity (`androidx.activity`), not through the one permission listener that the activity of
  react-native-navigation keeps for the whole app: with that listener, two questions at the same time take
  each other's answer (seen on a Pixel 5: a camera question of React Native never got its answer). Android
  answers every request, also one that it cancelled; a cancelled request is not a refusal: the status stays
  `notDetermined` and `blocked` is false. A question that is open stays open when the module stops its work
  (`stopAll()`, Bluetooth off): its answer says what the user did. Only a reload, or the end of the activity,
  answers it early, with the status of that moment.
- Android, the limit of that: the activity still passes EVERY permission answer to its one listener, also the
  answer for the Bluetooth question, and not every listener looks at the request number (the WebView of an
  xApp does not). So a listener of another part of the app can take the Bluetooth answer for its own. The
  module keeps away from the case that it can see: it does not ask while another question is open (see
  above). The other order is not in its hands: when another part of the app asks WHILE the Bluetooth question
  is open, that part can get a wrong answer. The Bluetooth answer still comes. **Rule for a feature: never
  call `requestPermission()` at a moment when another permission question can be open or can come** (a camera
  or microphone question of an xApp page, the notification question).

#### A device without support

| `unsupportedReason` | When |
| --- | --- |
| `osVersion` | Android 11 and lower (Android 8 to 11, API 26 to 30). See "Android 11 and lower". |
| `noHardware` | The device has no Bluetooth LE radio (Android: no `android.hardware.bluetooth_le` feature or no adapter; iOS: the manager of the OS reports "unsupported"). |
| `simulator` | An iOS simulator. (An Android emulator reports what its system image has; that was not checked.) |
| `noModule` | The app binary has no native module: an older binary that got newer JS with an OTA update. |

On such a device:

- `isSupported()` resolves `false`. `getState()` gives `supported: false` with `unsupportedReason`,
  `permission: 'notSupported'` and `adapterState: 'unsupported'`. `getPermissionStatus()` gives `notSupported`,
  and `requestPermission()` gives `{ status: 'notSupported', blocked: true }` without a question.
- **Every call that starts or uses something rejects with `NOT_SUPPORTED`, and `error.native.reason` has the
  same reason.** It starts nothing: no call to the Bluetooth stack, no listener, no question. The five stop
  calls resolve ("nothing was going"), as they do everywhere.
- How a feature must use it: call `isSupported()` before it shows its entry point (a button, a menu row). When
  it is false, do not show the entry point. Do not show an error for it: for the user the feature is not
  there. `isSupported()` does not change while the app runs, so one call at the start of the feature is
  enough.
- `isSupported() === true` does not say that Bluetooth is on or that the user gave the permission: `getState()`
  tells that.
- iOS learns `noHardware` only from a manager of the OS, and a manager is made only with the permission. So on
  an iOS device without a radio `isSupported()` is true until the first call that needs the radio; that call
  rejects with `NOT_SUPPORTED` / `noHardware` and from then on everything says "not supported". Every iPhone
  and iPad that can run this app has the radio: this is for completeness.

### Central role

| Call | Result |
| --- | --- |
| `startScan({ serviceUuids, allowDuplicates, timeoutMs })` | `{ scanId }`. Devices come with the `scanResult` event. |
| `stopScan()` | `true` when a scan was going. |
| `connect(deviceId, { timeoutMs })` | `{ deviceId, mtu }` |
| `discover(deviceId, { serviceUuids })` | The services with their characteristics and properties. |
| `read(ref)` | The value (hex). `ref` = `{ deviceId, service, characteristic }`. |
| `write(ref, value, { withResponse })` | Resolves when the peer confirmed (with response), or when the OS took the value (without). |
| `subscribe(ref)` / `unsubscribe(ref)` | Notifications or indications come with the `valueChanged` event. |
| `requestMtu(deviceId, mtu)` | The MTU of the connection. Android asks the peer; iOS gives the value it has. |
| `readRssi(deviceId)` | Signal strength of the connection, dBm. |
| `disconnect(deviceId)` | `true` when there was a connection. |

- `serviceUuids` of a scan is required (1 to 8): the app does not look at all devices near the user.
- A scan stops after `timeoutMs` (1 to 300 seconds, 30 when not given). Without `allowDuplicates` a device
  comes one time, and again only when its data changed (the name of a phone comes with the second packet).
  With `allowDuplicates` it comes again also with the same data (signal strength over time).
- **The events of a scan have limits**, for both settings: the first 2 events of a device come at once (the
  advertisement, then its scan response); after that one device gives at most one event each 250 ms, with the
  data of that moment, also when it changes its data with every packet. All devices together give 200 events
  in a second at most. One scan gives events for 256 devices at most: a device above that number gives none
  (one sender can use a new address for each packet).
- **`scanFull`**: the scan reached its 256 devices. The event comes one time for a scan. From then on a device
  that starts to advertise gives NO event in this scan: stop the scan and start a new one (each scan starts
  with an empty list). This is the limit of the defence: a sender near that uses many addresses can fill the
  list of each scan again, and the module cannot tell its addresses from real devices. A feature must not
  wait for ever on one scan: give the user a way to try again, and take `scanFull` as "something near is not
  normal".
- `connect` takes only a `deviceId` of a scan result of this module, of the LAST scan (each `startScan` starts
  with an empty list; an end of the module empties it too, see "One rule for the end"); every other value
  gives `NOT_FOUND`. So: connect with the ids of the scan of now. A device of a scan before the last one that
  JS did not connect to is not known any more until the new scan finds it again. JS cannot make a connection to an address of its
  choice. It has a time limit (1 to 60 seconds, 15 when not given). `discover` must come before `read`, `write`
  and `subscribe`: a characteristic that was not discovered gives `NOT_FOUND`.
- The calls for one connection run one after the other, in the order of the calls. Each has a time limit: 10
  seconds, and 30 seconds for a call that can be many packets (every `read`, and a `write` with response of
  more than one packet), so that a long value on a slow link is not cut. **A call that gets no answer of the
  OS in that time ends the connection**: the call rejects with `TIMEOUT`, the calls that waited behind it
  reject with `DISCONNECTED` (`native.reason: 'timeout'`), and `connectionState` comes with `disconnected` /
  `timeout`. The reason: the OS does not say for which call an answer is, so an answer that comes late would
  be taken as the answer to the next call of that kind, and every answer after it would be one behind.
  Connect again when you need the device. (iOS: the event comes when iOS reported the end of the link, 2
  seconds at most, and a `connect` to that device before it gets `BUSY`: the report of iOS has no mark of
  which connection it is for. The same `BUSY`, for 2 seconds at most, after a connect that the module gave
  up: its time limit, or `disconnect()` during the connect.)
- A peer with two characteristics of the same UUID in one service: the module uses the first one. (A service
  of this module with the same characteristic UUID two times is refused: `INVALID_OPTIONS`.)
- `write` with response: a value longer than one packet goes as a long write (the OS does it), 512 bytes at
  most. Without response: one packet, `mtu - 3` bytes at most (`VALUE_TOO_LONG` with `native.maxLength`).
- A message longer than 512 bytes: JS cuts it into parts.

### Peripheral role

| Call | Result |
| --- | --- |
| `addService({ uuid, characteristics: [{ uuid, properties, value? }] })` | Adds a service to the GATT server of the phone. |
| `removeAllServices()` | Takes the services of the module out. |
| `startAdvertising({ serviceUuid, localName, holdNewConnectionsMs })` | Advertises, connectable, until `stopAdvertising()` or the end. |
| `stopAdvertising()` | `true` when an advertisement was going. |
| `respond(requestId, { status, value })` | The answer to a `readRequest` or a `writeRequest`. |
| `notify({ service, characteristic }, value, { centralId })` | `{ sent }`: the number of centrals it went to. |

- `holdNewConnectionsMs` (Android only, default 0 = off, 10 000 at most; iOS does not need it and ignores it).
  Android 14 ends a link 1.0 second after it was made when the central made no request yet (see "Differences
  between the platforms"). With this option the module takes hold of every new link at once, for this time at
  most, while the advertisement is on. A link that makes a request in that time is a central as always and
  keeps its hold; a link that makes none loses the hold at the end of the time, or before it with
  `stopAdvertising()`, `removeAllServices()`, `stopAll()` and every other end (the app to the background,
  Bluetooth off). A hold is one GATT client object of the app on that link; nothing is sent on it. JS gets no
  event for a link before its first request, with or without the option. **After the time:** when the module
  lets go of the hold and no other app uses the link, Android ends the link about 1 second later (measured on
  Android 14 and on Android 12; Android 12 without the option kept such a link). So give the option a time
  that is longer than the longest wait of the central before its first request. A link that comes again
  while the advertisement is on gets a new hold. **The cost:** before the first request the module
  cannot tell a central of the app from another Bluetooth LE link of the phone (the watch of the user that
  connects in that moment, a stranger near), so each of them is held for that time (8 at the same time at
  most). A stranger with 8 addresses can use all 8 places: a real central that comes then is as without the
  option until a place is free. Without the option such a link gets nothing. Use it only for an advertisement that the user started
  for an exchange, and stop the advertisement when the exchange is done. Off, the module does what it did
  before the option was there: no code of it runs.
- `properties`: `read`, `write`, `writeWithoutResponse`, `notify`, `indicate`. A characteristic with `value`
  has a fixed value: the native side answers its reads, JS gets no `readRequest`.
- A read of another characteristic comes as `readRequest`. JS answers with the WHOLE value; the native side
  cuts it for the offset of the request and uses the same value for the next parts of a long read, so one read
  of a central is one request for JS. That value is kept for 5 seconds, for that central and that
  characteristic (64 values at most; when the list is full the oldest one goes). In those 5 seconds a read of that
  central from an offset above 0 is answered from it without a `readRequest`; a read from offset 0 always
  asks JS. The 5 seconds start again with each part. A central that waits longer than that between two parts
  of one read makes a second `readRequest` (with the `offset` of the request): answer it with the same whole
  value, or the central gets a value made of two answers. When 64 values are kept, the oldest one goes.
- A long write comes as ONE `writeRequest` with the whole value. A write without response comes with
  `requestId: null`: no answer is needed.
- **JS has 3 seconds to answer** (`respond`). After that the native side answers the central with an error
  (ATT "unlikely error"), JS gets `requestTimedOut`, and a late `respond` rejects with `NOT_FOUND`. `status`:
  `success`, `readNotPermitted`, `writeNotPermitted`, `requestNotSupported`, `invalidOffset`, `invalidLength`,
  `unlikelyError`.
- `notify`: one value is one packet. Its longest length for a central is `maxUpdateLength` of its
  `subscriptionChanged` event (`VALUE_TOO_LONG` with `native.maxLength`). Notifications go out in the order of
  the calls; the promise resolves when the OS took the value (Android: when the stack reported it sent).
  A characteristic with `indicate` and without `notify` sends indications (the central confirms each).
- `sent` of `notify`: Android: the centrals for which the stack reported the notification as sent. iOS: the
  centrals that listened when the OS took the value (iOS does not report each central).
- At most 4 services, 16 characteristics for each, 32 requests that wait for JS, 8 of them of one central (the
  request above a limit gets an error answer, ATT "unlikely error", and JS gets nothing).
- Writes without response: 200 of one central in one second go to JS; more are dropped (this kind of write
  has no answer, and the protocol allows the loss). Use a write with response for what must arrive.
- A long write (Android; iOS collects the parts itself): 512 bytes, 64 parts and 10 seconds from its first part
  at most, and no empty part. Above a limit the parts are dropped and the central gets an error.
- The GATT server of Android is open only while the module has a service: `removeAllServices()` closes it, and
  with it the links that only the server held. The advertisement can go on without it.
- `removeAllServices()` tells JS what ended with the services: `subscriptionChanged` (`subscribed: false`) for
  each central that listened, on both platforms; then, on Android, `centralConnection` (`connected: false`)
  for each central.
- Both roles on one radio link (this phone is connected to a device as a central, and that device uses the
  services of this phone): `disconnect()` ends the connection of the central role (`connectionState`
  `local`), and the radio link stays for as long as the other device is a central of this phone (Android: the
  module takes its hold of the link at that moment).

### Events

`BluetoothLe.addListener(name, handler)` returns the function that removes the listener.

| Event | Payload | Note |
| --- | --- | --- |
| `stateChanged` | `{ adapterState, poweredOn }` | The state of the radio is not the last one the module knew. Only while the module is in use (see "One rule for the end"). |
| `scanResult` | `{ scanId, deviceId, localName, name, serviceUuids, serviceData, manufacturerData, rssi, txPower, connectable }` | `name`: see "The name in an advertisement". |
| `scanFull` | `{ scanId, maxDevices }` | The scan has events for its 256 devices: a device that starts now gives no event in this scan. One time for a scan. Scan again to find such a device. |
| `scanStopped` | `{ scanId, reason, error }` | `reason`: `stopped`, `timeout`, `failed` (Android: the OS could not scan, `error` has the number), or a reason of the end. |
| `connectionState` | `{ deviceId, state, reason, error }` | `disconnected` with `reason`: `local` (`disconnect()`), `remote` (the peer or the radio link; `error` has the facts), `timeout` (a call got no answer of the OS in 10 seconds: the module ended the connection), or a reason of the end. The event of `disconnect()` comes before its answer. A connection that was never made has no event: `connect` rejects. |
| `servicesChanged` | `{ deviceId }` | The peer changed its services. Also what a central sees when only the APP of the peer ends: the radio link stays, its services go. What `discover` gave is of no use (`NOT_FOUND`): discover again, or disconnect. |
| `valueChanged` | `{ deviceId, service, characteristic, value }` | A notification or indication, after `subscribe`. 200 of one connection in a second at most. |
| `valuesDropped` | `{ deviceId, count }` | More than 200 notifications of this connection came in one second: `count` of them did not go to JS. One time for each second in which that was so. What JS has can be old (the last value of a burst), or have a hole (a value in several notifications): read the value again, or ask the peer again. |
| `advertisingStopped` | `{ reason }` | `stopped` (`stopAdvertising()`), or a reason of the end. |
| `centralConnection` | `{ centralId, connected }` | **Android only.** `connected: true`: a device made its FIRST request to a characteristic of this module (a read, a write, a subscription). Not: a device made a radio link; Android tells an app about every Bluetooth LE link of the phone (also the links of other apps), and the module reports none of those. `connected: false`: that device left, or the services were removed. iOS does not tell an app that a central left: there the first sign of a central is its first request or subscription. |
| `readRequest` | `{ requestId, centralId, service, characteristic, offset }` | |
| `writeRequest` | `{ requestId, centralId, service, characteristic, value, responseNeeded }` | |
| `requestTimedOut` | `{ requestId }` | |
| `subscriptionChanged` | `{ centralId, service, characteristic, subscribed, maxUpdateLength }` | |
| `stopped` | `{ reason }` | Everything ended: `stopAll`, `background`, `poweredOff`, `unauthorized` (iOS), `unsupported` (iOS: the OS reported that the device has no radio). Only when something was going (a scan, an advertisement, a service, a connection or a connect). |

Events come after the first call that can start something (`startScan`, `connect`, `subscribe`, `addService`,
`startAdvertising`): that call puts the one listener for native events in place, before it goes to the native
side. The listener goes away again with `stopAll()` (when no start came after it), and at once when the
native gate refused the start (no support, no permission) and nothing else was started: a device without
support, or a user who did not give the permission, never has a listener.

### Errors

Every failure is a `BluetoothLeError` with a stable `code` (`BluetoothLeErrors`), and with what the native side
knows:

```ts
error.code        // stable value, see the table
error.nativeCode  // the value the native module gave; NATIVE_ERROR = the stable value was made from the facts
error.native      // iOS: { platform, stage, domain, code }
                  // Android: { platform, stage, gattStatus | scanFailure | advertiseFailure | exception }
```

**The stable value for an OS error is made in JS** (`valueForFacts` in `bluetoothLe.ts`), from the error domain
and code (iOS) or the status number and the stage (Android). The native modules pass the facts and do not
interpret them, so that this mapping can change with an OTA update.

The facts never hold a device name, a value or a device id. The text of an OS error or of an exception is not
passed: it can name a device.

| Value | When |
| --- | --- |
| `NOT_SUPPORTED` | No Bluetooth LE for the app. `native.reason`: `osVersion`, `noHardware`, `simulator` or `noModule` (see "A device without support"). Every call other than the state and permission calls gives it there. |
| `POWERED_OFF` | Bluetooth is off. Also every call that was open when the user switched it off. |
| `PERMISSION_REQUIRED` | The user was not asked yet: call `requestPermission()`. Every call other than the state and permission calls gives it. |
| `PERMISSION_DENIED` | The user or a device policy said no. Android: also when the permission went away during a call (`SecurityException`). |
| `INVALID_OPTIONS`, `INVALID_VALUE` | The input is not valid (options; hex, a UUID, a device id). Nothing was started or sent. |
| `VALUE_TOO_LONG` | Longer than 512 bytes, or longer than one packet for a write without response or a notification (`native.maxLength`). Also the answer of a peer "invalid attribute value length". |
| `BUSY` | The same thing is going: a scan, an advertisement, a connect or disconnect of this device, a service with this UUID; too many connections (8) or services (4). Android: 5 scan starts in 30 seconds (`scanFailure` 6). |
| `NOT_FOUND` | The device is not known (scan first), the characteristic was not discovered, the request has its answer already. |
| `NOT_CONNECTED` | No connection to this device. |
| `CONNECT_FAILED` | The connection could not be made (Android: `gattStatus` 133 and others in the stage `connect`). The module does not try again by itself. |
| `DISCONNECTED` | The connection ended during the call: the peer went away, or `disconnect()`. |
| `TIMEOUT` | No answer in time: a connect, one operation (10 or 30 seconds, and the connection ends with it), the state of the radio after the start (iOS, 3 seconds), a notification that the OS did not take (5 seconds). |
| `NOT_PERMITTED` | The peer refused: read or write not permitted, request not supported, authentication or encryption needed. |
| `NOT_SUBSCRIBED` | `notify`: no central listens to this characteristic. |
| `ADVERTISE_NOT_SUPPORTED`, `ADVERTISE_FAILED` | The phone cannot advertise; the advertisement did not start (Android: `advertiseFailure`; 1 = the data is too large). |
| `STOPPED` | The module ended everything during the call (`native.reason`), or the app is not in front. |
| `FAILED` | Anything else: see `error.native`. |

## Limits

All limits of the module in one place. The numbers are the same on both platforms unless the row says so.

| What | Limit | Above it |
| --- | --- | --- |
| One value (read, write, respond) | 512 bytes | `VALUE_TOO_LONG` |
| A write without response, a notification | one packet: `mtu - 3` / `maxUpdateLength` bytes | `VALUE_TOO_LONG` with `native.maxLength` |
| `localName` | 13 bytes (UTF-8) | `INVALID_OPTIONS` |
| `holdNewConnectionsMs` (Android) | a whole number, 0 to 10 000 ms | `INVALID_OPTIONS` |
| New links that are held before their first request (Android, with `holdNewConnectionsMs`) | 8 at the same time; each for the time of the option | no hold for more links (they are as without the option) |
| A name in a scan result | 64 characters | cut |
| `deviceId` / `centralId` given by JS | 64 characters | `INVALID_VALUE` |
| Service UUIDs of a scan | 1 to 8 | `INVALID_OPTIONS` |
| Scan time (`timeoutMs`) | 1 to 300 seconds | `INVALID_OPTIONS`; at its end `scanStopped` with `timeout` |
| Devices of one scan | 256 (each scan starts from zero) | no event for more devices; `scanFull` one time |
| Device objects that the native side keeps for a scan | 256 + the connections (8); cut back to the connections at each `startScan` and at each end | the same as above |
| Events of one device in a scan | the first 2 at once, then 1 each 250 ms | dropped; the next one has the data of then |
| Events of all devices of a scan together | 200 in a second | dropped; the device reports again later |
| Connections (central role) | 8 | `BUSY` with `native.maxConnections` |
| Connect time (`timeoutMs`) | 1 to 60 seconds | `INVALID_OPTIONS`; at its end `TIMEOUT` |
| One operation of a connection | 10 seconds; 30 seconds for a `read` and for a `write` with response of more than one packet | `TIMEOUT`, and the connection ends |
| `requestMtu` | 23 to 517 | the value is brought into the range |
| Notifications of one connection to JS (`valueChanged`) | 200 in a second | dropped (a notification has no answer); `valuesDropped` with the number, one time for that second |
| The wait for the OS after `disconnect()` | 2 seconds | the module reports the end itself |
| Calls of JS that wait for one connection | no limit in number | each one ends by its answer, by `TIMEOUT` of the one before it (the connection ends) or with the connection |
| Services | 4 | `BUSY` with `native.maxServices` |
| Characteristics of a service | 16 | `INVALID_OPTIONS` |
| `addService`, the start of an advertisement | 10 seconds for the answer of the OS | `TIMEOUT` |
| Requests of centrals that wait for JS | 32, and 8 of one central | the central gets an error answer |
| `readRequest`, `writeRequest` with an answer, `subscriptionChanged` | no limit in the module | a central sends these one at a time for a link and waits for each answer (about 100 in a second at most); Android: a write WITHOUT response to the subscription descriptor is not used |
| The answer of JS to a request | 3 seconds | the central gets an error answer; `requestTimedOut` |
| The value of a read, kept for the next parts | 5 seconds after the last part; 64 values | JS is asked again (with the `offset`); the oldest value goes |
| Writes without response of one central to JS | 200 in a second. iOS: also the writes to a characteristic with `write` AND `writeWithoutResponse` (iOS does not tell which kind a write is) | dropped; iOS, for the second kind: the central gets an error answer |
| A long write of a central (Android) | 512 bytes, 64 parts, 10 seconds, no empty part | the parts are dropped; the part gets an error, every later part of that long write too, and its "execute" gets an error (the central is not told "done") |
| A notification that the OS does not take | 5 seconds | `TIMEOUT` |
| `notify` calls that wait | no limit in number | each one ends by its answer or by its 5 seconds |
| The state of the radio after the first use (iOS) | 3 seconds | `TIMEOUT` |
| The permission question | no limit: it ends with the answer of the OS (Android answers every request, also a cancelled one), with a reload or with the end of the activity | |
| MTU values kept for links that made no request (Android) | 32 | not kept (the central then has 23 until it asks again) |
| Central objects kept (iOS) | 32, then the ones that do not listen go | nothing for JS (a central that listens stays) |

## One rule for the end

The module is for the foreground only. These things end EVERYTHING of the module: the scan, the
advertisement, the services, every connection, every request that waits for JS:

| Cause | `reason` | Open calls reject with |
| --- | --- | --- |
| `stopAll()` | `stopAll` | `STOPPED` |
| The app goes to the background | `background` | `STOPPED` |
| The user switches Bluetooth off | `poweredOff` | `POWERED_OFF` |
| iOS: the user takes the permission away | `unauthorized` | `PERMISSION_DENIED` |
| iOS: the OS reports that the device has no Bluetooth LE radio | `unsupported` | `STOPPED`; from then on `NOT_SUPPORTED` / `noHardware` |
| A reload of JS, or the end of the React instance (`invalidate`) | `reload` | `STOPPED` |

- Every call that was open gets its answer, one time. A central that waited for an answer of JS gets an error
  answer.
- The events come in this order: (`stateChanged`,) `scanStopped`, `connectionState` (for each connection),
  `advertisingStopped`, then `stopped`. With `stopAll()` they come before its answer. A reload sends no event:
  the JS that would get it is going away. With nothing going there is no `stopped` event: a call that finds
  Bluetooth off gets `POWERED_OFF` and that is all.
- After the end nothing is left: the next call starts from zero (iOS: new manager objects; Android: a new GATT
  server). The module does not start anything again by itself: JS decides.
- One thing stays after "Bluetooth off": the module keeps its look at the switch (iOS: the manager objects;
  Android: the listener for the switch), so that JS gets `stateChanged` when Bluetooth is on again, and calls in
  between answer `POWERED_OFF` at once. It goes at the next cause of the table (the app to the background,
  `stopAll()`, a reload).
- "Background": iOS `UIApplication.didEnterBackgroundNotification`; Android: the activity is stopped (out of
  sight). A dialog of the OS over the app (the permission question, Control Centre, the notification shade) is
  not the background.
- A call while the app is not in front rejects with `STOPPED` (`native.reason: 'background'`).
- Reload: each React Native module object has its own native object with its own state. The end of the old
  one cannot touch what the new JS started.

## Permission

The question of the OS comes from `requestPermission()` only.

- iOS shows its question when a Core Bluetooth manager object is made while the status is "not determined".
  The module makes a manager only (1) inside `requestPermission()`, or (2) for a call that needs the radio
  when the permission is given already (no question then). `getState()` and `getPermissionStatus()` read the
  status with `CBManager.authorization`, which makes no manager.
- Android (12 and later): one question, "Nearby devices", for the three permissions together. The module
  calls `requestPermissions` of the activity only inside `requestPermission()`.
- The answer "no" is a status (`denied`), not an error.

## The name in an advertisement

An advertisement has 31 bytes. A 128 bit service UUID takes 18 of them.

- iOS can advertise a local name and service UUIDs, nothing else. The module gives the name to Core Bluetooth
  as it is.
- Android has no API for a local name of the app's choice: the only name it can add to an advertisement is the
  name of the phone, which is the name the user gave the phone ("Phone of Anna"). The module never puts that
  in the advertisement. (A device that CONNECTS can read the name of the phone from the system's own service:
  see "Security", "What a stranger near can read while a phone advertises".) It sends
  `localName` as **service data of the advertised service UUID**, in the scan response (the second packet).
- A scan result has `localName` (the name field of the advertisement, as an iPhone sends it) and
  `serviceData`. `name` is `localName`, or the text in the service data of an advertised service: one field
  for JS, for a peer on either platform.
- Both names are text of a stranger that a screen will show. The wrapper makes them safe to show in ONE place
  (`cleanName`): no control characters, no characters that turn the direction of the text (a name could read
  as another name), no characters without width, no line breaks, 64 characters at most; a name with nothing
  left is `null`. `startAdvertising` refuses a `localName` with such characters (`INVALID_OPTIONS`). The raw
  bytes of a name are still in `serviceData`: do not show those.
- `localName` is 13 bytes (UTF-8) at most, on both platforms. That is what an Android phone can send next to a
  128 bit service UUID (31 bytes, 2 for the header, 16 for the UUID). Before the limit was in the module, 14
  bytes gave `ADVERTISE_FAILED` (`advertiseFailure` 1) on the Samsung M21, and an iPhone 12 sent 20 bytes
  without a problem; the limit is the same there so that one name works on both.
- **iOS keeps an old name.** Measured on an iPhone 12 (iOS 27.2.1): a name of 9 bytes or more goes out in the
  scan response and is there for a scanner in 0.3 seconds. A name of 8 bytes or less fits in the first packet,
  and iOS then does not take the name of the advertisement BEFORE it out of the scan response: a scanner
  (also one that starts after the change) reports the old, longer name. The same after the app was ended and
  started again. So: use a name that does not change, or names of 9 to 13 bytes, and put what changes in a
  characteristic.
- Android: every `startAdvertising` goes out with a new address. For a scanner that is a new `deviceId`.

## Differences between the platforms

The same call with the same input gives the same result on both platforms, with these exceptions:

| Case | iOS | Android |
| --- | --- | --- |
| OS versions | iOS 15 and later (all that the app runs on) | Android 12 and later; lower: `supported: false` |
| `poweredOn` before the permission | `null` | known |
| `permission` when not given | `notDetermined`, `denied`, `restricted` | `notDetermined` or `denied` (see "State and permission") |
| `requestMtu` | gives the MTU that iOS agreed on at connect | asks the peer; the answer is the agreed value |
| MTU after connect | what iOS agreed on | 23 until `requestMtu` (or until the peer asks) |
| A read answer and a notification of the same characteristic | one callback in Core Bluetooth: with a read open, the value is the answer to the read | two callbacks |
| A write without response to a characteristic that has `write` AND `writeWithoutResponse` (peripheral role) | comes with a `requestId` (Core Bluetooth does not tell the kind of write); the answer of JS is not sent | comes with `requestId: null` |
| A long write that touches two characteristics in one go | refused ("request not supported") | refused ("request not supported") |
| `centralConnection` event | none | yes, at the first request of a central |
| The OS does not take an operation (the characteristic is gone, the link is going) | `NOT_FOUND` | `FAILED` when the characteristic was discovered, `NOT_FOUND` when not |
| A call of a connection that ran out of time | the calls are answered at once; `connectionState` (`timeout`) comes when iOS reported the end (2 seconds at most), and a `connect` before it gets `BUSY` | everything at once |
| `sent` of `notify` | the centrals that listened | the centrals for which the stack reported "sent" |
| A long write of a central | the OS collects the parts and gives them in one go | the module collects the parts: 64 parts, 10 seconds, no empty part |
| The link to a central that makes no request | iOS decides | Android 14 (Pixel 5, measured) ends a link that only a GATT server uses 1.0 second after it was made, and an Android central then makes it again and again with no word to its app. The module holds the link from the first request of the central; with `holdNewConnectionsMs` of `startAdvertising` it holds a new link from its start, for that time. Android 12 (Samsung M21) kept such a link |
| The name in an advertisement | local name | service data (see above) |
| `canAdvertise` | `null`, or `true` after the first use of the peripheral role | `true` / `false` while Bluetooth is on |
| A scan that the OS cannot do | — | `scanStopped` with `failed` after `startScan` answered |
| The peripheral ends its side (`stopAll`, background) | the radio link stays for as long as iOS keeps it; the central gets `NOT_FOUND` for the next operation (the services are gone) | the module ends the link to each central: the central gets `connectionState` |
| Only the APP of the peer ends | the radio link stays; an Android central gets `NOT_FOUND` (`gattStatus` 1) | the radio link stays; the central gets `servicesChanged`, then `NOT_FOUND` or `FAILED` (`gattStatus` 133) |
| MTU in the answer of `connect` | the value of that moment, 23 on the iPhone 12: iOS agrees on the MTU a moment later. `requestMtu()` after `discover` gave 515 | 23 |
| A new advertisement | the same address for a time | a new address: a new `deviceId` for the scanner |
| Connection that fails | `CONNECT_FAILED` or `TIMEOUT` (the module's limit; iOS has none) | `CONNECT_FAILED` with `gattStatus` (133 is common), or `TIMEOUT` |

## Threads

- iOS: one serial queue (`app.xaman.bluetoothle`) is the queue of both Core Bluetooth managers, of all state
  and of every timer. Every method of the module goes to that queue first. The app state is read on the main
  queue (one hop, when the module starts to be in use).
- Android: all state lives on one thread of the module (`XamanBluetoothLe`, a `HandlerThread` made at the first
  call). Every call of JS (React native modules thread) and every callback of the Bluetooth stack (binder
  threads, the main thread) is posted to it, in the order in which the stack gave it. No GATT client of the
  module has a handler: its callbacks come on a thread of the system, and the callback object passes the work
  on. Only one thing is done on that thread of the system: the end of a client that the module let go before
  the stack knew it (see the traps). No call into the Bluetooth service is made on the UI thread.
- Android, the known traps and what the module does:
  - one GATT operation at a time for each connection: a queue, the next one starts at the callback of the one
    before. An operation with no callback in its time (10 or 30 seconds) ends the connection (`disconnect()` + `close()`): the
    callbacks of Android do not say for which call they are, and after `close()` none of that connection comes
    any more;
  - `connectGatt` with `autoConnect = false` and `TRANSPORT_LE`;
  - status 133 and every other failed connect: `close()`, the number goes to JS, no hidden retry;
  - `disconnect()`, then `close()` when the stack reported the end (or after 2 seconds);
  - a write without response longer than `mtu - 3` is refused (Android would cut it without a word);
  - the subscription descriptor (`2902`) is added to each characteristic with `notify` / `indicate`, and its
    writes are handled in the module;
  - one notification at a time: the next one goes after `onNotificationSent`;
  - `addService` one at a time: the next one goes after `onServiceAdded`;
  - a callback of a connection object that the module let go is not used;
  - `BluetoothGattServerCallback.onConnectionStateChange` comes for EVERY Bluetooth LE link of the phone while
    a server is open: a link that the phone made as a central, a link of another app (a watch). The module
    takes a device as a central only from its first request to a characteristic or descriptor of the module;
    for every other link it reports nothing, holds nothing and keeps nothing (only the MTU number of a link,
    for 32 links at most, because the MTU is agreed before the first request);
  - the module takes hold of the link to each central, from its first request: a GATT client object of the
    app on that link (`connectGatt` with `TRANSPORT_LE`; no new link, nothing is sent). Not for a device that
    the module is connected to as a central: that connection holds the link. When the module ends that
    connection (`disconnect()`, an operation with no answer) while the device is still a central, the hold is
    taken at that moment, so the link stays for the server. A connection that is not made yet, or that is
    going, holds nothing: a central gets its hold then too. Without a hold the stack of a
    Pixel 5 (Android 14) ended the link after 1 second without traffic ("l2c_link_timeout All channels
    closed"), and the central (Android 12) connected again and again without a word to its app. The usual
    advice, `BluetoothGattServer.connect(device, false)`, has no transport parameter: for an iPhone as central
    the Pixel then tried a classic Bluetooth connection, which ran out of time after 5 seconds and came back
    as "the central disconnected" while the LE link was alive;
  - a hold is not ended with `disconnect()` + `close()` at the moment the module lets go of it: `BluetoothGatt`
    registers its client with the Bluetooth service, and before the answer both calls do nothing
    (`if (mService == null || mClientIf == 0) return`); the client then connects with no object left that ends
    it, and the link is held for as long as the app lives. In the source of Android 12, 13 and the first
    Android 14; a later Android 14 and Android 15 end such a client themselves ("Client registration completed
    after closed"). Seen on a Pixel 5 (Android 14, patch level 2023-11); not on a Samsung M21 (Android 12),
    which ended the client itself. The rule (`BluetoothLeHold`, with JVM tests): the client is ended at the
    moment the module lets go of it, and when a word of the stack about that client comes after that
    (`onConnectionStateChange`), the end did nothing (a `close()` that worked takes the callback away) and
    the client is ended again; then the calls work. This is also the end of the hold of a central (a central
    that makes a request and leaves in the same moment). No client of the module gets a handler: that word
    comes on a thread of the system, so it also comes when the thread of the module ended at a reload (a word
    that is posted to a thread that ended is dropped);
  - the same rule for a connection of the central role. Without it, `connect()` and in the same moment
    `stopAll()` (or the app to the background, or a reload) could leave a client that then CONNECTED to the
    peripheral: a connection that the module did not know, for as long as the app lived. With it, that client
    is ended again at its first word (connected: `disconnect()` + `close()`; not connected: `close()`). A
    connection that is on its way when the module lets go of it is cancelled at once, as before: the end
    does not wait for a word;
  - with `holdNewConnectionsMs` (and only then) the server callback tells the core each new link while the
    advertisement is on, with its device object (the module keeps nothing of a new link), and the core takes
    the same hold on it at once (only a hold that was made is counted): for the time of the option, for 8
    links at most, not for a device of the central role. The hold becomes the hold of the central at its first
    request; it is let go at the end of the time, at the end of the link, when the advertisement ends
    (`stopAdvertising()`, also an advertisement that did not start), when the server closes and at every
    stop. The device is still not a central: no event, no state for JS;
  - at the end the module lets go of each hold and the server ends the link to each central
    (`cancelConnection`) before `close()`;
  - the server is closed when the module has no service any more (`removeAllServices()`, an `addService`
    that failed with nothing else there);
  - `connect` takes only a device object of a scan of the module; the list has 256 devices and the connections
    at most, and is cut back to the connections at each `startScan` and at each end;
  - a `SecurityException` or any other exception of the stack becomes the failure of the call. An exception
    that the module did not expect is caught, counted (`getState().internalErrors`) and ends the call that it
    was in with `FAILED`.
- iOS, what the adapter does besides the calls: the lists of device objects have limits (the devices of a
  scan: 256 + the connections; the centrals: 32, then the ones that do not listen go out); services and an
  advertisement that the module ended while Bluetooth was off are taken out when Bluetooth is on again.

## Android 11 and lower

Not supported, on purpose: `isSupported()` is false, `getState()` gives `supported: false`,
`unsupportedReason: 'osVersion'`, and every other call rejects with `NOT_SUPPORTED` (`native.reason:
'osVersion'`). The module touches nothing of Bluetooth there, and the app asks for no permission. A feature
that uses this module does not exist for the users of Android 8 to 11 (the app itself runs there as before).

The reason: on Android 6 to 11 a Bluetooth LE scan gives no results unless the app has a location permission
(`ACCESS_FINE_LOCATION`; the system drops the results without an error). The app does not ask for a location
permission. From Android 12 the scan has its own permission (`BLUETOOTH_SCAN`), and the flag
`neverForLocation` tells the system that the app does not use the scan to learn where the phone is.

Not used: the peripheral role alone would work on Android 8 to 11 with the two old permissions `BLUETOOTH` and
`BLUETOOTH_ADMIN` (no question to the user). It is left out so that the module has one behaviour: all of it or
nothing.

## Permissions and what the stores show

iOS, `Info.plist`:

- `NSBluetoothAlwaysUsageDescription`: "Xaman uses Bluetooth to exchange information, such as a wallet
  address, with a device near you. Only when you start this." (the text the owner approved; a jest test holds
  it word for word). iOS shows this text in the question, and ends an app that makes a Core Bluetooth manager
  without it.
- No Bluetooth background mode (`bluetooth-central`, `bluetooth-peripheral`): foreground only.
- App Store: the product page shows nothing for this key. App Review reads the text. The privacy labels do not
  change: the module sends no data to anybody.

Android, `AndroidManifest.xml` (26 → 29 permissions in a Release APK):

- `BLUETOOTH_SCAN` with `android:usesPermissionFlags="neverForLocation"`, `BLUETOOTH_CONNECT`,
  `BLUETOOTH_ADVERTISE`. All three are runtime permissions of the group "Nearby devices": one question, only
  when a feature calls `requestPermission()`.
- `uses-feature` `android.hardware.bluetooth` and `android.hardware.bluetooth_le` with `required="false"`:
  Google Play does not hide the app from a device without Bluetooth.
- No location permission and no old `BLUETOOTH` / `BLUETOOTH_ADMIN` permission. A jest test fails when one
  comes into the manifest (`src/common/constants/__tests__/nativePermissions.test.js`).
- Google Play: the permission list of the product page ("About this app" → "App permissions") gets the
  entries of the "Nearby devices" group. An update does not ask the user anything: runtime permissions are
  asked in the app, and the app does not ask yet.

The reason, for every place where a store or a form asks for one (the same on both platforms): **the exchange
of information, such as a wallet (contact) address, with a device near the user, only when the user starts
it.** Do not promise more than that, and do not name a feature that is not in the app.

| Store form | Answer for this module |
| --- | --- |
| App Store, App Privacy ("nutrition labels") | No change. The module sends nothing to a server; an address that the user gives to a device near is not data that the developer collects. |
| App Store, App Review notes | If asked why the key is there: the reason above; no feature uses it yet (only a test page in the hidden developer panel). |
| Google Play, Data safety | No change: no data type is collected or shared by the module. |
| Google Play, permission declaration | The Bluetooth permissions need no declaration form today. If Play asks for a reason: the reason above, and "`BLUETOOTH_SCAN` has `neverForLocation`; the app has no location permission". |

These answers must be looked at again when the first feature that uses the module ships (it decides what data
goes over the link). The line for it is on tracking issue 632.

## For the JS author of a feature

- Call `requestPermission()` when the user started something that needs Bluetooth, after your own screen told
  them why, and never at a moment when another permission question can be open (see "State and permission"). Then look at `getState()`: `poweredOn` false → ask the user to switch Bluetooth on (the module
  shows nothing by itself, and the OS alert for it is switched off).
- Listen for `stopped`. After it, everything is gone: build your state again when the user comes back.
- Central: `startScan` → `scanResult` → `stopScan` → `connect` → `discover` → `subscribe` / `read` / `write` →
  `disconnect`. Stop the scan before the connect (a scan slows a connect down on many phones).
- Peripheral: `addService` first, then `startAdvertising`.
- Call `requestMtu(deviceId)` after `discover` and use its answer: Android stays at 23 (20 bytes in a packet)
  until you ask, and iOS gives its real value only then.
- `NOT_FOUND` on a connection that worked a moment ago, or `servicesChanged`: the app of the peer went away or
  changed its services. The radio link can stay up for a long time: call `disconnect()`.
- A message above 512 bytes (or above one packet for notifications): make your own parts. Put a counter in
  each part; a notification has no confirmation.
- First: `isSupported()`. False → the feature does not show (see "A device without support").
- Read "Security". Do not trust a peer because it has your service UUID: any device can advertise it. Put the
  proof in your protocol (a signature over a challenge). The connection is not encrypted by this module (no
  pairing). Never a secret over the link; no account address and no user name in the advertised name.
- Clean-up: `stopAll()` and the other stop calls resolve when nothing is going, in every state of the device.
  `stopAll()` without `await` and a start right after it is fine: the new work gets its events.
- Advertise only after an action of the user and stop when the exchange is done: while the phone advertises,
  a device near can connect and read the name of the phone (see "Security").
- A central: make the first request (a read, a write or `subscribe`) right after `discover`, in the same go,
  not after a screen or a wait. An Android 14 phone as peripheral keeps the link only from the first request:
  before it, its Bluetooth stack ends the link 1.0 second after it was made (measured on a Pixel 5), and the
  link comes and goes under the central app. A request that falls in such a gap gets no answer: `TIMEOUT`
  after 10 or 30 seconds, and the connection ends.
- A peripheral whose central cannot do that (it shows a screen first, or it is not our app): start the
  advertisement with `holdNewConnectionsMs`, with a time longer than the wait of the central before its first
  request (a central that makes no request in that time loses the link about 1 second after it). Know its cost (see "Peripheral role"): every
  new Bluetooth LE link of the phone is held for that time, also one that is not for the app. Only for an
  advertisement that the user started, and stop it when the exchange is done. The option is in the native
  code from the store build that has it; JS can start to use it, or stop, with an update of the JS.
- A call that rejects with `TIMEOUT` on a connection: that connection is gone (`connectionState` `timeout`).
  Connect again (iOS: after the event; before it the connect gets `BUSY`).
- `scanFull`: stop the scan and start a new one. Never wait for ever on one scan.
- Connect with a `deviceId` of the scan of now: a new `startScan` forgets the devices of the scan before it.
- `valuesDropped`: the peer sent more than 200 notifications in a second and some did not come. Read the
  value again. A protocol that sends a value in several notifications needs a counter in each part anyway.
- Show `name` / `localName` of a scan result, never text that you make from `serviceData` yourself.
- A device id is not an identity (it changes).
- Answer a `readRequest` / `writeRequest` at once. For an answer that needs the user, answer "not ready" in
  your protocol and let the central ask again.

## Tests

| Test | What it covers | How to run |
| --- | --- | --- |
| jest `bluetoothLe.test.ts` | The wrapper: dormant, `isSupported()`, each "not supported" reason for every call (also a binary without the module), the stop calls that resolve, `stopAll()` without `await` and a start after it (the listener stays), the filter for names (direction, no-width and control characters), the contract with the native sources (every event name, and every key that the wrapper reads, is in the Java and Swift sources; no state outside the module object), options and values, the error mapping (iOS and Android facts), events, the native listener, never a raw native error; the native sources have no pairing, bonding, "encryption required" or device-list call | `npx jest src/common/libs/__tests__/bluetoothLe` |
| jest `nativePermissions.test.js` | The permission lists of both platforms: the three new Android permissions, no location and no old Bluetooth permission, `neverForLocation`, `required="false"`, the iOS purpose string word for word, no background mode | `npx jest src/common/constants/__tests__/nativePermissions` |
| XCTest `BluetoothLeTest` | iOS: the rules (`BluetoothLe.swift`) with a fake of Core Bluetooth, of the app state and of the clock: nothing made before a call needs it, the gate (every call, for each "not supported" reason and each permission status: the right error or, for a stop call, "nothing was going"; no manager, no observer, no timer, no event; the list of calls is read from the class so that a new call cannot miss the gate), an operation without an answer ends the connection and a late answer is never the answer of the next call, the scan limits (2 events then 1 each 250 ms, 256 devices), the limits for one central (8 open requests, 200 writes without response a second), the life of a read value, the limits of connections and services, the permission rules, scan, connection, the operation queue and its time limits, the peripheral role (requests, long read, long write, the answer time limit, notifications), the end rule (every open call answered one time, the order of the events, nothing left), reload, two module objects. Also hex, UUIDs, error facts. Not covered: `BluetoothLeCoreCentral` / `BluetoothLeCorePeripheral`, the adapter to Core Bluetooth; it needs two phones. | `xcodebuild test … -only-testing:XamanTests/BluetoothLeTest` |
| JVM `libs.bluetoothle.*` | Android: the rules (`BluetoothLeCore`) with a fake host: the same list as iOS (the gate for every call: `osVersion`, `noHardware`, a phone that gives no answer, no permission: no call to the stack), which device is a central (a link without a request is nothing; a central from its first request; a device that was connected before the server; no hold for a device of the central role; the hold of a new link with `holdNewConnectionsMs` (off: the host is not asked and nothing is held; on: its time, 8 links at most, a request in the time, the end of the link, of the advertisement, of the server, and a stop); the server closes when nothing is offered), a long write (empty part, 65th part, 10 seconds, two centrals, a central that leaves in the middle), the permission question (its answer is used after a stop; a cancelled request is not a refusal), an exception inside the core (counted, the call ends), which Android versions are supported (API 26 to 30 = `osVersion`, `BluetoothLeCodec.unsupportedReason`), and the Android cases: status 133, `close()` after each end, one operation / notification / `addService` at a time, the MTU limit of a write without response, a stack that refuses or throws, a long write in parts, the subscription descriptor, a central that leaves, a scan that fails after its start, calls from many threads at the same time. The fake writes down every use of the stack on another thread than the module's. Not covered: `BluetoothLeModule`, the adapter to `android.bluetooth`; it needs two phones. | `cd android && ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*'` |

Every XCTest and JVM test ends with a check of its own: no call is left without an answer (a call that a test
leaves open on purpose is named in the test). Every JVM test also ends with: no exception was caught inside
the core (`internalErrors` is 0), and `getState()` answers. (The jest tests of the wrapper have no such check:
the wrapper keeps no calls.)

Not covered by unit tests, and what covers it:

| Code | Why no unit test | What covers it |
| --- | --- | --- |
| `BluetoothLeModule.java` (the adapter to `android.bluetooth`, the permission question, the lifecycle listeners) | it is calls into the Android framework | Its rules with logic are in plain Java with JVM tests: the list of device objects (`BluetoothLeDeviceList`), the end of a hold (`BluetoothLeHold`), "refused for good" (`BluetoothLeCodec.permissionBlocked`), which Android version is supported. jest reads the file ("the code next to the OS") and fails when one of these is taken out: the identity check in every callback of a connection and of the server, no central from a new link, the permission question through the result registry, no connect without a scan, the device list at each scan start. The runs on real phones (below) |
| `BluetoothLeCoreCentral` / `BluetoothLeCorePeripheral` (`BluetoothLeDriver.swift`) | it is calls into Core Bluetooth | The list of device objects is `BluetoothLeDeviceList` (XCTest). jest reads the file: no connect without a scan, the device list at each scan start, the limit of the central list, the work that is done when Bluetooth is on again. The XCTest for the attribute permissions. The runs on real phones |
| `BluetoothLeModule.m` | it passes each call on | the XCTest that the module makes nothing when it is made; the contract test |

The contract test (jest) reads the Java, Swift and Objective-C sources and compares them with the wrapper: the
module name and the event channel; the list of native methods; every event name; every key of an event and of
an answer that the wrapper reads; every option that a native side reads; the facts of a failure; the reasons
in the types. It does not prove the TYPE of a value, and not what a key means.

## Check on two phones

A simulator and an emulator have no Bluetooth radio: they show only "not supported". The checks that still need
other phones are on tracking issue 632.

### Done: 2026-12-04, three phones

| Phone | OS | Driven by |
| --- | --- | --- |
| iPhone 12 | iOS 27.2.1 | USB, `devicectl` (start with arguments, the record file) and WebDriverAgent (system alerts, Settings) |
| Samsung Galaxy M21 | Android 12 | `adb` |
| Pixel 5 | Android 14 | `adb` |

Release builds of commit `30547574e` with a temporary hook (not in the repository) that runs a scenario from a
start argument and writes a record. iOS: development-signed, the files of the module compared with the commit
(SHA-256). Android: a test app with its own application id next to the app. The three phones were 0.5 to 2 m
apart.

One pair run: the peripheral adds a service with 9 characteristics and advertises it with a name; the central
scans for the service UUID, connects, discovers, and does every exchange below. Each side writes down what it
got, so each value is checked on the other phone.

| Check | Result (10 runs: every pair of the three phones in both roles; the Android to Android and iPhone-as-peripheral pairs also at MTU 23) |
| --- | --- |
| Scan by service UUID | found in 75 to 583 ms; the name and the UUID that the scanner reports are the advertised ones in every run (iPhone: `localName`; Android: the service data form); signal -29 to -73 dBm in the scan, -28 to -56 dBm on the connection |
| Connect | 295 to 724 ms |
| MTU | Android central: 23, after `requestMtu(517)` 517 (24 to 28 ms). iPhone central: 23 in the answer of `connect`, 515 from `requestMtu` after `discover` |
| Discover | 738 to 846 ms to an Android peripheral, 1353 to 1984 ms from an Android central to the iPhone |
| Read of a fixed value, read of 300 bytes that JS answers | the same bytes; 60 to 103 ms; at MTU 23 (14 packets) 1261 to 1431 ms, and JS got ONE request for it |
| Write of 5, 300 and 512 bytes with response, read back | the same bytes; 300 bytes: 60 to 88 ms; 512 bytes: 56 to 169 ms; at MTU 23 as a long write: 1612 to 1618 ms and 2690 to 2823 ms, and JS got ONE request with the whole value |
| Write without response | arrived; one byte more than `mtu - 3` is refused with `VALUE_TOO_LONG` before it is sent |
| The peer JS refuses a read / a write | `NOT_PERMITTED` (iOS: `CBATTErrorDomain` 2 / 3; Android: `gattStatus` 2 / 3) |
| The peer JS does not answer a read | the native time limit of the peripheral answers: the central gets `FAILED` (ATT 14) after 3045 to 3232 ms; the peripheral gets `requestTimedOut` |
| A characteristic that was not discovered | `NOT_FOUND`, nothing is sent |
| Notifications | 3 small ones and a 300 byte message in parts: all arrived in order, the message is the same bytes (3 parts of 100 bytes; at MTU 23: 17 parts of 18 bytes in 11 to 156 ms). One byte more than `maxUpdateLength` is refused with `VALUE_TOO_LONG` |
| Indication | arrived, `sent: 1` |
| `disconnect()` on the central | `connectionState` (`local`) before the answer; 1 ms on the iPhone, 19 to 67 ms on Android. The Android peripheral gets `centralConnection` false and the end of the subscriptions; the iPhone peripheral gets the end of the subscriptions |
| After the end | `NOT_CONNECTED` for a read, `disconnect()` again answers false, `stopAll()`, state empty |

iOS to iOS: not done (one iPhone).

Fault cases (the same builds):

| Case | Phones | Result |
| --- | --- | --- |
| No permission yet | all three | every call `PERMISSION_REQUIRED`, no question on the screen (iOS: no alert in the WebDriverAgent tree; Android: no dialog in the UI dump) |
| `requestPermission()`, the user allows | all three | the question of the OS shows (iOS with the text of `Info.plist`), then `granted`; a second call answers without a question |
| The user refuses (Android) | Pixel (the Samsung before correction 2 below: the same answers of `requestPermission()`) | first no: `denied`, `blocked: false`; second no: `blocked: true`; a later call answers without a question; calls give `PERMISSION_DENIED` |
| The permission is taken away in Settings (iOS) | iPhone | `denied`, `adapterState: unauthorized`, calls give `PERMISSION_DENIED`, `requestPermission()` answers `blocked: true` without a question |
| Bluetooth off at the start | Samsung, iPhone | every call `POWERED_OFF`; `poweredOn: false`; no alert of the OS |
| Bluetooth off with a scan and an advertisement going | Samsung | `stateChanged`, `scanStopped`, `advertisingStopped`, `stopped` in 70 ms; `stateChanged` again when Bluetooth is on; a new scan starts |
| Bluetooth off on the iPhone | iPhone | iOS has the switch only in Settings, so the app goes to the background first: `stopped` (`background`). Back in the app: one `stateChanged` (off), calls give `POWERED_OFF`. "Off while the app is in front" exists only in the unit tests |
| The app goes to the background | Samsung, iPhone | `scanStopped`, `advertisingStopped`, `stopped` (`background`); a call from the background gives `STOPPED`; back in front a new scan starts |
| The peripheral switches Bluetooth off during a read loop of the central | Samsung → Pixel, Pixel → Samsung, Samsung → iPhone | the peripheral: `stopped` (`poweredOff`). The central: `servicesChanged`, the open read fails (`FAILED` with `gattStatus` 133, or `NOT_FOUND`), then `connectionState` (`remote`; `gattStatus` 19, iOS `CBErrorDomain` 7) and `NOT_CONNECTED`. With the Pixel as the one that goes off, the Samsung got no end of the link in the 4 seconds of the run |
| The central switches Bluetooth off | Pixel (Samsung peripheral) | the central: `stateChanged`, `connectionState` (`poweredOff`), `stopped`; the peripheral: `centralConnection` false |
| Only the APP of the peripheral ends | Pixel → Samsung, iPhone → Samsung | the radio link stays. From the Pixel: `servicesChanged`, then `NOT_FOUND`. From the iPhone: the read fails (`gattStatus` 242, then 1 = `NOT_FOUND`) |
| The central goes to the background | iPhone (Samsung, Pixel peripheral), Pixel (Samsung peripheral) | the central, at once: the open read gets `STOPPED`, `connectionState` (`background`), `stopped`. The Android peripheral gets `centralConnection` false when the radio link ends: 2.5 s later for the Pixel as central (no traffic). For the iPhone as central: 17 s later with no traffic, 30 to 32 s with a read loop: iOS keeps the radio link that long after an app let go of it in the background (the same 17 s when the app is ended). A connect from that peripheral phone to the iPhone in that time failed with `gattStatus` 133 after 5 s |
| The peripheral goes to the background during a read loop of the central | iPhone → Samsung | the peripheral: `advertisingStopped`, `stopped` (`background`). The radio link stays; the central gets `NOT_FOUND` (`gattStatus` 1) for its reads |
| 20 seconds without traffic on a connection | all pairs with an Android peripheral | the link stays, the next read works (this is the case that found the "hold" fault below) |

What this check found, each corrected in the commit with a unit test:

1. Android 14 (Pixel) ended a link that only its GATT server used after 1 second without traffic. The usual
   remedy (`BluetoothGattServer.connect`) then made a classic Bluetooth connection attempt to the iPhone that
   came back as a false "central disconnected". The module now holds the link with a GATT client object on the
   LE transport.
2. Android: after a refusal `getPermissionStatus()` said `notDetermined` and calls said `PERMISSION_REQUIRED`.
3. With Bluetooth off, every call made a new manager object on iOS and sent `stopped` again. Now `stopped`
   comes only when something was going, `stateChanged` only for a change, and the module keeps its look at
   the switch.
4. A central did not learn that the services of its peer went away: the `servicesChanged` event.
5. A name of 14 bytes or more cannot go out on Android: the limit of 13 bytes.

Seen and not explained, in about 60 runs: one scan of the Samsung found nothing in 20 seconds (no error) while
the Pixel advertised, and one connect of the Samsung to the iPhone failed with `gattStatus` 133 after 0.4 s.
The next run worked each time. JS must expect both and try again.

### Done after that: the gate of every call, two phones

After the three-phone runs the module got one gate at the start of every call (see "A device without
support"), and the Android question "is there Bluetooth LE for the app" moved to plain Java. That was checked
on the Pixel 5 (Android 14) and on a OnePlus 9 Pro (Android 11, API 30) with the final Android code and JS
wrapper, in a throwaway app with its own application id:

| State of the phone | Result |
| --- | --- |
| OnePlus, Android 11, Bluetooth on | `isSupported()` false. `getState()`: `supported: false`, `unsupportedReason: 'osVersion'`, `permission: 'notSupported'`, `adapterState: 'unsupported'`. Each of the 18 other calls: `NOT_SUPPORTED` with `native.reason: 'osVersion'` in 0 to 3 ms. No question on the screen. |
| Pixel, permission never asked, Bluetooth off | `isSupported()` true, `getState()` `supported: true`, `permission: 'notDetermined'`. Each of the 18 other calls: `PERMISSION_REQUIRED` in 1 to 4 ms. No question came on the screen, and the three permissions stayed "not granted". |
| Pixel, permission given, Bluetooth on | The stop calls answer "nothing was going"; the calls for a connection: `NOT_CONNECTED`; `respond` / `notify`: `NOT_FOUND`; a connect to an address that is not there: `TIMEOUT` at its limit of 3 s; `addService`, `startAdvertising`, `startScan`: started; `stopAll()` ended them with `scanStopped`, `advertisingStopped`, `stopped` in that order. |

### Done: 2026-12-04, the round after the three audit rounds

Commit `190c7afcd`. iPhone 12: a development-signed build of that commit with the test hook (the module files
are the files of the commit, SHA-256 compared). Android phones: the test app with its own application id from
the same commit (the same check; `BluetoothLeModule.java` has two more lines there, which write the facts of
a permission question to the record).

| Check | Phones | Result |
| --- | --- | --- |
| Pair run, Samsung M21 peripheral, iPhone 12 central | | passed: scan 177 ms, connect 592 ms, MTU 23 → 515, 300 bytes read 62 ms, 512 bytes written 57 ms, the 3 s answer limit 3053 ms, notifications in 3 parts, disconnect 7 ms |
| Pair run, iPhone 12 peripheral, Samsung M21 central | | passed: scan 121 ms, connect 440 ms, MTU 23 → 517, 300 bytes read 85 ms, 512 bytes written 76 ms, the answer limit 3190 ms, notifications in 3 parts, disconnect 53 ms |
| The same at MTU 23 | | passed: 300 bytes read 1321 ms, 512 bytes written 2872 ms, notifications in 17 parts |
| Pair runs with the Pixel 5 (Android 14): Samsung / Pixel and Pixel / Samsung, each also at MTU 23; Pixel / iPhone; iPhone / Pixel, also at MTU 23 | | 7 of 7 passed. Scan 84 to 679 ms, connect 321 to 1395 ms, MTU 515 (iPhone central) / 517 (Android central), 300 bytes read 61 to 157 ms (907 to 1302 ms at MTU 23), 512 bytes written 45 to 128 ms (2.7 to 2.8 s at MTU 23). With the three runs above: 10 of 10 |
| The gate on an iPhone (permission given) | iPhone 12 | The stop calls answer "nothing was going"; the calls for a connection: `NOT_CONNECTED`; a connect to an id that no scan found: `NOT_FOUND`; `addService`, `startAdvertising`, `startScan` start, `stopAll()` ends them with the events in order |
| Which device is a central (Android) | Samsung M21 + iPhone 12 | The Samsung had its GATT server open and advertised, and held its OWN link as a central to the iPhone for 12 seconds: no `centralConnection` event for the iPhone and no hold. `disconnect()`, `removeAllServices()`, `stopAll()`: clean. With three phones: the Samsung held its own link to the iPhone, and the Pixel 5 connected to the Samsung as a real central: exactly one `centralConnection` came (`connected: true` at the first request of the Pixel, `false` when it left), none for the iPhone |
| The permission question with a second question (Android) | Samsung M21 (Android 12), and the same on the Pixel 5 (Android 14) | Bluetooth question and a camera question of React Native in the same moment: Android showed them one after the other, both got their answer (on the listener path of before, the camera question never got its answer: seen on the Pixel 5). The camera question first: the Bluetooth request got `STOPPED` / `background` in 315 ms and asked nothing; the camera question got its answer; a Bluetooth request after it asked normally |
| "Refused for good" (Android) | Samsung M21 | First "no": `denied`, `blocked: false`. Second "no": `blocked: true`. App stopped and started, three requests: no question came, the answers came in 84 to 163 ms with `blocked: true` (another window had the focus for 24 ms and 0 ms; with a real question: 7.1 to 15 seconds). The request in the middle came 36 ms after the first answer and got `STOPPED` / `background` (the focus was not back yet; the module now waits 250 ms one time before it says that). Pixel 5 (Android 14), final code: a real question had the focus for 5.4 to 6.1 seconds; after two refusals and a restart three requests gave `blocked: true`, with the focus away for 53, 39 and 30 ms |
| `stopAll()` during the question (Android) | Pixel 5 | `stopAll()` resolved in 2 ms, the question stayed on the screen, the "no" of the user came as `denied`, the status after it was `denied` |
| A link with no request (Android 14) | Pixel 5 peripheral, Samsung M21 central | The central connected, discovered and then made no request for 10 seconds. The Bluetooth stack of the Pixel ended the link each time 1.0 second after it was made (its log: `GATT_SetIdleTimeout: idle_timeout=1`, then `l2c_link_timeout`, 1.008 s and 1.010 s after the connection), and the Samsung made the link again 0.3 s later, again and again, with no word to its app. A read after the 10 seconds worked one time (it met a link that was up) and got no answer one time: `TIMEOUT` after the 30 seconds of a read, then `connectionState` `timeout` (the connection ended, as designed). With one request right after `discover`, the Pixel held the link and the read after 10 seconds worked. The Samsung (Android 12) as peripheral kept a link with no request for the 10 seconds |
| A connect that failed | Pixel 5 to Samsung M21 | 1 time in this round: `CONNECT_FAILED`, `gattStatus` 133, after 418 ms; the run after it worked. The module reports it and does not try again by itself |
| Writes without response, as fast as the phone sends | iPhone 12 central, Samsung M21 peripheral | 1500 writes in 3.7 seconds (406 in a second). The Samsung gave 800 of them to JS (200 in a second), and a read after it worked. The other way round the Samsung sent 109 in a second (under the limit) |
| Scan with `allowDuplicates`, 6 seconds, one advertiser | both directions | 17 events (iPhone 12 scans) and 22 events (Samsung scans) for the device; the limit for 6 seconds is 26 |
| Fault cases | Samsung M21 + iPhone 12 | Bluetooth off on the Samsung peripheral; the app of the iPhone peripheral stopped; the Samsung central to the background; the Samsung peripheral to the background; Bluetooth off at the start and with work going; the app to the background with work going: the same events and errors as in the first round, every call answered, `internalErrors` 0 |
| What a stranger can read | see "Security" | |

### Done: 2026-12-04, the option `holdNewConnectionsMs`

Commit `37d2ca961`. The test app with its own application id (the module files are the files of the commit,
SHA-256 compared). Pixel 5 (Android 14) and Samsung M21 (Android 12). The central connects, discovers and
then makes no request for a time. The stack log of the peripheral gives the times.

| Check | Peripheral, central | Result |
| --- | --- | --- |
| Without the option, no request for 10 seconds | Pixel 5, Samsung M21 | As before: the stack of the Pixel ended the link 6 times in the 10 seconds, 1.0 second after it was made (the first time, with the discovery on it: 1.8 seconds) (`idle_timeout=1`, `l2c_link_timeout`); the Samsung made it again each time. No event for JS |
| Option 10 000 ms, first request after 8 seconds | Pixel 5, Samsung M21 | The hold was there 28 ms after the link (`idle_timeout=65535, is_active=1`). No end of the link in the 8 seconds. The read worked (74 ms). `centralConnection` came at that read, not before |
| Option 5000 ms, no request for 10 seconds | Pixel 5, Samsung M21 | Hold after 27 ms; let go 5.002 seconds later (`idle_timeout=1`); the stack ended the link 1.0 second after that. The Samsung made the link again 0.7 seconds later, and the new link got a new hold (33 ms). The read after the 10 seconds worked. No event for JS before the read |
| Option 5000 ms, no request for 8 seconds | Samsung M21, Pixel 5 | The link ended 6.2 seconds after it was made (the 5 seconds of the hold and 1 more): the central got `connectionState` `disconnected`, `remote`, and its read got `NOT_CONNECTED`. No event for JS on the Samsung. (Android 12 without the option kept such a link for 10 seconds: with the option the link of a central that makes no request ends after the time) |
| The normal pair run with the option on (5000 ms) | both directions, each also at MTU 23 | 4 of 4 passed |

The end of a hold that is let go at once (`BluetoothLeHold`). Test apps in which every hold of a new link is
let go in the same call that made it (the worst case), one with the end of a hold as it was before
(`disconnect()` + `close()` at once), one with `BluetoothLeHold`. The stack log of the Pixel shows a hold as
`idle_timeout=65535, is_active=1` and its end as `idle_timeout=1, is_active=0`.

| Check | Peripheral, central | Result |
| --- | --- | --- |
| The end as it was before | Pixel 5 (Android 14, patch level 2023-11), Samsung M21 | 2 of 3 holds were never ended: the link stayed held while the app ran, and the read of the central after 3 seconds worked on a link that the module had let go. 1 of 3 ended after 4 ms (the answer of the Bluetooth service came before the call) |
| With `BluetoothLeHold` | Pixel 5, Samsung M21 | 4 of 4 holds ended 4 to 5 ms after the client connected; the stack ended the link after that; a central that then made a request got its hold as a central |
| The end as it was before | Samsung M21 (Android 12), Pixel 5 | 4 of 4 holds ended by the phone itself (`unregisterClient` 20 to 50 ms after `registerClient` in its Bluetooth log): this phone does not have the fault |

### Done: 2026-12-04, the end of a client (holds and connections of the central role)

Commit `118ede6f9`: no client of the module has a handler, and a client is ended at the moment the module lets
go of it and again when the stack still tells about it. Pixel 5 (Android 14, patch level 2023-11) and Samsung
M21 (Android 12). The Pixel writes the calls of `BluetoothGatt` to its log, which shows each step.

| Check | Phones | Result |
| --- | --- | --- |
| The normal pair run, both directions, each also at MTU 23 | Pixel 5, Samsung M21 | 4 of 4 passed (the notifications in 17 parts came in order) |
| `connect()` whose client is let go in the same call (a test app) | Pixel 5 central, Samsung M21 peripheral | 3 of 3: `close()` did nothing (`unregisterApp() - mClientIf=0`), the client was registered 1 ms later and CONNECTED 0.25 to 0.5 seconds later; at that word the module ended it (`cancelOpen()`, `close()`, `unregisterApp() - mClientIf=7`). Nothing stayed connected |
| A hold that is let go in the same call (a test app) | Pixel 5 peripheral, Samsung M21 central | 6 of 6 holds ended. In 5 of them the first end did nothing and the end at the first word worked (5 to 40 ms later); in 1 the first end worked. The hold of the central after its first request stayed, as it must |
| `connect()` that JS stops while the connection is on its way | Pixel 5 central | The connection is cancelled at once (`cancelOpen()` after `onClientRegistered()`), no connection is made. (With the rule of before, "end only after the first word", the phone made the connection 0.7 seconds later and ended it then: that rule was replaced) |

Not done for the option: an iPhone as central or peripheral (iOS has no code for it); a link of another app at
the moment of the advertisement (a watch); 8 links at the same time.

### Not done

- The limits that need an attacker: 256 devices in one scan (`scanFull`), 200 scan events in a second, 200
  notifications in a second (`valuesDropped`), a long write of more than 64 parts, a GATT server that is
  closed and opened again in the same moment (the identity check of its callbacks). Unit tests, and for the
  identity checks the jest tests that read the source.
- Services that the module ended while Bluetooth was off on an iPhone (the app must be in front for it, and
  iOS has the switch only in Settings).
- A permission question of an xApp page (its WebView) at the same moment as the Bluetooth question. The camera
  question of React Native was used; it goes the same way through the activity.

Not done, other:

- iOS to iOS, and older OS versions (iOS 15 to 26; Android 13, 15, 16) and phones of other makes.
- Bluetooth off on an iPhone while the app is in front (not possible without leaving the app, see above).
- The "not supported" reasons other than `osVersion` on a real device (no radio; a binary without the module):
  unit tests only. Android 8 to 10 on a real phone (Android 11 was checked).
- The iOS permission question with its final text (the phones showed the question with an earlier text; the
  text is a string in `Info.plist`).
- A pairing question of the OS: none came in any run (the runs had nobody at the phones, and all passed). The
  list of bonded devices of the phones was not compared before and after.
- A phone that cannot advertise; more than one central on one peripheral at the same time; more than one
  connection of one central.
- Distance: all runs were at 0.5 to 2 m.
- Long sessions and battery use.

### Steps for more phones

A throwaway build with a temporary hook that is not in the repository. Android: its own application id, so that
the app on the phone is not touched. iOS: only on a phone that the owner named for it.

1. Before any question: `getState()`, `startScan()` → `PERMISSION_REQUIRED`, no question on the screen.
2. `requestPermission()`: the question shows; allow. Run it again: no question.
3. Phone A: `addService` (a fixed value, a value that JS answers, a writable one, one with `notify`), then
   `startAdvertising` with a name of 9 to 13 bytes. Phone B: `startScan` with the service UUID: write down the
   time, `name`, `localName`, the UUIDs and `rssi`, and compare them with what A advertised.
4. B: `connect`, `discover`, `requestMtu`; read both values; write 5, 300 and 512 bytes and read them back;
   write without response; `subscribe`; A sends notifications, also a message in parts. Compare the bytes on
   both sides.
5. A does not answer one read: B gets an error after about 3 seconds, A gets `requestTimedOut`.
6. B: `disconnect()`. Then the same with A and B in the other roles.
7. Faults, one at a time, during a read loop of B: Bluetooth off on A; the app of A to the background; the app
   of A ended; the same three on B. Write down what each side reports and after how many seconds. No crash,
   and no call that stays without an answer.
8. Leave a connection without traffic for 20 seconds, then read.
9. At the end: remove the test build, and switch Bluetooth back to what it was.
