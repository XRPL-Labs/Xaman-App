/*
   Over-the-air updates: read the fields of a certificate that expo-updates checks.
   Used by check-config.js and set-root-certificate.js. Node built-ins only.

   Node's X509Certificate does not give the key usage or the path length, so the extensions are read
   from the DER bytes here.
*/

const crypto = require('crypto');

const OID = {
    basicConstraints: '2.5.29.19',
    keyUsage: '2.5.29.15',
    extKeyUsage: '2.5.29.37',
    codeSigning: '1.3.6.1.5.5.7.3.3',
    // "<projectId>,<scopeKey>": expo-updates compares it with the manifest when a certificate has it
    expoProjectInformation: '1.2.840.113556.1.8000.2554.43437.254.128.102.157.7894389.20439.2.1',
};

const PEM_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

const readTlv = (buffer, offset) => {
    if (offset + 2 > buffer.length) {
        throw new Error('truncated DER');
    }
    let length = buffer[offset + 1];
    let header = 2;
    if (length > 127) {
        const count = length - 128;
        if (count === 0 || count > 4 || offset + 2 + count > buffer.length) {
            throw new Error('unsupported DER length');
        }
        length = 0;
        for (let i = 0; i < count; i++) {
            length = length * 256 + buffer[offset + 2 + i];
        }
        header = 2 + count;
    }
    const start = offset + header;
    const end = start + length;
    if (end > buffer.length) {
        throw new Error('truncated DER');
    }
    return { tag: buffer[offset], end, raw: buffer.subarray(offset, end), value: buffer.subarray(start, end) };
};

const readAll = (buffer) => {
    const items = [];
    let offset = 0;
    while (offset < buffer.length) {
        const item = readTlv(buffer, offset);
        items.push(item);
        offset = item.end;
    }
    return items;
};

const decodeOid = (value) => {
    const parts = [];
    let current = 0;
    for (let i = 0; i < value.length; i++) {
        current = current * 128 + (value[i] % 128);
        if (value[i] < 128) {
            if (parts.length === 0) {
                const first = Math.min(Math.floor(current / 40), 2);
                parts.push(first, current - first * 40);
            } else {
                parts.push(current);
            }
            current = 0;
        }
    }
    return parts.join('.');
};

const parseDer = (der) => {
    const tbs = readTlv(readTlv(der, 0).value, 0);
    const fields = readAll(tbs.value);
    // [0] version, serialNumber, signature, issuer, validity, subject
    const first = fields[0].tag === 0xa0 ? 1 : 0;
    const issuer = fields[first + 2];
    const subject = fields[first + 4];
    const extensions = new Map();
    const block = fields.find((field) => field.tag === 0xa3);
    if (block) {
        readAll(readTlv(block.value, 0).value).forEach((extension) => {
            const parts = readAll(extension.value);
            extensions.set(decodeOid(parts[0].value), Buffer.from(parts[parts.length - 1].value));
        });
    }
    return { issuerDer: Buffer.from(issuer.raw), subjectDer: Buffer.from(subject.raw), extensions };
};

/**
 * @param {string} pem exactly one certificate
 */
