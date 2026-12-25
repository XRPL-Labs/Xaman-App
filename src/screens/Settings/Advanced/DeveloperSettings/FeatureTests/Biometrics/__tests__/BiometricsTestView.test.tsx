/**
 * Feature test: the Biometrics page (issue #727).
 *
 * The page runs here on a double of the native biometric module. The double has every function of the real
 * module: the two that the page may reach (`isSensorAvailable`, `authenticate`) and `refreshAuthenticationKey`,
 * which it must never reach (it deletes and makes the key). After each test: no other function was called.
 */
import fs from 'fs';
import path from 'path';

import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Clipboard } from '@common/helpers/clipboard';
import { Biometric } from '@common/libs/biometric';

import { FEATURE_TEST_PAGES } from '../../pages';
import { MAX_TRIES, NOT_IN_BUILD, PROMPT_REASON, RESOLVED_WITHOUT_VALUE, TEXTS } from '../texts';
import BiometricsTestView from '..';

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
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header', Button: 'Button' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

const PAGE = FEATURE_TEST_PAGES.Biometrics;
const ID = PAGE.viewTestID;

/* The double of the native module ==================================================================== */
const ALLOWED = ['isSensorAvailable', 'authenticate'];

type Native = Record<string, jest.Mock>;

const makeNative = (): Native => ({
    isSensorAvailable: jest.fn(() => Promise.resolve('Biometrics')),
    authenticate: jest.fn(() => Promise.resolve('Biometrics')),
    refreshAuthenticationKey: jest.fn(() => Promise.resolve(true)),
});

// a rejection as React Native gives it for `promise.reject(code, message)`
const nativeError = (code: string, message: string, more: Record<string, unknown> = {}) =>
    Object.assign(new Error(message), { code, userInfo: null, nativeStackAndroid: [{ methodName: 'x' }], ...more });

const originalModule: any = NativeModules.BiometricModule;

