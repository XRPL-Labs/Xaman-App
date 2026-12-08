# iPad

How the app behaves on an iPad, why, and how to test it. Issues #553 and #706, app 5.5.0.

The app is an iPhone app (`LSRequiresIPhoneOS`, device family 1). It is not made for the iPad, but an iPad can install
it from the App Store and runs it as an iPhone app. This document is about that.

## What an iPad does with the app

Measured on the simulators of Xcode 27.2. Sizes are in points.

iPadOS 26 and 27 have three modes for apps (Settings → Multitasking & Gestures): **Full Screen Apps**, **Windowed
Apps** and **Stage Manager**. What an iPhone app gets depends on the iPadOS version and on that mode:

| | iPadOS 26.5, every mode | iPadOS 27.2, Full Screen Apps | iPadOS 27.2, Windowed Apps and Stage Manager |
|---|---|---|---|
| What the app gets | The screen of a phone, window = screen. The system scales it | The screen of a phone (390 × 844 on an iPad Pro 12.9, 375 × 667 on an iPad A16), window = screen. The system shows it at its own size in the middle of the display, with a button that makes it larger | The real screen of the iPad (1024 × 1366 on an iPad Pro 12.9) and a real window on it |
| Window at first | The phone screen | The phone screen | Half the width of the screen and its whole height: 516 × 1376 (iPad Pro 13), 512 × 1366 (iPad Pro 12.9), 410 × 1180 (iPad A16), 372 × 1133 (iPad mini) |
| The user changes the size | The system scales the same phone screen | Not possible (only the button of the system) | The app gets every size from 375 × 486 to the first size: the window of an iPhone app is never wider than half of the screen, and the Zoom control of the window changes nothing. The system keeps the size for the next start, also after an update of the app |
| The iPad turns | The system turns the phone screen; the content of a portrait app stays upright | The same | The window stays upright and gets the height of the turned screen (512 × 1024). The app is asked to turn |
| Safe area of the window | top 20, bottom 25 | That of the phone (top 47, bottom 34) | iPad Pro: top 47, bottom 34 in portrait; in landscape top 0, bottom 20, **left 47, right 47**. iPad with a home button: top 20 in portrait, nothing in landscape |

