# Age range

A native module that asks the app store for the age range of the user, on iOS and Android, with one JS API.
Issue 590.

Some regions have laws that make an app ask the app store for the age range of its user. The store APIs for
this are native only. This module is the bridge, so that a feature can be written in JS later and can change
with an OTA update.

The module is **dormant**: no screen and no service of the app uses it; only its test page in the developer
panel does (issue 745), after a tap of the user on that page. No code of it runs until JS calls it.
The app asks the user nothing at start-up.

| Part | File |
| --- | --- |
| JS API | `src/common/libs/ageRange.ts` |
| iOS | `ios/Xaman/Libs/Common/AgeRange/` |
| Android | `android/app/src/main/java/libs/agerange/` |
| Tests | `src/common/libs/__tests__/ageRange.test.ts`, `ios/XamanTests/AgeRangeTest.swift`, `android/app/src/test/java/libs/agerange/` |

## What the stores give

| | iOS | Android |
| --- | --- | --- |
| API | Declared Age Range framework (`AgeRangeService`) | Play Age Signals API (`com.google.android.play:age-signals`) |
| From | iOS 26.0 | Android 8.0 (the minimum of the app) with Google Play services and the Play Store |
| Answer | A range with a lower and an upper age, and who gave the age | The same |
| Who decides | The user, or the parent or guardian of a child in a Family Sharing group, in a sheet of iOS. In a region where the law sets it, iOS gives the range without a question | The user in a sheet of Google Play, or the parent in Family Link. In a region where the law sets it, Google Play gives the range without a question |
| The ranges | Set by the ages in the request (`ageGates`); the law of a region can set other ranges | 0-12, 13-15, 16-17, 18+, or the ranges set in the Play Console; not set by the request |

The answer is a range, never a date of birth. The stores keep the answer of the user and can give it again
without a new question. The user changes it in the settings of the store account, not in the app.

## JS API

```ts
import { AgeRange, AgeRangeStatus, isAtLeast } from '@common/libs/ageRange';

if (await AgeRange.isAvailable()) {
    const result = await AgeRange.requestAgeRange(); // asks for the one age 18

    if (result.status === AgeRangeStatus.SHARED) {
        const adult = isAtLeast(result, 18); // true, false, or undefined when the range does not say
    }
}
```

`isAvailable()` — the device can be asked: iOS 26 and later; Android with Google Play services. It shows
nothing and uses no network. `true` does not say that a request will give a range. Never rejects.

`requestAgeRange(options?)` — asks the store. The OS can show its own sheet; the app shows nothing itself.
Call it from a screen that is in front: when the app is not in front (the app state is not `active`), the result
is `error` / `NO_SCREEN` and the store is not asked, on iOS and on Android. Never rejects: each outcome is a result.

| Option | Use |
| --- | --- |
| `ageGates` | iOS only. One to three ages that divide the ranges, lowest first, two years or more apart, each from 2 to 18. Default `[18]`. Android does not take ages from the app |

| `status` | Fields | Meaning |
| --- | --- | --- |
| `shared` | `lowerBound?`, `upperBound?`, `source`, `sourceDetail?` | The store gave a range. No `upperBound`: the highest range (for example 18 and older). No `lowerBound`: under the lowest asked age |
| `declined` | | The store gave no range: the user, or the parent or guardian, did not share it. Android: also when Google Play gives no range without a question (seen on a phone with Google Play and no licence tester account: the answer came after 37 ms, with no sheet). So `declined` is not always "the user said no" |
| `notAvailable` | `reason` | There is no answer, and a second try does not change that soon |
| `error` | `code`, `message?` | The request failed. `message` is for a log line, not for the user |

`source`: `self` (the user gave the age), `guardian` (a parent or guardian gave or manages it), `confirmed`
(the store checked it: payment card, identity document or another method of the store), `unknown`.
`sourceDetail` is the value of the platform (for example `TIER_D`, `guardianDeclared`).

| `reason` | Meaning |
| --- | --- |
| `NOT_SUPPORTED` | This OS version, this device or this app binary has no age range API |
| `NO_STORE` | Android: no Google Play Store or no Google Play services |
| `STORE_OUTDATED` | Android: the Play Store or Play services is too old |
| `NOT_FROM_STORE` | Android: the app did not come from Google Play |
| `ACCOUNT` | The account on the device cannot share an age range |
| `VERIFICATION_REQUIRED` | Android: the law of the region makes a checked age necessary, and the user has not done the check in the Play Store yet |
| `SERVICE` | The OS or the store said "not available" without a cause. On iOS this is also the answer for a build without the entitlement, and on a simulator |

| `code` | Meaning |
| --- | --- |
| `INVALID_OPTIONS` | The JS or native bridge rejected the options before asking the store |
| `IN_PROGRESS` | A request is open already |
| `NO_SCREEN` | No screen of the app is in front to show the sheet on. The JS layer checks the app state before it asks (both platforms); the native part of iOS also checks for a screen to show the sheet on, that of Android checks that the app has a screen |
| `NETWORK` | No network, or the store did not answer |
| `FAILED` | All other failures |

`isAtLeast(result, age)` — `true` when the lower age of the range is `age` or more, `false` when the upper age
is under `age`, `undefined` in all other cases. `undefined` is not "no": the caller decides what it does then.

### Rules of the module

- A value of the native side that the wrapper does not know becomes an `error` result. It never becomes a
  shared range.
- The module does not store the answer and sends it nowhere. It writes no log line with the range. The caller
  gets the result and that is all.
