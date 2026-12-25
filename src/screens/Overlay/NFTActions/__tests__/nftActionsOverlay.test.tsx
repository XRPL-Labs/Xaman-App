/**
 * The dialog of one NFT (issue 829): the picture, the name, the id, the open sell offer, and the actions.
 * An action that the account can not do is there, disabled, with the reason.
 */
import { Navigator } from '@common/helpers/navigator';
import { Clipboard } from '@common/helpers/clipboard';
import { Toast } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
import { AccountRepository } from '@store/repositories';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';

import NFTActionsOverlay from '../NFTActionsOverlay';

// an animation ends when the test says so
const mockAnimations: (() => void)[] = [];
const mockBack: { handler?: () => boolean; removed: number } = { removed: 0 };
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    ScrollView: 'ScrollView',
    BackHandler: {
        addEventListener: (_name: string, handler: () => boolean) => {
            mockBack.handler = handler;
            return {
                remove: () => {
                    mockBack.removed += 1;
                },
            };
        },
    },
    Animated: {
        View: 'AnimatedView',
        Value: class {
            value: number;

            constructor(value: number) {
                this.value = value;
            }

            setValue(value: number) {
                this.value = value;
            }

            interpolate() {
                return 'value';
            }
        },
        timing: () => ({}),
        parallel: () => ({
            start: (done?: () => void) => {
                if (done) mockAnimations.push(done);
            },
        }),
    },
}));
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen', overFullScreen: 'overFullScreen' },
    OptionsModalTransitionStyle: { coverVertical: 'coverVertical' },
}));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({ AnimatedAndroidPaneCard: 'PaneCard' }));
jest.mock('@components/General', () => ({
    Button: 'Button',
    Icon: 'Icon',
    InfoMessage: 'InfoMessage',
    RaisedButton: 'RaisedButton',
    TouchableDebounce: 'TouchableDebounce',
}));
jest.mock('@store/repositories', () => ({ AccountRepository: { isSignable: jest.fn(() => true) } }));
jest.mock('@common/libs/payload', () => ({
    Payload: { build: jest.fn((json) => ({ payloadOf: json })) },
    XAppOrigin: { XUMM: 'XUMM' },
}));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showModal: jest.fn(),
        dismissOverlay: jest.fn(() => Promise.resolve()),
        push: jest.fn(),
    },
}));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@common/helpers/sideSafeArea', () => ({
    SideSafeAreaFill: 'SideSafeAreaFill', OverlayEndFill: 'OverlayEndFill',
}));
jest.mock('@common/constants', () => ({
    AppScreens: {
        Overlay: { NFTActions: 'overlay.NFTActions' },
        Modal: { ReviewTransaction: 'ReviewTransaction', XAppBrowser: 'XAppBrowser' },
        Transaction: { NFTAction: 'NFTAction' },
    },
    AppConfig: { xappIdentifiers: { nftInfo: 'the.nft.viewer' } },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: { getAccountNFTSellOffers: jest.fn(), getAccountInfo: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getNetwork: jest.fn(), isConnected: jest.fn(), getNativeAsset: jest.fn() },
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, isDarkMode: () => false, getImage: (name: string) => `image:${name}` },
}));
jest.mock('@locale', () => ({
    __esModule: true,
    default: {
        t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key),
        formatNumber: (value: any) => String(value),
    },
}));
jest.mock('../styles', () => ({
    __esModule: true,
    default: { image: 'image', imageContainer: 'imageContainer', imageBlank: 'imageBlank' },
    IMAGE_SIZE: 200,
    CARD_MAX_HEIGHT: 600,
    CONTENT_PADDING: 35,
}));

/* Helpers ==================================================================== */
const ACCOUNT = 'ra95XPFduGuMfru7YjcpnHLdtvrbqfLbTn';
const RECIPIENT = 'rNYwAV2gxJ8ReVqLaLPHDJRZzdwpbahLqM';
const ISSUER = 'rnacgScqhJ1khxyahT1KdDeAU7ZKVoD11G';
const NOT_TRANSFERABLE = '000000002CF05DFC6363FAF90911CA4452F11D48F33391CEAE19756E000628D3';
const TRANSFERABLE = '000800002CF05DFC6363FAF90911CA4452F11D48F33391CEC4FF466F000628D4';
const URITOKEN = '39C3338F44DC3540171C48ADC38348F2324D1523F33E8948D682F3ECD51A54DF';

