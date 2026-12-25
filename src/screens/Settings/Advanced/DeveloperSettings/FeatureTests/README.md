# Feature tests (issue #745)

Settings → Advanced → 7 fast taps on the version (with developer mode on) → Developer settings → **Feature tests**.

Each row opens one test page. The first six pages are for a native module that no other screen of the app uses yet.
The next four are for the open real-phone checks of the issue list: they use a module or a helper that the app has
already, and they only read (see "The pages for the checks of the issue list" below). With these pages a check can
be done on a real phone with the store build, in a few taps.

| Page | Folder | Screen name | End-to-end feature (if the page gets one) |
|---|---|---|---|
| Bluetooth LE | `Bluetooth/` | `AppScreens.Settings.FeatureTests.Bluetooth` | `e2e/25_feature_test_bluetooth.feature` |
| NFC transport | `NfcTransport/` | `AppScreens.Settings.FeatureTests.NfcTransport` | `e2e/26_feature_test_nfc_transport.feature` |
| Age range | `AgeRange/` | `AppScreens.Settings.FeatureTests.AgeRange` | `e2e/27_feature_test_age_range.feature` |
| Passkeys | `Passkeys/` | `AppScreens.Settings.FeatureTests.Passkeys` | `e2e/28_feature_test_passkeys.feature` |
| Vault store | `VaultStore/` | `AppScreens.Settings.FeatureTests.VaultStore` | `e2e/29_feature_test_vault_store.feature` |
| Post-quantum engine | `PostQuantum/` | `AppScreens.Settings.FeatureTests.PostQuantum` | `e2e/30_feature_test_post_quantum.feature` |
| Biometrics | `Biometrics/` | `AppScreens.Settings.FeatureTests.Biometrics` | `e2e/32_feature_test_biometrics.feature` |
| Front record | `FrontRecord/` | `AppScreens.Settings.FeatureTests.FrontRecord` | `e2e/33_feature_test_front_record.feature` |
| Crypto primitives | `CryptoPrimitives/` | `AppScreens.Settings.FeatureTests.CryptoPrimitives` | `e2e/34_feature_test_crypto_primitives.feature` |
| Screen facts | `ScreenFacts/` | `AppScreens.Settings.FeatureTests.ScreenFacts` | `e2e/35_feature_test_screen_facts.feature` |

(31 is the feature of the node details: it was taken when the last four pages came.)

## The pages for the checks of the issue list

Each of these pages has a block "How to check" at its top: the row of the issue, the button, what a pass looks
like, and what to copy into the issue. Each one has a button that copies its results as text.

| Issue row | Page | Button | What the page uses (read only) |
|---|---|---|---|
| #727: the fingerprint prompt refuses a finger that the phone accepts (Huawei); the biometrics check on a second Android phone | Biometrics | "Check sensor", "Authenticate", "Copy results" | `isSensorAvailable` and `authenticate` of the biometric module (never `refreshAuthenticationKey`); the error that the app gets comes from `src/common/libs/biometric.ts` |
| #721: which system events move the counter; the sleep case on a real phone | Front record | "Read now", then the system event; "Copy log" | `GetFrontRecord`, `GetBootId`, `GetElapsedRealtime` of `src/common/helpers/device.ts`, and the events of the app state; not the lock service |
| #615: the crypto vectors on a vendor build; #621: the Argon2id times | Crypto primitives | "Run vectors", "Run timing", "Run the 64 MiB rows" (after a question), "Copy results" | `src/common/libs/cryptoPrimitives.ts` with a small set of the public vectors (`scripts/crypto-vectors/`) and fixed test inputs |
| #716: a real iPad, Split View, an external display | Screen facts | "Read snapshot", the window change; "Copy log", "Copy latest snapshot" | `getSnapshot`, `getStats`, `getLayoutRules` and the change event of `src/common/libs/screenFacts.ts`; never `setLayoutRules` |

Why each one changes nothing:

- **Biometrics:** the page calls the two functions of the native module that the JS layer of the app calls, with
  the same arguments. It calls them directly because the layer keeps only the code of an error, and the issue needs
  the raw error. Android: both calls only read the state of the sensor and of the key of the module. iOS:
  `isSensorAvailable` makes the key of the module when it is missing (as each start of the app does), and
  `authenticate` signs random bytes with that key. No call deletes or replaces a key, and the page reads or
  changes no setting. This is true for the app only: the phone counts each refused finger or face, and after some
  refused tries it blocks biometrics for a time (the lock-out of the system). The page says so.
- **Crypto primitives, the 64 MiB rows:** on Android the memory of such a call is in the heap of the app, so on a
  phone with a small heap limit the call can fail and an app that is short of memory can stop. These rows run only
  with their own button, after a question; "Run timing" runs the rows up to 46 MiB.
- **Front record:** the three native calls only read (Android `FrontRecord.read()`, `BootIdentity.read()`,
  `SystemClock`; iOS atomic loads and clocks). The page listens to the app state with a listener of its own.
- **Crypto primitives** and **Screen facts:** see the note at the top of each page.

## The contract: a page changes only its own folder

The six pages are built at the same time, each in its own pull request. So that these pull requests never touch the
same file:

- **A page edits only the files in its own folder** (its view, its styles, its index, its test in `__tests__`, and new
  files there: helpers, texts, more tests).
