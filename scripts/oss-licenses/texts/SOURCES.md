# Where the licence texts in this folder come from

`scripts/oss-licenses/manual.json` names these files. The generator (`scripts/oss-licenses.js`) takes every other
text from the installed packages, the pods and the Android archives.

## Fixed texts (one text for every user of the licence)

| File | Source |
|---|---|
| `Apache-2.0.txt` | https://www.apache.org/licenses/LICENSE-2.0.txt |
| `CC0-1.0.txt` | https://github.com/spdx/license-list-data, `text/CC0-1.0.txt` |
| `MPL-2.0.txt` | https://github.com/spdx/license-list-data, `text/MPL-2.0.txt` |
| `UFL-1.0.txt` | https://github.com/spdx/license-list-data, `text/Ubuntu-font-1.0.txt` |
| `Unlicense.txt` | https://github.com/spdx/license-list-data, `text/Unlicense.txt` |

## Texts of one project (`upstream/`)

The component ships without its licence file. The text is the licence file of its source repository, at the
version that the app uses where the repository has a tag for it.

| File | Source | Version |
|---|---|---|
| `aes-fixsliced.txt` | https://github.com/aadomn/aes, `LICENSE` | master |
| `android-ripple-background.txt` | https://github.com/skyfishjy/android-ripple-background, `LICENSE` | master |
| `bolts-android.txt` | https://github.com/BoltsFramework/Bolts-Android, `LICENSE` | 1.4.0 |
| `boost.txt` | `LICENSE_1_0.txt` of the boost pod | 1.83.0 |
| `bouncycastle-1.76.txt` | https://github.com/bcgit/bc-java, `LICENSE.html` (as text) | r1rv76 |
| `brotli.txt` | https://github.com/google/brotli, `LICENSE` | v1.0.0 |
| `bs58.txt` | https://github.com/cryptocoinjs/bs58, `LICENSE` | master |
| `double-conversion.txt` | `LICENSE` of the DoubleConversion pod | 1.1.6 |
| `expo.txt` | https://github.com/expo/expo, `LICENSE` | sdk-51 |
| `fmt.txt` | `LICENSE.rst` of the fmt pod | 9.1.0 |
| `fresco.txt` | https://github.com/facebook/fresco, `LICENSE` | v3.6.0 |
| `giflib.txt` | the `COPYING` file of giflib (https://github.com/mirrorer/giflib) | master |
| `glog.txt` | `COPYING` of the glog pod | 0.3.5 |
| `hermes.txt` | https://github.com/facebook/hermes, `LICENSE` | hermes-2024-06-03-RNv0.74.2-bb1e74fe1e95c2b5a2f4f9311152da052badc2bc |
| `infer.txt` | https://github.com/facebook/infer, `LICENSE` | main |
| `libjpeg-turbo.txt` | https://github.com/libjpeg-turbo/libjpeg-turbo, `LICENSE.md` | 2.1.5.1 |
| `libyuv.txt` | https://chromium.googlesource.com/libyuv/libyuv, `LICENSE` | main |
| `metro.txt` | https://github.com/facebook/metro, `LICENSE` | v0.80.3 |
| `protobuf.txt` | https://github.com/protocolbuffers/protobuf, `LICENSE` | v3.21.12 |
| `qrcodegenerator.txt` | the notice at the head of `ios/Xaman/Libs/UI/QRCodeView/QRCodeGenerator/QRCodeGenerator.h` | |
| `react-native-action-sheet.txt` | https://github.com/yfuks/react-native-action-sheet, `LICENSE` | master |
| `react-native-blur.txt` | https://github.com/Kureev/react-native-blur, `LICENSE` | master |
| `react-native-haptic-feedback.txt` | https://github.com/junina-de/react-native-haptic-feedback, `LICENSE` | master |
| `react-native-keychain.txt` | https://github.com/oblador/react-native-keychain, `LICENSE` | master |
| `react-native-vision-camera.txt` | https://github.com/mrousavy/react-native-vision-camera, `LICENSE` | v4.6.4 |
| `realm-core-third-party-notices.txt` | https://github.com/realm/realm-core, `THIRD-PARTY-NOTICES` | c2552e1d (14.12.0, the commit that realm 12.13.0 names) |
| `shortcutbadger-notice.txt` | https://github.com/leolin310148/ShortcutBadger, `LICENSE` | master |
| `spongycastle-1.58.txt` | https://github.com/rtyley/spongycastle, `LICENSE.html` (as text) | sc-v1.58.0.0 |
| `toast.txt` | the notice at the head of `ios/Xaman/Libs/UI/ToastView/UIView+Toast.h` | |
| `yoga.txt` | https://github.com/facebook/yoga, `LICENSE` | v1.19.0 |

## Notes (`notes/`)

A component that names a licence and has no licence text at any place: the entry in the app shows a short note
with the facts, not a text that somebody made up.
