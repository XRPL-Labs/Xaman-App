/**
 * Issue 617: the review stops because no account in the app can sign, and names the accounts that can.
 * With many accounts (a signer list can have 32 entries) the plain text list went out of the frame.
 *
 * Now: the accounts are account blocks (AccountElement) in a scroll view. Only the account list scrolls:
 * the (i) icon, the title, the text and the add account button are outside the scroll view, in the frame.
 */
import React from 'react';
import renderer, { act, ReactTestInstance } from 'react-test-renderer';
import { InteractionManager, PixelRatio, ScrollView, StyleSheet, Text } from 'react-native';

import * as AccountLib from 'xrpl-accountlib';

import Localize from '@locale';
import { AppScreens } from '@common/constants';

import { StepsContext } from '../Context';
import PreflightStep from '../Steps/Preflight/PreflightStep';
import SignerAccountList from '../Steps/Preflight/SignerAccountList';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');
jest.mock('@store/repositories', () => ({
    AccountRepository: { getSignableAccounts: jest.fn(), getFullAccessAccounts: jest.fn(), findOne: jest.fn() },
    CoreRepository: { getDefaultAccount: jest.fn(), getSettings: jest.fn(() => ({})) },
    NetworkRepository: { findOne: jest.fn() },
}));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { dismissModal: jest.fn(async () => undefined), push: jest.fn(), showOverlay: jest.fn() },
}));
jest.mock('@components/General', () => ({
    Button: 'Button', Icon: 'Icon', Spacer: 'Spacer', InfoMessage: 'InfoMessage',
}));
jest.mock('@components/Modules/AccountElement', () => ({ AccountElement: 'AccountElement' }));
jest.mock('@screens/Modal/ReviewTransaction/Shared', () => ({ ReviewHeader: 'ReviewHeader' }));

/* helpers ==================================================================== */
const accountOf = (seed: string) => String(AccountLib.derive.passphrase(`xaman-test-issue-617-${seed}`).address);
const signersOf = (count: number) => Array.from({ length: count }, (_, index) => accountOf(`signer-${index}`));
const multiSignAccount = accountOf('A');

let tree: renderer.ReactTestRenderer | undefined;

const show = (requiredAction: string, requiredActionData: any) => {
    const context = { transaction: undefined, payload: {}, coreSettings: {}, onClose: jest.fn() };
    act(() => {
        tree = renderer.create(
            <StepsContext.Provider value={context as any}>
                <PreflightStep />
            </StepsContext.Provider>,
        );
    });
    const step = tree!.root.findByType(PreflightStep).instance as PreflightStep;
    act(() => {
        step.setState({ requiredAction: requiredAction as any, requiredActionData });
    });
    return tree!.root;
};

const byTestId = (root: ReactTestInstance, testID: string) =>
    root.findAll((node) => node.props.testID === testID && typeof node.type !== 'string')[0] ??
    root.findAll((node) => node.props.testID === testID)[0];

const isInside = (node: ReactTestInstance, container: ReactTestInstance) => {
    let { parent } = node;
    while (parent) {
        if (parent === container) return true;
        parent = parent.parent;
    }
    return false;
};

const textOf = (node: ReactTestInstance) => [node.props.children].flat().join('');

// what the screen shows, in order: the texts of the message box and the addresses of the account blocks
const screen = (root: ReactTestInstance) => {
    const box = byTestId(root, 'preflight-accounts-message');
    const list = byTestId(root, 'preflight-accounts-list');
    const accounts = root.findAllByType('AccountElement' as any);
    const button = root.findAllByType('Button' as any);
    const messageTexts = box.findAllByType(Text).filter((node) => !isInside(node, list));

    return { box, list, accounts, button, messageTexts };
};

