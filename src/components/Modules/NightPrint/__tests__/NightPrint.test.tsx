import React from 'react';
import { AccessibilityInfo, Animated, Appearance, FlatList, Image, StyleSheet, Text, View } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { WebLinks } from '@common/constants/endpoints';
import { accountListDetails } from '@common/helpers/accountListDetails';
import { Navigator } from '@common/helpers/navigator';
import { Icon, TouchableDebounce } from '@components/General';
import { TokenIcon } from '@components/Modules/TokenElement';
import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import AccountSwitchElement from '@components/Modules/AccountSwitchElement/AccountSwitchElement';
import NetworkService from '@services/NetworkService';
import StyleService from '@services/StyleService';
import { AccountModel } from '@store/models';

import AccountChoices, { ROW_ITEM_HEIGHT, listPanelEnd } from '../AccountChoices';
import AccountBalance, { balanceText } from '../AccountBalance';
import NightPrint, { artworkPlace } from '../NightPrint';
import RollingAmount, { rollFaces } from '../RollingAmount';
import {
    accountPrint, cachedAccountPrint, getAccountPrint, printBackground, printDominant, printPixelAt, themedPrint,
} from '../printPalette';
import samples from './fixtures/pointSamples.json';
import shadePicture from '../shade.json';
import fade from '../gradient.json';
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

beforeEach(() => {
    jest.mocked(getAccountPrint).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
    act(() => tree?.unmount());
    StyleService.setTheme('light');
    jest.restoreAllMocks();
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
    // The Fresh tints of the two reference icons.
    expect(printBackground(accountPrint(samples.pink))).toBe('rgb(252,207,230)');
    expect(printBackground(accountPrint(samples.cyan))).toBe('rgb(172,238,250)');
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
    const photo = accountPrint(new Array(1024).fill(0xff174cdf))!;
    expect(artworkPlace(350, 80, photo, 'switcher')).toEqual({ side: 133, left: 217, top: -34.5, fade: 133 });
    const settings = artworkPlace(200, 100, photo, 'settings');
    expect(settings.top + settings.side).toBe(100);
    // A hashicon has clear space around it: the drawn part ends past the card, so it fills the right end.
    const place = artworkPlace(350, 80, accountPrint(samples.pink)!, 'detail');
    const drawn = Math.max(1.5 * 80, 0.38 * 350 / 0.84);
    expect(place.fade).toBeCloseTo(drawn * 0.84);
    expect(place.fade).toBeGreaterThanOrEqual(0.38 * 350 - 0.001);
    expect(place.side).toBeCloseTo(drawn * 280 / 180);
    // the drawn part starts where the fade starts, and goes 16% past the right end
    expect(place.left + place.side * 50 / 280).toBeCloseTo(350 - place.fade);
    expect(place.left + place.side * 230 / 280).toBeCloseTo(350 + drawn * 0.16);
    expect(place.top + place.side / 2).toBeCloseTo(40);
});

it('joins the sample on mount and ignores a late result for another account', async () => {
    let finish!: (value: any) => void;
    jest.mocked(getAccountPrint).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<NightPrint variant="home" address={first.address} />);
    layout(350, 80);
    expect(artwork()).toHaveLength(0);
    expect(background()).toBe(printColors.background);
    expect(getAccountPrint).toHaveBeenCalledWith(uri, expect.any(Function));
    act(() => tree.update(<NightPrint variant="home" address={second.address} />));
    expect(jest.mocked(getAccountPrint).mock.calls[0][1]!()).toBe(false);
    await act(async () => { finish(accountPrint(samples.pink)); });
    expect(artwork()).toHaveLength(0);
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
    expect(background()).toBe('rgb(252,207,230)');
    const place = artworkPlace(350, 80, accountPrint(samples.pink)!, 'detail');
    const style = StyleSheet.flatten(image.props.style);
    expect(style).toMatchObject({ width: place.side, height: place.side, left: place.left, top: place.top });
    expect(style.opacity).toBeUndefined();
    expect(style.tintColor).toBeUndefined();
    const fades = tree.root.findAllByType(Image).filter(node => !node.props.source.uri?.includes('_180_50.png'));
    expect(fades).toHaveLength(1);
    // the solid start of the fade picture is to the left of the artwork, the fading part is over the artwork
    expect(StyleSheet.flatten(fades[0].props.style)).toMatchObject(
        { right: 0, top: 0, bottom: 0, width: place.fade * 256 / 240, tintColor: 'rgb(252,207,230)' });
    // the artwork has no layer over it other than the fade: it shows at full strength
    expect(tree.root.findAllByType(View)).toHaveLength(1);
});

