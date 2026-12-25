/**
 * Issue 725: "Turn on Default Ripple" in the account settings of an issuer. The flag is read from the ledger first;
 * the AccountSet goes to the review screen with exactly the fields that the app means. One at a time.
 */
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Alert } from 'react-native';

import { Payload } from '@common/libs/payload';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import { LoadingIndicator } from '@components/General';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import AccountService from '@services/AccountService';
import { SettingsRow } from '@screens/Settings/SettingsSection';
import { AccountTypes, AccessLevels, EncryptionLevels } from '@store/types';

import AccountSettings from '../AccountSettingsView';

jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn(), getAccounts: jest.fn(() => []), on: jest.fn(), off: jest.fn() },
    CoreRepository: {},
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { push: jest.fn(), pop: jest.fn(), showModal: jest.fn(), showAlertModal: jest.fn() },
}));
jest.mock('@components/Modules', () => ({ ProBadge: () => null }));
jest.mock('@common/libs/payload', () => ({ Payload: { build: jest.fn((json) => ({ payloadOf: json })) } }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getAccountInfo: jest.fn() } }));

/* Helpers ==================================================================== */
const account = {
    address: 'rFixture',
    label: 'Issuer',
    type: AccountTypes.Regular,
    accessLevel: AccessLevels.Full,
    encryptionLevel: EncryptionLevels.Passcode,
    flags: { defaultRipple: false },
    // the issued total of a token: the settings show the section of DefaultRipple
    lines: [{ obligation: true, balance: '-500' }],
    isValid: () => true,
} as any;

const settingsScreen = () => {
    const screen: any = new AccountSettings({ account });
    screen.state = { ...screen.state, accountCanSign: true, fetchingPushState: false };
    screen.setState = (change: object) => {
        screen.state = { ...screen.state, ...change };
    };
    return screen;
};

const ledgerFlags = (defaultRipple: boolean) => ({ account_flags: { defaultRipple } });

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 1 } as any);
    jest.spyOn(AccountService, 'updateAccountInfo').mockResolvedValue(undefined as any);
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

/* Tests ==================================================================== */
describe('turn on Default Ripple from the account settings (issue 725)', () => {
    it('builds exactly the AccountSet of the app and opens the review with its explanation', async () => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(ledgerFlags(false) as any);
        await settingsScreen().enableDefaultRipple();

        expect(Payload.build).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(jest.mocked(Payload.build).mock.calls[0][0])).toBe(
            JSON.stringify({ TransactionType: 'AccountSet', Account: 'rFixture', SetFlag: 8 }),
        );
        const [screen, props] = jest.mocked(Navigator.showModal).mock.calls[0] as any[];
        expect(screen).toBe(AppScreens.Modal.ReviewTransaction);
        expect(props.payload.issuerRepair).toBe('defaultRipple');
    });

    it('the flag is on already: nothing to sign, the account details are read again', async () => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(ledgerFlags(true) as any);
        await settingsScreen().enableDefaultRipple();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(AccountService.updateAccountInfo).toHaveBeenCalledWith('rFixture');
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('the network changes while the ledger is read: nothing is built, no message', async () => {
        jest.mocked(NetworkService.getNetwork).mockReturnValueOnce({ id: 1 } as any).mockReturnValue({ id: 2 } as any);
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(ledgerFlags(false) as any);
        await settingsScreen().enableDefaultRipple();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it.each([
        ['an error answer', () => jest.mocked(LedgerService.getAccountInfo).mockResolvedValue({ error: 'x' } as any)],
        ['no answer', () => jest.mocked(LedgerService.getAccountInfo).mockRejectedValue(new Error('timeout'))],
    ])('%s of the node: a message, nothing is built, and the row can be tapped again', async (_name, fault) => {
        fault();
        const screen = settingsScreen();
        await screen.enableDefaultRipple();
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Payload.build).not.toHaveBeenCalled();
        expect(screen.state.enablingDefaultRipple).toBe(false);

        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(ledgerFlags(false) as any);
        await screen.enableDefaultRipple();
        expect(Payload.build).toHaveBeenCalledTimes(1);
    });

    it('a second tap while the ledger is read does nothing: one review, one AccountSet', async () => {
        let answer!: (value: any) => void;
        jest.mocked(LedgerService.getAccountInfo).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const screen = settingsScreen();

        const first = screen.enableDefaultRipple();
        const second = screen.enableDefaultRipple();
        expect(screen.state.enablingDefaultRipple).toBe(true);
        answer(ledgerFlags(false));
        await Promise.all([first, second]);

        expect(LedgerService.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(Payload.build).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
        expect(screen.state.enablingDefaultRipple).toBe(false);
    });

    it('the row shows that it is busy while the ledger is read', () => {
        const screen = settingsScreen();
        let tree!: ReactTestRenderer;
        const busyRow = (enablingDefaultRipple: boolean) => {
            screen.state = { ...screen.state, enablingDefaultRipple };
            act(() => {
                tree = renderer.create(screen.render());
            });
            const row = tree.root.findAllByType(SettingsRow)
                .find((node) => node.props.testID === 'enable-default-ripple');
            const busy = row!.findAllByType(LoadingIndicator).length > 0;
            act(() => tree.unmount());
            return busy;
        };
        expect(busyRow(true)).toBe(true);
        expect(busyRow(false)).toBe(false);
    });
});