const describe = (pem) => {
    const list = pem.match(PEM_PATTERN) || [];
    if (list.length !== 1) {
        throw new Error(`expected one certificate, found ${list.length}`);
    }
    const x509 = new crypto.X509Certificate(list[0]);
    const { issuerDer, subjectDer, extensions } = parseDer(x509.raw);

    let isCA = false;
    let pathLen = null;
    if (extensions.has(OID.basicConstraints)) {
        readAll(readTlv(extensions.get(OID.basicConstraints), 0).value).forEach((item) => {
            if (item.tag === 0x01) {
                isCA = item.value[0] !== 0;
            }
            if (item.tag === 0x02) {
                pathLen = item.value.reduce((n, byte) => n * 256 + byte, 0);
            }
        });
    }

    // keyUsage bits (RFC 5280): 0 digitalSignature, 5 keyCertSign
    const usageBits = extensions.has(OID.keyUsage) ? readTlv(extensions.get(OID.keyUsage), 0).value : null;
    const usageBit = (bit) => !!usageBits && Math.floor((usageBits[1] || 0) / 2 ** (7 - bit)) % 2 === 1;

    return {
        x509,
        subject: x509.subject.replace(/\n/g, ', '),
        selfSigned: subjectDer.equals(issuerDer) && x509.verify(x509.publicKey),
        sha256: crypto.createHash('sha256').update(x509.raw).digest('hex'),
        fingerprint: x509.fingerprint256,
        daysLeft: Math.floor((new Date(x509.validTo).getTime() - Date.now()) / 86400000),
        started: new Date(x509.validFrom).getTime() < Date.now(),
        keyType: x509.publicKey.asymmetricKeyType,
        keyBits: (x509.publicKey.asymmetricKeyDetails || {}).modulusLength || 0,
        isCA,
        pathLen,
        hasKeyUsage: !!usageBits,
        digitalSignature: usageBit(0),
        keyCertSign: usageBit(5),
        extendedKeyUsage: extensions.has(OID.extKeyUsage)
            ? readAll(readTlv(extensions.get(OID.extKeyUsage), 0).value).map((item) => decodeOid(item.value))
            : [],
        hasProjectInformation: extensions.has(OID.expoProjectInformation),
    };
};

/**
 * The root certificate of chain mode: what expo-updates demands of it, and what Xaman adds.
 * @returns {string[]} problems, empty when fine
 */
const rootProblems = (pem, { allowTest = false } = {}) => {
    let cert;
    try {
        cert = describe(pem);
    } catch (error) {
        return [`not a valid certificate (${error.message})`];
    }
    const rules = [
        // expo-updates: the embedded certificate is the only trust anchor and must be self-signed
        [cert.selfSigned, 'must be self-signed'],
        // expo-updates: with a chain, the root must be a CA with keyUsage keyCertSign
        [cert.isCA, 'basicConstraints must say CA:TRUE'],
        [cert.keyCertSign, 'keyUsage must have keyCertSign'],
        // Xaman: the root only issues signing certificates. Without digitalSignature and codeSigning the
        // root can never sign an update itself, and a response without a chain is always refused.
        [!cert.digitalSignature, 'keyUsage must not have digitalSignature'],
        [cert.extendedKeyUsage.length === 0, 'must not have an extendedKeyUsage'],
        // Xaman: no intermediate certificate under the root
        [cert.pathLen === 0, 'basicConstraints must say pathlen:0'],
        [cert.keyType === 'rsa' && cert.keyBits >= 3072, 'needs an RSA key of 3072 bits or more'],
        // the Xaman manifests have no Expo project id or scope key
        [!cert.hasProjectInformation, 'must not carry Expo project information'],
        [cert.started, 'is not valid yet'],
        [cert.daysLeft > 0, 'has expired'],
        [allowTest || !/TEST/i.test(cert.subject), `is a TEST certificate (${cert.subject})`],
    ];
    return rules.filter(([ok]) => !ok).map(([, message]) => message);
};

/**
 * The single certificate of the mode without a chain: expo-updates uses it as the code signing certificate.
 */
const singleProblems = (pem) => {
    let cert;
    try {
        cert = describe(pem);
    } catch (error) {
        return [`not a valid certificate (${error.message})`];
    }
    const rules = [
        [cert.selfSigned, 'must be self-signed'],
        [cert.digitalSignature, 'keyUsage must have digitalSignature'],
        [cert.extendedKeyUsage.includes(OID.codeSigning), 'extendedKeyUsage must have codeSigning'],
        [cert.started, 'is not valid yet'],
        [cert.daysLeft > 0, 'has expired'],
    ];
    return rules.filter(([ok]) => !ok).map(([, message]) => message);
};

module.exports = { OID, describe, rootProblems, singleProblems };
