/**
 * Feature test, NFC transport (issue 745): the rule for the one write of the page.
 */
import { checkNdefWriteTarget, TEST_TEXT, testRecord } from '../ndefWriteGuard';

const status = (tag: any, more: any = {}): any => ({
    supported: true,
    enabled: true,
    sessionActive: true,
    sessionId: 3,
    tagConnected: true,
    tagAvailable: true,
    tag,
    otherSession: 'none',
    otherSessionDetail: null,
    ...more,
});

const MEMORY_TAG_IOS = {
    type: 'mifare',
    family: 'ultralight',
    uid: '04112233445566',
    historicalBytes: null,
    applicationData: null,
    selectedAid: null,
};
const MEMORY_TAG_ANDROID = {
    type: 'mifare',
    family: 'ultralight',
    uid: '04112233445566',
    historicalBytes: null,
    applicationData: null,
    selectedAid: null,
    techs: ['NfcA', 'MifareUltralight', 'Ndef'],
    atqa: '4400',
    sak: 0,
};
// what the phones gave for a Tangem card (docs/nfc-transport.md)
const WALLET_CARD_IOS = {
    type: 'iso7816',
    uid: '04A1B2C3D4E5F6',
    historicalBytes: '80',
    applicationData: null,
    selectedAid: 'A000000812010208',
};
const WALLET_CARD_ANDROID = {
    type: 'iso7816',
    uid: '04A1B2C3D4E5F6',
    historicalBytes: '80',
    applicationData: null,
    selectedAid: null,
    techs: 'IsoDep,NfcA',
    atqa: '0400',
    sak: 32,
};

const EMPTY = { status: 'readWrite', capacity: 137, records: [] } as any;
const WALLET_NDEF = {
    status: 'readOnly',
    capacity: 801,
    records: [{ tnf: 4, type: '616E64726F69642E636F6D3A706B67', id: '', payload: '636F6D' }],
} as any;

