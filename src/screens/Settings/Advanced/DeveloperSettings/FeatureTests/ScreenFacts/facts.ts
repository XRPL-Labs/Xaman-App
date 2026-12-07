/**
 * Feature test: Screen facts (issue 716). The calls of the page and the text that it makes of a snapshot.
 *
 * This is the one file of the page that uses the screen facts module, and only through its JS layer
 * (`@common/libs/screenFacts`). Read calls only: the snapshot, the stats, the stored layout rules, and the change
 * event. The functions that change the window rules of the app are not called here (a test of the page checks
 * the source for that).
 *
 * Nothing runs at import: the layer looks the native module up at each call.
 */
import ScreenFacts, {
    AndroidOrientation,
    InterfaceIdiom,
    InterfaceOrientation,
    SceneActivationState,
    SizeClass,
} from '@common/libs/screenFacts';
import type { ScreenFactsEvent, ScreenFactsSnapshot } from '@common/libs/screenFacts';

import { MAX_PATHS_PER_LINE, TEXTS } from './texts';

export type { ScreenFactsEvent, ScreenFactsSnapshot };

/* The calls ==================================================================== */
export const Facts = {
    isAvailable: (): boolean => ScreenFacts.isAvailable(),
    snapshot: () => ScreenFacts.getSnapshot(),
    stats: () => ScreenFacts.getStats(),
    layoutRules: () => ScreenFacts.getLayoutRules(),
    /** every change event, all groups; returns the function that removes the listener */
    listen: (handler: (event: ScreenFactsEvent) => void): (() => void) => ScreenFacts.addListener(handler),
};

/* Text ==================================================================== */
const pad = (value: number, width = 2) => String(value).padStart(width, '0');

/** the local time with its offset, as ISO 8601: `2026-12-07T23:15:01.123+01:00` */
export const localTime = (date: Date): string => {
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const minutes = Math.abs(offset);
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
        `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
        `.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
    );
};

const isObject = (value: unknown): value is Record<string, any> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const num = (value: unknown): string => (typeof value === 'number' ? String(value) : '?');

const size = (rect: unknown): string => (isObject(rect) ? `${num(rect.width)}x${num(rect.height)}` : '-');

const rect = (value: unknown): string => (isObject(value) ? `${num(value.x)}, ${num(value.y)}, ${size(value)}` : '-');

const insets = (value: unknown): string =>
    isObject(value) ? [value.top, value.left, value.bottom, value.right].map(num).join(', ') : '-';

const yesNo = (value: unknown): string | undefined => {
    if (typeof value !== 'boolean') return undefined;
    return value ? TEXTS.yes : TEXTS.no;
};

/** a raw number with the name of the OS for it: `2 (regular)` */
const named = (table: Record<string, number>, value: unknown): string | undefined => {
    if (typeof value !== 'number') return undefined;
    const name = Object.keys(table).find((key) => table[key] === value);
    return name ? `${value} (${name})` : String(value);
};

const joined = (...parts: Array<string | undefined>): string | undefined => {
    const present = parts.filter((part): part is string => part !== undefined && part !== '');
    return present.length ? present.join(', ') : undefined;
};

export interface Fact {
    /** the name in the test id of the row */
    key: string;
    label: string;
    value: string;
}

/**
 * The facts of a snapshot that a check of issue 716 needs, as rows. A fact that the snapshot does not have
 * (the other platform, an older OS) has no row.
 */
