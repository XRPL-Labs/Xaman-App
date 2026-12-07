/**
 * The token sheet as a component (issue 718): the configuration warning with its "Fix", "Remove" and "Exchange",
 * for a holder and for the issuing side of a line. Before this test only end-to-end feature 21 covered them.
 *
 *   warning + Fix    a holder line with rippling on: the warning, then the dialog, then "Fix" makes the TrustSet
 *                    (limit 1,000,000,000, tfSetNoRipple) into the review screen. The issuing side: no warning
 *   Remove           a line without a balance: one TrustSet (limit 0) from the line as the ledger has it, with
 *                    QualityIn / QualityOut 0 when the own side has quality values
 *   dust             a dust balance goes back to the issuer first: the amount is what the account can spend,
 *                    without the amount that an escrow locks
 *   Exchange         a holder: the exchange screen; the issuing side: the button is not active
 */
import { Navigator } from '@common/helpers/navigator';
import { Prompt } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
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
jest.mock('@common/helpers/sideSafeArea', () => ({ SideSafeAreaFill: 'SideSafeAreaFill' }));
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

/* Helpers ==================================================================== */
const ACCOUNT = 'rTheAccountOfTheSheet';
const ISSUER = 'rTheIssuerOfTheToken';

const tfSetNoRipple = 0x00020000;
const tfClearFreeze = 0x00200000;

// a holder line as LedgerService.getFilteredAccountLine gives it (RippleStateToTrustLine)
const ledgerLine = (values: object = {}) => ({
    account: ISSUER,
    currency: 'USD',
    balance: '10',
    limit: '1000',
    limit_peer: '0',
    no_ripple: false,
    no_ripple_peer: true,
    quality_in: 0,
    quality_out: 0,
    authorized: false,
    peer_authorized: false,
    freeze: false,
    freeze_peer: false,
    deep_freeze: false,
    deep_freeze_peer: false,
    ...values,
});

// the stored row of the token list
const tokenRow = (values: object = {}) => ({
    id: 'row',
    balance: '10',
    limit: '1000',
    limit_peer: '0',
    freeze: false,
    freeze_peer: false,
    favorite: false,
    obligation: false,
    currency: { issuer: ISSUER, currencyCode: 'USD', xappIdentifier: undefined },
    isMPToken: () => false,
    isLiquidityPoolToken: () => false,
    isIssuerSide: () => false,
    getConfigurationWarning: () => 'rippling',
    getFormattedCurrency: () => 'USD',
    getFormattedIssuer: () => 'Issuer',
    ...values,
});

const findAll = (node: any, match: (element: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const byTestId = (tree: any, testID: string) => findAll(tree, (element) => element.props?.testID === testID);
const exchangeButton = (tree: any) =>
    findAll(tree, (element) => element.type === 'RaisedButton' && element.props?.label === 'global.exchange')[0];

const flush = async () => {
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/** The sheet as a mounted component: its state changes at once, as the tests read it. */
const openSheet = async (options: { token?: object; line?: object } = {}) => {
    const line = ledgerLine(options.line);
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(line);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue({ state: 'line', line });
    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: {} },
        token: tokenRow(options.token),
    } as any);
    sheet.setState = (change: any, done?: () => void) => {
        sheet.state = { ...sheet.state, ...(typeof change === 'function' ? change(sheet.state) : change) };
        if (done) done();
    };
    sheet.componentDidMount();
    await flush();
    return sheet;
};

const builtJson = () => (Payload.build as jest.Mock).mock.calls.at(-1)?.[0];

