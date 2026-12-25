/**
 * The NFTs on Home (issue 829): a tap on an NFT opens the dialog of the NFT (list and grid), and the
 * buttons for the list and the grid view.
 */
import React from 'react';
import { Animated, FlatList } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { Navigator } from '@common/helpers/navigator';
import { getXAppPalette } from '@common/helpers/xappPalette';
import AccountService from '@services/AccountService';
import BackendService from '@services/BackendService';
import LedgerService from '@services/LedgerService';

import NFTsList from '../NFTsList';
import { GRID_GAP, setNFTViewMode, getNFTViewMode } from '../viewMode';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: {
        create: (styles: any) => styles,
        getImage: (name: string) => `image:${name}`,
        isDarkMode: () => false,
        value: (name: string) => name,
        select: (spec: any) => spec.light,
    },
}));
let mockScreenWidth = 393;
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: {
        paddingSml: 20,
        padding: 30,
        heightPercentageToDP: () => 40,
        screen: {
            get uncorrectedWidth() {
                return mockScreenWidth;
            },
        },
    },
    AppFonts: new Proxy({}, { get: () => ({ size: 14, family: 'f', familyBold: 'fb', familyMono: 'fm' }) }),
}));
jest.mock('@common/constants', () => ({
    AppScreens: { Overlay: { NFTActions: 'overlay.NFTActions' }, Modal: { XAppBrowser: 'XAppBrowser' } },
    AppConfig: { xappIdentifiers: { nftInfo: 'the.nft.viewer' } },
}));
jest.mock('@common/helpers/glassTabBar', () => ({ glassTabScrollPadding: 0 }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn(), showModal: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@common/helpers/images', () => ({ Images: new Proxy({}, { get: (_target, name) => `image:${String(name)}` }) }));
jest.mock('@common/helpers/xappPalette', () => ({ getXAppPalette: jest.fn(() => Promise.resolve(undefined)) }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getNFTDetails: jest.fn() } }));
jest.mock('@services/AccountService', () => ({ __esModule: true, default: { on: jest.fn(), off: jest.fn() } }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getAccountNFTs: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { on: jest.fn(), off: jest.fn() } }));
jest.mock('@components/General', () => {
    const MockReact = jest.requireActual('react');
    return {
        LoadingIndicator: 'LoadingIndicator',
        Icon: 'Icon',
        Avatar: 'Avatar',
        TouchableDebounce: 'TouchableDebounce',
        SearchBar: class extends MockReact.Component {
            blur = jest.fn();

            render() {
                return MockReact.createElement('SearchBar', this.props);
            }
        },
    };
});
jest.mock('@components/Modules/AssetsList/CategoryTabs', () => ({ __esModule: true, default: 'CategoryTabs' }));
jest.mock('@components/Modules/AssetsList/NFTs/ListEmpty', () => ({ ListEmpty: 'ListEmpty' }));
// the row of the list view is not under test here
jest.mock('@components/Modules/AssetsList/NFTs/ListItem', () => ({ ListItem: 'ListItem' }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));

/* Helpers ==================================================================== */
const ACCOUNT = { address: 'ra95XPFduGuMfru7YjcpnHLdtvrbqfLbTn', isValid: () => true };
const id = (n: number) => `${String(n).repeat(8)}${'0'.repeat(48)}${String(n).repeat(8)}`;
const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'];

