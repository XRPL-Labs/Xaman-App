/**
 * The side of the picture in the NFT dialog (issue 829).
 *
 * The picture is a square, as large as the card allows. On a low window, or with more lines under it (an
 * open offer, a reason why an action is not possible), the picture gives its room to them: all the buttons
 * stay on the screen. Below the least side the content of the dialog scrolls.
 */

/** The least side of the picture. */
const NFT_DIALOG_IMAGE_MIN = 96;

const nftDialogImageSize = (input: {
    /** the side of the picture when there is room for it */
    max: number;
    /** the most height that the card can have */
    cardMaxHeight: number;
    /** the height of the header of the card, as measured (0: not measured) */
    headerHeight: number;
    /** the height of the content without the picture, with its paddings, as measured (0: not measured) */
    restHeight: number;
}): number => {
    const { max, cardMaxHeight, headerHeight, restHeight } = input;

    const known = [max, cardMaxHeight, headerHeight, restHeight].every((value) => Number.isFinite(value) && value > 0);
    if (!known) {
        return max;
    }

    const free = Math.floor(cardMaxHeight - headerHeight - restHeight);
    return Math.max(Math.min(NFT_DIALOG_IMAGE_MIN, max), Math.min(max, free));
};

export { NFT_DIALOG_IMAGE_MIN, nftDialogImageSize };
