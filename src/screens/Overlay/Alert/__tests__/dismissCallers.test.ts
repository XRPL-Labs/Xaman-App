/**
 * Issue 719: the alert overlay takes one dismiss only (PR 707); a second call drops its callback. This is
 * the list of the callers, read from the source: a new caller fails here, so that it is checked against
 * that rule (no caller may need a second dismiss of one alert, or the callback of a second call).
 *
 * The callers on 2026-12-07:
 * - the alert itself: the optional backdrop, its own "Back" button (an alert with no buttons) and each button the
 *   caller gave (`dismiss(button.onPress)`). No other code can call `dismiss`: nothing has a reference to
 *   the alert (it is shown through `Navigator.showAlertModal`, which gives none);
 * - `Navigator.dismissOverlay(AppScreens.Overlay.Alert)` (the close of the overlay by its name, not the
 *   `dismiss` of the alert): the alert itself only. The send step to a recipient also called it, in the handler
 *   of its own alert button; that handler runs after the alert is closed (see the test of the order in
 *   dismissOnce.test.tsx), so the call closed nothing, or another alert that showed at that moment. It is gone
 *   since 2026-12-08 (issue 719).
 */
// (the babel set-up of the app gives an empty module for `fs`)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const SRC = path.join(__dirname, '../../../..');

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry: any) => {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return ['__tests__', '__mocks__', 'node_modules'].includes(entry.name) ? [] : sourceFiles(file);
        }
        return /\.(ts|tsx|js|jsx)$/.test(entry.name) ? [file] : [];
    });

const filesWith = (pattern: RegExp) =>
    sourceFiles(SRC)
        .filter((file) => pattern.test(fs.readFileSync(file, 'utf8')))
        .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
        .sort();

describe('the callers of the dismiss of the alert overlay', () => {
    const alert = fs.readFileSync(path.join(SRC, 'screens/Overlay/Alert/AlertOverlay.tsx'), 'utf8');

    it('the source folder is the one of the app', () => {
        expect(fs.existsSync(path.join(SRC, 'screens/Overlay/Alert/AlertOverlay.tsx'))).toBe(true);
        expect(sourceFiles(SRC).length).toBeGreaterThan(500);
    });

    it('only the Back button, caller buttons and optional backdrop can dismiss an alert', () => {
        const calls = alert.match(/this\.dismiss\b(\([^)]*\))?/g) || [];
        expect(calls).toEqual(['this.dismiss', 'this.dismiss(b.onPress)', 'this.dismiss()']);
        expect(alert).toContain('testID="back-button" onPress={this.dismiss}');
    });

    it('the dismiss is guarded: the second call returns before it closes or answers anything', () => {
        const start = alert.indexOf('dismiss = (callback?: () => void) => {');
        expect(start).toBeGreaterThan(-1);
        const body = alert.slice(start, alert.indexOf('\n    };', start));
        const guard = body.indexOf('if (this.dismissed) return;');
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(body.indexOf('Navigator.dismissOverlay'));
        expect(guard).toBeLessThan(body.indexOf('onDismissed()'));
        expect(guard).toBeLessThan(body.indexOf('callback()'));
    });

    it('no code keeps a reference to an alert to call its dismiss', () => {
        expect(filesWith(/AlertOverlay\b[^\n]*\bref\b|createRef<AlertOverlay>/)).toEqual([]);
        // the class is used by its own folder and by the list of screens only
        expect(filesWith(/from '[^']*\/AlertOverlay'/)).toEqual([
            'screens/Overlay/Alert/index.ts',
        ]);
    });

    it('the close of the overlay by its name has one caller: the alert itself', () => {
        expect(filesWith(/dismissOverlay\(\s*AppScreens\.Overlay\.Alert\s*\)/)).toEqual([
            'screens/Overlay/Alert/AlertOverlay.tsx',
        ]);
    });
});
