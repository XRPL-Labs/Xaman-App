/**
 * The record of the leaves of the front that the native side keeps (issue 660). The JavaScript of
 * the app can be newer than its native code (an over-the-air update): a native build without the
 * call must not crash, and an answer that can not be used is "no record".
 */
import { NativeModules } from 'react-native';

import { GetFrontRecord, HasFrontRecord } from '../device';

const native = NativeModules.DeviceUtilsModule;
const original = native.getFrontRecord;

afterEach(() => {
    native.getFrontRecord = original;
});

describe('GetFrontRecord', () => {
    it('gives the record of the native call', async () => {
        native.getFrontRecord = jest.fn(async () => ({
            leaves: 4,
            lastLeaveAt: 1200,
            now: 1260,
            asleep: 7200000,
            lastLeaveAsleep: 3600000,
        }));
        expect(HasFrontRecord()).toBe(true);
        expect(await GetFrontRecord()).toEqual({
            leaves: 4,
            lastLeaveAt: 1200,
            now: 1260,
            asleep: 7200000,
            lastLeaveAsleep: 3600000,
        });
    });

    it('no leave yet: the times of the last one are not known', async () => {
        native.getFrontRecord = jest.fn(async () => ({
            leaves: 0,
            lastLeaveAt: -1,
            now: 30,
            asleep: 0,
            lastLeaveAsleep: -1,
        }));
        expect(await GetFrontRecord()).toEqual({
            leaves: 0,
            lastLeaveAt: -1,
            now: 30,
            asleep: 0,
            lastLeaveAsleep: undefined,
        });
    });

    it.each([undefined, null, 'x', NaN, -5, Infinity])('a time asleep of %p is "not known"', async (value) => {
        native.getFrontRecord = jest.fn(async () => ({
            leaves: 2,
            lastLeaveAt: 10,
            now: 30,
            asleep: value,
            lastLeaveAsleep: value,
        }));
        expect(await GetFrontRecord()).toEqual({
            leaves: 2,
            lastLeaveAt: 10,
            now: 30,
            asleep: undefined,
            lastLeaveAsleep: undefined,
        });
    });

    it.each([
        null,
        undefined,
        '',
        7,
        {},
        [],
        { leaves: 1 },
        { leaves: -1, lastLeaveAt: 5, now: 9 },
        { leaves: 1.5, lastLeaveAt: 5, now: 9 },
        { leaves: 'x', lastLeaveAt: 5, now: 9 },
        { leaves: 1, lastLeaveAt: NaN, now: 9 },
        { leaves: 1, lastLeaveAt: 5, now: -1 },
        { leaves: 1, lastLeaveAt: 5, now: Infinity },
        { leaves: 1, lastLeaveAt: 5 },
    ])('a native answer of %p is no record', async (answer) => {
        native.getFrontRecord = jest.fn(async () => answer);
        expect(await GetFrontRecord()).toBeUndefined();
    });

    it('a native call that fails is no record', async () => {
        native.getFrontRecord = jest.fn(async () => {
            throw new Error('no value');
        });
        expect(await GetFrontRecord()).toBeUndefined();
    });

    it('native code without the call: no record, and no crash', async () => {
        delete native.getFrontRecord;
        expect(HasFrontRecord()).toBe(false);
        expect(await GetFrontRecord()).toBeUndefined();
        native.getFrontRecord = 'not a function';
        expect(HasFrontRecord()).toBe(false);
        expect(await GetFrontRecord()).toBeUndefined();
    });
});
