# Testing

## Unit tests
`make test` runs the unit test suite.

Our tests are written using [Jest](https://facebook.github.io/jest/).

To write a test, place a Javascript file with the `.test.ts` suffix in the
`__tests__` directory inside of any subfolder of `/src`. The test will be
automatically picked up by the test runner.

## End to End tests
The e2e suite uses [Detox](https://github.com/wix/Detox) with [Cucumber](https://github.com/cucumber/cucumber-js):
features in `e2e/*.feature`, steps in `e2e/step_definitions`, hooks in `e2e/support`. It drives the real
Xaman backend and the Xahau testnet, so it needs internet.

### The whole suite, the same way every time
`scripts/e2e/run-suite.sh` runs the suite on iOS Release and then on Android Release, each on its own throwaway
clone and its own new simulator or emulator, and writes one outcome for the round:

```bash
E2E_AVD=<avd name> E2E_IOS_RUNTIME=com.apple.CoreSimulator.SimRuntime.iOS-26-5 scripts/e2e/run-suite.sh --name my-round
```

`--only ios|android` runs one platform, `--rounds 3` runs everything three times to show that the result repeats,
`-- e2e/01_setup.feature e2e/02_generate_account.feature` runs some features. A feature needs the ones before it
that it builds on: at least 01 and 02, and feature 05 also needs 04 (02 and 03 add a token, 04 removes it, 05 adds
it again). `e2e/support/featureOrder.js` has these rules; a selection that breaks one stops before anything is
built or started, with a text that names the missing feature (`E2E_FEATURE_ORDER_CHECK=no` turns the check off,
for an app that is already in the state those features leave). The round's outcome is in
`~/Code/e2e-runs/results/<name>/outcome.txt`.

### Throwaway runs
`scripts/e2e/run-throwaway.sh ios|android [--debug] [--cleanup] [-- ./e2e/03_import_account.feature]`
(or `make test-e2e-throwaway PLATFORM=android ARGS="--debug"`) is one run on one platform:
- clones the checkout (APFS copy-on-write) to `~/Code/e2e-runs/clones.noindex/xaman-e2e-<name>`, without the
  release keystore. The `.noindex` folder keeps Spotlight (and Time Machine) away from the clones: indexing each
  new clone loaded the machine for the whole run;
- creates its own simulator (`Xaman-e2e-<name>`) or starts its own read-only emulator on a free port 5556–5584.
  It never uses emulator-5554 (AVD Xaman_API36) or a USB phone;
- builds and installs fresh. Android builds Release with its release test APK by default; `--debug` runs its own Metro;
- waits when another run is going on the same machine: two runs next to each other make both slow and change
  their timing (`E2E_PARALLEL=yes` runs anyway);
- starts the tests on a quiet machine: it waits until the CPU is mostly idle for half a minute
  (`E2E_QUIET_MAX_SECONDS`, default 600). A simulator that just booted for the first time keeps the whole machine
  busy for minutes, and the app is then several times slower;
- stops a run whose log stays silent for 20 minutes (`E2E_STALL_MINUTES`);
- leaves everything in `<clone>/.e2e-artifacts` and copies what is worth keeping to
  `~/Code/e2e-runs/results/<name>/`, so the clone can be deleted (`--cleanup` does that, with the simulator).

### What a run does about a failure
A failure that comes from timing must not need a person. In this order:
1. **Android, a tap that did not arrive.** A tap is an injected touch and now and then one is lost. The step after a
   tap knows what the screen looked like before it: when the screen it waits for stays away and nothing changed for
   8 seconds, a Next, Back or tab tap is sent once more. A button that signs, submits, confirms or toggles is never
   tapped twice (`e2e/helpers/androidTapCheck.js`).
   Before a tap the on-screen keyboard has to be gone when it covers the target. "Is it up" is read from `dumpsys`
   and from the UI dump, because one of the two was wrong in full runs. Escape normally closes it; when Escape does
   nothing, the keyboard's own Done key is tapped. When nothing closes it, the step fails with that reason: a tap is
   never sent onto a keyboard (it would hit a key, which is how a Next tap got lost).
2. **A second attempt.** A failed scenario is tried once more at once, after the app is restarted (`E2E_RETRY`,
   default 1).
3. **A rerun of the story.** When a scenario still failed, the features are run once more from the first one on a
   clean app (iOS: an erased simulator), up to the last feature with a failure (`E2E_RERUN_FAILED=no` turns it off).
   The suite is one story, so one failure usually takes the scenarios that build on it with it.

`outcome.txt` says how the run went, with the code, device, Node version and machine load it ran on:

| Result | Meaning |
|---|---|
| `passed` | every scenario passed at its first attempt |
| `passed, with scenarios that needed a second attempt` | they are listed; look at why |
| `passed on the rerun (failed in the first run)` | the first run's failures are listed; look at why |
| `failed` / `failed (also in the rerun)` | a real failure |

The exit code is 0 for the first three, so read the outcome and not only the code. What helped is written down:
`tap-checks.txt` (taps sent a second time), `text-entry-fallbacks.txt` (text that needed another route),
`keyboard-fallbacks.txt` (a keyboard that Escape did not close),
`tap-effects.tsv` (how long each tap took to show). Every failed attempt leaves a folder in `failures/` with the
error, the screenshots of the last steps and, on Android, the UI dump, the last taps, keyboard and focus state and
the device log.

To prove the recovery itself, faults can be injected (`e2e/helpers/faultInjection.js`): `E2E_DROP_TAP` withholds
taps, `E2E_FAIL_SCENARIO` fails a scenario once, for a whole run, or always, and `E2E_KEEP_KEYBOARD`,
`E2E_IME_DUMPSYS_BLIND` and `E2E_IME_ESCAPE_DEAD` together make the keyboard fault of the full runs. Never for a run
whose result counts.

### When something goes wrong
- A step fails after 2 minutes unless it sets its own timeout. A step still running after 1 minute leaves a
  `STALLED-…` screenshot.
- After a failed scenario the app is restarted and unlocked, and the run goes on (`DETOX_CONTINUE_ON_FAIL=no`
  stops at the first failure). If the app cannot be restarted twice in a row, the Android device goes offline, or
  the set-up (feature 01) failed, the remaining scenarios are not run.
- Preflight before Detox starts: network, a booted simulator, and an Android emulator that is online, booted and
  on a port adb tracks (with a warning under 4 GB RAM).

### Environment
| Variable | Meaning |
|---|---|
| `DETOX_CONFIGURATION` | `ios.e2e+xaman.ios`, `android.e2e+xaman.android.arm64` (Release) or `android.e2e+xaman.android.debug.arm64` (Debug + Metro) |
| `ANDROID_SERIAL` | the emulator to use. Android configs match only this serial, and every adb call in the helpers uses it |
| `E2E_USB_SERIAL` | the adb serial of the USB phone for the device `android.attached.usb` (a Debug build that is on the phone already). Not set: that device matches no phone, so a run with it finds no device. No serial is kept in the repository. The throwaway runner does not read it: it takes the phone from `--usb SERIAL` |
| `E2E_IOS_SIMULATOR` | simulator name for `ios.e2e` (default `Xaman-e2e`) |
| `DETOX_REINSTALL=yes` | install the freshly built app first |
| `DETOX_REUSE=yes` | keep the installed app and its state (split runs). After feature 05 also set `E2E_PASSCODE=958347` |
| `E2E_ARTIFACTS_DIR` | screenshots and logs (default `e2e/artifacts`) |
| `E2E_CRED_FILE` | faucet account file (default: one per artifacts directory, in the temp directory) |
| `E2E_RETRY` | attempts after the first for a failed scenario (default 1) |
| `E2E_RERUN_FAILED=no` | no rerun of the story after a failed run |
| `E2E_FEATURE_ORDER_CHECK=no` | no check that the selected features have the features before them that they need |
| `E2E_TAP_REPEAT=no`, `E2E_TAP_CHECK=no` | Android: never send a tap twice / do not look at the screen around taps |
| `E2E_PARALLEL=yes` | do not wait for another run on this machine |

### Android Release builds
`./gradlew app:assembleRelease app:assembleAndroidTest -DtestBuildType=release` builds the release app and its
test APK. `-DtestBuildType=release` adds Detox's app rules and `android/app/proguard-e2e.pro` to R8. Store builds
never set it, so their R8 rules and output are unchanged.

## Type checking with TypeScript
Use [Typescript](https://www.typescriptlang.org/) to find and prevent type related issues.

## Linting
`make check-style` checks the codebase against our linting rules. We're using
the AirBnB [ES6](https://github.com/airbnb/javascript) and [React](https://github.com/airbnb/javascript/tree/master/react) style guides.


## Cosoms

- Run cosmos server
```bash
npm run cosmos
```

- Uncomment following line in `<rootDir>/index.js`
```js
import './.cosmos/cosmos.app';
```

- Comment out all other lines and Start your application again

## Screens on regular iPhones, old against new

For a change that touches sizes, spacing or the layout of every screen (as the iPhone Duo work did): proof that
nothing moved on the phones that were right before. The same set-up flow runs with two builds on a freshly erased
simulator; each screen is saved and then compared pixel by pixel.

```bash
# once: two simulators for this (they are erased at each run), and WebDriverAgent for the simulator
xcrun simctl create cmp-se "iPhone SE (3rd generation)" com.apple.CoreSimulator.SimRuntime.iOS-27-2
xcrun simctl create cmp-max "iPhone 17 Pro Max" com.apple.CoreSimulator.SimRuntime.iOS-27-2
(cd "$E2E_WORK/wda" && xcodebuild build-for-testing -project package/WebDriverAgent.xcodeproj \
    -scheme WebDriverAgentRunner -destination "generic/platform=iOS Simulator" -derivedDataPath dd-sim \
    CODE_SIGNING_ALLOWED=NO)

# two Release simulator builds: one of the commit before the change, one of the change
#   xcodebuild -workspace ios/Xaman.xcworkspace -scheme Xaman -configuration Release -sdk iphonesimulator \
#       -derivedDataPath ios/build
for sim in cmp-se cmp-max; do
    scripts/e2e/compare-screens.py $sim old <old checkout>/ios/build/Build/Products/Release-iphonesimulator/Xaman.app
    scripts/e2e/compare-screens.py $sim new <new checkout>/ios/build/Build/Products/Release-iphonesimulator/Xaman.app
    scripts/e2e/compare-screens-diff.py $sim   # exit code 1 and diff-*.png when a screen differs
done
```

The flow: onboarding, the passcode screens (with the pin pad), the terms, the home screen with the tab bar, and
settings. The clock of the status bar is fixed, so two runs of the same build give the same pictures. Run it on a
machine that does nothing else: a busy machine makes the tap tool time out. `compare-screens-diff.py` needs Pillow.

**More than one WebDriverAgent on a machine.** `compare-screens.py` and `ipad-walk.py` start a WebDriverAgent for
their simulator on the port `$E2E_WDA_PORT` (default 8100). A WebDriverAgent that is started without a port and
finds 8100 taken listens on the next free port and says nothing; a script that then asks on 8100 gets the answer
of the other agent, and its taps go to the simulator of that agent. So the scripts stop at their start (before
the simulator is erased) when something answers on the port already, they start the agent with that port, they
stop when the process of the agent has ended, and they take the agent for ready only when its own log tells
that port (`scripts/e2e/wda_simulator.py`; its tests: `python3 scripts/e2e/__tests__/wda_simulator_test.py`).
Give each run on one machine its own port: `E2E_WDA_PORT=8131 scripts/e2e/compare-screens.py …`.

Result for the iPhone Duo change (pull request 549, with pull request 551): 9 screens on each of the two simulators,
0 differing pixels against the 5.4.0 build.
Result for the iPad change (issue 553): the same, 0 differing pixels against the 5.4.0 build.

## The app on an iPad: a walk with a picture of each step

The app is an iPhone app that an iPad runs in a window (`docs/ipad.md`). For a change that touches the layout, the
orientation or the window: the same walk with two builds, on a simulator that is erased first.

```bash
xcrun simctl create walk-ipad "iPad (A16)" com.apple.CoreSimulator.SimRuntime.iOS-27-2
xcrun simctl create walk-ipad-pro "iPad Pro 13-inch (M5)" com.apple.CoreSimulator.SimRuntime.iOS-27-2
for sim in walk-ipad walk-ipad-pro; do
    # old, and then the new build installed over it (an update keeps the window of the app)
    scripts/e2e/ipad-walk.py $sim old <old checkout>/ios/build/Build/Products/Release-iphonesimulator/Xaman.app \
        <new checkout>/ios/build/Build/Products/Release-iphonesimulator/Xaman.app
    scripts/e2e/ipad-walk.py $sim new <new checkout>/ios/build/Build/Products/Release-iphonesimulator/Xaman.app
done
```

The walk: fresh install, set-up, the lock screen, the window as small and as large as the system lets it be (with a
start of the app in the small one), landscape while the app runs, a start in landscape, and the lock screen while
the iPad turns. It needs WebDriverAgent as above. Look at the pictures: there is no pixel comparison here, because
the old build is wrong on an iPad on purpose. One walk takes about 10 minutes (the lock screen only comes after the
lock time of 1 minute, four times).
