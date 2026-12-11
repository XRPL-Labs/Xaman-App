/**
 * The recipient step of Send, used for an NFT (issue 829): the rules of an NFT for the recipient replace
 * those of a payment. The rules are those of the ledgers (seen on XRPL Testnet and Xahau Testnet):
 *
 * - an offer (NFToken: Send and Sell; URIToken: Sell) has no destination tag and no deposit check;
 * - a direct transfer (URIToken: Send, a Remit) is a deposit, and it makes an account that is not there.
 *
 * Without the `nft` prop the step is the one of a payment, as before.
 */
import { Alert } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { Toast } from '@common/helpers/interface';
import { NFTAction } from '@common/utils/nft';
import { LedgerService, NetworkService, ResolverService } from '@services';

import RecipientStep from '../RecipientStep';

let mockDeveloperMode = false;
jest.mock('@store/repositories', () => ({
    CoreRepository: { getSettings: () => ({ developerMode: mockDeveloperMode }) },
    AccountRepository: { getAccounts: () => ({ sorted: () => [] }) },
    ContactRepository: { getContacts: () => [] },
}));

jest.mock('@services', () => ({
    BackendService: { lookup: jest.fn(), getAddressInfo: jest.fn() },
    ResolverService: { getAccountName: jest.fn(), getAccountAdvisoryInfo: jest.fn() },
    LedgerService: { getAccountInfo: jest.fn(), getAccountTransferRate: jest.fn() },
    NetworkService: {
        send: jest.fn(),
        getNetworkReserve: () => ({ BaseReserve: 1, OwnerReserve: 0.2 }),
        getNativeAsset: () => 'XAH',
        getNetworkId: () => 21338,
    },
    StyleService: { value: (v: any) => v, create: (v: any) => v, select: (v: any) => v },
}));

jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showAlertModal: jest.fn(),
        showOverlay: jest.fn(),
        showModal: jest.fn(),
        popToRoot: jest.fn(),
        dismissModal: jest.fn(),
    },
}));
jest.mock('@common/helpers/interface', () => ({ Toast: jest.fn() }));
jest.mock('@locale', () => ({
    __esModule: true,
    default: {
        t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key),
        formatNumber: (value: any) => String(value),
    },
}));

const DESTINATION = 'rJ9uJ32u3Y46RenZrfvdYWjVf5ReKwf5Wr';
const SOURCE = 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ';

const URITOKEN_SEND = { kind: 'URIToken' as const, action: NFTAction.Send };
const URITOKEN_SELL = { kind: 'URIToken' as const, action: NFTAction.Sell };
const NFTOKEN_SEND = { kind: 'NFToken' as const, action: NFTAction.Send };
const NFTOKEN_SELL = { kind: 'NFToken' as const, action: NFTAction.Sell };

type Advisory = Record<string, unknown>;

/** The step with a chosen recipient; the advisory and the ledger answer as given. */
const makeStep = (
    nft: { kind: 'URIToken' | 'NFToken'; action: NFTAction } | undefined,
    advisory: Advisory | Error,
    more: { depositAuthorized?: boolean; destination?: any; context?: any } = {},
) => {
    if (advisory instanceof Error) {
        (ResolverService.getAccountAdvisoryInfo as jest.Mock).mockRejectedValue(advisory);
    } else {
        (ResolverService.getAccountAdvisoryInfo as jest.Mock).mockResolvedValue({
            exist: true,
            danger: 'NONE',
            disallowIncomingNFTokenOffer: false,
            disallowIncomingRemit: false,
            ...advisory,
        });
    }
    (NetworkService.send as jest.Mock).mockImplementation((request: any) =>
        Promise.resolve(
            request.command === 'deposit_authorized' ? { deposit_authorized: more.depositAuthorized ?? true } : {},
        ),
    );

    const step = new RecipientStep(nft ? { nft } : {}) as any;
    const context: any = {
        source: { address: SOURCE },
        destination: more.destination ?? { address: DESTINATION },
        destinationInfo: undefined,
        token: 'XAH',
        amount: '',
        goNext: jest.fn(),
        setIssuerFee: jest.fn(),
        setCredentials: jest.fn(),
        submitAsAltTxTypeTo: jest.fn(),
        ...more.context,
    };
    context.setDestinationInfo = jest.fn((info: any) => {
        context.destinationInfo = info;
    });
    context.setDestination = jest.fn((destination: any) => {
        context.destination = destination;
    });
    step.context = context;
    step.setState = (patch: any, callback?: () => void) => {
        Object.assign(step.state, typeof patch === 'function' ? patch(step.state) : patch);
        if (typeof callback === 'function') callback();
    };
    return { step, context };
};

