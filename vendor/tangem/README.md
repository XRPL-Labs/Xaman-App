# Tangem SDK recovery

These files are part of the application source. Keep them in Git, outside `node_modules`,
`ios/Pods`, Gradle caches and generated build folders. Do not put the binary files in Git LFS: a
normal checkout must contain the SDK even when the old vendor release cannot be downloaded.
No private keys, wallet data, credentials or application state are included.

## Versions and origin

- React Native wrapper: **2.3.1**, still installed by the existing npm lockfile.
- Android SDK: **3.7.2**, both `com.github.tangem.tangem-sdk-android:android` and `:core`.
  The AAR and JAR are **exact cached Jetifier transforms** from a previously working build.
  They are not claimed to be pristine JitPack downloads or rebuilt upstream binaries.
- iOS SDK: **3.4.0**, exact cached CocoaPods source with the existing ActivityIndicatorView
  compatibility change. The local podspec is the original CocoaPods 3.4.0 specification.
- No autofill for a card code. iOS: `UI/Views/Common/FloatingTextField.swift` (the access code and passcode
  fields) has one more modifier, the text content type `oneTimeCode`, so that iOS shows no "Passwords" key and
  makes no proposal to save a code. Android: the archive is unchanged; the app has its own copy of the two
  code-entry layouts (`android/app/src/main/res/layout/pin_code_request_layout.xml` and
  `pin_code_change_layout.xml`) with `android:importantForAutofill="noExcludeDescendants"`, and a test keeps
  them equal to the layouts of the archive in everything else.

`manifest.json` records sizes and SHA-256 for every SDK, metadata and licence file.
Android `.module` and POM files were recovered from Gradle's cached published variants:
Android API/runtime dependency counts are 0/15; core counts are 1/13. Requested versions,
variant attributes and scopes are retained. The original remote POM files were unavailable.
`provenance/android-cached-variants.json` preserves the exported requested metadata.
App-wide version conflict resolution and existing dependency forces remain in effect.

### Licence evidence

The XRPL Labs wrapper 2.3.1 tag commit
[`1b2bad24e5fb2b19c94f4ebea51c283602289e32`](https://github.com/XRPL-Labs/tangem-sdk-react-native/tree/1b2bad24e5fb2b19c94f4ebea51c283602289e32)
has commit date 2023-03-30 and already pins Android 3.7.2. The cached core JAR has
2023-03-28 ZIP entry timestamps. The Tangem Android source snapshot at
[`9073665c9aa9c37cf38b5c98056a2ed59afa9b80`](https://github.com/tangem/tangem-sdk-android/tree/9073665c9aa9c37cf38b5c98056a2ed59afa9b80)
(2023-03-29) has the included MIT licence. The upstream licence changed in 2025; that
current licence is not substituted for the MIT-era 3.7.2 release. The original 3.7.2 tag
is now absent, so its original release commit and pristine artifact hashes are unknown.

iOS 3.4.0's MIT licence and original source tag are recorded by the original CocoaPods
specification. The currently available upstream tag points to
`d2ab30b513d1058d98069ae9d661120c113b78ec`; it has since redacted author/comments in
many files. This snapshot preserves the earlier cached source and notices byte for byte,
including the already applied Color-initializer fix; the content type line above is the one later change. It does not replace it with rewritten
upstream source.

## Build and recovery

```sh
node scripts/check-tangem-sdk.js
npm ci
(cd android && ./gradlew assembleDebug)
(cd ios && pod install)
```

Android uses the committed Maven repository exclusively for these two Tangem coordinates.
The local metadata keeps all transitive dependencies; other Maven libraries still use
the application's usual repositories and caches. iOS CocoaPods uses the local source
pod directly. Neither platform downloads the Tangem native SDK. A normal clean checkout
still needs the other npm, Maven and CocoaPods dependencies. This is not a complete
air-gapped dependency mirror.

The post-install dependency check, both native build configurations and the dedicated CI
job verify the recovery manifest. Missing, edited or LFS-pointer SDK files fail early.
To recover after cleanup, restore `vendor/tangem` from the signed Git commit and run the
check again; do not fetch a different SDK version as a fallback.

For an intentional SDK upgrade, review its licence and native behavior, replace the
artifacts/source and their full metadata together, update the manifest and version pins,
and rerun the recovery tests plus both native builds. Do not regenerate hashes merely
to accept an unexplained mismatch.

## Notes from the review of this snapshot

- **Licence evidence for Android 3.7.2.** The archives hold no licence file, and the `<licenses>` entries in the
  two POM files here were written for this snapshot: they are not the upstream POM. Checked on 2026-11-27: the
  `LICENSE` file of the upstream commit named above (committer date 2023-03-29) is the MIT licence and is the same
  file, byte for byte, as `licenses/android-3.7.2-MIT.txt` here (SHA-256 `4cccf2693ce63f00…`). Upstream has no
  3.7.x tag any more, so this commit, one day after the dates in the JAR, is the nearest evidence there is. The iOS
  3.4.0 tree has its upstream `LICENSE` (MIT) in it.
- **The iOS compatibility fix is in this tree.** `TangemSdk/TangemSdk/UI/Views/Common/ActivityIndicatorView.swift`
  has no default value on the `Color` initializer (ambiguous with deployment target 14 and later). Before, the
  Podfile patched the downloaded copy under `Pods/` after each install; a local pod has no such copy. Keep the fix
  when the tree is replaced: without it the pod does not compile.
- **Every file under `vendor/tangem` has to be in `manifest.json`.** `scripts/check-tangem-sdk.js` fails on a file
  that is not listed, on a symlink, and on a manifest without the two archives and the pod spec. The pod compiles
  every `.swift` file of its tree, so an unlisted file would get into the app.
- **Other dependencies of the SDK are not here.** The 28 libraries the SDK needs (for example spongycastle and
  eddsa) still come from the public repositories, as before.
