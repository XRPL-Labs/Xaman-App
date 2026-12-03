# Screen facts

A native module that gives JS the raw facts about the screen, the window and the device form, live, on iOS and
Android, with one JS API. Issue 606.

The module is **dormant**: no screen and no service of the app uses it. It is in the build so that the layout for
a new phone model can be made or corrected in JS and can change with an OTA update. The existing layout code
(`DeviceUtilsModule`, `SideSafeAreaView`, `src/common/helpers/`, `src/theme/sizes.ts`) does not use this module and
gives the same values as before.

| Part | File |
| --- | --- |
| JS API | `src/common/libs/screenFacts.ts` |
| iOS | `ios/Xaman/Libs/Utils/ScreenFacts/` (`ScreenFactsModule.m`, `ScreenFactsSnapshot.m`, `ScreenFactsReader.m`, `ScreenFactsChangeGate.m`, `ScreenFactsLayoutRules.m`) |
| Android | `android/app/src/main/java/libs/screenfacts/` (`ScreenFactsModule`, `ScreenFactsSnapshot`, `ScreenFactsReader`, `ScreenFactsNonSdkCheck`, `ScreenFactsChangeGate`) |
| Tests | `src/common/libs/__tests__/screenFacts.test.ts`, `ios/XamanTests/ScreenFactsTest.m`, `android/app/src/test/java/libs/screenfacts/` |

## Rules of the module

- **Facts only.** The native side gives each value as the OS gives it: numbers of enumerations stay numbers. It
  makes no decision ("this is a fold phone", "use this width"). Decisions are made in JS, where they can change
  with an OTA update. The names of the raw numbers are in `screenFacts.ts`.
- **One name, one unit, one form, on both platforms** (see "Units and forms").
- **Public API only.** Every field comes from an API that is in the documentation and the public headers of the OS
  (iOS 27.2 SDK, Android API 36). No private selector, no private key, no hidden API.
- **`null` means "the OS does not have it"**: an older OS version, a device without the part, or no window yet.
- **A number that is not finite is `null`** (JSON has no NaN and no infinity).
- API that came with iOS 26 and iOS 27 is called by its name at run time. The same binary works on an older iOS
  (the field is `null` there) and the files build with an older SDK. Before each such call the module checks that
  the method is there with the return type and the argument types of the public header.

## What "dormant" means here

- Nothing in `src/` imports `screenFacts.ts` (a jest test fails when a file does). The JS bundle of the app is the
  same with and without this change.
- The wrapper looks the native module up at each call, not at import.
- iOS: `ScreenFactsModule` has no constants and `requiresMainQueueSetup` is `NO`, so React Native makes the module
  object when JS first asks for it. It adds its observers and its hidden view when JS adds the first listener, and
  removes them with the last listener and at a reload. An XCTest checks that the running app has no instance.
- Android: `ScreenFactsPackage` is a `BaseReactPackage` with `needsEagerInit = false`: React Native makes the module
  object when JS first asks for it. The module has no `initialize()`. Its listeners exist only while JS listens,
  and the hinge sensor only while the app is also in front.
- No new permission, entitlement, manifest entry or `Info.plist` key. No new dependency.

What runs for every user without a call from JS (iOS only; Android runs nothing):

| When | What runs | With nothing stored |
| --- | --- | --- |
| The scene connects, and each time it becomes active (`SceneDelegate`, `keepPadWindowSize:`) | `restoreSceneSizeRestrictions:` (the first call keeps, in memory, the size restrictions that the system gave), then the native rule as before, then `applySceneSizeRestrictions:` (one read of the user defaults) | No value of JS: nothing is set. The native rule is the same code as before |
| UIKit asks for the orientations (`AppDelegate`) | `orientationMask` (one read of the user defaults) | 0: the native answer as before |
| `DeviceUtilsModule.padLayoutSize` (its constants at the start of JS, and the window size request) | `padShortSideMinOr:` and `padLayoutSize:` (one read each) | The native threshold and size as before |
| React Native starts, once per process (`AppDelegate`, before the bridge is made) | `launchIsKnown`: makes the identity of the launch (the update id that expo-updates launched, the build number, `uname`), adds ONE observer for `RCTJavaScriptWillStartLoadingNotification`, reads the user defaults once (a record of another launch is removed). Then `applyToScenes`: one read | No record: nothing is removed. No value of JS: `applyToScenes` calls nothing (no window size request, no "orientations changed") |
| Each start of the JS side (the first one right after the call above, and each reload): the observer | makes the identity of the launch again and compares it with the one it has | The same launch: nothing more. Another launch (a reload that starts an update): `launchIsKnown` + `applyToScenes` as above |

Nothing writes the user-defaults value until JS calls `setLayoutRules`, and nothing in the app calls it. So each
rule takes its own native value, as before, and no window, view or setting of the app is touched.

## JS API

```ts
import ScreenFacts, { InterfaceOrientation, SizeClass, VerticalBarEdge } from '@common/libs/screenFacts';
```

| Call | Result |
| --- | --- |
| `isAvailable()` | `boolean`. False in a binary without the module. |
| `getSnapshot()` | The facts of now (`ScreenFactsSnapshot`). `undefined` in a binary without the module. |
| `getSnapshotSync()` | The same, as the answer of the call itself (see "The form that answers at once"). |
| `addListener(handler, groups?)` | Calls `handler(snapshot)` at each change; `snapshot.changed` has the groups that changed. With `groups`, only for a change in one of them. Returns the function that removes the listener. |
| `getRoots()` | The roots of `read` on this platform. |
| `read(root, name)` | One public property by its name: `{ available: true, value, type }` or `{ available: false, reason }`. Never rejects. |
| `readValue(root, name)` | The value of `read`, or `undefined`. |
| `measureView(reactTag)` | One view: its rectangle in the window and on the screen, and the safe area on its four sides. See "One view". |
| `getLayoutRules()` | `{ supported, stored }`: the values this JS bundle gave for the native rules (iOS). |
| `setLayoutRules(rules)` | Gives values for the native rules (iOS). See "Layout rules". |
| `resetLayoutRules()` | Removes all values: the native values are used again. |
| `getStats()` | The work of the change event since the module was made: `signals`, `checks`, `events`, `checkMilliseconds`. For a check of the cost on a device. |
| `diff(before, after)` | Helper, no native call: the paths that differ between two snapshots (`'window.safeAreaInsets.top'`). |
| `pixelsPerLayoutUnit(snapshot)`, `pixelsToLayoutUnits(snapshot, value)` | Helpers: a size / rectangle / insets in pixels (a `…Px` field) in layout units. |
| `androidNavigationModeOf(snapshot)` | Helper: `'buttons'` or `'gesture'`, from the insets of the navigation bar (Android has no public value for it). |
| `verticalBarEdgeOf(snapshot)` | Helper: the decision of the native vertical bar rule, made from the raw trait value. |

