import React from 'react';
import { FlatList, Image, StyleSheet, Text, View } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { WebLinks } from '@common/constants/endpoints';
import { accountListDetails } from '@common/helpers/accountListDetails';
import { Navigator } from '@common/helpers/navigator';
import { cachedImagePalette, getXAppPalette } from '@common/helpers/xappPalette';
import { Icon, TouchableDebounce } from '@components/General';
import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import AccountSwitchElement from '@components/Modules/AccountSwitchElement/AccountSwitchElement';
import { AccountModel } from '@store/models';

import AccountChoices, { ROW_ITEM_HEIGHT } from '../AccountChoices';
import NightPrint, { nightPrintColors } from '../NightPrint';
import { printColors } from '../colors';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));
jest.mock('@common/helpers/xappPalette', () => ({ cachedImagePalette: jest.fn(), getXAppPalette: jest.fn() }));

const account = (i: number) => ({
    address: `r${String(i).padStart(34, '1')}`,
    label: `Account ${i}`,
    isValid: () => true,
}) as AccountModel;
const accounts = [account(0), account(1)];
const [first, second] = accounts;
let tree: renderer.ReactTestRenderer;
const render = (element: React.ReactElement) => {
    act(() => { tree = renderer.create(element); });
};
const iconNames = () => tree.root.findAllByType(Icon).map(node => node.props.name);
const text = () => tree.root.findAllByType(Text).map(node => node.props.children);
const artwork = () => tree.root.findAllByType(Image).filter(node => node.props.source.uri?.includes('_180_50.png'));

afterEach(() => {
    act(() => tree?.unmount());
    jest.resetAllMocks();
});

it('keeps the original source RGB, samples after load and discards late results when switching', async () => {
    let finish!: (value: any) => void;
    jest.mocked(getXAppPalette).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<NightPrint variant="home" address={first.address} />);
    const image = artwork()[0];
    const uri = `${WebLinks.AvatarURL}/${first.address}_180_50.png`;
    expect(image.props.source.uri).toBe(uri);
    const style = StyleSheet.flatten(image.props.style);
    expect(style.opacity).toBe(0.78);
    expect(style.tintColor).toBeUndefined();
    expect(parseFloat(style.width)).toBeCloseTo(100 * 82 * 1.21 * 1.12 * 0.9 / 353);
    expect(getXAppPalette).not.toHaveBeenCalled();
    const pending = image.props.onLoad();
    expect(getXAppPalette).toHaveBeenCalledWith(uri, expect.any(Function));
    act(() => tree.update(<NightPrint variant="home" address={second.address} />));
    await act(async () => {
        finish({ dominant: [255, 0, 0] });
        await pending;
    });
    expect(artwork()[0].props.source.uri).toContain(second.address);
    expect(StyleSheet.flatten(tree.root.findByType(View).props.style).backgroundColor)
        .toBe(nightPrintColors().backgroundColor);
});

it('gives every account a light print that keeps its hue and keeps the dark text readable', () => {
    const channels = (color: string) => color.match(/\d+/g)!.map(Number);
    const hexChannels = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    const luminance = (rgb: number[]) => {
        const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: number[], b: number[]) => (luminance(a) + 0.05) / (luminance(b) + 0.05);
    const samples = [[211, 8, 57], [243, 78, 153], [36, 134, 180], [0, 255, 200], [250, 220, 0], [205, 195, 183],
        [5, 3, 7], [255, 255, 255], [128, 128, 128], [20, 20, 160]];
    [undefined, ...samples].forEach(dominant => {
        const { backgroundColor, tintColor } = nightPrintColors(dominant && ({ dominant } as any));
        const background = backgroundColor.startsWith('#') ? hexChannels(backgroundColor) : channels(backgroundColor);
        const tint = tintColor.startsWith('#') ? hexChannels(tintColor) : channels(tintColor);
        background.concat(tint).forEach(c => {
            expect(c).toBeGreaterThanOrEqual(0);
            expect(c).toBeLessThanOrEqual(255);
        });
        expect(contrast(background, hexChannels(printColors.title))).toBeGreaterThan(10);
        expect(contrast(background, hexChannels(printColors.secondary))).toBeGreaterThan(6);
        expect(contrast(tint, hexChannels(printColors.secondary))).toBeGreaterThan(6);
    });
    // Red stays red, blue stays blue; a black, white or grey picture gets the plain print, no invented colour.
    const [red, blue] = [[211, 8, 57], [20, 20, 160]].map(dominant =>
        channels(nightPrintColors({ dominant } as any).backgroundColor));
    expect(red[0]).toBeGreaterThan(red[1] + 30);
    expect(blue[2]).toBeGreaterThan(blue[0] + 30);
    [[5, 3, 7], [0, 0, 0], [255, 255, 255], [128, 128, 128]].forEach(dominant =>
        expect(nightPrintColors({ dominant } as any)).toEqual(nightPrintColors()));
});

