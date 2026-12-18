import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Dimensions, StyleSheet, Text } from 'react-native';
import { ActionSheet } from '@common/helpers/interface';
import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';
import * as preference from '@components/Modules/NightPrint/preference';
import * as palette from '@components/Modules/NightPrint/printPalette';
import Localize from '@locale';
import { AccountRepository } from '@store/repositories';
import { AccountTypes, AccessLevels, EncryptionLevels } from '@store/types';
import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import { Button, Icon, Switch } from '@components/General';
import AccountSettings from '../../Edit/AccountSettingsView';
import AccountList from '../AccountsListView';
import { SettingsRow } from '@screens/Settings/SettingsSection';

jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn(), getAccounts: jest.fn(),
        getSignableAccounts: jest.fn(() => []), update: jest.fn() },
    CoreRepository: {},
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@common/libs/vault', () => ({ getLatestCipherVersion: () => 2 }));
jest.mock('@common/helpers/device', () => ({
    ...jest.requireActual('@common/helpers/device'),
    GetLayoutInsets: () => ({ top: 20, bottom: 34 }),
    HasBottomNotch: () => true,
}));
jest.mock('@common/helpers/navigator',
    () => ({ Navigator: { push: jest.fn(), pop: jest.fn(), showAlertModal: jest.fn(async () => 'alert') } }));
jest.mock('@components/Modules', () => ({ ProBadge: () => null }));

jest.mock('@common/helpers/interface',
    () => ({ ...jest.requireActual('@common/helpers/interface'), ActionSheet: jest.fn() }));

let tree: ReactTestRenderer;
const account = (overrides = {}) =>
    ({
        address: 'rFixture',
        label: 'Personal',
        type: AccountTypes.Regular,
        accessLevel: AccessLevels.Full,
        encryptionLevel: EncryptionLevels.Passcode,
        hidden: false,
        isValid: () => true,
        ...overrides,
    }) as any;
const listSource = (items: any[]) =>
    Object.assign([...items], {
        sorted: () => listSource(items),
        isEmpty: () => items.length === 0,
    });
const renderEdit = (overrides = {}, state = {}) => {
    const screen = new AccountSettings({ account: account(overrides) });
    Object.assign(screen.state, {
        accountCanSign: true,
        fetchingPushState: false,
        pushAvailable: true,
        ...state,
    });
    act(() => {
        tree = renderer.create(screen.render());
    });
    return screen;
};
const rows = () => tree.root.findAllByType(SettingsRow);
const row = (key: string) => rows().find((node) => node.props.label === Localize.t(key));

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
    act(() => tree?.unmount());
});

it('keeps label editing, access changes, full selectable address and passcode information', () => {
    const screen = renderEdit();
    expect(row('account.accountLabel')?.props.onPress).toBe(screen.accountLabelPressed);
    expect(row('account.accessLevel')?.props.onPress).toBe(screen.showAccessLevelPicker);
    expect(row('account.securityLevel')?.props.value).toBe(EncryptionLevels.Passcode);
    expect(row('account.changePassword')).toBeUndefined();
    const address = tree.root.findAllByType(Text).find((node) => node.props.children === 'rFixture');
    expect(address?.props.selectable).toBe(true);
});

it('keeps password changes only on full-access password accounts', () => {
    const screen = renderEdit({ encryptionLevel: EncryptionLevels.Passphrase });
    expect(row('account.changePassword')?.props.onPress).toBe(screen.showChangePassphrase);
    act(() => tree.unmount());
    renderEdit(
        { encryptionLevel: EncryptionLevels.Passphrase, accessLevel: AccessLevels.Readonly },
        { accountCanSign: false },
    );
    expect(row('account.changePassword')).toBeUndefined();
    expect(row('account.securityLevel')).toBeUndefined();
    expect(row('global.accounttxpush')).toBeUndefined();
    expect(row('account.accessLevel')).toBeDefined();
});