const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

it('retains a visible light tint, even if the image is white, grey or absent', () => {
    const channels = (dominant: number[]) =>
        printBackground({ dominant, hashicon: true } as any).match(/\d+/g)!.map(Number);
    [[247, 43, 97], [191, 7, 27], [3, 2, 5], [42, 31, 192], [20, 90, 20], [255, 255, 255]].forEach(dominant => {
        const card = channels(dominant);
        expect(luminance(card)).toBeGreaterThanOrEqual(0.665);
        expect(Math.max(...card) - Math.min(...card)).toBeGreaterThan(10);
    });
    expect(printBackground(accountPrint(new Array(1024).fill(0xffffffff)))).toBe(printColors.background);
});

it('composites the actual left-only fade before judging the contrast', () => {
    const photo = accountPrint(new Array(1024).fill(0xff05060a))!;
    const place = artworkPlace(350, 80, photo, 'switcher');
    expect(printPixelAt(photo, 350, place, 100, 40)).toEqual(photo.background);
    expect(printPixelAt(photo, 350, place, place.left, 40)).toEqual(photo.background);
    expect(printPixelAt(photo, 350, place, 349.99, 40)[0]).toBeCloseTo(5, 1);
    expect(printPixelAt({ ...photo, sample: new Array(1024).fill(0) }, 350, place, 330, 40)).toEqual(photo.background);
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
    const plain = { color: printColors.amount, textShadowColor: undefined };
    const place = artworkPlace(350, 80, accountPrint(new Array(1024).fill(0xff05060a))!, 'switcher');
    const dark = { place, print: accountPrint(new Array(1024).fill(0xff05060a))!, width: 350, height: 80 };
    const light = { place, print: accountPrint(new Array(1024).fill(0xfff4d9a0))!, width: 350, height: 80 };
    const onShade = jest.fn();

    // without the print of the card: black
    render(<AccountBalance value={36.140217} />);
    expect(amount()).toEqual({ text: '36', ...plain });
    expect(iconTint()).toBe(printColors.amount);

    // light artwork: black, no shade
    render(<AccountBalance value={36.140217} shown={light} inset={inset} onShade={onShade} />);
    measure(118);
    expect(amount()).toEqual({ text: '36', ...plain });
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
    expect(amount()).toEqual({ text: '36', ...plain, color: printColors.light });
    expect(iconTint()).toBe(printColors.light);
    expect(onShade).toHaveBeenLastCalledWith({ width: expect.any(Number), strength: expect.any(Number) });

    // the artwork behind it gets light: the shade goes away and the amount is black again
    act(() => tree.update(<AccountBalance value={36.140217} shown={light} inset={inset} onShade={onShade} />));
    expect(onShade).toHaveBeenLastCalledWith(undefined);
    expect(amount()).toEqual({ text: '36', ...plain });

    // as on a phone: the amount is measured one time, at the start, and the print of the card arrives later
    onShade.mockClear();
    render(<AccountBalance value={36.140217} inset={inset} onShade={onShade} />);
    measure(118);
    expect(amount()).toEqual({ text: '36', ...plain });
    act(() => tree.update(<AccountBalance value={36.140217} shown={dark} inset={inset} onShade={onShade} />));
    expect(amount()).toEqual({ text: '36', ...plain, color: printColors.light });
    expect(onShade).toHaveBeenLastCalledWith({ width: expect.any(Number), strength: expect.any(Number) });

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
    const shade = { width: 220, strength: 0.55 };
    act(() => tree.update(<NightPrint address={first.address} variant="switcher" shade={shade} />));
    expect(shades()).toHaveLength(1);
    expect(StyleSheet.flatten(shades()[0].props.style)).toMatchObject(
        { position: 'absolute', right: 0, width: 220, opacity: 0.55 });
    const pictures = tree.root.findAllByType(Image);
    expect(pictures.indexOf(shades()[0])).toBe(pictures.length - 1);
    act(() => tree.update(<NightPrint address={first.address} variant="switcher" />));
    expect(shades()).toHaveLength(0);
});

it('keeps selected and unselected marks legible over mixed artwork, even before layout', () => {
    render(<AccountChoices accounts={accounts} selected={first} paddingBottom={0}
        details={accountListDetails(accounts, [])} onSelect={jest.fn()} />);
    const rows = tree.root.findAllByType(TouchableDebounce);
    const styles = (index: number) => rows[index].findAllByType(View).map(v => StyleSheet.flatten(v.props.style));
    expect(styles(0)).toContainEqual(expect.objectContaining({
        backgroundColor: printColors.selected, borderColor: printColors.light,
    }));
    expect(styles(1)).toContainEqual(expect.objectContaining({ borderColor: printColors.ring }));
    expect(styles(1)).toContainEqual(expect.objectContaining({ borderColor: printColors.light }));
});

