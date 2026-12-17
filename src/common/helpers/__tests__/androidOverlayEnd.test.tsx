import fs from 'fs';
import path from 'path';

import { AppScreens } from '@common/constants';

import { BOTTOM_PANEL_OVERLAYS, OVERLAY_TO_SCREEN_END } from '../androidWindowLayout';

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
