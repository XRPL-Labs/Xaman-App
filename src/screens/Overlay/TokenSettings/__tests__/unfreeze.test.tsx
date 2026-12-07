/**
 * The token sheet: "Unfreeze" for a line that the account itself froze (issue 746).
 *
 *   which lines get the button   own freeze: yes; frozen by the other account only: no; not frozen: no
 *   the dialog                   an explanation with Cancel / Proceed; Cancel makes and sends nothing
 *   Proceed                      one TrustSet from the line as the ledger has it at that moment: the own limit
 *                                as it is, tfClearFreeze (and tfClearDeepFreeze only for an own deep freeze),
 *                                into the normal review screen
 *   the result                   validated: the sheet closes; refused: the sheet stays, with an alert
 */
import { Alert } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { Toast } from '@common/helpers/interface';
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
const ACCOUNT = 'rAccountThatFrozeTheLine';
const PEER = 'rOtherAccountOfTheLine';

const tfClearFreeze = 0x00200000;
const tfClearDeepFreeze = 0x00800000;

// a line as LedgerService.getFilteredAccountLine gives it (RippleStateToTrustLine)
const ledgerLine = (values: object = {}) => ({
    account: PEER,
    currency: 'FRZ',
    balance: '-10',
    limit: '0',
    limit_peer: '1000',
    no_ripple: true,
    no_ripple_peer: true,
    quality_in: 990000000,
    quality_out: 980000000,
    authorized: false,
    peer_authorized: false,
    freeze: true,
    freeze_peer: false,
    deep_freeze: false,
    deep_freeze_peer: false,
    ...values,
});

// the stored row of the token list
const tokenRow = (values: object = {}) => ({
    id: 'row',
    balance: '-10',
    limit: '0',
    limit_peer: '1000',
    freeze: true,
    freeze_peer: false,
    favorite: false,
    obligation: false,
    currency: { issuer: PEER, currencyCode: 'FRZ', xappIdentifier: undefined },
    isMPToken: () => false,
    isLiquidityPoolToken: () => false,
    isIssuerSide: () => true,
    getConfigurationWarning: () => undefined,
    getFormattedCurrency: () => 'FRZ',
    getFormattedIssuer: () => 'Holder: rOther...',
    ...values,
});

