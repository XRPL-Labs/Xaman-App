/**
 * Android (issue 729): what a screen reader and the key focus reach while an overlay shows.
 *
 * Every overlay of the app has a rule here. TypeScript refuses a new overlay in `AppScreens.Overlay` that has no
 * rule, so each new overlay gets a decision.
 *
 * - `isolate`: a modal dialog or sheet. While it shows, the user can not use the screen under it: its backdrop
 *   takes every touch (a tap on it closes a sheet), and Back closes it or is held. The overlay asks the
 *   navigation library for `overlay.isolateAccessibilityFocus`: a screen reader and the key focus reach only the
 *   overlay, the screen under it stays visible, and all comes back when the overlay closes. The overlay keeps its
 *   own Back handling. In touch mode a text field under it keeps its focus and keyboard.
 * - `none`: the overlay leaves the screen under it in use while it is still open, so a screen reader must reach
 *   that screen. No option.
 * - `lock`: the lock overlay. The lock code gives it its own option (`overlay.accessibilityModal`); not set here.
 *
 * iOS ignores `isolateAccessibilityFocus`.
 */
import { AppScreens } from '@common/constants';

export type OverlayKey = keyof typeof AppScreens.Overlay;
export type OverlayName = (typeof AppScreens.Overlay)[OverlayKey];
export type OverlayFocusRule = 'isolate' | 'none' | 'lock';

export const OVERLAY_FOCUS_RULES: Readonly<Record<OverlayKey, OverlayFocusRule>> = Object.freeze({
    // dialogs: a box over a dimmed backdrop that covers the screen
    Alert: 'isolate', // Back held, own buttons
    Auth: 'isolate', // Back closes it
    PassphraseAuthentication: 'isolate', // Back closes it
    FlaggedDestination: 'isolate', // Back held, own buttons
    ConfirmDestinationTag: 'isolate', // Back closes it
    ConnectionIssue: 'isolate', // Back closes it
    ChangeLog: 'isolate', // Back closes it
    SwitchAssetCategory: 'isolate', // Back closes it
    NetworkRailsSync: 'isolate', // Back closes it
    CriticalProcessing: 'isolate', // full screen while the app works, Back held
    Vault: 'isolate', // the signing overlay (since #756), Back closes it
    // sheets (ActionPanel): the backdrop closes the sheet, Back closes it
    SwitchAccount: 'isolate',
    AddToken: 'isolate', // also its cover while the review opens under it: it closes when the review shows
    ShareAccount: 'isolate',
    RequestDecline: 'isolate',
    EnterDestinationTag: 'isolate',
    ExplainBalance: 'isolate',
    ParticipantMenu: 'isolate',
    SelectAccount: 'isolate',
    SelectCurrency: 'isolate',
    SelectFee: 'isolate',
    HomeActions: 'isolate',
    SwitchNetwork: 'isolate',
    XAppInfo: 'isolate',
    AssetListFilter: 'isolate',
    TokenHolders: 'isolate', // it closes before the sheet of the chosen line opens
    NFTActions: 'isolate', // Back closes it; it closes before the screen of the chosen action opens
    // Android: it stays open but hides itself (display none, no touches) while the review of its transaction,
    // a modal under it, is in use. A screen reader must reach that review then.
    TokenSettings: 'none',
    // own handling in the lock code
    Lock: 'lock',
});

const RULE_BY_NAME: ReadonlyMap<string, OverlayFocusRule> = new Map(
    (Object.keys(OVERLAY_FOCUS_RULES) as OverlayKey[]).map(
        (key) => [AppScreens.Overlay[key], OVERLAY_FOCUS_RULES[key]],
    ),
);

/** The rule of an overlay by its screen name; `none` for a name that is not an overlay of the app. */
export const overlayFocusRule = (overlay: string): OverlayFocusRule => RULE_BY_NAME.get(overlay) ?? 'none';

/** The `overlay` options of the rule, to merge into the options of Navigation.showOverlay. */
export const overlayFocusOptions = (overlay: string): { isolateAccessibilityFocus?: true } =>
    overlayFocusRule(overlay) === 'isolate' ? { isolateAccessibilityFocus: true } : {};
