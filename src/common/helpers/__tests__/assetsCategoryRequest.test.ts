/**
 * A request for a category of the asset list on Home (issue 829: Events sends the user to the NFTs).
 */
import { ASSETS_CATEGORY } from '@screens/Overlay/SwitchAssetCategory/types';

import {
    REQUEST_LIFETIME_MS,
    onAssetsCategoryRequest,
    requestAssetsCategory,
    takeAssetsCategoryRequest,
} from '../assetsCategoryRequest';

describe('assetsCategoryRequest', () => {
    beforeEach(() => {
        // no request of another test
        takeAssetsCategoryRequest();
    });

    it('tells the lists that listen', () => {
        const listener = jest.fn();
        const end = onAssetsCategoryRequest(listener);

        requestAssetsCategory(ASSETS_CATEGORY.NFTs);
        expect(listener).toHaveBeenCalledWith(ASSETS_CATEGORY.NFTs);

        end();
        requestAssetsCategory(ASSETS_CATEGORY.NFTs);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('waits for a list that is made a moment later, one time', () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs, 1000);

        expect(takeAssetsCategoryRequest(1500)).toBe(ASSETS_CATEGORY.NFTs);
        expect(takeAssetsCategoryRequest(1600)).toBeUndefined();
    });

    it('does not move a list long after the tap', () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs, 1000);

        expect(takeAssetsCategoryRequest(1000 + REQUEST_LIFETIME_MS + 1)).toBeUndefined();
        // and it is gone
        expect(takeAssetsCategoryRequest(1001)).toBeUndefined();
    });

    it('drops a request from a clock that went back', () => {
        requestAssetsCategory(ASSETS_CATEGORY.NFTs, 5000);

        expect(takeAssetsCategoryRequest(4000)).toBeUndefined();
    });

    it('has nothing without a request', () => {
        expect(takeAssetsCategoryRequest()).toBeUndefined();
    });
});
