/**
 * The side of the picture in the NFT dialog (issue 829): as large as the card allows, smaller when the
 * window is low or the content under the picture is long, so the buttons stay on the screen.
 */
import { NFT_DIALOG_IMAGE_MIN, nftDialogImageSize } from '../imageSize';

describe('the side of the picture in the NFT dialog', () => {
    it('the full side before the dialog is measured', () => {
        expect(nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: 0, restHeight: 0 })).toBe(200);
        expect(nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: 77, restHeight: 0 })).toBe(200);
        expect(nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: NaN, restHeight: 300 })).toBe(200);
    });

    it('the full side when the card has room for it', () => {
        // a 393 x 852 window: the card can be 766 high
        expect(nftDialogImageSize({ max: 255, cardMaxHeight: 766, headerHeight: 77, restHeight: 380 })).toBe(255);
    });

    it('a 375 x 667 window with an open offer: a smaller picture, all of the content fits the card', () => {
        const cardMaxHeight = 667 * 0.9;
        const headerHeight = 77;
        // name, id, offer line with its button, three buttons, paddings
        const restHeight = 392;

        const side = nftDialogImageSize({ max: 200, cardMaxHeight, headerHeight, restHeight });

        expect(side).toBe(131);
        expect(headerHeight + restHeight + side).toBeLessThanOrEqual(cardMaxHeight);
    });

    it('more content under the picture: a smaller picture', () => {
        const side = (restHeight: number) =>
            nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: 75, restHeight });

        expect(side(300)).toBe(200);
        expect(side(350)).toBe(175);
        expect(side(400)).toBe(125);
    });

    it('not smaller than the least side: the content then scrolls', () => {
        expect(nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: 75, restHeight: 500 })).toBe(
            NFT_DIALOG_IMAGE_MIN,
        );
        expect(nftDialogImageSize({ max: 200, cardMaxHeight: 600, headerHeight: 75, restHeight: 900 })).toBe(
            NFT_DIALOG_IMAGE_MIN,
        );
    });

    it('a whole number of points, never more than the free room', () => {
        const side = nftDialogImageSize({ max: 200, cardMaxHeight: 600.3, headerHeight: 76.5, restHeight: 391.5 });

        expect(side).toBe(132);
        expect(Number.isInteger(side)).toBe(true);
    });

    it('a card that is narrower than the least side keeps the side of the card', () => {
        expect(nftDialogImageSize({ max: 80, cardMaxHeight: 600, headerHeight: 75, restHeight: 500 })).toBe(80);
    });
});
