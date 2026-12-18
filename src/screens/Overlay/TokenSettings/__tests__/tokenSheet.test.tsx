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
 *   issuer (725)     the issuing side with No Ripple on its side: its own warning, a dialog from the line of the
 *                    ledger, and the Fix TrustSet (only tfClearNoRipple, the own limit as it is); the warning of
 *                    the issued total without DefaultRipple, and the text from 100 holders
 */
import { Navigator } from '@common/helpers/navigator';
import { Prompt } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import { Alert } from 'react-native';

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
        Account: { Edit: { Settings: 'AccountSettings' } },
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
        getFilteredAccountLines: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        hasSwap: () => false,
        send: jest.fn(),
        getNetwork: jest.fn(),
        getNativeAsset: () => 'XAH',
        getNetworkReserve: () => ({ BaseReserve: 1, OwnerReserve: 0.2 }),
    },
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
const openSheet = async (options: { token?: object; line?: object; flags?: object; props?: object } = {}) => {
    const line = ledgerLine(options.line);
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(line);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue({ state: 'line', line });
    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: options.flags ?? {} },
        token: tokenRow(options.token),
        ...options.props,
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
        // the name of the button is a text of the locale files (it was the English word in the code)
        expect(fix.text).toBe('asset.fix');
        expect(dialog.buttons.map((button: any) => button.text)).toEqual(['global.back', 'asset.fix']);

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