export const keyFacts = (snapshot: ScreenFactsSnapshot): Fact[] => {
    const window = isObject(snapshot.window) ? snapshot.window : undefined;
    const screen = isObject(snapshot.screen) ? snapshot.screen : undefined;
    const device = isObject(snapshot.device) ? snapshot.device : undefined;
    const rows: Array<Fact | undefined> = [];
    const row = (key: string, label: string, value: string | undefined) => {
        rows.push(value === undefined ? undefined : { key, label, value });
    };

    row('platform', TEXTS.factPlatform, `${snapshot.platform} (${snapshot.unit ?? '?'})`);
    row(
        'device',
        TEXTS.factDevice,
        device
            ? [device.model, device.machine, device.systemName, device.systemVersion]
                  .filter((part) => typeof part === 'string' && part !== '')
                  .join(' ')
            : undefined,
    );
    row('window', TEXTS.factWindow, window ? size(window.bounds) : '-');
    row('window-on-screen', TEXTS.factWindowOnScreen, window ? rect(window.frameOnScreen) : '-');
    row('safe-area', TEXTS.factSafeArea, window ? insets(window.safeAreaInsets) : '-');
    row('screen', TEXTS.factScreen, screen ? `${size(screen.bounds)} @ ${num(screen.scale)}x` : '-');

    if (snapshot.platform === 'ios') {
        const traits = isObject(snapshot.traits) ? snapshot.traits : undefined;
        const scene = isObject(snapshot.scene) ? snapshot.scene : undefined;
        const application = isObject(snapshot.application) ? snapshot.application : undefined;
        row('main-screen', TEXTS.factMainScreen, yesNo(screen?.isMainScreen));
        row('idiom', TEXTS.factIdiom, named(InterfaceIdiom, traits?.userInterfaceIdiom));
        row(
            'size-classes',
            TEXTS.factSizeClasses,
            traits && joined(named(SizeClass, traits.horizontalSizeClass), named(SizeClass, traits.verticalSizeClass)),
        );
        row(
            'scene',
            TEXTS.factScene,
            scene &&
                joined(
                    named(SceneActivationState, scene.activationState),
                    named(InterfaceOrientation, scene.interfaceOrientation),
                ),
        );
        row(
            'scenes',
            TEXTS.factScenes,
            joined(
                typeof application?.connectedSceneCount === 'number' ? `${application.connectedSceneCount}` : undefined,
                typeof scene?.windowCount === 'number' ? `${scene.windowCount}` : undefined,
            ),
        );
        row(
            'resizing',
            TEXTS.factResizing,
            yesNo(isObject(scene?.effectiveGeometry) ? scene?.effectiveGeometry.isInteractivelyResizing : undefined),
        );
    }

    if (snapshot.platform === 'android') {
        const configuration = isObject(snapshot.configuration) ? snapshot.configuration : undefined;
        row('multi-window', TEXTS.factMultiWindow, yesNo(window?.isInMultiWindowMode));
        row(
            'displays',
            TEXTS.factDisplays,
            Array.isArray(snapshot.displays)
                ? joined(
                      `${snapshot.displays.length}`,
                      typeof screen?.displayId === 'number' ? `${screen.displayId}` : '?',
                  )
                : undefined,
        );
        row('orientation', TEXTS.factOrientation, named(AndroidOrientation, configuration?.orientation));
    }

    if (isObject(snapshot.hinge)) {
        row(
            'hinge',
            TEXTS.factHinge,
            typeof snapshot.hinge.angleDegrees === 'number' ? `${snapshot.hinge.angleDegrees}°` : '-',
        );
    }

    return rows.filter((fact): fact is Fact => fact !== undefined);
};

/**
 * One line of the change log: the local time, the sequence number, the groups that changed, the size of the
 * window, and the paths that differ from the event before it (at most MAX_PATHS_PER_LINE, with the count of the
 * others).
 * @param event the change event
 * @param before the event before it from this listener; `undefined` for the first event
 * @param at the time the page got the event
 */
export const eventLine = (event: ScreenFactsEvent, before: ScreenFactsEvent | undefined, at: Date): string => {
    const changed = Array.isArray(event.changed) && event.changed.length ? event.changed.join(', ') : '-';
    const parts = [
        localTime(at),
        `seq ${num(event.seq)}`,
        `changed: ${changed}`,
        `window ${size(isObject(event.window) ? event.window.bounds : undefined)}`,
    ];
    if (!before) {
        parts.push(TEXTS.firstEvent);
    } else {
        const paths = ScreenFacts.diff(before, event);
        if (!paths.length) {
            parts.push(TEXTS.diffNone);
        } else {
            const shown = paths.slice(0, MAX_PATHS_PER_LINE).join(', ');
            const more = paths.length - MAX_PATHS_PER_LINE;
            parts.push(`diff: ${shown}${more > 0 ? ` … (+${more} more)` : ''}`);
        }
    }
    return parts.join(' | ');
};

/** the first line of a copied log: the device, so that a log in the issue says where it is from */
export const logHeader = (snapshot: ScreenFactsSnapshot | undefined, lines: number, dropped: number): string => {
    const device = isObject(snapshot?.device) ? snapshot?.device : undefined;
    const where = device
        ? [snapshot?.platform, device.model, device.machine, device.systemVersion]
              .filter((part) => typeof part === 'string' && part !== '')
              .join(' ')
        : snapshot?.platform ?? 'unknown device';
    const older = dropped > 0 ? `, ${dropped} older lines not kept` : '';
    return `Screen facts change log, ${where}, ${lines} lines${older}`;
};