describe('the NFTs on Home', () => {
    let tree: ReactTestRenderer | undefined;

    const flush = async () => {
        await act(async () => {
            for (let i = 0; i < 20; i++) {
                // eslint-disable-next-line no-await-in-loop
                await Promise.resolve();
            }
        });
    };

    /** The list of an account with `count` NFTs, after the ledger and the details answered. */
    const mount = async (count: number, more: { details?: boolean; blank?: boolean } = {}) => {
        const ids = Array.from({ length: count }, (_, index) => id(index + 1));
        (LedgerService.getAccountNFTs as jest.Mock).mockResolvedValue(ids.map((index) => ({ index })));
        (BackendService.getNFTDetails as jest.Mock).mockImplementation(() =>
            more.details === false
                ? new Promise(() => {})
                : Promise.resolve({
                      tokenData: Object.fromEntries(
                          ids.map((token, index) => [
                              token,
                              {
                                  issuer: 'rIssuer',
                                  name: NAMES[index],
                                  image: more.blank
                                      ? 'https://cdn.example/fit=cover/https://cdn.xaman.app/x/xumm-nft-blank.png'
                                      : `https://example.org/${index}.png`,
                              },
                          ]),
                      ),
                  }),
        );
        act(() => {
            tree = renderer.create(
                <NFTsList account={ACCOUNT as any} discreetMode={false} spendable onChangeCategoryPress={jest.fn()} />,
            );
        });
        // the list asks for the NFTs after the interactions of the screen
        await act(async () => {
            await tree!.root.instance.fetchAccountNFTs();
        });
        await flush();
        return ids;
    };
    const byTestID = (testID: string) =>
        tree!.root.findAll((node) => node.props.testID === testID && typeof node.type === 'string');
    const has = (testID: string) => byTestID(testID).length > 0;
    const list = () => tree!.root.findByType(FlatList);
    const layout = (width: number) =>
        act(() =>
            byTestID('nft-list-container')[0].props.onLayout({ nativeEvent: { layout: { width, height: 600 } } }),
        );
    const press = (testID: string) => act(() => byTestID(testID)[0].props.onPress());
    const tiles = () =>
        tree!.root.findAll(
            (node) => /^nft-tile-open-/.test(node.props.testID ?? '') && typeof node.type === 'string',
        );

    beforeEach(() => {
        jest.clearAllMocks();
        mockScreenWidth = 393;
        setNFTViewMode('list');
        // the pulse of a tile that waits: the animation double of jest has no loop
        jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any);
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.restoreAllMocks();
    });

    describe('the buttons for the view', () => {
        it('show for an account with NFTs; the list is the view at the start', async () => {
            await mount(3);

            expect(has('nft-view-toggle')).toBe(true);
            expect(list().props.testID).toBe('nft-list');
            expect(byTestID('nft-view-list')[0].props.accessibilityState).toEqual({ selected: true, checked: true });
            expect(byTestID('nft-view-grid')[0].props.accessibilityState).toEqual({ selected: false, checked: false });
        });

        it('do not show for an account without an NFT, also not when the grid was chosen before', async () => {
            setNFTViewMode('grid');
            await mount(0);

            expect(has('nft-view-toggle')).toBe(false);
            // the empty state of the list, not an empty grid
            expect(list().props.testID).toBe('nft-list');
        });

        it('have a name and a role for a screen reader', async () => {
            await mount(1);

            expect(byTestID('nft-view-toggle')[0].props.accessibilityRole).toBe('radiogroup');
            const [listButton] = byTestID('nft-view-list');
            const [gridButton] = byTestID('nft-view-grid');
            expect(listButton.props.accessibilityRole).toBe('radio');
            expect(listButton.props.accessibilityLabel).toBe('nft.listView');
            expect(gridButton.props.accessibilityRole).toBe('radio');
            expect(gridButton.props.accessibilityLabel).toBe('nft.gridView');
        });

        it('"Grid" shows the tiles and is the selected button; "List" goes back', async () => {
            await mount(3);

            press('nft-view-grid');
            expect(list().props.testID).toBe('nft-grid');
            expect(tiles()).toHaveLength(3);
            expect(byTestID('nft-view-grid')[0].props.accessibilityState.selected).toBe(true);
            expect(byTestID('nft-view-list')[0].props.accessibilityState.selected).toBe(false);

            press('nft-view-list');
            expect(list().props.testID).toBe('nft-list');
            expect(tiles()).toHaveLength(0);
        });

        it('the choice stays for the next list of the running app', async () => {
            await mount(2);
            press('nft-view-grid');
            expect(getNFTViewMode()).toBe('grid');
            act(() => tree!.unmount());

            // the user went to the tokens and came back
            await mount(2);
            expect(list().props.testID).toBe('nft-grid');
        });
    });

    describe('a tap on an NFT', () => {
        it('in the list: the dialog of that NFT, not the viewer', async () => {
            const ids = await mount(3);

            const row = tree!.root.findAll(
                (node) => node.props.token === ids[1] && typeof node.props.onPress === 'function',
            )[0];
            const nft = { token: ids[1], name: 'Bravo', issuer: 'rIssuer', image: 'https://example.org/1.png' };
            act(() => row.props.onPress(nft));

            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
            expect(Navigator.showOverlay).toHaveBeenCalledWith('overlay.NFTActions', {
                account: ACCOUNT,
                nft: { token: ids[1], name: 'Bravo', issuer: 'rIssuer', image: 'https://example.org/1.png' },
            });
            expect(Navigator.showModal).not.toHaveBeenCalled();
        });

        it('on a tile: the same dialog', async () => {
            const ids = await mount(3);
            press('nft-view-grid');

            press(`nft-tile-open-${ids[2]}`);

            expect(Navigator.showOverlay).toHaveBeenCalledWith('overlay.NFTActions', {
                account: ACCOUNT,
                nft: { token: ids[2], name: 'Charlie', issuer: 'rIssuer', image: 'https://example.org/2.png' },
            });
        });

        it('nothing for an account that is gone', async () => {
            const ids = await mount(1);
            ACCOUNT.isValid = () => false;

            tree!.root.instance.onNFTItemPress({ token: ids[0] });

            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            ACCOUNT.isValid = () => true;
        });
    });

    describe('the grid', () => {
        it.each([
            [320, 2, 135],
            [360, 2, 155],
            [375, 2, 162],
            [392, 2, 171],
            [393, 3, 111],
            [412, 3, 117],
            [430, 3, 123],
        ])('a list of %i wide: %i tiles in a row, each %i wide and high', async (width, columns, size) => {
            await mount(7);
            press('nft-view-grid');
            layout(width);

            expect(list().props.numColumns).toBe(columns);
            const tile = byTestID(`nft-tile-${id(1)}`)[0];
            expect(tile.props.style).toEqual(expect.arrayContaining([{ width: size, height: size }]));
            // a row fits in the list with the padding at the sides
            expect(size * columns + GRID_GAP * (columns - 1) + 2 * 20).toBeLessThanOrEqual(width);
        });

        it('starts with the width of the layout of the app, before the list is measured', async () => {
            mockScreenWidth = 360;
            await mount(7);
            press('nft-view-grid');

            expect(list().props.numColumns).toBe(2);
        });

        it('the tiles of a row that is not full keep their size', async () => {
            const ids = await mount(7);
            press('nft-view-grid');
            layout(393);

            // 7 tiles in rows of 3: the last row has one
            const sizes = ids.map((token) => byTestID(`nft-tile-${token}`)[0].props.style[1]);
            expect(new Set(sizes.map((size) => `${size.width}x${size.height}`)).size).toBe(1);
        });

        it('a row has one height: the place of a row is known without a measurement', async () => {
            await mount(7);
            press('nft-view-grid');
            layout(393);

            const row = 111 + GRID_GAP;
            expect(list().props.getItemLayout(undefined, 0)).toEqual({ length: row, offset: 0, index: 0 });
            expect(list().props.getItemLayout(undefined, 2)).toEqual({ length: row, offset: 2 * row, index: 2 });
        });

        it('a tile is one element for a screen reader: its name, its short id, and that it opens the NFT', async () => {
            const ids = await mount(2);
            press('nft-view-grid');

            const [target] = byTestID(`nft-tile-open-${ids[0]}`);
            const shortId = byTestID('nft-tile-id')[0].props.children;
            expect(target.props.accessibilityRole).toBe('button');
            expect(target.props.accessibilityLabel).toBe(`Alpha, ${shortId}`);
            expect(target.props.accessibilityHint).toBe('nft.tileHint');

            // the picture and the texts are not read apart, on iOS and on Android
            expect(byTestID('nft-tile-image')[0].props.accessible).toBe(false);
            for (const part of ['nft-tile-picture', 'nft-tile-caption']) {
                expect(byTestID(part)[0].props.accessibilityElementsHidden).toBe(true);
                expect(byTestID(part)[0].props.importantForAccessibility).toBe('no-hide-descendants');
            }
        });

        it('two tiles with the same name do not read the same', async () => {
            const ids = await mount(2);
            press('nft-view-grid');

            const labels = ids.map((token) => byTestID(`nft-tile-open-${token}`)[0].props.accessibilityLabel);
            expect(labels[0].split(', ')[1]).not.toBe(labels[1].split(', ')[1]);
        });

        it.each([
            [393, `${'1'.repeat(5)}…${'1'.repeat(5)}`],
            [360, `${'1'.repeat(7)}…${'1'.repeat(7)}`],
        ])('a list of %i wide shows the id as its start and end: %s', async (width, short) => {
            await mount(1);
            press('nft-view-grid');
            layout(width);

            expect(byTestID('nft-tile-id')[0].props.children).toBe(short);
            expect(byTestID('nft-tile-title')[0].props.numberOfLines).toBe(1);
        });

        it('tiles that wait for their details have the size of a loaded tile', async () => {
            await mount(4, { details: false });
            press('nft-view-grid');
            layout(393);

            const placeholders = byTestID('nft-tile-placeholder');
            expect(placeholders).toHaveLength(4);
            expect(placeholders[0].props.style).toMatchObject({ width: 111, height: 111 });
            // a tile without details does not open a dialog
            expect(tiles()).toHaveLength(0);
            // each tile has its pulse, and the pulse ends with the tile
            const loop = (Animated.loop as jest.Mock).mock.results[0].value;
            expect(loop.start).toHaveBeenCalledTimes(4);
            act(() => tree!.unmount());
            tree = undefined;
            expect(loop.stop).toHaveBeenCalledTimes(4);
        });

        it('an NFT without a picture has the blank picture of the theme', async () => {
            (LedgerService.getAccountNFTs as jest.Mock).mockResolvedValue([{ index: id(1) }]);
            (BackendService.getNFTDetails as jest.Mock).mockResolvedValue({ tokenData: {} });
            act(() => {
                tree = renderer.create(
                    <NFTsList
                        account={ACCOUNT as any}
                        discreetMode={false}
                        spendable
                        onChangeCategoryPress={jest.fn()}
                    />,
                );
            });
            await act(async () => {
                await tree!.root.instance.fetchAccountNFTs();
            });
            await flush();
            press('nft-view-grid');

            expect(byTestID('nft-tile-image')[0].props.source).toBe('image:ImageBlankNFT');
            expect(byTestID('nft-tile-title')[0].props.children).toBe('[global.noNameFound]');
        });

        it('the blank picture is whole, above the texts, and the tile keeps its size', async () => {
            await mount(1, { blank: true });
            press('nft-view-grid');
            layout(393);

            const [image] = byTestID('nft-tile-image');
            expect(image.props.source).toBe('image:ImageBlankNFT');
            expect(image.props.resizeMode).toBe('contain');
            const [, place] = image.props.style;
            // a tile of 111 with texts of 44: the picture has 67 of room
            expect(place.width).toBe(place.height);
            expect(place.top + place.height).toBeLessThanOrEqual(67);
            expect(place.left * 2 + place.width).toBe(111);
            expect(byTestID(`nft-tile-${id(1)}`)[0].props.style).toEqual(
                expect.arrayContaining([{ width: 111, height: 111 }]),
            );
        });

        it('the texts start where the soft edge of the picture ends', async () => {
            await mount(1);
            press('nft-view-grid');
            layout(393);
            // the colour of the picture came
            const tile = tree!.root.findAll((node) => node.instance?.onImageLoad)[0];
            (getXAppPalette as jest.Mock).mockResolvedValueOnce({ background: '#102030', foreground: '#ffffff' });
            await act(async () => {
                await tile.instance.onImageLoad();
            });

            const [caption] = byTestID('nft-tile-caption');
            const fade = tree!.root.findAll(
                (node) => node.props.source === 'image:ImageXAppTileScrim' && typeof node.type === 'string',
            )[0];
            const captionPlace = Object.assign({}, ...[].concat(caption.props.style).filter(Boolean));
            const fadePlace = Object.assign({}, ...[].concat(fade.props.style).filter(Boolean));
            expect(captionPlace.top + captionPlace.height).toBe(111);
            // the soft edge ends a little under the texts: no line of the picture between the two
            expect(fadePlace.top + fadePlace.height).toBe(captionPlace.top + 2);
            expect(fadePlace.tintColor).toBe('#102030');
            expect(byTestID('nft-tile-title')[0].props.style).toEqual(
                expect.arrayContaining([{ color: '#ffffff' }]),
            );
        });
    });

    describe('the filter and the refresh are those of the list, in both views', () => {
        it.each(['list', 'grid'])('the filter in the %s view', async (mode) => {
            const ids = await mount(7);
            if (mode === 'grid') press('nft-view-grid');

            const search = tree!.root.findAll((node) => (node.type as any) === 'SearchBar')[0];
            act(() => search.props.onChangeText('Foxtrot'));

            expect(list().props.data.map((item: any) => item.token)).toEqual([ids[5]]);
            // the buttons stay: the account has NFTs
            expect(has('nft-view-toggle')).toBe(true);

            act(() => search.props.onChangeText(''));
            expect(list().props.data).toHaveLength(7);
        });

        it.each(['list', 'grid'])('pull to refresh in the %s view asks the ledger again', async (mode) => {
            await mount(2);
            if (mode === 'grid') press('nft-view-grid');
            (LedgerService.getAccountNFTs as jest.Mock).mockClear();

            await act(async () => {
                list().props.refreshControl.props.onRefresh();
            });
            await flush();

            expect(LedgerService.getAccountNFTs).toHaveBeenCalledTimes(1);
            expect(list().props.testID).toBe(mode === 'grid' ? 'nft-grid' : 'nft-list');
        });
    });

    describe('a transaction of the account', () => {
        const received = async (type: string, accounts = [ACCOUNT.address]) => {
            const [, listener] = (AccountService.on as jest.Mock).mock.calls.find(([name]) => name === 'transaction');
            (LedgerService.getAccountNFTs as jest.Mock).mockClear();
            await act(async () => {
                listener({ TransactionType: type }, accounts);
            });
            await flush();
            return (LedgerService.getAccountNFTs as jest.Mock).mock.calls.length;
        };

        it('a Remit loads the NFTs again: it can move a URIToken to or from the account', async () => {
            await mount(1);

            expect(await received('Remit')).toBe(1);
            expect(await received('URITokenCreateSellOffer')).toBe(1);
            expect(await received('NFTokenAcceptOffer')).toBe(1);
        });

        it('a payment, or a Remit of another account, does not', async () => {
            await mount(1);

            expect(await received('Payment')).toBe(0);
            expect(await received('Remit', ['rOther'])).toBe(0);
        });
    });
});
