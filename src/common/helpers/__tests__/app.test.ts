import { NativeModules, Platform } from 'react-native';

import { CanBlockScreenshots, IsFlagSecure, SetFlagSecure, SetScreenshotCoverText } from '../app';

describe('SetFlagSecure', () => {
    const originalOS = Platform.OS;

    beforeEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
        NativeModules.AppUtilsModule.isDebug = false;
        NativeModules.AppUtilsModule.setFlagSecure.mockClear();
        NativeModules.AppUtilsModule.isFlagSecure.mockClear();
    });

    afterEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
        NativeModules.AppUtilsModule.isDebug = false;
    });

    it('debug build never enables FLAG_SECURE', () => {
        NativeModules.AppUtilsModule.isDebug = true;
        SetFlagSecure(true);
        expect(NativeModules.AppUtilsModule.setFlagSecure).toHaveBeenCalledWith(false);
    });

    it('release build can enable FLAG_SECURE', () => {
        SetFlagSecure(true);
        expect(NativeModules.AppUtilsModule.setFlagSecure).toHaveBeenCalledWith(true);
    });

    it('debug build reports FLAG_SECURE off', async () => {
        NativeModules.AppUtilsModule.isDebug = true;
        await expect(IsFlagSecure()).resolves.toBe(false);
        expect(NativeModules.AppUtilsModule.isFlagSecure).not.toHaveBeenCalled();
    });
});

describe('screenshot cover on iOS', () => {
    const originalOS = Platform.OS;
    const module = NativeModules.AppUtilsModule;

    const setOS = (os: string) => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });

    beforeEach(() => {
        setOS('ios');
        module.isDebug = false;
        module.screenshotCover = true;
        module.setFlagSecure.mockClear();
        module.isFlagSecure.mockClear();
        module.setScreenshotCoverText.mockClear();
    });

    afterEach(() => {
        setOS(originalOS);
        module.isDebug = false;
        delete module.screenshotCover;
    });

    it('Android can always block, iOS only when the native side says so', () => {
        expect(CanBlockScreenshots()).toBe(true);
        module.screenshotCover = false;
        expect(CanBlockScreenshots()).toBe(false);
        delete module.screenshotCover;
        expect(CanBlockScreenshots()).toBe(false);
        setOS('android');
        expect(CanBlockScreenshots()).toBe(true);
    });

    it('turns the cover on and off in a release build', () => {
        SetFlagSecure(true);
        expect(module.setFlagSecure).toHaveBeenLastCalledWith(true);
        SetFlagSecure(false);
        expect(module.setFlagSecure).toHaveBeenLastCalledWith(false);
    });

    it('a debug build never turns the cover on', () => {
        module.isDebug = true;
        SetFlagSecure(true);
        expect(module.setFlagSecure).toHaveBeenCalledWith(false);
    });

    it('does nothing on an iOS that cannot do it', async () => {
        module.screenshotCover = false;
        SetFlagSecure(true);
        SetScreenshotCoverText('title', 'hint');
        expect(module.setFlagSecure).not.toHaveBeenCalled();
        expect(module.setScreenshotCoverText).not.toHaveBeenCalled();
        await expect(IsFlagSecure()).resolves.toBe(false);
        expect(module.isFlagSecure).not.toHaveBeenCalled();
    });

    it('reads the state from the native side', async () => {
        module.isFlagSecure.mockResolvedValueOnce(true);
        await expect(IsFlagSecure()).resolves.toBe(true);
    });

    it('gives the text only on iOS', () => {
        SetScreenshotCoverText('title', 'hint');
        expect(module.setScreenshotCoverText).toHaveBeenCalledWith('title', 'hint');
        module.setScreenshotCoverText.mockClear();
        setOS('android');
        SetScreenshotCoverText('title', 'hint');
        expect(module.setScreenshotCoverText).not.toHaveBeenCalled();
    });
});
