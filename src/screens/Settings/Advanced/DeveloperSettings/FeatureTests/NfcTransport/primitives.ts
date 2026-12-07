/**
 * Feature test, NFC transport (issue 745): the four calculations of an encrypted READ, in plain JavaScript.
 *
 *   - SHA-256, and PBKDF2 with HMAC-SHA-256
 *   - AES-256 in CBC mode with PKCS 7 padding
 *   - secp256k1: a one-time key pair and the ECDH value
 *
 * Why they are here: a page of the Feature tests adds no package and no import of a package to the app
 * (README.md of the Feature tests folder), and the transport itself has no such calls.
 *
 * FOR THIS TEST PAGE ONLY. The keys here protect one NFC session with a READ of public card data, and they
 * are gone after it. This code does not run in constant time: do not use it for a key or a secret of the
 * app. A test compares each function with the crypto of Node (`__tests__/primitives.test.ts`), and the page
 * tests run them against a card simulation that uses the crypto of Node.
 *
 * Nothing runs at import: the tables and the curve values are made at the first use.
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

/**
 * A copy of the bytes as a plain Uint8Array. (The `slice` of a Buffer gives a view on the same memory, not a
 * copy, and the callers of this file can give a Buffer.)
 */
const copyOf = (data: Uint8Array, from = 0, to = data.length): Uint8Array => Uint8Array.from(data.subarray(from, to));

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

        let [a, b, c, d, e, f, g, last] = h;
        for (let i = 0; i < 64; i += 1) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const choice = (e & f) ^ (~e & g);
            const t1 = (last + s1 + choice + SHA256_K[i] + w[i]) | 0;
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (s0 + majority) | 0;
            last = g;
            g = f;
            f = e;
            e = (d + t1) | 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) | 0;
        }
        [a, b, c, d, e, f, g, last].forEach((value, i) => {
            h[i] = (h[i] + value) | 0;
        });
    }

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    h.forEach((value, i) => outView.setUint32(i * 4, value >>> 0));
    return out;
};

export const hmacSha256 = (key: Uint8Array, data: Uint8Array): Uint8Array => {
    const block = new Uint8Array(64);
    block.set(key.length > 64 ? sha256(key) : key);

    const inner = new Uint8Array(64 + data.length);
    const outer = new Uint8Array(64 + 32);
    for (let i = 0; i < 64; i += 1) {
        inner[i] = block[i] ^ 0x36;
        outer[i] = block[i] ^ 0x5c;
    }
    inner.set(data, 64);
    outer.set(sha256(inner), 64);
    return sha256(outer);
};

export const pbkdf2Sha256 = (password: Uint8Array, salt: Uint8Array, rounds: number, length: number): Uint8Array => {
    if (!Number.isInteger(rounds) || rounds < 1 || !Number.isInteger(length) || length < 1) {
        throw new Error('PBKDF2: the number of rounds or the length is not valid');
    }
    const out = new Uint8Array(length);
    for (let block = 1; (block - 1) * 32 < length; block += 1) {
        const first = new Uint8Array(salt.length + 4);
        first.set(salt);
        new DataView(first.buffer).setUint32(salt.length, block);

        let u = hmacSha256(password, first);
        const t = copyOf(u);
        for (let round = 1; round < rounds; round += 1) {
            u = hmacSha256(password, u);
            for (let i = 0; i < 32; i += 1) {
                t[i] ^= u[i];
            }
        }
        const offset = (block - 1) * 32;
        out.set(t.subarray(0, Math.min(32, length - offset)), offset);
    }
    return out;
};

/* AES-256, CBC, PKCS 7 ==================================================================== */
const AES_BLOCK = 16;
const AES_ROUNDS = 14;

let aesTables: { sbox: Uint8Array; inverse: Uint8Array } | undefined;

const rotl8 = (value: number, count: number): number => ((value << count) | (value >>> (8 - count))) & 0xff;

