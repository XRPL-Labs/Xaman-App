/**
 * "Unfreeze" with the real dialog (issue 746): the sheet gives its dialog to the alert overlay of the app, and
 * the test taps the buttons that the overlay renders. Two fast taps on Proceed must give one transaction: the
 * overlay closes one time, and its answer comes one time.
 */
import { Navigator } from '@common/helpers/navigator';
import { Payload } from '@common/libs/payload';
import LedgerService from '@services/LedgerService';

import AlertOverlay from '@screens/Overlay/Alert/AlertOverlay';

import TokenSettingsOverlay from '../TokenSettingsOverlay';

// an animation ends when the test says so
const mockAnimations: (() => void)[] = [];
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    ScrollView: 'ScrollView',
    Platform: { OS: 'android', select: (options: any) => options.android ?? options.default },
    Alert: { alert: jest.fn() },
    StyleSheet: { flatten: (style: any) => Object.assign({}, ...[].concat(style)) },
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    InteractionManager: { runAfterInteractions: (task: () => void) => task() },
    Animated: {
        View: 'AnimatedView',
        Value: class {
            interpolate() {
                return 'value';
            }
        },
        timing: () => ({}),
        spring: () => ({}),
        parallel: () => ({
            start: (done?: () => void) => {
                if (done) mockAnimations.push(done);
            },
        }),
    },
}));
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen', overCurrentContext: 'overCurrentContext' },
    OptionsModalTransitionStyle: { coverVertical: 'coverVertical' },
}));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({
    AnimatedAndroidPaneCard: 'PaneCard', androidPaneCardWrapsChildren: () => false,
}));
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
        getAccountInfo: jest.fn(() => Promise.resolve(undefined)),
        getGatewayBalances: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { hasSwap: () => false, send: jest.fn(), getNetwork: jest.fn(), getNativeAsset: () => 'XAH' },
}));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { action: jest.fn() } }));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: {
        row: { flexDirection: 'row' },
        flex1: { flex: 1 },
        paddingRightSml: { paddingRight: 10 },
        paddingSml: { padding: 20 },
        h5: {},
        p: {},
    },
    AppSizes: { screen: { width: 400, height: 800 } },
}));
jest.mock('../styles', () => ({ __esModule: true, default: {} }));

/* Helpers ==================================================================== */
const ACCOUNT = 'rAccountThatFrozeTheLine';
const PEER = 'rOtherAccountOfTheLine';
const tfClearFreeze = 0x00200000;

const LINE = {
    account: PEER,
    currency: 'FRZ',
    balance: '-10',
    limit: '0',
    limit_peer: '1000',
    freeze: true,
    freeze_peer: false,
    deep_freeze: false,
    deep_freeze_peer: false,
};

const findAll = (node: any, type: string): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
    return [...(node.type === type ? [node] : []), ...findAll(node.props?.children, type)];
};
const flush = async () => {
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};
/** every animation that waits ends now (and those that start because of it) */
const endAnimations = async () => {
    while (mockAnimations.length) {
        mockAnimations.shift()!();
        // eslint-disable-next-line no-await-in-loop
        await flush();
    }
};

/** The sheet with a tap on "Unfreeze", and the dialog that it asked for as the real overlay of the app. */
const sheetWithDialog = async () => {
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(LINE);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue({ state: 'line', line: LINE });
    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: {} },
        token: {
            id: 'row',
            balance: '-10',
            freeze: true,
            obligation: false,
            currency: { issuer: PEER, currencyCode: 'FRZ' },
            isMPToken: () => false,
            isLiquidityPoolToken: () => false,
            isIssuerSide: () => true,
        },
    } as any);
    sheet.setState = (change: any, done?: () => void) => {
        sheet.state = { ...sheet.state, ...change };
        if (done) done();
    };
    sheet.componentDidMount();
    await flush();
    mockAnimations.length = 0;

    sheet.onUnfreezePress();
    await flush();
    expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);

    const alert: any = new AlertOverlay((Navigator.showAlertModal as jest.Mock).mock.calls[0][0]);
    const buttons = findAll(alert.render(), 'Button');
    const button = (testID: string) => buttons.find((found) => found.props.testID === testID);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();
    return {
        sheet,
        proceed: button('token-unfreeze-proceed-button'),
        cancel: button('token-unfreeze-cancel-button'),
    };
};

beforeEach(() => {
    mockAnimations.length = 0;
    jest.clearAllMocks();
});

/* Tests ==================================================================== */
it('the overlay renders the two buttons of the sheet', async () => {
    const { proceed, cancel } = await sheetWithDialog();
    expect(proceed.props.label).toBe('global.proceed');
    expect(cancel.props.label).toBe('global.cancel');
});

it('two fast taps on Proceed, and one on Cancel: one line read, one TrustSet, one review screen', async () => {
    const { sheet, proceed, cancel } = await sheetWithDialog();

    proceed.props.onPress();
    proceed.props.onPress();
    cancel.props.onPress();

    // the overlay goes away one time; nothing happens before it is gone
    expect(mockAnimations).toHaveLength(1);
    expect(LedgerService.getFilteredAccountLineState).not.toHaveBeenCalled();
    expect(Payload.build).not.toHaveBeenCalled();

    await endAnimations();

    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(Navigator.dismissOverlay).toHaveBeenCalledWith('Alert');
    expect(LedgerService.getFilteredAccountLineState).toHaveBeenCalledTimes(1);
    expect(Payload.build).toHaveBeenCalledTimes(1);
    expect((Payload.build as jest.Mock).mock.calls[0][0]).toEqual({
        TransactionType: 'TrustSet',
        Account: ACCOUNT,
        LimitAmount: { currency: 'FRZ', issuer: PEER, value: '0' },
        Flags: tfClearFreeze,
    });
    expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    expect(sheet.state).toMatchObject({ isUnfreezing: true, isReviewScreenVisible: true });
});

it('Cancel first, then Proceed while the dialog goes away: nothing is read, made or sent', async () => {
    const { sheet, proceed, cancel } = await sheetWithDialog();

    cancel.props.onPress();
    proceed.props.onPress();
    await endAnimations();

    expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    expect(LedgerService.getFilteredAccountLineState).not.toHaveBeenCalled();
    expect(Payload.build).not.toHaveBeenCalled();
    expect(Navigator.showModal).not.toHaveBeenCalled();
    expect(sheet.state).toMatchObject({ isUnfreezing: false, isReviewScreenVisible: false, canUnfreeze: true });
});