it('preserves Tangem identification and enforced security without exposing regular-account access controls', () => {
    const screen = renderEdit({ type: AccountTypes.Tangem, additionalInfo: { cardId: 'AA00000000000001' } });
    expect(row('account.accessLevel')).toBeUndefined();
    expect(row('account.securityLevel')).toBeUndefined();
    expect(row('account.cardEnforcedSecurity')?.props.onPress).toBe(screen.showChangeTangemSecurity);
    const identify = tree.root
        .findAllByType(Button)
        .find((node) => node.props.testID === 'identify-tangem-button');
    act(() => identify!.props.onPress());
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.IdentifyTangemCard, {
        account: screen.state.account,
    });
});

// Issue 496: with a large system font the card ID sits above the button. The column must not wrap:
// with wrap Android gives the card ID less height than its line and cuts the text off at the top.
it.each([
    [1, 'row', 'wrap', undefined],
    [1.3, 'column', 'nowrap', 'flex-start'],
    [2, 'column', 'nowrap', 'flex-start'],
])('shows the whole Tangem card ID at font scale %s (%s, %s)', (fontScale, direction, wrap, buttonAlign) => {
    const window = Dimensions.get('window');
    act(() => Dimensions.set({ window: { ...window, fontScale }, screen: Dimensions.get('screen') }));
    try {
        renderEdit({ type: AccountTypes.Tangem, additionalInfo: { cardId: 'AA00000000000001' } });
        const value = tree.root.findAllByType(Text).find((node) => node.props.children === 'AA00000000000001');
        const controls = StyleSheet.flatten(value!.parent!.props.style);
        expect(controls.flexDirection).toBe(direction);
        expect(controls.flexWrap).toBe(wrap);
        if (direction === 'column') {
            expect(StyleSheet.flatten(value!.props.style).flexShrink).toBe(0);
        }
        const identify = tree.root
            .findAllByType(Button)
            .find((node) => node.props.testID === 'identify-tangem-button');
        expect(StyleSheet.flatten(identify!.props.style).alignSelf).toBe(buttonAlign);
    } finally {
        act(() => Dimensions.set({ window, screen: Dimensions.get('screen') }));
    }
});

it.each([
    [true, true],
    [false, false],
    [false, true],
])('keeps push controls disabled while fetching=%s or unavailable=%s', (fetchingPushState, unavailable) => {
    renderEdit({}, { fetchingPushState, pushAvailable: !unavailable });
    const push = tree.root.findAllByType(Switch)[0];
    expect(push.props.isDisabled).toBe(fetchingPushState || unavailable);
    expect(push.props.accessibilityLabel).toBe(Localize.t('global.accounttxpush'));
});

it('retains hidden and removal handlers and the separate removal confirmation flow', () => {
    const screen = renderEdit();
    const hidden = tree.root
        .findAllByType(Switch)
        .find((node) => node.props.onChange === screen.onHiddenChange);
    expect(hidden).toBeDefined();
    const remove = tree.root
        .findAllByType(Button)
        .find((node) => node.props.label === Localize.t('account.removeFromXaman'));
    expect(remove?.props.onPress).toBe(screen.onRemovePress);
});

it.each([
    ['readonly', false, { disableMasterKey: false }, false, 'account.readOnly'],
    ['disabled', false, { disableMasterKey: true }, false, 'account.masterKeyDisabled'],
    ['signable', true, { disableMasterKey: false }, false, 'account.fullAccess'],
    ['regular key', true, { disableMasterKey: false }, 'Savings', 'account.regularKeyFor'],
])(
    'keeps %s access status and full address on account cards',
    (_, isSignable, flags, isRegularKeyFor, key) => {
        const item = account({ flags, hidden: true });
        jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([item]) as any);
        const screen = new AccountList({});
        Object.assign(screen.state, {
            accountDetails: { rFixture: { isSignable, isRegularKeyFor } },
        });
        act(() => {
            tree = renderer.create(screen.renderItem({ item }));
        });
        const text = tree.root
            .findAllByType(Text)
            .map((node) => node.props.children)
            .join(' ');
        expect(text).toContain(Localize.t(key));
        expect(text).toContain(Localize.t('global.hidden'));
        expect(text).toContain('rFixture');
        const edit = tree.root.findByType(Button);
        act(() => edit.props.onPress());
        expect(Navigator.push).toHaveBeenCalledWith(
            AppScreens.Account.Edit.Settings,
            expect.objectContaining({ account: item }),
        );
    },
);

