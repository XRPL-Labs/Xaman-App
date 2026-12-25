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
 *
 * An issuer that also holds a token with the same code of another issuer (a line with that code above zero) keeps
 * the "Available" line: "any issuer" can pay with that held token, and the row shows what it holds of the code.
 * Not when the Amount is its own token with that code: that payment issues the token and uses no held token, so
 * a held amount under the Send Max would read as a shortage that is not there.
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

    // the Amount is its own token: the payment issues it and uses no held token of another issuer
    if (amountOfSender && amountCurrency === sendMaxCurrency) {
        return true;
    }

    const linesOfCode = Array.from(lines || []).filter((line) => line?.currency?.currencyCode === sendMaxCurrency);

    // it holds this code of another issuer: the row shows what it holds (issue 729)
    if (linesOfCode.some((line) => Number(line.balance) > 0)) {
        return false;
    }

    return linesOfCode.some((line) => Number(line.balance) < 0);
}
