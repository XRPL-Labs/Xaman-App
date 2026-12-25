/**
 * The "Troubleshoot" button of the "Incorrect password" alert, in the real passphrase overlay.
 * The link is a redirect link: the backend chooses the help article and needs the locale of the app.
 * This button sent the link without the locale.
 */
import { Linking } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';
import { Prompt } from '@common/helpers/interface';

import Localize from '@locale';

import PassphraseAuthenticationOverlay from '../PassphraseAuthenticationOverlay';

jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: jest.fn(() => ({ hapticFeedback: false })) },
}));
jest.mock('@common/libs/vault', () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/keyboard', () => ({
    __esModule: true,
    default: { addListener: jest.fn(), removeListener: jest.fn(), dismiss: jest.fn() },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));
jest.mock('@components/General', () => ({ Button: 'Button', PasswordInput: 'PasswordInput', Spacer: 'Spacer' }));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({ __esModule: true, default: 'View' }));

/** The buttons of the last alert on the screen */
const alertButtons = (): Array<{ text: string; onPress?: () => void }> => jest.mocked(Prompt).mock.calls.at(-1)![2]!;

describe('Passphrase overlay: the "Troubleshoot" link', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each(['nl', 'pt-BR'])('opens the help link with the locale of the app (%s)', (locale) => {
        jest.spyOn(Localize, 'getCurrentLocale').mockReturnValue(locale);
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

        const overlay = new PassphraseAuthenticationOverlay({ account: {}, onSuccess: jest.fn() } as any);
        overlay.onInvalidAuthentication();

        const troubleshoot = alertButtons().find((button) => button.text === Localize.t('global.troubleshoot'));
        troubleshoot!.onPress!();

        expect(openURL).toHaveBeenCalledTimes(1);
        expect(openURL).toHaveBeenCalledWith(`${WebLinks.FAQAccountSigningPasswordURL}/${locale}`);
        expect(openURL.mock.calls[0][0].endsWith(`/redir/faq/account-signing-password/${locale}`)).toBe(true);
    });
});
