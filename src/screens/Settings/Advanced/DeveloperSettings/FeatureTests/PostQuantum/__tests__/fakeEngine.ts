/**
 * Feature test: Post-quantum engine (issue 745). A stand-in for NativeModules.CryptoModule in the tests of the page.
 *
 * Not a test file, and not part of the app. Jest has no UOV and no ML-DSA engine, so the stand-in knows the
 * vectors of the page: it gives a value with the right length for each key and signature, and its `digest` gives
 * the SHA-256 of the vector for that value. SHAKE and every other SHA-256 are the real ones of Node. `verify`
 * accepts only a signature that the stand-in knows for that parameter set, key and message. A call with a
 * seed, a parameter set or a public key that is not of a vector rejects, as the engine does for a wrong input.
 *
 * A test replaces one function of the answer of `makeEngine()` to get a wrong answer or an error.
 */
import crypto from 'crypto';

import { MLDSA_VECTORS, UOV_VECTORS } from '../vectors';

type Params = Record<string, any>;
export type Engine = Record<string, (params?: any) => Promise<any>> & { calls: string[]; maxAtOnce: () => number };

const filler = (bytes: number, tag: number): string => tag.toString(16).padStart(2, '0').repeat(bytes);

export const sha256 = (hex: string): string =>
    crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

export const CAPABILITIES = {
    version: 1,
    platform: 'ios',
    osVersion: '27.2',
    kem: ['mlkem768', 'mlkem1024'],
    signature: ['ed25519', 'p256', 'secp256k1', 'mldsa65', 'mldsa87'],
    xof: ['shake128', 'shake256'],
    uov: {
        fields: [16, 256],
        hash: ['shake128', 'shake256'],
        expander: ['aes128ctr', 'aes128ctr-4r'],
        keyForms: ['classic', 'compressed'],
    },
    mldsa: { engine: 'mldsa-native 1.0', version: 1, parameterSets: [44, 65, 87] },
    limits: { maxDataBytes: 8388608 },
};

export const makeEngine = (): Engine => {
    const digests = new Map<string, string>();
    // `set`: the parameter set of the signature (UOV: all parameters as text; ML-DSA: the number of the set)
    const valid: { set: string; publicKey: string; message: string; signature: string }[] = [];
    const refuse = (code: string, text: string): never => {
        throw Object.assign(new Error(`fake engine: ${text}`), { code });
    };
    const calls: string[] = [];
    let unique = 0;
    let running = 0;
    let most = 0;

    const uovSet = (params: Params) => JSON.stringify(params);
    const uovKey = (params: Params, seed: string) => `${uovSet(params)}|${seed}`;
    const uovKeys = new Map<string, { publicKey: string; signatureBytes: number }>();
    UOV_VECTORS.forEach((vector, index) => {
        const publicKey = filler(vector.publicKeyBytes, 0x10 + index);
        digests.set(vector.keyPrefix + publicKey, vector.publicKeySha256);
        uovKeys.set(uovKey(vector.params, vector.seed), { publicKey, signatureBytes: vector.signature.length / 2 });
        valid.push({ set: uovSet(vector.params), publicKey, message: vector.message, signature: vector.signature });
    });

    const mldsaKeys = new Map<string, string>();
    const mldsaSignatures = new Map<number, string>();
    MLDSA_VECTORS.forEach((vector, index) => {
        let keyGenKey = vector.keyGen.publicKey;
        if (!keyGenKey) {
            keyGenKey = filler(vector.publicKeyBytes, 0x40 + index);
            digests.set(keyGenKey, vector.keyGen.publicKeySha256 as string);
        }
        mldsaKeys.set(`${vector.parameterSet}|${vector.keyGen.seed}`, keyGenKey);
        const signKey = filler(vector.publicKeyBytes, 0x50 + index);
        digests.set(signKey, vector.sign.publicKeySha256);
        mldsaKeys.set(`${vector.parameterSet}|${vector.sign.seed}`, signKey);
        const signature = filler(vector.signatureBytes, 0x60 + index);
        digests.set(signature, vector.sign.signatureSha256);
        mldsaSignatures.set(vector.parameterSet, signature);
    });

    const fresh = (bytes: number): string => {
        unique += 1;
        return unique.toString(16).padStart(8, '0') + filler(bytes - 4, 0xee);
    };
    const accepts = (set: string, publicKey: string, message: string, signature: string): boolean =>
        valid.some(
            (item) =>
                item.set === set &&
                item.publicKey === publicKey &&
                item.message === message &&
                item.signature === signature,
        );
    const mldsaKey = (parameterSet: number, seed: string): string =>
        mldsaKeys.get(`${parameterSet}|${seed}`) ?? refuse('INVALID_INPUT', 'not a set and a seed of a vector');

    const functions: Record<string, (params: Params) => any> = {
        getCapabilities: () => CAPABILITIES,
        digest: ({ data }) => digests.get(data) ?? sha256(data),
        xof: ({ hash, data, length }) =>
            crypto.createHash(hash, { outputLength: length }).update(Buffer.from(data, 'hex')).digest('hex'),
        uovPublicKey: ({ params, secretSeed }) =>
            (uovKeys.get(uovKey(params, secretSeed)) ?? refuse('INVALID_INPUT', 'not a set and a seed of a vector'))
                .publicKey,
        uovSign: ({ params, secretSeed, message, publicKey }) => {
            const key = uovKeys.get(uovKey(params, secretSeed));
            if (!key) return refuse('INVALID_INPUT', 'not a set and a seed of a vector');
            if (publicKey !== undefined && publicKey !== key.publicKey) {
                return refuse('INVALID_KEY', 'the public key is not the key of the seed');
            }
            const signature = fresh(key.signatureBytes);
            valid.push({ set: uovSet(params), publicKey: key.publicKey, message, signature });
            return signature;
        },
        uovVerify: ({ params, publicKey, message, signature }) =>
            accepts(uovSet(params), publicKey, message, signature),
        mldsaPublicKey: ({ parameterSet, seed }) => mldsaKey(parameterSet, seed),
        mldsaSign: ({ parameterSet, seed, data, deterministic }) => {
            const publicKey = mldsaKey(parameterSet, seed);
            const known = mldsaSignatures.get(parameterSet) as string;
            const signature = deterministic ? known : fresh(known.length / 2);
            valid.push({ set: String(parameterSet), publicKey, message: data, signature });
            return signature;
        },
        mldsaVerify: ({ parameterSet, publicKey, data, signature }) =>
            accepts(String(parameterSet), publicKey, data, signature),
    };

    const engine = { calls, maxAtOnce: () => most } as unknown as Engine;
    Object.keys(functions).forEach((name) => {
        engine[name] = async (params?: Params) => {
            calls.push(name);
            running += 1;
            most = Math.max(most, running);
            try {
                // a real call ends in a later turn of the event loop
                await new Promise((resolve) => {
                    setImmediate(resolve);
                });
                return functions[name](params ?? {});
            } finally {
                running -= 1;
            }
        };
    });
    return engine;
};