/** The substitution table of AES and its inverse, from the definition (inverse in GF(2^8), then the affine step). */
const tables = () => {
    if (aesTables) return aesTables;

    const sbox = new Uint8Array(256);
    const inverse = new Uint8Array(256);
    let p = 1;
    let q = 1;
    do {
        // p times 3
        p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
        // q divided by 3
        q = (q ^ (q << 1)) & 0xff;
        q = (q ^ (q << 2)) & 0xff;
        q = (q ^ (q << 4)) & 0xff;
        if (q & 0x80) q ^= 0x09;

        sbox[p] = q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63;
    } while (p !== 1);
    sbox[0] = 0x63;
    for (let i = 0; i < 256; i += 1) {
        inverse[sbox[i]] = i;
    }

    aesTables = { sbox, inverse };
    return aesTables;
};

/** the product of two bytes in GF(2^8) */
const multiply = (a: number, b: number): number => {
    let left = a;
    let right = b;
    let product = 0;
    while (right > 0) {
        if (right & 1) product ^= left;
        left = ((left << 1) ^ (left & 0x80 ? 0x11b : 0)) & 0xff;
        right >>= 1;
    }
    return product;
};

const expandKey = (key: Uint8Array): Uint8Array => {
    const { sbox } = tables();
    const out = new Uint8Array(AES_BLOCK * (AES_ROUNDS + 1));
    out.set(key);
    let constant = 1;
    for (let i = 32; i < out.length; i += 4) {
        let word = [out[i - 4], out[i - 3], out[i - 2], out[i - 1]];
        if (i % 32 === 0) {
            word = [sbox[word[1]] ^ constant, sbox[word[2]], sbox[word[3]], sbox[word[0]]];
            constant = multiply(constant, 2);
        } else if (i % 32 === 16) {
            word = word.map((value) => sbox[value]);
        }
        for (let j = 0; j < 4; j += 1) {
            out[i + j] = out[i - 32 + j] ^ word[j];
        }
    }
    return out;
};

const addRoundKey = (state: Uint8Array, roundKeys: Uint8Array, round: number) => {
    for (let i = 0; i < AES_BLOCK; i += 1) {
        state[i] ^= roundKeys[round * AES_BLOCK + i];
    }
};

const substitute = (state: Uint8Array, table: Uint8Array) => {
    for (let i = 0; i < AES_BLOCK; i += 1) {
        state[i] = table[state[i]];
    }
};

/** Row r of the state moves r places (to the left: direction 1; back: direction -1). Byte index = column * 4 + row. */
const shiftRows = (state: Uint8Array, direction: 1 | -1) => {
    const copy = copyOf(state);
    for (let column = 0; column < 4; column += 1) {
        for (let row = 0; row < 4; row += 1) {
            state[column * 4 + row] = copy[((column + direction * row + 4) % 4) * 4 + row];
        }
    }
};

const mixColumns = (state: Uint8Array, factors: number[]) => {
    for (let column = 0; column < 4; column += 1) {
        const a = copyOf(state, column * 4, column * 4 + 4);
        for (let row = 0; row < 4; row += 1) {
            state[column * 4 + row] =
                multiply(a[row], factors[0]) ^
                multiply(a[(row + 1) % 4], factors[1]) ^
                multiply(a[(row + 2) % 4], factors[2]) ^
                multiply(a[(row + 3) % 4], factors[3]);
        }
    }
};

const MIX = [2, 3, 1, 1];
const MIX_BACK = [14, 11, 13, 9];

const encryptBlock = (block: Uint8Array, roundKeys: Uint8Array): Uint8Array => {
    const { sbox } = tables();
    const state = copyOf(block);
    addRoundKey(state, roundKeys, 0);
    for (let round = 1; round <= AES_ROUNDS; round += 1) {
        substitute(state, sbox);
        shiftRows(state, 1);
        if (round < AES_ROUNDS) mixColumns(state, MIX);
        addRoundKey(state, roundKeys, round);
    }
    return state;
};

const decryptBlock = (block: Uint8Array, roundKeys: Uint8Array): Uint8Array => {
    const { inverse } = tables();
    const state = copyOf(block);
    addRoundKey(state, roundKeys, AES_ROUNDS);
    for (let round = AES_ROUNDS - 1; round >= 0; round -= 1) {
        shiftRows(state, -1);
        substitute(state, inverse);
        addRoundKey(state, roundKeys, round);
        if (round > 0) mixColumns(state, MIX_BACK);
    }
    return state;
};

const checkKeyAndIv = (key: Uint8Array, iv: Uint8Array) => {
    if (key.length !== 32 || iv.length !== AES_BLOCK) {
        throw new Error('AES-256-CBC: the key must have 32 bytes and the start value 16 bytes');
    }
};