/* Issue 725: the issuer ==================================================================== */
describe('the issuing side of a line with No Ripple on its side (issue 725)', () => {
    const HOLDER = 'rTheHolderOfTheToken';
    const tfClearNoRipple = 0x00040000;

    // the line of the issuer as the ledger has it: the other account is a holder, the balance is below zero
    const issuerLine = (values: object = {}) => ({
        account: HOLDER,
        currency: 'USD',
        balance: '-10',
        limit: '0',
        limit_peer: '1000',
        no_ripple: true,
        no_ripple_peer: true,
        ...values,
    });
    const issuerRow = {
        isIssuerSide: () => true,
        getConfigurationWarning: () => 'issuerRipple',
        balance: '-10',
        currency: { issuer: HOLDER, currencyCode: 'USD', xappIdentifier: undefined },
    };
    // 100 XAH, 3 owned objects
    const accountInfo = (defaultRipple: boolean, data: object = {}) => ({
        account_flags: { defaultRipple },
        account_data: { Balance: '100000000', OwnerCount: 3, ...data },
    });
    /** every line of the account (as the ledger pages give them); `owned` = the lines with an own reserve */
    const accountLines = (lines: object[], owned: object[] = [], complete = true) => {
        (LedgerService.getFilteredAccountLines as jest.Mock).mockImplementation(
            async (_address: string, visit: (line: any) => void, done: () => void) => {
                lines.forEach(visit);
                if (complete) done();
                return owned;
            },
        );
    };

    const openIssuerSheet = async (line: object = {}, defaultRipple = true, data: object = {}) => {
        (NetworkService.getNetwork as jest.Mock).mockReturnValue({ id: 'network-1' });
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(accountInfo(defaultRipple, data));
        accountLines([issuerLine(line)]);
        return openSheet({ token: issuerRow, line: issuerLine(line) });
    };

    const pressWarning = async (sheet: any) => {
        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        warning.props.onActionButtonPress();
        await flush();
        return warning;
    };
    const lastDialog = () => (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)?.[0];
    const pressFix = async () => {
        const fix = lastDialog().buttons.find((button: any) => button.testID === 'token-configuration-fix-button');
        // the name of the button is a text of the locale files (it was the English word in the code)
        expect(lastDialog().buttons.map((button: any) => button.text)).toEqual(['global.back', 'asset.fix']);
        await fix.onPress();
        await flush();
    };
    const reviewPayload = () => (Navigator.showModal as jest.Mock).mock.calls.at(-1)?.[1].payload;
    const SHORT = 'asset.issuerLineRepairOtherLines {"token":"USD"}';
    const STRONG = 'asset.issuerLineRepairOtherLinesRisk {"token":"USD"}';
    const RESERVE = 'asset.issuerLineRepairReserve {"reserve":"0.2 XAH"}';

    it('its own warning, the dialog after a look at the ledger, the Fix: tfClearNoRipple, same limit', async () => {
        const sheet = await openIssuerSheet();
        const warning = await pressWarning(sheet);
        expect(warning.props.label).toBe('asset.issuerLineBlocksTransfers');

        // the line is read also when the own side is in its default state (third argument false)
        expect(LedgerService.getFilteredAccountLineState).toHaveBeenLastCalledWith(
            ACCOUNT,
            { issuer: HOLDER, currency: 'USD' },
            false,
        );
        expect(lastDialog().text).toContain('asset.issuerLineBlocksTransfersExplanation');
        expect(lastDialog().text).not.toContain('asset.issuerLineRepairReserve');

        await pressFix();
        expect(JSON.stringify(builtJson())).toBe(
            JSON.stringify({
                TransactionType: 'TrustSet',
                Account: ACCOUNT,
                LimitAmount: { currency: 'USD', issuer: HOLDER, value: '0' },
                Flags: tfClearNoRipple,
            }),
        );
        const [screen] = (Navigator.showModal as jest.Mock).mock.calls.at(-1);
        expect(screen).toBe('ReviewTransaction');
        expect(reviewPayload().issuerRepair).toBe('line');
        // the holder Fix (gateway balances, limit 1,000,000,000) is not used
        expect(LedgerService.getGatewayBalances).not.toHaveBeenCalled();
    });

    it('the short caution about the other lines of this code: always, in the dialog and the review', async () => {
        const sheet = await openIssuerSheet();
        await pressWarning(sheet);
        expect(lastDialog().type).toBe('warning');
        expect(lastDialog().text.split('\n\n')).toEqual([
            'asset.issuerLineBlocksTransfersExplanation {"token":"USD"}',
            SHORT,
        ]);
        await pressFix();
        expect(reviewPayload().issuerRepairNotes).toEqual({
            exposedLines: false, reserve: undefined, reserveTooLow: false,
        });
    });

    it.each([
        ['holds USD of another issuer', { account: 'rOtherIssuer', currency: 'USD', balance: '5', limit: '100' }],
        ['has a mutual-credit line', { account: 'rH2', currency: 'USD', balance: '-3', limit: '25' }],
    ])('the strong caution first, as an error dialog, when the account %s', async (_name, other) => {
        const sheet = await openIssuerSheet();
        accountLines([issuerLine(), other]);
        await pressWarning(sheet);
        expect(lastDialog().type).toBe('error');
        const parts = lastDialog().text.split('\n\n');
        expect(parts[0]).toBe(STRONG);
        expect(parts).toContain(SHORT);
        await pressFix();
        expect(reviewPayload().issuerRepairNotes.exposedLines).toBe(true);
    });

    it('no strong caution for other holders of the own token, another code, or a limit on this line', async () => {
        const sheet = await openIssuerSheet({ limit: '25' });
        accountLines([
            issuerLine({ limit: '25' }),
            { account: 'rH2', currency: 'USD', balance: '-3', limit: '0' },
            { account: 'rOtherIssuer', currency: 'EUR', balance: '5', limit: '100' },
        ]);
        await pressWarning(sheet);
        expect(lastDialog().type).toBe('warning');
        expect(lastDialog().text).not.toContain('asset.issuerLineRepairOtherLinesRisk');
        expect(lastDialog().text).toContain(SHORT);
    });

    it('DefaultRipple off and no reserve on the own side: the dialog and the review tell the amount', async () => {
        const sheet = await openIssuerSheet({}, false);
        await pressWarning(sheet);
        expect(lastDialog().text).toContain(RESERVE);
        expect(lastDialog().text).not.toContain('asset.issuerLineRepairReserveTooLow');
        await pressFix();
        expect(builtJson()).toMatchObject({ Flags: tfClearNoRipple });
        expect(reviewPayload().issuerRepairNotes).toEqual({
            exposedLines: false, reserve: '0.2 XAH', reserveTooLow: false,
        });
    });

    it('DefaultRipple off, but the own side holds a reserve already: no reserve sentence', async () => {
        const sheet = await openIssuerSheet({ limit: '25' }, false);
        accountLines([issuerLine({ limit: '25' })], [issuerLine({ limit: '25' })]);
        await pressWarning(sheet);
        expect(lastDialog().text).not.toContain('asset.issuerLineRepairReserve');
    });

    it('a balance too low for the reserve: the ledger refuses it, and the Fix stays possible', async () => {
        // 3 owned objects: the ledger asks 1 + 4 x 0.2 = 1.8 XAH
        const sheet = await openIssuerSheet({}, false, { Balance: '1799999' });
        await pressWarning(sheet);
        expect(lastDialog().text).toContain(RESERVE);
        expect(lastDialog().text).toContain('asset.issuerLineRepairReserveTooLow');
        await pressFix();
        expect(reviewPayload().issuerRepairNotes).toEqual({
            exposedLines: false, reserve: '0.2 XAH', reserveTooLow: true,
        });
    });

    it('enough balance, or fewer than 2 owned objects: no warning about the balance', async () => {
        for (const data of [{ Balance: '1800000' }, { Balance: '10', OwnerCount: 1 }]) {
            jest.clearAllMocks();
            // eslint-disable-next-line no-await-in-loop
            const sheet = await openIssuerSheet({}, false, data);
            // eslint-disable-next-line no-await-in-loop
            await pressWarning(sheet);
            expect(lastDialog().text).toContain(RESERVE);
            expect(lastDialog().text).not.toContain('asset.issuerLineRepairReserveTooLow');
        }
    });

    it('the ledger shows nothing to repair: a short message, nothing to sign, no warning', async () => {
        const sheet = await openIssuerSheet({ no_ripple: false });
        await pressWarning(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Alert.alert).toHaveBeenCalledWith('global.notice', 'asset.issuerLineNothingToRepair');
        expect(Payload.build).not.toHaveBeenCalled();
        expect(byTestId(sheet.render(), 'token-configuration-warning')).toHaveLength(0);
    });

    it('Fix pressed, and the ledger shows nothing to repair now: the same message, nothing to sign', async () => {
        const sheet = await openIssuerSheet();
        await pressWarning(sheet);
        const repaired = issuerLine({ no_ripple: false });
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue({ state: 'line', line: repaired });
        await pressFix();
        expect(Alert.alert).toHaveBeenCalledWith('global.notice', 'asset.issuerLineNothingToRepair');
        expect(Payload.build).not.toHaveBeenCalled();
        expect(byTestId(sheet.render(), 'token-configuration-warning')).toHaveLength(0);
    });

    it('DefaultRipple changed after the dialog: the dialog shows again with the facts of now', async () => {
        const sheet = await openIssuerSheet({}, true);
        await pressWarning(sheet);
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(accountInfo(false));
        await pressFix();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(lastDialog().text).toContain(RESERVE);
    });

    it('a line of this code exposed after the dialog: the dialog again, with the strong caution', async () => {
        const sheet = await openIssuerSheet();
        await pressWarning(sheet);
        accountLines([issuerLine(), { account: 'rOtherIssuer', currency: 'USD', balance: '5', limit: '100' }]);
        await pressFix();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(lastDialog().text.split('\n\n')[0]).toBe(STRONG);
    });

    const noAccount = () => (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({ error: 'noNetwork' });
    it.each([
        ['no answer for the account', noAccount],
        ['not all lines of the account read', () => accountLines([], [], false)],
    ])('%s: an error and nothing is built', async (_name, fault) => {
        const sheet = await openIssuerSheet();
        fault();
        await pressWarning(sheet);
        expect(Alert.alert).toHaveBeenCalledWith(
            'global.error',
            'global.unableToConnectToXRPLNodePleaseCheckYourConnection',
        );
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
    });

    it('a holder line: the Fix of a holder as before, without the reads of the issuer Fix', async () => {
        const sheet = await openSheet();
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();
        await pressWarning(sheet);
        await pressFix();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: '1000000000' },
            Flags: tfSetNoRipple,
        });
        expect(LedgerService.getFilteredAccountLineState).not.toHaveBeenCalled();
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
        expect(LedgerService.getFilteredAccountLines).not.toHaveBeenCalled();
        expect(reviewPayload().issuerRepair).toBeUndefined();
    });
});

