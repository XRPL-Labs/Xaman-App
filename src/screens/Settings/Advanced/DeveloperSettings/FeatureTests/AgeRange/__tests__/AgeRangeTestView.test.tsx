/**
 * Feature test: the AgeRange page (issue 745).
 *
 * This test belongs to the page: the page changes it, with the mocks that the page needs (see README.md of
 * the Feature tests folder).
 *
 * The native module is a mock (`NativeModules.AgeRangeModule`). The JS layer (`@common/libs/ageRange`) and the
 * shared parts of the test pages (`ResultBox`, `formatRaw`) are the real ones.
 */
import fs from 'fs';
import path from 'path';

import React from 'react';
import { Alert, AppState, NativeModules, Platform } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { AgeRangeErrors, AgeRangeNotAvailableReasons } from '@common/libs/ageRange';

import { formatRaw } from '../../components';
import { FEATURE_TEST_PAGES } from '../../pages';
import AgeRangeTestView from '..';
import { AGE_PRESETS, IDS, MAX_ANSWERS, QUESTION, TEXTS, availabilityVerdict, requestQuestion } from '../texts';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
// the question before a request goes through the real `Prompt` helper to `Alert.alert` of React Native
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@common/helpers/app', () => ({ CloseOpenDialogs: () => Promise.resolve(0) }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header' }));
// the parts of a settings row
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/TouchableDebounce', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { TouchableDebounce: MockView };
});
jest.mock('@components/General/Switch', () => ({ Switch: 'Switch' }));

const PAGE = FEATURE_TEST_PAGES.AgeRange;
const FOLDER = path.join(__dirname, '..');

/* Fixtures ==================================================================== */
const nativeError = (code: string, message = 'native detail') => Object.assign(new Error(message), { code });

// a promise that the test settles later: a request while the sheet of the system is open
const later = () => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (error: unknown) => void = () => {};
    const promise = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
};