beforeEach(() => {
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
});
afterEach(() => {
    act(() => {
        tree?.unmount();
    });
    tree = undefined;
    Localize.setLocale('en');
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('issue 617: multi sign request that no account in the app can sign', () => {
    it.each([1, 3, 8, 32])('%i signers: one account block per signer, in order, in the scroll view', (count) => {
        const signers = signersOf(count);
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers });
        const { list, accounts } = screen(root);

        expect(root.findAllByType(ScrollView)).toHaveLength(1);
        expect(accounts.map((node) => node.props.address)).toStrictEqual(signers);
        for (const account of accounts) {
            expect(isInside(account, list)).toBe(true);
            expect(StyleSheet.flatten(account.props.containerStyle)).toMatchObject({
                backgroundColor: expect.anything(),
            });
        }
        // the addresses are not in a text any more
        for (const text of root.findAllByType(Text)) {
            for (const signer of signers) {
                expect(textOf(text)).not.toContain(signer);
            }
        }
    });

    it.each([1, 3, 8, 32])('%i signers: the icon, the title, the text and the button are not in the scroll view', (
        count,
    ) => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(count) });
        const { box, list, button, messageTexts } = screen(root);

        const header = root.findByType('ReviewHeader' as any);
        const icon = root.findByType('Icon' as any);
        const title = root.findAllByType(Text).find((node) => textOf(node) === 'No account configured')!;

        for (const node of [header, icon, title, button[0], ...messageTexts]) {
            expect(isInside(node, list)).toBe(false);
        }
        // the text and the button are in the message box, around the list
        expect(button).toHaveLength(1);
        expect(isInside(button[0], box)).toBe(true);
        expect(button[0].props).toMatchObject({ label: 'Add an account', icon: 'IconPlus', light: true });
        expect(messageTexts.map(textOf)).toStrictEqual([
            'This request can only be signed by',
            'This accounts are not present with signing access.',
        ]);
        const order = box.findAll((node) => node === list || node === button[0] || messageTexts.includes(node));
        expect(order).toStrictEqual([messageTexts[0], list, messageTexts[1], button[0]]);
    });

    it('the message box can get smaller and the list scrolls in it: the frame holds the button', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(32) });
        const { box, list } = screen(root);

        // the box shrinks in the screen; in the box only the list shrinks (and scrolls), never grows
        expect(StyleSheet.flatten(box.props.style)).toMatchObject({ flexShrink: 1 });
        expect(StyleSheet.flatten(list.props.style)).toMatchObject({ flexGrow: 0, flexShrink: 1 });
        // the other parts of the box keep their size
        for (const text of screen(root).messageTexts) {
            expect(StyleSheet.flatten(text.props.style).flexShrink ?? 0).toBe(0);
        }
    });

    it('the bottom room is as before when all fits, and it is given first when the list needs room', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(32) });
        const { box } = screen(root);
        const container = byTestId(root, 'preflight-multi-sign-signers');
        const room = byTestId(root, 'preflight-accounts-bottom-room');

        // the spacer is the last part of the content, under the message box (host views, in order)
        const hostContainer = container.findAll(
            (node) => typeof node.type === 'string' && node.props.testID === 'preflight-multi-sign-signers',
        )[0];
        const parts = (hostContainer.children as ReactTestInstance[]).map((node) => node.props.testID);
        expect(parts.slice(-2)).toStrictEqual(['preflight-accounts-message', 'preflight-accounts-bottom-room']);
        expect(isInside(room, box)).toBe(false);

        // fixed bottom padding + spacer = the bottom padding of before (padding * 5 = 150)
        const { paddingBottom } = StyleSheet.flatten(container.props.style);
        const { height, flexShrink } = StyleSheet.flatten(room.props.style);
        expect(Number(paddingBottom) + Number(height)).toBe(150);

        // the spacer shrinks first: its shrink weight is much larger than that of the box (32 blocks high)
        expect(Number(flexShrink) * Number(height)).toBeGreaterThan(1000 * 32 * 80);
        expect(StyleSheet.flatten(box.props.style).flexShrink).toBe(1);
    });

    it('the add account button closes the review and opens Add account', async () => {
        const { Navigator } = jest.requireMock('@common/helpers/navigator');
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(8) });

        await act(async () => {
            await screen(root).button[0].props.onPress();
        });

        expect(Navigator.dismissModal).toHaveBeenCalledTimes(1);
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Add, {});
    });

    it('the signer list is not known: one account block for the account of the request, the text around it', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: [] });
        const { list, accounts, messageTexts } = screen(root);

        expect(accounts.map((node) => node.props.address)).toStrictEqual([multiSignAccount]);
        expect(isInside(accounts[0], list)).toBe(true);
        expect(messageTexts.map(textOf)).toStrictEqual([
            'This is a multi sign request for',
            'Only the signers of this account can sign it, and none of them is present with signing access.',
        ]);
    });

    it('a translation keeps its text: the accounts go in the place of its placeholder (Dutch)', () => {
        Localize.setLocale('nl');
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(3) });
        const { accounts, messageTexts } = screen(root);

        expect(accounts).toHaveLength(3);
        expect(messageTexts.map(textOf)).toStrictEqual([
            'Dit verzoek kan alleen worden ondertekend door',
            'Deze accounts zijn niet aanwezig met tekenrechten.',
        ]);
    });
});

