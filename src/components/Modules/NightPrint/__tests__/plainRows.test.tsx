import React from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { accountListDetails } from '@common/helpers/accountListDetails';
import { Icon, TouchableDebounce } from '@components/General';
import { TokenIcon } from '@components/Modules/TokenElement';
import Localize from '@locale';
import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';
import type { AccountModel } from '@store/models';
import { AppFonts, AppSizes } from '@theme';

import AccountChoices, { ROW_ITEM_HEIGHT, SWITCHER_ROW_HEIGHT, listPanelSize } from '../AccountChoices';
import { useAccountIcons, useSwitcherBalance } from '../preference';
import { cachedAccountPrint, getAccountPrint } from '../printPalette';

jest.mock('../preference', () => ({
    useAccountIcons: jest.fn(), useSwitcherBalance: jest.fn(), accountIconsEnabled: () => true,
}));
jest.mock('../printPalette', () => ({
    ...jest.requireActual('../printPalette'), cachedAccountPrint: jest.fn(), getAccountPrint: jest.fn(),
}));

const accounts = [
    { address: 'rFirst', label: 'First', balance: 1234567.891234 },
    { address: 'rSecond', label: 'Second', balance: 0 },
] as AccountModel[];
const [first, second] = accounts;
const details = accountListDetails(accounts, [first]);
const onSelect = jest.fn();
let tree: renderer.ReactTestRenderer;
const render = (element: React.ReactElement) => {
    act(() => { tree = renderer.create(element); });
};
const rows = () => tree.root.findAllByType(TouchableDebounce);
const text = () => tree.root.findAllByType(Text).map(node => node.props.children);
const style = (node: renderer.ReactTestInstance) => StyleSheet.flatten(node.props.style);
const color = (label: string) => style(tree.root.findAllByType(Text)
    .find(node => node.props.children === label)!).color;

beforeEach(() => {
    jest.mocked(useAccountIcons).mockReturnValue(false);
    jest.mocked(useSwitcherBalance).mockReturnValue(true);
    jest.spyOn(NetworkService, 'getNativeAssetIcons').mockReturnValue({ currency: 'https://icon/c.png' } as any);
});

afterEach(() => {
    act(() => tree?.unmount());
    StyleService.setTheme('light');
    jest.clearAllMocks();
    jest.restoreAllMocks();
});

it.each(['light', 'dark', 'moonlight', 'royal'] as const)('uses the %s theme without sampling plain rows', theme => {
    StyleService.setTheme(theme);
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0} details={details}
        onSelect={onSelect} />);
    expect(tree.root.findByType(FlatList).props.testID).toBe('switch-account-scroll');
    const [active, other] = rows();
    expect(active.props.accessibilityRole).toBe('radio');
    expect(active.props.accessibilityState).toEqual({ checked: true, disabled: true });
    expect(other.props.accessibilityState).toEqual({ checked: false, disabled: false });
    expect(style(active)).toMatchObject({
        height: SWITCHER_ROW_HEIGHT, borderRadius: 18, backgroundColor: StyleService.value('$lightBlue'),
    });
    expect(style(other)).toMatchObject({ height: SWITCHER_ROW_HEIGHT, backgroundColor: StyleService.value('$tint') });
    // the switcher row is higher than a picker row: room between the address and the line with the amount
    expect(SWITCHER_ROW_HEIGHT).toBeGreaterThan(ROW_ITEM_HEIGHT);
    expect(tree.root.findByType(FlatList).props.getItemLayout(accounts, 3).offset).toBe(3 * (SWITCHER_ROW_HEIGHT + 10));
    expect(listPanelSize(3, true).contentHeight - listPanelSize(3).contentHeight)
        .toBeCloseTo(3 * (SWITCHER_ROW_HEIGHT - ROW_ITEM_HEIGHT));
    expect(color('First')).toBe(StyleService.value('$textPrimary'));
    expect(color(second.address)).toBe(StyleService.value('$textSecondary'));
    expect(color(Localize.t('account.readOnly'))).toBe(StyleService.value('$textSecondary'));
    expect(color('1,234,567')).toBe(StyleService.value('$textPrimary'));
    expect(color('0')).toBe(StyleService.value('$textPrimary'));
    const icons = tree.root.findAllByType(TokenIcon);
    expect(icons).toHaveLength(2);
    icons.forEach(icon => {
        expect(icon.props.token).toBe('Native');
        expect(style(icon).tintColor).toBe(StyleService.value('$textPrimary'));
        expect(icon.parent!.props.onLayout).toBeUndefined();
    });
    const check = active.findAllByType(Icon).find(icon => icon.props.name === 'IconCheck')!;
    expect(style(check).tintColor).toBe(StyleService.value('$textContrast'));
    expect(cachedAccountPrint).not.toHaveBeenCalled();
    expect(getAccountPrint).not.toHaveBeenCalled();
    act(() => other.props.onPress());
    expect(onSelect).toHaveBeenCalledWith(second);
});

