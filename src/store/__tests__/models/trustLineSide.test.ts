/**
 * The token row of a trust line where the account is the issuer (issue 702): what the line model says.
 * The line values are the ones of the ledger cases in src/common/utils/__tests__/trustLineSide.test.ts.
 */

import Realm from 'realm';
import { values } from 'lodash';

import Localize from '@locale';
import { Truncate } from '@common/utils/string';
import { EXTERNAL_ASSET_LIMIT } from '@common/helpers/externalAssets';

import * as models from '../../models';
import { AccountDetailsModel, CurrencyModel, TrustLineModel } from '../../models';

const HOLDER = 'rHoLDeRHoLDeRHoLDeRHoLDeRHoLDeRHoL';
let realm: Realm;
let count = 0;

beforeAll(() => {
    realm = new Realm({ schema: values(models), path: './.jest/trust-line-side', inMemory: true });
    jest.spyOn(Localize, 't').mockImplementation((key: string, options?: any) => {
        if (key === 'asset.holderLabel') return `Holder: ${options.holder}`;
        if (key === 'asset.counterpartyLabel') return `Counterparty: ${options.counterparty}`;
        return key;
    });
});
afterAll(() => {
    jest.restoreAllMocks();
    realm.close();
});

const line = (fields: Partial<TrustLineModel>, currencyFields: Partial<CurrencyModel> = {}): TrustLineModel => {
    let created!: TrustLineModel;
    count += 1;
    realm.write(() => {
        const currency = realm.create(CurrencyModel, {
            id: `${HOLDER}.ABC${count}`,
            issuer: HOLDER,
            currencyCode: 'ABC',
            ...currencyFields,
        } as any);
        created = realm.create(TrustLineModel, { id: `line-${count}`, currency, ...fields } as any);
    });
    return created;
};

describe('a line where the account is the issuer', () => {
    // issue 725: the warning of an issuer
    it('is the issuing side with a balance below zero: the other account is named as a holder', () => {
        // the line of issue 702: balance -1234.56, limit 0, limit of the holder 10000, No Ripple on the own side
        const row = line({ balance: '-1234.56', limit: '0', limit_peer: '10000', no_ripple: true });

        expect(row.isIssuerSide()).toBe(true);
        // No Ripple on the own side of a line with an issued balance: holders can not pay each other
        expect(row.getConfigurationWarning()).toBe('issuerRipple');
        expect(row.getFormattedIssuer(undefined, 19)).toBe(`Holder: ${Truncate(HOLDER, 19)}`);
        // the list row gives the address 12 characters: with "Holder: " as long as an issuer address there (20)
        expect(row.getFormattedIssuer(undefined, 12)).toHaveLength(20);
    });

    it('is the issuing side with a zero balance when only the holder set a limit', () => {
        const row = line({ balance: '0', limit: '0', limit_peer: '10000', no_ripple: true });

        expect(row.isIssuerSide()).toBe(true);
        // nothing issued on this line: no warning (anyone can make a line to an account)
        expect(row.getConfigurationWarning()).toBeUndefined();
    });

    it.each([
        // default ripple, own No Ripple, own limit, expected account label
        [true, false, '0', 'Holder'],
        [false, true, '0', 'Holder'],
        [true, true, '0', 'Counterparty'],
        [false, false, '0', 'Counterparty'],
        [true, false, '1000000000', 'Counterparty'],
    ] as const)('empty line: DefaultRipple %s, No Ripple %s, own limit %s', (defaultRipple, noRipple, limit, label) => {
        const row = line({
            balance: '0', limit, limit_peer: '10000', no_ripple: noRipple, freeze_peer: true,
            quality_in: 1_000_000_000, quality_out: 1_000_000_000, authorized: true,
        });
        realm.write(() => {
            realm.create(AccountDetailsModel, {
                id: `details-${count}`, flagsString: JSON.stringify({ defaultRipple }), lines: [row],
            });
        });
        expect(row.getFormattedIssuer(undefined, 19)).toBe(`${label}: ${Truncate(HOLDER, 19)}`);
        expect(row.getFormattedIssuer(undefined, 20, 12)).toBe(`${label}: ${Truncate(HOLDER, 12)}`);
    });

    it('keeps the holder label when the line has no owner record', () => {
        const row = line({ balance: '0', limit: '0', limit_peer: '10000', no_ripple: true });
        expect(row.owners.length).toBe(0);
        expect(row.getFormattedIssuer(undefined, 19)).toBe(`Holder: ${Truncate(HOLDER, 19)}`);
        // A detached line may have no backlink collection at all.
        const detached = Object.create(row, { owners: { value: undefined } });
        expect(detached.getFormattedIssuer(undefined, 19)).toBe(`Holder: ${Truncate(HOLDER, 19)}`);
    });

    it.each([{ freeze: true }, { quality_in: 500000000 }, { quality_out: 500000000 }])(
        'labels a zero-limit side with its own freeze or quality as a counterparty',
        (settings) => {
            const row = line({ balance: '0', limit: '0', limit_peer: '10000', ...settings });
            expect(row.getFormattedIssuer(undefined, 19)).toBe(`Counterparty: ${Truncate(HOLDER, 19)}`);
        },
    );

    it('has no warning when rippling is on (a line that the issuer froze)', () => {
        const row = line({ balance: '-10', limit: '0', limit_peer: '1000', no_ripple: false });

        expect(row.isIssuerSide()).toBe(true);
        expect(row.getConfigurationWarning()).toBeUndefined();
    });

    it('names a holder with a known name by that name', () => {
        const row = line({ balance: '-5', limit: '0', limit_peer: '10' }, { issuerName: 'Known' } as any);

        expect(row.getFormattedIssuer(undefined, 20)).toBe('Holder: Known');
    });
});

describe('a line of a holder: as before', () => {
    it('has no warning with No Ripple and a limit', () => {
        const row = line({ balance: '1234.56', limit: '10000', limit_peer: '0', no_ripple: true });

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBeUndefined();
        expect(row.getFormattedIssuer(undefined, 19)).toBe(Truncate(HOLDER, 19));
    });

    it('has the rippling warning without No Ripple', () => {
        const row = line({ balance: '100', limit: '5000', limit_peer: '0', no_ripple: false });

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBe('rippling');
    });

    it('has the limit warning with a limit of zero and a balance', () => {
        const row = line({ balance: '25', limit: '0', limit_peer: '0', no_ripple: true });

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBe('limit');
    });
});

describe('rows that are not one trust line', () => {
    it('the total of what the account issued (obligation): not a line, no warning', () => {
        const row = line({ balance: '-2469.12', limit: '0', limit_peer: '0', obligation: true });

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBeUndefined();
    });

    it('an MPT: no warning', () => {
        const row = line(
            { balance: '0', limit: '100', limit_peer: '100|{}', no_ripple: true },
            { currencyCode: '0'.repeat(48) },
        );

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBeUndefined();
    });

    it('a pool token: no warning', () => {
        const row = line(
            { balance: '0', limit: '0', limit_peer: '5', no_ripple: false },
            { currencyCode: `03${'A'.repeat(38)}` },
        );

        expect(row.isIssuerSide()).toBe(false);
        expect(row.getConfigurationWarning()).toBeUndefined();
    });

    it('an external asset: not the issuing side', () => {
        const row = line({ balance: '-1', limit: EXTERNAL_ASSET_LIMIT, limit_peer: '1|{}', no_ripple: true });

        expect(row.isIssuerSide()).toBe(false);
    });
});
