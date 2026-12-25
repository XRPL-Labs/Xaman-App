import fs from 'fs';
import path from 'path';

import { AppState, NativeModules } from 'react-native';

import {
    AgeRange,
    AgeRangeErrors,
    AgeRangeNotAvailableReasons,
    AgeRangeResult,
    AgeRangeSource,
    AgeRangeStatus,
    AGE_RANGE_DEFAULT_GATES,
    ageGatesFromOptions,
    isAtLeast,
    resultFromNative,
} from '../ageRange';

/* Fixtures ==================================================================== */
const nativeError = (code: string, message = 'native detail') => Object.assign(new Error(message), { code });

const shared = (lowerBound?: number, upperBound?: number): AgeRangeResult => ({
    status: AgeRangeStatus.SHARED,
    source: AgeRangeSource.SELF,
    ...(lowerBound === undefined ? {} : { lowerBound }),
    ...(upperBound === undefined ? {} : { upperBound }),
});

/* Tests ==================================================================== */
describe('AgeRange', () => {
    const native = NativeModules.AgeRangeModule;

    beforeEach(() => {
        NativeModules.AgeRangeModule = native;
        jest.clearAllMocks();
        native.isAvailable.mockResolvedValue(true);
        native.requestAgeRange.mockResolvedValue({ status: 'shared', lowerBound: 18, source: 'self' });
        // the app is in front
        (AppState as any).currentState = 'active';
    });

    afterAll(() => {
        NativeModules.AgeRangeModule = native;
    });

    describe('dormant', () => {
        it('does not look up the native module at import', () => {
            const lookUps = jest.fn(() => native);
            Object.defineProperty(NativeModules, 'AgeRangeModule', { configurable: true, get: lookUps, set: () => {} });
            try {
                jest.isolateModules(() => {
                    // eslint-disable-next-line global-require
                    const isolated = require('../ageRange');
                    expect(isolated.AgeRange).toBeDefined();
                });
                expect(lookUps).not.toHaveBeenCalled();
            } finally {
                Object.defineProperty(NativeModules, 'AgeRangeModule', {
                    configurable: true,
                    writable: true,
                    enumerable: true,
                    value: native,
                });
            }
        });

        it('agrees with the iOS and Android result values on the bridge', () => {
            const read = (file: string) => jest.requireActual<typeof fs>('fs')
                .readFileSync(path.resolve(__dirname, '../../../..', file), 'utf8');
            const swift = read('ios/Xaman/Libs/Common/AgeRange/AgeRange.swift');
            const java = read('android/app/src/main/java/libs/agerange/AgeRangeOutcome.java');
            const nativeStatuses = [AgeRangeStatus.SHARED, AgeRangeStatus.DECLINED, AgeRangeStatus.NOT_AVAILABLE];
            const androidReasons = Object.values(AgeRangeNotAvailableReasons)
                .filter(reason => reason !== AgeRangeNotAvailableReasons.ACCOUNT);
            const iosReasons = [AgeRangeNotAvailableReasons.NOT_SUPPORTED, AgeRangeNotAvailableReasons.ACCOUNT,
                AgeRangeNotAvailableReasons.SERVICE];

            const groups = [
                ['Status', 'STATUS', nativeStatuses, nativeStatuses],
                ['Source', 'SOURCE', Object.values(AgeRangeSource), Object.values(AgeRangeSource)],
                ['ErrorCode', 'ERROR', Object.values(AgeRangeErrors), Object.values(AgeRangeErrors)],
                ['Reason', 'REASON', iosReasons, androidReasons],
            ] as const;
            for (const [group, prefix, ios, android] of groups) {
                const block = swift.split(`enum AgeRange${group} {`)[1].split('}')[0];
                const iosValues = Array.from(block.matchAll(/static let \w+ = "([^"]+)"/g), match => match[1]);
                const pattern = new RegExp(`public static final String ${prefix}_[A-Z_]+ = "([^"]+)"`, 'g');
                const androidValues = Array.from(java.matchAll(pattern), match => match[1]);
                expect(iosValues.sort()).toEqual([...ios].sort());
                expect(androidValues.sort()).toEqual([...android].sort());
            }
        });

        it('is imported by no file of the app (but its test page)', () => {
            const sourceRoot = path.resolve(__dirname, '../../..');
            // One folder may use it: the test page of the developer panel (issue 745). The page asks the
            // system only after a tap of the user; its own tests check that.
            const testPage = path.join(sourceRoot, 'screens/Settings/Advanced/DeveloperSettings/FeatureTests/AgeRange');
            // the repo's jest setup mocks fs: read with the real one
            const realFs = jest.requireActual<typeof fs>('fs');
            const users: string[] = [];
            const walk = (folder: string) => {
                realFs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
                    const file = path.join(folder, entry.name);
                    if (entry.isDirectory()) {
                        if (
                            entry.name !== '__tests__' &&
                            entry.name !== '__mocks__' &&
                            entry.name !== 'node_modules' &&
                            file !== testPage
                        ) {
                            walk(file);
                        }
                        return;
                    }
                    if (!/\.(ts|tsx|js|jsx)$/.test(entry.name) || file.endsWith(path.join('libs', 'ageRange.ts'))) {
                        return;
                    }
                    const text = realFs.readFileSync(file, 'utf8');
                    if (/libs\/ageRange['"]/.test(text) || /AgeRangeModule/.test(text)) {
                        users.push(path.relative(sourceRoot, file));
                    }
                });
            };
            walk(sourceRoot);
            expect(users).toEqual([]);
            // the folder of the test page is there (a wrong path would make the line above pass for nothing)
            expect(realFs.existsSync(testPage)).toBe(true);
        });

        it('calls nothing native for options that are not valid', async () => {
            const result = await AgeRange.requestAgeRange({ ageGates: [] });
            expect(result.status).toBe(AgeRangeStatus.ERROR);
            expect(native.isAvailable).not.toHaveBeenCalled();
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });
    });

    describe('isAvailable', () => {
        it('gives the answer of the native module', async () => {
            await expect(AgeRange.isAvailable()).resolves.toBe(true);
            native.isAvailable.mockResolvedValue(false);
            await expect(AgeRange.isAvailable()).resolves.toBe(false);
        });

        it('is false for all that is not the boolean true', async () => {
            for (const value of [1, 'true', {}, null, undefined]) {
                native.isAvailable.mockResolvedValue(value);
                // eslint-disable-next-line no-await-in-loop
                await expect(AgeRange.isAvailable()).resolves.toBe(false);
            }
        });

        it('is false and does not reject when the module fails or is missing (an older app binary)', async () => {
            native.isAvailable.mockRejectedValue(new Error('nope'));
            await expect(AgeRange.isAvailable()).resolves.toBe(false);

            native.isAvailable.mockImplementation(() => {
                throw new Error('sync nope');
            });
            await expect(AgeRange.isAvailable()).resolves.toBe(false);

            NativeModules.AgeRangeModule = undefined;
            await expect(AgeRange.isAvailable()).resolves.toBe(false);

            NativeModules.AgeRangeModule = { requestAgeRange: native.requestAgeRange };
            await expect(AgeRange.isAvailable()).resolves.toBe(false);
        });
    });

    describe('requestAgeRange', () => {
        it('asks for 18 when the caller gives no ages', async () => {
            await AgeRange.requestAgeRange();
            await AgeRange.requestAgeRange({});
            expect(native.requestAgeRange).toHaveBeenCalledTimes(2);
            expect(native.requestAgeRange).toHaveBeenNthCalledWith(1, { ageGates: [18] });
            expect(native.requestAgeRange).toHaveBeenNthCalledWith(2, { ageGates: [18] });
        });

        it('does not let a caller change the default ages', async () => {
            const gates = ageGatesFromOptions();
            gates.push(99);
            expect(AGE_RANGE_DEFAULT_GATES).toEqual([18]);
            expect(ageGatesFromOptions()).toEqual([18]);
        });

        it('sends the ages of the caller', async () => {
            await AgeRange.requestAgeRange({ ageGates: [13, 16, 18] });
            expect(native.requestAgeRange).toHaveBeenCalledWith({ ageGates: [13, 16, 18] });
        });

        it('refuses ages that the store would refuse', async () => {
            const bad: any[] = [
                [],
                [10, 12, 14, 16],
                [1],
                [19],
                [17.5],
                ['18'],
                [NaN],
                [18, 16],
                [16, 16],
                [16, 17],
                '18',
                18,
                null,
            ];
            for (const ageGates of bad) {
                // eslint-disable-next-line no-await-in-loop
                const result = await AgeRange.requestAgeRange({ ageGates });
                expect(result).toEqual({
                    status: AgeRangeStatus.ERROR,
                    code: AgeRangeErrors.INVALID_OPTIONS,
                    message: expect.stringContaining('ageGates'),
                });
            }
            for (const options of [null, 'x', 18, [18]] as any[]) {
                // eslint-disable-next-line no-await-in-loop
                const result = await AgeRange.requestAgeRange(options);
                expect(result).toMatchObject({ status: AgeRangeStatus.ERROR, code: AgeRangeErrors.INVALID_OPTIONS });
            }
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });

        it('gives a shared range: adult', async () => {
            native.requestAgeRange.mockResolvedValue({
                status: 'shared',
                lowerBound: 18,
                upperBound: null,
                source: 'confirmed',
                sourceDetail: 'TIER_D',
            });
            const result = await AgeRange.requestAgeRange();
            expect(result).toEqual({
                status: AgeRangeStatus.SHARED,
                lowerBound: 18,
                source: AgeRangeSource.CONFIRMED,
                sourceDetail: 'TIER_D',
            });
            expect(isAtLeast(result, 18)).toBe(true);
        });

        it('gives a shared range: a minor, set by a guardian', async () => {
            native.requestAgeRange.mockResolvedValue({
                status: 'shared',
                lowerBound: 13,
                upperBound: 15,
                source: 'guardian',
            });
            const result = await AgeRange.requestAgeRange();
            expect(result).toEqual({
                status: AgeRangeStatus.SHARED,
                lowerBound: 13,
                upperBound: 15,
                source: AgeRangeSource.GUARDIAN,
            });
            expect(isAtLeast(result, 18)).toBe(false);
        });

        it('gives a shared range: under the lowest asked age (iOS gives no lower limit)', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'shared', upperBound: 17, source: 'self' });
            const result = await AgeRange.requestAgeRange();
            expect(result).toEqual({ status: AgeRangeStatus.SHARED, upperBound: 17, source: AgeRangeSource.SELF });
            expect(isAtLeast(result, 18)).toBe(false);
        });

        it('gives "declined"', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'declined', lowerBound: 18 });
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({ status: AgeRangeStatus.DECLINED });
        });

        it('gives "not available" with each reason', async () => {
            for (const reason of Object.values(AgeRangeNotAvailableReasons)) {
                native.requestAgeRange.mockResolvedValue({ status: 'notAvailable', reason });
                // eslint-disable-next-line no-await-in-loop
                await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                    status: AgeRangeStatus.NOT_AVAILABLE,
                    reason,
                });
            }
        });

        it('gives "not available" with reason SERVICE for a reason that is not known', async () => {
            native.requestAgeRange.mockResolvedValue({ status: 'notAvailable', reason: 'NEW_REASON' });
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.NOT_AVAILABLE,
                reason: AgeRangeNotAvailableReasons.SERVICE,
            });
        });

        it('gives "not available" when the app binary has no module (a newer JS bundle over the air)', async () => {
            NativeModules.AgeRangeModule = undefined;
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.NOT_AVAILABLE,
                reason: AgeRangeNotAvailableReasons.NOT_SUPPORTED,
            });

            NativeModules.AgeRangeModule = { isAvailable: native.isAvailable };
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.NOT_AVAILABLE,
                reason: AgeRangeNotAvailableReasons.NOT_SUPPORTED,
            });
        });

        it('gives NO_SCREEN and asks nothing when the app is not in front, on both platforms (issue 731)', async () => {
            // iOS checks this in its native part too; Android only checks that the app has a screen
            for (const state of ['background', 'inactive', 'unknown', 'extension', undefined, null]) {
                (AppState as any).currentState = state;
                // eslint-disable-next-line no-await-in-loop
                await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                    status: AgeRangeStatus.ERROR,
                    code: AgeRangeErrors.NO_SCREEN,
                    message: 'No screen of the app is in front',
                });
            }
            expect(native.requestAgeRange).not.toHaveBeenCalled();

            (AppState as any).currentState = 'active';
            await expect(AgeRange.requestAgeRange()).resolves.toMatchObject({ status: AgeRangeStatus.SHARED });
            expect(native.requestAgeRange).toHaveBeenCalledTimes(1);
        });

        it('not in front: options that are not valid and a binary without the module keep their answer', async () => {
            (AppState as any).currentState = 'background';
            await expect(AgeRange.requestAgeRange({ ageGates: [] })).resolves.toMatchObject({
                status: AgeRangeStatus.ERROR,
                code: AgeRangeErrors.INVALID_OPTIONS,
            });
            NativeModules.AgeRangeModule = undefined;
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.NOT_AVAILABLE,
                reason: AgeRangeNotAvailableReasons.NOT_SUPPORTED,
            });
            expect(native.requestAgeRange).not.toHaveBeenCalled();
        });

        it('gives an error result for each native error code and never rejects', async () => {
            for (const code of Object.values(AgeRangeErrors)) {
                native.requestAgeRange.mockRejectedValue(nativeError(code, `detail of ${code}`));
                // eslint-disable-next-line no-await-in-loop
                await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                    status: AgeRangeStatus.ERROR,
                    code,
                    message: `detail of ${code}`,
                });
            }
        });

        it('gives FAILED for a native error that is not known, a thrown value and a module that throws', async () => {
            native.requestAgeRange.mockRejectedValue(nativeError('E_SOMETHING_NEW'));
            await expect(AgeRange.requestAgeRange()).resolves.toMatchObject({
                status: AgeRangeStatus.ERROR,
                code: AgeRangeErrors.FAILED,
            });

            native.requestAgeRange.mockRejectedValue('a text');
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.ERROR,
                code: AgeRangeErrors.FAILED,
            });

            native.requestAgeRange.mockImplementation(() => {
                throw new Error('sync nope');
            });
            await expect(AgeRange.requestAgeRange()).resolves.toEqual({
                status: AgeRangeStatus.ERROR,
                code: AgeRangeErrors.FAILED,
                message: 'sync nope',
            });
        });
    });

    describe('resultFromNative', () => {
        it('never gives a shared range for a value it does not know', () => {
            const unknown: any[] = [
                undefined,
                null,
                'shared',
                18,
                {},
                { status: 'SHARED', lowerBound: 18 },
                { status: 'granted', lowerBound: 18 },
                { lowerBound: 18 },
            ];
            unknown.forEach((value) => {
                expect(resultFromNative(value)).toMatchObject({
                    status: AgeRangeStatus.ERROR,
                    code: AgeRangeErrors.FAILED,
                });
            });
        });

        it('refuses a shared range without limits or with the limits in the wrong order', () => {
            const bad: any[] = [
                { status: 'shared' },
                { status: 'shared', lowerBound: null, upperBound: null },
                { status: 'shared', lowerBound: '18' },
                { status: 'shared', lowerBound: 18.5 },
                { status: 'shared', lowerBound: -1 },
                { status: 'shared', lowerBound: 151 },
                { status: 'shared', lowerBound: NaN },
                { status: 'shared', lowerBound: 18, upperBound: 12 },
            ];
            bad.forEach((value) => {
                expect(resultFromNative(value)).toMatchObject({
                    status: AgeRangeStatus.ERROR,
                    code: AgeRangeErrors.FAILED,
                });
            });
        });

        it('refuses a range with one limit that is not an age: it must not become a wider range', () => {
            const bad: any[] = [
                { status: 'shared', lowerBound: 18, upperBound: 'x', source: 'self' },
                { status: 'shared', lowerBound: 18, upperBound: 17.5, source: 'self' },
                { status: 'shared', lowerBound: 'x', upperBound: 17, source: 'self' },
                { status: 'shared', lowerBound: -1, upperBound: 17, source: 'self' },
            ];
            bad.forEach((value) => {
                expect(resultFromNative(value)).toMatchObject({
                    status: AgeRangeStatus.ERROR,
                    code: AgeRangeErrors.FAILED,
                });
            });
        });

        it('takes null and undefined as "no limit given"', () => {
            expect(resultFromNative({ status: 'shared', lowerBound: 18, upperBound: null, source: 'self' })).toEqual({
                status: AgeRangeStatus.SHARED,
                lowerBound: 18,
                source: AgeRangeSource.SELF,
            });
            expect(resultFromNative({ status: 'shared', lowerBound: null, upperBound: 17, source: 'self' })).toEqual({
                status: AgeRangeStatus.SHARED,
                upperBound: 17,
                source: AgeRangeSource.SELF,
            });
        });

        it('takes the range 0 to 12 of Android', () => {
            expect(resultFromNative({ status: 'shared', lowerBound: 0, upperBound: 12, source: 'guardian' })).toEqual({
                status: AgeRangeStatus.SHARED,
                lowerBound: 0,
                upperBound: 12,
                source: AgeRangeSource.GUARDIAN,
            });
        });

        it('gives source "unknown" for a source that is missing or not known', () => {
            [undefined, null, 'TIER_Z', 7].forEach((source) => {
                expect(resultFromNative({ status: 'shared', lowerBound: 18, source })).toMatchObject({
                    source: AgeRangeSource.UNKNOWN,
                });
            });
        });

        it('gives only the documented fields', () => {
            const result = resultFromNative({
                status: 'shared',
                lowerBound: 16,
                upperBound: 17,
                source: 'guardian',
                sourceDetail: '',
                installId: 'abc',
                birthDate: '2010-01-01',
            });
            expect(result).toEqual({
                status: AgeRangeStatus.SHARED,
                lowerBound: 16,
                upperBound: 17,
                source: AgeRangeSource.GUARDIAN,
            });
        });
    });

    describe('isAtLeast', () => {
        it('answers "18 or older" from the range', () => {
            expect(isAtLeast(shared(18), 18)).toBe(true);
            expect(isAtLeast(shared(21), 18)).toBe(true);
            expect(isAtLeast(shared(16, 17), 18)).toBe(false);
            expect(isAtLeast(shared(undefined, 17), 18)).toBe(false);
            expect(isAtLeast(shared(0, 12), 18)).toBe(false);
        });

        it('is undefined when the range has the age inside it', () => {
            expect(isAtLeast(shared(16), 18)).toBeUndefined();
            expect(isAtLeast(shared(16, 20), 18)).toBeUndefined();
            expect(isAtLeast(shared(undefined, 18), 18)).toBeUndefined();
            expect(isAtLeast(shared(13, 18), 18)).toBeUndefined();
        });

        it('is undefined without a shared range', () => {
            expect(isAtLeast({ status: AgeRangeStatus.DECLINED }, 18)).toBeUndefined();
            expect(
                isAtLeast(
                    { status: AgeRangeStatus.NOT_AVAILABLE, reason: AgeRangeNotAvailableReasons.NOT_SUPPORTED },
                    18,
                ),
            ).toBeUndefined();
            expect(isAtLeast({ status: AgeRangeStatus.ERROR, code: AgeRangeErrors.FAILED }, 18)).toBeUndefined();
            expect(isAtLeast(undefined as any, 18)).toBeUndefined();
            expect(isAtLeast(shared(18), 18.5)).toBeUndefined();
        });
    });
});
