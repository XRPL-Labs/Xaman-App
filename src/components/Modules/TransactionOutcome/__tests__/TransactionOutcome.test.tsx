import React from 'react';
import { AccessibilityInfo, Animated, ScrollView, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { Clipboard } from '@common/helpers/clipboard';
import { Navigator } from '@common/helpers/navigator';
import { Button, ScreenReaderAnnouncement, TouchableDebounce } from '@components/General';
import Localize from '@locale';
import { StepsContext as ReviewContext } from '@screens/Modal/ReviewTransaction/Context';
import ReviewResult from '@screens/Modal/ReviewTransaction/Steps/Result';
import SubmitModal from '@screens/Modal/Submit';
import { StepsContext as SendContext } from '@screens/Send/Context';
import SendResult from '@screens/Send/Steps/Result';
import { AccountRepository, ContactRepository } from '@store/repositories';

import TransactionOutcome, { Application, Recipient, ResultMessage, TransactionID, TransactionSummary } from '..';

jest.mock('@common/helpers/navigator', () => ({
    Navigator: { mergeOptions: jest.fn(), popToRoot: jest.fn(), push: jest.fn(), dismissModal: jest.fn() },
}));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@common/libs/ledger/factory', () => ({
    ExplainerFactory: { fromInstance: () => ({ getEventsLabel: () => 'Remit' }) },
}));
jest.mock('@services/StyleService', () => ({ getCurrentTheme: () => 'light', create: (styles: object) => styles }));
jest.mock('@services/NetworkService', () => ({
    getNetwork: () => ({ name: 'Xahau Community Development Testnet' }),
    getNativeAsset: () => 'XAH',
}));
jest.mock('@services', () => ({ NetworkService: jest.requireMock('@services/NetworkService') }));
jest.mock('@store/repositories', () => ({
    ContactRepository: { query: jest.fn() },
    AccountRepository: { findBy: jest.fn() },
}));
jest.mock('@components/General', () => ({
    Button: 'Button',
    TouchableDebounce: 'TouchableDebounce',
    Avatar: 'Avatar',
    ScreenReaderAnnouncement: 'ScreenReaderAnnouncement',
    AmountText: 'AmountText',
}));

const success = { FinalResult: { success: true, code: 'tesSUCCESS' }, VerifyResult: { success: true } };
const uncertain = { ...success, VerifyResult: { success: false } };
const failed = { FinalResult: { success: false, code: 'tecPATH_DRY', message: 'fallback' } };
const address = 'rExample';
const onFinish = jest.fn();
const hash = 'AB'.repeat(32);
const payload = { getReturnURL: () => '', getApplicationName: () => 'Example', getApplicationIcon: () => 'icon' };

let tree: renderer.ReactTestRenderer;
const render = (screen: React.ReactElement) => {
    act(() => {
        tree = renderer.create(screen);
    });
    return tree.root.findByType(TransactionOutcome).props;
};
const send = (values: object) =>
    render(
        <SendContext.Provider
            value={
                {
                    payment: success,
                    token: 'XAH',
                    amount: '12.34001',
                    destination: { address, tag: 0 },
                    ...values,
                } as any
            }
        >
            <SendResult />
        </SendContext.Provider>,
    );
const review = (values: object) =>
    render(
        <ReviewContext.Provider
            value={
                {
                    payload,
                    onFinish,
                    transaction: success,
                    submitResult: { engineResult: 'tesSUCCESS' },
                    ...values,
                } as any
            }
        >
            <ReviewResult />
        </ReviewContext.Provider>,
    );
const action = () => tree.root.findByType(TouchableDebounce).props.onPress();
const close = () => tree.root.findByType(Button).props;
const text = () => tree.root.findAllByType(Text).map((node) => node.props.children);
beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => new Promise(() => {}));
    (ContactRepository.query as jest.Mock).mockReturnValue([]);
    (AccountRepository.findBy as jest.Mock).mockReturnValue({ isEmpty: () => true });
    Localize.setLocale('en');
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
    Localize.setLocale('en');
});

describe('manual Send', () => {
    it('shows a new recipient immediately and opens the address book with the exact tag, including zero', () => {
        expect(send({})).toMatchObject({ kind: 'confirmed', testID: 'send-result-view' });
        expect(tree.root.findByType(Recipient).props).toMatchObject({ address, tag: '0' });
        expect(ContactRepository.query).toHaveBeenCalledWith({ address, destinationTag: '0' });
        action();
        expect(Navigator.popToRoot).toHaveBeenCalledTimes(1);
        act(() => {
            jest.advanceTimersByTime(1000);
        });
        expect(Navigator.push).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ address, tag: '0' }));
    });
    it('shows a matching contact by name without offering a duplicate', () => {
        (ContactRepository.query as jest.Mock).mockReturnValue([{ name: 'Alex' }]);
        send({ destination: { address } });
        expect(ContactRepository.query).toHaveBeenCalledWith({ address, destinationTag: '' });
        expect(text()).toContain('Alex');
        expect(tree.root.findByType(Recipient).props.onAdd).toBeUndefined();
        close().onPress();
        expect(Navigator.popToRoot).toHaveBeenCalledTimes(1);
    });
    it('does not offer to save an own account', () => {
        (AccountRepository.findBy as jest.Mock).mockReturnValue({ isEmpty: () => false });
        send({});
        expect(tree.root.findByType(Recipient).props.onAdd).toBeUndefined();
    });
    it.each([
        [{ payment: uncertain }, 'uncertain'],
        [{ altTxTypeTo: 'Check:address', check: failed }, 'failed'],
        [
            { altTxTypeTo: 'Remit:address', remit: { ...success, MetaData: { TransactionResult: 'terQUEUED' } } },
            'queued',
        ],
        [{ payment: { ...success, FinalResult: { code: 'terQUEUED' } } }, 'queued'],
        [{ payment: { ...success, SubmitResult: { engineResult: 'terQUEUED' } } }, 'confirmed'],
    ])('selects the final result for %j', (values, kind) => {
        expect(send(values).kind).toBe(kind);
        if (kind !== 'confirmed') expect(ContactRepository.query).not.toHaveBeenCalled();
    });
    it('keeps a long Hook message intact for display and copy, with Close outside the scroll view', () => {
        const message = 'Limit reached. '.repeat(350).trim();
        send({
            payment: {
                ...failed,
                MetaData: {
                    TransactionResult: 'tecHOOK_REJECTED',
                    HookExecutions: [{ HookReturnString: Buffer.from(message).toString('hex'), HookReturnCode: 'C' }],
                },
            },
        });
        const expected = `[0] ${message} (#12)`;
        expect(tree.root.findByType(ScreenReaderAnnouncement).props.message).toBe(Localize.t('send.sendingFailed'));
        const scroll = tree.root.findByType(ScrollView);
        expect(scroll.findByType(ResultMessage).props).toMatchObject({ code: 'tecHOOK_REJECTED', message: expected });
        expect(scroll.findAllByType(Button)).toHaveLength(0);
        expect(close().testID).toBe('close-button');
        action();
        expect(Clipboard.setString).toHaveBeenCalledWith(expected);
    });
});

