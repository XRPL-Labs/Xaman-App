import fs from 'fs';
import path from 'path';

import { AppScreens } from '@common/constants';

import {
    BOTTOM_PANEL_OVERLAYS, DIM_OVERLAYS, GESTURE_NAVIGATION_MOST, OVERLAY_TO_SCREEN_END, dimOverlayEnd,
} from '../androidWindowLayout';

const root = path.join(__dirname, '../../..');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : files(file);
    return /\.tsx$/.test(entry.name) ? [file] : [];
});

it('marks exactly the overlays that are a bottom panel: those go on to the end of the screen on Android', () => {
    // every overlay that draws an ActionPanel, by its registered name
    const panels = files(path.join(root, 'screens/Overlay')).filter((file) => {
        return /<ActionPanel[\s>]/.test(fs.readFileSync(file, 'utf8'));
    }).map((file) => {
        const name = fs.readFileSync(file, 'utf8').match(/static screenName = AppScreens\.Overlay\.(\w+);/)?.[1];
        expect([file, typeof name]).toEqual([file, 'string']);
        return (AppScreens.Overlay as Record<string, string>)[name!];
    });
    expect(panels.length).toBeGreaterThan(10);
    expect([...BOTTOM_PANEL_OVERLAYS].sort()).toEqual(panels.sort());
});

it('uses the mark that the Android activity looks for', () => {
    const activity = fs.readFileSync(
        path.join(root, '../android/app/src/main/java/com/xrpllabs/xumm/LaunchActivity.java'), 'utf8');
    expect(activity).toContain(`OVERLAY_TO_SCREEN_END = "${OVERLAY_TO_SCREEN_END}"`);
});

describe('the overlays with a dimmed backdrop: the backdrop goes on behind the navigation area', () => {
    const registered = Object.values(AppScreens.Overlay as Record<string, string>);
    const folderOf = (screen: string) => files(path.join(root, 'screens/Overlay')).find((file) => {
        const name = fs.readFileSync(file, 'utf8').match(/static screenName = AppScreens\.Overlay\.(\w+);/)?.[1];
        return name !== undefined && (AppScreens.Overlay as Record<string, string>)[name] === screen;
    });

    it('are registered overlays, and none of them is a bottom panel', () => {
        expect(DIM_OVERLAYS.size).toBeGreaterThan(8);
        for (const screen of DIM_OVERLAYS) {
            expect(registered).toContain(screen);
            expect(BOTTOM_PANEL_OVERLAYS.has(screen)).toBe(false);
        }
    });

    it('each of them draws its backdrop below itself: without that the app shows there as before', () => {
        for (const screen of DIM_OVERLAYS) {
            const file = folderOf(screen);
            expect([screen, typeof file]).toEqual([screen, 'string']);
            const sources = files(path.dirname(file!)).map((source) => fs.readFileSync(source, 'utf8')).join('\n');
            // its own fill, or the shared dialog that has the fill
            expect([screen, /<(SideSafeAreaFill|OverlayEndFill|AnimatedDialog)[\s>]/.test(sources)])
                .toEqual([screen, true]);
        }
    });

    it('an element that fades with its own layer has the fill next to it, not in it', () => {
        for (const file of files(path.join(root, 'screens'))) {
            const source = fs.readFileSync(file, 'utf8');
            if (!source.includes('needsOffscreenAlphaCompositing') || !source.includes('SideSafeAreaFill')) continue;
            expect([file, /<SideSafeAreaFill end=\{false\}/.test(source)]).toEqual([file, true]);
            expect([file, /<OverlayEndFill style=\{\{[^}]*opacity: this\.animatedOpacity/.test(source)])
                .toEqual([file, true]);
        }
    });

    it('only with gesture navigation: a navigation area with buttons stays as it was', () => {
        expect(dimOverlayEnd('overlay.Alert', 16)).toBe(16);
        expect(dimOverlayEnd('overlay.Alert', 24)).toBe(24);
        expect(dimOverlayEnd('overlay.Alert', GESTURE_NAVIGATION_MOST)).toBe(GESTURE_NAVIGATION_MOST);
        // three buttons (48), no navigation area (0), no value
        expect(dimOverlayEnd('overlay.Alert', 48)).toBe(0);
        expect(dimOverlayEnd('overlay.Alert', 0)).toBe(0);
        expect(dimOverlayEnd('overlay.Alert', undefined as any)).toBe(0);
        // every other overlay and screen
        expect(dimOverlayEnd('overlay.HomeActions', 24)).toBe(0);
        expect(dimOverlayEnd('overlay.lock', 24)).toBe(0);
        expect(dimOverlayEnd('app.Home', 24)).toBe(0);
        expect(dimOverlayEnd(undefined, 24)).toBe(0);
    });
});