/* The page under test ==================================================================== */
describe('the Biometrics test page', () => {
    let tree: ReactTestRenderer | undefined;
    let native: Native | undefined;
    let consoleError: jest.SpyInstance;

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        });
    };

    const mount = async (module: Native | undefined) => {
        native = module;
        NativeModules.BiometricModule = module as any;
        act(() => {
            tree = renderer.create(<BiometricsTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree!.root.findAll((node) => node.props.testID === testID);
    const has = (testID: string) => nodes(testID).length > 0;
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        const { children } = found[found.length - 1].props;
        return Array.isArray(children) ? children.join('') : `${children}`;
    };
    const control = (testID: string) => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        return found[0];
    };
    const press = async (testID: string) => {
        act(() => {
            control(testID).props.onPress();
        });
        await flush();
    };

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        (Clipboard.setString as jest.Mock).mockReset();
    });

    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;

        // the safety rule of the page, for every test
        if (native) {
            const module = native;
            Object.keys(module)
                .filter((name) => !ALLOWED.includes(name))
                .forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
            (module.authenticate?.mock.calls || []).forEach((call) => expect(call).toEqual([PROMPT_REASON]));
            (module.isSensorAvailable?.mock.calls || []).forEach((call) => expect(call).toEqual([]));
        }
        native = undefined;
        NativeModules.BiometricModule = originalModule;

        // no React warning (for example a state that is set after the page is gone)
        expect(consoleError.mock.calls).toEqual([]);
        consoleError.mockRestore();
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(BiometricsTestView.screenName).toBe(AppScreens.Settings.FeatureTests.Biometrics);
        expect(BiometricsTestView.screenName).toBe(PAGE.screen);
        expect(BiometricsTestView.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the header, the how-to block with the issue, and the safety note', async () => {
        await mount(makeNative());

        expect(has(PAGE.viewTestID)).toBe(true);
        const header = tree!.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        expect(has(`${ID}-how-to`)).toBe(true);
        expect(TEXTS.howToTitle).toContain('#727');
        expect(TEXTS.howTo.join(' ')).toContain('Copy results');
        expect(text(`${ID}-note`)).toContain('This page changes nothing in the app');
        // "changes nothing" is for the app only: the refused tries count for the lock-out of the system (issue 745)
        expect(text(`${ID}-note`)).toContain('The phone itself counts each refused finger or face');
        expect(text(`${ID}-note`)).toContain('lock-out of the system');
        expect(TEXTS.howTo.join(' ')).toContain('Stop after 2 or 3 refused tries');
        expect(PROMPT_REASON).not.toContain('changes nothing');
        expect(text(`${ID}-reason`)).toBe(PROMPT_REASON);
        expect(text(`${ID}-module`)).toBe(TEXTS.inThisBuild);
        expect(text(`${ID}-system`)).toMatch(/^(ios|android) /);
        expect(text(`${ID}-device`)).toContain('Apple iPhone13,4');
    });

    it('has a test id on every control, and does no native call at import or at mount', async () => {
        const module = makeNative();
        NativeModules.BiometricModule = module as any;
        jest.isolateModules(() => {
            // eslint-disable-next-line global-require
            expect(typeof require('..').default).toBe('function');
        });
        Object.keys(module).forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));

        await mount(module);
        Object.keys(module).forEach((name) => expect([name, module[name].mock.calls]).toEqual([name, []]));
        ['sensor', 'authenticate', 'copy'].forEach((name) =>
            expect(typeof control(`${ID}-${name}-button`).props.onPress).toBe('function'),
        );
        expect(text(`${ID}-sensor-status`)).toBe(TEXTS.callNone);
        expect(text(`${ID}-authenticate-status`)).toBe(TEXTS.callNone);
        expect(has(`${ID}-sensor-box-empty`)).toBe(true);
        expect(has(`${ID}-authenticate-box-empty`)).toBe(true);
        expect(has(`${ID}-tries-empty`)).toBe(true);
    });

    it('checks the sensor on a tap and shows the raw result', async () => {
        await mount(makeNative());
        await press(`${ID}-sensor-button`);

        expect(native!.isSensorAvailable.mock.calls).toEqual([[]]);
        expect(native!.authenticate).not.toHaveBeenCalled();
        expect(text(`${ID}-sensor-box-result`)).toBe('Biometrics');
        expect(text(`${ID}-sensor-status`)).toMatch(/^Resolved: Biometrics \(\d+ ms\)$/);
        expect(has(`${ID}-sensor-app-box`)).toBe(false);
    });

    it('shows the raw error of the sensor check and the error that the app gets', async () => {
        const module = makeNative();
        module.isSensorAvailable.mockRejectedValue(nativeError('NOT_MEET_SECURITY_REQUIREMENTS', ''));
        await mount(module);
        await press(`${ID}-sensor-button`);

        expect(JSON.parse(text(`${ID}-sensor-box-error`))).toEqual({
            name: 'Error',
            message: '',
            code: 'NOT_MEET_SECURITY_REQUIREMENTS',
            userInfo: null,
        });
        expect(JSON.parse(text(`${ID}-sensor-app-box-error`))).toEqual({
            name: 'NOT_MEET_SECURITY_REQUIREMENTS',
            message: 'NOT_MEET_SECURITY_REQUIREMENTS',
        });
        expect(text(`${ID}-sensor-status`)).toMatch(/^Rejected: NOT_MEET_SECURITY_REQUIREMENTS \(\d+ ms\)$/);
    });

    it('authenticates with the fixed reason and shows the raw result', async () => {
        await mount(makeNative());
        await press(`${ID}-authenticate-button`);

        expect(native!.authenticate.mock.calls).toEqual([[PROMPT_REASON]]);
        expect(text(`${ID}-authenticate-box-result`)).toBe('Biometrics');
        expect(text(`${ID}-authenticate-status`)).toMatch(/^Resolved: Biometrics \(\d+ ms\)$/);
        expect(text(`${ID}-tries`)).toMatch(/^1\. \S+ authenticate \d+ ms Resolved: Biometrics$/);
    });

    it('shows ALL fields of the raw error of a refusal, next to what the app gets (only the code)', async () => {
        const module = makeNative();
        module.authenticate.mockRejectedValue(
            nativeError('BIOMETRIC_ERROR', 'Biometrics', { domain: 'RCTErrorDomain', extra: { lockout: 7 } }),
        );
        await mount(module);
        await press(`${ID}-authenticate-button`);

        const raw = JSON.parse(text(`${ID}-authenticate-box-error`));
        expect(raw).toEqual({
            name: 'Error',
            message: 'Biometrics',
            code: 'BIOMETRIC_ERROR',
            userInfo: null,
            domain: 'RCTErrorDomain',
            extra: { lockout: 7 },
        });
        // the error of the layer of the app: made by the layer's own function, so the two can not differ
        expect(JSON.parse(text(`${ID}-authenticate-app-box-error`))).toEqual(
            JSON.parse(JSON.stringify({ name: 'BIOMETRIC_ERROR', message: 'BIOMETRIC_ERROR' })),
        );
        const fromLayer = Biometric.normalizeError('BIOMETRIC_ERROR' as any);
        expect(text(`${ID}-authenticate-app-box-error`)).toContain(`"name": "${fromLayer.name}"`);
        expect(has(`${ID}-authenticate-box-result`)).toBe(false);
        expect(text(`${ID}-authenticate-status`)).toMatch(/^Rejected: BIOMETRIC_ERROR \(\d+ ms\)$/);
    });

    it('is the same answer that the layer of the app gives for the same native answers', async () => {
        // the layer of the app reads the module at its import: load it again with the double in place
        const module = makeNative();
        module.authenticate.mockRejectedValueOnce(nativeError('USER_CANCEL', 'Biometrics'));
        NativeModules.BiometricModule = module as any;
        let layer: any;
        jest.isolateModules(() => {
            // eslint-disable-next-line global-require
            layer = require('@common/libs/biometric').Biometric;
        });
        const fromLayer = await layer.authenticate(PROMPT_REASON).catch((error: Error) => error);
        native = module;
        module.authenticate.mockClear();

        module.authenticate.mockRejectedValueOnce(nativeError('USER_CANCEL', 'Biometrics'));
        await mount(module);
        await press(`${ID}-authenticate-button`);
        expect(text(`${ID}-authenticate-app-box-error`)).toBe(
            JSON.stringify({ name: fromLayer.name, message: fromLayer.message }, null, 2),
        );
        expect(await layer.isSensorAvailable()).toBe('Biometrics');
    });

    it('a rejection without a value shows as text', async () => {
        const module = makeNative();
        // a native module can reject without a reason
        // eslint-disable-next-line prefer-promise-reject-errors
        module.authenticate.mockImplementation(() => Promise.reject(undefined));
        await mount(module);
        await press(`${ID}-authenticate-button`);

        expect(text(`${ID}-authenticate-box-error`)).toBe('undefined');
    });

    it('a call that resolves without a value shows that as text', async () => {
        const module = makeNative();
        module.isSensorAvailable.mockResolvedValue(undefined);
        await mount(module);
        await press(`${ID}-sensor-button`);

        expect(text(`${ID}-sensor-box-result`)).toBe(RESOLVED_WITHOUT_VALUE);
    });

    it('one tap is one call: a second tap while the prompt is up does nothing', async () => {
        await mount(makeNative());
        let resolve: (value: string) => void = () => {};
        native!.authenticate.mockImplementation(
            () =>
                new Promise((done) => {
                    resolve = done;
                }),
        );

        act(() => {
            control(`${ID}-authenticate-button`).props.onPress();
            control(`${ID}-authenticate-button`).props.onPress();
        });
        await flush();
        expect(text(`${ID}-authenticate-status`)).toBe(TEXTS.callRunning);
        expect(control(`${ID}-authenticate-button`).props.isDisabled).toBe(true);
        expect(native!.authenticate).toHaveBeenCalledTimes(1);

        await act(async () => resolve('FaceID'));
        await flush();
        expect(text(`${ID}-authenticate-box-result`)).toBe('FaceID');
        await press(`${ID}-authenticate-button`);
        expect(native!.authenticate).toHaveBeenCalledTimes(2);
    });

    it('keeps a list of the tries, the newest last, with a limit', async () => {
        const module = makeNative();
        module.authenticate
            .mockRejectedValueOnce(nativeError('BIOMETRIC_ERROR', 'Biometrics'))
            .mockRejectedValueOnce(nativeError('USER_CANCEL', 'Biometrics'));
        await mount(module);
        await press(`${ID}-authenticate-button`);
        await press(`${ID}-authenticate-button`);
        await press(`${ID}-sensor-button`);
        await press(`${ID}-authenticate-button`);

        const lines = text(`${ID}-tries`).split('\n');
        expect(lines).toHaveLength(4);
        expect(lines[0]).toMatch(/^1\. \S+ authenticate \d+ ms Rejected: BIOMETRIC_ERROR$/);
        expect(lines[1]).toMatch(/^2\. \S+ authenticate \d+ ms Rejected: USER_CANCEL$/);
        expect(lines[2]).toMatch(/^3\. \S+ sensor \d+ ms Resolved: Biometrics$/);
        expect(lines[3]).toMatch(/^4\. \S+ authenticate \d+ ms Resolved: Biometrics$/);

        for (let i = 0; i < MAX_TRIES; i++) await press(`${ID}-sensor-button`);
        expect(text(`${ID}-tries`).split('\n')).toHaveLength(MAX_TRIES);
    });

    it('copies the results: the phone, each call with its raw answer, what the app gets, and the tries', async () => {
        const module = makeNative();
        module.authenticate.mockRejectedValueOnce(nativeError('BIOMETRIC_ERROR', 'Biometrics', { extra: 7 }));
        await mount(module);
        await press(`${ID}-sensor-button`);
        await press(`${ID}-authenticate-button`);
        await press(`${ID}-copy-button`);

        expect(Clipboard.setString).toHaveBeenCalledTimes(1);
        const copied: string = (Clipboard.setString as jest.Mock).mock.calls[0][0];
        expect(copied).toContain(`Feature test: ${PAGE.title}`);
        expect(copied).toContain('Device: Apple iPhone13,4');
        expect(copied).toContain(`Reason (prompt title): ${PROMPT_REASON}`);
        expect(copied).toMatch(/isSensorAvailable\(\): Resolved: Biometrics \(\d+ ms\)\nresult: Biometrics/);
        expect(copied).toMatch(/authenticate\(reason\): Rejected: BIOMETRIC_ERROR \(\d+ ms\)\nraw error: \{/);
        expect(copied).toContain('"extra": 7');
        expect(copied).toContain('app gets: {\n  "name": "BIOMETRIC_ERROR"');
        expect(copied).toMatch(/Tries \(2\):\n1\. .* sensor .*\n2\. .* authenticate .* Rejected: BIOMETRIC_ERROR$/);
        expect(text(`${ID}-copy-status`)).toBe(TEXTS.copied);
    });

    it('says so when the copy fails', async () => {
        await mount(makeNative());
        (Clipboard.setString as jest.Mock).mockImplementation(() => {
            throw new Error('no clipboard');
        });
        await press(`${ID}-copy-button`);
        expect(text(`${ID}-copy-status`)).toBe(`${TEXTS.copyFailed}: no clipboard`);
    });

    describe('without the biometric module in the build', () => {
        it.each([
            ['no module', undefined],
            ['a module without the two functions', { refreshAuthenticationKey: jest.fn() }],
        ])('renders, and each call says "not in this build" (%s)', async (_name, module) => {
            await mount(module as any);

            expect(text(`${ID}-module`)).toBe(TEXTS.notInThisBuild);
            await press(`${ID}-sensor-button`);
            await press(`${ID}-authenticate-button`);
            expect(text(`${ID}-sensor-status`)).toMatch(/^Not in this build \(\d+ ms\)$/);
            expect(text(`${ID}-authenticate-status`)).toMatch(/^Not in this build \(\d+ ms\)$/);
            expect(JSON.parse(text(`${ID}-authenticate-box-error`))).toEqual({
                name: 'Error',
                message: 'BiometricModule.authenticate: not in this build of the app',
                code: NOT_IN_BUILD,
            });
            // no error of the layer for a call that did not reach the module
            expect(has(`${ID}-authenticate-app-box`)).toBe(false);
            if (module) expect((module as any).refreshAuthenticationKey).not.toHaveBeenCalled();
        });
    });

    describe('leaving the page', () => {
        it('does no native call at unmount, and a call that ends later sets no state', async () => {
            await mount(makeNative());
            let resolve: (value: string) => void = () => {};
            native!.authenticate.mockImplementation(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            );
            await press(`${ID}-authenticate-button`);

            const calls = () => Object.keys(native!).map((name) => native![name].mock.calls.length);
            const before = calls();
            act(() => tree!.unmount());
            tree = undefined;
            expect(calls()).toEqual(before);

            await act(async () => resolve('Biometrics'));
            for (let i = 0; i < 10; i++) await Promise.resolve();
            expect(calls()).toEqual(before);
            // the check after each test: no console.error (no state after unmount)
        });
    });

    describe('the source of the page', () => {
        const folder = path.join(__dirname, '..');
        const sources = fs
            .readdirSync(folder)
            .filter((name) => /\.(ts|tsx)$/.test(name))
            .map((name) => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));
        // the code without its comments (a comment may name what the code must not do)
        const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

        it('reaches the native module in one file, with the two read calls only', () => {
            expect(sources.map((source) => source.name).sort()).toEqual([
                'BiometricsTestView.tsx',
                'biometricCalls.ts',
                'index.ts',
                'styles.tsx',
                'texts.ts',
            ]);
            sources.forEach(({ name, text: full }) => {
                const source = code(full);
                // never the function that deletes and makes the key; never a setting or the lock of the app
                ['refreshAuthenticationKey', 'AuthenticationService', 'CoreRepository', '@store'].forEach((word) =>
                    expect([name, word, source.includes(word)]).toEqual([name, word, false]),
                );
                expect([name, source.includes('NativeModules')]).toEqual([name, name === 'biometricCalls.ts']);
            });
            const calls = code(sources.find((source) => source.name === 'biometricCalls.ts')!.text);
            expect(calls.match(/\.(isSensorAvailable|authenticate)\([^)]*\)/g)).toEqual([
                '.isSensorAvailable()',
                '.authenticate(PROMPT_REASON)',
            ]);
        });

        it('imports only the modules of this list, each file its own', () => {
            const allowed: Record<string, string[]> = {
                'BiometricsTestView.tsx': [
                    'react',
                    'react-native',
                    '@common/constants',
                    '@common/helpers/clipboard',
                    '@common/helpers/device',
                    '@components/General',
                    '@screens/Settings/SettingsSection',
                    '../components',
                    '../pages',
                    './biometricCalls',
                    './texts',
                    './styles',
                ],
                'biometricCalls.ts': ['react-native', '@common/libs/biometric', './texts'],
                'index.ts': ['./BiometricsTestView'],
                'styles.tsx': ['@services/StyleService', '@theme'],
                'texts.ts': [],
            };
            const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g;
            expect(Object.keys(allowed).sort()).toEqual(sources.map((source) => source.name).sort());
            sources.forEach(({ name, text: source }) => {
                const imported = Array.from(source.matchAll(specifier), (match) => match[2]);
                expect([name, imported]).toEqual([name, allowed[name]]);
                expect([name, /\brequire\s*\(|\bimport\s*\(/.test(source)]).toEqual([name, false]);
            });
        });
    });
});
