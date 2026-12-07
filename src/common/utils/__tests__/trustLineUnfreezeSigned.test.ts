/**
 * The TrustSet of "Unfreeze" (issue 746) through the check "signed as shown" (issue 627), with the real
 * transaction class, the real codec and the definitions of real test network nodes.
 *
 * The limit of the TrustSet is the limit text of the ledger line, as it is. A node writes a large or a small
 * limit with an exponent ("1000000000000000e2"); the codec gives the same number back in another text. The
 * check must take the two as one number: the user is not refused, and the bytes carry the limit of the line.
 */
import BigNumber from 'bignumber.js';
import { binary, derive } from 'xrpl-accountlib';

import NetworkService from '@services/NetworkService';
import { TrustSet } from '@common/libs/ledger/transactions';
import { createNetworkDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import { assertSignedAsShown, compareWithBytes, notSignedAsShown } from '@common/libs/ledger/utils/signedAsShown';

import xahauTestnet from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xahau-testnet.json';
import xrplTestnet from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-testnet-1.json';

import { trustLineUnfreezeTransaction } from '../trustLineSide';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetworkDefinitions: jest.fn(),
        getRawNetworkDefinitions: jest.fn(),
        getNativeAsset: jest.fn(() => 'XAH'),
        getNetworkId: () => 0,
        getNetwork: () => ({ id: 'unfreeze-signed-as-shown' }),
        hasRejectedDefinitions: () => false,
    },
}));

/* Helpers ==================================================================== */
const tfClearFreeze = 0x00200000;
const tfClearDeepFreeze = 0x00800000;

const signer = derive.passphrase('Unfreeze signed as shown, offline and unfunded');
const ACCOUNT = signer.address as string;
const PEER = 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM';

const NETWORKS = {
    'Xahau Testnet': createNetworkDefinitions(xahauTestnet, 'XAH'),
    'XRPL Testnet': createNetworkDefinitions(xrplTestnet, 'XRP'),
};

// the own limit of the line, as the text that the ledger line has
const LIMITS: [string, string][] = [
    ['the limit of an issuer side', '0'],
    ['an own limit above zero', '1000'],
    ['an own limit above zero, with decimals', '1234567.891'],
    ['a large limit, as a node writes it (exponent form)', '1000000000000000e2'],
    ['a small limit, as a node writes it (exponent form)', '1234567891234567e-30'],
    ['a limit in the short exponent form', '1e17'],
    ['a limit with a signed exponent', '1.5e+20'],
    ['the largest limit of the ledger', '9999999999999999e80'],
];

/** the TrustSet that the sheet makes for a line with this own limit, as the transaction class of the app */
const unfreezeOf = (limit: string, deepFreeze = false) => {
    const json = trustLineUnfreezeTransaction({
        account: ACCOUNT,
        currency: 'UNF',
        peer: PEER,
        line: { limit, freeze: true, deep_freeze: deepFreeze },
    })!;
    expect(json).toBeDefined();
    return new TrustSet(json);
};

/** what the signing flow adds before the signature */
const signingJson = (transaction: TrustSet) => ({
    ...(transaction.JsonForSigning as Record<string, any>),
    Fee: '12',
    Sequence: 7,
    LastLedgerSequence: 99,
    SigningPubKey: signer.keypair.publicKey,
});

/* Tests ==================================================================== */
describe.each(Object.entries(NETWORKS))('the TrustSet of "Unfreeze" is signed as shown, on %s', (_, definitions) => {
    beforeEach(() => {
        jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
    });

    it.each(LIMITS)('%s: "%s"', (__, limit) => {
        const transaction = unfreezeOf(limit);

        // the limit text of the line, as it is
        expect(transaction.JsonForSigning).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'UNF', issuer: PEER, value: limit },
            Flags: tfClearFreeze,
        });

        // the check of the review screen: no field differs, none is unknown, none is outside the bytes
        expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: [], notCovered: [] });

        // the check before the signature
        const json = signingJson(transaction);
        expect(notSignedAsShown(json, definitions)).toEqual([]);
        expect(() => assertSignedAsShown(json, definitions)).not.toThrow();

        // the bytes carry the limit of the line (the same number), the flag, and no quality field
        const signed = binary.decode(binary.encode(json, definitions), definitions) as Record<string, any>;
        expect(new BigNumber(signed.LimitAmount.value).isEqualTo(new BigNumber(limit))).toBe(true);
        expect(signed.LimitAmount).toMatchObject({ currency: 'UNF', issuer: PEER });
        expect(signed.Flags).toBe(tfClearFreeze);
        expect(signed).not.toHaveProperty('QualityIn');
        expect(signed).not.toHaveProperty('QualityOut');
    });

    it('with an own deep freeze: the two clear flags are in the bytes', () => {
        const transaction = unfreezeOf('1000000000000000e2', true);
        expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: [], notCovered: [] });
        const json = signingJson(transaction);
        expect(() => assertSignedAsShown(json, definitions)).not.toThrow();
        const signed = binary.decode(binary.encode(json, definitions), definitions) as Record<string, any>;
        // eslint-disable-next-line no-bitwise
        expect(signed.Flags).toBe(tfClearFreeze | tfClearDeepFreeze);
    });

    it('the check is live: bytes with another limit, or another flag, are not "as shown"', () => {
        const shown = signingJson(unfreezeOf('1000000000000000e2'));

        const otherLimit = { ...shown, LimitAmount: { ...shown.LimitAmount, value: '1000000000000000e3' } };
        expect(compareWithBytes(shown, definitions, otherLimit).notAsShown).toEqual(['LimitAmount']);

        const otherFlags = { ...shown, Flags: tfClearDeepFreeze };
        expect(compareWithBytes(shown, definitions, otherFlags).notAsShown).toEqual(['Flags']);
    });
});
