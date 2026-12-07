/**
 * Feature test, Vault store (issue 745): the checks of the test hardware keys, in plain JavaScript.
 *
 *   - SHA-256
 *   - P-256: the check of an ECDSA signature (raw r | s), a public key of a number, and the ECDH value
 *
 * Why they are here: a page of the Feature tests adds no package and no import of a package to the app
 * (README.md of the Feature tests folder). The page uses them to check what the hardware gives: that a
 * signature of the test key is valid for its public key, and that the key agreement of the hardware gives
 * the same value as JavaScript.
 *
 * FOR THIS TEST PAGE ONLY. The only number that this file multiplies with is the fixed test number of the
 * page (not a secret) and the public values of a signature check. This code does not run in constant time:
 * do not use it for a key or a secret of the app. `__tests__/p256.test.ts` compares each function with the
 * crypto of Node.
 *
 * Nothing runs at import: the curve values are made at the first use.
 */

/* SHA-256 ==================================================================== */
// prettier-ignore
const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotr = (value: number, count: number): number => (value >>> count) | (value << (32 - count));

export const sha256 = (data: Uint8Array): Uint8Array => {
    const total = (Math.floor((data.length + 8) / 64) + 1) * 64;
    const padded = new Uint8Array(total);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    // the number of bits, 64 bits, high part first
    view.setUint32(total - 8, Math.floor((data.length * 8) / 0x100000000));
    view.setUint32(total - 4, (data.length * 8) >>> 0);

    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Array<number>(64).fill(0);

    for (let offset = 0; offset < total; offset += 64) {
        for (let i = 0; i < 16; i += 1) {
            w[i] = view.getUint32(offset + i * 4) | 0;
        }
        for (let i = 16; i < 64; i += 1) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
        }

        let [a, b, c, d, e, f, g, k] = h;
        for (let i = 0; i < 64; i += 1) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const choice = (e & f) ^ (~e & g);
            const t1 = (k + s1 + choice + SHA256_K[i] + w[i]) | 0;
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (s0 + majority) | 0;
            k = g;
            g = f;
            f = e;
            e = (d + t1) | 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) | 0;
        }
        h[0] = (h[0] + a) | 0;
        h[1] = (h[1] + b) | 0;
        h[2] = (h[2] + c) | 0;
        h[3] = (h[3] + d) | 0;
        h[4] = (h[4] + e) | 0;
        h[5] = (h[5] + f) | 0;
        h[6] = (h[6] + g) | 0;
        h[7] = (h[7] + k) | 0;
    }

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    h.forEach((value, index) => outView.setUint32(index * 4, value >>> 0));
    return out;
};

/* Bytes and text ==================================================================== */
export const hexOf = (data: Uint8Array): string =>
    Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');

export const bytesOf = (hex: string): Uint8Array => {
    if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
        throw new Error('not a hex text with an even number of characters');
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i += 1) {
        out[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return out;
};

/** The bytes of a text of ASCII characters (the fixed texts of the page are ASCII only). */
export const asciiBytes = (text: string): Uint8Array => {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code > 0x7e || code < 0x20) throw new Error('the text is not printable ASCII');
        out[i] = code;
    }
    return out;
};

/* P-256 ==================================================================== */
interface Curve {
    p: bigint;
    n: bigint;
    b: bigint;
    gx: bigint;
    gy: bigint;
}

// a point in Jacobian form (x = X / Z^2, y = Y / Z^3); Z = 0 is the point at infinity
interface Jacobian {
    x: bigint;
    y: bigint;
    z: bigint;
}

let curveValues: Curve | undefined;

const curve = (): Curve => {
    if (curveValues) return curveValues;
    if (typeof BigInt !== 'function') {
        throw new Error('this JavaScript engine has no BigInt: the check can not run');
    }
    curveValues = {
        p: BigInt('0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF'),
        n: BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551'),
        b: BigInt('0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B'),
        gx: BigInt('0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296'),
        gy: BigInt('0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5'),
    };
    return curveValues;
};

const ZERO = (): bigint => BigInt(0);
const ONE = (): bigint => BigInt(1);

const numberOf = (data: Uint8Array): bigint => BigInt(`0x${hexOf(data) || '0'}`);

const bytes32 = (value: bigint): Uint8Array => bytesOf(value.toString(16).padStart(64, '0'));

const mod = (value: bigint, m: bigint): bigint => {
    const rest = value % m;
    return rest < ZERO() ? rest + m : rest;
};

/** 1 / value modulo m (m is a prime, value is not 0 modulo m) */
const invert = (value: bigint, m: bigint): bigint => {
    let a = mod(value, m);
    let b = m;
    let x = ONE();
    let u = ZERO();
    while (a !== ZERO()) {
        const q = b / a;
        [b, a] = [a, b - q * a];
        [u, x] = [x, u - q * x];
    }
    if (b !== ONE()) throw new Error('the value has no inverse');
    return mod(u, m);
};

const isOnCurve = (x: bigint, y: bigint): boolean => {
    const { p, b } = curve();
    if (x < ZERO() || x >= p || y < ZERO() || y >= p) return false;
    // y^2 = x^3 - 3x + b
    return mod(y * y - (x * x * x - BigInt(3) * x + b), p) === ZERO();
};

