import { execFileSync } from 'child_process';
import { join } from 'path';

describe('Android navigation inset background', () => {
    it('prefers the tab container, then the app theme, and keeps splash and OS fallbacks', () => {
        const script = join(__dirname, '../../../../../../../../../scripts/test-android-nav-inset-background.py');
        const result = JSON.parse(execFileSync('python3', [script], { encoding: 'utf8' }));

        expect(result).toMatchObject({ cases: 17, passed: 17, failures: [], actual_production_methods_compiled: true });
    });
});
