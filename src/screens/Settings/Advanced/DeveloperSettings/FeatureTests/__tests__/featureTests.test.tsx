/**
 * Developer settings > Feature tests (issue 745): the list of pages, the registration of the screens,
 * the shared frame and the shared result box.
 *
 * This test must pass with every page, built or not. So it does not load the code of a page: a real page
 * needs its own mocks (native modules, components), and those are in the test of the page, in its own folder.
 * What this test must know about a page (its folder, its screen name, its registration), it reads from the
 * source text.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';

import { FEATURE_TEST_PAGES, FEATURE_TEST_PAGE_LIST } from '../pages';
import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { MAX_BYTES, MAX_TEXT } from '../components/formatRaw';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header' }));

// (the jest set-up of the app replaces fs)
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const FOLDER = path.join(__dirname, '..');
const read = (...parts: string[]): string => fs.readFileSync(path.join(FOLDER, ...parts), 'utf8');

// the key of a page in FEATURE_TEST_PAGES is the name of its folder and of its view
const KEYS = Object.keys(FEATURE_TEST_PAGES) as Array<keyof typeof FEATURE_TEST_PAGES>;

describe('the list of test pages', () => {
    it('has the ten pages, in the order of the panel', () => {
        expect(FEATURE_TEST_PAGE_LIST.map((page) => [page.id, page.title])).toEqual([
            ['bluetooth', 'Bluetooth LE'],
            ['nfc-transport', 'NFC transport'],
            ['age-range', 'Age range'],
            ['passkeys', 'Passkeys'],
            ['vault-store', 'Vault store'],
            ['post-quantum', 'Post-quantum engine'],
            // the pages for the open real-phone checks of the issue list
            ['biometrics', 'Biometrics'],
            ['front-record', 'Front record'],
            ['crypto-primitives', 'Crypto primitives'],
            ['screen-facts', 'Screen facts'],
        ]);
    });

    it('gives every page its own screen name and its own test ids', () => {
        const unique = (values: string[]) => new Set(values).size === values.length;
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.screen))).toBe(true);
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.rowTestID))).toBe(true);
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.viewTestID))).toBe(true);
        expect(FEATURE_TEST_PAGE_LIST.map((page) => page.screen).sort()).toEqual(
            Object.values(AppScreens.Settings.FeatureTests).sort(),
        );
    });

    it('has no screen name that another screen of the app has', () => {
        const names: string[] = [];
        const collect = (value: any) => {
            if (typeof value === 'string') names.push(value);
            else Object.values(value).forEach(collect);
        };
        collect(AppScreens);
        FEATURE_TEST_PAGE_LIST.forEach((page) => {
            expect(names.filter((name) => name === page.screen)).toHaveLength(1);
        });
    });
});

describe.each(KEYS)('the %s test page', (key) => {
    const page = FEATURE_TEST_PAGES[key];

    it('has its own folder with its view and its index', () => {
        expect(fs.existsSync(path.join(FOLDER, key, 'index.ts'))).toBe(true);
        expect(fs.existsSync(path.join(FOLDER, key, `${key}TestView.tsx`))).toBe(true);
        expect(read(key, 'index.ts')).toMatch(new RegExp(`export default ${key}TestView;`));
    });

    it('is the screen of its entry in the list, and uses the shared frame', () => {
        const view = read(key, `${key}TestView.tsx`);
        expect(AppScreens.Settings.FeatureTests[key]).toBe(page.screen);
        expect(view).toContain(`static screenName = AppScreens.Settings.FeatureTests.${key};`);
        expect(view).toContain(`FEATURE_TEST_PAGES.${key}`);
        expect(view).toMatch(/<FeatureTestScreen\s+page=\{/);
    });

    it('is registered: the index of this folder gives it to the list of screens of the app', () => {
        expect(read('index.ts')).toContain(`export { default as ${key}Test } from './${key}';`);
        const screens: string = fs.readFileSync(path.join(FOLDER, '../../../../index.ts'), 'utf8');
        const imported = /import \{([^}]+)\} from '\.\/Settings\/Advanced\/DeveloperSettings\/FeatureTests';/.exec(
            screens,
        );
        expect(imported).not.toBeNull();
        expect(imported![1].split(',').map((name) => name.trim())).toContain(`${key}Test`);
        // once in the import, once in the list of screens
        expect(screens.match(new RegExp(`\\b${key}Test\\b`, 'g'))).toHaveLength(2);
    });

    it('has a test of its own, in its own folder', () => {
        expect(fs.existsSync(path.join(FOLDER, key, '__tests__', `${key}TestView.test.tsx`))).toBe(true);
    });
});

describe.each(KEYS)('the shared frame, for the %s page', (key) => {
    const page = FEATURE_TEST_PAGES[key];
    let tree: ReactTestRenderer;

    beforeEach(() => {
        act(() => {
            tree = renderer.create(
                <FeatureTestScreen page={page}>
                    <Text testID="content">content of the page</Text>
                </FeatureTestScreen>,
            );
        });
    });
    afterEach(() => {
        act(() => tree.unmount());
    });

    it('has the root test id, the name of the module in the header, a back button, and the content', () => {
        expect(tree.root.findAll((node) => node.props.testID === page.viewTestID).length).toBeGreaterThan(0);
        expect(tree.root.findAll((node) => node.props.testID === `${page.viewTestID}-scroll`).length).toBeGreaterThan(
            0,
        );
        expect(tree.root.findAll((node) => node.props.testID === 'content').length).toBeGreaterThan(0);
        const header = tree.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: page.title });
        expect(header.props.leftComponent.testID).toBe('back-button');
        expect(header.props.leftComponent.onPress).toBe(Navigator.pop);
    });
});

describe('formatRaw', () => {
    it('keeps a string as it is', () => {
        expect(formatRaw('tesSUCCESS')).toBe('tesSUCCESS');
        expect(formatRaw('')).toBe('');
    });

    it('gives other values as JSON', () => {
        expect(formatRaw({ status: 'on', count: 2, list: [true, null] })).toBe(
            JSON.stringify({ status: 'on', count: 2, list: [true, null] }, null, 2),
        );
        expect(formatRaw(42)).toBe('42');
        expect(formatRaw(null)).toBe('null');
        expect(formatRaw(false)).toBe('false');
        expect(formatRaw(undefined)).toBe('undefined');
    });

    it('shows the name, the message and the own fields of an error, not its stack', () => {
        const error: any = new Error('The user cancelled');
        error.code = 'E_CANCELLED';
        error.domain = 'ASAuthorizationError';
        error.userInfo = { reason: 1001 };
        error.nativeStackIOS = ['0x1', '0x2'];
        expect(JSON.parse(formatRaw(error))).toEqual({
            name: 'Error',
            message: 'The user cancelled',
            code: 'E_CANCELLED',
            domain: 'ASAuthorizationError',
            userInfo: { reason: 1001 },
        });
    });

    it('shows bytes as hex, and values that JSON does not have', () => {
        const value = { bytes: new Uint8Array([0, 10, 255]), big: BigInt(7), nothing: undefined };
        expect(JSON.parse(formatRaw(value))).toEqual({
            bytes: 'hex:000aff',
            big: '7n',
            nothing: '[undefined]',
        });
        expect(JSON.parse(formatRaw({ rate: NaN, when: new Date(0) }))).toEqual({
            rate: 'NaN',
            when: '1970-01-01T00:00:00.000Z',
        });
    });

    it('shows the cause of an error, and fields that a loop over the keys does not give', () => {
        const cause: any = new Error('Timeout');
        cause.code = 3;
        const error: any = new Error('The read failed');
        Object.defineProperty(error, 'cause', { value: cause, enumerable: false });
        Object.defineProperty(error, 'status', { value: 0x6a82, enumerable: false });
        expect(JSON.parse(formatRaw(error))).toEqual({
            name: 'Error',
            message: 'The read failed',
            cause: { name: 'Error', message: 'Timeout', code: 3 },
            status: 0x6a82,
        });
    });

    it('shows what is in a Map and in a Set', () => {
        const value = { byId: new Map<string, unknown>([['a', new Uint8Array([1])]]), seen: new Set([1, 'x']) };
        expect(JSON.parse(formatRaw(value))).toEqual({
            byId: { Map: [['a', 'hex:01']] },
            seen: { Set: [1, 'x'] },
        });
        expect(JSON.parse(formatRaw(new Map()))).toEqual({ Map: [] });
    });

    it('cuts a long buffer and a long text, and says how long the full value is', () => {
        const shown = formatRaw(new Uint8Array(MAX_BYTES + 10).fill(0xab));
        expect(shown).toContain(`(the first ${MAX_BYTES} of ${MAX_BYTES + 10} bytes)`);
        expect(shown.match(/ab/g)).toHaveLength(MAX_BYTES);
        // at the limit: all of it, no note
        expect(JSON.parse(formatRaw(new Uint8Array(MAX_BYTES)))).toBe(`hex:${'00'.repeat(MAX_BYTES)}`);

        const long = 'x'.repeat(MAX_TEXT + 5);
        expect(formatRaw(long)).toBe(`${'x'.repeat(MAX_TEXT)}… (the first ${MAX_TEXT} of ${MAX_TEXT + 5} characters)`);
        expect(formatRaw('x'.repeat(MAX_TEXT))).toBe('x'.repeat(MAX_TEXT));
    });

    it('does not stop on a value that points to itself', () => {
        const loop: any = { name: 'loop' };
        loop.self = loop;
        expect(JSON.parse(formatRaw(loop))).toEqual({ name: 'loop', self: '[circular]' });
    });
});

describe('ResultBox', () => {
    const render = ({ title, result, error }: { title?: string; result?: unknown; error?: unknown }) => {
        let tree!: ReactTestRenderer;
        act(() => {
            tree = renderer.create(<ResultBox testID="scan-box" title={title} result={result} error={error} />);
        });
        return tree;
    };
    const text = (tree: ReactTestRenderer, testID: string) =>
        tree.root.findAll((node) => node.props.testID === testID)[0];

    it('shows the raw result as text that can be selected', () => {
        const tree = render({ title: 'scan()', result: { found: 2 } });
        const result = text(tree, 'scan-box-result');
        expect(result.props.selectable).toBe(true);
        expect(result.props.children).toBe(JSON.stringify({ found: 2 }, null, 2));
        expect(text(tree, 'scan-box-error')).toBeUndefined();
        expect(text(tree, 'scan-box-empty')).toBeUndefined();
        expect(text(tree, 'scan-box')).toBeDefined();
    });

    it('shows the raw error as text that can be selected', () => {
        const error: any = new Error('No Bluetooth');
        error.code = 'E_OFF';
        const tree = render({ error });
        const shown = text(tree, 'scan-box-error');
        expect(shown.props.selectable).toBe(true);
        expect(JSON.parse(shown.props.children)).toEqual({ name: 'Error', message: 'No Bluetooth', code: 'E_OFF' });
        expect(text(tree, 'scan-box-result')).toBeUndefined();
    });

    it('shows a result that is `null` or empty (only `undefined` is "no result")', () => {
        expect(text(render({ result: null }), 'scan-box-result').props.children).toBe('null');
        expect(text(render({ result: '' }), 'scan-box-result').props.children).toBe('');
    });

    it('says so while there is no result and no error', () => {
        const tree = render({});
        expect(text(tree, 'scan-box-empty')).toBeDefined();
        expect(text(tree, 'scan-box-result')).toBeUndefined();
        expect(text(tree, 'scan-box-error')).toBeUndefined();
    });
});
