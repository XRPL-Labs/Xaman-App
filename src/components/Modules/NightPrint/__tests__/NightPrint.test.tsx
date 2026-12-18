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
import AccountBalance, { balanceText } from '../AccountBalance';
import NightPrint, { artworkPlace, cardInk } from '../NightPrint';
import RollingAmount, { rollFaces } from '../RollingAmount';
import {
    accountPrint, cachedAccountPrint, getAccountPrint, printBackground, printDominant,
    inkOn,
} from '../printPalette';
import samples from './fixtures/pointSamples.json';
import shadePicture from '../shade.json';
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
    expect(accountPrint(samples.pink)).toMatchObject({ dominant: [0xec, 0x8e, 0xbf], hashicon: true });
    expect(accountPrint(samples.cyan)).toMatchObject({ dominant: [0x2c, 0xc1, 0xdc], hashicon: true });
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
    // the artwork has no layer over it other than the fade: it shows at full strength
    expect(tree.root.findAllByType(View)).toHaveLength(1);
});

const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

it('keeps every card as light as the cards of the design, with the colour of its artwork', () => {
    const channels = (dominant: number[]) =>
        printBackground({ dominant, hashicon: true } as any).match(/\d+/g)!.map(Number);
    // the two reference accounts: 25% of the dominant colour on white
    expect(channels([0xec, 0x8e, 0xbf])).toEqual([0xfa, 0xe3, 0xef]);
    expect(channels([0x2c, 0xc1, 0xdc])).toEqual([0xca, 0xf0, 0xf6]);
    // a light dominant colour: the same rule
    expect(channels([196, 185, 171])).toEqual([240, 238, 234]);
    // a dark or very strong dominant colour: less of it, as light as the reference cards, the same hue
    [[247, 43, 97], [191, 7, 27], [3, 2, 5], [42, 31, 192], [20, 90, 20], [81, 55, 44]].forEach((dominant) => {
        const card = channels(dominant);
        expect(luminance(card)).toBeGreaterThanOrEqual(0.8);
        expect(luminance(card)).toBeLessThan(0.83);
        // not white: a card of colourful artwork keeps that colour (dark artwork with little colour gives grey)
        const order = (rgb: number[]) => [0, 1, 2].sort((x, y) => rgb[x] - rgb[y] || x - y).join('');
        if (Math.max(...dominant) - Math.min(...dominant) > 60) {
            expect(Math.max(...card) - Math.min(...card)).toBeGreaterThan(8);
            expect(order(card)).toBe(order(dominant));
        }
    });
});

it('finds the colour for parts of the card: black or white, with a dark shade only from light to dark', () => {
    const dark = { print: accountPrint(new Array(1024).fill(0xff05060a))!, width: 350, height: 80 };
    const light = { print: accountPrint(new Array(1024).fill(0xfff4d9a0))!, width: 350, height: 80 };
    const at = (left: number) => ({ left, top: 48, width: 11, height: 22 });
    const black = { light: false, shade: 0 };
    // a picture is a square of 133 at the right end, under a fade that starts solid and ends clear
    expect(cardInk(dark, [at(330)])).toEqual({ light: true, shade: 0 });
    expect(cardInk(dark, [at(300), at(330)])).toEqual({ light: true, shade: 0 });
    expect(cardInk(dark, [at(225)])).toEqual(black);
    // left of the artwork: the plain light card
    expect(cardInk(dark, [at(100)])).toEqual(black);
    expect(cardInk(light, [at(225), at(330)])).toEqual(black);
    // from the light start of the fade to the dark artwork: white, on a dark shade
    const mixed = cardInk(dark, [at(225), at(330)]);
    expect(mixed.light).toBe(true);
    expect(cardInk(dark, [at(330), at(225)])).toEqual(mixed);
    // the shade is only as strong as the lightest part needs: subtle, never more than half
    expect(mixed.shade).toBeGreaterThanOrEqual(0.15);
    expect(mixed.shade).toBeLessThanOrEqual(0.5);
    expect(inkOn([0.02, 0.47]).shade).toBeCloseTo(0.25, 1);
    expect(inkOn([0.02, 0.8]).shade).toBeGreaterThan(inkOn([0.02, 0.47]).shade);
    expect(inkOn([0.02, 0.31]).shade).toBe(0.15);
    expect(inkOn([0, 1]).shade).toBeLessThanOrEqual(0.5);
    // the clear space around a hashicon is the card colour, not black
    expect(cardInk({ ...dark, print: { ...dark.print, hashicon: true, sample: new Array(1024).fill(0) } },
        [at(330)])).toEqual(black);
    // no sample, no size: black
    expect(cardInk(undefined, [at(330)])).toEqual(black);
    expect(cardInk({ ...dark, print: { dominant: [5, 6, 10], hashicon: false } }, [at(330)])).toEqual(black);
});

