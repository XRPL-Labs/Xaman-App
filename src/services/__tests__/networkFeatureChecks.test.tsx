/**
 * The two amendment checks of the app, on networks that have only one of the two amendments (issue 628).
 *
 * `Hooks` and `URIToken` are on together on Xahau and off together on the XRP Ledger, so a check that
 * tests the other amendment gives the same result there. These tests use a network where they differ.
 *
 * The chain is the real one: the answer of the node (`ledger_entry` of the Amendments object) is stored
 * on the network in a datastore, `isFeatureEnabled` reads it, and the two users of the check act on it.
 */
import { values } from 'lodash';
import Realm from 'realm';

import * as models from '@store/models';
import { populateNetworks } from '@store/models/schemas/populate';
import NetworkRepository from '@store/repositories/network';

import GlobalTemplate from '@screens/Modal/ReviewTransaction/Steps/Review/Templates/genuine/Global';

import LedgerService from '../LedgerService';
import NetworkService from '../NetworkService';

jest.mock('@components/General', () => ({ InfoMessage: () => null, ServiceFeeSpendable: () => null }));
jest.mock('@components/Modules', () => ({
    FeePicker: () => null,
    ServiceFee: () => null,
    AccountElement: () => null,
    HooksExplainer: () => null,
}));
jest.mock('@components/Modules/HooksExplainer/HooksExplainer', () => ({
    HookExplainerOrigin: { ReviewPayload: 'ReviewPayload', TransactionDetails: 'TransactionDetails' },
}));

// The IDs as the nodes of Xahau Mainnet and Xahau Testnet give them (`feature`, 2026-12-03).
// They are written out here: this test must not take them from the table that it checks.
const HOOKS = 'ECE6819DBA5DB528F1A241695F5A9811EF99467CDE22510954FD357780BBD078';
const URITOKEN = 'ECF412BE0964EC2E71DCF807EEEA6EA8470D3DB15173D46F28AB6E234860AC32';
// an amendment that has nothing to do with the two (Flow)
const OTHER = '740352F2412A9909880C23A559FCECEDA3BE2126FED62FC7660D628A06927F11';

const ACCOUNT = 'rrrrrrrrrrrrrrrrrrrrBZbvji';

describe('amendment checks on a network with one of the two amendments', () => {
    let instance: Realm;
    let network: models.NetworkModel;
    let send: jest.SpyInstance;

    // the node gives this list, the app stores it on the network (NetworkService.updateNetworkFeatures)
    const nodeHasAmendments = async (amendments: string[]) => {
        send.mockResolvedValueOnce({ node: { LedgerEntryType: 'Amendments', Amendments: amendments } });
        NetworkService.updateNetworkFeatures();
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
        expect(send).toHaveBeenLastCalledWith({
            command: 'ledger_entry',
            index: '7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4',
        });
        send.mockClear();
    };

    const nftRequest = async () => {
        send.mockResolvedValueOnce({ account_nfts: [], account_objects: [] });
        await LedgerService.getAccountNFTs(ACCOUNT);
        expect(send).toHaveBeenCalledTimes(1);
        const request = send.mock.calls[0][0];
        send.mockClear();
        return request.type ? `${request.command} ${request.type}` : request.command;
    };

    const reviewShowsHookExplainer = (TransactionType = 'Payment') => {
        const template = new GlobalTemplate({
            transaction: { Type: TransactionType, Fee: undefined },
            payload: { isMultiSign: () => false },
            source: { address: ACCOUNT },
        } as any);
        return template.renderHookExplainer() !== null;
    };

    beforeAll(() => {
        instance = new Realm({ schema: values(models), path: './.jest/realmInMemoryIssue628', inMemory: true });
        instance.write(() => populateNetworks(instance));
        [network] = instance.objects<models.NetworkModel>(models.NetworkModel.schema.name);
    });

    afterAll(() => {
        instance.close();
    });

    beforeEach(() => {
        send = jest.spyOn(NetworkService, 'send');
        jest.spyOn(NetworkService, 'getNetwork').mockReturnValue(network);
        jest.spyOn(NetworkRepository, 'update').mockImplementation((object: any) => {
            expect(String(object.id)).toBe(String(network.id));
            instance.write(() => {
                network.amendments = object.amendments;
            });
            return Promise.resolve(network) as any;
        });
    });

    afterEach(() => jest.restoreAllMocks());

    it('a new network has no amendments: the two checks say no', () => {
        expect(network.isFeatureEnabled('Hooks')).toBe(false);
        expect(network.isFeatureEnabled('URIToken')).toBe(false);
    });

    it.each([
        // amendments of the network | Hooks | URIToken | request for the NFT list | Hook explainer in the review
        ['Hooks only', [OTHER, HOOKS], true, false, 'account_nfts', true],
        ['URIToken only', [URITOKEN, OTHER], false, true, 'account_objects uri_token', false],
        ['Hooks and URIToken (Xahau)', [HOOKS, OTHER, URITOKEN], true, true, 'account_objects uri_token', true],
        ['none of the two (XRP Ledger)', [OTHER], false, false, 'account_nfts', false],
        ['an empty list', [], false, false, 'account_nfts', false],
    ])('%s', async (_name, amendments, hooks, uriToken, request, explainer) => {
        await nodeHasAmendments(amendments);

        expect(Array.from(network.amendments!)).toEqual(amendments);

        expect(network.isFeatureEnabled('Hooks')).toBe(hooks);
        expect(network.isFeatureEnabled('URIToken')).toBe(uriToken);

        // the NFT list of the home screen: URITokens on a URIToken network, NFTokens on the others
        expect(await nftRequest()).toBe(request);

        // the review of a sign request: the Hook explainer on a Hooks network
        expect(reviewShowsHookExplainer()).toBe(explainer);
        // SetHook has its own explainer at the top of the review: never a second one
        expect(reviewShowsHookExplainer('SetHook')).toBe(false);
    });

    it('an answer of the node without a list keeps the stored list', async () => {
        await nodeHasAmendments([HOOKS]);
        send.mockResolvedValueOnce({ error: 'entryNotFound' });
        NetworkService.updateNetworkFeatures();
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
        expect(NetworkRepository.update).toHaveBeenCalledTimes(1);
        expect(network.isFeatureEnabled('Hooks')).toBe(true);
        expect(network.isFeatureEnabled('URIToken')).toBe(false);
    });
});
