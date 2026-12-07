/**
 * Feature test, NFC transport (issue 745): the read-only card commands of the page and the gate for them.
 */
import {
    cardIdOf,
    checkReadOnlyCommand,
    crc16a,
    decodeTlv,
    decryptAnswer,
    defaultAccessCodeHash,
    openSession,
    readCommand,
    readPayload,
    summarize,
    tlv,
} from '../tangemRead';

import {
    CARD_ID,
    CARD_UID,
    DEFAULT_ACCESS_CODE_HASH,
    FIRMWARE,
    instructions,
    makeCard,
    useNodeRandomSource,
} from './cardSimulation';

useNodeRandomSource();

const split = (answer: string) => ({ data: answer.slice(0, -4), sw: answer.slice(-4) });

describe('the commands', () => {
    it('makes the hash of the default access code as Node does', () => {
        expect(defaultAccessCodeHash()).toBe(DEFAULT_ACCESS_CODE_HASH);
    });

    it('has the CRC-A of ISO 14443-3 (the two examples of the standard)', () => {
        expect(crc16a('0000')).toBe('A01E');
        expect(crc16a('1234')).toBe('26CF');
    });

    it('makes and reads a TLV, also one of more than 254 bytes', () => {
        expect(tlv(0x23, '01')).toBe('230101');
        const long = 'AB'.repeat(300);
        expect(tlv(0x68, long)).toBe(`68FF012C${long}`);
        expect(decodeTlv(`230101${tlv(0x68, long)}`)).toEqual([
            { tag: 0x23, value: '01' },
            { tag: 0x68, value: long },
        ]);
        expect(() => decodeTlv('1020AA')).toThrow('TLV 10');
    });

    it('makes the plain READ of the card: these bytes, and no other', () => {
        const command = readCommand(readPayload('card'), 'none');
        // 00 F2 00 00 | Lc 25 | PIN: 10 20 <SHA-256 of the default access code> | interaction mode: 23 01 01
        expect(command).toBe(`00F2000025${`1020${DEFAULT_ACCESS_CODE_HASH}`}230101`);
    });

    it('makes the plain READ of the wallet list: these bytes, and no other', () => {
        const command = readCommand(readPayload('wallets', CARD_ID), 'none');
        // 00 F2 00 00 | Lc 2F | interaction mode: 23 01 03 | PIN | card ID: 01 08 <8 bytes>
        expect(command).toBe(`00F200002F230103${`1020${DEFAULT_ACCESS_CODE_HASH}`}0108${CARD_ID}`);
        expect(() => readPayload('wallets')).toThrow('card ID');
        expect(() => readPayload('wallets', 'AB')).toThrow('card ID');
    });

    it('does not make an encrypted READ without the key of the session', () => {
        expect(() => readCommand(readPayload('card'), 'fast')).toThrow('OPEN_SESSION');
        expect(() => readCommand(readPayload('card'), 'strong', 'AB')).toThrow('OPEN_SESSION');
    });
});

describe.each(['fast', 'strong'] as const)(
    'a READ with %s encryption, against a card that uses the crypto of Node',
    (mode) => {
        it('opens the session, reads the card and the wallet list, and sends only OPEN_SESSION and READ', () => {
            const card = makeCard();

            const session = openSession(mode);
            expect(session.apdu.slice(0, 8)).toBe(mode === 'fast' ? '00FF0001' : '00FF0002');
            expect(checkReadOnlyCommand(session.apdu)).toBeUndefined();
            const opened = split(card.answer(session.apdu));
            expect(opened.sw).toBe('9000');
            const key = session.sessionKey(opened.data, null);
            expect(key).toHaveLength(64);

            const command = readCommand(readPayload('card'), mode, key);
            expect(command.slice(0, 8)).toBe(mode === 'fast' ? '00F20100' : '00F20200');
            expect(checkReadOnlyCommand(command)).toBeUndefined();
            // the fields are not in the command as plain bytes
            expect(command).not.toContain(DEFAULT_ACCESS_CODE_HASH);
            const read = split(card.answer(command));
            expect(read.sw).toBe('9000');
            const fields = decryptAnswer(key, read.data);
            expect(fields).toBe(card.cardData.toString('hex').toUpperCase());
            expect(summarize(fields)).toMatchObject({ cardId: CARD_ID, firmware: FIRMWARE, status: 2 });
            expect(cardIdOf(fields)).toBe(CARD_ID);

            // the long answer: more than 256 bytes, complete
            const long = split(card.answer(readCommand(readPayload('wallets', CARD_ID), mode, key)));
            expect(long.sw).toBe('9000');
            const wallets = decryptAnswer(key, long.data);
            expect(wallets).toBe(card.walletList.toString('hex').toUpperCase());
            expect(summarize(wallets).bytes).toBe(400);

            expect(instructions(card.commands)).toEqual(['FF', 'F2', 'F2']);
        });

        it('uses the UID of the tag for a card that gives none in its answer', () => {
            const card = makeCard({ uidInAnswer: false });
            const session = openSession(mode);
            const opened = split(card.answer(session.apdu));
            expect(() => session.sessionKey(opened.data, null)).toThrow('no session key or no UID');

            const key = session.sessionKey(opened.data, CARD_UID);
            const read = split(card.answer(readCommand(readPayload('card'), mode, key)));
            expect(decryptAnswer(key, read.data)).toBe(card.cardData.toString('hex').toUpperCase());
        });

        it('does not read an answer with another key', () => {
            const card = makeCard();
            const session = openSession(mode);
            const key = session.sessionKey(split(card.answer(session.apdu)).data, null);
            const read = split(card.answer(readCommand(readPayload('card'), mode, key)));

            const other = `${key.slice(2)}00`;
            expect(() => decryptAnswer(other, read.data)).toThrow();
        });

        it('makes a new key for each session', () => {
            expect(openSession(mode).apdu).not.toBe(openSession(mode).apdu);
        });
    },
);

