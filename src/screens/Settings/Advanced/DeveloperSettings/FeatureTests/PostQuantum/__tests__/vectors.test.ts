/**
 * Feature test: Post-quantum engine (issue 745). The known answers of the page are the values of the vector
 * files of the repository (scripts/crypto-vectors), and they are small.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { uovSizes } from '@common/libs/cryptoPrimitives';

import { MLDSA_VECTORS, SHAKE_VECTORS, UOV_VECTORS } from '../vectors';

const DIRECTORY = path.join(__dirname, '../../../../../../../../scripts/crypto-vectors');
const load = (file: string) => JSON.parse(fs.readFileSync(path.join(DIRECTORY, file), 'utf8'));
const sha256 = (hex: string) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

// `source` of a vector: <file>, group "<source of the group>"[, set <n>], case "<id>"
const locate = (files: Record<string, any>, source: string) => {
    const match = /^(\S+\.json), group "(.+)"(?:, set (\d+))?, case "([^"]+)"/.exec(source);
    if (!match) throw new Error(`source: ${source}`);
    const [, file, groupSource, set, id] = match;
    const groups = files[file].groups.filter(
        (group: any) =>
            group.source === groupSource && (set === undefined || group.common.parameterSet === Number(set)),
    );
    expect(groups).toHaveLength(1);
    const found = groups[0].cases.filter((item: any) => item.id === id);
    expect(found.length).toBeGreaterThan(0);
    return { group: groups[0], item: found[0] };
};

describe('the known answers of the post-quantum page', () => {
    const files: Record<string, any> = {
        'vectors-uov.json': load('vectors-uov.json'),
        'vectors-mldsa.json': load('vectors-mldsa.json'),
    };
    const ledger = load('vectors-uov-ledger.json');
    const pq = load('vectors-pq.json');

    it('has the SHAKE values of the vector file, which are the values of Node', () => {
        expect(SHAKE_VECTORS).toHaveLength(6);
        SHAKE_VECTORS.forEach((vector) => {
            const { group, item } = locate(files, vector.source);
            expect(group.op).toBe('xof');
            expect(item.x).toBe('valid');
            expect({ hash: group.common.hash, ...item.p }).toEqual({
                hash: vector.hash,
                data: vector.data,
                length: vector.length,
            });
            expect(vector.expected).toBe(item.r);
            const node = crypto
                .createHash(vector.hash, { outputLength: vector.length })
                .update(Buffer.from(vector.data, 'hex'))
                .digest('hex');
            expect(vector.expected).toBe(node);
        });
    });

    it('has the UOV values of the vector files', () => {
        expect(UOV_VECTORS).toHaveLength(8);
        UOV_VECTORS.forEach((vector) => {
            const sizes = uovSizes(vector.params);
            expect(vector.publicKeyBytes).toBe(sizes.publicKeyBytes);
            expect(vector.signature.length).toBe(sizes.signatureBytes * 2);
            expect(vector.seed.length).toBe(vector.params.secretSeedBytes * 2);

            if (vector.source.startsWith('vectors-uov-ledger.json')) {
                const item = ledger.cases[0];
                expect(vector.source).toContain(`case ${item.id} (${item.where})`);
                expect(vector.params).toEqual(ledger.params);
                expect(vector.keyPrefix).toBe(ledger.keyFormPrefix);
                expect([vector.seed, vector.message, vector.signature, vector.publicKeySha256]).toEqual([
                    item.seed,
                    item.msg,
                    item.sig,
                    item.keyFormSha256,
                ]);
                return;
            }
            const { group, item } = locate(files, vector.source);
            expect(group.op).toBe('uovKat');
            const { keyForm, ...rest } = vector.params;
            expect(rest).toEqual(group.common.params);
            expect(group.forms).toContain(keyForm);
            expect(vector.keyPrefix).toBe('');
            expect([vector.seed, vector.message, vector.signature, vector.publicKeySha256]).toEqual([
                item.seed,
                item.msg,
                item.sig,
                item.pk[keyForm],
            ]);
        });
        // every value of the capabilities has a vector
        const values = (name: 'field' | 'hash' | 'expander' | 'keyForm') =>
            Array.from(new Set(UOV_VECTORS.map((vector) => vector.params[name]))).sort();
        expect(values('field')).toEqual([16, 256]);
        expect(values('hash')).toEqual(['shake128', 'shake256']);
        expect(values('expander')).toEqual(['aes128ctr', 'aes128ctr-4r']);
        expect(values('keyForm')).toEqual(['classic', 'compressed']);
    });

    it('has the ML-DSA values of the vector file', () => {
        expect(MLDSA_VECTORS.map((vector) => vector.parameterSet)).toEqual([44, 65, 87]);
        const sizes: Record<number, number[]> = { 44: [1312, 2420], 65: [1952, 3309], 87: [2592, 4627] };
        MLDSA_VECTORS.forEach((vector) => {
            expect([vector.publicKeyBytes, vector.signatureBytes]).toEqual(sizes[vector.parameterSet]);

            const keyGen = locate(files, vector.keyGen.source);
            expect(keyGen.group.op).toBe('mldsaPublicKey');
            expect(keyGen.item.x).toBe('valid');
            expect(keyGen.item.p).toEqual({ seed: vector.keyGen.seed });
            expect(keyGen.item.r.length).toBe(vector.publicKeyBytes * 2);
            // one of the two forms: the bytes, or their SHA-256
            expect(!!vector.keyGen.publicKey).toBe(!vector.keyGen.publicKeySha256);
            if (vector.keyGen.publicKey) expect(vector.keyGen.publicKey).toBe(keyGen.item.r);
            else expect(vector.keyGen.publicKeySha256).toBe(sha256(keyGen.item.r));

            const sign = locate(files, vector.sign.source);
            expect(sign.group.op).toBe('mldsaSign');
            expect(sign.group.common.parameterSet).toBe(vector.parameterSet);
            expect(sign.item.x).toBe('valid');
            expect(sign.item.p).toEqual({ data: vector.sign.data, seed: vector.sign.seed, deterministic: true });
            expect(vector.sign.signatureSha256).toBe(sign.item.rh);

            // the public key of the seed of the signature case: the key of a verify case of the same source
            const key = locate(files, vector.sign.publicKeySource);
            expect(key.group.op).toBe('mldsaVerify');
            expect(key.group.common.parameterSet).toBe(vector.parameterSet);
            expect(key.item.p.publicKey.length).toBe(vector.publicKeyBytes * 2);
            expect(vector.sign.publicKeySha256).toBe(sha256(key.item.p.publicKey));
            // sets 65 and 87: vectors-pq.json has the public key of this seed as a case of its own
            if (vector.parameterSet !== 44) {
                const ofSeed = pq.groups
                    .filter((group: any) => group.op === 'getPublicKey')
                    .filter((group: any) => group.common.algorithm === `mldsa${vector.parameterSet}`)
                    .flatMap((group: any) => group.cases)
                    .filter((item: any) => item.p.privateKey === vector.sign.seed);
                expect(ofSeed.length).toBeGreaterThan(0);
                ofSeed.forEach((item: any) => expect(item.r).toBe(key.item.p.publicKey));
            }
        });
    });

    it('is small: the app loads this file at its start', () => {
        const file = path.join(__dirname, '../vectors.ts');
        expect(fs.statSync(file).size).toBeLessThan(24 * 1024);
        const all = JSON.stringify([SHAKE_VECTORS, UOV_VECTORS, MLDSA_VECTORS]);
        expect(all.length).toBeLessThan(18 * 1024);
    });
});
