/**
 * Screen facts
 * Raw facts about the screen, the window and the device form through the native ScreenFactsModule
 * (docs/screen-facts.md): one snapshot, one change event, and a read-by-name function for public
 * properties of the OS.
 *
 * The native side gives facts only (numbers as the OS gives them, `null` when the OS does not have the
 * fact). Every decision about a layout is made from them in JS, so that it can change with an OTA update.
 * The names of the raw numbers (orientation, size class, ...) are in this file for the same reason.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 */
import { NativeEventEmitter, NativeModules } from 'react-native';

/* Const ==================================================================== */
const NATIVE_EVENT = 'ScreenFactsChanged';

/* Types ==================================================================== */
// type aliases (not interfaces): they are also "an object of numbers" for pixelsToLayoutUnits
export type ScreenFactsRect = {
    x: number | null;
    y: number | null;
    width: number | null;
    height: number | null;
};

export type ScreenFactsSize = {
    width: number | null;
    height: number | null;
};

export type ScreenFactsInsets = {
    top: number | null;
    left: number | null;
    bottom: number | null;
    right: number | null;
};

/**
 * The snapshot. The fields that both platforms have are typed here, with the same name, the same unit and
 * the same form on both; every field is in docs/screen-facts.md. A field is `null` when the OS does not
 * have the fact (an older OS version, no window yet).
 *
 * Units: a length without a unit in its name is in layout units (the numbers of a React Native layout:
 * points on iOS, dp on Android). A field or a group whose name ends in `Px` is in pixels.
 */
export interface ScreenFactsSnapshot {
    platform: 'ios' | 'android';
    // Goes up each time the facts differ from the snapshot before. A hinge angle that moved less than 10
    // degrees does not count: two snapshots with the same seq have the same facts but for that angle.
    seq: number;
    // the name of the layout unit of the platform
    unit: 'pt' | 'dp';
    window: {
        // the size of the window, from 0, 0 on both platforms (iOS UIView.bounds; Android the size of the
        // window metrics). The place of the window is in frameOnScreen
        bounds: ScreenFactsRect | null;
        // the window in the coordinates of its screen
        frameOnScreen: ScreenFactsRect | null;
        safeAreaInsets: ScreenFactsInsets | null;
        [key: string]: any;
    } | null;
    screen: {
        bounds: ScreenFactsRect | null;
        nativeBoundsPx: ScreenFactsRect | null;
        // pixels in one layout unit
        scale: number | null;
        [key: string]: any;
    };
    // `frame`: in the window; no height when the bar is hidden
    statusBar: { hidden: boolean; frame: ScreenFactsRect | null; [key: string]: any } | null;
    // null when the device has no hinge that the OS tells about. `angleDegrees`: 0 closed, 180 flat; null
    // until the OS gave a value (it gives one only while a listener is on)
    hinge: { angleDegrees: number | null; status?: number | null; [key: string]: any } | null;
    device: { model: string | null; systemName: string | null; systemVersion: string | null; [key: string]: any };
    [key: string]: any;
}

/**
 * The snapshot of a change event. `changed`: the names of the top-level groups ('window', 'traits',
 * 'process', ...) that differ from the event before it; every group for the first event of a listener.
 * Many groups are not about the layout (power, accessibility, application state): a listener looks at
 * `changed` (or gives its groups to addListener) and does nothing for the others.
 */
export interface ScreenFactsEvent extends ScreenFactsSnapshot {
    changed: string[];
}

export type ScreenFactsViewMeasure =
    | { found: false }
    | {
          found: true;
          // false: the view is not in a window now (the other fields are then null)
          attached: boolean;
          frameInWindow: ScreenFactsRect | null;
          frameOnScreen: ScreenFactsRect | null;
          // the part of the view, on each side, that the safe area of its window covers
          safeAreaInsets: ScreenFactsInsets | null;
          windowBounds: ScreenFactsRect | null;
      };

export interface ScreenFactsStats {
    // signals of the OS that something may have changed
    signals: number;
    // looks at the screen (a snapshot was built and compared)
    checks: number;
    // change events sent to JS
    events: number;
    // the time of all looks together
    checkMilliseconds: number;
    listening: boolean;
    [key: string]: any;
}

