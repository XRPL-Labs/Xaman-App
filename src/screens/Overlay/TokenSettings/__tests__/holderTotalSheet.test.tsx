/**
 * The token sheet of a row of the list of holders (issue 726):
 *   a row only for that list (a holder line that the account does not store, or the zero total of a token
 *   without an issued amount): no favorite and no Send; the rest of the sheet as for a stored row
 *   the issued total with 100 or more holders: one line that says why there is no list of holders
 * A stored row (each token of an account that only holds tokens, and each issued total) has its sheet as before.
 */
import { Navigator } from '@common/helpers/navigator';
import LedgerService from '@services/LedgerService';

import TokenSettingsOverlay from '../TokenSettingsOverlay';

jest.mock('react-native', () => {
    const start = (callback?: () => void) => callback && callback();
    return {
        View: 'View',
        Text: 'Text',
        Platform: { OS: 'android', select: (options: any) => options.android ?? options.default },
        Alert: { alert: jest.fn() },
        InteractionManager: { runAfterInteractions: (task: () => void) => task() },
        Animated: {
            View: 'AnimatedView',
            Value: class {
                interpolate() {
                    return 'value';
                }
            },
            timing: () => ({ start }),
            parallel: () => ({ start }),
        },
    };
});
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen', overCurrentContext: 'overCurrentContext' },
    OptionsModalTransitionStyle: { coverVertical: 'coverVertical' },
}));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({ AnimatedAndroidPaneCard: 'PaneCard' }));
jest.mock('@components/General', () => ({
    AmountText: 'AmountText',
    Button: 'Button',
    Icon: 'Icon',
    InfoMessage: 'InfoMessage',
    RaisedButton: 'RaisedButton',
    Spacer: 'Spacer',
    TouchableDebounce: 'TouchableDebounce',
}));
jest.mock('@components/Modules/TokenElement', () => ({ TokenAvatar: 'TokenAvatar' }));
jest.mock('@store/repositories', () => ({ TrustLineRepository: { update: jest.fn() } }));
jest.mock('@common/libs/payload', () => ({
    Payload: { build: jest.fn((json) => ({ payloadOf: json })) },
    XAppOrigin: {},
}));
// the real TrustSet is in the test of the rules (trustLineSide.test.ts): here its JSON goes through as it is
jest.mock('@common/libs/ledger/transactions', () => ({
    TrustSet: jest.fn((json) => ({ JsonForSigning: json })),
    MPTokenAuthorize: jest.fn(),
    Payment: jest.fn(),
}));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), Toast: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showAlertModal: jest.fn(),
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
        Overlay: { TokenSettings: 'TokenSettings', Alert: 'Alert' },
        Modal: { ReviewTransaction: 'ReviewTransaction', XAppBrowser: 'XAppBrowser' },
        Transaction: { Payment: 'Payment', Exchange: 'Exchange' },
    },
    AppConfig: { xappIdentifiers: {} },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: {
        getFilteredAccountLine: jest.fn(),
        getFilteredAccountLineState: jest.fn(),
        getAccountTransferRate: jest.fn(() => Promise.resolve(0)),
        getAccountInfo: jest.fn(),
        getGatewayBalances: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { hasSwap: () => false, send: jest.fn(), getNetwork: jest.fn(), getNativeAsset: () => 'XAH' },
}));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { action: jest.fn() } }));
jest.mock('@locale', () => ({
    __esModule: true,
    default: { t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key) },
}));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('../styles', () => ({ __esModule: true, default: {} }));

const ACCOUNT = 'rTheIssuingAccount';

const tokenRow = (values: object = {}) => ({
    id: 'row',
    balance: '-12',
    limit: '0',
    limit_peer: '0',
    freeze: false,
    favorite: false,
    obligation: true,
    currency: { issuer: ACCOUNT, currencyCode: 'USD', xappIdentifier: undefined },
    isMPToken: () => false,
    isLiquidityPoolToken: () => false,
    isIssuerSide: () => false,
    getConfigurationWarning: () => undefined,
    getFormattedCurrency: () => 'USD',
    getFormattedIssuer: () => 'rTheIssuing...',
    ...values,
});

