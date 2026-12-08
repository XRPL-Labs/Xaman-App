/**
 * The app on an iPad (issues 553 and 706, docs/ipad.md): what the native side tells about it, and the layout
 * the app takes there.
 *
 * In a file of its own, without the other device helpers: the sizes of the app (theme/sizes.ts) are made from it.
 */
import { Dimensions, NativeModules, Platform } from 'react-native';

const positive = (value: unknown): number => {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * The device is an iPad. The app is an iPhone app there, in a window of the system. False on every phone.
 * @returns boolean
 */
const IsPadDevice = (): boolean => {
    return Platform.OS === 'ios' && NativeModules.DeviceUtilsModule?.isPadDevice === true;
};

// The lowest shape the layout takes: that of the iPhone SE (375 x 667), the lowest phone the app is made for.
const PAD_SHAPE_MIN = 667 / 375;
// The highest shape the layout takes: 744 : 375 (1.984 : 1), about that of the phones the app is made for (an iPhone
// Pro Max is 2.17 : 1). It is the shape of the lowest window of an iPad in landscape: the iPad mini (375 x 744).
// The windows of the other iPads in landscape are 2 : 1 (512 x 1024, 410 x 820), a little higher. So the layout is
// the same in portrait and in landscape, and in landscape it fills the window: a turn of the iPad changes nothing in
// the sizes of the app. In a window that is higher (portrait: 512 x 1366) the screens get the rest of the height
// (sideSafeArea.tsx, padBoxFor). Issue 716: with 2 : 1 the layout of the iPad mini was 375 x 750 after a start in
// portrait, 6 points higher than its window in landscape, and it was then shown a little smaller, with a free strip
// on each side.
const PAD_SHAPE_MAX = 744 / 375;
// The narrowest layout: the iPhone SE. The widest is the size the native side tells (an iPhone Pro Max).
const PAD_WIDTH_MIN = 375;

/**
 * iPad (iPadOS 27): the layout for a window. Issue 706.
 *
 * The sizes of the app (AppSizes) are made one time per start, so the app has one phone layout per start:
 * - width: that of the window, but a width the app has on a phone: 375 to the width the native side tells (430).
 * - height: the width times the shape of the window (height / width), from the shape of an iPhone SE to 744 : 375.
 * The layout is shown as large as the window is wide, and each screen is as high as the window (padBoxFor): a
 * screen gets more height than the layout has in a high window, as a list gets more rows on a higher phone. So
 * the app fills the window in portrait and in landscape, at the start and after a turn of the iPad, with the
 * sizes of one phone. A window that is lower than the layout (wider in shape than an iPhone SE) has the app in
 * its middle, over its whole height.
 * No window size: the size the native side tells, but not higher than 744 : 375 either (issue 716: 430 x 932 gives
 * 430 x 853, the layout of every window of that width), and never more than that size.
 * base: what the native side tells (the largest phone layout). window: the window at this moment.
 * @returns {width, height}
 */
const padLayoutFor = (
    base: { width: number; height: number },
    window: { width?: number; height?: number },
): { width: number; height: number } => {
    const windowWidth = positive(window?.width);
    const windowHeight = positive(window?.height);
    if (windowWidth <= 0 || windowHeight <= 0) {
        return { width: base.width, height: Math.min(base.height, Math.floor(base.width * PAD_SHAPE_MAX + 0.001)) };
    }
    const width = Math.round(Math.min(Math.max(windowWidth, Math.min(PAD_WIDTH_MIN, base.width)), base.width));
    const shape = Math.min(Math.max(windowHeight / windowWidth, PAD_SHAPE_MIN), PAD_SHAPE_MAX);
    // a whole number, and not more than the shape gives
    return { width, height: Math.floor(width * shape + 0.001) };
};

// The layout of this start of the app. Made once: the sizes of the app (theme/sizes.ts) are made from it one time.
let layoutOfThisStart: { width: number; height: number } | undefined;

/**
 * The window of the app at the start, for the layout (issue 716). The native side tells the size of the app's own
 * window (DeviceUtilsModule.padWindow). React Native gives the size of the whole screen as the size of the window
 * when the window of the app is not the key window yet, and the layout would then be made for the screen of the
 * iPad (1024 x 1366: 430 x 764) and not for the window (512 x 1366: 430 x 853). Without a size from the native side
 * (an older native part): the window of React Native, as before.
 * @returns {width, height}
 */
const windowOfThisStart = (): { width?: number; height?: number } => {
    const native = NativeModules.DeviceUtilsModule?.padWindow;
    const width = positive(native?.width);
    const height = positive(native?.height);
    if (width > 0 && height > 0) {
        return { width, height };
    }
    return Dimensions.get('window');
};

/**
 * iPad (iPadOS 27): the size the app is laid out for. The window of the app is a real window there: the user can
 * change its size, and it has another shape when the iPad turns. The app keeps one layout, that of a phone, made
 * for the window it starts in (padLayoutFor), and shows it in the window of each moment (sideSafeArea.tsx).
 * Undefined on every phone, and on an iPad whose system gives the app the screen of a phone (older iPadOS, and
 * iPadOS 27 with "Full Screen Apps").
 * @returns {width, height} | undefined
 */
const GetPadLayout = (): { width: number; height: number } | undefined => {
    if (!IsPadDevice()) {
        return undefined;
    }
    const width = positive(NativeModules.DeviceUtilsModule?.padLayout?.width);
    const height = positive(NativeModules.DeviceUtilsModule?.padLayout?.height);
    if (width <= 0 || height <= 0) {
        return undefined;
    }
    if (!layoutOfThisStart) {
        // Kept from the first ask, also when no window size is known (then the size of the native side, not higher
        // than 744 : 375): the sizes of the app are made from the first answer, so every later ask must give the
        // same (issue 716).
        layoutOfThisStart = padLayoutFor({ width, height }, windowOfThisStart());
    }
    return layoutOfThisStart;
};

/**
 * Forgets the layout of this start. For tests only: the app makes its layout one time.
 */
const ForgetPadLayout = () => {
    layoutOfThisStart = undefined;
};

export { IsPadDevice, GetPadLayout, ForgetPadLayout, padLayoutFor };