export type ScreenFactsReadReason =
    // the root is not in the list of this platform (getRoots)
    | 'unknownRoot'
    // the name is not a plain property name
    | 'invalidName'
    // the name starts with an underscore
    | 'privateName'
    // the root has no object now (no window, no scene, no hinge)
    | 'noObject'
    // the object has no public property with this name (also: this OS version does not have it)
    | 'notAProperty'
    // the getter takes arguments
    | 'hasArguments'
    // the property is not a number, a boolean, a string or a known value type
    | 'unsupportedType'
    // Android: the member is not part of the public SDK
    | 'notPublicApi'
    // Android before API 28: the OS cannot tell if a member is part of the public SDK, so nothing is read
    | 'unsupportedOs'
    // the name is one that the native side does not give (Android: the SIM codes of the configuration)
    | 'notAllowed'
    // the getter failed
    | 'exception'
    // this binary has no ScreenFactsModule
    | 'notSupported';

export type ScreenFactsValue = number | boolean | string | null | { [key: string]: number | null };

export type ScreenFactsReadResult =
    | { available: true; value: ScreenFactsValue; type: string }
    | { available: false; reason: ScreenFactsReadReason; type?: string };

/**
 * Values for the device rules that native code decides before JS runs (iOS). Each one is optional: a
 * rule without a value from JS keeps its native value. See docs/screen-facts.md, "Layout rules".
 */
export interface ScreenFactsLayoutRules {
    // iPad: the short side of the screen (points) from which the app has one layout size of its own
    padShortSideMin?: number;
    // iPad: that layout size (points)
    padLayoutSize?: { width: number; height: number };
    // the orientations of the app: bits of InterfaceOrientationMask. Always with `portrait`: a value without
    // it is not valid (the screens of the app are portrait screens)
    orientationMask?: number;
    // The window size request to the system (points). A minimum above the maximum is not valid (both are left
    // out). With one side only, the other side is the one of the native rule.
    sceneMinimumSize?: { width: number; height: number };
    sceneMaximumSize?: { width: number; height: number };
}

export interface ScreenFactsLayoutRulesState {
    // false on Android (it has none of these rules) and in a binary without the module
    supported: boolean;
    // what applies now: the valid part of what this JS bundle gave
    stored: ScreenFactsLayoutRules;
}

/* Names of raw values ======================================================= */
// iOS: UIInterfaceOrientation (scene.interfaceOrientation)
export const InterfaceOrientation = {
    unknown: 0,
    portrait: 1,
    portraitUpsideDown: 2,
    // the home button / the bottom of the device is on the right
    landscapeRight: 3,
    landscapeLeft: 4,
} as const;

// iOS: UIInterfaceOrientationMask (layout rule `orientationMask`, application.supportedInterfaceOrientationsForWindow)
export const InterfaceOrientationMask = {
    portrait: 2,
    portraitUpsideDown: 4,
    landscapeRight: 8,
    landscapeLeft: 16,
    landscape: 24,
    allButUpsideDown: 26,
    all: 30,
} as const;

// iOS: UIDeviceOrientation (device.orientation)
export const DeviceOrientation = {
    unknown: 0,
    portrait: 1,
    portraitUpsideDown: 2,
    landscapeLeft: 3,
    landscapeRight: 4,
    faceUp: 5,
    faceDown: 6,
} as const;

// iOS: UIUserInterfaceSizeClass (traits.horizontalSizeClass, traits.verticalSizeClass)
export const SizeClass = { unspecified: 0, compact: 1, regular: 2 } as const;

// iOS: UIUserInterfaceIdiom (traits.userInterfaceIdiom, device.userInterfaceIdiom)
export const InterfaceIdiom = { unspecified: -1, phone: 0, pad: 1, tv: 2, carPlay: 3, mac: 5, vision: 6 } as const;

// iOS: UIUserInterfaceStyle (traits.userInterfaceStyle)
export const InterfaceStyle = { unspecified: 0, light: 1, dark: 2 } as const;

// iOS: UITraitEnvironmentLayoutDirection (traits.layoutDirection)
export const LayoutDirection = { unspecified: -1, leftToRight: 0, rightToLeft: 1 } as const;

// iOS: UIDisplayGamut (traits.displayGamut)
export const DisplayGamut = { unspecified: -1, sRGB: 0, P3: 1 } as const;

// iOS 27.1: UIVerticalBarEdge (traits.verticalBarEdge, verticalBar.*)
export const VerticalBarEdge = { unspecified: 0, leading: 1, trailing: 2 } as const;

// iOS 27.1: UIHingeStatus (hinge.status)
export const HingeStatus = { unknown: 0, closed: 1, partiallyOpen: 2, fullyOpen: 3 } as const;

// iOS: NSProcessInfoThermalState (process.thermalState)
export const ThermalState = { nominal: 0, fair: 1, serious: 2, critical: 3 } as const;

