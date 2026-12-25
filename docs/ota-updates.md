# Over-the-air updates

Xaman can receive JS-only updates over the air (self-hosted, signed expo-updates; every store build is its own
runtime).

The documentation lives in the backend repository, which is private:
**[XRPL-Labs/Xaman-API](https://github.com/XRPL-Labs/Xaman-API), [`docs/ota-updates.md`](https://github.com/XRPL-Labs/Xaman-API/blob/master/docs/ota-updates.md)**.
It covers how updates work, what may ship over the air, publishing, store builds and troubleshooting.

This page has the parts that live in this repository: which certificate a build trusts, and what the app does when
the datastore on a device is newer than the bundle that runs.

## Which updates a build accepts

A build runs an update only when the update is signed. The build configuration says which signature it accepts.
There are two modes. A build has exactly one, the same on iOS and Android, and
[`scripts/ota/check-config.js`](../scripts/ota/check-config.js) (pre-commit hook and the endpoints check) refuses
anything else.

| | Single certificate | Certificate chain |
|---|---|---|
| File in this repository | `certs/ota-certificate.pem` | `certs/ota-root-certificate.pem` |
| What the build embeds | The code signing certificate | A root certificate. It can not sign an update |
| Who signs an update | The key of that certificate | The key of a signing certificate that the root issued |
| What the server sends | The update and its signature | The update, its signature and the signing certificate |
| New signing key | Needs a new store build | Needs no new build: the root issues a new signing certificate |
| iOS, `ios/Xaman/Expo.plist` | `EXUpdatesCodeSigningMetadata` keyid `main` | keyid `root`, `EXUpdatesCodeSigningIncludeManifestResponseCertificateChain` true |
| Android, `AndroidManifest.xml` | `CODE_SIGNING_METADATA` keyid `main` | keyid `root`, `CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN` true |

A store build keeps the mode it was built with: the configuration is part of the native build, and an update can not
change it (`ota-rules.json` refuses `ios/**`, `android/**` and `certs/**`). So a build with the single certificate
keeps taking updates signed with that certificate, also after later builds use a chain.

### What expo-updates checks in chain mode

Read from expo-updates 0.25.28 (`ios/EXUpdates/CodeSigning/`, `android/.../updates/codesigning/`) and tested on an
iOS simulator and an Android emulator with release builds.

- The app puts its embedded root after the certificates from the server and checks that chain. The root is the only
  trust anchor. Nothing is fetched from the network.
- Every certificate, the root too, must be inside its validity period at the moment of the check.
- The root must be self-signed, must be a CA and must have the key usage "certificate sign".
- The first certificate must have the key usage "digital signature" and the extended key usage "code signing". A
  response without a certificate leaves the root as the first certificate. The Xaman root has neither usage, so such
  a response is always refused.
- The signature of the update must be made with the key of the first certificate (RSA, SHA-256).
- The root in this repository has path length 0: no certificate between the root and the signing certificate is
  accepted.
- A certificate can name an Expo project. The Xaman certificates do not.
- There is no way to call a signing certificate back. It stops being accepted when its validity period ends.

`check-config.js` refuses a root that does not fit: not a CA, no path length 0, a root that could sign an update
itself, an RSA key under 3072 bits, a test certificate.

### Put a root certificate in the build

```
node scripts/ota/set-root-certificate.js <root certificate .pem>
```

The script takes the public certificate only (a file with a private key is refused). It checks the certificate,
writes `certs/ota-root-certificate.pem`, removes `certs/ota-certificate.pem`, sets the certificate, the keyid and the
chain setting for both platforms, and runs `check-config.js`. It prints the SHA-256 of the root: compare it with the
value from the machine that made the root. Then commit the changed files. The next store build is a chain build;
`scripts/ota/build-record.js` writes that into its build record, and the publish tooling signs for it with the
signing key under that root.

The keys, where they are kept, and the steps to make and replace them are in the backend repository
(`docs/ota-certificate-chain.md`).

### Tests

- `scripts/ota/__tests__/checkConfig.test.js` (Jest): the check and the switch on good and bad configurations, with
  certificates made for the run.
- The device test (release builds on a simulator and an emulator against a local server: a good update, each kind of
  refused update, a new signing certificate without a new build, the store version coming back after a bad update)
  is part of the backend repository (`tools/ota/chain-test`).

## The datastore schema and updates

The datastore (Realm) holds the accounts and settings of the user. Its schema and its migrations are JS
(`src/store/models/schemas`, one folder per schema version), so they are part of a bundle. A bundle opens a
datastore of its own schema version, and it migrates an older one. It can **not** open a datastore of a higher
schema version: Realm refuses that file.

A device gets into that state when the bundle that runs is older than the one that last wrote the datastore:

- an update that raised the schema version is revoked or rolled back: the device goes back to the bundle of its
  store build;
- the launch watchdog reverts such an update on one device (three launches that did not get healthy);
- a developer leaves such a test update ("Back to the public version");
- a build with an older bundle is installed over a newer one (for example an older TestFlight build).

### The rules

1. **An update does not change the datastore schema.** [`ota-rules.json`](../ota-rules.json) forbids it
   (`src/store/models/schemas/**`, `src/store/storage.ts` and the other stored formats), and the signer refuses such
   an update. A schema change ships with a store build. This is the rule today.
2. If the rule is ever relaxed for one update: **an update that raised the schema version is never revoked and
   never rolled back. It is replaced by a newer update that keeps that schema version** (fix forward). The same
   goes for every later update and for the next store build: the schema version of what devices get never goes
   down.
3. Before devices go back to another bundle, compare the two commits:

   ```
   node scripts/ota/schema-version.js --check-rollback --from <commit devices run now> --to <commit they go back to>
   ```

   Exit code 0: the schema version does not go down. Exit code 1: do not go back, with the reason. The commit of a
   store build is in its build record (`gitCommit`), next to the schema version of its bundle
   (`datastoreSchemaVersion`, written by [`scripts/ota/build-record.js`](../scripts/ota/build-record.js)).
   `node scripts/ota/schema-version.js [--commit <rev>]` prints the schema version of a checkout or a commit.

### What the app does: "Update needed"

Since issue 608 the app sees this state before it opens the file (`Storage.runMigrations` in
[`src/store/storage.ts`](../src/store/storage.ts) reads the schema version of the file and stops with
`DatastoreNewerThanCodeError`). The guard is JS: it works from the bundle of the store build that has it, which is
the bundle a device goes back to.

- Nothing opens, migrates, changes or deletes the file. Reading the schema version does not change one byte of it
  (an attempt to open it with the lower version does write to the file, which is what happened before).
- The search for a second storage key in the keychain does not run for this state, and when the first key was the
  wrong one, the state is still reported after the right key is found.
- The app shows one screen, "Update needed" (`src/screens/Global/UpdateRequired`), in the language and the colours
  of the device. There is no alert, and no way to reset or wipe the app from this state. The rest of the app does
  not start (no service, no other screen), so the screen does what it needs from them itself: on Android it takes
  the launch image away.
- The screen asks the update server for the newest GA update at once, and again when the user taps "Try again",
  when the app comes back from the background, and when the app starts again. When a new update comes, the app
  downloads it and restarts into it. A version with the schema version of the file (or a higher one) opens the
  datastore with all its data.
- Each of these requests carries two more parameters, `ota-schema-file` and `ota-schema-code` (the schema version
  of the datastore file and the highest one of the bundle). So the server can see devices in this state; the
  healthy mark alone would hide them. No other request has them. The app sends them; a server that does not read
  them answers as before.
- A look that gets no answer in 90 seconds counts as failed, so the button and the look after a return to the app
  work again.
- An automated test run (Detox) that gets to this screen does not ask the server, as on a normal start.
- Without a network, or when there is no update yet, the screen stays and says so.
- A build without over-the-air updates (a debug build) only tells the user to install the newest version. The same
  goes for a start in which expo-updates turned itself off because it could not read its own files.

An update only reaches builds of its own runtime (a runtime is one store build). So:

| State | What repairs it |
|---|---|
| The bundle of a store build runs, the datastore is from an update of the same store build | A newer update for that store build with the schema version of the datastore or higher, or a newer store build with it |
| An older build was installed over a newer one | An update for the installed build with that schema version (possible only when rule 1 is relaxed), or a build with it |
| A test update with a schema change was left | A GA update or a build with that schema version. The screen never installs a test update |

### The launch watchdog

The native safety net (`XamanOta`, `OtaRecoveryModule`) counts the launches of a downloaded update that end without
`markHealthy`; at three, the next launch wipes the downloaded updates, runs the bundle of the store build and never
takes that update again on this device. Launches of the bundle of the store build are never counted.

- The "Update needed" screen marks the launch as healthy when it is drawn (`UpdateService.onUpdateRequired`, called
  by the screen): the bundle works, it is the datastore that it can not open. Without this, a downloaded update that shows the screen would be reverted
  and refused for good after three launches, while the store bundle behind it can not open the datastore either.
- One restart per update. expo-updates reports an update as new each time a fetch ends with one that is newer than
  the bundle that runs, also when it is on the device already. So the device keeps the id of the update it
  restarted for (preferences, it survives the restart) and never restarts for that id again: when the restart does
  not start the update (its launch failed before, a damaged file), the screen stays and says that the update is on
  the device and that the user must close the app and open it again. Without this the same bundle could find the
  update again and restart without end. The note is taken away when the restart call itself fails (no restart
  happened) and at every normal start of the app, so the same update can restart the app at a later time. This is a second line: expo-updates 0.25.28 does not offer an update again whose
  start failed (`CheckForUpdateProcedure`, both platforms), and it turns itself off for a start in which the files
  of the newest update are gone. In the device runs neither case made a loop, also on the build before this note
  was added; a case in which only the note stops the loop was not made on a device (unit test only).
- An update that throws at its start ends the app when the app restarts into it (on Android once more at the next
  start). After that the bundle of the store build runs and shows the screen. This is the same for every update
  that throws at start.
- An update that comes and still can not open the datastore shows the screen again and does not restart again.
- A rollback directive is taken as always (it applies on the next start), but it never restarts the app.
- The restart is `Updates.reloadAsync`. On iOS it is not a launch for the watchdog (the count is made at process
  start). On Android it is: the count is made for every new JS context, so the update that the app restarts into
  starts with count 1 and is healthy when its first screen is up, as after a new start.
- On Android the navigation library starts the root screen that was up once more in the new JS context, before the
  app has registered a screen, so the name of the update-needed screen is registered (empty) at the first moment of
  every start (`Application.run`).
- When the screen can not be shown at all, a plain alert stands in for it: it takes the launch image of Android
  away, marks the launch as healthy, asks for the update once (with the two schema parameters), and its one
  button ends the app. A new update is downloaded and runs from the next start; the alert makes no restart
  (on Android a restart leaves the alert on the screen, over the app that works again). No wipe there either.
- The watchdog can cause the state: an update that raised the schema version and then did not get healthy is
  reverted on that device, and the device then needs another update (the reverted one is refused there). This is
  the reason for rule 2.

### Tests

- `src/store/__tests__/integration/newerSchema.test.ts` (Jest, real Realm files): a file one version newer than the
  code is reported, with the same bytes before and after; the newer code opens it again with its data; the second
  storage key; first start, same version, migration from an older version and a wrong key as before.
- `src/services/__tests__/UpdateService.test.ts`, `src/screens/Global/UpdateRequired/__tests__`,
  `src/__tests__/appUpdateRequired.test.ts`: the update check of the screen, the screen, and the start-up flow.
- `scripts/ota/__tests__/schemaVersion.test.js`: the schema version of a checkout and a commit, and the rollback check.

