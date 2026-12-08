/**
 * issue 804: the token block of a review (icon, code, name) and its place in the review of a TrustSet.
 */
import React from 'react';
import { InteractionManager } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import BackendService from '@services/BackendService';
import LedgerService from '@services/LedgerService';
import CurrencyRepository from '@store/repositories/currency';

import { Avatar } from '@components/General';
import { AccountElement } from '@components/Modules';

import TokenDetails from '../TokenDetails';
import TrustSetTemplate from '../TrustSet';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getCuratedIOUs: jest.fn() } }));
jest.mock('@store/repositories/currency', () => ({ __esModule: true, default: { findOne: jest.fn() } }));

const Issuer = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const Other = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const Icon = 'https://example.test/net.png';

const findOne = CurrencyRepository.findOne as jest.Mock;
const curated = BackendService.getCuratedIOUs as jest.Mock;

const list = (currencies: Record<string, object>) => ({ details: { Party: { name: 'Party', currencies } } });

describe('TokenDetails', () => {
    let tree: ReactTestRenderer | undefined;

    beforeEach(() => {
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task: any) => {
            task?.();
            return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
        });
        findOne.mockReset();
        curated.mockReset();
        findOne.mockReturnValue(undefined);
        curated.mockResolvedValue({ details: {} });
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.restoreAllMocks();
    });

    const render = async (currency = 'NET', issuer = Issuer) => {
        await act(async () => {
            tree = renderer.create(<TokenDetails issuer={issuer} currency={currency} />);
        });
        // the host element only: a component passes its test id on to it
        const byId = (testID: string) =>
            tree!.root.findAll((node) => node.props?.testID === testID && typeof node.type === 'string');
        return {
            code: byId('token-details-code').map((node) => node.props.children),
            name: byId('token-details-name').map((node) => node.props.children),
            icon: tree!.root.findByType(Avatar).props.source,
        };
    };

    const netOf = (issuer: string, name = 'Net token', avatar = Icon) =>
        list({ NET: { issuer, currency: 'NET', name, avatar } });

    it('a token the app has and the list has: the answer of the list wins', async () => {
        findOne.mockReturnValue({ name: 'Old name', avatarUrl: 'https://example.test/old.png' });
        curated.mockResolvedValue(netOf(Issuer));
        const shown = await render();
        expect(findOne).toHaveBeenCalledWith({ issuer: Issuer, currencyCode: 'NET' });
        expect(curated).toHaveBeenCalledWith({ issuer: Issuer });
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual(['Net token']);
        expect(shown.icon).toEqual({ uri: Icon });
    });

    it('what the app has shows first, while the list has no answer yet', async () => {
        let answer!: (value: unknown) => void;
        findOne.mockReturnValue({ name: 'Stored name', avatarUrl: Icon });
        curated.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        expect((await render()).name).toEqual(['Stored name']);
        await act(async () => { answer(netOf(Issuer)); });
        const names = tree!.root
            .findAll((node) => node.props?.testID === 'token-details-name' && typeof node.type === 'string')
            .map((node) => node.props.children);
        expect(names).toEqual(['Net token']);
    });

    it('a token that left the list loses the name and icon that the app had', async () => {
        findOne.mockReturnValue({ name: 'Old name', avatarUrl: Icon });
        curated.mockResolvedValue({ details: {} });
        const shown = await render();
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual([]);
        expect(shown.icon).not.toEqual({ uri: Icon });
    });

    it('no answer of the list (no connection): what the app had stays', async () => {
        findOne.mockReturnValue({ name: 'Stored name', avatarUrl: Icon });
        curated.mockRejectedValue(new Error('offline'));
        const shown = await render();
        expect(shown.name).toEqual(['Stored name']);
        expect(shown.icon).toEqual({ uri: Icon });

        act(() => tree?.unmount());
        // an answer that is no list is no answer
        curated.mockResolvedValue({});
        expect((await render()).name).toEqual(['Stored name']);
    });

    it('a token the app does not have: name and icon from the token list, for this issuer', async () => {
        curated.mockResolvedValue(netOf(Issuer));
        const shown = await render();
        expect(curated).toHaveBeenCalledWith({ issuer: Issuer });
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual(['Net token']);
        expect(shown.icon).toEqual({ uri: Icon });
    });

    it('the same code of another issuer gives no name and no icon', async () => {
        curated.mockResolvedValue(netOf(Other));
        const shown = await render();
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual([]);
        expect(shown.icon).not.toEqual({ uri: Icon });
    });

    it('another code of the same issuer gives no name', async () => {
        curated.mockResolvedValue(list({ ABC: { issuer: Issuer, currency: 'ABC', name: 'Abc token', avatar: Icon } }));
        expect((await render()).name).toEqual([]);
    });

    it('an unknown token, a store that throws, a request that fails: the code alone', async () => {
        findOne.mockImplementation(() => { throw new Error('no store'); });
        curated.mockRejectedValue(new Error('offline'));
        const shown = await render();
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual([]);
    });

    it('a three character code in its 40 character form is looked up as that code', async () => {
        findOne.mockReturnValue({ name: 'Stored name', avatarUrl: Icon });
        curated.mockResolvedValue(netOf(Issuer));
        // "NET" as 40 hex characters
        const shown = await render('0000000000000000000000004E45540000000000');
        expect(findOne).toHaveBeenCalledWith({ issuer: Issuer, currencyCode: 'NET' });
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual(['Net token']);
    });

    it('the store is not asked with a text that is no address or no code', async () => {
        await render('NE"');
        act(() => tree?.unmount());
        await render('NET', `${Issuer}" OR "1"=="1`);
        act(() => tree?.unmount());
        await render('NET', '');
        expect(findOne).not.toHaveBeenCalled();
    });

    it('a name that is the code is not shown twice; a long code shows as text and is never cut', async () => {
        curated.mockResolvedValue(netOf(Issuer, 'NET'));
        const same = await render();
        expect(same.code).toEqual(['NET']);
        expect(same.name).toEqual([]);

        act(() => tree?.unmount());
        curated.mockResolvedValue({ details: {} });
        // "SOLO" as a 40 character code
        const shown = await render('534F4C4F00000000000000000000000000000000');
        expect(shown.code).toEqual(['SOLO']);
        // the code is never cut to one line
        const lines = (testID: string) => tree!.root
            .findAll((node) => node.props?.testID === testID && typeof node.type === 'string')
            .map((node) => node.props.numberOfLines);
        expect(lines('token-details-code')).toEqual([undefined]);
    });

    describe('in the review of a TrustSet', () => {
        const renderTrustSet = async (props: object) => {
            (LedgerService.getAccountTransferRate as jest.Mock) = jest.fn().mockResolvedValue(0);
            await act(async () => {
                tree = renderer.create(React.createElement(TrustSetTemplate, props as any));
            });
            // the token block and the account block, in the order of the screen
            const blocks = tree!.root.findAll((node) => node.type === TokenDetails || node.type === AccountElement);
            return blocks;
        };

        it('the token is above the issuer, and the code is on screen once (no bare code row)', async () => {
            const transaction = { Issuer, Currency: 'NET', Limit: 100, Flags: {}, JsonRaw: { Flags: 0 } };
            const source = { address: Other, flags: {}, lines: [] };
            const blocks = await renderTrustSet({ source, transaction, payload: {} });
            expect(blocks.map((node) => node.type)).toEqual([TokenDetails, AccountElement]);
            expect(blocks[0].props).toEqual({ issuer: Issuer, currency: 'NET' });
            expect(blocks[1].props.address).toBe(Issuer);
            const withCode = tree!.root
                .findAll((node) => typeof node.type === 'string' && node.props?.children === 'NET');
            expect(withCode.map((node) => node.props.testID)).toEqual(['token-details-code']);
        });

        it('"Remove" also for a code in its 40 character form, when the account has that line', async () => {
            const transaction = { Issuer, Currency: '0000000000000000000000004E45540000000000', Limit: 0,
                Flags: { tfSetNoRipple: true }, JsonRaw: { Flags: 0x00020000 } };
            const source = { address: Other, flags: { defaultRipple: false },
                lines: [{ currency: { issuer: Issuer, currencyCode: 'NET' } }] };
            await renderTrustSet({ source, transaction, payload: {} });
            expect((tree!.root.instance as any).state.isSetDefaultState).toBe(true);
        });

        it('the repair of an issuer: the token is of the account itself, the block under is the holder', async () => {
            const transaction = { Issuer: Other, Currency: 'ABC', Limit: 0, Flags: { tfClearNoRipple: true },
                JsonRaw: { Flags: 0x00040000 } };
            const source = { address: Issuer, flags: { defaultRipple: true }, lines: [] };
            const blocks = await renderTrustSet({ source, transaction, payload: { issuerRepair: 'line' } });
            expect(blocks[0].props).toEqual({ issuer: Issuer, currency: 'ABC' });
            expect(blocks[1].props.address).toBe(Other);
        });
    });
});
