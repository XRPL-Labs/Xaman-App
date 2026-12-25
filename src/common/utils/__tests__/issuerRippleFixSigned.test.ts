/**
 * The TrustSet of the Fix of an issuer (issue 725) through the check "signed as shown" (issue 627), with the real
 * transaction class, the real codec and the definitions of real test network nodes.
 *
 * The limit of the Fix is the own limit text of the ledger line, as it is. A node writes a large or a small limit in
 * the exponent form ("1000000000000000e-4" for 100,000,000,000): the codec must take that text, and the bytes must
 * carry the same number, so the own limit of the issuer does not change.
 */
import BigNumber from 'bignumber.js';
import { binary, derive } from 'xrpl-accountlib';

import NetworkService from '@services/NetworkService';
import { TrustSet } from '@common/libs/ledger/transactions';
import { createNetworkDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import { assertSignedAsShown, notSignedAsShown } from '@common/libs/ledger/utils/signedAsShown';

import xahauTestnet from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xahau-testnet.json';
import xrplTestnet from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-testnet-1.json';

import { issuerRippleFixTransaction } from '../trustLineSide';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetworkDefinitions: jest.fn(),
        getRawNetworkDefinitions: jest.fn(),
        getNativeAsset: jest.fn(() => 'XAH'),
        getNetworkId: () => 0,
        getNetwork: () => ({ id: 'issuer-fix-signed-as-shown' }),
        hasRejectedDefinitions: () => false,
    },
}));

/* Helpers ==================================================================== */
const tfClearNoRipple = 0x00040000;

const signer = derive.passphrase('Issuer Fix signed as shown, offline and unfunded');
const ACCOUNT = signer.address as string;
const HOLDER = 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM';

const NETWORKS = {
    'Xahau Testnet': createNetworkDefinitions(xahauTestnet, 'XAH'),
    'XRPL Testnet': createNetworkDefinitions(xrplTestnet, 'XRP'),
};

// the own limit of the issuer on the line, as the text that the ledger line has
const LIMITS: [string, string][] = [
    ['no own limit (the usual issuer side)', '0'],
    ['an own limit (mutual credit)', '25'],
    ['16 digits, the most that the ledger holds', '1234567.123456789'],
    ['a large limit as a node writes it (100,000,000,000)', '1000000000000000e-4'],
    ['the smallest exponent of the ledger', '1000000000000000e-96'],
    ['the largest limit of the ledger', '9999999999999999e80'],
];

/** the Fix that the sheet makes for a line with this own limit, as the transaction class of the app */
const fixOf = (limit: string) => {
    const json = issuerRippleFixTransaction({
        account: ACCOUNT,
        currency: 'ISS',
        peer: HOLDER,
        line: { balance: '-10', limit, limit_peer: '1000', no_ripple: true },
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
describe.each(Object.entries(NETWORKS))('the TrustSet of the Fix of an issuer is signed as shown, on %s', (_, defs) => {
    beforeEach(() => {
        jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(defs);
    });

    it.each(LIMITS)('%s: "%s"', (__, limit) => {
        const transaction = fixOf(limit);

        // the limit text of the line, as it is
        expect(transaction.JsonForSigning).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'ISS', issuer: HOLDER, value: limit },
            Flags: tfClearNoRipple,
        });

        // the check of the review screen and the check before the signature
        expect(transaction.signingDifferences()).toEqual({ notAsShown: [], notKnown: [], notCovered: [] });
        const json = signingJson(transaction);
        expect(notSignedAsShown(json, defs)).toEqual([]);
        expect(() => assertSignedAsShown(json, defs)).not.toThrow();

        // the codec takes the text, and the bytes carry the same number, the one flag and no quality field
        const signed = binary.decode(binary.encode(json, defs), defs) as Record<string, any>;
        expect(new BigNumber(signed.LimitAmount.value).isEqualTo(new BigNumber(limit))).toBe(true);
        expect(signed.LimitAmount).toMatchObject({ currency: 'ISS', issuer: HOLDER });
        expect(signed.Flags).toBe(tfClearNoRipple);
        expect(signed).not.toHaveProperty('QualityIn');
        expect(signed).not.toHaveProperty('QualityOut');
    });

    it('a limit with more digits than the ledger holds is refused by the codec (the ledger never gives one)', () => {
        expect(() => binary.encode(signingJson(fixOf('1234567.123456789012345')), defs)).toThrow();
    });
});