const findAll = (node: any, match: (element: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const byTestId = (tree: any, testID: string) => findAll(tree, (element) => element.props?.testID === testID);

const flush = async () => {
    for (let i = 0; i < 10; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/** The sheet as a mounted component: its state changes at once, as the tests read it. */
const openSheet = async (options: { token?: object; line?: object | undefined; accountFlags?: object } = {}) => {
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(
        'line' in options ? options.line : ledgerLine(),
    );
    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: options.accountFlags ?? {} },
        token: tokenRow(options.token),
    } as any);
    sheet.setState = (change: any, done?: () => void) => {
        sheet.state = { ...sheet.state, ...(typeof change === 'function' ? change(sheet.state) : change) };
        if (done) done();
    };
    const firstRender = sheet.render();
    sheet.componentDidMount();
    await flush();
    return { sheet, firstRender };
};

const frozenBox = (sheet: any) => byTestId(sheet.render(), 'token-frozen-by-account');
const dialog = () => (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)[0];
const dialogButton = (testID: string) => dialog().buttons.find((button: any) => button.testID === testID);

beforeEach(() => {
    jest.clearAllMocks();
});

/* Which lines get the button ==================================================================== */
describe('which lines get "Unfreeze"', () => {
    it('a line that the account itself froze: the sheet says so, with the button', async () => {
        const { sheet, firstRender } = await openSheet();

        // from the stored row at the first render already: the sheet does not jump when the ledger answers
        expect(byTestId(firstRender, 'token-frozen-by-account')).toHaveLength(1);

        const [box] = frozenBox(sheet);
        expect(box.props).toMatchObject({
            type: 'info',
            label: 'asset.youFrozeThisTrustLine',
            actionButtonTestID: 'token-unfreeze-button',
            actionButtonLabel: 'asset.unfreeze',
            isActionButtonLoading: false,
        });
        expect(box.props.onActionButtonPress).toBe(sheet.onUnfreezePress);
    });

    it('a line that only the other account froze: no button', async () => {
        const { sheet, firstRender } = await openSheet({
            token: { freeze: false, freeze_peer: true, balance: '10', isIssuerSide: () => false },
            line: ledgerLine({ freeze: false, freeze_peer: true, balance: '10' }),
        });
        expect(byTestId(firstRender, 'token-frozen-by-account')).toHaveLength(0);
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('a line that is not frozen: no button, and no other new element in the sheet', async () => {
        const { sheet, firstRender } = await openSheet({
            token: { freeze: false, balance: '10', isIssuerSide: () => false },
            line: ledgerLine({ freeze: false, balance: '10' }),
        });
        expect(byTestId(firstRender, 'token-frozen-by-account')).toHaveLength(0);
        expect(frozenBox(sheet)).toHaveLength(0);
        expect(findAll(sheet.render(), (element) => element.type === 'InfoMessage')).toHaveLength(0);
    });

    it('goes with the ledger, not with the stored row: frozen since the last list update', async () => {
        const { sheet, firstRender } = await openSheet({ token: { freeze: false }, line: ledgerLine() });
        expect(byTestId(firstRender, 'token-frozen-by-account')).toHaveLength(0);
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('goes with the ledger, not with the stored row: the freeze was lifted since the last list update', async () => {
        const { sheet } = await openSheet({ token: { freeze: true }, line: ledgerLine({ freeze: false }) });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('the row of an issued total and an MPT are not one trust line: no button', async () => {
        const total = await openSheet({ token: { obligation: true, freeze: true } });
        expect(byTestId(total.firstRender, 'token-frozen-by-account')).toHaveLength(0);
        expect(frozenBox(total.sheet)).toHaveLength(0);

        const mpt = await openSheet({ token: { isMPToken: () => true, freeze: true } });
        expect(byTestId(mpt.firstRender, 'token-frozen-by-account')).toHaveLength(0);
        expect(frozenBox(mpt.sheet)).toHaveLength(0);
    });

    it('a line with an own freeze still has no "Remove" (issue 718)', async () => {
        const { sheet } = await openSheet({ token: { balance: '0' }, line: ledgerLine({ balance: '0' }) });
        expect(frozenBox(sheet)).toHaveLength(1);
        expect(byTestId(sheet.render(), 'line-remove-button')[0].props.isDisabled).toBe(true);
    });
});

/* The dialog ==================================================================== */
describe('a tap on "Unfreeze": the explanation, with Cancel and Proceed', () => {
    it('shows a warning with the explanation and two buttons; nothing is made or sent yet', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockClear();

        sheet.onUnfreezePress();

        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(dialog()).toMatchObject({
            testID: 'token-unfreeze-alert',
            type: 'warning',
            title: 'asset.unfreezeTrustLine',
            text: `asset.unfreezeExplanation ${JSON.stringify({ currency: 'FRZ', address: PEER })}`,
        });
        expect(dialog().buttons.map((button: any) => [button.testID, button.text, button.type])).toEqual([
            ['token-unfreeze-cancel-button', 'global.cancel', 'dismiss'],
            ['token-unfreeze-proceed-button', 'global.proceed', 'continue'],
        ]);

        expect(LedgerService.getFilteredAccountLine).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
    });

    it('Cancel only closes the dialog: it has no action, and nothing is made or sent', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockClear();

        sheet.onUnfreezePress();
        const cancel = dialogButton('token-unfreeze-cancel-button');
        expect(cancel.onPress).toBeUndefined();
        await flush();

        expect(LedgerService.getFilteredAccountLine).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: true });
        // the sheet is as it was
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('says that a deep freeze goes with it, for a line with an own deep freeze', async () => {
        const { sheet } = await openSheet({ line: ledgerLine({ deep_freeze: true }) });
        sheet.onUnfreezePress();
        expect(dialog().text.split('\n\n')).toEqual([
            `asset.unfreezeExplanation ${JSON.stringify({ currency: 'FRZ', address: PEER })}`,
            `asset.unfreezeExplanationDeepFreeze ${JSON.stringify({ currency: 'FRZ' })}`,
        ]);
    });

    it('warns an account with No Freeze that there is no way back; it is not refused', async () => {
        const { sheet } = await openSheet({ accountFlags: { noFreeze: true } });
        expect(frozenBox(sheet)).toHaveLength(1);
        sheet.onUnfreezePress();
        expect(dialog().text.split('\n\n')).toEqual([
            `asset.unfreezeExplanation ${JSON.stringify({ currency: 'FRZ', address: PEER })}`,
            'asset.unfreezeExplanationNoFreeze',
        ]);
        expect(dialogButton('token-unfreeze-proceed-button').onPress).toBe(sheet.unfreezeTrustLine);
    });
});

/* Proceed ==================================================================== */
describe('Proceed: one TrustSet into the normal review screen', () => {
    const proceed = async (sheet: any) => {
        sheet.onUnfreezePress();
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
    };

    it('reads the line from the ledger again and builds the TrustSet from that line', async () => {
        // the sheet opened on a line with a limit of 0; the limit changed before Proceed
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockClear();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(ledgerLine({ limit: '1234567.891' }));

        await proceed(sheet);

        expect(LedgerService.getFilteredAccountLine).toHaveBeenCalledTimes(1);
        expect(LedgerService.getFilteredAccountLine).toHaveBeenCalledWith(ACCOUNT, { issuer: PEER, currency: 'FRZ' });

        // exactly this, and no other field: no QualityIn / QualityOut, no flag for No Ripple
        expect(Payload.build).toHaveBeenCalledTimes(1);
        expect((Payload.build as jest.Mock).mock.calls[0][0]).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'FRZ', issuer: PEER, value: '1234567.891' },
            Flags: tfClearFreeze,
        });

        // the review screen of every transaction, as "Remove" opens it
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
        const [screen, props, options] = (Navigator.showModal as jest.Mock).mock.calls[0];
        expect(screen).toBe('ReviewTransaction');
        expect(props.payload).toEqual({ payloadOf: (Payload.build as jest.Mock).mock.calls[0][0] });
        expect(props.onResolve).toBe(sheet.onUnfreezeResolve);
        expect(props.onClose).toBe(sheet.onReviewScreenClose);
        expect(options).toEqual({ modalPresentationStyle: 'overCurrentContext' });
        expect(sheet.state).toMatchObject({ isUnfreezing: true, isReviewScreenVisible: true });
    });

    it('lifts an own deep freeze in the same TrustSet', async () => {
        const { sheet } = await openSheet({ line: ledgerLine({ deep_freeze: true }) });
        await proceed(sheet);
        expect((Payload.build as jest.Mock).mock.calls[0][0]).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'FRZ', issuer: PEER, value: '0' },
            // eslint-disable-next-line no-bitwise
            Flags: tfClearFreeze | tfClearDeepFreeze,
        });
    });

    it('a deep freeze of the other account is not the business of this TrustSet', async () => {
        const { sheet } = await openSheet({ line: ledgerLine({ deep_freeze_peer: true, freeze_peer: true }) });
        await proceed(sheet);
        expect((Payload.build as jest.Mock).mock.calls[0][0].Flags).toBe(tfClearFreeze);
    });

    it('the freeze is gone since the sheet opened: nothing to sign, and the button goes away', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(ledgerLine({ freeze: false }));

        await proceed(sheet);

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Toast).toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: false });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('no answer of the node: an alert, nothing to sign, the button stays', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(undefined);

        await proceed(sheet);

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'asset.failedUnfreeze');
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: true });
    });

    it('a second Proceed while the first is at work makes no second transaction', async () => {
        const { sheet } = await openSheet();
        sheet.onUnfreezePress();
        const { onPress } = dialogButton('token-unfreeze-proceed-button');
        onPress();
        onPress();
        await flush();
        expect(Payload.build).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    });
});

/* The result ==================================================================== */
describe('after the review screen', () => {
    const toReview = async () => {
        const opened = await openSheet();
        opened.sheet.onUnfreezePress();
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
        return opened.sheet;
    };

    it('a validated result: the sheet says so and closes', async () => {
        const sheet = await toReview();
        sheet.onUnfreezeResolve({ TransactionResult: { success: true } });
        await flush();
        expect(Toast).toHaveBeenCalledWith('asset.successUnfrozen');
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('TokenSettings');
        expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: false });
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('a refused transaction: an alert, and the sheet stays with the button', async () => {
        const sheet = await toReview();
        sheet.onUnfreezeResolve({ TransactionResult: { success: false } });
        await flush();
        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'asset.failedUnfreeze');
        expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
        expect(Toast).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: true });
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('the review screen was closed without a signature: the sheet is back as it was', async () => {
        const sheet = await toReview();
        sheet.onReviewScreenClose();
        await flush();
        expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
        expect(Toast).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: true });
        expect(frozenBox(sheet)).toHaveLength(1);
    });
});