it('masks addresses and native amounts while keeping the asset and access label on plain rows', () => {
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0} details={details}
        discreet onSelect={onSelect} />);
    expect(text()).toContain('••••');
    expect(text()).toContain(Localize.t('account.fullAccess'));
    expect(text()).not.toContain(first.address);
    expect(text()).not.toContain('1,234,567');
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(2);
});

it.each([false, true])('shows no native amount when the user turned it off (graphics %s)', icons => {
    jest.mocked(useAccountIcons).mockReturnValue(icons);
    jest.mocked(useSwitcherBalance).mockReturnValue(false);
    // the artwork of a card: a request with no answer in this test
    jest.mocked(getAccountPrint).mockReturnValue(new Promise(() => {}));
    const list = (discreet?: boolean) => (
        <AccountChoices accounts={accounts} selected={first} paddingBottom={0} details={details}
            discreet={discreet} onSelect={onSelect} />
    );
    render(list());
    // the rest of the row stays: name, address, access level, the same height
    expect(text()).toContain('First');
    expect(text()).toContain(second.address);
    expect(text()).toContain(Localize.t('account.fullAccess'));
    expect(style(rows()[0]).height).toBe(SWITCHER_ROW_HEIGHT);
    expect(text()).not.toContain('1,234,567');
    expect(text()).not.toContain('0');
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(0);
    // also no masked amount
    act(() => tree.update(list(true)));
    expect(text()).not.toContain('••••');
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(0);
    // and back, with no restart
    jest.mocked(useSwitcherBalance).mockReturnValue(true);
    act(() => tree.update(list()));
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(2);
});

it('refreshes text, access labels and native balances across themes with either setting', () => {
    const list = () => <AccountChoices accounts={accounts} selected={first} paddingBottom={0} details={details}
        discreet onSelect={onSelect} />;
    render(list());
    const refresh = () => tree.update(list());
    for (const icons of [true, false, true]) {
        jest.mocked(useAccountIcons).mockReturnValue(icons);
        for (const theme of ['dark', 'moonlight', 'royal', 'light'] as const) {
            StyleService.setTheme(theme);
            act(refresh);
            expect(style(rows()[0]).paddingBottom).toBe(AppSizes.scale(8));
            const digits = tree.root.findAllByType(Text).find(t => t.props.children === '••••')!;
            expect(style(digits).fontSize).toBe(AppFonts.p.size);
            expect(tree.root.findAllByType(TokenIcon)[0].props.size).toBe(12.5);
            const amount = StyleService.value('$textPrimary');
            expect(color('First')).toBe(icons && theme === 'light' ? '#090e1b' : amount);
            expect(color('••••')).toBe(amount);
            expect(style(tree.root.findAllByType(TokenIcon)[0]).tintColor).toBe(amount);
            expect(color(Localize.t('account.readOnly'))).toBe(icons && theme === 'light'
                ? '#5c667f' : StyleService.value('$textSecondary'));
            expect(rows()[0].props.accessibilityState).toEqual({ checked: true, disabled: true });
        }
    }
    expect(getAccountPrint).not.toHaveBeenCalled();
});

it('allows reselecting a plain transaction picker row and preserves its test identifiers', () => {
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0} onSelect={onSelect} />);
    expect(tree.root.findByType(FlatList).props.testID).toBe('select-account-list');
    const [selected, other] = rows();
    expect(selected.props.testID).toBe(`select-account-${first.address}`);
    expect(selected.props.accessibilityRole).toBe('radio');
    expect(selected.props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(style(selected).backgroundColor).toBe(StyleService.value('$lightBlue'));
    expect(style(other).backgroundColor).toBe(StyleService.value('$tint'));
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(0);
    expect(cachedAccountPrint).not.toHaveBeenCalled();
    expect(getAccountPrint).not.toHaveBeenCalled();
    act(() => selected.props.onPress());
    expect(onSelect).toHaveBeenCalledWith(first);
});

it('can hide picker artwork without hiding the address needed to confirm a transaction', () => {
    jest.mocked(useAccountIcons).mockReturnValue(true);
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0} onSelect={onSelect} hideArtwork />);
    expect(text()).toEqual(expect.arrayContaining([first.address, second.address]));
    expect(getAccountPrint).not.toHaveBeenCalled();
    expect(rows()[0].findAllByType(View).some(node => node.props.onLayout)).toBe(false);
});
