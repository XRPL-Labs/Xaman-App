/**
 * The text on the picture that an iOS screenshot shows in place of the app: in the language of the app, with the
 * names that the Settings screens have in that language.
 */
import { NativeModules, Platform } from 'react-native';

import Localize from '@locale';

import { applyScreenshotCoverText } from '../screenshotCover';

describe('applyScreenshotCoverText', () => {
    const originalOS = Platform.OS;
    const module = NativeModules.AppUtilsModule;

    beforeEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
        module.screenshotCover = true;
        module.setScreenshotCoverText.mockClear();
    });

    afterEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
        delete module.screenshotCover;
        Localize.setLocale('en');
    });

    it('gives the title and the place of the setting', () => {
        Localize.setLocale('en');
        applyScreenshotCoverText();
        expect(module.setScreenshotCoverText).toHaveBeenCalledWith(
            'Screenshots disabled for privacy purposes',
            'Enable screenshots in Settings › Security',
        );
    });

    it('uses the names of the Settings screens in the language of the app', () => {
        Localize.setLocale('nl');
        applyScreenshotCoverText();
        const [title, hint] = module.setScreenshotCoverText.mock.calls[0];
        expect(title).toBe(Localize.t('settings.screenshotsDisabledForPrivacy'));
        expect(hint).toContain(`${Localize.t('global.settings')} › ${Localize.t('global.security')}`);
        expect(hint).not.toContain('%{');
    });
});