it('paints from the cached dominant colour immediately without scheduling another sample', () => {
    const palette = { dominant: [0, 255, 200], transparentEdges: true } as any;
    jest.mocked(cachedImagePalette).mockReturnValue(palette);
    render(<NightPrint variant="detail" address={first.address} />);
    expect(artwork()[0].props.onLoad).toBeUndefined();
    expect(StyleSheet.flatten(tree.root.findByType(View).props.style).backgroundColor)
        .toBe(nightPrintColors(palette).backgroundColor);
});

it('keeps the address and avatar private in discreet mode, including on the switcher', () => {
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0} discreet
        details={accountListDetails(accounts, [second])} onSelect={jest.fn()} />);
    expect(artwork()).toHaveLength(0);
    expect(text()).not.toContain(first.address);
    expect(iconNames()).toContain('IconLock');
    expect(iconNames().filter(name => name === 'IconCheck')).toHaveLength(1);
    expect(tree.root.findAllByType(TouchableDebounce)[0].props.disabled).toBe(true);
});

it('windows a long list, exposes checked state and selects the exact account in the original order', () => {
    const items = Array.from({ length: 250 }, (_, i) => account(i));
    const onSelect = jest.fn();
    render(<AccountChoices accounts={items} selected={items[1]} paddingBottom={0} onSelect={onSelect} />);
    const list = tree.root.findByType(FlatList);
    expect(list.props.getItemLayout(items, 10).offset).toBe(10 * (ROW_ITEM_HEIGHT + 10));
    expect(artwork().length).toBeLessThan(20);
    const rows = tree.root.findAllByType(TouchableDebounce);
    expect(rows[1].props.accessibilityState.checked).toBe(true);
    expect(rows[0].props.accessibilityState.checked).toBe(false);
    expect(iconNames()).toEqual(['IconCheck']);
    act(() => rows[0].props.onPress());
    expect(onSelect).toHaveBeenCalledWith(items[0]);
    expect(text()).toContain(items[1].address);
});

it('uses the first regular-key owner and signability from the existing repository result', () => {
    const owners = accounts.map(item => ({ ...item, regularKey: 'rKey' })) as AccountModel[];
    const key = { address: 'rKey' } as AccountModel;
    const details = accountListDetails([...owners, key], [key]);
    expect(details.rKey).toEqual({ isRegularKeyFor: first.label, isSignable: true });
    expect(details[first.address].isSignable).toBe(false);
});

it('keeps a fixed signer locked while retaining the full address and picker dimensions', () => {
    render(<AccountPicker accounts={[first]} selectedItem={first} nightPrint="sign" />);
    const picker = tree.root.findByType(TouchableDebounce);
    expect(picker.props.disabled).toBe(true);
    expect(StyleSheet.flatten(picker.props.style).height).toBe(40);
    expect(iconNames()).toEqual(['IconLock']);
    expect(text()).toContain(first.address);
    act(() => picker.props.onPress());
    expect(Navigator.showOverlay).not.toHaveBeenCalled();
});

it.each(['sign', 'send'] as const)('opens the %s selector only with the supplied accounts', variant => {
    render(<AccountPicker accounts={accounts} selectedItem={first} nightPrint={variant} onSelect={jest.fn()} />);
    expect(iconNames()).toEqual(['IconChevronDown']);
    expect(text()).toContain(first.address);
    act(() => tree.root.findByType(TouchableDebounce).props.onPress());
    expect(Navigator.showOverlay).toHaveBeenCalledWith(expect.anything(),
        expect.objectContaining({ accounts, selected: first }));
    expect(iconNames()).toEqual(['IconChevronUp']);
});

it('keeps the Home address visible with a single account and leaves Add account reachable', () => {
    render(<AccountSwitchElement account={first} nightPrint single showAddAccountButton />);
    expect(iconNames()).toEqual([]);
    expect(text()).toContain(first.address);
    act(() => tree.root.findByType(TouchableDebounce).props.onPress());
    expect(Navigator.showOverlay).toHaveBeenCalledWith(expect.anything(),
        expect.objectContaining({ showAddAccountButton: true }));
});
