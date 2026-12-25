/**
 * The token sheet: "Unfreeze" for a line that the account itself froze (issue 746).
 *
 *   which lines get the button   own freeze: yes; frozen by the other account only: no; not frozen: no
 *   the dialog                   the line is read from the ledger first: the explanation tells the facts of
 *                                that line (the side of the account, a deep freeze), with Cancel / Proceed;
 *                                Cancel makes and sends nothing
 *   no freeze to lift            "not frozen" and the button goes away; no answer of the node: an alert, and
 *                                the button stays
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
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/**
 * What the node says about the line from now on: a line, no line of the account (`undefined`: no entry, or the
 * side of the account is in the default state), or nothing ('unknown': an error, no answer).
 */
const ledgerHas = (line: object | undefined | 'unknown') => {
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(line === 'unknown' ? undefined : line);
    let state: object = { state: 'none' };
    if (line === 'unknown') state = { state: 'unknown' };
    else if (line) state = { state: 'line', line };
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue(state);
};
const lineReads = () => (LedgerService.getFilteredAccountLineState as jest.Mock).mock.calls;

/** The sheet as a mounted component: its state changes at once, as the tests read it. */
const openSheet = async (options: { token?: object; line?: object | undefined; accountFlags?: object } = {}) => {
    ledgerHas('line' in options ? options.line : ledgerLine());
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
/** A tap on "Unfreeze", and the answers of the node to it. */
const press = async (sheet: any) => {
    sheet.onUnfreezePress();
    await flush();
};
const text = (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key);
const ISSUER_SIDE = text('asset.unfreezeExplanation', { currency: 'FRZ', address: PEER });
const HOLDER_SIDE = text('asset.unfreezeExplanationHolder', { currency: 'FRZ', address: PEER });
// a line of a holder that froze its own side: it holds the token of the other account
const holderLine = (values: object = {}) => ledgerLine({ balance: '10', limit: '1000', limit_peer: '0', ...values });

beforeEach(() => {
    jest.clearAllMocks();
    (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(undefined);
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
    it('reads the line, then shows a warning with the explanation and two buttons; nothing is made yet', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();

        await press(sheet);

        // the facts of the dialog come from the ledger of this moment
        expect(lineReads()).toEqual([[ACCOUNT, { issuer: PEER, currency: 'FRZ' }]]);
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(dialog()).toMatchObject({
            testID: 'token-unfreeze-alert',
            type: 'warning',
            title: 'asset.unfreezeTrustLine',
            text: ISSUER_SIDE,
        });
        expect(dialog().buttons.map((button: any) => [button.testID, button.text, button.type])).toEqual([
            ['token-unfreeze-cancel-button', 'global.cancel', 'dismiss'],
            ['token-unfreeze-proceed-button', 'global.proceed', 'continue'],
        ]);

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        // the button of the sheet is free again: Cancel leaves nothing behind
        expect(sheet.state.isUnfreezing).toBe(false);
    });

    it('Cancel only closes the dialog: it has no action, and nothing is made or sent', async () => {
        const { sheet } = await openSheet();

        await press(sheet);
        const cancel = dialogButton('token-unfreeze-cancel-button');
        expect(cancel.onPress).toBeUndefined();
        await flush();

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: true });
        // the sheet is as it was
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('says that a deep freeze goes with it, for a line with an own deep freeze', async () => {
        const { sheet } = await openSheet({ line: ledgerLine({ deep_freeze: true }) });
        await press(sheet);
        expect(dialog().text.split('\n\n')).toEqual([
            ISSUER_SIDE,
            text('asset.unfreezeExplanationDeepFreeze', { currency: 'FRZ' }),
        ]);
    });

    it('a tap before the first answer of the node: the dialog waits for the line, with its deep freeze', async () => {
        // the stored row knows no deep freeze, and the read of the sheet at its start gets no answer yet
        ledgerHas(ledgerLine({ deep_freeze: true }));
        (LedgerService.getFilteredAccountLine as jest.Mock).mockReturnValue(new Promise(() => {}));
        let answer: (state: object) => void = () => {};
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        const sheet: any = new TokenSettingsOverlay({
            account: { address: ACCOUNT, flags: {} },
            token: tokenRow(),
        } as any);
        sheet.setState = (change: any, done?: () => void) => {
            sheet.state = { ...sheet.state, ...change };
            if (done) done();
        };
        sheet.componentDidMount();
        await flush();
        expect(sheet.state.latestLine).toBeUndefined();
        // the box is there from the stored row
        expect(frozenBox(sheet)).toHaveLength(1);

        await press(sheet);

        // no dialog on the facts of the stored row: the button waits for the ledger
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(frozenBox(sheet)[0].props.isActionButtonLoading).toBe(true);
        // a second tap while it waits does nothing
        await press(sheet);
        expect(lineReads()).toHaveLength(1);

        answer({ state: 'line', line: ledgerLine({ deep_freeze: true }) });
        await flush();

        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(dialog().text.split('\n\n')).toEqual([
            ISSUER_SIDE,
            text('asset.unfreezeExplanationDeepFreeze', { currency: 'FRZ' }),
        ]);
        expect(frozenBox(sheet)[0].props.isActionButtonLoading).toBe(false);

        // and the transaction says what the dialog said
        ledgerHas(ledgerLine({ deep_freeze: true }));
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
        // eslint-disable-next-line no-bitwise
        expect((Payload.build as jest.Mock).mock.calls[0][0].Flags).toBe(tfClearFreeze | tfClearDeepFreeze);
    });

    it('the side of a holder: the explanation of what its own freeze does, not that of an issuer', async () => {
        const { sheet } = await openSheet({
            token: { balance: '10', limit: '1000', limit_peer: '0', isIssuerSide: () => false },
            line: holderLine(),
        });
        await press(sheet);
        expect(dialog().text).toBe(HOLDER_SIDE);
    });

    it('the side of a holder with an own deep freeze: its own second paragraph', async () => {
        const { sheet } = await openSheet({
            token: { balance: '10', limit: '1000', limit_peer: '0', isIssuerSide: () => false },
            line: holderLine({ deep_freeze: true }),
        });
        await press(sheet);
        expect(dialog().text.split('\n\n')).toEqual([
            HOLDER_SIDE,
            text('asset.unfreezeExplanationDeepFreezeHolder', { currency: 'FRZ' }),
        ]);
    });

    it('the side comes from the line of the ledger, not from the stored row', async () => {
        // the stored row is from before the account got the tokens back: it says "issuer side"
        const { sheet } = await openSheet({ token: { isIssuerSide: () => true }, line: holderLine() });
        await press(sheet);
        expect(dialog().text).toBe(HOLDER_SIDE);
    });

    it('warns an account with No Freeze that there is no way back; it is not refused', async () => {
        const { sheet } = await openSheet({ accountFlags: { noFreeze: true } });
        expect(frozenBox(sheet)).toHaveLength(1);
        await press(sheet);
        expect(dialog().text.split('\n\n')).toEqual([ISSUER_SIDE, 'asset.unfreezeExplanationNoFreeze']);
        expect(dialogButton('token-unfreeze-proceed-button').onPress).toEqual(expect.any(Function));
    });

    it('No Freeze comes from the ledger when the node answers: set since the last update of the account', async () => {
        const { sheet } = await openSheet({ accountFlags: { noFreeze: false } });
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({ account_flags: { noFreeze: true } });
        await press(sheet);
        expect(LedgerService.getAccountInfo).toHaveBeenCalledWith(ACCOUNT);
        expect(dialog().text.split('\n\n')).toEqual([ISSUER_SIDE, 'asset.unfreezeExplanationNoFreeze']);
    });

    it.each([
        ['an error', () => Promise.resolve({ error: 'actNotFound' })],
        ['no answer', () => Promise.reject(new Error('no connection'))],
        ['an answer without the flags', () => Promise.resolve({ account_data: {} })],
    ])('No Freeze from the stored account when the node gives %s', async (_, info) => {
        const { sheet } = await openSheet({ accountFlags: { noFreeze: true } });
        (LedgerService.getAccountInfo as jest.Mock).mockImplementation(info);
        await press(sheet);
        expect(dialog().text.split('\n\n')).toEqual([ISSUER_SIDE, 'asset.unfreezeExplanationNoFreeze']);
    });
});

/* Nothing to lift ==================================================================== */
describe('a tap on "Unfreeze" when the ledger has no own freeze, or says nothing', () => {
    const noDialog = () => {
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
    };

    it('the freeze is gone since the sheet opened: "not frozen", and the button goes away', async () => {
        const { sheet } = await openSheet();
        ledgerHas(ledgerLine({ freeze: false }));

        await press(sheet);

        noDialog();
        expect(Toast).toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: false });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('no line of the account any more (its side is in the default state): "not frozen", no error', async () => {
        const { sheet } = await openSheet();
        ledgerHas(undefined);

        await press(sheet);

        noDialog();
        expect(Toast).toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: false });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('no answer of the node: an alert, and the button stays (nothing is known about the line)', async () => {
        const { sheet } = await openSheet();
        ledgerHas('unknown');

        await press(sheet);

        noDialog();
        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'asset.failedUnfreeze');
        expect(Toast).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: true });
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('the read fails with an exception: the same as no answer', async () => {
        const { sheet } = await openSheet();
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockRejectedValue(new Error('no connection'));

        await press(sheet);

        noDialog();
        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'asset.failedUnfreeze');
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: true });
    });
});