describe('the issued total of an issuer (issue 725)', () => {
    const total = { obligation: true, balance: '-500', getConfigurationWarning: () => undefined };

    it('DefaultRipple off: the warning with a way to the account settings', async () => {
        const sheet = await openSheet({ token: total, flags: { defaultRipple: false } });
        const [warning] = byTestId(sheet.render(), 'total-default-ripple');
        expect(warning.props.label).toBe('asset.issuerDefaultRippleOff');
        await warning.props.onActionButtonPress();
        expect(Navigator.push).toHaveBeenCalledWith('AccountSettings', { account: sheet.props.account });
    });

    it('no warning with DefaultRipple on, with the flag not known, or for a total of zero', async () => {
        const cases = [[{ defaultRipple: true }, '-500'], [{}, '-500'], [{ defaultRipple: false }, '0']];
        for (const [flags, balance] of cases) {
            // eslint-disable-next-line no-await-in-loop
            const sheet = await openSheet({ token: { ...total, balance }, flags: flags as object });
            expect(byTestId(sheet.render(), 'total-default-ripple')).toHaveLength(0);
        }
    });

    it('from 100 holders: the text about lines that block, only when one does', async () => {
        const blocked = await openSheet({ token: total, props: { holderCount: 150, holderLinesBlock: true } });
        const [text] = byTestId(blocked.render(), 'issuer-total-blocked-lines');
        expect(text.props.children).toBe('asset.issuerLinesBlockTransfersNoList');

        const free = await openSheet({ token: total, props: { holderCount: 150, holderLinesBlock: false } });
        expect(byTestId(free.render(), 'issuer-total-blocked-lines')).toHaveLength(0);
        const few = await openSheet({ token: total, props: { holderCount: 99, holderLinesBlock: true } });
        expect(byTestId(few.render(), 'issuer-total-blocked-lines')).toHaveLength(0);
    });

    it('a holder line never has the warning of the issued total', async () => {
        const sheet = await openSheet({ flags: { defaultRipple: false } });
        expect(byTestId(sheet.render(), 'total-default-ripple')).toHaveLength(0);
    });
});