it('keeps dark text readable on every light print', () => {
    [[211, 8, 57], [36, 134, 180], [0, 0, 0], [20, 20, 160], [128, 128, 128], [255, 255, 255]].forEach(dominant => {
        const channels = printBackground({ dominant, hashicon: true } as any).match(/\d+/g)!.map(Number);
        expect((luminance(channels) + 0.05) / (luminance([9, 14, 27]) + 0.05)).toBeGreaterThan(12);
    });
});

it.each(['dark', 'moonlight', 'royal'] as const)(
    'follows the OS into %s and back on the same mounted card, including a late avatar', async theme => {
        const os = jest.spyOn(Appearance, 'getColorScheme');
        const settings = { initialized: true, theme, themeAutoSwitch: true } as any;
        const source = accountPrint(samples.cyan)!;
        const onPrint = jest.fn();
        const card = () => <NightPrint address={first.address} variant="home" onPrint={onPrint} />;
        let finish!: (value: typeof source) => void;
        jest.mocked(getAccountPrint).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        const follow = async (scheme: 'light' | 'dark') => {
            os.mockReturnValue(scheme);
            await StyleService.initialize(settings);
            // Navigator updates the screen props without remounting its account card.
            act(() => tree.update(card()));
        };
        const fadeColor = () => StyleSheet.flatten(tree.root.findAllByType(Image)
            .find(node => node.props.source.uri === fade.uri)!.props.style).tintColor;
        render(card());
        layout(353, 56);
        const initial = background();
        await follow('dark');
        expect(background()).not.toBe(initial);
        await act(async () => { finish(source); });
        const dark = onPrint.mock.calls.at(-1)![0];
        expect(dark.print).toBe(themedPrint(source, theme));
        expect(dark.print.sample).toBe(source.sample);
        expect(luminance(dark.print.background)).toBeLessThan(0.1);
        expect(background()).toBe(printBackground(dark.print));
        expect(fadeColor()).toBe(background());
        await follow('light');
        expect(onPrint.mock.calls.at(-1)![0].print).toBe(source);
        expect(onPrint.mock.calls.at(-1)![0].place).toBe(dark.place);
        expect(background()).toBe(printBackground(source));
        expect(fadeColor()).toBe(background());
        await follow('dark');
        expect(onPrint.mock.calls.at(-1)![0].print).toBe(dark.print);
        expect(getAccountPrint).toHaveBeenCalledTimes(1);
        expect(cachedAccountPrint).toHaveBeenCalledTimes(1);
        const decoration = tree.root.findAllByType(View)[0];
        expect(decoration.props).toMatchObject({
            pointerEvents: 'none', accessible: false, accessibilityElementsHidden: true,
            importantForAccessibility: 'no-hide-descendants',
        });
    },
);

it('shows the native asset balance only on the switcher, as a whole number, and hides it in discreet mode', () => {
    // always a whole number: 1 or more goes down, without a mark; below 1 shows as "~1", not as 0
    expect(balanceText(36.140217)).toBe('36');
    expect(balanceText(316.872695)).toBe('316');
    expect(balanceText(1)).toBe('1');
    expect(balanceText(1.999999)).toBe('1');
    expect(balanceText(0.999999)).toBe('~1');
    expect(balanceText(0.000001)).toBe('~1');
    expect(balanceText(2500)).toBe('2,500');
    expect(balanceText(1234567.891234)).toBe('1,234,567');
    expect(balanceText(123456789.99)).toBe('123,456,789');
    expect(balanceText(98765432109)).toBe('98,765,432,109');
    expect(balanceText(0)).toBe('0');
    jest.spyOn(NetworkService, 'getNativeAssetIcons').mockReturnValue({ currency: 'https://icon/c.png' } as any);
    const holders = [{ ...first, balance: 36.140217 }, { ...second, balance: 2500 }] as AccountModel[];
    const details = accountListDetails(holders, []);
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} details={details}
        onSelect={jest.fn()} />);
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(2);
    expect(text()).toContain('36');
    expect(text()).toContain('2,500');
    // Send and signing: no balance.
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} onSelect={jest.fn()} />);
    expect(tree.root.findAllByType(TokenIcon)).toHaveLength(0);
    render(<AccountChoices accounts={holders} selected={holders[0]} paddingBottom={0} details={details} discreet
        onSelect={jest.fn()} />);
    expect(text()).not.toContain('36');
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
