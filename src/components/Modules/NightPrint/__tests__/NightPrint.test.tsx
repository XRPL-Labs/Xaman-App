import React from 'react';
import { AccessibilityInfo, Animated, FlatList, Image, StyleSheet, Text, View } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { WebLinks } from '@common/constants/endpoints';
import { accountListDetails } from '@common/helpers/accountListDetails';
import { Navigator } from '@common/helpers/navigator';
import { Icon, TouchableDebounce } from '@components/General';
import { TokenIcon } from '@components/Modules/TokenElement';
import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import AccountSwitchElement from '@components/Modules/AccountSwitchElement/AccountSwitchElement';
import NetworkService from '@services/NetworkService';
import { AccountModel } from '@store/models';

import AccountChoices, { ROW_ITEM_HEIGHT, listPanelEnd } from '../AccountChoices';
import { balanceText } from '../AccountBalance';
import NightPrint, { artworkPlace } from '../NightPrint';
import RollingAmount, { rollFaces } from '../RollingAmount';
import {
    accountPrint, cachedAccountPrint, getAccountPrint, printBackground, printDominant, printVeil,
} from '../printPalette';
import samples from './fixtures/pointSamples.json';
import { printColors } from '../colors';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));
jest.mock('../printPalette', () => ({
    ...jest.requireActual('../printPalette'), cachedAccountPrint: jest.fn(), getAccountPrint: jest.fn(),
}));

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

const uri = `${WebLinks.AvatarURL}/${first.address}_180_50.png`;
const layout = (width: number, height: number) => act(() => {
    tree.root.findAllByType(View)[0].props.onLayout(
        { nativeEvent: { layout: { width, height } } });
});
const background = () => StyleSheet.flatten(tree.root.findAllByType(View)[0].props.style)
    .backgroundColor;

it('finds the colour that covers most of the artwork, the same as the design reference', () => {
    // Point samples of two real hashicons; the design reference gives #EC8EBF and #2CC1DC for them.
    expect(printDominant(samples.pink)).toEqual([0xec, 0x8e, 0xbf]);
    expect(printDominant(samples.cyan)).toEqual([0x2c, 0xc1, 0xdc]);
    expect(accountPrint(samples.pink)).toEqual({ dominant: [0xec, 0x8e, 0xbf], hashicon: true, veil: 0 });
    expect(accountPrint(samples.cyan)).toEqual({ dominant: [0x2c, 0xc1, 0xdc], hashicon: true, veil: 0 });
    // 25% of that colour on white: #FAE3EF and #CAF0F6.
    expect(printBackground(accountPrint(samples.pink))).toBe('rgb(250,227,239)');
    expect(printBackground(accountPrint(samples.cyan))).toBe('rgb(202,240,246)');
    expect(printBackground()).toBe(printColors.background);
    // Clear pixels do not count, and a picture that fills its square is not a hashicon.
    expect(printDominant(new Array(1024).fill(0))).toBeUndefined();
    expect(accountPrint(new Array(1024).fill(0xff336699)))
        .toMatchObject({ dominant: [0x33, 0x66, 0x99], hashicon: false });
    // Of two groups of almost the same size, the one with more colour wins.
    const grey = new Array(500).fill(0xff808080);
    expect(printDominant([...grey, ...new Array(490).fill(0xffe01040)])).toEqual([0xe0, 0x10, 0x40]);
    expect(printDominant([...grey, ...new Array(300).fill(0xffe01040)])).toEqual([0x80, 0x80, 0x80]);
});

it('puts the artwork against the right end at 38% of the card and fades only over the artwork', () => {
    // A picture: a square of the card height or 38% of the width, the larger one.
    expect(artworkPlace(350, 80, false)).toEqual({ side: 133, left: 217, top: -26.5, fade: 133 });
    expect(artworkPlace(200, 100, false)).toEqual({ side: 100, left: 100, top: 0, fade: 100 });
    // A hashicon has clear space around it: the drawn part ends past the card, so it fills the right end.
    const place = artworkPlace(350, 80, true);
    const drawn = Math.max(1.5 * 80, 0.38 * 350 / 0.84);
    expect(place.fade).toBeCloseTo(drawn * 0.84);
    expect(place.fade).toBeGreaterThanOrEqual(0.38 * 350 - 0.001);
    expect(place.side).toBeCloseTo(drawn * 280 / 180);
    // the drawn part starts where the fade starts, and goes 16% past the right end
    expect(place.left + place.side * 50 / 280).toBeCloseTo(350 - place.fade);
    expect(place.left + place.side * 230 / 280).toBeCloseTo(350 + drawn * 0.16);
    expect(place.top + place.side / 2).toBeCloseTo(40);
});

