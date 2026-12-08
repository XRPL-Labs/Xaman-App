import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const source = join(__dirname, '../WindowBackground.java');
const probe = join(__dirname, 'WindowBackgroundCoverProbe.java');
const res = join(__dirname, '../../../../../res');

/**
 * The pattern behind the start layout covers the window and keeps its shape. It was a bitmap in the theme,
 * stretched to the window: squeezed on a tall phone.
 */
describe('Android start window: the pattern covers the window and keeps its shape', () => {
    const rows = (): number[][] => {
        const dir = mkdtempSync(join(tmpdir(), 'window-background-cover-'));
        execFileSync('javac', ['-d', dir, source, probe], { encoding: 'utf8' });
        const out = execFileSync('java', ['-cp', dir, 'WindowBackgroundCoverProbe'], { encoding: 'utf8' });
        return out.trim().split('\n').map((line) => JSON.parse(line));
    };

    it('one scale for both directions, the picture in the centre, the whole area covered', () => {
        const [tall, wide, same, offset, noPicture, noArea] = rows();

        // tall phone: scale 2400 / 2532; the width is cut the same at both sides
        expect(tall).toEqual([-305, 0, 1385, 2400]);
        // wide window: scale 2560 / 1782; the height is cut the same at the top and the bottom
        expect(wide).toEqual([0, -1019, 2560, 2619]);
        expect(same).toEqual([0, 0, 891, 1266]);
        expect(offset).toEqual([10, -30, 210, 170]);
        // no size: the area itself
        expect(noPicture).toEqual([0, 0, 1080, 2400]);
        expect(noArea).toEqual([5, 5, 5, 5]);

        // the shape of the picture is kept (within one pixel of rounding)
        for (const [left, top, right, bottom] of [tall, wide]) {
            const shape = (right - left) / (bottom - top);
            expect(Math.abs(shape - 1782 / 2532)).toBeLessThan(0.001);
        }
    });

    it('the theme has the plain colour, and no drawable stretches the pattern', () => {
        const styles = readFileSync(join(res, 'values/styles.xml'), 'utf8');
        expect(styles).toContain('<item name="android:windowBackground">@color/splash_screen_background</item>');
        expect(existsSync(join(res, 'drawable/splash_window.xml'))).toBe(false);

        // the start layout draws the pattern as a centre crop: the window drawable is the same picture
        const layout = readFileSync(join(res, 'layout/activity_splash.xml'), 'utf8');
        expect(layout).toMatch(/android:scaleType="centerCrop"\s+android:src="@drawable\/splash_screen_patterns"/);

        const activity = readFileSync(join(__dirname, '../LaunchActivity.java'), 'utf8');
        const set = activity.indexOf('setContentView(R.layout.activity_splash);');
        const background = activity.indexOf('applyStartWindowBackground(window);');
        // after the content is set: older Android versions take the theme drawable when the content is made
        expect(set).toBeGreaterThan(-1);
        expect(background).toBeGreaterThan(set);
        expect(activity).toContain('new CoverDrawable(');
    });
});