### The change event

The native side sends the snapshot again when a value in it changes. It compares each new snapshot with the last
one it sent to this JS instance: there is no event without a change. The rules are in one class per platform
(`ScreenFactsChangeGate`), with the same unit tests on both.

- **`changed`.** Each event has `changed`: the names of the top-level groups of the snapshot that differ from the
  event before it (`['traits', 'window']`), sorted. The first event of a listener has every group.
- **JS must filter.** The snapshot has groups that are not about the layout: `process` / `power` (low power mode,
  thermal state), `accessibility`, `application` (foreground / background), `device` (the orientation of the
  device in the hand, also face up / face down). A change in one of them gives an event too. A listener for a
  layout gives its groups to `addListener(handler, ['window', 'traits', 'verticalBar', …])`, or looks at
  `changed`, and does no work for the other events.
- Many signals come for one change (a turn of the device changes the size, the safe area, the traits and the
  orientation; on Android a layout pass of the window comes at each frame of an animation). They are taken
  together: a look is at most once per 0.1 s (from the look before it), and one more look comes 0.4 s after a
  signal, for values that settle after an animation of the system. While the user drags the edge of a window
  (iPadOS), JS gets at most about ten events in a second, each with the size of that moment, and one at the end.
- The first listener gets one event with the facts of now. This is also so after a reload of the JS side, and
  when a listener comes again after the last one went (in the same JS instance).
- `seq` goes up each time the facts differ from the snapshot before, for `getSnapshot` and for the event. Two
  snapshots with the same `seq` have the same facts, with one exception: a hinge angle that moved less than 10
  degrees does not make a new `seq` (the two snapshots then differ in `hinge.angleDegrees` only). `seq` is kept for
  the life of the process.
- The signals are those of the OS (table below). A change that the app itself makes has no signal of the OS: a new
  root screen (`Navigation.setRoot`), another tab, a modal, a screen that hides the status bar. The facts under
  `rootViewController` (and `statusBar.hidden` on a phone where the safe area stays the same) are right in each
  snapshot, but no event comes for such a change alone: seen in a walk from the set-up screens to the home screen,
  where the tab bar came without an event. JS knows when it makes such a change: call `getSnapshot()` after it.
- The angle of a hinge changes all the time while a fold phone opens. It counts as a change when it is 10 degrees
  or more away from the angle of the last event that told a hinge change (so an angle that moves around one value
  gives no events); the status of the hinge (iOS) is compared as it is.
- A look that fails (an object of the system that goes away during the look) gives no event; the error does not
  reach the app.
- On Android the parts that are fixed are read once: the system features and the device for the life of the
  process, the supported modes of a display until a display signal.
- Android, the cheap first look: a look that only layout passes of the window asked for (a key that the user
  types, a frame of an animation) first compares what a layout pass can change (the place and size of the decor
  view, its window insets, the configuration) with the look before. When these are the same, no snapshot is built
  (`getStats().skippedLooks`). Every other signal (configuration, display, sensor, power, the window state of the
  app, resume, a new listener) gets the full look.
- Android: `screen` and `displays` hold the refresh rate and the mode of the display. A phone that changes its
  refresh rate (60 / 90 / 120 Hz) gives a display signal each time: a listener for `['screen']` gets an event for
  each such change. A layout listener does not need `screen` for that; the window is in `window`.
- The cost numbers of this module are from simulators and emulators (the pull request of issue 606), not from a
  phone. With a listener on: at rest no signal, no look and no event on both platforms. While the user types,
  iOS gives no signal; on Android the layout signals of the window end in the cheap first look.

Signals that the module listens to while JS has a listener:

| Platform | Signal |
| --- | --- |
| iOS | A hidden view of the module in the window of the app (see below): `safeAreaInsetsDidChange`, `layoutSubviews`, `layoutMarginsDidChange`, `traitCollectionDidChange`, `didMoveToWindow` |
| iOS | Key-value observing of `UIWindowScene.effectiveGeometry` (iOS 16) |
| iOS | `UIHingeInteraction` on that view (iOS 27.1) |
| iOS | Notifications: application and scene activation, scene connect / disconnect, window key / visible, device orientation, content size category, screen mode, power state, thermal state, the accessibility settings of the snapshot, status bar frame and orientation, `systemPrefersReducedResourceUsage` (iOS 27) |
| Android | `OnGlobalLayoutListener` and `OnLayoutChangeListener` of the decor view of the activity |
| Android | `ComponentCallbacks.onConfigurationChanged`, `DisplayManager.DisplayListener`, the window state listener of `AndroidWindowLayout`, activity resume |
| Android | The hinge angle sensor (when the device has one, while the app is in front), power save mode, thermal status |

iOS has no notification for the safe area or the size of a window: UIKit tells a view. So the module puts one
hidden view (`ScreenFactsProbeView`) behind all other views of the window of the app while JS has a listener. The
view draws nothing, takes no touch and is not an accessibility element. It is removed with the last listener and at
a reload. For a `getSnapshot()` without a listener the view is in the window only for the time of that call (the
corner radius of the display needs it). Android adds no view.

The hinge needs a listener on both platforms: the OS tells the hinge through a handler (iOS) or a sensor
(Android) a moment after the module starts to listen. A `getSnapshot()` without a listener has `hinge: null` (iOS)
or `hinge.angleDegrees: null` (Android), also on a fold phone. On Android the sensor is registered only while JS
has a listener and the app is in front (it stops at `onHostPause`); when it stops, the module forgets the angle, so
a later snapshot has `null` and never an old angle. After the app comes to the front the sensor tells the angle
again.

While JS has a listener, iOS generates device orientation notifications (`UIDevice.orientation` is "unknown"
without them). The module ends that with the last listener.

### The form that answers at once

`getSnapshotSync()` gives the snapshot as the answer of the call: for code that runs while the bundle loads (sizes
that are made at import, as `src/theme/sizes.ts` does today with the constants of `DeviceUtilsModule`). The JS
thread waits for the UI thread of the app during the call (5 to 45 ms on the simulators). Both platforms wait one
second at most and give `undefined` after that: seen once on Android, at the first start of the app on a loaded
machine, where `getSnapshot()` then answered. With a remote JS debugger the call is not possible: `undefined`. Code that uses this
form needs a path for `undefined`.