// iOS: UISceneActivationState (scene.activationState)
export const SceneActivationState = {
    unattached: -1,
    foregroundActive: 0,
    foregroundInactive: 1,
    background: 2,
} as const;

// Android: Surface.ROTATION_* (screen.rotation)
export const AndroidRotation = { rotation0: 0, rotation90: 1, rotation180: 2, rotation270: 3 } as const;

// Android: Configuration.ORIENTATION_* (configuration.orientation)
export const AndroidOrientation = { undefined: 0, portrait: 1, landscape: 2 } as const;

/* Native ==================================================================== */
// looked up at each call: no work at import, and a reload of the JS side gets the new module
const nativeModule = (): any => {
    return NativeModules.ScreenFactsModule;
};

const hasFunction = (name: string): boolean => {
    return typeof nativeModule()?.[name] === 'function';
};

const isObject = (value: unknown): value is { [key: string]: any } => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isSnapshot = (value: unknown): value is ScreenFactsSnapshot => {
    return isObject(value) && (value.platform === 'ios' || value.platform === 'android');
};

const asRect = (value: unknown): ScreenFactsRect | null => {
    return isObject(value) ? (value as ScreenFactsRect) : null;
};

const notSupported = (): ScreenFactsReadResult => {
    return { available: false, reason: 'notSupported' };
};

const asLayoutRulesState = (value: unknown): ScreenFactsLayoutRulesState => {
    if (!isObject(value)) {
        return { supported: false, stored: {} };
    }
    return { supported: value.supported === true, stored: isObject(value.stored) ? value.stored : {} };
};

/* Lib ==================================================================== */
/**
 * This binary has the native module. False in a store build from before the module.
 */
const isAvailable = (): boolean => {
    return hasFunction('getSnapshot');
};

/**
 * The facts of now. Resolves undefined in a binary without the module.
 */
const getSnapshot = async (): Promise<ScreenFactsSnapshot | undefined> => {
    if (!hasFunction('getSnapshot')) {
        return undefined;
    }
    const snapshot = await nativeModule().getSnapshot();
    return isSnapshot(snapshot) ? snapshot : undefined;
};

/**
 * The facts of now as the answer of the call itself, for code that runs while the bundle loads (sizes
 * that are made at import). The JS thread waits for the UI thread of the app. Undefined in a binary
 * without the module, with a remote debugger, and when the native side gave no answer in time.
 */
const getSnapshotSync = (): ScreenFactsSnapshot | undefined => {
    if (!hasFunction('getSnapshotSync')) {
        return undefined;
    }
    try {
        const snapshot = nativeModule().getSnapshotSync();
        return isSnapshot(snapshot) ? snapshot : undefined;
    } catch {
        return undefined;
    }
};

/**
 * Calls `handler` with a new snapshot each time a fact changes (safe area, window size, traits,
 * orientation, scene geometry, status bar, hinge, ...), and once with the facts of now after the first
 * listener is added. The native side compares with the last snapshot it sent: no event without a change.
 *
 * `groups`: the top-level groups of the snapshot that this listener is for (['window', 'traits']). The
 * handler is then only called for an event that has one of them in `changed`. Without it the handler gets
 * every event, also those about power, accessibility and the application state: look at `snapshot.changed`.
 *
 * The event follows signals of the OS. A change that the app makes itself (another root or tab, a modal)
 * gives no event: call getSnapshot() after it.
 *
 * Returns the function that removes the listener. Does nothing in a binary without the module.
 */
const addListener = (handler: (snapshot: ScreenFactsEvent) => void, groups?: string[]): (() => void) => {
    const native = nativeModule();
    if (!native || typeof handler !== 'function') {
        return () => {};
    }
    const wanted = Array.isArray(groups) ? groups.filter((group) => typeof group === 'string') : undefined;
    const emitter = new NativeEventEmitter(native);
    const subscription = emitter.addListener(NATIVE_EVENT, (snapshot: unknown) => {
        if (!isSnapshot(snapshot)) {
            return;
        }
        const changed: string[] = Array.isArray(snapshot.changed)
            ? snapshot.changed.filter((group: unknown) => typeof group === 'string')
            : [];
        if (wanted && !changed.some((group) => wanted.includes(group))) {
            return;
        }
        handler({ ...snapshot, changed });
    });
    let removed = false;
    return () => {
        if (!removed) {
            removed = true;
            subscription.remove();
        }
    };
};