const findAll = (node: any, match: (found: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const byTestID = (tree: any, testID: string) => findAll(tree, (node) => node.props?.testID === testID)[0];
const texts = (node: any): string =>
    findAll(node, (found) => found.type === 'Text')
        .map((found) => [].concat(found.props.children).join(''))
        .join(' | ');
const flush = async () => {
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};
const endAnimations = async () => {
    while (mockAnimations.length) {
        mockAnimations.shift()!();
        // eslint-disable-next-line no-await-in-loop
        await flush();
    }
};

type Setup = {
    xahau?: boolean;
    id?: string;
    name?: string;
    image?: string;
    signable?: boolean;
    balance?: number;
    connected?: boolean;
    offers?: any[] | undefined;
    issuerInfo?: any;
};

/** The dialog as it is after its first look at the ledger. */
const open = async (setup: Setup = {}) => {
    const xahau = !!setup.xahau;
    (NetworkService.getNetwork as jest.Mock).mockReturnValue({ isFeatureEnabled: () => xahau });
    (NetworkService.isConnected as jest.Mock).mockReturnValue(setup.connected ?? true);
    (NetworkService.getNativeAsset as jest.Mock).mockReturnValue(xahau ? 'XAH' : 'XRP');
    (AccountRepository.isSignable as jest.Mock).mockReturnValue(setup.signable ?? true);
    (LedgerService.getAccountNFTSellOffers as jest.Mock).mockResolvedValue('offers' in setup ? setup.offers : []);
    (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(setup.issuerInfo);

    const account = { address: ACCOUNT, balance: setup.balance ?? 100 };
    const nft = {
        token: setup.id ?? (xahau ? URITOKEN : TRANSFERABLE),
        name: 'name' in setup ? setup.name : 'Proof NFT',
        image: 'image' in setup ? setup.image : 'https://example.org/nft.png',
        issuer: ISSUER,
    };
    const overlay: any = new NFTActionsOverlay({ account, nft } as any);
    overlay.setState = (change: any) => {
        overlay.state = { ...overlay.state, ...change };
    };
    overlay.componentDidMount();
    await flush();
    mockAnimations.length = 0;

    return { overlay, account, nft, tree: () => overlay.render() };
};

beforeEach(() => {
    mockAnimations.length = 0;
    mockBack.handler = undefined;
    mockBack.removed = 0;
    jest.clearAllMocks();
});

/* Tests ==================================================================== */
describe('what the dialog shows', () => {
    it('the picture, the name, the whole id and the three actions', async () => {
        const { tree } = await open();

        expect(byTestID(tree(), 'nft-actions-image').props.source).toEqual({ uri: 'https://example.org/nft.png' });
        const name = byTestID(tree(), 'nft-actions-name');
        expect(name.props.children).toBe('Proof NFT');
        // a long name has two lines, not more
        expect(name.props.numberOfLines).toBe(2);
        expect(texts(byTestID(tree(), 'nft-actions-id'))).toBe(TRANSFERABLE);

        expect(byTestID(tree(), 'nft-viewer-button').props.label).toBe('nft.openViewer');
        expect(byTestID(tree(), 'nft-send-button').props.label).toBe('nft.sendFree');
        expect(byTestID(tree(), 'nft-sell-button').props.label).toBe('nft.sellOffer');
    });

    it('the same labels for the actions on a URIToken network', async () => {
        const { tree } = await open({ xahau: true });

        expect(byTestID(tree(), 'nft-send-button').props.label).toBe('nft.sendFree');
        expect(byTestID(tree(), 'nft-sell-button').props.label).toBe('nft.sellOffer');
    });

    it('the blank NFT picture without a picture, and for a picture that does not load', async () => {
        const without = await open({ image: '' });
        expect(byTestID(without.tree(), 'nft-actions-image').props.source).toBe('image:ImageBlankNFT');

        // a URIToken without a picture comes with the light blank picture of the details service
        const service = await open({ image: 'https://cdn.example/fit=cover/https://cdn.xaman.app/x/xumm-nft-blank.png' });
        expect(byTestID(service.tree(), 'nft-actions-image').props.source).toBe('image:ImageBlankNFT');

        const broken = await open();
        byTestID(broken.tree(), 'nft-actions-image').props.onError();
        expect(byTestID(broken.tree(), 'nft-actions-image').props.source).toBe('image:ImageBlankNFT');
    });

    it('the picture has its full size when there is room for it', async () => {
        const { overlay, tree } = await open();
        const sideOf = () => byTestID(tree(), 'nft-actions-image-box').props.style[1];

        // not measured yet
        expect(sideOf()).toEqual({ width: 200, height: 200 });

        byTestID(tree(), 'nft-actions-rest').props.onLayout({ nativeEvent: { layout: { height: 250 } } });
        findAll(tree(), (node) => node.props?.onLayout === overlay.onHeaderLayout)[0].props.onLayout({
            nativeEvent: { layout: { height: 75 } },
        });

        // 600 for the card, 75 for its header, 250 + 35 for the rest: 240 are free
        expect(sideOf()).toEqual({ width: 200, height: 200 });
    });

    it('on a low window the picture gives its room to the lines and buttons under it', async () => {
        const { overlay, tree } = await open({ xahau: true, offers: [{ amount: '5000000' }] });
        const layout = (rest: number) => {
            byTestID(tree(), 'nft-actions-rest').props.onLayout({ nativeEvent: { layout: { height: rest } } });
            findAll(tree(), (node) => node.props?.onLayout === overlay.onHeaderLayout)[0].props.onLayout({
                nativeEvent: { layout: { height: 75 } },
            });
        };

        // 600 - 75 - (340 + 35) = 150
        layout(340);
        expect(byTestID(tree(), 'nft-actions-image-box').props.style[1]).toEqual({ width: 150, height: 150 });
        expect(byTestID(tree(), 'nft-actions-image').props.style[1]).toEqual({ width: 150, height: 150 });

        // no room at all: the least size, the content scrolls
        layout(480);
        expect(byTestID(tree(), 'nft-actions-image-box').props.style[1]).toEqual({ width: 96, height: 96 });
    });

    it('the blank picture keeps its own small box', async () => {
        const { tree } = await open({ image: '' });

        byTestID(tree(), 'nft-actions-rest').props.onLayout({ nativeEvent: { layout: { height: 340 } } });

        expect(byTestID(tree(), 'nft-actions-image').props.style).toBe('imageBlank');
    });

    it('a text in place of a name that is not there', async () => {
        const { tree } = await open({ name: '' });

        expect(byTestID(tree(), 'nft-actions-name').props.children).toBe('[global.noNameFound]');
    });

    it('a tap on the id copies it', async () => {
        const { tree } = await open();

        const id = byTestID(tree(), 'nft-actions-id');
        expect(id.props.accessibilityRole).toBe('button');
        expect(id.props.accessibilityLabel).toBe(`nft.copyId: ${TRANSFERABLE}`);
        id.props.onPress();

        expect(Clipboard.setString).toHaveBeenCalledWith(TRANSFERABLE);
        expect(Toast).toHaveBeenCalledWith('global.copiedToClipboard');
    });
});

describe('an account that can act', () => {
    it('the rows of the actions are no disabled buttons for a screen reader', async () => {
        const { tree } = await open();

        for (const row of ['nft-send-row', 'nft-sell-row']) {
            expect(byTestID(tree(), row).props.accessible).toBeUndefined();
            expect(byTestID(tree(), row).props.accessibilityState).toBeUndefined();
            expect(byTestID(tree(), row).props.children.props).toMatchObject({
                accessibilityElementsHidden: false,
                importantForAccessibility: 'auto',
            });
        }
    });

    it('has all actions enabled and no reason text', async () => {
        const { tree } = await open();

        expect(byTestID(tree(), 'nft-actions-block')).toBeUndefined();
        expect(byTestID(tree(), 'nft-send-button').props.isDisabled).toBe(false);
        expect(byTestID(tree(), 'nft-sell-button').props.isDisabled).toBe(false);
    });

    it('the viewer opens the xApp that a tap on the NFT opened before', async () => {
        const { tree, nft } = await open();

        byTestID(tree(), 'nft-viewer-button').props.onPress();
        await endAnimations();

        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.NFTActions');
        expect(Navigator.showModal).toHaveBeenCalledWith(
            'XAppBrowser',
            { identifier: 'the.nft.viewer', params: { token: nft.token }, origin: 'XUMM' },
            { modalTransitionStyle: 'coverVertical', modalPresentationStyle: 'overFullScreen' },
        );
    });

    it.each([
        ['nft-send-button', 'Send', false, 'NFToken'],
        ['nft-sell-button', 'Sell', false, 'NFToken'],
        ['nft-send-button', 'Send', true, 'URIToken'],
        ['nft-sell-button', 'Sell', true, 'URIToken'],
    ])('%s opens the screen of %s (URIToken network: %s)', async (testID, action, xahau, kind) => {
        const offers = [{ amount: '5000000' }];
        const { tree, account, nft } = await open({ xahau: xahau as boolean, offers });

        byTestID(tree(), testID as string).props.onPress();
        // the dialog closes first
        expect(Navigator.push).not.toHaveBeenCalled();
        await endAnimations();

        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.NFTActions');
        expect(Navigator.push).toHaveBeenCalledWith('NFTAction', { account, nft, action, kind, offers });
        expect(Navigator.showModal).not.toHaveBeenCalled();
    });
});

describe('fast taps', () => {
    it('two taps on an action open one screen', async () => {
        const { tree } = await open();

        byTestID(tree(), 'nft-send-button').props.onPress();
        byTestID(tree(), 'nft-send-button').props.onPress();
        await endAnimations();

        expect(Navigator.push).toHaveBeenCalledTimes(1);
    });

    it('a tap on another action during the close does nothing', async () => {
        const { tree } = await open();

        byTestID(tree(), 'nft-sell-button').props.onPress();
        byTestID(tree(), 'nft-viewer-button').props.onPress();
        await endAnimations();

        expect(Navigator.push).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).not.toHaveBeenCalled();
    });
});

describe('an account that can not send or sell', () => {
    const blocked = async (setup: Setup, reason: string) => {
        const { tree } = await open(setup);

        expect(byTestID(tree(), 'nft-actions-block').props.label).toBe(reason);
        expect(byTestID(tree(), 'nft-send-button').props.isDisabled).toBe(true);
        expect(byTestID(tree(), 'nft-sell-button').props.isDisabled).toBe(true);
        // the viewer stays
        expect(byTestID(tree(), 'nft-viewer-button').props.isDisabled).toBeUndefined();

        // a screen reader hears one button per action, and that it is not available
        for (const [row, label] of [
            ['nft-send-row', 'nft.sendFree'],
            ['nft-sell-row', 'nft.sellOffer'],
        ]) {
            expect(byTestID(tree(), row).props).toMatchObject({
                accessible: true,
                accessibilityRole: 'button',
                accessibilityState: { disabled: true },
                accessibilityLabel: label,
            });
            // and not a second time the button in the row
            expect(byTestID(tree(), row).props.children.props).toMatchObject({
                accessibilityElementsHidden: true,
                importantForAccessibility: 'no-hide-descendants',
            });
        }

        // also a press that comes through does nothing
        byTestID(tree(), 'nft-send-button').props.onPress();
        byTestID(tree(), 'nft-sell-button').props.onPress();
        await endAnimations();
        expect(Navigator.push).not.toHaveBeenCalled();
        return tree;
    };

    it('a read only account says that Xaman has no key', async () => {
        await blocked({ signable: false }, 'nft.blockReadOnly');
        await blocked({ signable: false, xahau: true }, 'nft.blockReadOnly');
    });

    it('an account that is not activated says so', async () => {
        await blocked({ balance: 0 }, 'account.yourAccountIsNotActivated');
    });

    it('no connection says so', async () => {
        await blocked({ connected: false }, 'global.unableToConnectToXRPLNodePleaseCheckYourConnection');
    });

    it('an NFToken that is not transferable says that only the issuer can take it back', async () => {
        await blocked({ id: NOT_TRANSFERABLE, issuerInfo: { account_data: {} } }, 'nft.blockNotTransferable');
        // the dialog asked who mints for the issuer
        expect(LedgerService.getAccountInfo).toHaveBeenCalledWith(ISSUER);
    });

    it('the account that mints for the issuer can move such an NFToken', async () => {
        const { tree } = await open({
            id: NOT_TRANSFERABLE,
            issuerInfo: { account_data: { NFTokenMinter: ACCOUNT } },
        });

        expect(byTestID(tree(), 'nft-actions-block')).toBeUndefined();
        expect(byTestID(tree(), 'nft-send-button').props.isDisabled).toBe(false);
    });

    it('does not ask for the minter of a transferable NFToken or of a URIToken', async () => {
        await open();
        await open({ xahau: true });

        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
    });

    it('a read only account sees the open offer, without the Cancel button', async () => {
        const { tree } = await open({ signable: false, xahau: true, offers: [{ amount: '5000000' }] });

        expect(byTestID(tree(), 'nft-open-offer')).toBeDefined();
        expect(byTestID(tree(), 'nft-cancel-offer-button')).toBeUndefined();
    });
});

describe('the open sell offer of the account', () => {
    it('no line without an offer, or when the ledger gave no answer', async () => {
        expect(byTestID((await open({ offers: [] })).tree(), 'nft-open-offer')).toBeUndefined();
        expect(byTestID((await open({ offers: undefined })).tree(), 'nft-open-offer')).toBeUndefined();
    });

    it('asks the ledger for the offers of this account and this NFT', async () => {
        await open({ xahau: true });

        expect(LedgerService.getAccountNFTSellOffers).toHaveBeenCalledWith(ACCOUNT, URITOKEN);
    });

    it('"offered for an amount to anyone"', async () => {
        const { tree } = await open({ xahau: true, offers: [{ amount: '5000000' }] });

        expect(texts(byTestID(tree(), 'nft-open-offer'))).toBe('nft.offeredToAnyone {"amount":"5 XAH"}');
    });

    it('"offered for an amount to an account", also for a token', async () => {
        const { tree } = await open({
            offers: [{ amount: { currency: 'USD', issuer: ISSUER, value: '2.5' }, destination: RECIPIENT, index: 'A' }],
        });

        expect(texts(byTestID(tree(), 'nft-open-offer'))).toBe(
            `nft.offeredToAccount {"amount":"2.5 USD","address":"${RECIPIENT}"}`,
        );
    });

    it('an offer for 0 to an account is a "Send" that waits for the recipient', async () => {
        const { tree } = await open({ offers: [{ amount: '0', destination: RECIPIENT, index: 'A' }] });

        expect(texts(byTestID(tree(), 'nft-open-offer'))).toBe(
            `nft.sentWaitingForAccept {"address":"${RECIPIENT}"}`,
        );
    });

    it('says how many more offers are open', async () => {
        const { tree } = await open({
            offers: [
                { amount: '1000000', index: 'A' },
                { amount: '0', destination: RECIPIENT, index: 'B' },
                { amount: '2000000', index: 'C' },
            ],
        });

        expect(texts(byTestID(tree(), 'nft-open-offer'))).toBe('nft.offeredToAnyone {"amount":"1 XRP"} (+2)');
    });

    it('Cancel ends the offer of a URIToken through the review screen', async () => {
        const { tree } = await open({ xahau: true, offers: [{ amount: '5000000' }] });

        const cancel = byTestID(tree(), 'nft-cancel-offer-button');
        expect(cancel.props.label).toBe('events.cancelOffer');
        cancel.props.onPress();
        await endAnimations();

        expect(Payload.build).toHaveBeenCalledWith({
            TransactionType: 'URITokenCancelSellOffer',
            Account: ACCOUNT,
            URITokenID: URITOKEN,
        });
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.NFTActions');
        expect(Navigator.showModal).toHaveBeenCalledWith(
            'ReviewTransaction',
            { payload: { payloadOf: expect.objectContaining({ TransactionType: 'URITokenCancelSellOffer' }) } },
            { modalPresentationStyle: 'fullScreen' },
        );
    });

    it('Cancel ends all offers of the account for an NFToken in one transaction', async () => {
        const { tree } = await open({
            offers: [
                { amount: '1000000', index: 'A' },
                { amount: '0', destination: RECIPIENT, index: 'B' },
            ],
        });

        byTestID(tree(), 'nft-cancel-offer-button').props.onPress();
        await endAnimations();

        expect(Payload.build).toHaveBeenCalledWith({
            TransactionType: 'NFTokenCancelOffer',
            Account: ACCOUNT,
            NFTokenOffers: ['A', 'B'],
        });
    });

    it('two fast taps on Cancel give one transaction', async () => {
        const { tree } = await open({ xahau: true, offers: [{ amount: '5000000' }] });

        byTestID(tree(), 'nft-cancel-offer-button').props.onPress();
        byTestID(tree(), 'nft-cancel-offer-button').props.onPress();
        await endAnimations();

        expect(Payload.build).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    });
});

describe('how the dialog closes', () => {
    it('the Close button', async () => {
        const { tree } = await open();

        byTestID(tree(), 'nft-actions-close-button').props.onPress();
        await endAnimations();

        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('overlay.NFTActions');
    });

    it('Back on Android, and Back is free again after the dialog', async () => {
        const { overlay } = await open();

        expect(mockBack.handler!()).toBe(true);
        await endAnimations();
        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);

        overlay.componentWillUnmount();
        expect(mockBack.removed).toBe(1);
    });

    it('a tap beside the card, not a tap on the card', async () => {
        const { overlay } = await open();
        const event = (testID: string) => ({
            _targetInst: { pendingProps: { testID } },
            preventDefault: jest.fn(),
            stopPropagation: jest.fn(),
        });

        overlay.startTouch(event('nft-send-button'));
        await endAnimations();
        expect(Navigator.dismissOverlay).not.toHaveBeenCalled();

        overlay.startTouch(event('nft-actions-overlay'));
        await endAnimations();
        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    });

    it('a close that fails leaves a dialog that the user sees and can use', async () => {
        const { overlay, tree } = await open();
        (Navigator.dismissOverlay as jest.Mock).mockRejectedValueOnce(new Error('no such overlay command'));

        byTestID(tree(), 'nft-send-button').props.onPress();
        await endAnimations();

        // no screen opened over a dialog that is still there, and the dialog is not left invisible
        expect(Navigator.push).not.toHaveBeenCalled();
        expect(overlay.animatedOpacity.value).toBe(1);
        expect(overlay.animatedColor.value).toBe(150);

        // the next tap works: the action, and so would Close or Back
        byTestID(tree(), 'nft-send-button').props.onPress();
        await endAnimations();
        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(2);
        expect(Navigator.push).toHaveBeenCalledTimes(1);
    });

    it('Close works again after a close that failed', async () => {
        const { tree } = await open();
        (Navigator.dismissOverlay as jest.Mock).mockRejectedValueOnce(new Error('failed'));

        byTestID(tree(), 'nft-actions-close-button').props.onPress();
        await endAnimations();
        byTestID(tree(), 'nft-actions-close-button').props.onPress();
        await endAnimations();

        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(2);
    });

    it('closes one time for two closes', async () => {
        const { overlay } = await open();

        overlay.dismiss();
        overlay.dismiss();
        await endAnimations();

        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    });
});