- One request at a time: a second call while one is open gives `error` / `IN_PROGRESS`. The module sets no time
  limit: the sheet of the store can stay open as long as the user wants. A reload of JS frees the request on
  Android; on iOS the open sheet must close first.
- The module is looked up at the first call, not at import. An older app binary (a newer JS bundle over the
  air) has no module: `isAvailable()` is false, the request gives `notAvailable` / `NOT_SUPPORTED`.

## What the user sees

Nothing, until JS calls `requestAgeRange`. Then:

- iOS: a sheet of iOS that names the app and asks to share the age range. A user who set "always share" or
  "never share" sees no sheet. In a region where the law sets it, there is no question.
- iOS, the first time for an Apple Account: iOS shows its own explanation first ("Age-Appropriate Experiences
  in Apps", with Continue, Update Birthday and a close button). "Continue" turns Age Range for Apps on for that
  account, on all its devices. A user who closes the explanation shares nothing: iOS 27.2 then gives the app
  "not available", so the result is `notAvailable` / `SERVICE` and not `declined`.
- iOS, while the app is locked: the sheet of iOS is under the lock screen of the app. The user sees it after the
  unlock, and the request waits until then. Call `requestAgeRange` when the app is unlocked.
- Android: a sheet of Google Play, only for an account without supervision and with the setting "ask". After
  some refusals Google Play stops the sheet and answers "not shared".

The store pages of the app do not change by this module.

## Account steps for the owner

### Apple

The API needs the entitlement `com.apple.developer.declared-age-range` (Boolean, true). The entitlement needs
the capability on the App ID, and the provisioning profile must have it. No request form and no approval of
Apple.

State: the capability is on for the App ID of the app (2026-12-06), and the key is in
`ios/Xaman/Xaman.entitlements`. A build with automatic signing and `-allowProvisioningUpdates` gets a new
profile with the key by itself (shown with a development-signed build). A profile that was made before the
capability does not have the key: a build that cannot make a new profile fails at signing.

For another App ID (another bundle identifier, another team), in this order:

1. developer.apple.com > Account > Certificates, Identifiers & Profiles > Identifiers > the App ID >
   Capabilities > tick **Declared Age Range** > Save.
2. Make the profiles again (with automatic signing Xcode does this at the next signed build).
3. Only then build with the key. **A signed build with the key and without step 1 fails at signing.**

The key does no harm on an iOS that does not know it: a build with the key starts on iOS 16.

App Review: Apple's age assurance Q&A says that the App Review process does not change. The capability needs
no approval.

### Google

Nothing is necessary for the module to work.

- Optional: Play Console > the app > **Age signals** > Custom age ranges. Up to three ages, two years or more
  apart, a change is possible once a year. The default ranges have the age 18 already.
- The terms of the API: the answer may only be used to give age-appropriate content and experiences as the law
  asks. Not for advertising, marketing, user profiles or analytics.
- Data safety form: the library collects no data.

## Tests

| What | How |
| --- | --- |
| JS wrapper | `src/common/libs/__tests__/ageRange.test.ts` (a mock of the native module) |
| Android, without Google Play | JVM tests with `FakeAgeSignalsManager` of the library: shared, not shared, verification necessary, each error code |
| Android emulator (Google APIs image) | The request gives `notAvailable` / `STORE_OUTDATED`: the image has only a small Play Store that does not know the API. It shows the path of a device where Google Play cannot answer, in a Release build |
| Android, live | A build with the real package name on a phone with a Google account that is a licence tester of the Play Console account (Play Console > Setup > License testing). Without that a sideloaded build gets `NOT_FROM_STORE` |
| iOS, without the system | XCTest `AgeRangeTest`: the options, the results, the one request at a time rule, each system value and error |
| iOS simulator | The request gives `notAvailable` / `SERVICE`, with and without the entitlement: the simulator has no age range to share. It shows that nothing crashes; it cannot show `shared` or `declined` |
| iOS, real phone, no sandbox account | iPhone with iOS 27.2 and a build with the entitlement: `isAvailable()` true, the request shows the explanation sheet of iOS; close gives `notAvailable` / `SERVICE`. iPhone with iOS 16.7: the app starts, `isAvailable()` false, `notAvailable` / `NOT_SUPPORTED` |
| iOS, live | A real iPhone with iOS 26.2 or later and a build that has the entitlement. Settings > Developer > Sandbox Apple Account > Manage > Age Assurance, then choose a case. Needs a Sandbox Apple Account (App Store Connect > Users and Access > Sandbox) |

## Limits

- The module answers one question: the age range. Not built: the check "does the law of the region of this
  user make the question necessary" (iOS `isEligibleForAgeFeatures` / `requiredRegulatoryFeatures`, Android
  `getApplicableAgeFeatures`), the approval of a parent for a significant change of the app (iOS PermissionKit,
  Android significant change status), and the notice that a parent took the approval back (server
  notifications of both stores).
- The age comes from what the user or a parent told the store. Only the source `confirmed` says that the store
  checked it.
- iOS: when the user grows into the next range, the API can give the old range until the next anniversary of
  the declaration.
- Android: the API is in beta. Google switches old library versions off (the request then gives an error), so
  the library version needs a look at each release.
- Android: no Google Play Store (for example a Huawei phone without Google services) = not available.
- Which regions apply to the app, from which date, and what the app must do with the answer is a legal
  decision. That decides if and when JS uses this module.