describe('the gate: read commands only', () => {
    const pin = `1020${DEFAULT_ACCESS_CODE_HASH}`;
    const frame = (header: string, data: string) =>
        `${header}${(data.length / 2).toString(16).padStart(2, '0').toUpperCase()}${data}`;

    it('lets the commands of the page through', () => {
        expect(checkReadOnlyCommand(readCommand(readPayload('card'), 'none'))).toBeUndefined();
        expect(checkReadOnlyCommand(readCommand(readPayload('wallets', CARD_ID), 'none'))).toBeUndefined();
        expect(checkReadOnlyCommand(openSession('fast').apdu)).toBeUndefined();
        expect(checkReadOnlyCommand(openSession('strong').apdu)).toBeUndefined();
        // lower case and the extended length form too
        expect(checkReadOnlyCommand(readCommand(readPayload('card'), 'none').toLowerCase())).toBeUndefined();
        expect(checkReadOnlyCommand(`00F20000000025${pin}230101`)).toBeUndefined();
    });

    // the instruction bytes of the card commands that change a card (Tangem card specification)
    it.each([
        ['PERSONALIZE', 'F1'],
        ['WRITE_ISSUER_DATA', 'F6'],
        ['CREATE_WALLET', 'F8'],
        ['SET_PIN', 'FA'],
        ['SIGN', 'FB'],
        ['PURGE_WALLET', 'FC'],
        ['ACTIVATE', 'FE'],
        ['ATTEST_CARD_KEY', 'F3'],
        ['ATTEST_WALLET_KEY', 'F9'],
        ['READ_ISSUER_DATA', 'F7'],
        ['GET_ENTROPY', 'E7'],
        ['a back-up command', 'D0'],
        ['SELECT', 'A4'],
        ['UPDATE BINARY', 'D6'],
        ['VERIFY', '20'],
    ])('refuses %s (instruction %s), plain and with an encryption byte', (_name, ins) => {
        expect(checkReadOnlyCommand(frame(`00${ins}0000`, `${pin}230101`))).toContain(
            'only READ (F2) and OPEN_SESSION (FF)',
        );
        expect(checkReadOnlyCommand(frame(`00${ins}0100`, 'AB'.repeat(32)))).toContain('only READ');
        expect(checkReadOnlyCommand(frame(`00${ins}0200`, 'AB'.repeat(32)))).toContain('only READ');
    });

    it('refuses every instruction byte that is not F2 or FF', () => {
        for (let ins = 0; ins < 256; ins++) {
            const hex = ins.toString(16).padStart(2, '0').toUpperCase();
            const verdict = checkReadOnlyCommand(frame(`00${hex}0000`, `${pin}230101`));
            if (ins === 0xf2) expect(verdict).toBeUndefined();
            else expect(verdict).toEqual(expect.any(String));
        }
    });

    it('refuses another class byte', () => {
        expect(checkReadOnlyCommand(frame('80F20000', `${pin}230101`))).toContain('class byte 80');
        expect(checkReadOnlyCommand(frame('90F20000', `${pin}230101`))).toContain('class byte 90');
    });

    it('refuses a READ with a field that the page does not send, or with another access code', () => {
        // a second code (PIN2), a wallet index, a field two times
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}2301011103AABBCC`))).toContain('does not send');
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230101650100`))).toContain('does not send');
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230101230103`))).toContain('does not send');
        expect(checkReadOnlyCommand(frame('00F20000', `1020${'AB'.repeat(32)}230101`))).toContain('default value');
        expect(checkReadOnlyCommand(frame('00F20000', '230101'))).toContain('default value');
        // an interaction mode that is not "card" or "wallet list"
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230102`))).toContain('not the READ');
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230103`))).toContain('not the READ');
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}2301010108${CARD_ID}`))).toContain('not the READ');
    });

    it('refuses a command with other parameters or with bytes after the data', () => {
        expect(checkReadOnlyCommand(frame('00F20001', `${pin}230101`))).toContain('P2');
        expect(checkReadOnlyCommand(frame('00F20300', `${pin}230101`))).toContain('P1');
        expect(checkReadOnlyCommand(`${frame('00F20000', `${pin}230101`)}00`)).toContain('length');
        expect(checkReadOnlyCommand(frame('00F20100', 'AB'.repeat(17)))).toContain('AES blocks');
        expect(checkReadOnlyCommand('00F20000')).toContain('not a command');
        expect(checkReadOnlyCommand('00F2000000')).toContain('length');
        expect(checkReadOnlyCommand('00F2000000002500')).toContain('length');
    });

    it('refuses an OPEN_SESSION that is not one session key', () => {
        const fast = openSession('fast').apdu;
        const key = fast.slice(14);
        expect(checkReadOnlyCommand(frame('00FF0000', `1A10${key}`))).toContain('P2');
        expect(checkReadOnlyCommand(frame('00FF0100', `1A10${key}`))).toContain('P1');
        expect(checkReadOnlyCommand(frame('00FF0002', `1A10${key}`))).toContain('one session key');
        expect(checkReadOnlyCommand(frame('00FF0001', `1A10${key}${pin}`))).toContain('one session key');
        expect(checkReadOnlyCommand(frame('00FF0001', `1010${key}`))).toContain('one session key');
    });

    it('refuses bytes after the fields: the fields use all the data', () => {
        const key = '11'.repeat(16);
        // one byte after the fields of a READ, and after the key of an OPEN_SESSION
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}23010100`))).toContain('not a TLV list');
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230101FF`))).toContain('not a TLV list');
        expect(checkReadOnlyCommand(frame('00FF0001', `1A10${key}00`))).toContain('not a TLV list');
        // a field header that is cut
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}23010110FF`))).toContain('not a TLV list');
        expect(checkReadOnlyCommand(frame('00FF0001', `1A10${key}1AFF00`))).toContain('not a TLV list');
        // (the same commands without those bytes pass)
        expect(checkReadOnlyCommand(frame('00F20000', `${pin}230101`))).toBeUndefined();
        expect(checkReadOnlyCommand(frame('00FF0001', `1A10${key}`))).toBeUndefined();
    });

    it('reads a TLV list strictly when asked: no byte after the last field', () => {
        expect(decodeTlv('23010100')).toEqual([{ tag: 0x23, value: '01' }]);
        expect(() => decodeTlv('23010100', true)).toThrow('bytes after the last field');
        expect(() => decodeTlv('23010110FF', true)).toThrow('bytes after the last field');
        expect(decodeTlv('230101', true)).toEqual([{ tag: 0x23, value: '01' }]);
        expect(decodeTlv('', true)).toEqual([]);
    });

    it('refuses what is not a hex text', () => {
        [undefined, null, 5, {}, [], '', 'zz', '00F2000', '00 F2 00 00 01 00'].forEach((value) => {
            expect(checkReadOnlyCommand(value)).toEqual(expect.any(String));
        });
    });
});

describe('no work at import, no package', () => {
    afterEach(() => {
        useNodeRandomSource();
    });

    it('asks for no random bytes at import', () => {
        const getRandomValues = jest.fn();
        (global as any).crypto = { getRandomValues };
        jest.isolateModules(() => {
            require('../primitives');
            require('../tangemRead');
            require('../ndefWriteGuard');
        });
        expect(getRandomValues).not.toHaveBeenCalled();
    });

    it('imports only files of the app, react, react-native and buffer (no other package, no require)', () => {
        const fs = require('fs');
        const path = require('path');
        const folder = path.resolve(__dirname, '..');
        const files = fs.readdirSync(folder).filter((name: string) => /\.(ts|tsx)$/.test(name));
        expect(files).toEqual(expect.arrayContaining(['NfcTransportTestView.tsx', 'primitives.ts', 'tangemRead.ts']));

        files.forEach((name: string) => {
            const source: string = fs.readFileSync(path.join(folder, name), 'utf8');
            const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map((hit) => hit[1]);
            // a test file can use jest (the card simulation does): a page file that imports one would throw
            // when the app loads it
            expect(`${name}: ${specifiers.filter((specifier) => /__tests__|\.test$/.test(specifier))}`).toBe(
                `${name}: `,
            );
            expect(`${name}: ${/__tests__/.test(source.replace(/^\s*(\/?\*|\/\/).*$/gm, ''))}`).toBe(`${name}: false`);
            const other = specifiers.filter(
                (specifier) =>
                    !/^(\.|@common\/|@components\/|@services\/|@theme$|react$|react-native$|buffer$)/.test(specifier),
            );
            expect(`${name}: ${other.join(', ')}`).toBe(`${name}: `);
            expect(`${name}: ${/\brequire\s*\(|\bimport\s*\(/.test(source)}`).toBe(`${name}: false`);
        });
    });
});