## The snapshot

Both platforms give one object with the same top form. The fields that only one platform has are in the tables of
that platform.

### Units and forms

- A length **without a unit in its name** is in **layout units**: points on iOS, dp on Android, the numbers of a
  React Native layout. `unit` has the name of the unit of the platform (`'pt'` / `'dp'`).
- A field or a group whose name **ends in `Px`** is in **pixels**, as the system gave it (`screen.nativeBoundsPx`,
  Android `window.boundsPx`, the group `insetsPx`). `screen.scale` is the number of pixels in one layout unit.
- Android `metrics`, `configuration` and a display mode keep the names of the Android API, which tell the unit
  (`widthPixels`, `screenWidthDp`, `physicalWidth`).
- An angle is in degrees and has it in its name (`hinge.angleDegrees`).
- Rectangles are `{ x, y, width, height }`, sizes `{ width, height }`, insets `{ top, left, bottom, right }`, on
  both platforms, also in the answers of `read`.

The fields that both platforms have:

| Field | Meaning |
| --- | --- |
| `platform` | `'ios'` or `'android'` |
| `seq` | See "The change event" |
| `unit` | `'pt'` or `'dp'` |
| `window.bounds`, `window.safeAreaInsets` | The size of the window, from 0, 0 on both platforms (its place is in `window.frameOnScreen`), and its safe area (all four sides). Android: the system bars and the display cutout together |
| `window.frameOnScreen` | The window in the coordinates of its screen (iOS: `-[UIView convertRect:toCoordinateSpace:]` with `UIScreen.coordinateSpace`; Android: the decor view, `getLocationOnScreen`) |
| `screen.bounds`, `screen.scale`, `screen.nativeBoundsPx` | The screen |
| `statusBar.hidden`, `statusBar.frame` | The status bar: its rectangle in the window, no height when it is hidden |
| `hinge.angleDegrees` | The hinge of a fold phone: 0 closed, 180 flat. `hinge` is `null` on a phone without one |
| `device.model`, `device.systemName`, `device.systemVersion` | The device |

### iOS

"Changes" tells when the value can change while the app runs. Each such change gives a change event.

**`window`**: the window of the app (`UIApplication.delegate.window`; the key window of the scene when the delegate
has none). `null` when there is no window.

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `bounds`, `frame` | `UIView.bounds`, `.frame` | all | turn, window resize (iPad), fold / unfold, split view |
| `frameOnScreen` | the bounds of the window in `UIScreen.coordinateSpace` (`-[UIView convertRect:toCoordinateSpace:]`) | 8 | the user moves or resizes the window (iPad), turn |
| `safeAreaInsets` | `UIView.safeAreaInsets` | 11 | turn, resize, fold / unfold, status bar, a root view controller that comes or goes |
| `layoutMargins` | `UIView.layoutMargins` | 8 | with the safe area |
| `isKeyWindow`, `isHidden`, `windowLevel` | `UIWindow` | all | another window becomes key (an overlay) |
| `hasRootViewController` | `UIWindow.rootViewController != nil` | all | reload of the JS side, `setRoot` |
| `layoutRegions.safeArea` / `.margins` / `.readableContent`, each `.none` / `.horizontal` / `.vertical` | `-[UIView edgeInsetsForLayoutRegion:]` with `+[UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:]` (and `margins…`, `readableContent…`); the three corner adaptations of `UIViewLayoutRegionAdaptivityAxis` | 26 | with the safe area |
| `barRegions.top` / `.left` / `.bottom` / `.right` | `-edgeInsetsForLayoutRegion:` with `+[UIViewLayoutRegion layoutRegionForBarOnEdge:]`: the bar of the system on that edge, with the default extent of the system | 27.2 | with the bars of the system |
| `reservedRegions.occlusion[]`, `.division[]`: `{ frame, margins, active }` | `-[UIView reservedRegionsOfKind:options:]` with `UIViewReservedRegionKind.occlusionRegionKind` / `.divisionRegionKind`, option "include inactive". A region that an element covers; a region where content should divide in two | 27.1 | fold / unfold, turn, resize |
| `cornerRadii.topLeft` / `.topRight` / `.bottomLeft` / `.bottomRight` | `-[UIView effectiveRadiusForCorner:]` of the window | 26 | - |
| `containerCornerRadii` (same four) | `-effectiveRadiusForCorner:` of the hidden view of the module, which fills the window and has the corner configuration `UICornerRadius.containerConcentricRadius` | 26 | window resize, fold / unfold |

**`scene`**: the window scene of that window. `null` when there is none. iOS has no safe area for a scene: the
safe area is a property of a view (`window.safeAreaInsets`).

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `activationState` | `UIScene.activationState` | 13 | foreground / background |
| `sessionRole` | `UISceneSession.role` | 13 | - |
| `windowCount`, `keyWindowIsAppWindow` | `UIWindowScene.windows`, `.keyWindow` | 13 / 15 | an overlay window |
| `bounds` | `UIWindowScene.coordinateSpace.bounds` | 13 | turn, resize, fold / unfold |
| `interfaceOrientation` | `UIWindowScene.interfaceOrientation` | 13 | turn |
| `effectiveGeometry.interfaceOrientation` | `UIWindowSceneGeometry` | 16 | turn |
| `effectiveGeometry.bounds` | `UIWindowSceneGeometry.coordinateSpace.bounds` | 26 | turn, resize |
| `effectiveGeometry.isInterfaceOrientationLocked` | `UIWindowSceneGeometry` | 26 | orientation lock of a view controller |
| `effectiveGeometry.isInteractivelyResizing` | `UIWindowSceneGeometry` | 26 | while the user drags the window edge (iPad) |
| `sizeRestrictions.minimumSize` / `.maximumSize` | `UISceneSizeRestrictions`. `null` when the system has no resizable scene for the app | 13 | the app sets them (`SceneDelegate.m`, "Layout rules") |
| `windowingBehaviors.closable` / `.miniaturizable` | `UISceneWindowingBehaviors` | 16 | - |