it('keeps the full address beside Edit and swaps Edit for a drag handle when reordering', () => {
    const item = account({ address: `r${'1'.repeat(33)}` });
    jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([item]) as any);
    const screen = new AccountList({});
    act(() => { tree = renderer.create(screen.renderItem({ item })); });
    const address = () => tree.root.findAllByType(Text).find(node => node.props.children === item.address)!;
    // The address must be able to wrap beside Edit on narrow screens and at larger system font sizes.
    expect(address().props).toMatchObject({ selectable: true, allowFontScaling: true });
    expect(address().props.numberOfLines).toBeUndefined();
    expect(address().props.adjustsFontSizeToFit).toBeFalsy();
    const edit = tree.root.findByType(Button);
    expect(StyleSheet.flatten(edit.parent!.props.style)).toMatchObject({ alignSelf: 'flex-end', minHeight: 44 });
    const { top, bottom } = edit.props.hitSlop;
    expect(StyleSheet.flatten(edit.props.style).minHeight + top + bottom).toBeGreaterThanOrEqual(44);

    Object.assign(screen.state, { reorderEnabled: true });
    act(() => tree.update(screen.renderItem({ item })));
    expect(address().props.selectable).toBe(false);
    expect(tree.root.findAllByType(Button)).toHaveLength(0);
    expect(tree.root.findAllByType(Icon).some(node => node.props.name === 'IconReorderHandle')).toBe(true);
});

it('preserves the encryption upgrade requirement before adding another account', () => {
    jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([account({ encryptionVersion: 1 })]) as any);
    const screen = new AccountList({});
    act(() => {
        tree = renderer.create(screen.render());
    });
    const buttons = tree.root.findAllByType(Button);
    expect(buttons.some((node) => node.props.testID === 'add-account-button')).toBe(false);
    expect(buttons.some((node) => node.props.testID === 'update-encryption-button')).toBe(true);
});

it('renders the list, access status and Add account on the first frame when encryption is current', () => {
    const item = account({ encryptionVersion: 2 });
    jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([item]) as any);
    jest.mocked(AccountRepository.getSignableAccounts).mockReturnValueOnce([item]);
    const screen = new AccountList({});
    act(() => { tree = renderer.create(screen.render()); });
    expect(screen.state.accountDetails.rFixture.isSignable).toBe(true);
    expect(tree.root.findAllByProps({ testID: 'account-list-scroll' }).length).toBeGreaterThan(0);
    const add = tree.root.findAllByType(Button).find((node) => node.props.testID === 'add-account-button');
    expect(add).toBeDefined();
    act(() => add!.props.onPress());
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Add, {});
});

it('does not read an invalidated Realm account while returning from account removal', () => {
    const invalid = {
        isValid: () => false,
        get address() {
            throw new Error('Invalid Realm object');
        },
    };
    jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([account(), invalid]) as any);
    const screen = new AccountList({});
    expect(() => {
        act(() => {
            tree = renderer.create(screen.render());
        });
    }).not.toThrow();
});

it('offers native back-up setup alongside existing Tangem security controls', () => {
    const screen = renderEdit({ type: AccountTypes.Tangem, additionalInfo: { cardId: 'SYNTHETIC' } });
    const button = tree.root
        .findAllByType(Button)
        .find((node) => node.props.testID === 'tangem-backup-button')!;
    expect(button.props.label).toBe(Localize.t('tangemBackup.setUp'));
    act(() => button.props.onPress());
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, {
        account: screen.state.account,
    });
    expect(row('account.cardEnforcedSecurity')).toBeDefined();
});