/**
 * The roots of `read` on this platform: objects of the screen, the window, the scene, the traits and the
 * views only. An empty list in a binary without the module.
 * iOS: screen, screenMode, window, keyWindow, windowScene, sceneGeometry, sizeRestrictions,
 * windowingBehaviors, statusBarManager, traitCollection, sceneTraitCollection, screenTraitCollection,
 * rootView, tabBar.
 * Android: display, displayMode, windowMetrics, maximumWindowMetrics, configuration, insets,
 * displayCutout, displayMetrics, window, decorView.
 */
const getRoots = async (): Promise<string[]> => {
    if (!hasFunction('getRoots')) {
        return [];
    }
    const roots = await nativeModule().getRoots();
    return Array.isArray(roots) ? roots.filter((root) => typeof root === 'string') : [];
};

/**
 * Reads one PUBLIC property of the OS by its name: for a property that a later OS version adds, before
 * a store build has it in the snapshot. Public API only: the name must be one of the documentation of
 * the OS. The native side refuses a name that starts with an underscore, a name that is not a declared
 * property (iOS; also not a property that every NSObject has, such as `description`) or that the system
 * tells as not a member of the public SDK (Android, best effort), a getter with arguments and every type
 * that is not a plain value; it never throws.
 * The value is in the unit of the OS property (iOS: points; Android: pixels, unless the name says dp).
 * A rectangle is { x, y, width, height } and insets are { top, left, bottom, right } on both platforms.
 * Always resolves (never rejects): { available: true, value, type } or { available: false, reason }.
 */
const read = async (root: string, name: string): Promise<ScreenFactsReadResult> => {
    if (!hasFunction('read')) {
        return notSupported();
    }
    try {
        const result = await nativeModule().read(root, name);
        if (!isObject(result) || typeof result.available !== 'boolean') {
            return { available: false, reason: 'exception' };
        }
        if (result.available) {
            return { available: true, value: result.value ?? null, type: String(result.type ?? '') };
        }
        return {
            available: false,
            reason: typeof result.reason === 'string' ? (result.reason as ScreenFactsReadReason) : 'exception',
            ...(typeof result.type === 'string' ? { type: result.type } : {}),
        };
    } catch {
        return { available: false, reason: 'exception' };
    }
};

/**
 * The value of `read`, or undefined when it is not available.
 */
const readValue = async (root: string, name: string): Promise<ScreenFactsValue | undefined> => {
    const result = await read(root, name);
    return result.available ? result.value : undefined;
};

/**
 * The values that JS gave for the native device rules (iOS).
 */
const getLayoutRules = async (): Promise<ScreenFactsLayoutRulesState> => {
    if (!hasFunction('getLayoutRules')) {
        return { supported: false, stored: {} };
    }
    return asLayoutRulesState(await nativeModule().getLayoutRules());
};

/**
 * Gives values for the native device rules (iOS). `rules` takes the place of everything that was stored;
 * a value that is not valid is left out; an empty object removes everything (the native values are used
 * again, at once).
 *
 * The values belong to the JS bundle that gave them. They apply while the same bundle runs on the same
 * build of the app on the same device model. When another bundle starts (another update, an update that
 * was rolled back, a new store build) they do not apply and are removed: a bundle that wants them gives
 * them again at its start. The orientations and the window size request are used at once, the iPad
 * layout size at the next start of the JS side.
 */
const setLayoutRules = async (rules: ScreenFactsLayoutRules): Promise<ScreenFactsLayoutRulesState> => {
    if (!hasFunction('setLayoutRules')) {
        return { supported: false, stored: {} };
    }
    return asLayoutRulesState(await nativeModule().setLayoutRules(isObject(rules) ? rules : {}));
};

const resetLayoutRules = (): Promise<ScreenFactsLayoutRulesState> => {
    return setLayoutRules({});
};

/**
 * One view, by its React tag (findNodeHandle): its rectangle in its window and on the screen, and the
 * part of each side that the safe area of the window covers. Layout units. { found: false } when there is
 * no such view, and in a binary without the module.
 */
const measureView = async (reactTag: number | null | undefined): Promise<ScreenFactsViewMeasure> => {
    if (!hasFunction('measureView') || typeof reactTag !== 'number' || !Number.isInteger(reactTag) || reactTag <= 0) {
        return { found: false };
    }
    try {
        const result = await nativeModule().measureView(reactTag);
        if (!isObject(result) || result.found !== true) {
            return { found: false };
        }
        return {
            found: true,
            attached: result.attached === true,
            frameInWindow: asRect(result.frameInWindow),
            frameOnScreen: asRect(result.frameOnScreen),
            safeAreaInsets: isObject(result.safeAreaInsets) ? (result.safeAreaInsets as ScreenFactsInsets) : null,
            windowBounds: asRect(result.windowBounds),
        };
    } catch {
        return { found: false };
    }
};

