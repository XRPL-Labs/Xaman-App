// Run with node scripts/account-print-gradient.js after a change of the fade or the shade.
// Bakes the fade that goes over the account artwork: the colour of the print at the start of the artwork, clear at
// the end of the card. Only the alpha is used: the app tints the picture with the colour of the print.
// The first 16 of the 256 columns are solid. The app puts that part to the left of the artwork, on the plain print:
// the soft edge that a scaled picture has is then not on the artwork, where it would show as a line.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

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
// A constant grey or RGB colour with a different alpha at each pixel.
const picture = (width, height, color, alphaAt) => {
    const bytes = color.length + 1;
    const stride = 1 + width * bytes;
    const rows = Buffer.alloc(height * stride);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const offset = y * stride + 1 + x * bytes;
            rows.set(color, offset);
            rows[offset + color.length] = alphaAt(x, y);
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, bytes === 2 ? 4 : 6, 0, 0, 0], 8);
    const png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', header),
        chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
    return `${JSON.stringify({ uri: `data:image/png;base64,${png.toString('base64')}` }, null, 2)}\n`;
};
const folder = path.join(__dirname, '../src/components/Modules/NightPrint');

fs.writeFileSync(path.join(folder, 'gradient.json'),
    picture(256, 1, [255], x => (x < 16 ? 255 : Math.round(255 * (255 - x) / 239))));

// Wide oval behind the balance, centred beyond the bottom right corner. Sample each texel at its centre.
// Keep this profile in sync with balanceInk.ts, which computes the opacity for the particular artwork.
const width = 128;
const height = 64;
fs.writeFileSync(path.join(folder, 'shade.json'), picture(width, height, [12, 19, 62], (x, y) => {
    const dx = 1 - (x + 0.5) / width + 16 / 300;
    const dy = ((1 - (y + 0.5) / height) * 89.5 + 9.5) / 77;
    const d = Math.hypot(dx, dy);
    const t = Math.min(1, Math.max(0, (d - 0.65) / 0.35));
    return Math.round(255 * (1 - t * t * (3 - 2 * t)) * (1 - 0.075 * d * d));
}));
