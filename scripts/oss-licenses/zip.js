/**
 * A small reader for zip files (jar and aar are zip files), for scripts/oss-licenses (issue 645).
 * It reads the central directory and gives the names and the content of entries. No tool of the machine is needed.
 */
const fs = require('node:fs');
const zlib = require('node:zlib');

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Opens a zip from a file path or a Buffer. Returns { names, read(name) }. */
const openZip = (source) => {
    const data = Buffer.isBuffer(source) ? source : fs.readFileSync(source);

    let end = -1;
    for (let i = data.length - 22; i >= 0 && i >= data.length - 22 - 65535; i--) {
        if (data.readUInt32LE(i) === EOCD) {
            end = i;
            break;
        }
    }
    if (end < 0) {
        throw new Error('not a zip file');
    }

    const count = data.readUInt16LE(end + 10);
    let offset = data.readUInt32LE(end + 16);
    const entries = new Map();

    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(offset) !== CENTRAL) {
            throw new Error('zip central directory is damaged');
        }
        const method = data.readUInt16LE(offset + 10);
        const compressedSize = data.readUInt32LE(offset + 20);
        const nameLength = data.readUInt16LE(offset + 28);
        const extraLength = data.readUInt16LE(offset + 30);
        const commentLength = data.readUInt16LE(offset + 32);
        const localOffset = data.readUInt32LE(offset + 42);
        const name = data.toString('utf8', offset + 46, offset + 46 + nameLength);
        entries.set(name, { method, compressedSize, localOffset });
        offset += 46 + nameLength + extraLength + commentLength;
    }

    const read = (name) => {
        const entry = entries.get(name);
        if (!entry) {
            throw new Error(`no entry ${name} in the zip file`);
        }
        const at = entry.localOffset;
        if (data.readUInt32LE(at) !== LOCAL) {
            throw new Error('zip entry is damaged');
        }
        const start = at + 30 + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28);
        const raw = data.subarray(start, start + entry.compressedSize);
        if (entry.method === 0) return Buffer.from(raw);
        if (entry.method === 8) return zlib.inflateRawSync(raw);
        throw new Error(`zip method ${entry.method} is not supported`);
    };

    return { names: [...entries.keys()], read };
};

module.exports = { openZip };