describe('the write rule', () => {
    it.each([
        ['iOS', MEMORY_TAG_IOS],
        ['Android', MEMORY_TAG_ANDROID],
    ])('allows an empty memory tag that can be written (%s)', (_platform, tag) => {
        expect(checkNdefWriteTarget(status(tag), EMPTY)).toEqual({
            allowed: true,
            reasons: [],
            target: { uid: '04112233445566' },
        });
    });

    it('takes a tag with empty records only as empty', () => {
        const message = { ...EMPTY, records: [{ tnf: 0, type: '', id: '', payload: '' }] };
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), message).allowed).toBe(true);
    });

    it.each([
        ['iOS', WALLET_CARD_IOS],
        ['Android', WALLET_CARD_ANDROID],
    ])(
        'refuses a wallet card, with its own NDEF message and also when that message is empty (%s)',
        (_platform, tag) => {
            const own = checkNdefWriteTarget(status(tag), WALLET_NDEF);
            expect(own.allowed).toBe(false);
            expect(own.target).toBeUndefined();
            expect(own.reasons.join(' ')).toContain('wallet card');

            const empty = checkNdefWriteTarget(status(tag), EMPTY);
            expect(empty.allowed).toBe(false);
            expect(empty.reasons.join(' ')).toContain('wallet card');
        },
    );

    it.each([
        ['an ISO-DEP card that iOS gives as mifare (desfire)', { ...MEMORY_TAG_IOS, family: 'desfire' }],
        ['a mifare tag of the family plus', { ...MEMORY_TAG_IOS, family: 'plus' }],
        ['a mifare tag of an unknown family', { ...MEMORY_TAG_IOS, family: 'unknown' }],
        ['a mifare tag without a family', { ...MEMORY_TAG_IOS, family: undefined }],
        ['a MIFARE Classic tag', { ...MEMORY_TAG_ANDROID, family: 'classic' }],
        ['an ISO 15693 tag', { ...MEMORY_TAG_IOS, type: 'iso15693', family: undefined }],
        ['a FeliCa tag', { ...MEMORY_TAG_IOS, type: 'felica', family: undefined }],
        ['a tag of an unknown type', { ...MEMORY_TAG_IOS, type: 'unknown' }],
        ['a tag with ISO-DEP in its technology list', { ...MEMORY_TAG_ANDROID, techs: ['NfcA', 'IsoDep'] }],
        ['a tag that selected an application', { ...MEMORY_TAG_IOS, selectedAid: 'D2760000850101' }],
        ['a tag with historical bytes', { ...MEMORY_TAG_IOS, historicalBytes: '80' }],
        ['a tag with application data', { ...MEMORY_TAG_IOS, applicationData: '00' }],
        ['a tag without a UID', { ...MEMORY_TAG_IOS, uid: null }],
    ])('refuses %s', (_name, tag) => {
        const verdict = checkNdefWriteTarget(status(tag), EMPTY);
        expect(verdict.allowed).toBe(false);
        expect(verdict.reasons.length).toBeGreaterThan(0);
        expect(verdict.target).toBeUndefined();
    });

    it('refuses a tag that is not empty', () => {
        const one = { ...EMPTY, records: [testRecord()] };
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), one).reasons).toEqual([
            'the tag is not empty: it has 1 record(s)',
        ]);
        // an empty record and a record with data
        const two = { ...EMPTY, records: [{ tnf: 0, type: '', id: '', payload: '' }, testRecord()] };
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), two).allowed).toBe(false);
        // a record that says "empty" and has data
        const odd = { ...EMPTY, records: [{ tnf: 0, type: '', id: '', payload: 'AB' }] };
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), odd).allowed).toBe(false);
    });

    it.each(['readOnly', 'notSupported', 'unknown', undefined])('refuses a tag with the NDEF status %s', (value) => {
        const verdict = checkNdefWriteTarget(status(MEMORY_TAG_IOS), { ...EMPTY, status: value });
        expect(verdict.allowed).toBe(false);
        expect(verdict.reasons.join(' ')).toContain('can not be written');
    });

    it.each([
        ['0 (Android: a tag that is not NDEF-formatted; its write would format the tag)', 0],
        ['not there', undefined],
        ['null', null],
        ['a text', '137'],
        ['below 0', -1],
        ['not a number', NaN],
    ])('refuses a tag with the NDEF size %s', (_name, capacity) => {
        const message = { status: 'readWrite', records: [], capacity } as any;
        if (capacity === undefined) delete message.capacity;
        [MEMORY_TAG_IOS, MEMORY_TAG_ANDROID].forEach((tag) => {
            const verdict = checkNdefWriteTarget(status(tag), message);
            expect(verdict.allowed).toBe(false);
            expect(verdict.target).toBeUndefined();
            expect(verdict.reasons).toHaveLength(1);
            expect(verdict.reasons[0]).toContain('a write would format it');
        });
    });

    it('refuses when a fact is missing', () => {
        expect(checkNdefWriteTarget(undefined, EMPTY).allowed).toBe(false);
        expect(checkNdefWriteTarget(null, EMPTY).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(null), EMPTY).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS, { sessionActive: false }), EMPTY).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS, { tagConnected: false }), EMPTY).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), undefined).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), null).allowed).toBe(false);
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), { status: 'readWrite' } as any).allowed).toBe(false);
    });

    it('refuses, at the second check, a tag that is not the tag of the first check', () => {
        const first = checkNdefWriteTarget(status(MEMORY_TAG_IOS), EMPTY).target!;
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS), EMPTY, first).allowed).toBe(true);

        const otherTag = { ...MEMORY_TAG_IOS, uid: '04AABBCCDDEEFF' };
        expect(checkNdefWriteTarget(status(otherTag), EMPTY, first).reasons).toEqual([
            'the tag is not the tag of the first check',
        ]);
        // the same tag in another session of the page
        expect(checkNdefWriteTarget(status(MEMORY_TAG_IOS, { sessionId: 4 }), EMPTY, first).allowed).toBe(true);
    });
});

describe('the record of the write', () => {
    it('is one NFC Forum text record with the fixed test text', () => {
        const record = testRecord();
        expect(record).toEqual({ tnf: 1, type: '54', id: '', payload: expect.any(String) });
        const payload = Buffer.from(record.payload, 'hex');
        expect(payload[0]).toBe(2);
        expect(payload.subarray(1, 3).toString('utf8')).toBe('en');
        expect(payload.subarray(3).toString('utf8')).toBe(TEST_TEXT);
        expect(TEST_TEXT).toBe('Xaman NFC transport test');
    });
});
