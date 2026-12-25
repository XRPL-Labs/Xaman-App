import React from 'react';
import { binary, XrplDefinitions } from 'xrpl-accountlib';

import Localize from '@locale';
import NetworkService from '@services/NetworkService';
import { BackendService } from '@services';
import { Navigator } from '@common/helpers/navigator';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { PseudoTransactionTypes } from '@common/libs/ledger/types/enums';
import { transactionHasCriticalDelegation } from '@common/libs/ledger/utils/delegationDetails';

import { resolveScamSignRequest } from '../scamRejectAction';
import ReviewStep from '../Steps/Review/ReviewStep';

jest.mock('@services/NetworkService');
jest.mock('@services', () => ({
    BackendService: { auditTrail: jest.fn() },
    LedgerService: {},
    PushNotificationsService: { emit: jest.fn() },
    ResolverService: {},
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { value: (name: string) => name, getImageIfLightModeIfDarkMode: () => 'image' },
}));
jest.mock('@components/General', () => ({
    Button: 'Button', InfoMessage: 'InfoMessage', JsonTree: 'JsonTree',
    KeyboardAwareScrollView: 'KeyboardAwareScrollView', ScreenReaderAnnouncement: 'ScreenReaderAnnouncement',
    Spacer: 'Spacer', SwipeButton: 'SwipeButton',
}));
jest.mock('@components/Modules', () => ({ AccountPicker: 'AccountPicker' }));
jest.mock('@components/Modules/ReviewTransaction', () => ({
    AppInfo: 'AppInfo', SignerLabel: 'SignerLabel', SignForAccount: 'SignForAccount',
}));
jest.mock('@screens/Modal/ReviewTransaction/Shared', () => ({ ReviewHeader: 'ReviewHeader' }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { currentModal: jest.fn(), showModal: jest.fn(), showAlertModal: jest.fn() },
}));
jest.mock('react-native-navigation', () => ({
    Navigation: { dismissModal: jest.fn(async () => undefined) },
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen' },
}));
jest.mock('@common/libs/payload', () => ({ Payload: { build: jest.fn((tx) => tx) } }));
jest.mock('../scamRejectAction', () => ({
    ...jest.requireActual('../scamRejectAction'),
    resolveScamSignRequest: jest.fn(),
}));
jest.mock('../Steps/Review/Templates/genuine', () => new Proxy({}, {
    get: (_target, name) => (typeof name === 'string' && /^[A-Z]/.test(name) ? `${name}Template` : undefined),
}));
jest.mock('../Steps/Review/Templates/pseudo', () => ({ SignIn: 'SignInTemplate' }));
jest.mock('../Steps/Review/Templates/fallback', () => ({ FallbackTemplate: 'FallbackTemplate' }));
jest.mock('../Steps/Review/ExtraFields', () => ({ __esModule: true, default: 'ExtraFields' }));
jest.mock('../Steps/Review/RemitCostsCaution', () => ({ __esModule: true, default: 'RemitCostsCaution' }));
jest.mock('../Steps/Review/styles', () => ({}));
jest.mock('@theme', () => ({ AppStyles: {} }));

const A = 'rKymSQrwRF8DcwEzyAgNLMaaSKYSMfJNDY';
const B = 'rJhJRkh1cuG7T8biiGtMDNVVjYpAY71r9D';
const common = { Account: A, Fee: '12', Sequence: 1 };
const token = { currency: 'USD', issuer: B, value: '1' };
const inner = (transaction: Record<string, any>) => ({
    RawTransaction: { ...transaction, Fee: '0', SigningPubKey: '', Flags: 0x40000000 },
});
const payment = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1000000' };
const setRegularKey = { ...common, TransactionType: 'SetRegularKey', RegularKey: B };
const delegateSet = (permission: string) => ({
    ...common, TransactionType: 'DelegateSet', Authorize: B,
    Permissions: [{ Permission: { PermissionValue: permission } }],
});

// name → [transaction JSON (undefined: the SignIn pseudo transaction), changes account control, critical delegation]
const requests: Record<string, [Record<string, any> | undefined, boolean, boolean]> = {
    'Payment XRP': [payment, false, false],
    'Payment token with SendMax': [{ ...payment, Amount: token, SendMax: '1000000' }, false, false],
    OfferCreate: [{ ...common, TransactionType: 'OfferCreate', TakerGets: '1000000', TakerPays: token }, false, false],
    EscrowCreate: [
        { ...common, TransactionType: 'EscrowCreate', Destination: B, Amount: '1', FinishAfter: 1 }, false, false,
    ],
    CheckCreate: [{ ...common, TransactionType: 'CheckCreate', Destination: B, SendMax: '1' }, false, false],
    TrustSet: [{ ...common, TransactionType: 'TrustSet', LimitAmount: token }, false, false],
    SetRegularKey: [setRegularKey, true, false],
    SignerListSet: [{
        ...common, TransactionType: 'SignerListSet', SignerQuorum: 1,
        SignerEntries: [{ SignerEntry: { Account: B, SignerWeight: 1 } }],
    }, true, false],
    'Batch with an inner SetRegularKey': [{
        ...common, TransactionType: 'Batch', Flags: 65536,
        RawTransactions: [inner(payment), inner(setRegularKey)],
    }, true, false],
    'Batch with only Payments': [{
        ...common, TransactionType: 'Batch', Flags: 65536,
        RawTransactions: [inner(payment), inner({ ...payment, Amount: '2' })],
    }, false, false],
    'Batch with an inner DelegateSet': [{
        ...common, TransactionType: 'Batch', Flags: 65536,
        RawTransactions: [inner(payment), inner(delegateSet('TrustSet'))],
    }, true, false],
    // a critical permission also has the red slider and the question of the delegation itself (not marked too)
    'DelegateSet critical': [delegateSet('Payment'), true, true],
    'DelegateSet not critical': [delegateSet('TrustSet'), true, false],
    SignIn: [undefined, false, false],
};
const names = Object.keys(requests);
const matrix = names.flatMap((name) => [[name, true], [name, false]] as [string, boolean][]);

