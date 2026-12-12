/**
 * The "Troubleshoot" button of the alert for a wrong password / passcode, in the real vault overlay.
 * The link is a redirect link: the backend chooses the help article and needs the locale of the app.
 */
import { Linking } from 'react-native';

import { WebLinks } from '@common/constants/endpoints';
import { Prompt } from '@common/helpers/interface';

import Localize from '@locale';

import VaultOverlay from '../VaultOverlay';
import { AuthMethods } from '../types';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: { sign: jest.fn(), startSession: jest.fn(), stopSession: jest.fn() },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));
jest.mock('@services/NetworkService');
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    LogEvents: {},
    default: {
        logEvent: jest.fn(),
        recordError: jest.fn(),
        createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
    },
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn() },
    CoreRepository: { getSettings: jest.fn(() => ({ hapticFeedback: false })) },
}));
jest.mock('@common/libs/vault', () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock('@common/libs/crash', () => ({ __esModule: true, default: { breadcrumb: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/keyboard', () => ({ __esModule: true, default: { dismiss: jest.fn() } }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));
jest.mock('@common/helpers/tangemWrongCard', () => ({ showTangemWrongCard: jest.fn() }));
jest.mock('../Methods', () => ({
    PasscodeMethod: 'PasscodeMethod',
    PassphraseMethod: 'PassphraseMethod',
    TangemMethod: 'TangemMethod',
}));
jest.mock('../SelectSinger', () => ({ SelectSigner: 'SelectSigner' }));

/** The buttons of the last alert on the screen */
const alertButtons = (): Array<{ text: string; onPress?: () => void }> => jest.mocked(Prompt).mock.calls.at(-1)![2]!;

describe('Vault overlay: the "Troubleshoot" link', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each([
        ['a wrong password', AuthMethods.PASSPHRASE, 'nl'],
        ['a wrong passcode', AuthMethods.PIN, 'pt-BR'],
    ])('opens the help link with the locale of the app after %s', (_name, method, locale) => {
        jest.spyOn(Localize, 'getCurrentLocale').mockReturnValue(locale);
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

        const props = { account: {}, transaction: {}, onSign: jest.fn(), onDismissed: jest.fn() };
        const overlay = new VaultOverlay(props as any);
        overlay.onInvalidAuth(method);

        const troubleshoot = alertButtons().find((button) => button.text === Localize.t('global.troubleshoot'));
        troubleshoot!.onPress!();

        expect(openURL).toHaveBeenCalledTimes(1);
        expect(openURL).toHaveBeenCalledWith(`${WebLinks.FAQAccountSigningPasswordURL}/${locale}`);
        expect(openURL.mock.calls[0][0].endsWith(`/redir/faq/account-signing-password/${locale}`)).toBe(true);
    });
});