it('gives the whole amount and the asset icon one colour, black or white, by the colours behind them', () => {
    jest.spyOn(NetworkService, 'getNativeAssetIcons').mockReturnValue({ currency: 'https://icon/c.png' } as any);
    const inset = { right: 14, bottom: 10 };
    const amount = () => {
        const node = tree.root.findAllByType(Text)[0];
        const { color, textShadowColor } = StyleSheet.flatten(node.props.style);
        return { text: node.props.children, color, textShadowColor };
    };
    const iconTint = () => StyleSheet.flatten(tree.root.findByType(TokenIcon).props.style).tintColor;
    const measure = (width: number) => act(() => {
        tree.root.findAllByType(View)[0].props.onLayout({ nativeEvent: { layout: { width, height: 22 } } });
    });
    const plain = { color: printColors.title, textShadowColor: undefined };
    const dark = { print: accountPrint(new Array(1024).fill(0xff05060a))!, width: 350, height: 80 };
    const light = { print: accountPrint(new Array(1024).fill(0xfff4d9a0))!, width: 350, height: 80 };
    const onShade = jest.fn();

    // without the print of the card: black
    render(<AccountBalance value={36.140217} />);
    expect(amount()).toEqual({ text: '36.140217', ...plain });
    expect(iconTint()).toBe(printColors.title);

    // light artwork: black, no shade
    render(<AccountBalance value={36.140217} shown={light} inset={inset} onShade={onShade} />);
    measure(118);
    expect(amount()).toEqual({ text: '36.140217', ...plain });
    expect(onShade.mock.calls.every(([shade]) => shade === undefined)).toBe(true);

    // a short amount is on the dark part only: white, a white icon, no shade
    render(<AccountBalance value={0} shown={dark} inset={inset} onShade={onShade} />);
    expect(amount()).toEqual({ text: '0', ...plain });
    measure(30);
    expect(amount()).toEqual({ text: '0', ...plain, color: printColors.light });
    expect(iconTint()).toBe(printColors.light);
    expect(onShade.mock.calls.every(([shade]) => shade === undefined)).toBe(true);

    // a long amount on dark artwork starts on the light part: all of it white with a white icon, and the card
    // gets a dark shade that has its full strength from the icon to the end of the card
    render(<AccountBalance value={36.140217} shown={dark} inset={inset} onShade={onShade} />);
    measure(118);
    expect(amount()).toEqual({ text: '36.140217', ...plain, color: printColors.light });
    expect(iconTint()).toBe(printColors.light);
    expect(onShade).toHaveBeenLastCalledWith({ width: (118 + 14) / 0.4, strength: expect.any(Number) });

    // the artwork behind it gets light: the shade goes away and the amount is black again
    act(() => tree.update(<AccountBalance value={36.140217} shown={light} inset={inset} onShade={onShade} />));
    expect(onShade).toHaveBeenLastCalledWith(undefined);
    expect(amount()).toEqual({ text: '36.140217', ...plain });

    // as on a phone: the amount is measured one time, at the start, and the print of the card arrives later
    onShade.mockClear();
    render(<AccountBalance value={36.140217} inset={inset} onShade={onShade} />);
    measure(118);
    expect(amount()).toEqual({ text: '36.140217', ...plain });
    act(() => tree.update(<AccountBalance value={36.140217} shown={dark} inset={inset} onShade={onShade} />));
    expect(amount()).toEqual({ text: '36.140217', ...plain, color: printColors.light });
    expect(onShade).toHaveBeenLastCalledWith({ width: (118 + 14) / 0.4, strength: expect.any(Number) });

    // discreet mode: the dots get the same care
    render(<AccountBalance value={0} discreet shown={dark} inset={inset} />);
    measure(63);
    expect(amount()).toMatchObject({ text: '••••', color: printColors.light });
});