describe('issue 617: forced signers of the request that are not in the app (same message)', () => {
    it.each([1, 3, 8, 32])('%i forced signers: account blocks in the scroll view, the button outside it', (count) => {
        const forcedSigners = signersOf(count);
        const root = show('FORCED_SIGNER', { forcedSigners });
        const { list, accounts, button } = screen(root);

        expect(byTestId(root, 'preflight-forced-signers')).toBeDefined();
        expect(accounts.map((node) => node.props.address)).toStrictEqual(forcedSigners);
        expect(accounts.every((account) => isInside(account, list))).toBe(true);
        expect(isInside(button[0], list)).toBe(false);
    });
});

describe('unchanged: no account in the app at all', () => {
    it('shows the message with the add account button, no account list', () => {
        const root = show('ADD_ACCOUNTS', undefined);

        expect(root.findAllByType(ScrollView)).toHaveLength(0);
        expect(root.findByType('InfoMessage' as any).props).toMatchObject({
            label: Localize.t('global.pleaseAddAccountToSignTheTransaction'),
            actionButtonLabel: 'Add an account',
        });
    });
});

describe('issue 617: the list shows that there are more accounts', () => {
    // the list as the screen lays it out: visible height, height of all blocks, scroll position
    const layout = (root: ReactTestInstance, visible: number, content: number, offset = 0) => {
        const list = root.findByType(ScrollView);
        act(() => {
            list.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: visible } } });
            list.props.onContentSizeChange(300, content);
            list.props.onScroll({
                nativeEvent: {
                    contentOffset: { x: 0, y: offset },
                    layoutMeasurement: { width: 300, height: visible },
                    contentSize: { width: 300, height: content },
                },
            });
        });
    };
    const shown = (root: ReactTestInstance) => ({
        fadeTop: !!byTestId(root, 'preflight-accounts-fade-top'),
        fadeBottom: !!byTestId(root, 'preflight-accounts-fade-bottom'),
        count: byTestId(root, 'preflight-accounts-count') ? textOf(byTestId(root, 'preflight-accounts-count')) : null,
    });

    it('all accounts fit: no fade and no count line (a short list looks as before)', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(3) });
        layout(root, 220, 220);

        expect(shown(root)).toStrictEqual({ fadeTop: false, fadeBottom: false, count: null });
    });

    it('more accounts below: a fade at the bottom edge and the number of accounts', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(31) });
        layout(root, 300, 2400, 0);

        expect(shown(root)).toStrictEqual({ fadeTop: false, fadeBottom: true, count: '31 accounts' });
    });

    it('scrolled to the middle: fades at both edges', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(31) });
        layout(root, 300, 2400, 900);

        expect(shown(root)).toStrictEqual({ fadeTop: true, fadeBottom: true, count: '31 accounts' });
    });

    it('scrolled to the end: a fade at the top edge only', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(31) });
        layout(root, 300, 2400, 2100);

        expect(shown(root)).toStrictEqual({ fadeTop: true, fadeBottom: false, count: '31 accounts' });
    });

    it('the fades do not take touches and are not in the scroll view', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(8) });
        layout(root, 300, 600, 100);
        const list = byTestId(root, 'preflight-accounts-list');

        for (const edge of ['top', 'bottom']) {
            const fade = byTestId(root, `preflight-accounts-fade-${edge}`);
            expect(fade.props.pointerEvents).toBe('none');
            expect(isInside(fade, list)).toBe(false);
        }
        // the count line is under the list, in the message box, not in the scroll view
        const count = byTestId(root, 'preflight-accounts-count');
        expect(isInside(count, list)).toBe(false);
        expect(isInside(count, screen(root).box)).toBe(true);
    });

    it('a fade is smooth: one line for each pixel row, from solid at the edge to clear, without a step to see', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(8) });
        layout(root, 300, 600, 100);

        for (const edge of ['top', 'bottom']) {
            const fade = byTestId(root, `preflight-accounts-fade-${edge}`);
            const { height } = StyleSheet.flatten(fade.props.style);
            // the host views of the lines (each has an opacity of its own)
            const lines = fade.findAll(
                (node) =>
                    typeof node.type === 'string' && StyleSheet.flatten(node.props.style)?.opacity !== undefined,
            );
            const styles = lines.map((line) => StyleSheet.flatten(line.props.style));

            // the lines fill the fade, each one pixel row high
            expect(lines).toHaveLength(Math.round(height * PixelRatio.get()));
            for (const style of styles) {
                expect(style.height).toBeCloseTo(1 / PixelRatio.get(), 6);
                expect(style.backgroundColor).toBeDefined();
            }

            // from the edge of the list inward: solid first, clear last, never up again, and no jump
            const inward = styles.map((style) => style.opacity as number);
            if (edge === 'bottom') {
                inward.reverse();
            }
            expect(inward[0]).toBeGreaterThan(0.95);
            expect(inward[inward.length - 1]).toBeLessThan(0.05);
            for (let i = 1; i < inward.length; i += 1) {
                expect(inward[i]).toBeLessThanOrEqual(inward[i - 1]);
                expect(inward[i - 1] - inward[i]).toBeLessThan(0.05);
            }
        }
    });

    it('the list flashes its scroll indicator once when it can scroll', () => {
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: signersOf(31) });
        const list = root.findByType(SignerAccountList).instance as any;
        const flash = jest.fn();
        list.scrollView.current.flashScrollIndicators = flash;
        layout(root, 300, 2400, 0);
        layout(root, 300, 2400, 500);

        expect(flash).toHaveBeenCalledTimes(1);
    });
});

