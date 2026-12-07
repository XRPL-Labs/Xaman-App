# Feature tests (issue #745)

Settings → Advanced → 7 fast taps on the version (with developer mode on) → Developer settings → **Feature tests**.

Each row opens one test page for a native module that no other screen of the app uses yet. With these pages the
module can be checked on a real phone with the store build.

| Page | Folder | Screen name | End-to-end feature (if the page gets one) |
|---|---|---|---|
| Bluetooth LE | `Bluetooth/` | `AppScreens.Settings.FeatureTests.Bluetooth` | `e2e/25_feature_test_bluetooth.feature` |
| NFC transport | `NfcTransport/` | `AppScreens.Settings.FeatureTests.NfcTransport` | `e2e/26_feature_test_nfc_transport.feature` |
| Age range | `AgeRange/` | `AppScreens.Settings.FeatureTests.AgeRange` | `e2e/27_feature_test_age_range.feature` |
| Passkeys | `Passkeys/` | `AppScreens.Settings.FeatureTests.Passkeys` | `e2e/28_feature_test_passkeys.feature` |
| Vault store | `VaultStore/` | `AppScreens.Settings.FeatureTests.VaultStore` | `e2e/29_feature_test_vault_store.feature` |
| Post-quantum engine | `PostQuantum/` | `AppScreens.Settings.FeatureTests.PostQuantum` | `e2e/30_feature_test_post_quantum.feature` |

## The contract: a page changes only its own folder

The six pages are built at the same time, each in its own pull request. So that these pull requests never touch the
same file:

- **A page edits only the files in its own folder** (its view, its styles, its index, its test in `__tests__`, and new
  files there: helpers, texts, more tests).
- **A page does not edit a shared file.** Shared files are: `pages.ts`, `index.ts`, `components/` and `__tests__/` of
  this folder, `README.md`, the developer panel (`../DeveloperSettingView.tsx`), `src/screens/index.ts`,
  `src/common/constants/screens.ts`, the locale files, `e2e/24_developer_panel.feature` with its steps
  (`e2e/step_definitions/developerPanel.js`), and `e2e/support/featureOrder.js` with its test.
- All six screens are registered already (screen name, list of screens, row on the panel). A page keeps:
  - the default export of its `index.ts` (the view class) and the name of its view file;
  - `static screenName` of the view;
  - the root test id (`viewTestID` of its entry in `pages.ts`); the frame `FeatureTestScreen` sets it.
  - the line `<FeatureTestScreen page={...}>` as the root of what it renders.
- **No work at import.** The app loads the code of all six pages at its start, for every user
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