/** Press Next and let the checks and the alert timer run. */
const next = async (step: any) => {
    const done = step.checkAndNext();
    await jest.advanceTimersByTimeAsync(200);
    await done;
    await jest.advanceTimersByTimeAsync(200);
};
const alert = () => (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)?.[0];
const alertButtons = () => alert().buttons.map((button: any) => button.text);
const pressAlert = async (text: string) => {
    const button = alert().buttons.find((found: any) => found.text === text);
    const done = button.onPress();
    await jest.advanceTimersByTimeAsync(200);
    await done;
    await jest.advanceTimersByTimeAsync(200);
};
const askedDepositAuthorization = () =>
    (NetworkService.send as jest.Mock).mock.calls.some(([request]) => request.command === 'deposit_authorized');

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockDeveloperMode = false;
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('a direct transfer on a URIToken network (Send)', () => {
    it('goes on for an account without special settings', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, {});

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
        expect(step.state.isLoading).toBe(false);
        expect(NetworkService.send).toHaveBeenCalledWith({
            command: 'deposit_authorized',
            source_account: SOURCE,
            destination_account: DESTINATION,
        });
    });

    it('an account that does not exist: warns what the sender pays, and goes on after "Continue"', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { exist: false });

        await next(step);

        expect(context.goNext).not.toHaveBeenCalled();
        expect(alert().type).toBe('warning');
        // the reserve of the account and of the NFT
        expect(alert().text).toBe('nft.recipientCreatesAccount {"amount":"1.2","nativeAsset":"XAH"}');
        expect(alertButtons()).toEqual(['global.back', 'global.continue']);
        // an account that is not there has no deposit setting to ask for
        expect(askedDepositAuthorization()).toBe(false);

        await pressAlert('global.continue');
        expect(context.goNext).toHaveBeenCalledTimes(1);
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
    });

    it('"Back" in that warning takes the recipient away and does not go on', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { exist: false });

        await next(step);
        await pressAlert('global.back');

        expect(context.setDestination).toHaveBeenLastCalledWith(undefined);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that refuses a direct transfer is refused, with the reason', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { disallowIncomingRemit: true });

        await next(step);

        expect(alert().text).toBe('nft.recipientBlocksTransfers');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that did not authorize the sender is refused', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, {}, { depositAuthorized: false });

        await next(step);

        expect(alert().text).toBe('send.theDestinationAccountDidNotAuthorize');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that needs a destination tag gets the tag dialog; the tag goes on with the recipient', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { requireDestinationTag: true });

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).not.toHaveBeenCalled();
        const [, props] = (Navigator.showOverlay as jest.Mock).mock.calls[0];
        expect(props.destination).toEqual({ address: DESTINATION });

        props.onFinish('4711');
        await jest.advanceTimersByTimeAsync(100);
        expect(context.destination.tag).toBe('4711');
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });

    it('after the tag dialog the step is usable again: the review opens over it and the user closes it', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { requireDestinationTag: true });

        await next(step);
        const [, props] = (Navigator.showOverlay as jest.Mock).mock.calls[0];
        props.onFinish('4711');
        await jest.advanceTimersByTimeAsync(100);

        expect(context.goNext).toHaveBeenCalledTimes(1);
        // the Next button shows no spinner and takes a tap; the rows take a tap
        expect(step.state.isLoading).toBe(false);

        // a second Next (the user closed the review) goes on again
        await next(step);
        expect(context.goNext).toHaveBeenCalledTimes(2);
        expect(step.state.isLoading).toBe(false);
    });

    it('does not ask for a tag that the recipient already has', async () => {
        const { step, context } = makeStep(
            URITOKEN_SEND,
            { requireDestinationTag: true },
            { destination: { address: DESTINATION, tag: 12 } },
        );

        await next(step);

        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('an offer on an NFToken network (Send and Sell)', () => {
    it.each([NFTOKEN_SEND, NFTOKEN_SELL])('goes on for an account without special settings (%o)', async (nft) => {
        const { step, context } = makeStep(nft, {});

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });

    it('an account that does not exist is refused: the ledger takes no offer to it', async () => {
        const { step, context } = makeStep(NFTOKEN_SEND, { exist: false });

        await next(step);

        expect(alert().text).toBe('nft.recipientNotActivated');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that refuses NFT offers is refused, with the reason', async () => {
        const { step, context } = makeStep(NFTOKEN_SELL, { disallowIncomingNFTokenOffer: true });

        await next(step);

        expect(alert().text).toBe('nft.recipientBlocksOffers');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('a destination tag and deposit authorization are not asked: an offer has neither', async () => {
        const { step, context } = makeStep(NFTOKEN_SEND, { requireDestinationTag: true }, { depositAuthorized: false });

        await next(step);

        expect(askedDepositAuthorization()).toBe(false);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('a sell offer on a URIToken network', () => {
    it('an account that does not exist: a warning that the user can confirm', async () => {
        const { step, context } = makeStep(URITOKEN_SELL, { exist: false });

        await next(step);

        expect(alert().text).toBe('nft.recipientNotActivatedOffer');
        expect(alertButtons()).toEqual(['global.back', 'global.continue']);

        await pressAlert('global.continue');
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });

    it('the settings for a direct transfer do not stop an offer', async () => {
        const { step, context } = makeStep(
            URITOKEN_SELL,
            { disallowIncomingRemit: true, requireDestinationTag: true },
            { depositAuthorized: false },
        );

        await next(step);

        expect(askedDepositAuthorization()).toBe(false);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('an account that no one can sign for', () => {
    it.each([URITOKEN_SEND, URITOKEN_SELL, NFTOKEN_SEND, NFTOKEN_SELL])('stops the action (%o)', async (nft) => {
        const { step, context } = makeStep(nft, { blackHole: true });

        await next(step);

        expect(alert().type).toBe('error');
        expect(alert().text).toBe('nft.recipientBlackHole');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('developer mode can go on, as for a payment', async () => {
        mockDeveloperMode = true;
        const { step, context } = makeStep(URITOKEN_SEND, { blackHole: true });

        await next(step);
        expect(alertButtons()).toEqual(['global.back', 'global.continue']);

        await pressAlert('global.continue');
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });

    it('an account that its Hook controls is no such account', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, { blackHole: true, blackHoleHookControlled: true });

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('without an answer of the advisory', () => {
    it('asks the ledger itself if the account exists', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({ error: 'actNotFound' });
        const { step, context } = makeStep(URITOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(LedgerService.getAccountInfo).toHaveBeenCalledWith(DESTINATION);
        expect(alert().text).toContain('nft.recipientCreatesAccount');
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('asks the ledger itself for the settings of the account', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({
            account_data: {},
            account_flags: { disallowIncomingNFTokenOffer: true },
        });
        const { step, context } = makeStep(NFTOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(alert().text).toBe('nft.recipientBlocksOffers');
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('a black holed account is found from the ledger: no NFT goes to it without the warning', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({
            account_data: { Account: DESTINATION, RegularKey: 'rrrrrrrrrrrrrrrrrrrrBZbvji' },
            account_flags: { disableMasterKey: true },
        });
        const { step, context } = makeStep(URITOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(alert().type).toBe('error');
        expect(alert().text).toBe('nft.recipientBlackHole');
        expect(alertButtons()).toEqual(['global.back']);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an address that no one has a key for is found without any answer', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockRejectedValue(new Error('offline'));
        const { step, context } = makeStep(NFTOKEN_SEND, new Error('no advisory'), {
            destination: { address: 'rrrrrrrrrrrrrrrrrrrrBZbvji' },
        });

        await next(step);

        expect(alert().text).toBe('nft.recipientBlackHole');
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('the tag setting of the account is read from the ledger', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({
            account_data: { Account: DESTINATION },
            account_flags: { requireDestinationTag: true },
        });
        const { step, context } = makeStep(URITOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('a direct transfer does not go on when the ledger gives no answer either: it cannot be taken back', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockRejectedValue(new Error('offline'));
        const { step, context } = makeStep(URITOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(Toast).toHaveBeenCalledWith('send.unableGetRecipientAccountInfoPleaseTryAgain');
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).not.toHaveBeenCalled();
        // the user can try again
        expect(step.state.isLoading).toBe(false);
    });

    it('an offer goes on when the ledger gives no answer either: the ledger decides at the transaction', async () => {
        (LedgerService.getAccountInfo as jest.Mock).mockRejectedValue(new Error('offline'));
        const { step, context } = makeStep(NFTOKEN_SEND, new Error('no advisory'));

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('the rules that an NFT shares with a payment', () => {
    it('the recipient is not the account itself', async () => {
        const { step, context } = makeStep(URITOKEN_SEND, {}, { destination: { address: SOURCE } });

        await next(step);

        expect(Alert.alert).toHaveBeenCalledWith('global.error', 'send.sourceAndDestinationCannotBeSame');
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that is flagged as a risk gets the warning first', async () => {
        const { step, context } = makeStep(NFTOKEN_SEND, { danger: 'PROBABLE' });

        await next(step);

        expect(alert().text).toBe('send.destinationIsProbableIsScam');
        expect(context.goNext).not.toHaveBeenCalled();

        await pressAlert('global.continue');
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});

describe('a payment (no NFT): the step is as before', () => {
    it('the step stays busy after it went on: the next step of Send replaces it', async () => {
        const { step, context } = makeStep(undefined, {}, { context: { amount: '5' } });

        await step.goNext();

        expect(context.goNext).toHaveBeenCalledTimes(1);
        expect(step.state.isLoading).toBe(true);
    });

    it('an account that does not exist and an amount below the reserve: the text of a payment', async () => {
        const { step, context } = makeStep(undefined, { exist: false }, { context: { amount: '0.5' } });

        await next(step);

        expect(alert().text).toBe(
            'send.destinationNotExistTooLittleToCreate {"baseReserve":1,"nativeAsset":"XAH"}',
        );
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that needs a destination tag and takes no deposit: both rules of a payment apply', async () => {
        const { step, context } = makeStep(undefined, {}, { depositAuthorized: false, context: { amount: '5' } });

        await next(step);

        expect(askedDepositAuthorization()).toBe(true);
        expect(alert().text).toBe('send.theDestinationAccountDidNotAuthorize');
        expect(context.goNext).not.toHaveBeenCalled();
    });

    it('an account that refuses NFT offers or a direct transfer takes a payment', async () => {
        const { step, context } = makeStep(
            undefined,
            { disallowIncomingNFTokenOffer: true, disallowIncomingRemit: true },
            { context: { amount: '5' } },
        );

        await next(step);

        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(context.goNext).toHaveBeenCalledTimes(1);
    });
});