const elements = (value: any): any[] => {
    if (Array.isArray(value)) return value.flatMap(elements);
    if (!React.isValidElement(value)) return [];
    return [value, ...elements((value.props as any).children)];
};
const texts = (value: any): string[] => elements(value)
    .flatMap((node) => React.Children.toArray(node.props.children))
    .filter((child): child is string => typeof child === 'string');

const NETWORK_COLOR = '#network';

const setup = (
    name: string,
    marked: boolean | undefined,
    { developerMode = false, risk }: { developerMode?: boolean; risk?: any } = {},
) => {
    const [json] = requests[name];
    const transaction = json
        ? TransactionFactory.fromJson({ ...json } as any)
        : TransactionFactory.getPseudoTransaction({} as any, PseudoTransactionTypes.SignIn);
    const onAccept = jest.fn();
    const source = { address: A };
    const step = new ReviewStep({}) as any;
    step.context = {
        accounts: [source], source, transaction, onAccept, onClose: jest.fn(), setSource: jest.fn(),
        isReady: true, isLoading: false,
        coreSettings: { developerMode, network: { color: NETWORK_COLOR } },
        payload: {
            meta: { uuid: 'uuid' },
            ...(typeof marked === 'boolean' ? { risk: { __warn_user: marked, ...risk } } : {}),
        },
    };
    jest.spyOn(step, 'setState').mockImplementation((value: any) => { Object.assign(step.state, value); });
    const view = () => {
        const all = elements(step.render());
        const byTestId = (testID: string) => all.filter((node) => node.props.testID === testID);
        return {
            all,
            text: texts(step.render()),
            block: byTestId('danger-type-warning'),
            scamBlock: byTestId('scam-danger-warning'),
            slider: byTestId('accept-button'),
            answer: (label: string) => all.find((node) => node.type === 'Button' && node.props.label === label),
        };
    };
    const answerNo = () => view().answer(Localize.t('payloadRiskWarning.no')).props.onPress();
    return { step, transaction, onAccept, view, answerNo };
};
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(NetworkService, 'getNetworkDefinitions')
        .mockReturnValue(new XrplDefinitions(binary.DEFAULT_DEFINITIONS));
    (resolveScamSignRequest as jest.Mock).mockResolvedValue({ isScam: false });
});
afterEach(() => jest.restoreAllMocks());

