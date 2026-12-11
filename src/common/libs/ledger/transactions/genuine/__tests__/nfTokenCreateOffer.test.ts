/* eslint-disable max-len */

import Localize from '@locale';

import { MutationsMixin } from '@common/libs/ledger/mixin';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { ExplainerFactory, TransactionFactory } from '@common/libs/ledger/factory';

import { NFTokenCreateOffer, NFTokenCreateOfferInfo } from '../NFTokenCreateOffer';
import nfTokenCreateOfferTemplate from './fixtures/NFTokenCreateOfferTx.json';

jest.mock('@services/NetworkService');

describe('NFTokenCreateOffer tx', () => {
    describe('Class', () => {
        it('Should set tx type if not set', () => {
            const instance = new NFTokenCreateOffer();
            expect(instance.TransactionType).toBe('NFTokenCreateOffer');
            expect(instance.Type).toBe('NFTokenCreateOffer');
        });

        it('Should return right parsed values', () => {
            const { tx, meta }: any = nfTokenCreateOfferTemplate.sellOffer;
            const instance = new NFTokenCreateOffer(tx, meta);

            expect(instance.Amount).toStrictEqual({
                value: '1',
                currency: 'XRP',
            });
            expect(instance.NFTokenID).toEqual('000100001E962F495F07A990F4ED55ACCFEEF365DBAA76B6A048C0A200000007');
            expect(instance.Owner).toBe('rrrrrrrrrrrrrrrrrrrrbzbvji');
            expect(instance.Destination).toBe('rrrrrrrrrrrrrrrrrrrrrholvtp');
            expect(instance.Expiration).toBe('2018-01-24T12:52:01.000Z');
        });
    });

    describe('Info', () => {
        const Mixed = MutationsMixin(NFTokenCreateOffer);
        const sellInstance = new Mixed(
            nfTokenCreateOfferTemplate.sellOffer.tx as any,
            nfTokenCreateOfferTemplate.sellOffer.meta as any,
        );
        const buyInstance = new Mixed(
            nfTokenCreateOfferTemplate.buyOffer.tx as any,
            nfTokenCreateOfferTemplate.buyOffer.meta as any,
        );

        describe('generateDescription()', () => {
            it('should return the expected description for sell offer', () => {
                const info = new NFTokenCreateOfferInfo(sellInstance, {} as any);
                const expectedDescription = `rrrrrrrrrrrrrrrrrrrrrholvtp offered to sell NFT token with ID 000100001E962F495F07A990F4ED55ACCFEEF365DBAA76B6A048C0A200000007 in order to receive 1 XRP${'\n'}The NFT owner is rrrrrrrrrrrrrrrrrrrrbzbvji${'\n'}This offer may only be accepted by rrrrrrrrrrrrrrrrrrrrrholvtp${'\n'}The offer expires at Wednesday, January 24, 2018 1:52 PM unless it is canceled or accepted before then.`;
                expect(info.generateDescription()).toEqual(expectedDescription);
            });

            it('should return the expected description for buy offer', () => {
                const info = new NFTokenCreateOfferInfo(buyInstance, {} as any);
                const expectedDescription =
                    'rrrrrrrrrrrrrrrrrrrrrholvtp offered to pay 1 XRP in order to receive NFT token with ID 000100001E962F495F07A990F4ED55ACCFEEF365DBAA76B6A048C0A200000007';

                expect(info.generateDescription()).toEqual(expectedDescription);
            });
        });

        describe('getEventsLabel()', () => {
            it('should return the expected label', () => {
                const info = new NFTokenCreateOfferInfo(buyInstance, {} as any);
                expect(info.getEventsLabel()).toEqual(Localize.t('events.createNFTOffer'));
            });

            it('is "create offer" for the account that made the offer', () => {
                const { tx }: any = nfTokenCreateOfferTemplate.sellOffer;
                const info = new NFTokenCreateOfferInfo(sellInstance, { address: tx.Account } as any);
                expect(info.getEventsLabel()).toEqual(Localize.t('events.createNFTOffer'));
            });

            it('is "NFT offered to you" for the destination of the sell offer of another account', () => {
                const { tx, meta }: any = nfTokenCreateOfferTemplate.sellOffer;
                const DESTINATION = 'rrrrrrrrrrrrrrrrrrrrBZbvji';
                const offer = new Mixed({ ...tx, Destination: DESTINATION }, meta);

                expect(new NFTokenCreateOfferInfo(offer, { address: DESTINATION } as any).getEventsLabel()).toEqual(
                    Localize.t('events.nftOfferedToYou'),
                );
                expect(Localize.t('events.nftOfferedToYou')).toEqual('NFT offered to you');
                // the owner named in the offer is not the destination
                expect(new NFTokenCreateOfferInfo(offer, { address: tx.Owner } as any).getEventsLabel()).toEqual(
                    Localize.t('events.createNFTOffer'),
                );
            });

            it('is "Offer on your NFT" for the owner of the NFT that another account wants to buy', () => {
                const { tx, meta }: any = nfTokenCreateOfferTemplate.buyOffer;
                const OWNER = 'rrrrrrrrrrrrrrrrrrrrBZbvji';
                const offer = new Mixed({ ...tx, Owner: OWNER }, meta);

                expect(new NFTokenCreateOfferInfo(offer, { address: OWNER } as any).getEventsLabel()).toEqual(
                    Localize.t('events.offerOnYouNFT'),
                );
                expect(Localize.t('events.offerOnYouNFT')).toEqual('Offer on your NFT');
            });

            // The "Type" line of the review and of the result of a sign request: the explainer of the request
            // for the account that signs (Account = signer, no result of the ledger yet).
            it('is "create offer" for the signer of a normal sign request, also with a destination', () => {
                const { tx }: any = nfTokenCreateOfferTemplate.sellOffer;
                const SIGNER = tx.Account;
                const request = TransactionFactory.getTransaction(
                    { ...tx, Account: SIGNER, Destination: 'rrrrrrrrrrrrrrrrrrrrBZbvji' },
                    undefined,
                    [MixingTypes.Sign, MixingTypes.Mutation],
                );
                expect(ExplainerFactory.fromInstance(request as any, { address: SIGNER } as any)!.getEventsLabel()).toEqual(
                    Localize.t('events.createNFTOffer'),
                );
            });

            it('stays "create offer" in a sign request without a sender', () => {
                const { tx }: any = nfTokenCreateOfferTemplate.sellOffer;
                const unsigned = new Mixed({ ...tx, Account: undefined });
                expect(new NFTokenCreateOfferInfo(unsigned, { address: tx.Destination } as any).getEventsLabel()).toEqual(
                    Localize.t('events.createNFTOffer'),
                );
            });
        });

        describe('getParticipants()', () => {
            it('should return the expected participants for buy offer', () => {
                const info = new NFTokenCreateOfferInfo(buyInstance, {} as any);
                expect(info.getParticipants()).toStrictEqual({
                    start: { address: 'rrrrrrrrrrrrrrrrrrrrrholvtp', tag: undefined },
                    end: undefined,
                });
            });
            it('should return the expected participants for sell offer', () => {
                const info = new NFTokenCreateOfferInfo(sellInstance, {} as any);
                expect(info.getParticipants()).toStrictEqual({
                    start: { address: 'rrrrrrrrrrrrrrrrrrrrrholvtp', tag: undefined },
                    end: { address: 'rrrrrrrrrrrrrrrrrrrrrholvtp', tag: undefined },
                });
            });
        });

        describe('getMonetaryDetails()', () => {
            it('should return the expected monetary details for buy offer', () => {
                const info = new NFTokenCreateOfferInfo(buyInstance, {} as any);
                expect(info.getMonetaryDetails()).toStrictEqual({
                    factor: [
                        {
                            action: 'DEC',
                            currency: 'XRP',
                            effect: 'POTENTIAL_EFFECT',
                            value: '1',
                        },
                    ],
                    mutate: {
                        DEC: [],
                        INC: [],
                    },
                });
            });

            it('should return the expected monetary details for sell offer', () => {
                const info = new NFTokenCreateOfferInfo(sellInstance, {} as any);
                expect(info.getMonetaryDetails()).toStrictEqual({
                    factor: [
                        {
                            action: 'INC',
                            currency: 'XRP',
                            effect: 'POTENTIAL_EFFECT',
                            value: '1',
                        },
                    ],
                    mutate: {
                        DEC: [],
                        INC: [],
                    },
                });
            });
        });
    });

    describe('Validation', () => {});
});