beforeEach(() => {
    jest.clearAllMocks();
    (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(undefined);
    (LedgerService.getGatewayBalances as jest.Mock).mockResolvedValue({});
});

/* Warning and Fix ==================================================================== */
describe('the configuration warning and its "Fix"', () => {
    it('a holder line with rippling on: the warning, the dialog, and the Fix TrustSet into the review', async () => {
        const sheet = await openSheet();

        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        expect(warning.props).toMatchObject({ type: 'warning', label: 'asset.suboptimalConfigurationDetected' });
        expect(warning.props.onActionButtonPress).toBe(sheet.showConfigurationAlert);

        warning.props.onActionButtonPress();
        const dialog = (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)[0];
        expect(dialog.text).toContain('asset.ripplingMisconfigurationWarning2');
        const fix = dialog.buttons.find((button: any) => button.testID === 'token-configuration-fix-button');

        await fix.onPress();
        await flush();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: '1000000000' },
            Flags: tfSetNoRipple,
        });
        expect((Navigator.showModal as jest.Mock).mock.calls.at(-1)[0]).toBe('ReviewTransaction');
    });

    it('a holder line with limit zero: the "restricting" warning', async () => {
        const sheet = await openSheet({ token: { getConfigurationWarning: () => 'limit' } });
        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        expect(warning.props.label).toBe('asset.restrictingConfigurationDetected');
    });

    it('the issuing side of a line: no warning and no Fix', async () => {
        const sheet = await openSheet({
            token: { isIssuerSide: () => true, getConfigurationWarning: () => undefined, balance: '-10' },
            line: { balance: '-10', limit: '0', limit_peer: '1000' },
        });
        expect(byTestId(sheet.render(), 'token-configuration-warning')).toHaveLength(0);
        sheet.showConfigurationAlert();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
    });
});

/* Remove ==================================================================== */
describe('"Remove"', () => {
    it('a line without a balance: one TrustSet with limit 0 into the review, as before', async () => {
        const sheet = await openSheet({
            token: { balance: '0', getConfigurationWarning: () => undefined },
            line: { balance: '0', no_ripple: true },
        });
        const [remove] = byTestId(sheet.render(), 'line-remove-button');
        expect(remove.props.isDisabled).toBe(false);

        await sheet.removeTrustLine();
        await flush();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: 0 },
            Flags: tfSetNoRipple | tfClearFreeze,
        });
        expect((Navigator.showModal as jest.Mock).mock.calls.at(-1)[0]).toBe('ReviewTransaction');
    });

    it('a line with quality values on the own side: QualityIn and QualityOut 0 too', async () => {
        const sheet = await openSheet({
            token: { balance: '0', getConfigurationWarning: () => undefined },
            line: { balance: '0', no_ripple: true, quality_in: 990000000, quality_out: 980000000 },
        });
        await sheet.removeTrustLine();
        await flush();
        expect(builtJson()).toMatchObject({ QualityIn: 0, QualityOut: 0, LimitAmount: { value: 0 } });
    });

    it('a line with a balance: not active', async () => {
        const sheet = await openSheet();
        const [remove] = byTestId(sheet.render(), 'line-remove-button');
        expect(remove.props.isDisabled).toBe(true);
    });

    it('a dust balance goes back first: the amount without the part that an escrow locks', async () => {
        const sheet = await openSheet({
            token: { balance: '0.00003', getConfigurationWarning: () => undefined },
            line: { balance: '0.00005', locked_balance: '0.00002', no_ripple: true },
        });
        expect(sheet.state.latestLineBalance).toBe(0.00003);

        await sheet.removeTrustLine();
        await flush();
        const [, text] = (Prompt as jest.Mock).mock.calls.at(-1);
        expect(text).toContain('asset.trustLineDustRemoveWarning');
        expect(text).toContain('"balance":"0.00003"');
        expect(Payload.build).not.toHaveBeenCalled();
    });
});

/* Exchange ==================================================================== */
describe('"Exchange"', () => {
    it('a holder: the button opens the exchange screen for this token', async () => {
        const sheet = await openSheet();
        const button = exchangeButton(sheet.render());
        expect(button.props.isDisabled).toBe(false);

        button.props.onPress();
        await flush();
        expect(Navigator.push).toHaveBeenCalledWith(
            'Exchange',
            expect.objectContaining({ account: sheet.props.account }),
        );
    });

    it('the issuing side of a line: the button is not active (no token of the other account to exchange)', async () => {
        const sheet = await openSheet({
            token: { isIssuerSide: () => true, getConfigurationWarning: () => undefined, balance: '-10' },
            line: { balance: '-10', limit: '0', limit_peer: '1000' },
        });
        expect(exchangeButton(sheet.render()).props.isDisabled).toBe(true);
    });
});