describe('a card that is the back-up card of another card (issue 550)', () => {
    const backup = { address: 'rBackup', label: 'Backup card', type: AccountTypes.Tangem };
    const original = account({
        address: 'rOriginal',
        label: 'Primary card',
        type: AccountTypes.Tangem,
        regularKey: 'rBackup',
    });
    const labels = () => tree.root.findAllByType(Text).map((node) => node.props.children);
    const backupOfRow = () => tree.root.findAll((node) => node.props.testID === 'tangem-backup-of-details');

    it('says which card it backs up, and names its own back-up row for what it is', () => {
        jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([original, account(backup)]) as any);
        renderEdit({ ...backup, additionalInfo: { cardId: 'SYNTHETIC' } });
        expect(backupOfRow().length).toBeGreaterThan(0);
        expect(labels()).toContain(Localize.t('tangemBackup.backupFor'));
        expect(labels()).toContain('💳 Primary card');
        expect(labels()).toContain('rOriginal');
        // its own back-up card: still there, with the set-up button, under a title that cannot be read as "this card"
        expect(labels()).toContain(Localize.t('tangemBackup.hasBackup'));
        expect(labels()).not.toContain(Localize.t('tangemBackup.title'));
        expect(labels()).toContain(Localize.t('tangemBackup.notSet'));
        const button = tree.root
            .findAllByType(Button)
            .find((node) => node.props.testID === 'tangem-backup-button')!;
        expect(button.props.label).toBe(Localize.t('tangemBackup.setUp'));
    });

    it('the original card itself, and a card that backs up nothing, show the row as before', () => {
        jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([original, account(backup)]) as any);
        renderEdit({ address: 'rOriginal', type: AccountTypes.Tangem, additionalInfo: { cardId: 'SYNTHETIC' } });
        expect(backupOfRow()).toHaveLength(0);
        expect(labels()).toContain(Localize.t('tangemBackup.title'));
        expect(labels()).not.toContain(Localize.t('tangemBackup.hasBackup'));
        expect(labels()).not.toContain(Localize.t('tangemBackup.backupFor'));
    });

    it('an original card that is no longer valid in the database is not named', () => {
        const gone = { ...original, isValid: () => false };
        jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([gone]) as any);
        renderEdit({ ...backup, additionalInfo: { cardId: 'SYNTHETIC' } });
        expect(backupOfRow()).toHaveLength(0);
        expect(labels()).toContain(Localize.t('tangemBackup.title'));
    });

    it('a regular account never has the row', () => {
        jest.mocked(AccountRepository.getAccounts).mockReturnValue(listSource([original]) as any);
        renderEdit({ address: 'rBackup', type: AccountTypes.Regular });
        expect(backupOfRow()).toHaveLength(0);
    });
});

it('keeps the plain back-up address selectable and padded with theme ink, without fetching either avatar', () => {
    const enabled = jest.spyOn(preference, 'accountIconsEnabled').mockReturnValue(false);
    const request = jest.spyOn(palette, 'getAccountPrint');
    try {
        StyleService.setTheme('moonlight');
        renderEdit({ type: AccountTypes.Tangem, regularKey: 'rBackup', additionalInfo: { cardId: 'SYNTHETIC' } });
        const reference = tree.root.findByProps({ testID: 'account-reference-rBackup' });
        expect(StyleSheet.flatten(reference.props.style)).toMatchObject({ padding: 12 });
        const address = reference.findAllByType(Text).find(node => node.props.children === 'rBackup')!;
        expect(address.props.selectable).toBe(true);
        expect(StyleSheet.flatten(address.props.style).color).toBe(StyleService.value('$textSecondary'));
        expect(request).not.toHaveBeenCalled();
    } finally {
        StyleService.setTheme('light');
        request.mockRestore();
        enabled.mockRestore();
    }
});

