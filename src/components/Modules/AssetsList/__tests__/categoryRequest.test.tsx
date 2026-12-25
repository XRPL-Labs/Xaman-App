/**
 * The asset list on Home takes the request of another screen for a category (issue 829: the block of the
 * NFTs on Events sends the user to the NFTs of the account).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import {
    requestAssetsCategory,
    takeAssetsCategoryRequest,
    REQUEST_LIFETIME_MS,
} from '@common/helpers/assetsCategoryRequest';
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';

import AssetsList from '../AssetsList';

jest.mock('../Tokens', () => ({ TokensList: 'TokensList' }));
jest.mock('../NFTs', () => ({ NFTsList: 'NFTsList' }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/constants', () => ({ AppScreens: { Overlay: { SwitchAssetCategory: 'SwitchAssetCategory' } } }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { action: jest.fn() } }));

describe('the asset list and a request for a category', () => {
    let tree: ReactTestRenderer | undefined;

    const mount = (address = 'rAccountOne') => {
        act(() => {
            tree = renderer.create(
                <AssetsList
                    style={{}}
                    account={{ address } as any}
                    discreetMode={false}
                    spendable
                    hapticFeedback={false}
                    hideTopElements={jest.fn()}
                />,
            );
        });
    };
    const shown = () => (tree!.toJSON() as any).type;

    beforeEach(() => {
        takeAssetsCategoryRequest();
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
    });

    it('starts with the tokens', () => {
        mount();

        expect(shown()).toBe('TokensList');
    });

    it('shows the NFTs when another screen asks for them', () => {
        mount();

        act(() => requestAssetsCategory(ASSETS_CATEGORY.NFTs));

        expect(shown()).toBe('NFTsList');
        // the request is used: a list that is made later starts with the tokens again
        expect(takeAssetsCategoryRequest()).toBeUndefined();
    });

    it('a list that is made a moment after the request starts with the NFTs', () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs);

        mount();

        expect(shown()).toBe('NFTsList');
    });

    it('a list that is made long after the request starts with the tokens', () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs, Date.now() - REQUEST_LIFETIME_MS - 1000);

        mount();

        expect(shown()).toBe('TokensList');
    });

    it('the user can go back to the tokens after the request', () => {
        mount();
        act(() => requestAssetsCategory(ASSETS_CATEGORY.NFTs));

        act(() => tree!.root.findByType('NFTsList' as any).props.onChangeCategoryPress(ASSETS_CATEGORY.Tokens));

        expect(shown()).toBe('TokensList');
    });

    it('does not listen any more after it is gone', () => {
        mount();
        act(() => tree!.unmount());
        tree = undefined;

        expect(() => requestAssetsCategory(ASSETS_CATEGORY.NFTs)).not.toThrow();
        // nobody took it
        expect(takeAssetsCategoryRequest()).toBe(ASSETS_CATEGORY.NFTs);
    });
});