describe('the "Security sensitive" warning: only for a marked request that changes account control', () => {
    it.each(names)('the test request "%s" is what its name says', (name) => {
        const [json, , critical] = requests[name];
        const { transaction } = setup(name, false);
        expect(transaction.Type).toBe(json ? json.TransactionType : 'SignIn');
        expect(transactionHasCriticalDelegation(transaction as any)).toBe(critical);
    });

    it.each(matrix)('%s, marked by the platform: %s', async (name, marked) => {
        const [, control, critical] = requests[name];
        const { step, onAccept, view, answerNo } = setup(name, marked);
        step.componentDidMount();
        await flush();

        // the risk questions: for every marked request, as before
        expect(step.state.riskMustWarnUser).toBe(marked);
        expect(step.state.riskQuestionStage).toBe(marked ? 0 : undefined);
        if (marked) {
            const questions = [
                'isSomeonePromising', 'isSomeoneSupport', 'isSomeoneTeam', 'areYouAwareThatNonReversible',
            ].map((key) => Localize.t(`payloadRiskWarning.${key}`));
            questions.forEach((question, stage) => {
                const before = view();
                expect(before.text).toContain(question);
                // no review, no slider and no warning block while the questions are open
                expect(before.slider).toHaveLength(0);
                expect(before.block).toHaveLength(0);
                answerNo();
                expect(step.state.riskQuestionStage).toBe(stage + 1);
            });
            expect(step.state.riskUserWarnedAccepted).toBe(true);
            expect(BackendService.auditTrail).toHaveBeenCalledTimes(4);
        }

        const review = view();
        // the note after the questions stays for every marked request
        expect(review.text.includes(Localize.t('payloadRiskWarning.postAcceptedHeader'))).toBe(marked);

        const warning = marked && control;
        expect(review.block).toHaveLength(warning ? 1 : 0);
        expect(review.text.includes(Localize.t('payload.dangerTypeTitle'))).toBe(warning);
        expect(review.text.includes(Localize.t('payload.dangerTypeBody'))).toBe(warning);
        expect(review.scamBlock).toHaveLength(0);

        expect(review.slider).toHaveLength(1);
        const slider = review.slider[0].props;
        expect(slider.color).toBe(warning || critical ? '$red' : undefined);
        expect(step.getSwipeButtonColor()).toBe(slider.color);
        expect(slider.isDisabled).toBe(false);
        // the screen reader button of the slider uses this same handler
        expect(slider.onSwipeSuccess).toBe(warning ? step.onDangerTypeAcceptSwipe : onAccept);
        expect(slider.onSwipeSuccess).not.toBe(step.onScamAcceptSwipe);
    });

    it.each(names)('%s without risk data from the platform: as not marked', async (name) => {
        const [, , critical] = requests[name];
        const { step, onAccept, view } = setup(name, undefined);
        step.componentDidMount();
        await flush();
        expect(step.state.riskMustWarnUser).toBe(false);
        const review = view();
        expect(review.block).toHaveLength(0);
        expect(review.slider[0].props.color).toBe(critical ? '$red' : undefined);
        expect(review.slider[0].props.onSwipeSuccess).toBe(onAccept);
    });

    it.each(matrix)('developer mode, %s, marked: %s → no questions, the same warning rule', async (name, marked) => {
        const [, control, critical] = requests[name];
        const { step, onAccept, view } = setup(name, marked, { developerMode: true });
        step.componentDidMount();
        await flush();
        expect(step.state.riskMustWarnUser).toBe(false);
        const review = view();
        const warning = marked && control;
        expect(review.block).toHaveLength(warning ? 1 : 0);
        expect(review.slider[0].props.color).toBe(warning || critical ? '$red' : NETWORK_COLOR);
        expect(review.slider[0].props.onSwipeSuccess).toBe(warning ? step.onDangerTypeAcceptSwipe : onAccept);
    });

    it.each(['Payment XRP', 'Payment token with SendMax', 'SetRegularKey', 'DelegateSet not critical'])(
        '%s: other risk values of the platform do not make the warning', async (name) => {
            const [, control] = requests[name];
            const unmarked = setup(name, false, { developerMode: true, risk: { score: 99, other: true } });
            expect(unmarked.view().block).toHaveLength(0);
            const marked = setup(name, true, { developerMode: true, risk: { score: 0, other: false } });
            expect(marked.view().block).toHaveLength(control ? 1 : 0);
        },
    );

    it('the answer "Yes" to a risk question keeps the review closed (as before), also for a Payment', async () => {
        const { step, view } = setup('Payment token with SendMax', true);
        step.componentDidMount();
        await flush();
        view().answer(Localize.t('payloadRiskWarning.yes')).props.onPress();
        expect(step.state.riskQuestionStage).toBe(-1);
        expect(step.state.riskUserWarnedAccepted).toBe(false);
        const after = view();
        expect(after.slider).toHaveLength(0);
        expect(after.block).toHaveLength(0);
        expect(after.text).toContain(Localize.t('payloadRiskWarning.ifSomeoneThenScam'));
        expect(BackendService.auditTrail).toHaveBeenCalledWith(A, expect.objectContaining({ answer: 'YES (!!!)' }));
    });

    it.each(matrix)('a scam counterparty comes first: %s, marked: %s', async (name, marked) => {
        (resolveScamSignRequest as jest.Mock).mockResolvedValue({ isScam: true });
        const { step, view } = setup(name, marked, { developerMode: true });
        step.componentDidMount();
        await flush();
        expect(step.state.isScamCounterpart).toBe(true);
        const review = view();
        expect(review.scamBlock).toHaveLength(1);
        expect(review.block).toHaveLength(0);
        expect(review.slider[0].props.color).toBe('$red');
        expect(review.slider[0].props.onSwipeSuccess).toBe(step.onScamAcceptSwipe);
    });

    it('the extra question at the swipe of a marked key change: Continue accepts, Cancel only closes', async () => {
        const { step, onAccept, view } = setup('SetRegularKey', true, { developerMode: true });
        step.componentDidMount();
        await flush();
        view().slider[0].props.onSwipeSuccess();
        expect(onAccept).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        const alert = (Navigator.showAlertModal as jest.Mock).mock.calls[0][0];
        expect(alert.text).toBe(Localize.t('payload.dangerTypeConfirm'));
        expect(alert.buttons.map((button: any) => button.testID))
            .toEqual(['danger-type-accept-continue-button', 'danger-type-accept-cancel-button']);
        expect(alert.buttons[1].onPress).toBeUndefined();
        alert.buttons[0].onPress();
        expect(onAccept).toHaveBeenCalledTimes(1);
    });

    it('a marked Payment: the swipe accepts with no extra question', async () => {
        const { step, onAccept, view } = setup('Payment token with SendMax', true, { developerMode: true });
        step.componentDidMount();
        await flush();
        view().slider[0].props.onSwipeSuccess();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(onAccept).toHaveBeenCalledTimes(1);
    });
});
