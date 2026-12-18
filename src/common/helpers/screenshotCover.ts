import Localize from '@locale';

import { SetScreenshotCoverText } from './app';

/**
 * iOS: gives the picture that a capture shows in place of the app its text, in the language of the app.
 * Call it again after a change of language.
 */
const applyScreenshotCoverText = (): void => {
    SetScreenshotCoverText(
        Localize.t('settings.screenshotsDisabledForPrivacy'),
        Localize.t('settings.enableScreenshotsInSettings', {
            settings: Localize.t('global.settings'),
            security: Localize.t('global.security'),
        }),
    );
};

export { applyScreenshotCoverText };