it('samples after load, shows the artwork unchanged and discards late results when switching', async () => {
    let finish!: (value: any) => void;
    jest.mocked(getAccountPrint).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<NightPrint variant="home" address={first.address} />);
    layout(350, 80);
    const image = artwork()[0];
    expect(image.props.source.uri).toBe(uri);
    // Not shown before its colour is known: the neutral print without artwork.
    expect(StyleSheet.flatten(image.props.style).opacity).toBe(0);
    expect(background()).toBe(printColors.background);
    expect(getAccountPrint).not.toHaveBeenCalled();
    const pending = image.props.onLoad();
    expect(getAccountPrint).toHaveBeenCalledWith(uri, expect.any(Function));
    act(() => tree.update(<NightPrint variant="home" address={second.address} />));
    await act(async () => {
        finish({ dominant: [255, 0, 0], hashicon: true });
        await pending;
    });
    expect(artwork()[0].props.source.uri).toContain(second.address);
    expect(background()).toBe(printColors.background);
});

it('paints from the stored colour at once: full colour artwork, one fade in the colour of the print', () => {
    const print = { dominant: [0xec, 0x8e, 0xbf], hashicon: true } as any;
    jest.mocked(cachedAccountPrint).mockReturnValue(print);
    render(<NightPrint variant="detail" address={first.address} />);
    layout(350, 80);
    const [image] = artwork();
    expect(image.props.onLoad).toBeUndefined();
    expect(getAccountPrint).not.toHaveBeenCalled();
    expect(background()).toBe('rgb(250,227,239)');
    const place = artworkPlace(350, 80, true);
    const style = StyleSheet.flatten(image.props.style);
    expect(style).toMatchObject({ width: place.side, height: place.side, left: place.left, top: place.top });
    expect(style.opacity).toBeUndefined();
    expect(style.tintColor).toBeUndefined();
    const fades = tree.root.findAllByType(Image).filter(node => !node.props.source.uri?.includes('_180_50.png'));
    expect(fades).toHaveLength(1);
    // the solid start of the fade picture is to the left of the artwork, the fading part is over the artwork
    expect(StyleSheet.flatten(fades[0].props.style)).toMatchObject(
        { right: 0, top: 0, bottom: 0, width: place.fade * 256 / 240, tintColor: 'rgb(250,227,239)' });
    // no layer for artwork that is light enough; dark artwork has one, over the artwork only
    expect(tree.root.findAllByType(View)).toHaveLength(1);
    jest.mocked(cachedAccountPrint).mockReturnValue({ ...print, veil: 0.35 });
    render(<NightPrint variant="switcher" address={second.address} />);
    layout(350, 80);
    expect(StyleSheet.flatten(tree.root.findAllByType(View)[1].props.style)).toMatchObject(
        { right: 0, width: place.fade, opacity: 0.35, backgroundColor: 'rgb(250,227,239)' });
});

const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

it('gives dark artwork the least layer of the print colour that keeps the black amount readable on it', () => {
    // light or vivid artwork shows at full strength
    expect(printVeil(new Array(1024).fill(0xffffffff), [255, 255, 255], false)).toBe(0);
    expect(printVeil(new Array(1024).fill(0xfff24ec0), [0xf2, 0x4e, 0xc0], false)).toBe(0);
    expect(printVeil(new Array(1024).fill(0), [0, 0, 0], true)).toBe(0);
    expect(printVeil([], [0, 0, 0], true)).toBe(0);
    // dark artwork: black text has 4.5 to 1 on the artwork with the layer, and not without one step less of it
    [[0x2a, 0x1f, 0xc0], [0x33, 0x66, 0x99], [0, 0, 0], [0x51, 0x37, 0x2c]].forEach(([r, g, b]) => {
        const veil = printVeil(new Array(1024).fill(0xff000000 + r * 65536 + g * 256 + b), [r, g, b], false);
        expect(veil).toBeGreaterThan(0);
        expect(veil).toBeLessThanOrEqual(0.8);
        const print = [r, g, b].map(channel => Math.round(255 * 0.75 + channel * 0.25));
        const contrast = (layer: number) =>
            (luminance([r, g, b].map((channel, i) => channel * (1 - layer) + print[i] * layer)) + 0.05) / 0.05;
        expect(contrast(veil)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(veil - 0.05)).toBeLessThan(4.5);
    });
    // only the part behind the text counts: a dark left half of a picture needs no layer
    const leftDark = Array.from({ length: 1024 }, (_, i) => (i % 32 < 14 ? 0xff000000 : 0xffffffff));
    expect(printVeil(leftDark, [128, 128, 128], false)).toBe(0);
});