it('puts the dark shade at the right end of the card, over the artwork and its fade, only when asked', () => {
    jest.mocked(cachedAccountPrint).mockReturnValue(accountPrint(new Array(1024).fill(0xff05060a))!);
    const shades = () => tree.root.findAllByType(Image).filter(node => node.props.source === shadePicture);
    render(<NightPrint address={first.address} variant="switcher" />);
    layout(350, 80);
    expect(shades()).toHaveLength(0);
    const shade = { width: 220, strength: 0.3 };
    act(() => tree.update(<NightPrint address={first.address} variant="switcher" shade={shade} />));
    expect(shades()).toHaveLength(1);
    expect(StyleSheet.flatten(shades()[0].props.style)).toMatchObject({
        position: 'absolute', right: 0, width: 220, opacity: 0.3,
    });
    const pictures = tree.root.findAllByType(Image);
    expect(pictures.indexOf(shades()[0])).toBe(pictures.length - 1);
    act(() => tree.update(<NightPrint address={first.address} variant="switcher" />));
    expect(shades()).toHaveLength(0);
});

it('makes the ring of a row white on dark artwork, and tells the row the print and the card size', () => {
    jest.spyOn(NetworkService, 'getNativeAssetIcons').mockReturnValue({ currency: 'https://icon/c.png' } as any);
    const print = accountPrint(new Array(1024).fill(0xff05060a))!;
    jest.mocked(cachedAccountPrint).mockReturnValue(print);
    const holders = [{ ...first, balance: 1 }, { ...second, balance: 2 }] as AccountModel[];
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0}
        details={accountListDetails(holders, [])} onSelect={jest.fn()} />);
    const rings = () => tree.root.findAllByType(TouchableDebounce)
        .map(row => StyleSheet.flatten(row.findAllByType(View)
            .find(view => StyleSheet.flatten(view.props.style)?.borderWidth === 3)!.props.style));
    expect(rings()[1].borderColor).toBe(printColors.ring);
    // each card tells its size: the ring of the row that is not selected is on dark artwork
    act(() => {
        const cards = tree.root.findAllByType(View)
            .filter(view => view.props.pointerEvents === 'none' && typeof view.props.onLayout === 'function');
        expect(cards).toHaveLength(2);
        cards.forEach(card => card.props.onLayout(
            { nativeEvent: { layout: { width: 350, height: ROW_ITEM_HEIGHT } } }));
    });
    expect(rings()[1].borderColor).toBe('#ffffff');
    // the selected row keeps its white mark with the blue check
    expect(rings()[0]).toMatchObject(
        { backgroundColor: printColors.selected, borderColor: printColors.selected });
});

it('keeps black text readable on every print', () => {
    [[211, 8, 57], [36, 134, 180], [0, 0, 0], [20, 20, 160], [128, 128, 128], [255, 255, 255]].forEach(dominant => {
        const channels = printBackground({ dominant, hashicon: true } as any).match(/\d+/g)!.map(Number);
        // black text on the card itself
        expect((luminance(channels) + 0.05) / 0.05).toBeGreaterThan(16);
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