const findAll = (node: any, match: (element: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const byTestId = (tree: any, testID: string) => findAll(tree, (element) => element.props?.testID === testID);
const favoriteToggle = (sheet: any, tree: any) =>
    findAll(tree, (element) => element.type === 'TouchableDebounce' &&
        element.props?.onPress === sheet.onFavoritePress);

const sheetOf = (token: object, extra: object = {}) => {
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(undefined);
    const sheet: any = new TokenSettingsOverlay({ account: { address: ACCOUNT, flags: {} }, token, ...extra } as any);
    sheet.setState = (change: any, done?: () => void) => {
        sheet.state = { ...sheet.state, ...(typeof change === 'function' ? change(sheet.state) : change) };
        if (done) done();
    };
    return sheet;
};

beforeEach(() => jest.clearAllMocks());

describe('a stored row: the sheet as before', () => {
    it('the issued total: Send and the favorite, no line about the holders below 100', () => {
        for (const holderCount of [undefined, 1, 99]) {
            const sheet = sheetOf(tokenRow(), { holderCount });
            const tree = sheet.render();
            expect(byTestId(tree, 'token-settings-send-button')).toHaveLength(1);
            expect(favoriteToggle(sheet, tree)).toHaveLength(1);
            expect(byTestId(tree, 'holder-list-limit')).toHaveLength(0);
        }
    });

    it('a token of a holder: Send and the favorite', () => {
        const sheet = sheetOf(tokenRow({
            obligation: false, balance: '5', currency: { issuer: 'rGate', currencyCode: 'EUR' },
        }));
        const tree = sheet.render();
        expect(byTestId(tree, 'token-settings-send-button')).toHaveLength(1);
        expect(favoriteToggle(sheet, tree)).toHaveLength(1);
    });
});

describe('the currency block', () => {
    const PARTS = ['token-settings-balance', 'token-settings-send-button', 'token-settings-details'];
    const parts = (tree: any) => findAll(tree, (element) => PARTS.includes(element.props?.testID))
        .map((element) => element.props.testID);
    const inBand = (tree: any, testID: string) => byTestId(byTestId(tree, 'token-settings-details')[0], testID);

    it('the amount, then Send, then the band with what the token is', () => {
        const tree = sheetOf(tokenRow()).render();
        expect(parts(tree)).toEqual(PARTS);
        // the issuer with its copy action is in the band, not next to the amount
        expect(inBand(tree, 'token-settings-issuer-label')).toHaveLength(1);
        expect(inBand(tree, 'token-settings-balance')).toHaveLength(0);
        expect(inBand(tree, 'token-settings-send-button')).toHaveLength(0);
    });

    it('without Send: the amount, then the band', () => {
        const tree = sheetOf(tokenRow({ balance: '0' }), { displayOnly: true }).render();
        expect(parts(tree)).toEqual(['token-settings-balance', 'token-settings-details']);
    });

    it('the transfer fee has its own line in the band, only when the issuer has one', () => {
        const sheet = sheetOf(tokenRow());
        expect(inBand(sheet.render(), 'token-settings-transfer-fee')).toHaveLength(0);
        sheet.state = { ...sheet.state, issuerTransferFee: 0.2 };
        const [fee] = inBand(sheet.render(), 'token-settings-transfer-fee');
        expect([].concat(fee.props.children).join('')).toBe('global.transferFee: 0.2%');
        // a line of the layout: no fixed place on top of the name
        expect(Object.assign({}, ...[].concat(fee.props.style).filter(Boolean)).position).toBeUndefined();
    });
});

describe('the issued total with 100 or more holders', () => {
    it.each([100, 101, 2000])('%i holders: one line that says why there is no list', (holderCount) => {
        const sheet = sheetOf(tokenRow(), { holderCount });
        const [line] = byTestId(sheet.render(), 'holder-list-limit');
        expect(line.props.children).toBe(`asset.holderListLimit ${JSON.stringify({ count: holderCount })}`);
        // the rest of the sheet of the total as before
        expect(byTestId(sheet.render(), 'token-settings-send-button')).toHaveLength(1);
    });

    it('not on the row of a holder', () => {
        const sheet = sheetOf(tokenRow({ obligation: false, isIssuerSide: () => true }), { holderCount: 150 });
        expect(byTestId(sheet.render(), 'holder-list-limit')).toHaveLength(0);
    });
});

describe('a row only for the list of holders (display only)', () => {
    it('the zero total of a token without an issued amount: no favorite, no Send', () => {
        const sheet = sheetOf(tokenRow({ balance: '0' }), { displayOnly: true });
        expect(sheet.canSend()).toBe(false);
        const tree = sheet.render();
        expect(byTestId(tree, 'token-settings-send-button')).toHaveLength(0);
        expect(favoriteToggle(sheet, tree)).toHaveLength(0);
        expect(byTestId(tree, 'token-settings-balance')[0].props.value).toBe('0');
    });

    it('a holder line that the account does not store: no favorite, no Send, Remove not active', async () => {
        const holder = tokenRow({
            obligation: false, balance: '-3', limit_peer: '100', isIssuerSide: () => true,
            currency: { issuer: 'rHolder', currencyCode: 'USD' },
        });
        const sheet = sheetOf(holder, { displayOnly: true });
        sheet.componentDidMount();
        for (let i = 0; i < 20; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
        const tree = sheet.render();
        expect(byTestId(tree, 'token-settings-send-button')).toHaveLength(0);
        expect(favoriteToggle(sheet, tree)).toHaveLength(0);
        expect(byTestId(tree, 'line-remove-button')[0].props.isDisabled).toBe(true);
        expect(Navigator.push).not.toHaveBeenCalled();
    });
});