it('keeps black text readable on every print', () => {
    [[211, 8, 57], [36, 134, 180], [0, 0, 0], [20, 20, 160], [128, 128, 128], [255, 255, 255]].forEach(dominant => {
        const channels = printBackground({ dominant, hashicon: true } as any).match(/\d+/g)!.map(Number);
        // the darkest print is 25% black on white
        expect((luminance(channels) + 0.05) / 0.05).toBeGreaterThan(11);
    });
});

it('shows the native asset balance only on the switcher, cut to a short text, and hides it in discreet mode', () => {
    expect(balanceText(36.140217)).toBe('36.140217');
    expect(balanceText(2500)).toBe('2,500');
    expect(balanceText(1234567.891234)).toBe('1,234,567.8');
    expect(balanceText(123456789.99)).toBe('123,456,789');
    expect(balanceText(0)).toBe('0');
    jest.spyOn(NetworkService, 'getNativeAssetIcons').mockReturnValue({ currency: 'https://icon/c.png' } as any);
    const holders = [{ ...first, balance: 36.140217 }, { ...second, balance: 2500 }] as AccountModel[];
    const details = accountListDetails(holders, []);
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} details={details}
        onSelect={jest.fn()} />);
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(2);
    expect(text()).toContain('36.140217');
    expect(text()).toContain('2,500');
    // Send and signing: no balance.
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} onSelect={jest.fn()} />);
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(0);
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} details={details} discreet
        onSelect={jest.fn()} />);
    expect(text()).not.toContain('36.140217');
    expect(text()).toContain('••••');
});

it('flaps only the places that change, and shows a change at once with Reduce Motion on', async () => {
    expect(rollFaces('1', '7', 0)).toHaveLength(5);
    expect(rollFaces('1', '7', 0)[0]).toBe('1');
    expect(rollFaces('1', '7', 0)[4]).toBe('7');
    expect(rollFaces('5', ',', 2)).toEqual(['5', ',']);
    const style = { fontSize: 14 };
    const columns = () => tree.root.findAllByType(Animated.View).length;
    render(<RollingAmount text="36.14" style={style} lineHeight={18} />);
    expect(columns()).toBe(0);
    act(() => tree.update(<RollingAmount text="36.19" style={style} lineHeight={18} />));
    expect(columns()).toBe(1);
    jest.useFakeTimers();
    act(() => tree.update(<RollingAmount text="136.20" style={style} lineHeight={18} />));
    expect(columns()).toBe(3);
    // a screen reader gets the amount, and after the last place came to rest it is one text again
    expect(tree.root.findAllByType(View)[0].props.accessibilityLabel).toBe('136.20');
    act(() => { jest.advanceTimersByTime(1000); });
    expect(columns()).toBe(0);
    expect(text()).toEqual(['136.20']);
    jest.useRealTimers();
    act(() => tree.unmount());

    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    render(<RollingAmount text="36.14" style={style} lineHeight={18} />);
    await act(async () => { await Promise.resolve(); });
    act(() => tree.update(<RollingAmount text="99.99" style={style} lineHeight={18} />));
    expect(columns()).toBe(0);
    expect(text()).toEqual(['99.99']);
});

it('tells the owner of the list which accounts are in view, half a second after the list comes to rest', () => {
    jest.useFakeTimers();
    const onAccountsInView = jest.fn();
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0}
        details={accountListDetails(accounts, [])} onSelect={jest.fn()} onAccountsInView={onAccountsInView} />);
    const list = tree.root.findByType(FlatList);
    act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: first }] }));
    act(() => { jest.advanceTimersByTime(300); });
    act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: first }, { item: second }] }));
    act(() => { jest.advanceTimersByTime(499); });
    expect(onAccountsInView).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(onAccountsInView).toHaveBeenCalledTimes(1);
    expect(onAccountsInView).toHaveBeenCalledWith([first.address, second.address]);
    jest.useRealTimers();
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

it('lets a list panel go on behind the Android navigation area, with space for the last row above it', () => {
    // gesture navigation: the rows of a short list already end above it
    expect(listPanelEnd(24, true)).toEqual({ panel: { paddingBottom: 0 }, list: 24, fit: 0 });
    // 3 buttons: a short list is 20 higher, so its last row ends above the buttons
    expect(listPanelEnd(48, true)).toEqual({ panel: { paddingBottom: 0 }, list: 48, fit: 20 });
    expect(listPanelEnd(0, true)).toEqual({ panel: { paddingBottom: 0 }, list: 0, fit: 0 });
    // iOS: the panel as it was
    expect(listPanelEnd(34, false)).toEqual({ panel: undefined, list: 0, fit: 0 });
});