**`screen`**: the screen of the scene (`UIWindowScene.screen`).

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `bounds` | `UIScreen.bounds` | all | turn (not on a fold phone: see `docs/iphone-duo.md`) |
| `nativeBoundsPx`, `nativeScale` | `UIScreen.nativeBounds` (pixels), `.nativeScale` (the scale of the panel: differs from `scale` with Display Zoom) | 8 | - |
| `scale` | `UIScreen.scale` | 4 | - |
| `fixedBounds` | `UIScreen.fixedCoordinateSpace.bounds` (always portrait up) | 8 | - |
| `maximumFramesPerSecond` | `UIScreen` | 10.3 | - |
| `currentMode.sizePx`, `.pixelAspectRatio` | `UIScreenMode.size` (pixels) | all | screen mode |
| `referenceDisplayModeStatus`, `potentialEDRHeadroom` | `UIScreen` | 16 | - |
| `isMainScreen` | `screen == UIScreen.mainScreen` | all | - |

**`statusBar`**: `UIStatusBarManager` of the scene (iOS 13): `frame` (zero when hidden), `hidden`, `style`.
Changes: a screen hides the bar, turn, fold / unfold.

**`traits`, `sceneTraits`, `screenTraits`**: the trait collection of the window, the scene and the screen.

| Field | Source (`UITraitCollection`) | iOS |
| --- | --- | --- |
| `userInterfaceIdiom` | the idiom (an iPhone app on an iPad says "phone") | 8 |
| `horizontalSizeClass`, `verticalSizeClass` | size classes | 8 |
| `displayScale`, `displayGamut`, `forceTouchCapability` | | 8 / 10 / 9 |
| `layoutDirection` | | 10 |
| `userInterfaceStyle`, `userInterfaceLevel` | light / dark; base / elevated | 12 / 13 |
| `preferredContentSizeCategory`, `legibilityWeight`, `accessibilityContrast` | text size, bold text, increase contrast | 10 / 13 / 13 |
| `activeAppearance` | | 14 |
| `imageDynamicRange`, `sceneCaptureState`, `typesettingLanguage` | | 17 |
| `listEnvironment` | | 18 |
| `tabAccessoryEnvironment`, `splitViewControllerLayoutEnvironment`, `hdrHeadroomUsageLimit`, `resolvesNaturalAlignmentWithBaseWritingDirection` | | 26 |
| `systemPrefersReducedResourceUsage` | | 27 |
| `verticalBarEdge` | the edge where the system puts the vertical bar | 27.1 |

Changes: turn, resize, fold / unfold, split view, the appearance and accessibility settings of the user.

**`verticalBar`**: what the vertical bar rule of the app reads. The native rule (`DeviceUtils.m`,
`XamanVerticalBarEdge`) reads `UITraitCollection.verticalBarEdge` of a view and of the window, and takes 1 or 2 as
"a bar on that edge" and every other value as "no vertical bar". `verticalBarEdgeOf(snapshot)` makes the same
decision from `windowEdge`.

| Field | Source | iOS |
| --- | --- | --- |
| `windowEdge`, `sceneEdge`, `screenEdge`, `rootViewEdge` | `UITraitCollection.verticalBarEdge` of the window, the scene, the screen and the view of the root view controller | 27.1 |
| `systemTraitsAffectingVerticalBarEdge`, `systemTraitsAffectingVerticalBarEdgeCount` | `UITraitCollection.systemTraitsAffectingVerticalBarEdge`: the public names of the traits that the OS says the edge depends on (`UITraitLayoutDirection`), and how many traits it gave. The OS also gives traits without a public name: those names are left out | 27.1 |

**`rootViewController`**: `null` while the window has none (a reload of the JS side).

| Field | Source | iOS |
| --- | --- | --- |
| `className` | the class of `UIWindow.rootViewController` | all |
| `view.frame`, `view.frameInWindow`, `view.frameOnScreen`, `view.safeAreaInsets` | its view, when loaded | 11 |
| `additionalSafeAreaInsets` | `UIViewController` | 11 |
| `supportedInterfaceOrientations`, `prefersStatusBarHidden`, `preferredStatusBarStyle`, `prefersHomeIndicatorAutoHidden`, `preferredScreenEdgesDeferringSystemGestures` | `UIViewController` | 6 to 11 |
| `prefersInterfaceOrientationLocked` | `UIViewController` | 26 |
| `preferredVerticalBarBehavior` | `UIViewController` (`UIVerticalBarBehavior`: 0 automatic, 1 disabled) | 27.1 |
| `presented.className`, `.modalPresentationStyle`, `.view` | `presentedViewController` | all |
| `tabBarController.className`, `.view`, `.selectedIndex`, `.count` | the tab bar controller: the root, or a child of it | all |
| `tabBarController.selectedView.frame` / `.frameInWindow` / `.frameOnScreen` / `.safeAreaInsets` | the view of the selected tab: on a fold phone the vertical bar is in the safe area of this view, not in that of the window, in some states (`docs/iphone-duo.md`) | 11 |
| `tabBarController.tabBarMinimizeBehavior` | `UITabBarController` | 26 |
| `tabBarController.tabBar.frame`, `.frameInWindow`, `.safeAreaInsets`, `.hidden`, `.alpha`, `.translucent`, `.itemCount`, `.itemPositioning` | `UITabBar`: where the system draws the tab bar, and how large | all |

Changes: turn, resize, fold / unfold (with an event); a new root screen, another tab, a modal (no event of their
own: see "The change event").

**`hinge`**: `null` until the OS tells a hinge (a phone without one; iOS before 27.1; no listener). The OS tells
it a moment after the first listener: the first event of a listener has `null` on a fold phone too, and a change
event with the hinge follows.

| Field | Source | iOS |
| --- | --- | --- |
| `status` | `UIHinge.status` (`UIHingeStatus`: 0 unknown, 1 closed, 2 partially open, 3 fully open), from a `UIHingeInteraction` | 27.1 |
| `angleDegrees` | `UIHinge.angle` (radians in the OS; given in degrees) | 27.1 |

**`device`**

| Field | Source |
| --- | --- |
| `machine` | `uname()`: the hardware identifier (`iPhone18,1`). On a simulator: the machine of the Mac |
| `simulatorModelIdentifier` | Simulator only: the environment value `SIMULATOR_MODEL_IDENTIFIER`. `null` on a device |
| `model`, `localizedModel`, `systemName`, `systemVersion` | `UIDevice` |
| `userInterfaceIdiom` | `UIDevice.userInterfaceIdiom` |
| `orientation`, `isGeneratingDeviceOrientationNotifications` | `UIDevice.orientation`: 0 (unknown) until JS has a listener |
| `isMultitaskingSupported` | `UIDevice` |

**`process`** (`NSProcessInfo`): `isiOSAppOnMac`, `isMacCatalystApp`, `isLowPowerModeEnabled`, `thermalState`,
`operatingSystemVersion` (`{ majorVersion, minorVersion, patchVersion }`), `operatingSystemVersionString`,
`processorCount`, `activeProcessorCount`, `physicalMemory`. Changes: low power mode, thermal state.

