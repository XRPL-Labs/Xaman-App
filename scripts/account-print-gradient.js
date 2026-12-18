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
// A grey picture with alpha: `grey` for each pixel, `alphaAt(x, y)` (0 to 255) as its alpha.
const picture = (width, height, grey, alphaAt) => {
    const rows = Buffer.alloc(height * (1 + width * 2));
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            rows[y * (1 + width * 2) + 1 + x * 2] = grey;
            rows[y * (1 + width * 2) + 2 + x * 2] = alphaAt(x, y);
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 4, 0, 0, 0], 8); // 8 bits, grey with alpha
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
    picture(256, 1, 255, x => (x < 16 ? 255 : Math.round(255 * (255 - x) / 239))));

// The shade behind the amount on dark artwork: black, a soft glow that is clear at the left and at the top and
// comes in slowly. It is solid in the right 40% of its width and in the lower quarter of its height; the app
// gives it the strength that the card needs (the opacity), so the picture itself goes up to solid black.
// The numbers are in NightPrint.tsx (SHADE_FULL) too.
const soft = t => { const c = Math.min(1, Math.max(0, t)); return c * c * c * (c * (6 * c - 15) + 10); };
fs.writeFileSync(path.join(folder, 'shade.json'),
    picture(64, 32, 0, (x, y) => Math.round(255 * soft((x / 63) / 0.6) * soft((y / 31 - 0.32) / 0.44))));