The app tells the two kinds apart by the screen it gets: a short side of less than 600 pt is the screen of a phone.
With the screen of a phone the app is a phone: portrait only, the sizes of that phone, no code of this document
runs, **with one exception: the start in landscape (issue #706, below)**.

The simulator starts in "Windowed Apps". A real iPad can be in each of the three modes.

## The start in landscape with the screen of a phone (issue #706)

iPadOS 27.2, "Full Screen Apps", the iPad is held in landscape and the app starts. The system first gives the scene
a landscape size (844 × 390). The app has portrait only there, so UIKit lays the window out in portrait (390 × 844)
and the scene gets its portrait size a moment later.

`AppDelegate.m` (`startReactNativeForScene:`) runs two times at a start: when the scene connects, and again when
the over-the-air check is done. It set the window to the size of the scene each time. The second time the scene
still had the landscape size: the window became 844 × 390 in a portrait area of 390 × 844, and nothing changed it
back. Only a square of 390 × 390 of the app was on the screen, with the tab bar of a landscape phone over the
content and the right half of each row cut off. A turn of the iPad did not repair it; only a start in portrait did.

Now the window takes the size of the scene only when it is new in that scene or has no root view controller yet
(`windowTakesSceneBounds:newInScene:`). After that UIKit keeps the size of the window itself. On an iPhone the two
sizes are always the same, so nothing changes there.

## What the app does in a window of its own (iPadOS 27, Windowed Apps and Stage Manager)

Up to 5.4.0 the app knew portrait only and took its sizes from the window it started in. On iPadOS 27 that gave:

- **Landscape:** the app does not turn, the window stays upright: the content is drawn on its side and is cut off
  (the photo in issue #553).
- **A window of another size:** the layout was made for the size at the start. After a change of the size the
  content is cut off or does not fill the window.

Two parts solve that.

### 1. The app turns with the iPad

`AppDelegate.m` (`application:supportedInterfaceOrientationsForWindow:`) answers all orientations on such an iPad and
portrait everywhere else, and the default options of the navigation (`navigator.ts`) do the same. The content then
stays upright in the window, in portrait and in landscape.

An overlay says its orientation itself (`Navigator.showOverlay`). The navigation library gives the default options
only to the screens of the main window, and an overlay that is shown before they are set (the lock screen at the
start of the app) falls back to the portrait of `Info.plist`: it would be drawn on its side after a turn.

It is not possible to hold an iPad in portrait: iPadOS only locks the orientation for a scene that fills the screen
(`prefersInterfaceOrientationLocked`), and the window of an iPhone app never does.

An iPad that gives the app the screen of a phone keeps portrait. With all orientations the system also offers that
phone screen low and wide (844 × 390), and the app has no layout for that.

### 2. One phone layout, as wide as the window, and screens as high as the window

The sizes of the app (`AppSizes`) are made one time, when the JavaScript side starts. They can not follow a window
that changes. So the app has **one phone layout**, and it is the same in portrait and in landscape
(`padLayoutFor` in `padLayout.ts`):

| | Rule | Why |
|---|---|---|
| Width | The width of the window, from 375 (iPhone SE) to 430 (iPhone Pro Max) | Every width is one the app has on a phone |
| Height | The width × the shape of the window (height ÷ width), from the shape of an iPhone SE (375 × 667) to **744 : 375** (1.984 : 1) | 744 : 375 is about the shape of the phones the app is made for, and it is the shape of the lowest window of an iPad in landscape (the iPad mini, 375 × 744; the others are 2 : 1, 512 × 1024 and 410 × 820). So portrait and landscape give the same layout, and it fills the window in landscape: a turn of the iPad changes no size of the app. Until issue #716 this was 2 : 1, and the iPad mini got a layout 6 points higher than its landscape window |
| Window | The app's own window at the start, as the native side tells it (`padWindow`); without it, the window of React Native | React Native gives the size of the whole screen as the window while the window of the app is not the key window yet. A layout made from that is made for the screen (1024 × 1366: 430 × 764), not for the window (512 × 1366: 430 × 853). Issue #716 |

`AppSizes` is made for that size, with the insets of a phone (the same in portrait and in landscape).

The screen wrapper (`withSideSafeArea`, the same one as for the iPhone Duo) puts each screen in a box (`padBoxFor`):

- The box is as wide as the layout and is shown **as large as the window is wide** (`transform: scale`, larger or
  smaller than 1).
- The box is **as high as the window**. In a window that is higher in shape than the layout (an iPad in portrait)
  the screen gets more height than the layout has: what is laid out with flex gets the rest, as a list gets more
  rows on a higher phone. Nothing in a screen changes size.
- A panel that comes up from the end of the screen is placed with the height of the layout; it moves down by what
  the box has more (`SideSafeAreaContext`, `below`), to the end of the window. A backdrop with content (the lock
  screen) takes its height from the box (`sideBleedAbsolute`).
- A window that is lower in shape than the layout (wider than an iPhone SE: the smallest window, 375 × 486) shows
  the layout as a whole, in the middle, as high as the window.

| Window | Layout | Box of a screen | Shown |
|---|---|---|---|
| 512 × 1366 (iPad Pro 12.9, first window, portrait) | 430 × 853 | 430 × 1147 | 1.19 times as large: fills the window |
| 512 × 1024 (the same iPad in landscape) | 430 × 853 | 430 × 860 | 1.19 times as large: fills the window |
| 410 × 1180 (iPad A16, first window, portrait) | 410 × 813 | 410 × 1180 | As it is: fills the window |
| 410 × 820 (the same iPad in landscape) | 410 × 813 | 410 × 820 | As it is: fills the window |
| 372 × 1133 (iPad mini, first window, portrait) | 375 × 744 | 375 × 1142 | 0.99 times as large: fills the window |
| 375 × 744 (the same iPad in landscape) | 375 × 744 | 375 × 744 | As it is: fills the window (with 2 : 1, before issue #716: 375 × 750, 0.992 times as large, a free strip of 1.5 pt on each side) |
| 375 × 1366 (iPad Pro 12.9, the narrowest window) | 375 × 744 | 375 × 1366 | As it is: fills the window |
| 375 × 486 (the smallest window) | 375 × 667 | 375 × 667 | 0.73 times as large, in the middle, over the whole height |
| 512 × 486 (a low window of the first width) | 430 × 764 | 430 × 764 | 0.64 times as large, in the middle, over the whole height |

**A turn of the iPad, or a new size of the window, while the app runs:** the native view of the wrapper tells the
size of the window each time it changes, and the box follows it. The layout stays; only the height of the box
changes. The app fills the window before and after the turn, and no screen is made again.

The layout is made for the window of the start. A start in portrait and a start in landscape give the same layout
on the iPads above. After the user made the window narrower or wider, the layout keeps the width of the start and
is shown smaller or larger; the next start of the app takes the new width.

The tab bar is the native one: it stays at the end of the window and keeps its own size. A backdrop (the dim or
blur of an overlay, the lock screen) covers the whole window, as on the iPhone Duo.

Before issue #706 the layout had one fixed size per iPad (430 × 932 on a large iPad) and was never shown larger
than that: in the first window (512 × 1366) the app was a phone in the middle, with a free band of 217 pt above
and under it.

### The size of the window

The app asks for no window size. iPadOS 27.2 has no call that gives a window a size: `UIRequiresFullScreen` is
ignored, and a scene geometry request on iOS only takes orientations.

Before issue #706 `SceneDelegate.m` asked the system to keep the window at the size of the layout
(`sizeRestrictions`). What iPadOS 27.2 did with that, measured: it did not change the window at the start of the
app (the first window stayed 512 × 1366), and from the moment the user changed the size it held the window at the
width of the layout. A minimum that is larger than the window made the system draw the window at the minimum size
while the app stayed in the smaller one. Now the user can give the window each size the system has (it is never
wider than half of the screen for an iPhone app), and the app fits in it.

## Where the code is

| File | Part |
|---|---|
| `ios/Xaman/AppDelegate.m` | `windowTakesSceneBounds:newInScene:` (issue #706). All orientations on an iPad with a window of its own, portrait everywhere else |
| `ios/Xaman/Libs/Utils/DeviceUtils.m` | `isPadDevice` (the model, not the interface idiom: that is "phone" for an iPhone app; never a Mac), `padLayoutSize` (430 × 932 on an iPad with a window of its own, 0 everywhere else; the rule itself is `padLayoutSizeForPad:screen:`), `padWindowSize` (the app's own window there, 0 everywhere else), the constants `isPadDevice`, `padLayout` and `padWindow` for JavaScript |
| `ios/Xaman/SceneDelegate.m` | `keepPadWindowSize`: no window size of the app itself; only the values that JavaScript can give (`docs/screen-facts.md`) |
| `src/common/helpers/padLayout.ts` | `IsPadDevice`, `padLayoutFor` (the layout for a window), `GetPadLayout` (the layout of this start, made one time) |
| `src/common/helpers/device.ts` | `GetLayoutInsets` gives the insets of the layout on an iPad; an iPad is never taken for a fold phone |
| `src/theme/sizes.ts` | `AppSizes` is made for the layout size on an iPad (`AppSizes.padLayout`) |
| `src/common/helpers/sideSafeArea.tsx` | `padBoxFor` (the place, the height and the scale of the box of a screen), the box in the wrapper, the backdrops |
| `src/common/helpers/navigator.ts` | `orientation: ['all']` on an iPad with a window of its own, in the default options and in the options of each overlay |

A new overlay follows the rule in `docs/iphone-duo.md` ("A new overlay or a new full-screen backdrop"): the same
helpers make its backdrop reach the edges of the window on an iPad.

## Phones: nothing changes

- `isPadDevice` is true only when the model of the device starts with "iPad", and the layout size is only more than
  0 when that iPad also has a screen that is no phone screen. On an iPhone (and on an iPad that gives the app the
  screen of a phone) the native side answers portrait and sends a layout size of 0.
- `GetPadLayout()` is `undefined` on every phone and on Android, and then `AppSizes`, the insets, the wrapper and the
  backdrops take the paths they had. `src/theme/__tests__/sizes.sideSafeArea.test.ts` compares every number with the
  5.4.0 formulas for 11 phones, also when the native side sends the iPad fields with "no iPad" values.
- `withSideSafeArea` still returns the screen class itself on a phone.
- `windowTakesSceneBounds:newInScene:`: on an iPhone the window and the scene have the same size at each of the two
  start calls, so a call that does not set the size again changes nothing. `ScreenFactsTest` has the rule and the
  second call on the running app.

## How to test

### Unit tests

```bash
npx jest --forceExit src/theme src/common/helpers/__tests__/padLayout.test.tsx src/common/helpers/__tests__/sideSafeArea.test.tsx src/common/helpers/__tests__/device.sideInsets.test.ts
xcodebuild test -workspace ios/Xaman.xcworkspace -scheme Xaman -destination "platform=iOS Simulator,id=<an iPad simulator>" \
  -only-testing:XamanTests/ScreenFactsTest
```

### On a simulator

An iPad simulator of iOS 27.2 (for example "iPad (A16)" and "iPad Pro (12.9-inch) (6th generation)"), and one of
iOS 26.5 for the older behaviour. Install the app with `xcrun simctl install`; an iPhone app runs on an iPad
simulator as on an iPad.

**Each of the three modes** (Settings → Multitasking & Gestures in the simulator), and in each mode **a start of
the app in portrait and a start in landscape**:

1. Full Screen Apps: the app is a phone in the middle of the display, in both starts. Turn the iPad while the app
   runs: the same.
2. Windowed Apps and Stage Manager: the app fills its window in both starts. Turn the iPad while the app runs: the
   app fills the window again at once, with the same sizes (no free band, no free strip).
3. Windowed Apps: drag the handle in the lower right corner of the window: small, narrow and high, low and wide.
   The app fills a window that is as high in shape as a phone or higher; a window that is wider in shape than an
   iPhone SE has the app in its middle, over its whole height.
4. In each state: the tab screens, a form with the keyboard, a sign request, the action sheet of the centre tab
   button, the network list, an alert, the lock screen (it comes after 1 minute away).

`scripts/e2e/ipad-walk.py` does a walk through WebDriverAgent in the mode the simulator is in and saves a picture
of each step. It works with a Release build, so the same walk can be made with an older build to compare.

**Two builds on one simulator:** the app keeps the JavaScript bundle of the newest build it ran (expo-updates, in
`Library/Application Support/.expo-internal` of its data). After the install of an older build over a newer one,
remove that folder, or the newer JavaScript runs in the older app.

## Known limits

- All of this is from the simulators. Not checked on a real iPad.
- "Full Screen Apps" (and iPadOS 26): the system gives the app the screen of a phone. The app can not fill the
  display there; only an app that is made for the iPad (device family 2) gets the display.
- In a high window (an iPad in portrait) a screen is higher than the layout the sizes are made for. What is laid
  out with flex gets the rest; an element that takes its height from `AppSizes.screen.height` keeps the height of
  the layout (for example the centre of an alert is the centre of the layout, a little above the centre of the
  window).
- A window that is wider in shape than an iPhone SE (the smallest window) has the app in its middle, with a free
  strip on each side.
- The layout is shown larger than its own size in a window that is wider than 430 pt (1.19 times in the first
  window of an iPad Pro 12.9; the largest there is, because the window is never wider than half of the screen):
  text and pictures are drawn for the size of the layout and then made larger, so they are a little less sharp than
  on a phone.
- The tab bar keeps its own size (it is a native view), while the screens above it are made larger or smaller.
- In landscape on an iPad Pro the window has a safe area of 47 pt on each side. The screens of the app do not use
  it, but the native tab bar keeps its items out of it.
- Text entry: the keyboard of the iPad comes over the lower part of the screen and the field with the cursor stays
  in view (checked on the amount field of Send, portrait and landscape, simulator only).
- Camera (QR scan: the simulator has no camera), Tangem cards (no NFC on an iPad) and biometrics on an iPad were
  not looked at.
- Split View and Slide Over of iPadOS with another app beside Xaman, and an external display, were not tested.
- A Mac that runs the iOS app is left as it was (`isiOSAppOnMac`): it is not an iPad for this code.