**`application`** (`UIApplication`): `applicationState`, `supportsMultipleScenes`, `connectedSceneCount`,
`preferredContentSizeCategory`, `userInterfaceLayoutDirection`, `systemPrefersReducedResourceUsage` (iOS 27),
and `supportedInterfaceOrientationsForWindow`: the orientations the app answers for its window (`AppDelegate.m`).

**`accessibility`** (the `UIAccessibility…` functions): `isBoldTextEnabled`, `isReduceMotionEnabled`,
`isReduceTransparencyEnabled`, `isDarkerSystemColorsEnabled`, `isInvertColorsEnabled`, `isGrayscaleEnabled`,
`isVoiceOverRunning`, `isSwitchControlRunning`, `isAssistiveTouchRunning`, `shouldDifferentiateWithoutColor`,
`isOnOffSwitchLabelsEnabled`, `prefersCrossFadeTransitions`, `isGuidedAccessEnabled`.

**`infoPlist`**: what the build says about the window of the app, fixed for a build:
`UISupportedInterfaceOrientations`, `UISupportedInterfaceOrientationsIPad`, `UIRequiresFullScreen`, `UIDeviceFamily`,
`UIViewControllerBasedStatusBarAppearance`, `UIStatusBarHidden`, `UILaunchStoryboardName`,
`UIApplicationSupportsMultipleScenes`, `DTSDKName`, `DTPlatformVersion`, `MinimumOSVersion`.

**`layoutRules`**: `stored` (what JS gave, see "Layout rules"), `isPadDevice` and `padLayoutSize` (what the native
rule answers now).

### Android

`existing` holds what the layout classes of the app tell today; the module reads them and does not refresh or
change them.

| Field | Source | API | Changes |
| --- | --- | --- | --- |
| `density`, `metrics.*` | `Resources.getDisplayMetrics()`: `density`, `densityDpi`, `scaledDensity`, `xdpi`, `ydpi`, `widthPixels`, `heightPixels` | 1 | display size setting, another display |
| `window.bounds`, `window.boundsPx` | `WindowManager.getCurrentWindowMetrics().getBounds()`. `bounds`: its size in dp, from 0, 0 (as `UIView.bounds` on iOS). `boundsPx`: the rectangle of the system as it is, the window on its display in pixels | 30 | split screen, fold / unfold, turn, free-form resize |
| `window.maximumBoundsPx`, `screen.bounds`, `screen.boundsPx` | `WindowManager.getMaximumWindowMetrics().getBounds()` | 30 | fold / unfold, turn |
| `window.metricsDensity` | `WindowMetrics.getDensity()` | 34 | another display |
| `window.frameOnScreen`, `.frameOnScreenPx` | the decor view of the activity: `getLocationOnScreen()` and its size | 1 | split screen, free-form move / resize |
| `window.visibleDisplayFramePx`, `.layoutDirection` | the decor view of the activity | 1 | layout, keyboard |
| `window.isInMultiWindowMode`, `.isInPictureInPictureMode`, `.requestedOrientation` | `Activity` | 24 | split screen |
| `window.softInputMode`, `.layoutInDisplayCutoutMode` | `Window.getAttributes()` | 1 / 28 | - |
| `window.safeAreaInsets`, `.safeAreaInsetsPx` | the insets of the system bars and the display cutout together (`insetsPx.systemBarsAndCutout`) | 30 (older: system window insets) | with the insets |
| `insetsPx.source` | `'rootWindowInsets'` (`View.getRootWindowInsets()` of the decor view) or `'windowMetrics'` when the view is not attached | 23 / 30 | - |
| `insetsPx.types.<type>.insets`, `.insetsIgnoringVisibility`, `.visible` | `WindowInsets.getInsets(type)`, `getInsetsIgnoringVisibility(type)`, `isVisible(type)` for `statusBars`, `navigationBars`, `captionBar`, `ime`, `systemGestures`, `mandatorySystemGestures`, `tappableElement`, `displayCutout`, `systemOverlays` (35) | 30 | bars shown / hidden, keyboard, gesture navigation, turn, split screen |
| `insetsPx.types.<type>.boundingRects` | `WindowInsets.getBoundingRects(type)` | 35 | caption bar, bars |
| `insetsPx.byTypeBit` | `getInsets(1 << bit)` for bit 0 to 15, each bit that has insets: also a type this build has no name for | 30 | - |
| `insetsPx.stableInsets`, `.isRound`, `.isConsumed`, `.frame` | `WindowInsets` | 23 / 35 (`frame`) | - |
| `insetsPx.cutout.safeInsets`, `.boundingRects[]`, `.waterfallInsets`, `.pathPoints` | `DisplayCutout`: the safe insets, the rectangle of each cutout, the curved edges, and the outline of the cutout as points `[x, y, x, y, …]` (`getCutoutPath()`, at most 256 points) | 28 / 30 / 31 | turn, fold / unfold |
| `insetsPx.roundedCorners.topLeft` … : `{ radius, center }` | `WindowInsets.getRoundedCorner(position)` | 31 | turn, split screen |
| `insetsPx.privacyIndicatorBounds` | `WindowInsets.getPrivacyIndicatorBounds()` | 31 | - |
| `screen.displayId`, `.name`, `.state`, `.rotation`, `.flags`, `.refreshRate`, `.isValid`, `.isHdr`, `.isWideColorGamut` | `Display` of the activity | 1 to 26 | turn, another display |
| `screen.mode`, `.supportedModes[]`: `{ modeId, physicalWidth, physicalHeight, refreshRate }`; `screen.nativeBoundsPx` | `Display.getMode()`, `getSupportedModes()` | 23 | fold / unfold |
| `screen.cutoutPx`, `screen.roundedCornersPx` | `Display.getCutout()`, `Display.getRoundedCorner()` | 29 / 31 | fold / unfold |
| `screen.scale` | the density | 1 | - |
| `displays[]`: `{ displayId, name, state, flags, rotation, mode }` | `DisplayManager.getDisplays()` | 17 | a display comes or goes |
| `configuration.*` | `Configuration`: `screenWidthDp`, `screenHeightDp`, `smallestScreenWidthDp`, `densityDpi`, `orientation`, `screenLayout`, `uiMode`, `colorMode`, `fontScale`, `fontWeightAdjustment` (31), `keyboard`, `keyboardHidden`, `hardKeyboardHidden`, `navigation`, `touchscreen`, `layoutDirection`, `isScreenRound`, `isScreenWideColorGamut`, `isScreenHdr`, `isNightModeActive` (30) | 1 to 31 | every configuration change |
| `statusBar.hidden`, `.frame`, `.heightPx` | `WindowInsets` type `statusBars`: `frame` is the top of the window, as wide as the window and as high as the inset (0 when hidden); `heightPx` is the inset of the system as it is | 30 | bar shown / hidden |
| `hinge.angleDegrees`, `.maximumRangeDegrees`, `.sensorName` | the sensor `TYPE_HINGE_ANGLE`: 0 closed, 180 flat. `angleDegrees` is `null` until the sensor gave a value (the module listens to it while JS has a listener and the app is in front). `hinge` is `null` on a device without the sensor | 30 | fold / unfold |
| `animation.animatorDurationScale`, `.transitionAnimationScale`, `.windowAnimationScale` | `Settings.Global` (`ANIMATOR_DURATION_SCALE`, `TRANSITION_ANIMATION_SCALE`, `WINDOW_ANIMATION_SCALE`): 0 with "Remove animations"; `null` when the setting has no value (the system then uses 1) | 17 | the user changes the setting (seen at the next signal, as the app comes to the front) |
| `animation.areAnimatorsEnabled` | `ValueAnimator.areAnimatorsEnabled()`: the "reduce motion" of Android | 26 | the same |
| `features.<name>` | `PackageManager.hasSystemFeature()` for the hinge angle sensor, free-form windows, picture in picture, activities on secondary displays, PC, watch, television, automotive, touchscreen, portrait, landscape, window magnification | 1 | - |
| `power.isPowerSaveMode`, `.isInteractive`, `.thermalStatus` | `PowerManager` | 21 / 29 | power save mode, thermal status |
| `device.brand`, `.manufacturer`, `.model`, `.device`, `.product`, `.hardware`, `.systemVersion`, `.sdkInt`, `.codename` | `android.os.Build` | 1 | - |
| `existing.windowState` | `AndroidWindowLayout.currentWindowState()` (the payload of the event `androidWindowStateChanged`) | - | as that event |
| `existing.isFoldCapable`, `.foldLayout`, `.windowLayout` | `AndroidWindowLayout.isFoldCapable()`, `.phoneBox()`, `.windowBox()` (dp; the constants `androidFoldLayout` and `androidWindowLayout` of `DeviceUtilsModule`) | - | - |
| `existing.safeAreaInsets` | `SafeAreaInsets`: `statusBarHeightPx`, `navigationBarHeightPx`, `hasVirtualNavigation` | - | insets |