it.each([true, false])('shows the on-chain back-up address with a local name only when known=%s', (known) => {
    jest.mocked(AccountRepository.findOne).mockReturnValue(
        known ? account({ label: 'My spare card', type: AccountTypes.Tangem }) : undefined,
    );
    renderEdit({ type: AccountTypes.Tangem, regularKey: 'rBackup', additionalInfo: { cardId: 'SYNTHETIC' } });
    const reference = tree.root.findByProps({ testID: 'account-reference-rBackup' });
    expect(StyleSheet.flatten(reference.props.style)).toMatchObject({ padding: 12 });
    expect(reference.findByProps({ variant: 'reference', address: 'rBackup' })).toBeDefined();
    const address = reference.findAllByType(Text).find(node => node.props.children === 'rBackup');
    expect(address?.props).toMatchObject({ selectable: true, numberOfLines: 1, adjustsFontSizeToFit: true });
    const texts = tree.root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toContain('rBackup');
    expect(texts.includes(Localize.t('tangemBackup.notImported'))).toBe(!known);
    if (known) expect(texts).toContain('💳 My spare card');
    const button = tree.root
        .findAllByType(Button)
        .find((node) => node.props.testID === 'tangem-backup-button')!;
    expect(button.props.label).toBe(Localize.t('global.update'));
});


const menu = () => {
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 'selected' } as any);
    const screen = renderEdit({ type: AccountTypes.Tangem,
        regularKey: 'rBackup', additionalInfo: { cardId: 'SYNTHETIC' } });
    screen.showTangemBackup();
    const [options, callback] = jest.mocked(ActionSheet).mock.calls[0];
    return { screen, options, select: callback as (index: number) => void };
};
it('offers all three backup actions from Update and can cancel the menu', () => {
    const { options, select } = menu();
    expect(options.options.slice(0,
        3)).toEqual(['Remove back-up card', 'Replace back-up card', 'Identify back-up card']);
    expect(options.destructiveButtonIndex).toBe(0);
    select(3); expect(Navigator.push).not.toHaveBeenCalled();
});
it('keeps Cancel primary and Remove secondary red, and does nothing until removal is confirmed', () => {
    const { screen, select } = menu(); select(0);
    expect(Navigator.push).not.toHaveBeenCalled();
    const alert = jest.mocked(Navigator.showAlertModal).mock.calls[0][0];
    expect(alert.type).toBe('warning');
    expect(alert.buttons[0]).toMatchObject({ text: Localize.t('global.cancel') });
    expect(alert.buttons[0].light).not.toBe(true);
    expect(alert.buttons[1]).toMatchObject({ text: Localize.t('global.remove'), light: true, destructive: true });
    alert.buttons[0].onPress?.(); expect(Navigator.push).not.toHaveBeenCalled();
    alert.buttons[1].onPress?.(); alert.buttons[1].onPress?.();
    expect(Navigator.push).toHaveBeenCalledTimes(1);
    expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard,
        { account: screen.state.account, removeKey: 'rBackup' });
});
it.each([1, 2])('routes menu option %s to replace or identify exactly once', index => {
    const { screen, select } = menu(); select(index); select(index);
    expect(Navigator.push).toHaveBeenCalledTimes(1);
    expect(Navigator.push).toHaveBeenCalledWith(index === 1
        ? AppScreens.Account.Edit.BackupTangemCard : AppScreens.Account.Edit.IdentifyTangemCard,
        index === 1 ? { account: screen.state.account } : { account: screen.state.account, backupAddress: 'rBackup' });
});
it('rejects a stale removal confirmation when the backup link changed', () => {
    const { screen, select } = menu(); select(0);
    const alert = jest.mocked(Navigator.showAlertModal).mock.calls[0][0];
    screen.state.account.regularKey = 'rNewBackup'; alert.buttons[1].onPress?.();
    expect(Navigator.push).not.toHaveBeenCalled();
});
it('ignores menu choices after the selected network changes', () => {
    const { select } = menu(); jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 'other' } as any);
    select(2); expect(Navigator.push).not.toHaveBeenCalled();
});
