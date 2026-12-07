/**
 * Feature test, NFC transport (issue 745): the rule for the one write of this page.
 *
 * A write goes only to an EMPTY NDEF tag that is a plain memory tag, and never to a wallet card.
 * `checkNdefWriteTarget` proves that from what the transport knows, and refuses when one fact is missing:
 *
 *   - Tag type `mifare` with family `ultralight` (an NFC Forum Type 2 tag: MIFARE Ultralight, NTAG). Such
 *     a tag is memory only. A wallet card is a card with a processor: it answers ISO 7816 commands
 *     (ISO-DEP), so it has the type `iso7816` (or, on iOS without a listed application, `mifare` with the
 *     family `desfire`, `plus` or `unknown`). Every type and family that is not `mifare` / `ultralight`
 *     is refused; so is a tag with ISO-DEP in its technology list and a tag that selected an application.
 *   - The tag is an NDEF tag: it has a known NDEF size (`capacity` above 0). Android gives `readWrite` with
 *     the size 0 and no records for a tag that is NOT NDEF-formatted, and its write would format that tag:
 *     data in another form on it (a ticket, a key card) would be lost. Such a tag is refused.
 *   - The tag can be written (`readWrite`) and holds no record (or empty records only).
 *   - The tag of the write is the tag of the check: the same UID.
 *
 * The page does the check two times: before the question to the user, and again after the answer (the
 * session can be another one then: the page can use a session of its own for each step).
 *
 * Not possible with this rule: a write to an NDEF tag of another type (Type 4, Type 5). JavaScript can not
 * prove that such a tag is not a card with applications.
 *
 * A limit of the proof: "no record" is what the phone reads. Android also gives no record for an NDEF
 * message that it can not read, and JavaScript can not see the difference. So the question to the user does
 * not say "the tag is empty": it says what the phone read and that other data on the tag can be lost.
 */
import { Buffer } from 'buffer';

import type { NfcNdefMessage, NfcNdefRecord, NfcStatus } from '@common/libs/nfcTransport';

/* Constants ==================================================================== */
export const TEST_TEXT = 'Xaman NFC transport test';

const hex = (text: string): string => Buffer.from(text, 'utf8').toString('hex').toUpperCase();

/** The record that the page writes: an NFC Forum text record (type "T", UTF-8, language "en"). */
export const testRecord = (): NfcNdefRecord => ({
    tnf: 1,
    type: '54',
    id: '',
    payload: `02${hex('en')}${hex(TEST_TEXT)}`,
});

/* Types ==================================================================== */
export interface NdefWriteTarget {
    uid: string;
}

export interface NdefWriteVerdict {
    allowed: boolean;
    /** why not (English); empty when allowed */
    reasons: string[];
    /** the tag that was checked; only when allowed */
    target?: NdefWriteTarget;
}

/* Check ==================================================================== */
const isEmptyRecord = (record: any): boolean => record?.tnf === 0 && !record?.type && !record?.id && !record?.payload;

/**
 * @param status the status of the transport, read directly before this check
 * @param message the NDEF message of the tag, read directly before this check
 * @param first for the second check: the target of the first check
 */
export const checkNdefWriteTarget = (
    status: NfcStatus | null | undefined,
    message: NfcNdefMessage | null | undefined,
    first?: NdefWriteTarget,
): NdefWriteVerdict => {
    const reasons: string[] = [];
    const tag = status?.tag;

    if (!status || status.sessionActive !== true || status.tagConnected !== true || !tag) {
        return { allowed: false, reasons: ['no session with a connected tag'] };
    }

    if (tag.type !== 'mifare' || tag.family !== 'ultralight') {
        reasons.push(
            `the tag is not a plain memory tag (type mifare, family ultralight): type ${String(tag.type)}, family ${String(
                tag.family,
            )}. It can be a wallet card`,
        );
    }
    if (/isodep/i.test(String(tag.techs ?? ''))) {
        reasons.push('the tag answers ISO 7816 commands (ISO-DEP): it can be a wallet card');
    }
    if (tag.selectedAid) {
        reasons.push('the tag selected an application: it is a card with applications');
    }
    if (tag.historicalBytes || tag.applicationData) {
        reasons.push('the tag has ISO 14443-4 data: it is a card with a processor');
    }
    if (typeof tag.uid !== 'string' || tag.uid.length === 0) {
        reasons.push('the tag has no UID');
    }

    if (!message || message.status !== 'readWrite') {
        reasons.push(`the tag can not be written (NDEF status ${String(message?.status)})`);
    }
    if (typeof message?.capacity !== 'number' || !(message.capacity > 0)) {
        reasons.push(
            `the tag is not an NDEF tag, or its NDEF size is not known (capacity ${String(
                message?.capacity,
            )}): a write would format it`,
        );
    }
    const records = Array.isArray(message?.records) ? message!.records : undefined;
    if (!records) {
        reasons.push('the NDEF message of the tag is not known');
    } else if (!records.every(isEmptyRecord)) {
        reasons.push(`the tag is not empty: it has ${records.length} record(s)`);
    }

    if (first && first.uid !== tag.uid) {
        reasons.push('the tag is not the tag of the first check');
    }

    if (reasons.length > 0) {
        return { allowed: false, reasons };
    }
    return { allowed: true, reasons: [], target: { uid: tag.uid as string } };
};
