/* eslint-disable max-len */

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { ExplainerFactory, TransactionFactory } from '@common/libs/ledger/factory';

import { URITokenCreateSellOffer, URITokenCreateSellOfferInfo } from '../URITokenCreateSellOffer';

import uriTokenCreateSellOfferTemplate from './fixtures/URITokenCreateSellOfferTx.json';
import ownerCase from '../../__tests__/fixtures/URITokenOfferAcceptedCase.json';
import { AssetTypes } from '../../../factory/types';

jest.mock('@services/NetworkService');

describe('URITokenCreateSellOffer tx', () => {
    describe('Class', () => {
        it('Should set tx type if not set', () => {
            const instance = new URITokenCreateSellOffer();
            expect(instance.TransactionType).toBe('URITokenCreateSellOffer');
            expect(instance.Type).toBe('URITokenCreateSellOffer');
        });
    });

    describe('Info', () => {
        const { tx, meta }: any = uriTokenCreateSellOfferTemplate;
        const Mixed = MutationsMixin(URITokenCreateSellOffer);
        const instance = new Mixed(tx, meta);
        const info = new URITokenCreateSellOfferInfo(instance, { address: tx.Account } as any);

        describe('generateDescription()', () => {
            it('should return the expected description', () => {
                const expectedDescription = `rrrrrrrrrrrrrrrrrrrrrholvtp offered to sell URI token with ID 1016FBAE4CAFB51A7E768724151964FF572495934C2D4A98CCC67229749C3F72 in order to receive 10 XRP${'\n'}This offer may only be accepted by rDestinationxxxxxxxxxxxxxxxxxxxxxx`;
                expect(info.generateDescription()).toEqual(expectedDescription);
            });
        });

        describe('getEventsLabel()', () => {
            it('should return the expected label', () => {
                expect(info.getEventsLabel()).toEqual(Localize.t('events.createURITokenSellOffer'));
                expect(info.getEventsLabel()).toEqual('Create URI Token Sell offer');
            });

            it('is "offered to you" for the account that the offer is for', () => {
                const forDestination = new URITokenCreateSellOfferInfo(instance, { address: tx.Destination } as any);
                expect(forDestination.getEventsLabel()).toEqual(Localize.t('events.uriTokenOfferedToYou'));
                expect(forDestination.getEventsLabel()).toEqual('URI Token offered to you');
            });

            it('stays "create sell offer" for a third account and without an account', () => {
                const forOther = new URITokenCreateSellOfferInfo(instance, { address: 'rOtherxxxxxxxxxxxxxxxxxxxxxxxxxxx' } as any);
                expect(forOther.getEventsLabel()).toEqual(Localize.t('events.createURITokenSellOffer'));
                expect(new URITokenCreateSellOfferInfo(instance, {} as any).getEventsLabel()).toEqual(
                    Localize.t('events.createURITokenSellOffer'),
                );
            });

            // The "Type" line of the review and of the result of a sign request: the explainer of the request
            // for the account that signs (Account = signer, no result of the ledger yet).
            it('is "create sell offer" for the signer of a normal sign request', () => {
                const SIGNER = tx.Account;
                const request = TransactionFactory.getTransaction({ ...tx, Account: SIGNER }, undefined, [
                    MixingTypes.Sign,
                    MixingTypes.Mutation,
                ]);
                expect(request.Destination).toBeDefined();
                expect(ExplainerFactory.fromInstance(request as any, { address: SIGNER } as any)!.getEventsLabel()).toEqual(
                    Localize.t('events.createURITokenSellOffer'),
                );
            });

            it('stays "create sell offer" in a sign request without a sender', () => {
                const unsigned = new Mixed({ ...tx, Account: undefined } as any);
                const forSigner = new URITokenCreateSellOfferInfo(unsigned, { address: tx.Destination } as any);
                expect(forSigner.getEventsLabel()).toEqual(Localize.t('events.createURITokenSellOffer'));
            });

            it('the case from the ledger: a sell offer for the account, seen by that account', () => {
                const sellOffer = new Mixed(ownerCase.sellOffer.tx as any, ownerCase.sellOffer.meta as any);
                const forAccount = new URITokenCreateSellOfferInfo(sellOffer, { address: ownerCase.account } as any);
                expect(forAccount.getEventsLabel()).toEqual('URI Token offered to you');

                const forSeller = new URITokenCreateSellOfferInfo(sellOffer, {
                    address: ownerCase.sellOffer.tx.Account,
                } as any);
                expect(forSeller.getEventsLabel()).toEqual('Create URI Token Sell offer');
            });
        });

        describe('getParticipants()', () => {
            it('should return the expected participants', () => {
                expect(info.getParticipants()).toStrictEqual({
                    start: { address: 'rrrrrrrrrrrrrrrrrrrrrholvtp', tag: undefined },
                    end: { address: 'rDestinationxxxxxxxxxxxxxxxxxxxxxx', tag: undefined },
                });
            });
        });

        describe('getMonetaryDetails()', () => {
            it('should return the expected monetary details', () => {
                expect(info.getMonetaryDetails()).toStrictEqual({
                    factor: [
                        {
                            action: 'INC',
                            currency: 'XRP',
                            effect: 'POTENTIAL_EFFECT',
                            value: '10',
                        },
                    ],
                    mutate: {
                        DEC: [],
                        INC: [],
                    },
                });
            });
        });

        describe('getAssetDetails()', () => {
            it('should return the expected asset details', () => {
                expect(info.getAssetDetails()).toStrictEqual([
                    {
                        owner: 'rrrrrrrrrrrrrrrrrrrrrholvtp',
                        type: AssetTypes.URIToken,
                        uriTokenId: '1016FBAE4CAFB51A7E768724151964FF572495934C2D4A98CCC67229749C3F72',
                    },
                ]);
            });
        });
    });

    describe('Validation', () => {});
});
