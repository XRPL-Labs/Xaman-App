#!/usr/bin/env node
/**
 * Checks the results of the passkey module (src/common/libs/passkey.ts, docs/passkeys.md) the way a server does:
 * the registration (public key, relying party, challenge) and the P-256 signature of an assertion.
 *
 *   node scripts/passkey-verify.js --registration create.json --assertion get.json [--assertion get2.json]
 *        [--create-challenge <base64url>] [--get-challenge <base64url>] [--rp-id xaman.app]
 *
 * create.json / get.json hold what Passkey.create() / Passkey.get() gave (JSON). A challenge that is not given is
 * not compared. With two assertions the PRF outputs are compared too. Exits 1 when a check fails.
 *
 * No packages: Node only. Used by src/common/libs/__tests__/passkey.test.ts with a software authenticator.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_CREDENTIAL = 0x40;

const fromBase64Url = (value) => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) {
        throw new Error('not base64url');
    }
    return Buffer.from(value, 'base64url');
};

const toBase64Url = (buffer) => Buffer.from(buffer).toString('base64url');

/* CBOR: the part WebAuthn uses (definite lengths; integers, byte and text strings, lists, maps, simple values) === */
const decodeCbor = (buffer, start = 0) => {
    let offset = start;
    const head = buffer[offset++];
    if (head === undefined) {
        throw new Error('CBOR: the data ends too soon');
    }
    const major = head >> 5;
    const info = head & 0x1f;

    let length;
    if (info < 24) {
        length = info;
    } else if (info === 24) {
        length = buffer.readUInt8(offset);
        offset += 1;
    } else if (info === 25) {
        length = buffer.readUInt16BE(offset);
        offset += 2;
    } else if (info === 26) {
        length = buffer.readUInt32BE(offset);
        offset += 4;
    } else {
        throw new Error('CBOR: a length that is not supported');
    }

    switch (major) {
        case 0:
            return { value: length, offset };
        case 1:
            return { value: -1 - length, offset };
        case 2:
        case 3: {
            if (offset + length > buffer.length) {
                throw new Error('CBOR: the data ends too soon');
            }
            const bytes = buffer.subarray(offset, offset + length);
            return { value: major === 2 ? Buffer.from(bytes) : bytes.toString('utf8'), offset: offset + length };
        }
        case 4: {
            const list = [];
            for (let i = 0; i < length; i++) {
                const item = decodeCbor(buffer, offset);
                list.push(item.value);
                offset = item.offset;
            }
            return { value: list, offset };
        }
        case 5: {
            const map = new Map();
            for (let i = 0; i < length; i++) {
                const key = decodeCbor(buffer, offset);
                const item = decodeCbor(buffer, key.offset);
                map.set(key.value, item.value);
                offset = item.offset;
            }
            return { value: map, offset };
        }
        case 7:
            if (info === 20) return { value: false, offset };
            if (info === 21) return { value: true, offset };
            if (info === 22) return { value: null, offset };
            throw new Error('CBOR: a simple value that is not supported');
        default:
            throw new Error('CBOR: a type that is not supported');
    }
};

/* WebAuthn ==================================================================== */
const parseAuthenticatorData = (data) => {
    if (data.length < 37) {
        throw new Error('the authenticator data is too short');
    }
    const flags = data[32];
    const result = {
        rpIdHash: data.subarray(0, 32),
        flags,
        userPresent: (flags & FLAG_USER_PRESENT) !== 0,
        userVerified: (flags & FLAG_USER_VERIFIED) !== 0,
        signCount: data.readUInt32BE(33),
    };
    if ((flags & FLAG_ATTESTED_CREDENTIAL) !== 0) {
        const idLength = data.readUInt16BE(53);
        result.aaguid = data.subarray(37, 53).toString('hex');
        result.credentialId = data.subarray(55, 55 + idLength);
        const key = decodeCbor(data, 55 + idLength).value;
        // COSE_Key: 1 = kty (2 = EC2), 3 = alg (-7 = ES256), -1 = crv (1 = P-256), -2 = x, -3 = y
        if (!(key instanceof Map) || key.get(1) !== 2 || key.get(3) !== -7 || key.get(-1) !== 1) {
            throw new Error('the public key is not an ES256 (P-256) key');
        }
        result.publicKeyJwk = {
            kty: 'EC',
            crv: 'P-256',
            x: toBase64Url(key.get(-2)),
            y: toBase64Url(key.get(-3)),
        };
    }
    return result;
};

const parseClientData = (response, type, challenge) => {
    const raw = fromBase64Url(response.clientDataJSON);
    const clientData = JSON.parse(raw.toString('utf8'));
    if (clientData.type !== type) {
        throw new Error(`clientDataJSON.type is ${clientData.type}, not ${type}`);
    }
    if (challenge !== undefined && clientData.challenge !== challenge) {
        throw new Error('clientDataJSON.challenge is not the challenge that was sent');
    }
    return { raw, clientData };
};

const checkRelyingParty = (authenticatorData, rpId) => {
    const expected = crypto.createHash('sha256').update(rpId).digest();
    if (!expected.equals(authenticatorData.rpIdHash)) {
        throw new Error(`the authenticator data is not for the relying party ${rpId}`);
    }
    if (!authenticatorData.userPresent) {
        throw new Error('the user-present flag is not set');
    }
};

