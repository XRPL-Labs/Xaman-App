// Run with node scripts/account-print-gradient.js after a change of the fade.
// Bakes the fade that goes over the account artwork: the colour of the print at the start of the artwork, clear at
// the end of the card. Only the alpha is used: the app tints the picture with the colour of the print.
// The first 16 of the 256 columns are solid. The app puts that part to the left of the artwork, on the plain print:
// the soft edge that a scaled picture has is then not on the artwork, where it would show as a line.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const width = 256;
const row = Buffer.alloc(1 + width * 2);
for (let x = 0; x < width; x++) {
    row[1 + x * 2] = 255;
    row[2 + x * 2] = x < 16 ? 255 : Math.round(255 * (255 - x) / 239);
}
const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc = data => (data.reduce((c, byte) => table[(c ^ byte) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
};
const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(1, 4);
header.set([8, 4, 0, 0, 0], 8); // 8 bits, grey with alpha
const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(row, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
]);
const file = path.join(__dirname, '../src/components/Modules/NightPrint/gradient.json');
fs.writeFileSync(file, `${JSON.stringify({ uri: `data:image/png;base64,${png.toString('base64')}` }, null, 2)}\n`);