- **A page does not edit a shared file.** Shared files are: `pages.ts`, `index.ts`, `components/` and `__tests__/` of
  this folder, `README.md`, the developer panel (`../DeveloperSettingView.tsx`), `src/screens/index.ts`,
  `src/common/constants/screens.ts`, the locale files, `e2e/24_developer_panel.feature` with its steps
  (`e2e/step_definitions/developerPanel.js`), and `e2e/support/featureOrder.js` with its test.
- All screens are registered already (screen name, list of screens, row on the panel). A page keeps:
  - the default export of its `index.ts` (the view class) and the name of its view file;
  - `static screenName` of the view;
  - the root test id (`viewTestID` of its entry in `pages.ts`); the frame `FeatureTestScreen` sets it.
  - the line `<FeatureTestScreen page={...}>` as the root of what it renders.
- **No work at import.** The app loads the code of all pages at its start, for every user
  (`src/screens/index.ts`). So the files of a page do nothing at module level: no call of a native module, no
  `NativeEventEmitter`, no listener, no timer, no read of a constant of a native module. A page starts its work after
  the user opens it (`componentDidMount`, or a tap), and a native module that is not in the build must not stop the
  load of the page: get the module inside a function, and show its absence in a `ResultBox`.
- **End-to-end:** a page that gets an end-to-end feature uses the file name of the table above. Its number and its
  rule (`'01'`: developer mode on) are in `e2e/support/featureOrder.js` already, so the page does not edit that
  file. Its steps go into a new file of its own, `e2e/step_definitions/featureTest<Page>.js`. The feature starts on
  Home, opens the panel itself (the steps of `developerPanel.js` can be used: `I tap 7 times fast on
  'app-version-taps'`, `I bring the row '...' of the developer panel on screen`), and ends on Home with developer
  mode on. It does not go into `e2e/24_developer_panel.feature`: that feature only checks that the page opens (root
  test id) and that the back button goes back to the panel.
- If a page needs a change in a shared file, that change is a separate pull request before the pull request of the
  page.

## Shared parts (import, do not edit)

```tsx
import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';
```

- `FeatureTestScreen`: the frame of a page. It gives the header with the back button (test id `back-button`) and the
  name of the module, the root test id, and a scroll view (test id `<viewTestID>-scroll`).
- `ResultBox`: shows the raw result and the raw error of one call as text that the user can select and copy. Props:
  `testID`, `title`, `result`, `error`. Test ids: `<testID>` (box), `<testID>-result`, `<testID>-error`,
  `<testID>-empty`. Give the result and the error as the call gave them: the box makes the text (`formatRaw`).
- `formatRaw(value)`: the text that `ResultBox` shows. A string stays as it is; other values become JSON. An error
  shows its name, its message and all its own fields (for example `code`, `domain`, `userInfo`, `cause`), but not
  its stack. Bytes (`Uint8Array`, `ArrayBuffer`) show as `hex:…`, a `Map` as `{ "Map": [[key, value], …] }`, a `Set`
  as `{ "Set": […] }`. A long value is cut, with a note that gives the full length: a buffer after 4096 bytes, a
  text after 100 000 characters.
- `FEATURE_TEST_PAGES.<Page>`: the title and the test ids of a page.
- Rows, sections and switches: the page can use `SettingsSection` and `SettingsRow` from
  `@screens/Settings/SettingsSection` and the components of `@components/General`.

## Rules for every page

1. **Every user can reach these pages** (they are in the store app). A page never reads, shows or changes an
   account, a key, the vault of the user or a sign request. It works on test data of its own, with a fixed test name.
2. **NFC:** read commands only for a wallet card. A write goes only to an empty NDEF tag, after a question, and never
   to a wallet card.
3. **Raw values:** a page shows the raw result and the raw error of each call as text that can be copied
   (`ResultBox`), and has a test id on every control.
4. **JavaScript only:** no native change, no new dependency, no change of a patch.
5. **English texts only:** the texts of a test page are plain strings in the folder of the page. They do not go into
   the locale files (`src/locale`), and a page does not use `Localize.t` for a text of its own.
6. A dialog of the system uses the helpers of the app (`Prompt` of `@common/helpers/interface`, or `Alert.alert`), so
   that the rules of the lock screen hold (`@common/helpers/alertGate`).
7. A page ends what it started when the user leaves it (a scan, a session, a connection, a listener): in
   `componentWillUnmount`.

## Tests

- **The test of a page** is `<Page>/__tests__/<Page>TestView.test.tsx`. It belongs to the page: the page changes it
  and adds tests next to it. It renders the page, so it has the mocks that the page needs. The file of part 1 mocks
  `@theme`, `@services/StyleService`, `@common/helpers/navigator` and `@components/General` (only `Header`). A page
  that uses more must mock more there, for example: other components of `@components/General`, more values of
  `@theme`, `@locale`, a service, and each native module that it calls (`NativeModules.<Name>`, with the answers
  that the test needs).
- **The shared test** is `__tests__/featureTests.test.tsx` of this folder. It checks the list of pages, that each
  page has its folder, its screen name and its registration in `src/screens/index.ts`, the shared frame, and that
  `ResultBox` shows raw values. It must pass with every page, built or not. So it does not load the code of a page:
  what it must know about a page, it reads from the source text. A page does not need to change it.
- Each page is checked on real phones (the rows of issue #632).