export const aes256CbcEncrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array => {
    checkKeyAndIv(key, iv);
    const roundKeys = expandKey(key);

    const padding = AES_BLOCK - (data.length % AES_BLOCK);
    const plain = new Uint8Array(data.length + padding).fill(padding);
    plain.set(data);

    const out = new Uint8Array(plain.length);
    let previous = iv;
    for (let offset = 0; offset < plain.length; offset += AES_BLOCK) {
        const block = copyOf(plain, offset, offset + AES_BLOCK);
        for (let i = 0; i < AES_BLOCK; i += 1) {
            block[i] ^= previous[i];
        }
        previous = encryptBlock(block, roundKeys);
        out.set(previous, offset);
    }
    return out;
};

export const aes256CbcDecrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array => {
    checkKeyAndIv(key, iv);
    if (data.length === 0 || data.length % AES_BLOCK !== 0) {
        throw new Error('AES-256-CBC: the data is not a whole number of blocks');
    }
    const roundKeys = expandKey(key);

    const plain = new Uint8Array(data.length);
    let previous = iv;
    for (let offset = 0; offset < data.length; offset += AES_BLOCK) {
        const input = copyOf(data, offset, offset + AES_BLOCK);
        const block = decryptBlock(input, roundKeys);
        for (let i = 0; i < AES_BLOCK; i += 1) {
            block[i] ^= previous[i];
        }
        plain.set(block, offset);
        previous = input;
    }

    const padding = plain[plain.length - 1];
    let valid = padding >= 1 && padding <= AES_BLOCK;
    for (let i = 1; valid && i <= padding; i += 1) {
        valid = plain[plain.length - i] === padding;
    }
    if (!valid) {
        throw new Error('AES-256-CBC: the padding is not valid (the key is not the key of the data)');
    }
    return copyOf(plain, 0, plain.length - padding);
};

/* Random bytes ==================================================================== */
/**
 * Random bytes of the secure source of the app (`crypto.getRandomValues`, which the app sets to the native
 * source at its start). No other source: without it this throws.
 */
export const randomBytes = (length: number): Uint8Array => {
    const source = (global as any).crypto;
    if (!source || typeof source.getRandomValues !== 'function') {
        throw new Error('no secure random source (crypto.getRandomValues)');
    }
    const out = new Uint8Array(length);
    source.getRandomValues(out);
    return out;
};

/* secp256k1 ==================================================================== */
type Point = [bigint, bigint, bigint];

interface Curve {
    p: bigint;
    n: bigint;
    gx: bigint;
    gy: bigint;
    zero: bigint;
    one: bigint;
    two: bigint;
    three: bigint;
    seven: bigint;
    eight: bigint;
}

let curveValues: Curve | undefined;

const curve = (): Curve => {
    if (curveValues) return curveValues;
    if (typeof BigInt !== 'function') {
        throw new Error('this JavaScript engine has no BigInt: the strong encryption can not be used');
    }
    curveValues = {
        p: BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F'),
        n: BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141'),
        gx: BigInt('0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798'),
        gy: BigInt('0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8'),
        zero: BigInt(0),
        one: BigInt(1),
        two: BigInt(2),
        three: BigInt(3),
        seven: BigInt(7),
        eight: BigInt(8),
    };
    return curveValues;
};

const hexOf = (data: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < data.length; i += 1) {
        out += data[i].toString(16).padStart(2, '0');
    }
    return out;
};

const numberOf = (data: Uint8Array): bigint => BigInt(`0x${hexOf(data) || '0'}`);

const bytes32 = (value: bigint): Uint8Array => {
    const hex = value.toString(16).padStart(64, '0');
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
};

const mod = (value: bigint): bigint => {
    const { p, zero } = curve();
    const rest = value % p;
    return rest >= zero ? rest : rest + p;
};

/** value ^ exponent mod p */
const power = (value: bigint, exponent: bigint): bigint => {
    const { one } = curve();
    let result = one;
    const bits = exponent.toString(2);
    for (let i = 0; i < bits.length; i += 1) {
        result = mod(result * result);
        if (bits[i] === '1') result = mod(result * value);
    }
    return result;
};

