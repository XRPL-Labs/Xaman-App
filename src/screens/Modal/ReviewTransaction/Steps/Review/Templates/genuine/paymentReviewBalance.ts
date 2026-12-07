/**
 * A payment with SendMax spends one currency and delivers another.
 * The spendable balance belongs next to the currency that leaves the account.
 */
export function paymentReceivesAmount(sendMax?: { currency?: string }): boolean {
    return Boolean(sendMax?.currency);
}

export function showSpendableNextToSendMax(
    sendMax?: { currency?: string },
    pathSelected?: boolean,
): boolean {
    // A chosen path replaces the Send Max row with the pay-with picker.
    return Boolean(sendMax?.currency) && !pathSelected;
}

/**
 * Does the sender pay the Send Max with a token that it issues itself (issue 729)?
 *
 * A Send Max with the sender as its issuer means "any issuer": the row shows what the account holds of that
 * code. An issuer holds none of its own token: it pays it by issuing it, up to the limits of its holders. So
 * "Available: 0" is not true there, and the row shows no "Available" line, as the Amount row of an issuer.
 *
 * The sender issues the code when the Amount is its own token with the same code, or when one of its lines with
 * that code has a balance below zero (what it issued on that line).
 */
export function sendMaxIssuedBySender(options: {
    /** the Send Max has the sender as its issuer ("any issuer") */
    sendMaxOfSender: boolean;
    sendMaxCurrency?: string;
    amountCurrency?: string;
    /** the Amount has the sender as its issuer */
    amountOfSender: boolean;
    lines?: Iterable<{ currency?: { currencyCode?: string }; balance?: string | number }>;
}): boolean {
    const { sendMaxOfSender, sendMaxCurrency, amountCurrency, amountOfSender, lines } = options;

    if (!sendMaxOfSender || !sendMaxCurrency) {
        return false;
    }

    if (amountOfSender && amountCurrency === sendMaxCurrency) {
        return true;
    }

    return Array.from(lines || []).some(
        (line) => line?.currency?.currencyCode === sendMaxCurrency && Number(line.balance) < 0,
    );
}