const double = (point: Jacobian): Jacobian => {
    const { p } = curve();
    if (point.z === ZERO() || point.y === ZERO()) return { x: ONE(), y: ONE(), z: ZERO() };
    const delta = mod(point.z * point.z, p);
    const gamma = mod(point.y * point.y, p);
    const beta = mod(point.x * gamma, p);
    const alpha = mod(BigInt(3) * (point.x - delta) * (point.x + delta), p);
    const x = mod(alpha * alpha - BigInt(8) * beta, p);
    const z = mod((point.y + point.z) * (point.y + point.z) - gamma - delta, p);
    const y = mod(alpha * (BigInt(4) * beta - x) - BigInt(8) * gamma * gamma, p);
    return { x, y, z };
};

const add = (one: Jacobian, two: Jacobian): Jacobian => {
    const { p } = curve();
    if (one.z === ZERO()) return two;
    if (two.z === ZERO()) return one;
    const z1z1 = mod(one.z * one.z, p);
    const z2z2 = mod(two.z * two.z, p);
    const u1 = mod(one.x * z2z2, p);
    const u2 = mod(two.x * z1z1, p);
    const s1 = mod(one.y * two.z * z2z2, p);
    const s2 = mod(two.y * one.z * z1z1, p);
    if (u1 === u2) {
        return s1 === s2 ? double(one) : { x: ONE(), y: ONE(), z: ZERO() };
    }
    const h = mod(u2 - u1, p);
    const r = mod(s2 - s1, p);
    const hh = mod(h * h, p);
    const hhh = mod(h * hh, p);
    const x = mod(r * r - hhh - BigInt(2) * u1 * hh, p);
    const y = mod(r * (u1 * hh - x) - s1 * hhh, p);
    const z = mod(h * one.z * two.z, p);
    return { x, y, z };
};

const times = (scalar: bigint, x: bigint, y: bigint): Jacobian => {
    let result: Jacobian = { x: ONE(), y: ONE(), z: ZERO() };
    const base: Jacobian = { x, y, z: ONE() };
    const bits = scalar.toString(2);
    for (let i = 0; i < bits.length; i += 1) {
        result = double(result);
        if (bits[i] === '1') result = add(result, base);
    }
    return result;
};

const affine = (point: Jacobian): { x: bigint; y: bigint } | undefined => {
    const { p } = curve();
    if (point.z === ZERO()) return undefined;
    const zInverse = invert(point.z, p);
    const z2 = mod(zInverse * zInverse, p);
    return { x: mod(point.x * z2, p), y: mod(point.y * z2 * zInverse, p) };
};

/** the point of a public key: 65 bytes, hex, 04 | X | Y */
const pointOf = (publicKeyHex: string): { x: bigint; y: bigint } => {
    const bytes = bytesOf(publicKeyHex);
    if (bytes.length !== 65 || bytes[0] !== 0x04) {
        throw new Error('the public key is not 65 bytes that start with 04');
    }
    const x = numberOf(bytes.subarray(1, 33));
    const y = numberOf(bytes.subarray(33, 65));
    if (!isOnCurve(x, y)) throw new Error('the public key is not a point of the P-256 curve');
    return { x, y };
};

/** a number for the curve from 32 bytes (hex): 1 to n - 1 */
const scalarOf = (hex: string): bigint => {
    const bytes = bytesOf(hex);
    if (bytes.length !== 32) throw new Error('the number is not 32 bytes');
    const value = numberOf(bytes);
    if (value === ZERO() || value >= curve().n) throw new Error('the number is not between 1 and n - 1');
    return value;
};

/**
 * The check of an ECDSA P-256 signature of SHA-256(message).
 * @param publicKeyHex 65 bytes, hex: 04 | X | Y
 * @param messageHex the signed bytes (not their hash), hex
 * @param signatureHex 64 bytes, hex: r | s
 * @returns true when the signature is valid; a public key or a signature in a wrong form throws
 */
export const verifySignature = (publicKeyHex: string, messageHex: string, signatureHex: string): boolean => {
    const { n, gx, gy } = curve();
    const key = pointOf(publicKeyHex);
    const signature = bytesOf(signatureHex);
    if (signature.length !== 64) throw new Error('the signature is not 64 bytes (r | s)');
    const r = numberOf(signature.subarray(0, 32));
    const s = numberOf(signature.subarray(32, 64));
    if (r === ZERO() || r >= n || s === ZERO() || s >= n) return false;

    const e = numberOf(sha256(bytesOf(messageHex)));
    const w = invert(s, n);
    const u1 = mod(e * w, n);
    const u2 = mod(r * w, n);
    const point = affine(add(times(u1, gx, gy), times(u2, key.x, key.y)));
    if (!point) return false;
    return mod(point.x, n) === r;
};

/** The public key of a number: 65 bytes, hex (04 | X | Y). */
export const publicKeyOf = (scalarHex: string): string => {
    const { gx, gy } = curve();
    const point = affine(times(scalarOf(scalarHex), gx, gy));
    if (!point) throw new Error('the result is not a point');
    return `04${hexOf(bytes32(point.x))}${hexOf(bytes32(point.y))}`;
};

/** ECDH: the x coordinate (32 bytes, hex) of number × public key of the other side. */
export const sharedSecretOf = (scalarHex: string, publicKeyHex: string): string => {
    const key = pointOf(publicKeyHex);
    const point = affine(times(scalarOf(scalarHex), key.x, key.y));
    if (!point) throw new Error('the result is not a point');
    return hexOf(bytes32(point.x));
};
