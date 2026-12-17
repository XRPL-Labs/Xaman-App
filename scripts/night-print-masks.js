// Run with node scripts/night-print-masks.js after changing the design.
// Bake the two-dimensional fades once. Only alpha is used by the tinted RN Image.
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const softness = 0.40;
const blend = 1 - (1 - softness) ** 2;

function sample(stops, x, smooth) {
    for (let i = 1; i < stops.length; i++) {
        const [start, a] = stops[i - 1];
        const [end, b] = stops[i];
        if (x <= end) {
            const t = (x - start) / (end - start);
            return a + (b - a) * (smooth ? t * t * (3 - 2 * t) : t);
        }
    }
    return stops[stops.length - 1][1];
}

const curve = (original, softer) => x =>
    sample(original, x, false) * (1 - blend) + sample(softer, x, true) * blend;

const portrait = curve(
    [[0,0],[57,0],[65,.045],[69,.14],[74,.74],[78,1],[82,.96],[87,.47],[91,.14],[97,0],[100,0]],
    [[0,0],[51,0],[66,.13],[79,1],[82,.98],[94,.10],[100,0]],
);
const hash = curve(
    [[0,0],[52,0],[68,.13],[81,1],[90,.48],[100,.37]],
    [[0,0],[44,0],[65,.19],[80,1],[84,.98],[94,.48],[100,.50]],
);
const settingsHash = curve(
    [[0,0],[38,0],[55,.15],[66,.86],[87,.66],[100,.32]],
    [[0,0],[34,0],[50,.12],[68,1],[76,.87],[90,0],[100,0]],
);
const horizontal = {
    single: curve(
        [[0,0],[63,0],[71,.035],[78,.48],[86,1],[90,1],[100,.25]],
        [[0,0],[55,0],[70,.16],[88,1],[100,.6]],
    ),
    settings: curve(
        [[0,0],[44,0],[51,.055],[57,.32],[63,.95],[68,1],[73,.72],[79,.18],[88,0],[100,0]],
        [[0,0],[38,0],[52,.23],[65,1],[70,.99],[80,.46],[92,0],[100,0]],
    ),
    detail: curve(
        [[0,0],[53,0],[64,.08],[71,.30],[79,.92],[86,1],[96,.46],[100,.14]],
        [[0,0],[46,0],[65,.17],[82,1],[88,.99],[100,.38]],
    ),
};
const regular = curve([[0,.92],[35,1],[69,.98],[100,.76]], [[0,.96],[41,1],[70,1],[100,.9]]);
const vertical = {
    home: regular,
    single: regular,
    switcher: regular,
    flow: curve(
        [[0,.92],[31,1],[44,.95],[53,.53],[61,.18],[66,.10],[100,.1]],
        [[0,.96],[31,1],[44,.88],[64,.17],[83,.13],[100,.15]],
    ),
    settings: curve(
        [[0,.87],[33,1],[49,.98],[59,.59],[70,.07],[77,0],[100,0]],
        [[0,.92],[32,1],[44,.97],[71,.16],[86,0],[100,0]],
    ),
    detail: curve(
        [[0,.87],[47,1],[68,.82],[85,.38],[100,.28]],
        [[0,.94],[38,1],[64,.95],[92,.52],[100,.43]],
    ),
};

// Centre, diameter and radius in the approved design's coordinate space.
const layouts = {
    home: { width: 353, center: 287, size: 82, radius: 11 },
    single: { width: 353, center: 317, size: 82, radius: 11 },
    switcher: { width: 361, center: 289, size: 104, radius: 18 },
    settings: { width: 353, center: 230, size: 92, radius: 16 },
    detail: { width: 353, center: 299, size: 134, radius: 16 },
    flow: { width: 343, center: 285, size: 82, radius: 13 },
};
const zoom = 1.21;
// The artwork is a little under the design size, so less of it falls outside the block. The rows of the
// accounts list can be higher than the smaller artwork: that variant keeps the design size.
const scale = kind => zoom * (kind === 'settings' ? 1 : 0.9);

function mask(kind, cube) {
    const layout = layouts[kind];
    const center = 100 * layout.center / layout.width;
    const span = 100 * layout.size * scale(kind) * 1.12 / layout.width;
    const { width, height, data } = new PNG({ width: 160, height: 48 });
    const across = cube ? (kind === 'settings' ? settingsHash : hash) : horizontal[kind] || portrait;
    for (let row = 0; row < height; row++) {
        const y = 100 * row / (height - 1);
        for (let col = 0; col < width; col++) {
            const x = 100 * col / (width - 1);
            let down = vertical[kind](y);
            if (kind === 'flow') {
                const end = sample([[0,0],[82.4,0],[85,.17],[88.5,.65],[94,1],[100,1]], x);
                down += (1 - down) * end;
            }
            if (kind === 'switcher') {
                const r = Math.hypot(x * 3.61 - 328, y * .895 - 44.75) / 31;
                down *= sample(cube ? [[0,.63],[.38,.72],[.80,.95],[1,1]]
                    : [[0,.16],[.38,.23],[.58,.56],[.83,.93],[1,1]], r);
            }
            // Fade out square photo edges. Hashicons already have transparent edges.
            const side = cube ? 1 : sample([[0,0],[9,.46],[19,1],[80,1],[91,.55],[100,0]],
                Math.max(0, Math.min(100, 50 + (x - center) * 100 / span)));
            data[(row * width + col) * 4 + 3] = Math.round(255 * (1 - across(x) * down * side));
        }
    }
    const png = PNG.sync.write({ width, height, data }, { colorType: 4 });
    return { uri: `data:image/png;base64,${png.toString('base64')}` };
}

// Local sources work offline and in debug builds where the app's network
// allowlist does not include Metro. Never generate or encode a mask at runtime.
for (const [kind, layout] of Object.entries(layouts)) {
    layout.mask = mask(kind, false);
    layout.hash = mask(kind, true);
    layout.size *= scale(kind);
}
const file = path.join(__dirname, '../src/components/Modules/NightPrint/masks.json');
fs.writeFileSync(file, `${JSON.stringify(layouts, null, 2)}\n`);