## One view

`measureView(reactTag)` gives the facts of one view of the app (the tag of `findNodeHandle`), in layout units:

| Field | iOS | Android |
| --- | --- | --- |
| `found` | `RCTUIManager viewForReactTag:` gave a view | `UIManager.resolveView(tag)` gave a view |
| `attached` | the view has a window | `View.isAttachedToWindow()` |
| `frameInWindow` | `-[UIView convertRect:toView:nil]` of its bounds | `getLocationInWindow()` and its size |
| `frameOnScreen` | its bounds in `UIScreen.coordinateSpace` | `getLocationOnScreen()` and its size |
| `safeAreaInsets` | `UIView.safeAreaInsets`: all four sides | the part of each side of the view that the insets of the window (system bars and cutout) cover: Android has no safe area of a view, so this is arithmetic on the two rectangles, with the meaning of the iOS value |
| `windowBounds` | the bounds of its window | the size of its root view |

`{ found: false }` for a tag that is not a tag, or that has no view. The other fields are `null` for a view that is
not in a window.

- React Native takes a view that only groups other views out of the native view tree on Android ("view
  flattening"): such a tag has no view, so the answer is `{ found: false }`. Give the view `collapsable={false}`.
- `frameInWindow` counts from the top of the window on both platforms. On Android, React Native's own
  `measureInWindow` leaves the status bar out (its `y` is less by the height of the status bar); on iOS the two
  give the same rectangle.
- A screen in an overlay of react-native-navigation is in a window of its own on iOS: the rectangle is in that
  window.

## Read by name

`read(root, name)` reads one public property of the OS by its name. Its purpose: a property that a later OS
version adds can be read without a store build.

**For public API only.** The name must be a property or getter that is in the public documentation of the OS.
iOS cannot tell a public name from a name that is not in its documentation: the native side refuses every name
that starts with an underscore and every getter without a property declaration, but the caller is the one who must
make sure that the name is public. An app that calls API that is not public can be refused by the stores. On
Android the check is best effort (API 28): a member that the system tells as not part of the public SDK is refused
(`notPublicApi`), under each of its names (`type` and `getType`). The system can stop to tell a member after a
first permitted use of it in the process, so the caller must make sure of the name there too.

Not given through `read`, on purpose: on iOS the properties that every object has (`description`,
`debugDescription`, `hash`, `superclass`, and what categories put on `NSObject`, such as the accessibility texts;
the texts hold pointer addresses); on Android the SIM country and network codes of the configuration (`mcc`,
`mnc`: `notAllowed`).

`root` is one of a fixed list (`getRoots()`): objects of the screen, the window, the scene, the traits and the
views only. The application, the device, the process and the view controllers are no roots.

| iOS root | Object |
| --- | --- |
| `screen`, `screenMode` | `UIScreen` of the scene, its `currentMode` |
| `window`, `keyWindow` | the window of the app, `UIWindowScene.keyWindow` |
| `windowScene`, `sceneGeometry`, `sizeRestrictions`, `windowingBehaviors`, `statusBarManager` | `UIWindowScene` and its `effectiveGeometry`, `sizeRestrictions`, `windowingBehaviors`, `statusBarManager` |
| `traitCollection`, `sceneTraitCollection`, `screenTraitCollection` | `UITraitCollection` of the window, the scene, the screen |
| `rootView`, `tabBar` | the view of the root view controller, the tab bar |

| Android root | Object | Public class of the look-up |
| --- | --- | --- |
| `display`, `displayMode` | `Display` of the activity, its mode | `android.view.Display`, `Display.Mode` |
| `windowMetrics`, `maximumWindowMetrics` (API 30) | `WindowManager.getCurrentWindowMetrics()`, `getMaximumWindowMetrics()` | `android.view.WindowMetrics` |
| `configuration`, `displayMetrics` | `Resources.getConfiguration()`, `getDisplayMetrics()` | `android.content.res.Configuration`, `android.util.DisplayMetrics` |
| `insets`, `displayCutout` (API 28) | `View.getRootWindowInsets()` of the decor view, its `DisplayCutout` | `android.view.WindowInsets`, `android.view.DisplayCutout` |
| `window`, `decorView` | `Window` of the activity, its decor view | `android.view.Window`, `android.view.View` |

Android: the object of a root can be of a class of the system that is not public (the window of an activity is a
`PhoneWindow`). The member is looked up on the public class of the table, never on the class of the object. The
look-up runs with the detection of StrictMode for "non-SDK interface" use on (`detectNonSdkApiUsage`, API 28), for
that one call; the policy of the process from before the call is put back after it, and the answer is kept for the
class and name and for the member itself (the system tells one member at most once in a second, so a second name of
the same member is not told again). Only a report about this look-up counts: it must come on the thread of the
look-up and name a class of the looked-up type and one of the member names of the look-up; a report about what
another thread or library does in that moment is not taken. A member that the system tells this way is refused,
and nothing of the object is called. Before API 28 the system cannot tell: `read` gives `unsupportedOs` for every
name there.

What the native side takes as a property, and what it gives:

| | iOS | Android |
| --- | --- | --- |
| Name | A letter, then letters and digits, 64 at most | The same |
| Property | A declared Objective-C property of the object (its name, `hidden`, or the name of its getter, `isHidden`). Only that: the OS declares some public properties in a category, and the run time then has no declaration for them (`UIView.hidden`); such a name is refused (`notAProperty`). A method that is an action (`becomeFirstResponder`) is no property and is never called | A public instance field, or a public instance method without arguments whose name starts with `get`, `is`, `has`, `can`, `should` or `supports` (`rotation` finds `getRotation`), of the public class of the root, and part of the public SDK. A method with another name is never called. No static member |
| Types | Integers, `BOOL`, `float`, `double`, `NSString`, `NSNumber`, `CGRect`, `CGSize`, `CGPoint`, `UIEdgeInsets`, `NSDirectionalEdgeInsets`, `CGVector`, `UIOffset`, `CGAffineTransform`, `NSOperatingSystemVersion` | Numbers, `boolean`, `char`, `String`, `CharSequence`, `Rect`, `RectF`, `Point`, `PointF`, `Insets`, `Size`, `SizeF` |
| Unit and form | The unit of the OS property: points. `CGRect` as `{ x, y, width, height }`, `UIEdgeInsets` as `{ top, left, bottom, right }` | The unit of the OS property: pixels, unless its name says dp. `Rect` as `{ x, y, width, height }`, `Insets` as `{ top, left, bottom, right }`: the same forms as iOS |
| The call | The type is read from the declaration before the call. No key-value coding. An exception of the getter is caught | The type is read from the declaration before the call. No `setAccessible`. An exception of the getter is caught |

A refusal is a result, never an exception: `{ available: false, reason }`.

| `reason` | Meaning |
| --- | --- |
| `unknownRoot` | The root is not in the list |
| `invalidName` | The name is not a plain property name (empty, a dot, a colon, a space, not a string, too long) |
| `privateName` | The name starts with an underscore |
| `noObject` | The root has no object now (no window, no scene) |
| `notAProperty` | The object has no such property (iOS: no declared property). Also the answer on an OS version that does not have it |
| `notPublicApi` | Android: the system told that the member is not part of the public SDK |
| `notAllowed` | The name is one that the native side does not give (Android: `mcc`, `mnc` of the configuration) |
| `unsupportedOs` | Android before API 28: the OS cannot tell if a member is part of the public SDK, so nothing is read |
| `hasArguments` | The getter takes arguments |
| `unsupportedType` | The property is an object, a class, a pointer, a block or a struct that is not in the list. `type` has the declared type |
| `exception` | The getter failed |
| `notSupported` | This binary has no module (made by the JS wrapper) |

Examples:

```ts
await ScreenFacts.read('screen', 'maximumFramesPerSecond'); // { available: true, value: 120, type: 'q' }
await ScreenFacts.read('window', 'safeAreaInsets');         // { available: true, value: { top: 62, left: 0, bottom: 34, right: 0 }, type: '{UIEdgeInsets=dddd}' }
await ScreenFacts.read('traitCollection', 'verticalBarEdge'); // iOS 27.1: 0, 1 or 2. Before: { available: false, reason: 'notAProperty' }
await ScreenFacts.read('window', 'rootViewController');     // { available: false, reason: 'unsupportedType', type: '@"UIViewController"' }
await ScreenFacts.read('window', 'becomeFirstResponder');   // { available: false, reason: 'notAProperty' }
await ScreenFacts.read('display', 'refreshRate');           // Android: { available: true, value: 120, type: 'float' }
await ScreenFacts.read('windowMetrics', 'bounds');         // Android: value { x, y, width, height } in pixels
await ScreenFacts.read('configuration', 'smallestScreenWidthDp');
```

## Layout rules

Some device rules run in native code before JS runs, so JS cannot make them. For each of them JS can give the
value, with `setLayoutRules`. The native side keeps the values on the device (user defaults,
`XamanScreenFactsLayoutRules`).

**Without a value from JS a rule takes its own native value: the behaviour of the app is the same as before.**
Nothing in the app calls `setLayoutRules`.

| Rule (iOS) | Native value | Key in `setLayoutRules` | Used |
| --- | --- | --- | --- |
| iPad: the short side of the screen from which the app has one layout size of its own (`DeviceUtils.m`) | 600 pt | `padShortSideMin` (0 to 100000) | at the next start of the JS side (it is a constant of `DeviceUtilsModule`) |
| iPad: that layout size (`DeviceUtils.m`, `padLayoutSize`) | 430 × 932, 390 × 844 or 375 wide, by the height of the screen | `padLayoutSize: { width, height }` (100 to 10000 each) | by JS at the next start of the JS side; the window size request and the orientations follow it at once |
| The orientations of the app (`AppDelegate.m`) | portrait; all on an iPad that has a layout size | `orientationMask` (bits of `InterfaceOrientationMask`, always with `portrait`) | at once |
| The window size request to the system (`SceneDelegate.m`) | the iPad layout size as the maximum, and as the minimum while the window is not smaller | `sceneMinimumSize`, `sceneMaximumSize` (100 to 10000 each side, the minimum not above the maximum) | at once, and each time the scene becomes active |

**The values belong to the JS bundle that gave them.** They are stored with the identity of the launch that wrote
them: the id of the update that runs (`embedded` for the bundle of the store build), the build number of the app
and the hardware identifier. A rule takes a value of JS only when the launch of now has the same identity:

- An update gave values, and that update is rolled back or blocked: the next start runs another bundle. The values
  do not apply (the native values do) and are removed.
- A new update, or a new store build: the same. The new bundle gives its own values at its start if it wants them.
- A back-up that is put on another device model: the same.
- The rules run before the app knows which bundle starts (the window size request runs when the scene connects).
  Until the app knows, no value of JS applies. When React Native starts, the app knows; the window size request
  then runs again when a value of JS applies.
- A reload of the JS side that starts another bundle (an update that was just installed) is a new launch for this.

No accepted value can lock or end the app:

- `orientationMask` must have the portrait bit. The screens of the app are portrait screens; UIKit raises an
  exception for a screen that has no orientation in common with the app, so a mask without portrait (landscape
  only) is not valid and is left out.
- A `sceneMinimumSize` above `sceneMaximumSize` (in width or in height) is not valid: both are left out.
- With only one of the two from JS, the other side is the one of the native rule (the native rule runs first, the
  value of JS then takes the place of its side). When the two sides would cross, the side that JS did not give
  moves to the value of JS.
- What is stored is checked again at each read: a value that this build does not take is not used.

Other rules:

- `setLayoutRules(rules)` takes the place of everything that was stored. A value that is not valid is left out, an
  unknown key too. `setLayoutRules({})` and `resetLayoutRules()` remove everything: the window size request goes
  back at once to what the native rule gives (on a device without a layout size of its own: to what the system
  gave), and the system asks the app for its orientations again.
- The iPad rules do nothing on an iPhone: an iPhone never has a layout size of its own.
- The orientations have a second half in JS: the `layout.orientation` option of react-native-navigation
  (`navigator.ts`: all on an iPad with a layout size, portrait on a phone). The interface turns to an orientation
  that both allow. `setLayoutRules` tells the system that the orientations changed: call it after a change of that
  option.
- Android: `{ supported: false }`. Its rules are in the table of the pull request; JS already gives the column
  width of the window (`DeviceUtilsModule.setAndroidWindowColumnWidth`).

## What is not available

There is no public API for these, and the module does not give them:

- **iOS: the shape of the camera housing (Dynamic Island, notch).** The public facts are the safe area, the status
  bar frame and, from iOS 27.1, the reserved regions (`window.reservedRegions.occlusion`: rectangles, no shape).
  On the simulators of iOS 27.2: iPhone 17 Pro, one rectangle of 402 x 54 pt at the top (the full width, not the
  island); iPhone Duo closed, the camera hole (37 x 37 pt at 399.7, 29.3) and its column (84 x 174 pt).
- **iOS: the corner radius of the display as a property of the screen.** From iOS 26 `window.containerCornerRadii`
  is what `UIView.effectiveRadiusForCorner:` answers for a view that fills the window and takes the radius of its
  container (62 pt on the iPhone 17 Pro simulator). Before iOS 26: `null`.
- **iOS: the safe area of a scene.** A safe area belongs to a view.
- **iOS: the identifier of a reserved region** (`UIViewReservedRegionIdentifier` has no public value).
- **iOS before 27.1: the place of the system window controls of iPadOS.** From iOS 27.1 they are one of the
  `window.reservedRegions.occlusion` rectangles (41 x 22 pt at 21, 6 on the iPad simulator). On iOS 26,
  `window.layoutRegions` with a corner adaptation is the public way to stay clear of them.
- **iOS: the state of the fold phone as one value** ("cover", "open", "split"). The public facts are the hinge
  status and angle, the reserved regions (`division`: the fold line, 40 pt wide with margins of 20 pt, when the
  phone is open), the vertical bar edge, and the sizes of the window and the screen (open, `screen` is the inner
  screen: 951 x 669 pt, `isMainScreen` false).
- **Android: the fold line and its state as `FoldingFeature`.** That is in the Jetpack library
  `androidx.window`, which the app does not have. The module gives the hinge angle sensor, the displays and the
  window metrics.
- **Android: the navigation mode** (gesture or buttons) as a value of the system: it is not public (the setting
  key is not in the SDK). The insets of `navigationBars`, `systemGestures` and `tappableElement` are;
  `androidNavigationModeOf(snapshot)` makes the value from them in JS.
- **iOS: a public property that has no declaration at run time**, through `read` (`UIView.hidden`). The snapshot
  has the ones that matter for a layout.

## Tests

| Test | What it covers |
| --- | --- |
| `screenFacts.test.ts` (jest) | The wrapper: a binary without the module, the answers of the native side as they are, answers without a form, listeners and the groups of an event, bad input, `measureView`, the helpers, the same unit and form on both platforms. Nothing in `src/` or `index.js` imports the wrapper |
| `ScreenFactsTest.m` (XCTest, in the app on a simulator) | The conversion of values; every refusal of the read-by-name function (no call for a refused name, no getter without a declaration); the check of a method before a call by name; the real objects (an action of the window is never run); the roots; the snapshot against the real window / screen / traits, JSON validity; one view; the change event (the limit of the looks, no event without a change, the first listener, a listener that comes again, the hinge steps, the settle look); the module (the running app has no instance of it; nothing stays in the window without a listener, and after `invalidate`); the layout rules (bad values, a mask without portrait, a minimum above the maximum, nothing stored = the native values, values of another bundle / build / device do not apply and are removed, nothing applies before the launch is known, the window size request of `SceneDelegate` with values of JS and after a reset, `AppDelegate` and `DeviceUtilsModule` with and without a value) |
| `ScreenFactsReaderTest.java` (JVM) | The conversion of values, every refusal of the read-by-name function (no call for a refused name), the look-up on the public class, a member that the system marks as not part of the SDK, an OS that cannot tell, static members, the roots |
| `ScreenFactsChangeGateTest.java` (JVM) | The change event: the same cases as the XCTest |
| `ScreenFactsLookStateTest.java` (JVM) | The hinge angle (no old angle after the sensor stops), the cheap first look (which layout values make a full look), a skipped look in the gate, which report the non-SDK check takes, the names that are not given |
| `ScreenFactsSnapshotTest.java` (JVM) | The arithmetic of the Android snapshot: pixels to layout units, the status bar in the form of iOS, the safe area of one view |

The values on real windows (a notch iPhone, the iPhone Duo in each state, an iPad with window resize and rotation,
Android with a fold emulator and split screen) are checked with a Release build and a temporary hook that calls the
module; see the pull request of issue 606 for the values and for what is not proven.