describe('the AgeRange test page', () => {
    const native = NativeModules.AgeRangeModule;
    const platform = { OS: Platform.OS, Version: Platform.Version };

    let tree: ReactTestRenderer;
    let alert: jest.SpyInstance;

    const setPlatform = (OS: string, Version: string | number) => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => OS });
        Object.defineProperty(Platform, 'Version', { configurable: true, get: () => Version });
    };

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        });
    };

    const open = async () => {
        act(() => {
            tree = renderer.create(<AgeRangeTestView />);
        });
        await flush();
    };

    const nodes = (testID: string) => tree.root.findAll((node) => node.props.testID === testID);
    const text = (testID: string): string => {
        const found = nodes(testID);
        expect(found.length).toBeGreaterThan(0);
        const { children } = found[0].props;
        return Array.isArray(children) ? children.join('') : children;
    };
    const tap = async (testID: string) => {
        const row = tree.root.findAll(
            (node) => node.props.testID === testID && typeof node.props.onPress === 'function',
        )[0];
        act(() => row.props.onPress());
        await flush();
    };

    type DialogButton = { text: string; style?: string; onPress?: () => void };
    // the question that the last tap on a request row opened
    const question = () => {
        expect(alert).toHaveBeenCalled();
        const [title, message, buttons, options] = alert.mock.calls[alert.mock.calls.length - 1];
        return { title, message, buttons: buttons as DialogButton[], options };
    };
    const answer = async (buttonText: string) => {
        const button = question().buttons.find((item) => item.text === buttonText);
        expect(button).toBeDefined();
        act(() => button?.onPress?.());
        await flush();
    };
    // a tap on a request row, and "Continue" in its question
    const request = async (testID: string) => {
        const before = alert.mock.calls.length;
        await tap(testID);
        expect(alert).toHaveBeenCalledTimes(before + 1);
        await answer(QUESTION.continue);
    };

    beforeEach(() => {
        NativeModules.AgeRangeModule = native;
        jest.clearAllMocks();
        native.isAvailable.mockReset().mockResolvedValue(true);
        native.requestAgeRange
            .mockReset()
            .mockResolvedValue({ status: 'shared', lowerBound: 18, source: 'self', sourceDetail: 'selfDeclared' });
        setPlatform('ios', '27.2');
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        // the app is in front (the JS layer asks only then: issue 731)
        (AppState as any).currentState = 'active';
    });

    afterEach(() => {
        if (tree) act(() => tree.unmount());
        NativeModules.AgeRangeModule = native;
        setPlatform(platform.OS, platform.Version);
        jest.restoreAllMocks();
    });

    describe('the frame', () => {
        it('is the screen of its entry in the list, and hides the tab bar', () => {
            expect(AgeRangeTestView.screenName).toBe(AppScreens.Settings.FeatureTests.AgeRange);
            expect(AgeRangeTestView.screenName).toBe(PAGE.screen);
            expect(AgeRangeTestView.options()).toEqual({ bottomTabs: { visible: false } });
        });

        it('has its root test id and the name of the module in the header', async () => {
            await open();
            expect(nodes(PAGE.viewTestID).length).toBeGreaterThan(0);
            const header = tree.root.find((node) => (node.type as any) === 'Header');
            expect(header.props.centerComponent).toEqual({ text: PAGE.title });
        });

        it('says in plain English what the page does and does not do', async () => {
            await open();
            const note = text(IDS.note);
            expect(note).toContain('only shows the answer');
            expect(note).toContain('stores nothing');
            expect(note).toContain('sends nothing to a server');
            expect(note).toContain('changes no setting and no behaviour of the app');
            expect(note).toContain('one request for each tap');
            expect(note).toContain('"Continue" in the question of the app');
        });

        it('has the effects of a request in its note: the same text as the question', async () => {
            await open();
            expect(text(IDS.effects)).toBe(QUESTION.ios);
        });

        it('shows the platform and the OS version', async () => {
            await open();
            expect(text(IDS.platform)).toBe('ios 27.2');
        });

        it('shows the API level and the release name on Android', async () => {
            setPlatform('android', 30);
            const constants = jest.spyOn(Platform, 'constants', 'get').mockReturnValue({ Release: '11' } as any);
            await open();
            expect(text(IDS.platform)).toBe('android API 30 (Android 11)');
            constants.mockRestore();
        });
    });

    describe('nothing without the user', () => {
        it('does not look up the native module at import', () => {
            const lookUps = jest.fn(() => native);
            Object.defineProperty(NativeModules, 'AgeRangeModule', { configurable: true, get: lookUps, set: () => {} });
            try {
                jest.isolateModules(() => {
                    // eslint-disable-next-line global-require
                    const isolated = require('..');
                    expect(isolated.default.screenName).toBe(PAGE.screen);
                });
                expect(lookUps).not.toHaveBeenCalled();
                expect(native.isAvailable).not.toHaveBeenCalled();
                expect(native.requestAgeRange).not.toHaveBeenCalled();
            } finally {
                Object.defineProperty(NativeModules, 'AgeRangeModule', {
                    configurable: true,
                    writable: true,
                    enumerable: true,
                    value: native,
                });
            }
        });

        it('makes no request when the page opens: only the availability check', async () => {
            await open();
            expect(native.requestAgeRange).not.toHaveBeenCalled();
            // one raw call of the page, one call of the JS layer
            expect(native.isAvailable).toHaveBeenCalledTimes(2);
            expect(text(IDS.openCount)).toBe(TEXTS.openCount(0));
            expect(nodes(IDS.noRequestYet).length).toBeGreaterThan(0);
        });

        it('makes no request for a tap on "Check again", on an ages row or on "Clear the answers"', async () => {
            await open();
            await tap(IDS.availabilityButton);
            await tap(IDS.agesRow('13-16-18'));
            await tap(IDS.clearButton);
            expect(native.requestAgeRange).not.toHaveBeenCalled();
            expect(native.isAvailable).toHaveBeenCalledTimes(4);
            // these rows ask nothing
            expect(alert).not.toHaveBeenCalled();
        });

        it('makes no request with time alone', async () => {
            jest.useFakeTimers();
            try {
                await open();
                act(() => {
                    jest.advanceTimersByTime(10 * 60 * 1000);
                });
                await flush();
                expect(jest.getTimerCount()).toBe(0);
                expect(native.requestAgeRange).not.toHaveBeenCalled();
            } finally {
                jest.useRealTimers();
            }
        });
    });

    describe('availability', () => {
        it('available: the raw values of the module and of the layer', async () => {
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictAvailable);
            expect(JSON.parse(text(`${IDS.moduleBox}-result`))).toEqual({
                inBuild: true,
                isAvailable: 'function',
                requestAgeRange: 'function',
            });
            expect(text(`${IDS.nativeAvailableBox}-result`)).toBe('true');
            expect(text(`${IDS.layerAvailableBox}-result`)).toBe('true');
        });

        it('the module is not in this build: the page works and says so', async () => {
            NativeModules.AgeRangeModule = undefined;
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictNoModule);
            expect(JSON.parse(text(`${IDS.moduleBox}-result`))).toEqual({
                inBuild: false,
                isAvailable: 'undefined',
                requestAgeRange: 'undefined',
            });
            expect(text(`${IDS.nativeAvailableBox}-error`)).toBe(TEXTS.notCalled);
            expect(text(`${IDS.layerAvailableBox}-result`)).toBe('false');

            // the layer answers without a native module; the direct call is not made
            await request(IDS.requestLayerButton);
            expect(JSON.parse(text(`${IDS.requestBox(1)}-result`))).toEqual({
                status: 'notAvailable',
                reason: 'NOT_SUPPORTED',
            });
            await request(IDS.requestNativeButton);
            expect(text(`${IDS.requestBox(2)}-error`)).toBe(TEXTS.notCalled);
            expect(native.isAvailable).not.toHaveBeenCalled();
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });

        it('an iOS before 26: not available on this OS version', async () => {
            setPlatform('ios', '16.7.1');
            native.isAvailable.mockResolvedValue(false);
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictOldIos);
            expect(text(`${IDS.nativeAvailableBox}-result`)).toBe('false');
            expect(text(`${IDS.layerAvailableBox}-result`)).toBe('false');
            expect(text(IDS.platform)).toBe('ios 16.7.1');
        });

        it('Android without usable Google Play services: not available on this phone', async () => {
            setPlatform('android', 30);
            native.isAvailable.mockResolvedValue(false);
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictAndroid);
        });

        it('the availability call fails: the raw error, without its stack', async () => {
            native.isAvailable.mockRejectedValue(
                Object.assign(nativeError('E_UNEXPECTED', 'boom'), { domain: 'RCTErrorDomain', userInfo: { a: 1 } }),
            );
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictFailed);
            const shown = text(`${IDS.nativeAvailableBox}-error`);
            expect(JSON.parse(shown)).toEqual({
                name: 'Error',
                message: 'boom',
                code: 'E_UNEXPECTED',
                domain: 'RCTErrorDomain',
                userInfo: { a: 1 },
            });
            // the layer never rejects
            expect(text(`${IDS.layerAvailableBox}-result`)).toBe('false');
        });

        it('a value that is not true or false shows raw, and is not "available"', async () => {
            native.isAvailable.mockResolvedValue('yes');
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictNotBoolean);
            expect(text(`${IDS.nativeAvailableBox}-result`)).toBe('yes');
            expect(text(`${IDS.layerAvailableBox}-result`)).toBe('false');
        });

        it('"Check again" asks again and shows the new answer', async () => {
            native.isAvailable.mockResolvedValue(false);
            await open();
            expect(text(IDS.verdict)).toBe(TEXTS.verdictNotAvailable);
            native.isAvailable.mockResolvedValue(true);
            await tap(IDS.availabilityButton);
            expect(text(IDS.verdict)).toBe(TEXTS.verdictAvailable);
        });

        it('the verdict line for each case', () => {
            const facts = { moduleInBuild: true, nativeFailed: false, os: 'ios', osMajor: 27 };
            expect(availabilityVerdict({ ...facts, moduleInBuild: false })).toBe(TEXTS.verdictNoModule);
            expect(availabilityVerdict({ ...facts, nativeFailed: true })).toBe(TEXTS.verdictFailed);
            expect(availabilityVerdict({ ...facts, nativeValue: true })).toBe(TEXTS.verdictAvailable);
            expect(availabilityVerdict({ ...facts, nativeValue: undefined })).toBe(TEXTS.verdictNotBoolean);
            expect(availabilityVerdict({ ...facts, nativeValue: false })).toBe(TEXTS.verdictNotAvailable);
            expect(availabilityVerdict({ ...facts, nativeValue: false, osMajor: 25 })).toBe(TEXTS.verdictOldIos);
            expect(availabilityVerdict({ ...facts, nativeValue: false, osMajor: 26 })).toBe(TEXTS.verdictNotAvailable);
            expect(availabilityVerdict({ ...facts, nativeValue: false, os: 'android', osMajor: 30 })).toBe(
                TEXTS.verdictAndroid,
            );
        });
    });

    describe('the question before a request', () => {
        it.each([IDS.requestLayerButton, IDS.requestNativeButton])(
            'a tap on %s asks first: no native call before "Continue"',
            async (row) => {
                await open();
                native.isAvailable.mockClear();
                await tap(row);

                expect(alert).toHaveBeenCalledTimes(1);
                const { title, message, buttons, options } = question();
                expect(title).toBe(QUESTION.titleIos);
                expect(message).toBe(QUESTION.ios);
                expect(buttons.map((button) => button.text)).toEqual([QUESTION.cancel, QUESTION.continue]);
                expect(buttons[0].style).toBe('cancel');
                expect(options.type).toBe('default');

                expect(native.requestAgeRange).not.toHaveBeenCalled();
                expect(native.isAvailable).not.toHaveBeenCalled();
                expect(nodes(IDS.requestBox(1)).length).toBe(0);
                expect(text(IDS.openCount)).toBe(TEXTS.openCount(0));

                await answer(QUESTION.continue);
                expect(native.requestAgeRange).toHaveBeenCalledTimes(1);
                expect(nodes(IDS.requestBox(1)).length).toBeGreaterThan(0);
            },
        );

        it.each([IDS.requestLayerButton, IDS.requestNativeButton])(
            '"Cancel" after a tap on %s: no request, no native call',
            async (row) => {
                await open();
                native.isAvailable.mockClear();
                await tap(row);
                await answer(QUESTION.cancel);

                expect(native.requestAgeRange).not.toHaveBeenCalled();
                expect(native.isAvailable).not.toHaveBeenCalled();
                expect(nodes(IDS.requestBox(1)).length).toBe(0);
                expect(nodes(IDS.noRequestYet).length).toBeGreaterThan(0);
            },
        );

        it('a question that goes with no answer (the app locks): only "Continue" has a handler', async () => {
            await open();
            await tap(IDS.requestLayerButton);
            const { buttons, options } = question();
            expect(
                buttons.filter((button) => typeof button.onPress === 'function').map((button) => button.text),
            ).toEqual([QUESTION.continue]);
            expect(options.onDismiss).toBeUndefined();
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });

        it('"Continue" after the page is gone: no request', async () => {
            await open();
            await tap(IDS.requestNativeButton);
            const { buttons } = question();
            act(() => tree.unmount());
            act(() => buttons[1].onPress?.());
            await flush();
            expect(native.requestAgeRange).not.toHaveBeenCalled();
            await open();
        });

        it('the text of iOS: what it shows, what stays, who keeps the answer', () => {
            expect(requestQuestion('ios', 26)).toEqual({ title: QUESTION.titleIos, message: QUESTION.ios });
            expect(QUESTION.ios).toContain('turns "Age Range for Apps" on for the Apple Account, on all its devices');
            expect(QUESTION.ios).toContain('For a child, the parent or guardian decides');
            expect(QUESTION.ios).toContain('keeps the choice and gives it to this app again without a new question');
            expect(QUESTION.ios).toContain('does not keep it');
        });

        it('the text of an iOS before 26: nothing shows and nothing stays', async () => {
            setPlatform('ios', '16.7.1');
            native.isAvailable.mockResolvedValue(false);
            await open();
            expect(text(IDS.effects)).toBe(QUESTION.iosOld);
            await tap(IDS.requestLayerButton);
            expect(question().title).toBe(QUESTION.titleIos);
            expect(question().message).toBe(QUESTION.iosOld);
            expect(QUESTION.iosOld).toContain('has no age range service');
        });

        it('the text of Android: Google Play, the refusals, Family Link', async () => {
            setPlatform('android', 30);
            await open();
            expect(text(IDS.effects)).toBe(QUESTION.android);
            await tap(IDS.requestNativeButton);
            expect(question().title).toBe(QUESTION.titleAndroid);
            expect(question().message).toBe(QUESTION.android);
            expect(QUESTION.android).toContain('After some refusals Google Play stops the question');
            expect(QUESTION.android).toContain('the parent decides in Family Link');
            expect(QUESTION.android).toContain('gives it again without a new question');
            expect(QUESTION.android).toContain('does not keep it');
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });

        it('says on the ages rows that Android checks the ages and does not send them', () => {
            expect(TEXTS.agesFooter).toContain('Android checks the ages but does not send them to Google Play');
            expect(TEXTS.agesFooter).toContain('give INVALID_OPTIONS and no request');
            expect(TEXTS.agesFooter).not.toContain('ignores');
        });
    });

    describe('one request for each tap', () => {
        it('a tap on the layer row makes one request, a second tap one more', async () => {
            await open();
            await request(IDS.requestLayerButton);
            expect(native.requestAgeRange).toHaveBeenCalledTimes(1);
            expect(native.requestAgeRange).toHaveBeenLastCalledWith({ ageGates: [18] });

            await request(IDS.requestLayerButton);
            expect(native.requestAgeRange).toHaveBeenCalledTimes(2);
            expect(nodes(`${IDS.requestBox(1)}-result`).length).toBeGreaterThan(0);
            expect(nodes(`${IDS.requestBox(2)}-result`).length).toBeGreaterThan(0);
            expect(nodes(IDS.noRequestYet).length).toBe(0);
        });

        it('a tap on the native row makes one request, with the argument of the layer', async () => {
            await open();
            await request(IDS.requestNativeButton);
            expect(native.requestAgeRange).toHaveBeenCalledTimes(1);
            expect(native.requestAgeRange).toHaveBeenLastCalledWith({ ageGates: [18] });
        });

        it('the ages row sets the ages of the next request', async () => {
            await open();
            expect(text(`${IDS.agesRow('default')}-selected`)).toBe(TEXTS.selected);

            await tap(IDS.agesRow('13-16-18'));
            expect(text(`${IDS.agesRow('13-16-18')}-selected`)).toBe(TEXTS.selected);
            expect(nodes(`${IDS.agesRow('default')}-selected`).length).toBe(0);

            await request(IDS.requestLayerButton);
            expect(native.requestAgeRange).toHaveBeenLastCalledWith({ ageGates: [13, 16, 18] });
            await request(IDS.requestNativeButton);
            expect(native.requestAgeRange).toHaveBeenLastCalledWith({ ageGates: [13, 16, 18] });
            expect(native.requestAgeRange).toHaveBeenCalledTimes(2);
        });

        it('ages that are not valid: the layer refuses, the native module gets them', async () => {
            await open();
            await tap(IDS.agesRow('not-valid'));

            await request(IDS.requestLayerButton);
            expect(native.requestAgeRange).not.toHaveBeenCalled();
            const refused = JSON.parse(text(`${IDS.requestBox(1)}-result`));
            expect(refused.status).toBe('error');
            expect(refused.code).toBe(AgeRangeErrors.INVALID_OPTIONS);

            native.requestAgeRange.mockRejectedValue(nativeError('INVALID_OPTIONS', 'ageGates: lowest first'));
            await request(IDS.requestNativeButton);
            expect(native.requestAgeRange).toHaveBeenCalledTimes(1);
            expect(native.requestAgeRange).toHaveBeenLastCalledWith({ ageGates: [18, 17] });
            expect(JSON.parse(text(`${IDS.requestBox(2)}-error`))).toEqual({
                name: 'Error',
                message: 'ageGates: lowest first',
                code: 'INVALID_OPTIONS',
            });
        });

        it('every preset has an id and a row', async () => {
            await open();
            AGE_PRESETS.forEach((preset) => {
                expect(nodes(IDS.agesRow(preset.id)).length).toBeGreaterThan(0);
            });
        });
    });

    describe('the raw result of the JS layer', () => {
        const layerResult = async (): Promise<string> => {
            await open();
            await request(IDS.requestLayerButton);
            return text(`${IDS.requestBox(1)}-result`);
        };

        it('shared, 18 and older', async () => {
            const result = { status: 'shared', source: 'self', lowerBound: 18, sourceDetail: 'selfDeclared' };
            const shown = await layerResult();
            expect(JSON.parse(shown)).toEqual(result);
            expect(shown).toBe(formatRaw(result));
            const facts = text(IDS.requestFacts(1));
            expect(facts).toContain('ios 27.2');
            expect(facts).toMatch(/answer after \d+ ms/);
            expect(facts).toContain('isAtLeast(result, 18): true');
            expect(nodes(`${IDS.requestBox(1)}-error`).length).toBe(0);
        });

        it('shared, a range under 18', async () => {
            native.requestAgeRange.mockResolvedValue({
                status: 'shared',
                lowerBound: 13,
                upperBound: 15,
                source: 'guardian',
                sourceDetail: 'guardianDeclared',
            });
            expect(JSON.parse(await layerResult())).toEqual({
                status: 'shared',
                source: 'guardian',
                lowerBound: 13,
                upperBound: 15,
                sourceDetail: 'guardianDeclared',
            });
            expect(text(IDS.requestFacts(1))).toContain('isAtLeast(result, 18): false');
        });

        it('shared, a range that does not say "18 or older"', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'shared', lowerBound: 16, source: 'confirmed' });
            expect(JSON.parse(await layerResult())).toEqual({ status: 'shared', source: 'confirmed', lowerBound: 16 });
            expect(text(IDS.requestFacts(1))).toContain('isAtLeast(result, 18): undefined');
        });

        it('declined', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'declined' });
            expect(JSON.parse(await layerResult())).toEqual({ status: 'declined' });
            expect(text(IDS.requestFacts(1))).toContain('isAtLeast(result, 18): undefined');
        });

        it.each(Object.values(AgeRangeNotAvailableReasons))('notAvailable / %s', async (reason) => {
            native.requestAgeRange.mockResolvedValue({ status: 'notAvailable', reason });
            expect(JSON.parse(await layerResult())).toEqual({ status: 'notAvailable', reason });
        });

        it.each(Object.values(AgeRangeErrors))('error / %s, with the text of the system', async (code) => {
            native.requestAgeRange.mockRejectedValue(nativeError(code, `detail of ${code}`));
            expect(JSON.parse(await layerResult())).toEqual({ status: 'error', code, message: `detail of ${code}` });
        });

        it('a native value that the layer does not know: an error result, never a range', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'somethingNew', lowerBound: 18 });
            const result = JSON.parse(await layerResult());
            expect(result.status).toBe('error');
            expect(result.code).toBe('FAILED');
            expect(text(IDS.requestFacts(1))).toContain('isAtLeast(result, 18): undefined');
        });
    });

    describe('the raw result and the raw error of the native module', () => {
        it('shows what the module resolved as it is, also a value that the layer would refuse', async () => {
            const raw = { status: 'somethingNew', lowerBound: 18, extra: { deep: [1, 2] } };
            native.requestAgeRange.mockResolvedValue(raw);
            await open();
            await request(IDS.requestNativeButton);
            expect(text(`${IDS.requestBox(1)}-result`)).toBe(formatRaw(raw));
            expect(nodes(`${IDS.requestBox(1)}-error`).length).toBe(0);
            // the "18 or older" line belongs to the layer
            expect(text(IDS.requestFacts(1))).not.toContain('isAtLeast');
        });

        it('shows the error of a rejected call with all its fields, without its stack', async () => {
            native.requestAgeRange.mockRejectedValue(
                Object.assign(nativeError('IN_PROGRESS', 'A request is open already'), {
                    domain: 'AgeRange',
                    userInfo: { NSLocalizedDescription: 'A request is open already' },
                    nativeStackIOS: ['frame'],
                }),
            );
            await open();
            await request(IDS.requestNativeButton);
            const shown = text(`${IDS.requestBox(1)}-error`);
            expect(JSON.parse(shown)).toEqual({
                name: 'Error',
                message: 'A request is open already',
                code: 'IN_PROGRESS',
                domain: 'AgeRange',
                userInfo: { NSLocalizedDescription: 'A request is open already' },
            });
            expect(shown).not.toContain('stack');
            expect(nodes(`${IDS.requestBox(1)}-result`).length).toBe(0);
        });

        it('a module that throws at the call: the raw error, the page stays', async () => {
            native.requestAgeRange.mockImplementation(() => {
                throw new TypeError('not a bridge method');
            });
            await open();
            await request(IDS.requestNativeButton);
            expect(JSON.parse(text(`${IDS.requestBox(1)}-error`))).toEqual({
                name: 'TypeError',
                message: 'not a bridge method',
            });
        });

        it('a call that gives no value says so, and is not "No result yet"', async () => {
            native.requestAgeRange.mockResolvedValue(undefined);
            await open();
            await request(IDS.requestNativeButton);
            expect(text(`${IDS.requestBox(1)}-result`)).toBe(TEXTS.noValue);
            expect(nodes(`${IDS.requestBox(1)}-empty`).length).toBe(0);
        });
    });

    describe('a request without an answer yet', () => {
        it('stays open, a second tap shows its own answer, and the first answer comes later', async () => {
            const sheet = later();
            native.requestAgeRange.mockReturnValueOnce(sheet.promise);
            native.requestAgeRange.mockRejectedValueOnce(nativeError('IN_PROGRESS', 'A request is open already'));
            await open();

            await request(IDS.requestLayerButton);
            expect(text(IDS.openCount)).toBe(TEXTS.openCount(1));
            expect(nodes(`${IDS.requestBox(1)}-empty`).length).toBeGreaterThan(0);
            expect(text(IDS.requestFacts(1))).toContain(TEXTS.waiting);

            await request(IDS.requestLayerButton);
            expect(native.requestAgeRange).toHaveBeenCalledTimes(2);
            expect(JSON.parse(text(`${IDS.requestBox(2)}-result`))).toEqual({
                status: 'error',
                code: 'IN_PROGRESS',
                message: 'A request is open already',
            });
            expect(text(IDS.openCount)).toBe(TEXTS.openCount(1));

            // "Clear the answers" keeps the open request
            await tap(IDS.clearButton);
            expect(nodes(IDS.requestBox(2)).length).toBe(0);
            expect(nodes(IDS.requestBox(1)).length).toBeGreaterThan(0);

            sheet.resolve({ status: 'declined' });
            await flush();
            expect(JSON.parse(text(`${IDS.requestBox(1)}-result`))).toEqual({ status: 'declined' });
            expect(text(IDS.openCount)).toBe(TEXTS.openCount(0));

            await tap(IDS.clearButton);
            expect(nodes(IDS.requestBox(1)).length).toBe(0);
            expect(nodes(IDS.noRequestYet).length).toBeGreaterThan(0);
        });

        it('an answer after the page is gone is dropped without an error', async () => {
            const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
            const sheet = later();
            native.requestAgeRange.mockReturnValueOnce(sheet.promise);
            await open();
            await request(IDS.requestLayerButton);

            act(() => tree.unmount());
            sheet.resolve({ status: 'shared', lowerBound: 18, source: 'self' });
            await flush();
            expect(errors).not.toHaveBeenCalled();

            // a new page starts empty: the old answer is nowhere
            await open();
            expect(nodes(IDS.noRequestYet).length).toBeGreaterThan(0);
            expect(nodes(IDS.requestBox(1)).length).toBe(0);
        });

        it('keeps the newest answers only', async () => {
            await open();
            for (let i = 0; i < MAX_ANSWERS + 2; i++) {
                // eslint-disable-next-line no-await-in-loop
                await request(IDS.requestLayerButton);
            }
            expect(native.requestAgeRange).toHaveBeenCalledTimes(MAX_ANSWERS + 2);
            expect(nodes(IDS.requestBox(1)).length).toBe(0);
            expect(nodes(IDS.requestBox(2)).length).toBe(0);
            expect(nodes(IDS.requestBox(3)).length).toBeGreaterThan(0);
            expect(nodes(IDS.requestBox(MAX_ANSWERS + 2)).length).toBeGreaterThan(0);
        });
    });

    describe('nothing is stored or sent', () => {
        it('the answer goes to no storage, to no server and to no log', async () => {
            const logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((level) =>
                jest.spyOn(console, level).mockImplementation(() => {}),
            );
            // The ways out to a server: `fetch`, XMLHttpRequest and WebSocket. Each gets a spy in its place, so
            // the test does not depend on what the Node version of the machine has (Node 22 and later have a
            // global WebSocket, earlier versions have none).
            const WAYS_OUT = ['fetch', 'XMLHttpRequest', 'WebSocket'] as const;
            const previous = WAYS_OUT.map((name) => Object.getOwnPropertyDescriptor(global, name));
            const waysOut = WAYS_OUT.map((name) => {
                const spy = jest.fn();
                Object.defineProperty(global, name, { value: spy, configurable: true, writable: true });
                return spy;
            });
            const preferences = NativeModules.SharedPreferencesModule;
            const preferenceCalls = Object.keys(preferences ?? {})
                .filter((key) => jest.isMockFunction(preferences[key]))
                .map((key) => preferences[key] as jest.Mock);
            preferenceCalls.forEach((mock) => mock.mockClear());

            try {
                await open();
                await tap(IDS.agesRow('13-16-18'));
                await request(IDS.requestLayerButton);
                await request(IDS.requestNativeButton);
                await tap(IDS.availabilityButton);
                await tap(IDS.clearButton);
                act(() => tree.unmount());
                await flush();

                waysOut.forEach((spy) => expect(spy).not.toHaveBeenCalled());
                logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
                expect(preferenceCalls.length).toBeGreaterThan(0);
                preferenceCalls.forEach((mock) => expect(mock).not.toHaveBeenCalled());
            } finally {
                WAYS_OUT.forEach((name, index) => {
                    const descriptor = previous[index];
                    if (descriptor) {
                        Object.defineProperty(global, name, descriptor);
                    } else {
                        delete (global as any)[name];
                    }
                });
            }
        });

        it('the files of the page import only the layer, the dialog helper, the shared parts and the rows', () => {
            const allowed = [
                'react',
                'react-native',
                '@common/constants',
                '@common/helpers/interface',
                '@common/libs/ageRange',
                '@screens/Settings/SettingsSection',
                '@services/StyleService',
                '@theme',
                '../components',
                '../pages',
                './AgeRangeTestView',
                './styles',
                './texts',
            ];
            const files = fs.readdirSync(FOLDER).filter((name) => /\.tsx?$/.test(name));
            expect(files.sort()).toEqual(['AgeRangeTestView.tsx', 'index.ts', 'styles.tsx', 'texts.ts']);
            files.forEach((name) => {
                const source = fs.readFileSync(path.join(FOLDER, name), 'utf8');
                const imports = Array.from(source.matchAll(/from\s+'([^']+)'/g), (match) => match[1]);
                imports.forEach((from) => expect(allowed).toContain(from));
                // no import for its side effect only (`import '@services/X'`), and none at run time
                expect(source).not.toMatch(/\bimport\s*['"(]/);
                expect(source).not.toMatch(/\brequire\(/);
                // no log line and no clipboard: the answer stays on the page
                expect(source).not.toMatch(/\bconsole\b|Clipboard|nativeLoggingHook|\bLogger\b|LoggerService/);
                expect(source).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|AsyncStorage|Preferences|Realm/);
                expect(source).not.toMatch(/setTimeout|setInterval|NativeEventEmitter|addListener/);
            });
        });
    });
});