const isOnCurve = (x: bigint, y: bigint): boolean => {
    const { p, zero, seven } = curve();
    if (x < zero || x >= p || y < zero || y >= p) return false;
    return mod(y * y) === mod(x * x * x + seven);
};

/** 2 P, Jacobian coordinates (the curve has a = 0) */
const double = (point: Point): Point => {
    const { zero, two, three, eight } = curve();
    const [x, y, z] = point;
    if (z === zero || y === zero) return [zero, zero, zero];
    const a = mod(x * x);
    const b = mod(y * y);
    const c = mod(b * b);
    const d = mod(two * (mod((x + b) * (x + b)) - a - c));
    const e = mod(three * a);
    const x3 = mod(e * e - two * d);
    const y3 = mod(e * (d - x3) - eight * c);
    const z3 = mod(two * y * z);
    return [x3, y3, z3];
};

/** P + Q, with Q = (x2, y2) in affine coordinates */
const add = (point: Point, x2: bigint, y2: bigint): Point => {
    const { zero, one, two } = curve();
    const [x1, y1, z1] = point;
    if (z1 === zero) return [x2, y2, one];
    const zz = mod(z1 * z1);
    const h = mod(x2 * zz - x1);
    const r = mod(y2 * z1 * zz - y1);
    if (h === zero) {
        return r === zero ? double(point) : [zero, zero, zero];
    }
    const hh = mod(h * h);
    const hhh = mod(h * hh);
    const v = mod(x1 * hh);
    const x3 = mod(r * r - hhh - two * v);
    const y3 = mod(r * (v - x3) - y1 * hhh);
    const z3 = mod(z1 * h);
    return [x3, y3, z3];
};

/** scalar times the point (x, y); the result in affine coordinates */
const times = (scalar: bigint, x: bigint, y: bigint): { x: bigint; y: bigint } => {
    const { p, zero, two } = curve();
    let result: Point = [zero, zero, zero];
    const bits = scalar.toString(2);
    for (let i = 0; i < bits.length; i += 1) {
        result = double(result);
        if (bits[i] === '1') result = add(result, x, y);
    }
    if (result[2] === zero) {
        throw new Error('secp256k1: the result is not a point');
    }
    const inverse = power(result[2], p - two);
    const inverse2 = mod(inverse * inverse);
    return { x: mod(result[0] * inverse2), y: mod(result[1] * inverse2 * inverse) };
};

export interface OneTimeKeyPair {
    /** the public key, 65 bytes: 04 | X | Y */
    publicKey: Uint8Array;
    /** the ECDH value with the public key of the other side (65 bytes, 04 | X | Y): the X of the product, 32 bytes */
    sharedSecret: (peerPublicKey: Uint8Array) => Uint8Array;
}

/**
 * A secp256k1 key pair for one use. The private key stays in this function.
 * @param privateKey for a test only: 32 bytes. Without it: random bytes of the secure source.
 */
export const oneTimeKeyPair = (privateKey?: Uint8Array): OneTimeKeyPair => {
    const { n, gx, gy, zero } = curve();

    let secret = zero;
    if (privateKey) {
        secret = numberOf(privateKey);
        if (privateKey.length !== 32 || secret <= zero || secret >= n) {
            throw new Error('secp256k1: the private key is not valid');
        }
    } else {
        for (let attempt = 0; attempt < 8 && (secret <= zero || secret >= n); attempt += 1) {
            secret = numberOf(randomBytes(32));
        }
        if (secret <= zero || secret >= n) {
            throw new Error('secp256k1: the random source gave no valid key');
        }
    }

    const own = times(secret, gx, gy);
    const publicKey = new Uint8Array(65);
    publicKey[0] = 0x04;
    publicKey.set(bytes32(own.x), 1);
    publicKey.set(bytes32(own.y), 33);

    return {
        publicKey,
        sharedSecret: (peerPublicKey) => {
            if (peerPublicKey.length !== 65 || peerPublicKey[0] !== 0x04) {
                throw new Error('secp256k1: the key of the other side is not 65 bytes that start with 04');
            }
            const x = numberOf(peerPublicKey.subarray(1, 33));
            const y = numberOf(peerPublicKey.subarray(33, 65));
            if (!isOnCurve(x, y)) {
                throw new Error('secp256k1: the key of the other side is not a point of the curve');
            }
            return bytes32(times(secret, x, y).x);
        },
    };
};