/* Proceed ==================================================================== */
describe('Proceed: one TrustSet into the normal review screen', () => {
    const proceed = async (sheet: any, atProceed?: object | 'unknown' | 'none') => {
        await press(sheet);
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();
        if (atProceed) ledgerHas(atProceed === 'none' ? undefined : atProceed);
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
    };

    it('reads the line from the ledger again and builds the TrustSet from that line', async () => {
        // the sheet opened on a line with a limit of 0; the limit changed before Proceed
        const { sheet } = await openSheet();

        await proceed(sheet, ledgerLine({ limit: '1234567.891' }));

        expect(lineReads()).toEqual([[ACCOUNT, { issuer: PEER, currency: 'FRZ' }]]);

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

    it('the freeze is gone since the dialog opened: nothing to sign, and the button goes away', async () => {
        const { sheet } = await openSheet();

        await proceed(sheet, ledgerLine({ freeze: false }));

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Toast).toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: false });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('no answer of the node: an alert, nothing to sign, the button stays', async () => {
        const { sheet } = await openSheet();

        await proceed(sheet, 'unknown');

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'asset.failedUnfreeze');
        expect(Toast).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: true });
        expect(frozenBox(sheet)).toHaveLength(1);
    });

    it('no line of the account any more: "not frozen" and no button, not an error', async () => {
        const { sheet } = await openSheet();

        await proceed(sheet, 'none');

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Toast).toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(sheet.state).toMatchObject({ isUnfreezing: false, canUnfreeze: false });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('a deep freeze came since the dialog: no TrustSet that the dialog did not explain; it shows again', async () => {
        const { sheet } = await openSheet();

        await proceed(sheet, ledgerLine({ deep_freeze: true }));

        // nothing to sign yet: the dialog shows again, now with the deep freeze
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(dialog().text.split('\n\n')).toEqual([
            ISSUER_SIDE,
            text('asset.unfreezeExplanationDeepFreeze', { currency: 'FRZ' }),
        ]);
        expect(sheet.state.isUnfreezing).toBe(false);

        // Proceed of that dialog signs what it told
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
        expect(Payload.build).toHaveBeenCalledTimes(1);
        // eslint-disable-next-line no-bitwise
        expect((Payload.build as jest.Mock).mock.calls[0][0].Flags).toBe(tfClearFreeze | tfClearDeepFreeze);
    });

    it('a deep freeze went since the dialog: the dialog again, without that paragraph', async () => {
        const { sheet } = await openSheet({ line: ledgerLine({ deep_freeze: true }) });

        await proceed(sheet, ledgerLine());

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(dialog().text).toBe(ISSUER_SIDE);
    });

    it('the side of the account changed since the dialog: the dialog again, with the text of that side', async () => {
        const { sheet } = await openSheet();

        await proceed(sheet, holderLine());

        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(dialog().text).toBe(HOLDER_SIDE);
    });

    it('a tap on "Unfreeze" of the sheet while Proceed is at work does nothing', async () => {
        const { sheet } = await openSheet();
        await press(sheet);
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();
        dialogButton('token-unfreeze-proceed-button').onPress();
        sheet.onUnfreezePress();
        await flush();
        expect(lineReads()).toHaveLength(1);
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(Payload.build).toHaveBeenCalledTimes(1);
    });

    it('a second Proceed while the first is at work makes no second transaction', async () => {
        const { sheet } = await openSheet();
        await press(sheet);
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
        await press(opened.sheet);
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

/* Both sides froze the line (issue 718) ==================================================================== */
// One text names the two freezes and who lifts each one: "Unfreeze" lifts only the own freeze; the freeze of the
// other account stays, and only that account can lift it. For a holder the other account is the issuer of the
// token; for the issuing side it is a holder ("the other account", as in the dialog of that side).
describe('a line that both sides froze', () => {
    const HOLDER_ROW = { balance: '10', limit: '1000', limit_peer: '0', isIssuerSide: () => false };
    const BOTH_HOLDER = text('asset.youAndIssuerFrozeThisTrustLine', { currency: 'FRZ', unfreeze: 'asset.unfreeze' });
    const BOTH_ISSUER = text('asset.youAndOtherAccountFrozeThisTrustLine', { unfreeze: 'asset.unfreeze' });
    const ISSUER_FREEZE = text('asset.unfreezeExplanationIssuerFreeze', { currency: 'FRZ' });
    const OTHER_FREEZE = 'asset.unfreezeExplanationOtherAccountFreeze';
    const STAYS_HOLDER = text('asset.successUnfrozenIssuerFreezeStays', { currency: 'FRZ' });
    const STAYS_ISSUER = 'asset.successUnfrozenOtherAccountFreezeStays';

    it('a holder: the sheet names its own freeze and that of the issuer, from the stored row already', async () => {
        const { sheet, firstRender } = await openSheet({
            token: { ...HOLDER_ROW, freeze_peer: true },
            line: holderLine({ freeze_peer: true }),
        });
        expect(byTestId(firstRender, 'token-frozen-by-account')[0].props.label).toBe(BOTH_HOLDER);
        const [box] = frozenBox(sheet);
        expect(box.props).toMatchObject({ label: BOTH_HOLDER, actionButtonLabel: 'asset.unfreeze' });
    });

    it('a holder: a deep freeze of the issuer is a freeze of the issuer too', async () => {
        const { sheet } = await openSheet({
            token: HOLDER_ROW,
            line: holderLine({ freeze_peer: true, deep_freeze_peer: true }),
        });
        expect(frozenBox(sheet)[0].props.label).toBe(BOTH_HOLDER);
    });

    it('the issuing side: the freeze of the holder is the freeze of "the other account"', async () => {
        const { sheet } = await openSheet({ token: { freeze_peer: true }, line: ledgerLine({ freeze_peer: true }) });
        expect(frozenBox(sheet)[0].props.label).toBe(BOTH_ISSUER);
    });

    it('goes with the ledger: the other account lifted its freeze since the last list update', async () => {
        const { sheet } = await openSheet({ token: { ...HOLDER_ROW, freeze_peer: true }, line: holderLine() });
        expect(frozenBox(sheet)[0].props.label).toBe('asset.youFrozeThisTrustLine');
    });

    it('only the other account froze the line: no box, as before', async () => {
        const { sheet } = await openSheet({
            token: { ...HOLDER_ROW, freeze: false, freeze_peer: true },
            line: holderLine({ freeze: false, freeze_peer: true }),
        });
        expect(frozenBox(sheet)).toHaveLength(0);
    });

    it('the dialog of a holder says that the freeze of the issuer stays, also with an own deep freeze', async () => {
        const plain = await openSheet({ token: HOLDER_ROW, line: holderLine({ freeze_peer: true }) });
        await press(plain.sheet);
        expect(dialog().text.split('\n\n')).toEqual([HOLDER_SIDE, ISSUER_FREEZE]);

        const deep = await openSheet({ token: HOLDER_ROW, line: holderLine({ freeze_peer: true, deep_freeze: true }) });
        await press(deep.sheet);
        expect(dialog().text.split('\n\n')).toEqual([
            HOLDER_SIDE,
            text('asset.unfreezeExplanationDeepFreezeHolder', { currency: 'FRZ' }),
            ISSUER_FREEZE,
        ]);
    });

    it('the dialog of the issuing side says that the freeze of the other account stays', async () => {
        const { sheet } = await openSheet({
            line: ledgerLine({ freeze_peer: true }),
            accountFlags: { noFreeze: true },
        });
        await press(sheet);
        expect(dialog().text.split('\n\n')).toEqual([ISSUER_SIDE, OTHER_FREEZE, 'asset.unfreezeExplanationNoFreeze']);
    });

    it('the transaction is the same as for a line that only the account froze: only the own freeze', async () => {
        const { sheet } = await openSheet({ token: HOLDER_ROW, line: holderLine({ freeze_peer: true }) });
        await press(sheet);
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
        expect((Payload.build as jest.Mock).mock.calls[0][0]).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'FRZ', issuer: PEER, value: '1000' },
            Flags: tfClearFreeze,
        });
    });

    it.each([
        ['a holder', HOLDER_ROW, holderLine({ freeze_peer: true }), STAYS_HOLDER],
        ['the issuing side', {}, ledgerLine({ freeze_peer: true }), STAYS_ISSUER],
    ])('%s: after a validated result, the text says that the other freeze stays', async (
        _name,
        token,
        line,
        stays,
    ) => {
        const { sheet } = await openSheet({ token, line });
        await press(sheet);
        dialogButton('token-unfreeze-proceed-button').onPress();
        await flush();
        sheet.onUnfreezeResolve({ TransactionResult: { success: true } });
        await flush();
        expect(Toast).toHaveBeenCalledWith(stays);
        expect(Toast).not.toHaveBeenCalledWith('asset.successUnfrozen');
    });

    it('the own freeze went since the sheet opened, the freeze of the issuer is there: not "not frozen"', async () => {
        const { sheet } = await openSheet({ token: HOLDER_ROW, line: holderLine({ freeze_peer: true }) });
        ledgerHas(holderLine({ freeze: false, freeze_peer: true }));
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Toast).toHaveBeenCalledWith(STAYS_HOLDER);
        expect(Toast).not.toHaveBeenCalledWith('asset.trustLineIsNotFrozen');
        expect(frozenBox(sheet)).toHaveLength(0);
    });
});