describe('sign requests', () => {
    it('keeps the transaction explainer and the full ledger name on confirmation', () => {
        expect(review({})).toMatchObject({ kind: 'confirmed', testID: 'success-result-view' });
        expect(tree.root.findByType(TransactionSummary).props).toEqual({
            label: 'Remit',
            network: 'Xahau Community Development Testnet',
        });
        expect(close().label).toBe('Close');
    });
    it.each([
        [{ submitResult: { engineResult: 'terQUEUED' } }, 'queued', 'send.txResultQueuedLongExplain'],
        [
            { transaction: { ...failed, MetaData: { TransactionResult: 'terQUEUED' } } },
            'queued',
            'send.txResultQueuedLongExplain',
        ],
        [{ transaction: uncertain }, 'uncertain', 'send.verificationFailedDescription'],
    ])('keeps Events guidance and the full localized explanation for %j', (values, kind, key) => {
        Localize.setLocale('de');
        expect(review(values).kind).toBe(kind);
        expect(text()).toContain(Localize.t('send.checkEventsBeforeRetry', { events: Localize.t('global.events') }));
        act(action);
        expect(text()).toContain(Localize.t(key));
        act(action);
        expect(text()).not.toContain(Localize.t(key));
    });
    it('keeps signed-only requests distinct and passes Next to the original return handler', () => {
        expect(
            review({
                payload: { ...payload, getReturnURL: () => 'example://return' },
                transaction: { hash },
                submitResult: undefined,
            }),
        ).toMatchObject({ kind: 'signed', testID: 'signed-result-view' });
        expect(tree.root.findByType(TransactionID).props.hash).toBe(hash);
        action();
        expect(Clipboard.setString).toHaveBeenCalledWith(hash);
        expect(close().label).toBe('Next');
        close().onPress();
        expect(onFinish).toHaveBeenCalledTimes(1);
    });
    it.each([{ InstanceType: 'PseudoTransaction' }, { Type: 'Batch' }])(
        'preserves the application for %j',
        (transaction) => {
            expect(
                review({ transaction, submitResult: transaction.Type ? undefined : { engineResult: 'terQUEUED' } })
                    .kind,
            ).toBe('signed');
            expect(tree.root.findByType(Application).props.name).toBe('Example');
        },
    );
    it.each(['tecPATH_DRY', 'tecPATH_PARTIAL'])('keeps localized %s errors', (code) => {
        expect(review({ transaction: { FinalResult: { code } } }).kind).toBe('failed');
        action();
        expect(Clipboard.setString).toHaveBeenCalledWith(Localize.t(`errors.${code}`));
    });
});

describe('pre-signed QR and links', () => {
    it.each([
        [true, 'terQUEUED', 'confirmed'],
        [false, 'terQUEUED', 'queued'],
        [false, 'tefMAX_LEDGER', 'failed'],
    ] as const)('honours verification %j before %s', (verified, engineResult, kind) => {
        const modal = new SubmitModal({ txblob: 'fixture' });
        modal.state = {
            step: 'result',
            submitResult: { success: true, engineResult, message: 'Node message' },
            verifyResult: { success: verified, transaction: verified ? ({ hash } as any) : undefined },
        };
        expect(render(modal.renderResult())).toMatchObject({ kind, testID: 'result-view' });
        expect(text()).toContain('Node message');
        if (verified) {
            action();
            expect(Clipboard.setString).toHaveBeenCalledWith(hash);
        }
        close().onPress();
        expect(Navigator.dismissModal).toHaveBeenCalledTimes(1);
    });
});

it('uses a single native entrance and stops it when the screen closes', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
    const animation = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() };
    const timing = jest.spyOn(Animated, 'timing').mockReturnValue(animation);
    review({});
    await act(async () => {
        await Promise.resolve();
    });
    expect(timing).toHaveBeenCalledTimes(1);
    expect(timing).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ useNativeDriver: true, isInteraction: false }),
    );
    expect(animation.start).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
    expect(animation.stop).toHaveBeenCalledTimes(1);
});

it('skips the entrance with reduced motion and keeps the CTA available', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const timing = jest.spyOn(Animated, 'timing');
    review({});
    await act(async () => {
        await Promise.resolve();
    });
    expect(timing).not.toHaveBeenCalled();
    expect(close().label).toBe('Close');
});