/**
 * Checks what Passkey.create() gave. Returns the credential id and the public key (JWK) to keep.
 */
const verifyRegistration = (registration, { rpId = 'xaman.app', challenge } = {}) => {
    const { clientData } = parseClientData(registration.response, 'webauthn.create', challenge);
    const attestation = decodeCbor(fromBase64Url(registration.response.attestationObject)).value;
    if (!(attestation instanceof Map) || !Buffer.isBuffer(attestation.get('authData'))) {
        throw new Error('the attestation object has no authData');
    }
    const authenticatorData = parseAuthenticatorData(attestation.get('authData'));
    checkRelyingParty(authenticatorData, rpId);
    if (!authenticatorData.publicKeyJwk) {
        throw new Error('the attestation object has no public key');
    }
    if (toBase64Url(authenticatorData.credentialId) !== registration.id) {
        throw new Error('the credential id of the authenticator data is not the id of the result');
    }
    return {
        credentialId: registration.id,
        publicKeyJwk: authenticatorData.publicKeyJwk,
        format: attestation.get('fmt'),
        origin: clientData.origin,
        userVerified: authenticatorData.userVerified,
        signCount: authenticatorData.signCount,
        prf: registration.clientExtensionResults ? registration.clientExtensionResults.prf : undefined,
    };
};

/**
 * Checks what Passkey.get() gave against the public key of the registration: the P-256 signature (ES256, DER) over
 * authenticatorData || SHA-256(clientDataJSON).
 */
const verifyAssertion = (assertion, { rpId = 'xaman.app', challenge, publicKeyJwk, credentialId } = {}) => {
    const { raw, clientData } = parseClientData(assertion.response, 'webauthn.get', challenge);
    const rawAuthenticatorData = fromBase64Url(assertion.response.authenticatorData);
    const authenticatorData = parseAuthenticatorData(rawAuthenticatorData);
    checkRelyingParty(authenticatorData, rpId);
    if (credentialId !== undefined && assertion.id !== credentialId) {
        throw new Error('the assertion is from another credential');
    }

    const signed = Buffer.concat([rawAuthenticatorData, crypto.createHash('sha256').update(raw).digest()]);
    const valid = crypto.verify(
        'sha256',
        signed,
        { key: crypto.createPublicKey({ key: publicKeyJwk, format: 'jwk' }), dsaEncoding: 'der' },
        fromBase64Url(assertion.response.signature),
    );
    if (!valid) {
        throw new Error('the signature is not valid for the public key');
    }
    return {
        credentialId: assertion.id,
        origin: clientData.origin,
        userVerified: authenticatorData.userVerified,
        signCount: authenticatorData.signCount,
        userHandle: assertion.response.userHandle,
        prf: assertion.clientExtensionResults ? assertion.clientExtensionResults.prf : undefined,
    };
};

module.exports = { decodeCbor, parseAuthenticatorData, verifyRegistration, verifyAssertion };

/* Command line ==================================================================== */
/* eslint-disable no-console */
const main = (argv) => {
    const options = { assertions: [] };
    for (let i = 0; i < argv.length; i += 2) {
        const value = argv[i + 1];
        if (value === undefined) throw new Error(`${argv[i]} needs a value`);
        if (argv[i] === '--registration') options.registration = value;
        else if (argv[i] === '--assertion') options.assertions.push(value);
        else if (argv[i] === '--create-challenge') options.createChallenge = value;
        else if (argv[i] === '--get-challenge') options.getChallenge = value;
        else if (argv[i] === '--rp-id') options.rpId = value;
        else throw new Error(`unknown option ${argv[i]}`);
    }
    if (!options.registration) {
        throw new Error('--registration <file> is needed (see the top of this file)');
    }
    const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
    const rpId = options.rpId || 'xaman.app';

    const registration = verifyRegistration(read(options.registration), { rpId, challenge: options.createChallenge });
    console.log(`registration OK: credential ${registration.credentialId}, origin ${registration.origin}`);
    console.log(`  user verified: ${registration.userVerified}, PRF: ${JSON.stringify(registration.prf)}`);

    const prfOutputs = [];
    options.assertions.forEach((file) => {
        const assertion = verifyAssertion(read(file), {
            rpId,
            challenge: options.assertions.length === 1 ? options.getChallenge : undefined,
            publicKeyJwk: registration.publicKeyJwk,
            credentialId: registration.credentialId,
        });
        console.log(`assertion OK (${file}): P-256 signature valid, origin ${assertion.origin}`);
        console.log(`  user verified: ${assertion.userVerified}, sign count: ${assertion.signCount}`);
        prfOutputs.push(assertion.prf && assertion.prf.results ? assertion.prf.results.first : undefined);
    });

    if (prfOutputs.length > 1) {
        if (prfOutputs.some((output) => !output)) {
            throw new Error('PRF: an assertion has no PRF output');
        }
        if (new Set(prfOutputs).size !== 1) {
            throw new Error('PRF: the outputs are not the same');
        }
        console.log(`PRF OK: ${prfOutputs.length} assertions gave the same output`);
    }
};

if (require.main === module) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error(`FAILED: ${error.message}`);
        process.exit(1);
    }
}
