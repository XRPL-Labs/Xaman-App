/**
 * The ledger calls of the NFT actions (issue 829): the count of the NFTs of an account from one request,
 * and the open sell offers of an account for one NFT. Which request goes out follows the URIToken
 * amendment of the network, as for the NFT list.
 */
import LedgerService from '../LedgerService';
import NetworkService from '../NetworkService';

const ACCOUNT = 'ra95XPFduGuMfru7YjcpnHLdtvrbqfLbTn';
const OTHER = 'rNYwAV2gxJ8ReVqLaLPHDJRZzdwpbahLqM';
const NFT = '000800002CF05DFC6363FAF90911CA4452F11D48F33391CEC4FF466F000628D4';
const URITOKEN = '39C3338F44DC3540171C48ADC38348F2324D1523F33E8948D682F3ECD51A54DF';

describe('the ledger calls of the NFT actions', () => {
    let send: jest.SpyInstance;

    const network = (uriToken: boolean) => {
        jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({
            isFeatureEnabled: (amendment: string) => amendment === 'URIToken' && uriToken,
        } as any);
    };

    beforeEach(() => {
        send = jest.spyOn(NetworkService, 'send');
    });

    afterEach(() => jest.restoreAllMocks());

    describe('the count of the NFTs of an account', () => {
        it('NFToken network: one request for one page', async () => {
            network(false);
            send.mockResolvedValueOnce({ account_nfts: [{ NFTokenID: 'A' }, { NFTokenID: 'B' }, { NFTokenID: 'C' }] });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 3, more: false });
            expect(send).toHaveBeenCalledTimes(1);
            expect(send).toHaveBeenCalledWith({ command: 'account_nfts', account: ACCOUNT, limit: 400 });
        });

        it('URIToken network: one request for the URITokens only', async () => {
            network(true);
            send.mockResolvedValueOnce({ account_objects: [{ index: 'A' }, { index: 'B' }] });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 2, more: false });
            expect(send).toHaveBeenCalledTimes(1);
            expect(send).toHaveBeenCalledWith(
                expect.objectContaining({
                    command: 'account_objects',
                    account: ACCOUNT,
                    type: 'uri_token',
                    limit: 400,
                }),
            );
        });

        it.each([false, true])('more pages (URIToken network: %s): "at least", no second request', async (uri) => {
            network(uri);
            const page = Array.from({ length: 400 }, (_, index) => ({ index: String(index) }));
            send.mockResolvedValueOnce({ account_nfts: page, account_objects: page, marker: 'next' });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 400, more: true });
            expect(send).toHaveBeenCalledTimes(1);
        });

        it('URIToken network: a page with few URITokens and a marker is not the whole list', async () => {
            network(true);
            // the node counts the objects it looked at against the limit, not the URITokens
            send.mockResolvedValueOnce({ account_objects: [], marker: 'm1' });
            send.mockResolvedValueOnce({ account_objects: [{ index: 'A' }], marker: 'm2' });
            send.mockResolvedValueOnce({ account_objects: [{ index: 'B' }, { index: 'C' }] });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 3, more: false });
            expect(send).toHaveBeenCalledTimes(3);
            expect(send.mock.calls.map(([request]) => request.marker)).toEqual([undefined, 'm1', 'm2']);
            expect(send.mock.calls.every(([request]) => request.type === 'uri_token' && request.limit === 400)).toBe(
                true,
            );
        });

        it('URIToken network: not more than five requests; then NFTs without a known number', async () => {
            network(true);
            send.mockResolvedValue({ account_objects: [], marker: 'again' });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 0, more: true });
            expect(send).toHaveBeenCalledTimes(5);
        });

        it('URIToken network: a later page that fails leaves a lower limit', async () => {
            network(true);
            send.mockResolvedValueOnce({ account_objects: [{ index: 'A' }, { index: 'B' }], marker: 'm1' });
            send.mockResolvedValueOnce({ error: 'slowDown' });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 2, more: true });
        });

        it.each([false, true])('no NFT (URIToken network: %s)', async (uri) => {
            network(uri);
            send.mockResolvedValueOnce({ account_nfts: [], account_objects: [] });

            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toEqual({ count: 0, more: false });
        });

        it.each([false, true])('not known without a list from the node (URIToken network: %s)', async (uri) => {
            network(uri);
            send.mockResolvedValueOnce({ error: 'actNotFound' });
            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toBeUndefined();

            send.mockResolvedValueOnce({});
            expect(await LedgerService.getAccountNFTCount(ACCOUNT)).toBeUndefined();
        });
    });

    describe('the open sell offers of an account for an NFT', () => {
        it('URIToken network: the offer that the URIToken holds', async () => {
            network(true);
            send.mockResolvedValueOnce({ node: { Owner: ACCOUNT, Amount: '5000000', Destination: OTHER } });

            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, URITOKEN)).toEqual([
                { amount: '5000000', destination: OTHER },
            ]);
            expect(send).toHaveBeenCalledWith({ command: 'ledger_entry', ledger_index: 'validated', index: URITOKEN });
        });

        it('URIToken network: no offer on the URIToken, or a URIToken of another owner', async () => {
            network(true);
            send.mockResolvedValueOnce({ node: { Owner: ACCOUNT } });
            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, URITOKEN)).toEqual([]);

            send.mockResolvedValueOnce({ node: { Owner: OTHER, Amount: '1' } });
            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, URITOKEN)).toEqual([]);
        });

        it('NFToken network: the sell offers of the account, not those of others', async () => {
            network(false);
            send.mockResolvedValueOnce({
                nft_id: NFT,
                offers: [
                    { amount: '0', destination: OTHER, flags: 1, nft_offer_index: 'AAA', owner: ACCOUNT },
                    { amount: '7', flags: 1, nft_offer_index: 'BBB', owner: OTHER },
                ],
            });

            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, NFT)).toEqual([
                { amount: '0', destination: OTHER, index: 'AAA' },
            ]);
            expect(send).toHaveBeenCalledWith({ command: 'nft_sell_offers', nft_id: NFT, ledger_index: 'validated' });
        });

        it('NFToken network: "no object" from the node means no offer', async () => {
            network(false);
            send.mockResolvedValueOnce({ error: 'objectNotFound' });

            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, NFT)).toEqual([]);
        });

        it.each([false, true])('not known for another error or no answer (URIToken network: %s)', async (uri) => {
            network(uri);
            send.mockResolvedValueOnce({ error: 'noNetwork' });
            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, NFT)).toBeUndefined();

            send.mockRejectedValueOnce(new Error('offline'));
            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, NFT)).toBeUndefined();

            send.mockResolvedValueOnce(undefined);
            expect(await LedgerService.getAccountNFTSellOffers(ACCOUNT, NFT)).toBeUndefined();
        });
    });
});
