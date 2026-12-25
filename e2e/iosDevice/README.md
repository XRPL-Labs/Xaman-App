# e2e on a physical iPhone

Detox drives iOS simulators only. For an iPhone on USB the same feature files and steps run through
[WebDriverAgent](https://github.com/appium/WebDriverAgent) (WDA), the XCUITest server of the Appium
project.

| File | What it is |
|---|---|
| `register.js` | Loaded first by cucumber for a phone run. From then on `require('detox')` gives `detox.js`. |
| `detox.js` | The part of the Detox API that the steps use, sent to WDA. |
| `wda.js` | The HTTP client for WDA. |
| `aliases.js` | Test IDs that a phone does not show on their own, and the group that stands in for each. |
| `readBack.js` | Whether typed text arrived, also for a field whose text the app changes itself. |

A simulator or Android run never loads these files.

## Run

```bash
scripts/e2e/run-throwaway.sh ios --device <UDID> --app <signed Xaman.ipa or .app>
```

- Xaman on the phone is replaced by that build and its data is deleted.
- Nothing is built for a phone. The build must be signed with a profile that includes the phone
  (an ad hoc export of a store archive, or a development build).
- The phone: on USB, unlocked, trusted, Developer Mode on.
- iOS 17 or later goes through Xcode (`devicectl`). For iOS 16 see below.

## WebDriverAgent, once per phone

In `$E2E_WDA_DIR` (default `$E2E_WORK/wda`), in a Terminal window of the desktop session (signing
needs the unlocked login keychain):

```bash
npm pack appium-webdriveragent && tar xzf appium-webdriveragent-*.tgz
xcodebuild build-for-testing -project package/WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
  -destination "id=<UDID>" -derivedDataPath dd \
  DEVELOPMENT_TEAM=<team id> CODE_SIGN_STYLE=Automatic PRODUCT_BUNDLE_IDENTIFIER=<a bundle id of the team> \
  -allowProvisioningUpdates
```

The runner starts it on the phone for a run and stops it afterwards.

## An iPhone with iOS 16

The device services of a current Xcode (`devicectl`) are for iOS 17 and later. The runner sees the
iOS version of the phone and takes another route for an older one. The command is the same.

Needed on the Mac:

- `ios-deploy` and `iproxy` (Homebrew: `ios-deploy`, `libimobiledevice`). The runner finds the phone
  with `ios-deploy -c`, installs the app with `ios-deploy` (an `.ipa` is unzipped first) and reaches
  WDA through `iproxy` on a free local port (`E2E_WDA_URL=http://127.0.0.1:<port>`).
- An Xcode with device support for iOS 16 (Xcode 16.x has
  `Platforms/iPhoneOS.platform/DeviceSupport/16.x`), only for WDA. Build WDA with that Xcode (the
  command above, with `DEVELOPER_DIR=<that Xcode>/Contents/Developer` before `xcodebuild`). If that
  Xcode is not the selected one, give it to the runner:

```bash
E2E_WDA_DEVELOPER_DIR=/Applications/Xcode-16.app/Contents/Developer \
  scripts/e2e/run-throwaway.sh ios --device <UDID> --app <signed Xaman.ipa or .app>
```

The app itself comes from the current Xcode, as for every phone.

## What is different on a phone

WDA sees the accessibility tree, the same that VoiceOver uses. Detox sees every view.

- A group that is one accessible element (a button with its texts, a token row, a row of secret
  numbers, a mnemonic word row) hides the test IDs inside it. `aliases.js` names the group for an
  inner ID; a few steps have a branch for a phone (`process.env.E2E_IOS_DEVICE`).
- Text is typed with the keyboard of the phone, slowly (8 keys a second, a pause after the first
  character) and read back where the field shows it. Faster typing lost characters. A field that
  the app rewrites (a typed Bithomp URL becomes its account) is typed twice: the same part of the
  text after both tries counts as the app's doing.
- A real phone asks things a simulator does not: biometrics and notifications in the set-up.
- The attributes of an element are read with one request at a time. Seven requests at once lose a
  connection now and then (`ECONNRESET`) when WDA is reached through a USB port forward (`iproxy`), the
  way an iPhone with iOS 16 is reached.
- Skipped on a phone, and reported as skipped:
  - the camera permission cases (iOS has no way to take back the camera answer of one app from
    outside the phone);
  - the scenarios that end the process of an xApp page.
- The keychain outlives the app. The app starts its set-up again on a fresh install all the same.
