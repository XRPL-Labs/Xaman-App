/**
 * The error of a card prompt that ended because the card was not read (see @common/utils/tangemSession,
 * which gives it to the card flows). In its own file: one class in a file.
 */

/** The card prompt ended because the card was not read. The session is over; the user can start again. */
export class TangemCardNotReadError extends Error {
    code = 'CARD_NOT_READ';

    constructor(public nativeCode: string) {
        super('The Tangem card was not read');
        this.name = 'TangemCardNotReadError';
    }
}

export const isTangemCardNotRead = (error: unknown): boolean =>
    (error as any)?.name === 'TangemCardNotReadError' && (error as any)?.code === 'CARD_NOT_READ';