/**
 * How much work the change event was since the native module was made: signals of the OS, looks at the
 * screen, events. For a check of the cost on a device. Undefined in a binary without the module.
 */
const getStats = async (): Promise<ScreenFactsStats | undefined> => {
    if (!hasFunction('getStats')) {
        return undefined;
    }
    const stats = await nativeModule().getStats();
    return isObject(stats) ? (stats as ScreenFactsStats) : undefined;
};

/* Helpers (no native call) ================================================== */
/**
 * The paths of the facts that differ between two snapshots ('window.safeAreaInsets.top'). The sequence
 * number and the `changed` list of an event are left out.
 */
const diff = (before: unknown, after: unknown): string[] => {
    const changed: string[] = [];
    const walk = (a: unknown, b: unknown, path: string) => {
        if (a === b) {
            return;
        }
        if (isObject(a) && isObject(b)) {
            const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
            Array.from(keys)
                .sort()
                .forEach((key) => {
                    if (path === '' && (key === 'seq' || key === 'changed')) {
                        return;
                    }
                    walk(a[key], b[key], path === '' ? key : `${path}.${key}`);
                });
            return;
        }
        if (Array.isArray(a) && Array.isArray(b)) {
            if (a.length !== b.length) {
                changed.push(path);
                return;
            }
            a.forEach((item, index) => walk(item, b[index], `${path}.${index}`));
            return;
        }
        changed.push(path);
    };
    walk(before, after, '');
    return changed;
};

/**
 * The number of pixels in one layout unit (screen.scale). 1 when the snapshot does not tell.
 */
const pixelsPerLayoutUnit = (snapshot: ScreenFactsSnapshot | undefined): number => {
    const scale = snapshot?.screen?.scale;
    return typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : 1;
};

/**
 * A size, a rectangle or insets in pixels (a field whose name ends in `Px`) in layout units.
 */
const pixelsToLayoutUnits = <T extends { [key: string]: number | null } | null | undefined>(
    snapshot: ScreenFactsSnapshot | undefined,
    value: T,
): T => {
    if (!isObject(value)) {
        return value;
    }
    const scale = pixelsPerLayoutUnit(snapshot);
    const result: { [key: string]: number | null } = {};
    Object.keys(value).forEach((key) => {
        const number = value[key];
        result[key] = typeof number === 'number' ? number / scale : number;
    });
    return result as T;
};

/**
 * Android has no public value for the navigation mode. It shows in the insets: with 3-button navigation
 * the bar is a "tappable element" (insetsPx.types.tappableElement); with gesture navigation there is a
 * navigation bar area (the handle) that is not one. 'buttons', 'gesture', or undefined when the snapshot
 * does not tell (iOS, Android before API 30, no window, no navigation bar).
 */
const androidNavigationModeOf = (snapshot: ScreenFactsSnapshot | undefined): 'buttons' | 'gesture' | undefined => {
    const types = snapshot?.insetsPx?.types;
    if (snapshot?.platform !== 'android' || !isObject(types)) {
        return undefined;
    }
    const any = (insets: unknown): boolean => {
        return isObject(insets) && ['left', 'right', 'bottom'].some((side) => insets[side] > 0);
    };
    if (any(types.tappableElement?.insetsIgnoringVisibility)) {
        return 'buttons';
    }
    return any(types.navigationBars?.insetsIgnoringVisibility) ? 'gesture' : undefined;
};

/**
 * The edge of the vertical bar of the system, from the raw trait value of the window: the same decision
 * as the native rule (DeviceUtils.m, XamanVerticalBarEdge). 1 leading, 2 trailing, 0 for no vertical bar
 * (every phone but a fold phone with a vertical bar; iOS before 27.1; Android).
 */
const verticalBarEdgeOf = (snapshot: ScreenFactsSnapshot | undefined): 0 | 1 | 2 => {
    const edge = snapshot?.verticalBar?.windowEdge;
    return edge === VerticalBarEdge.leading || edge === VerticalBarEdge.trailing ? edge : 0;
};

/* Export ==================================================================== */
const ScreenFacts = {
    isAvailable,
    getSnapshot,
    getSnapshotSync,
    addListener,
    getRoots,
    read,
    readValue,
    getLayoutRules,
    setLayoutRules,
    resetLayoutRules,
    measureView,
    getStats,
    diff,
    pixelsPerLayoutUnit,
    pixelsToLayoutUnits,
    androidNavigationModeOf,
    verticalBarEdgeOf,
};

export default ScreenFacts;
