# Android fold handover — #557

Review [PR #561](https://github.com/WietseWind/Xaman-App/pull/561) against the one-phone-column decisions in
[#544](https://github.com/WietseWind/Xaman-App/issues/544). The PR targets `release/5.5.0`, build 565.
Use a new native Android build. An OTA update alone cannot enable the window behaviour.

The separate [SDK recovery PR #560](https://github.com/WietseWind/Xaman-App/pull/560) preserves the pinned Tangem
files and checks clean recovery. It is merged into `release/5.5.0`; include that change when making a clean build
of #561. PR #561 remains unmerged.

## Portrait policy to verify

Source `2b72e6055` requests portrait for Android fold screens and early overlays, including the unfolded display.
The fullscreen target is the longer physical display side as height. Keep the existing real window and keyboard
measurements: no swapped dimensions or content-tree rotation should simulate that result.

The manifest's two new API 34 OEM compatibility opt-outs are at application level:
`PROPERTY_COMPAT_ALLOW_ORIENTATION_OVERRIDE=false` and
`PROPERTY_COMPAT_ALLOW_DISPLAY_ORIENTATION_OVERRIDE=false`. They preserve each Activity's own orientation request
and opt out of the relevant OEM orientation treatments; they do not set separate SDK Activities to portrait.
See the [WindowManager properties](https://developer.android.com/reference/android/view/WindowManager#PROPERTY_COMPAT_ALLOW_DISPLAY_ORIENTATION_OVERRIDE).

The existing application-level API 36 `PROPERTY_COMPAT_ALLOW_RESTRICTED_RESIZABILITY=true` is unchanged. It cannot
guarantee a physical display rotation: Android can letterbox portrait content, and true split mode may retain the
OS-selected display orientation. This temporary opt-out ends when targeting API 37 on displays of at least
sw600dp. See the [Activity orientation contract](https://developer.android.com/guide/topics/manifest/activity-element#screen)
and [Android 16 policy](https://developer.android.com/develop/adaptive-apps/guides/app-orientation-aspect-ratio-resizability).

## Full-pane split policy

Native `26bb7cf6b` and JavaScript `ddc5bb9c3` use the actual multi-window flag and revisioned window bounds. The pane
fills its full available width and height at scale 1, with normal padding/system insets and native tab height.
Cards and static forms use the measured keyboard boundary and scroll; caller-owned lists stay unwrapped. The split-only Header is 56dp with the live local system inset, and the Footer fills the pane.
Check the complete Name field, not just its caret, after the first real focus in the shortest pane. The Header Back button must also stay below the actual system status area.
Check the destination-tag sheet's complete native field and rounded border after the first focus, after typing
public test text, and after a resize/refocus. Full-pane scrolling uses outer native shadow-layout coordinates,
including scroll padding, so a concurrent Android focus scroll cannot be counted twice. After hiding the keyboard, scroll the form body to reach Header
Cancel where needed; starting a gesture inside the input can focus it again and is not a body-scroll check.
Fullscreen wide inner displays restore the existing phone column. Older binaries retain their earlier path.

Earlier v5/v6/v7 split photos show the fixed column. Use the separately labeled full-pane source and captures in
[validation.json](validation.json) for this change; the matrix below is also the target-hardware acceptance list.

The checks below define acceptance work. Recorded results are in [validation.json](validation.json); the gallery's
earlier test stages remain scoped to their recorded source and APKs. The stock API 36 control retained a
2208 × 1840 landscape display with a portrait Activity letterbox until a real sensor quarter-turn produced
1840 × 2208 fullscreen portrait. Do not call the latter an automatic rotation forced by the app. No device
compatibility setting was changed for the control.

## Device check

Record the Galaxy model, Android version, One UI version, app build, font size and navigation mode. Check whether
the public hinge feature or sensor exists. Early Galaxy Fold models can lack this interface even after an OS
update; the new fold layout does not activate there. Do not treat the emulator as proof for those models.

Use a spare, unfunded test account. Keep secrets, passcodes and device IDs out of screenshots and issue logs.

Check the whole native screen for OS prompts, the keyboard and transition surfaces before capture. An app-only accessibility tree can list controls while a system alert covers them. Check actual app and field/key bounds: zero or negative clipped bounds do not establish a usable control. Layout tests must use the real production padding-axis declarations and native text heights; a simplified style mock can conceal an overflow.

## Required hardware checks

| Flow | Actions | Pass condition |
|---|---|---|
| Stock fold fullscreen portrait | Use an unmodified stock fold profile; cold start unfolded in actual fullscreen, then turn the device with Home and an overlay open. Record display rotation, physical display bounds, Activity bounds and window mode | Longer physical display side is height; no portrait-letterbox-only pass, fabricated dimensions or clipped controls |
| Cover | Cold start, unlock, open all five native tab controls | Phone layout fits; every control responds |
| Inner | Cold start while open, unlock, visit Home and Settings | One phone column; no stretched content or Android restart control |
| Live fold | Open and close on Home, Settings and a sheet; repeat after cold cover and cold inner starts | Actual fullscreen portrait display restores; same account and screen; no input or draft loss |
| Rotation | Turn the open device in each supported direction outside split mode | Record actual display/window orientation; longer physical side remains height where the OS honors the request; content and native tabs share one column |
| Cold landscape → portrait | Start on the short landscape cover, return to portrait, unfold, open another stack screen and return Home | Phone column and native tab width restore; no retained landscape height |
| Split left/right with keyboard | Use Android's real split action beside Settings; open the same safe form on each side and focus the input | Pane, rows, sheets and native bar fill the real Activity width; field remains above IME; no fixed phone-width strip or forced bounds |
| Split resize/swap | Keep public draft text and the real keyboard open; move the divider and swap sides | Text and input instance retained; actual width/height update; controls remain reachable; no late measurement or background action |
| Short password/tag pane | Use both sides of a landscape ordinary phone; focus fields, scroll when needed, hide keyboard and Cancel | Header can be reached; input is visible; first Cancel before focus works; Cancel saves/authenticates/signs nothing |
| List sheets | Open network/account sheets in both split sizes, scroll their lists, drag/Cancel and reopen | Lists retain their own scroll tree and remain populated/reachable; no nested VirtualizedList or close regression |
| Return to full | Keep the same form and public draft open; leave split, refocus its input, then return Home | Draft and input instance remain; ordinary full width or fold column and native tabs restore; Cancel saves nothing |
| Sheets | Open network/account sheets; tap free area, drag down, Cancel/Back | Backdrop covers the full app window; only the intended sheet closes |
| Lock | Lock while open or in either split side; check every keypad target before any digit, then tap free area/tab positions | 0, Delete and all digit keys have positive bounds inside the pane and nominal 44dp targets (record physical-pixel rounding); nothing behind Lock responds; one correct test passcode restores the screen |
| PIN state and forms | Check Lock, Authenticate, Vault PIN, setup/change PIN and secret-number entry; resize with partial public test input in an inert host | Same PIN/key instances and entered count remain; no reset or unintended callback. Test short slots, long text and the normal-phone allocation; readonly secret display stays unchanged |
| PIN split → full return | Open empty Import secret numbers and Authenticate; enter real OS split, then return to verified fullscreen without reopening the form | Same mounted widget; all 11 targets visible and whole. Native inner content has positive height, not only a visible outer ScrollView. First Cancel works; no import or authentication action |
| Lifecycle Lock return | Keep the actual Lock shown during OS pairing mounted while leaving split; check its own targets before entering the correct test passcode | All 11 Lock targets have whole positive bounds; no overlapping rows or zero-height body. Unlock only the actual top Lock; the underlying form and draft remain |
| Other flex bodies | Keep Change Passcode, setup explanation and a static destination-tag sheet mounted through split and full return | Positive body/content height, same empty state or public draft, no security callback. Normal proportions return; setup image and Go remain reachable |
| Keyboard | Open Add Contact full size; enter safe draft, resize, focus bottom tag | Field stays above the real keyboard; draft remains; Cancel saves nothing |
| Refocus | While keyboard is open, move Name → destination tag; dismiss it | Focused field stays visible; padding clears after hide |
| Fresh split form | Enter split first, open Add Contact, focus Name only, then swipe to the bottom tag with the same keyboard open | Scroll range exists before a lower field has focus; Name does not jump; tag is reachable; Cancel saves nothing |
| First overlay tap | Enter real split, open the tag sheet or empty PIN sheet, then press Cancel before touching any input | Cancel works on the first tap; no second tap is needed |
| Tag/password overlays | In split, open the tag sheet and empty password/Vault forms; focus fields, dismiss keyboard, Cancel | Inputs and Cancel remain usable; no late jump or action after close |
| Fullscreen password IME/Cancel | On the unfolded stock fold, open an empty production password overlay; record any synthetic/programmatic entry, focus its input, hide the real keyboard with Back, then Cancel | Actual fullscreen display remains portrait; input is visible above IME; Cancel restores the underlying screen with no authentication/signing action |
| Password while turning | Enter public dummy text only; keep the same overlay open through portrait → landscape → portrait; refocus, hide keyboard, Cancel | Text remains; no authentication/signing. Current stock control closes keyboard/focus on the turn; one tap reopens it |
| Token filter | Home → token filter → Search; type, resize, hide keyboard, close and reopen; then Add Token/Reorder | Search remains visible; filter actions and first action after close still run once |
| Return with keyboard | Keep the same form open, return from split to full size, focus the bottom tag | Field remains above the keyboard; no draft loss |
| Fast close/resize | Close or resize during keyboard entry and sheet movement; background/resume | No late jump, reopened sheet, hidden input cover or background callback |
| Theme | Unfold, switch Light → Dark → Light without restarting | Native tab background and labels remain readable |
| Text/navigation | Test larger text and three-button navigation; then restore settings | Buttons remain reachable; bottom inset is applied once |
| Camera | Open QR scanner, allow/deny permission, background/resume, lock/unlock, Close | Correct permission flow; scanner or Home stays usable |
| Sensitive flows | Passcode change/restore and authentication on a test account | Full-window input cover; no taps reach the underlying screen |
| Regular phone | Repeat ordinary full-screen navigation and keyboard flows | Existing layout and behaviour remain correct |

## Audit points

| Area | Review |
|---|---|
| Portrait policy | Native fold request, navigator defaults and early overlays agree; OEM opt-outs are application properties; distinguish actual portrait display bounds from a portrait letterbox |
| SDK screens | On target hardware, open and close camera, card and identity-verification UI where available; each SDK keeps its own orientation request and returns to usable Xaman screens |
| Hardware gate | Positive public hinge capability, process-stable phone model, no model-name or aspect-ratio guess |
| Resizing | Actual native split flag, atomic bounds/revision, stale Promise and mount-cache guards; same screen/input instance; global native tab width |
| Blur | Bounded bitmap; correct input positions; React controls excluded from capture |
| Keyboard | Current window coordinates, transformed input height, stale-request cancellation, old-native fallback; invisible observer window cannot receive touches |
| Theme | Opaque native tab background follows live theme; transparent/default paths retain existing behaviour |
| Compatibility | Ordinary Android full-size and iOS paths keep their existing formulas and keyboard protocol; replaced scroll refs cancel late work. Compare previous and final code on the same normal-phone profile |
| SDK recovery | Clean checkout/npm ci/Pod cleanup can recover pinned files; corruption fails clearly |

## Scope and known limits

The committed gallery and validation report state the exact APK/source for each test stage. Native tests use
Android emulators and Debug builds. Direct tag/password overlay checks use programmatic entry into production
components with synthetic public data; they are not end-to-end Send or signing tests. They do not establish Samsung One UI, physical hinge/camera/NFC behaviour,
funded transaction results or Release performance. A separate bounded iPhone simulator comparison uses production
components and the same older native base; it is not a full current-native iOS build or wallet E2E test. Its exact
sources, pixel differences and later Android-only exclusions are recorded separately in the validation report.

An existing developer Reload registration warning was reproduced with the unchanged baseline APK and frozen
baseline JavaScript. It is not a clean Reload pass. A process kill removed the Android split task, so cold-process
startup while still in split remains unproven. Rapid live font/navigation changes also need a controlled hardware
check; cold startup with OS font scale 1.3 and three-button navigation was tested. The app retains its existing native font-scale override of 1.0; this is not proof of larger app text.

Keep #557 open until the target Galaxy hardware checks are recorded. For a failure, add the exact build, model,
OS, prior screen, fold/split sequence and a safe screenshot. Link the relevant commit in #561 or #560.