describe('issue 617 audit: double addresses and a translation without placeholder', () => {
    it('an address that the request gives two times shows once, in its first position', () => {
        const [a, b, c] = signersOf(3);
        const root = show('FORCED_SIGNER', { forcedSigners: [a, b, a, c, b] });
        const { accounts } = screen(root);

        expect(accounts.map((node) => node.props.address)).toStrictEqual([a, b, c]);
    });

    it('the count line counts each address once', () => {
        const signers = signersOf(31);
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers: [...signers, signers[0]] });
        const list = root.findByType(ScrollView);
        act(() => {
            list.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 300 } } });
            list.props.onContentSizeChange(300, 2400);
        });

        expect(screen(root).accounts).toHaveLength(31);
        expect(textOf(byTestId(root, 'preflight-accounts-count'))).toBe('31 accounts');
    });

    it('a translation without the placeholder: its whole text before the list, the list, no crash', () => {
        const translate = Localize.t;
        const noPlaceholder = 'Only these accounts can sign.';
        jest.spyOn(Localize, 't').mockImplementation((key: string, options?: any) =>
            key === 'payload.forcedSignersAccountsDoesNotExist' ? noPlaceholder : translate(key, options),
        );
        const signers = signersOf(3);
        const root = show('MULTI_SIGN_SIGNER', { account: multiSignAccount, signers });
        const { accounts, messageTexts, list } = screen(root);

        expect(messageTexts.map(textOf)).toStrictEqual([noPlaceholder]);
        expect(accounts.map((node) => node.props.address)).toStrictEqual(signers);
        expect(accounts.every((node) => isInside(node, list))).toBe(true);
    });
});
