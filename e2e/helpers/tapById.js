/* eslint-disable @typescript-eslint/no-use-before-define */
// The helpers below call each other; every call runs after this module has loaded.
const { execFileSync } = require('child_process');
const { appendFileSync, mkdirSync } = require('fs');
const path = require('path');
const { element, by, waitFor, device } = require('detox');
const { getCurrentTestPasscode } = require('./testCredentials');

const { imeDumpsysBlind, imeEscapeDead } = require('./faultInjection');
const { setKeyboardPackage, isKeyboardPackage } = require('./androidKeyboardPackage');
const { settledPick, samePlaces } = require('./androidSettle');

const APP_ID = 'com.xrpllabs.xumm';
const DUMP_NAME = 'xaman-detox-ui.xml';

// Where the UI dump is written (by the Detox instrumentation, in the app's process) and read (by
// adb). First the app's own external files directory: adb reads it without run-as, which a
// release build refuses ("package not debuggable"). Then the app cache, read with run-as.
const DUMP_SPECS = [
    { abs: `/sdcard/Android/data/${APP_ID}/files/${DUMP_NAME}`, external: true },
    { abs: `/data/user/0/${APP_ID}/cache/${DUMP_NAME}`, pkg: APP_ID, rel: `cache/${DUMP_NAME}` },
];
let dumpSpecIndex = 0;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const { androidSerial } = require('./androidSerial');
const { noteAndroidDump } = require('./alertSeen');

const adbOut = (args, timeout = 8000) =>
    execFileSync('adb', ['-s', androidSerial(), ...args], {
        encoding: 'utf8',
        timeout,
        maxBuffer: 12 * 1024 * 1024,
    });

let compressedOff = false;

const ensureUncompressedDump = async () => {
    if (compressedOff) {
        return;
    }
    try {
        await device.getUiDevice().setCompressedLayoutHeirarchy(false);
    } catch (e) {
        // already uncompressed / UiDevice not ready
    }
    // dumpWindowHierarchy(String) always waitForIdle() first. Changelog WebView
    // and RN Animated never go idle (~20s). Configurator timeout 0 dumps now.
    const driver = device.deviceDriver;
    if (driver && driver.invocationManager) {
        const classes = [
            'androidx.test.uiautomator.Configurator',
            'android.support.test.uiautomator.Configurator',
        ];
        const types = ['Integer', 'Long', 'long', 'integer'];
        let set = false;
        for (let c = 0; c < classes.length && !set; c += 1) {
            for (let t = 0; t < types.length && !set; t += 1) {
                try {
                    await driver.invocationManager.execute({
                        target: {
                            type: 'Invocation',
                            value: {
                                target: { type: 'Class', value: classes[c] },
                                method: 'getInstance',
                                args: [],
                            },
                        },
                        method: 'setWaitForIdleTimeout',
                        args: [{ type: types[t], value: 0 }],
                    });
                    set = true;
                    // eslint-disable-next-line no-console
                    console.error('[tapById] setWaitForIdleTimeout(0) via', classes[c], types[t]);
                } catch (e) {
                    // next type/class
                }
            }
        }
    }
    compressedOff = true;
};

const deleteDumpFile = (spec) => {
    const command = spec.external
        ? ['shell', 'rm', '-f', spec.abs]
        : ['shell', 'run-as', spec.pkg, 'rm', '-f', spec.rel];
    try {
        adbOut(command);
    } catch (e) {
        // no file, or no right to delete it: the read after the dump decides
    }
    if (readDumpFile(spec)) {
        throw new Error('the file of an earlier UI dump can not be deleted');
    }
};

const readDumpFile = (spec) => {
    const attempts = spec.external
        ? [
              ['exec-out', 'cat', spec.abs],
              ['shell', 'cat', spec.abs],
          ]
        : [
              ['exec-out', 'run-as', spec.pkg, 'cat', spec.rel],
              ['shell', 'run-as', spec.pkg, 'cat', spec.rel],
              ['exec-out', 'cat', spec.abs],
              ['shell', 'cat', spec.abs],
          ];
    for (let i = 0; i < attempts.length; i += 1) {
        try {
            const xml = adbOut(attempts[i]);
            // Truncated dumps still start with <hierarchy and systemui nodes.
            // PIN keys and testIDs sit later; require a closed document.
            if (xml && xml.indexOf('<hierarchy') !== -1 && xml.indexOf('</hierarchy>') !== -1) {
                return xml;
            }
        } catch (e) {
            // next reader
        }
    }
    return '';
};

/** When Detox UiAutomation hangs after ToS→Home, dump without it. */
const adbFallbackDump = () => {
    const paths = ['/sdcard/xaman-e2e-ui.xml', '/data/local/tmp/xaman-e2e-ui.xml'];
    for (let i = 0; i < paths.length; i += 1) {
        try {
            execFileSync('adb', ['-s', androidSerial(), 'shell', 'uiautomator', 'dump', paths[i]], {
                timeout: 8000,
            });
            const xml = adbOut(['exec-out', 'cat', paths[i]], 8000);
            if (xml && xml.indexOf('<hierarchy') !== -1) {
                return xml;
            }
        } catch (e) {
            const xml = String((e && e.stdout) || '');
            if (xml.indexOf('<hierarchy') !== -1) {
                return xml;
            }
        }
    }
    try {
        const xml = execFileSync(
            'adb',
            ['-s', androidSerial(), 'exec-out', 'uiautomator', 'dump', '/dev/tty'],
            { timeout: 8000, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8' },
        );
        if (xml && xml.indexOf('<hierarchy') !== -1) {
            return xml;
        }
    } catch (e) {
        const xml = String((e && e.stdout) || '');
        if (xml.indexOf('<hierarchy') !== -1) {
            return xml;
        }
    }
    return '';
};

/**
 * Dump via Detox UiDevice (same UiAutomation as the agent). Do not call
 * `adb shell uiautomator dump` — that steals the one system UiAutomation
 * slot and disconnects Detox. Do not Promise.race a dump timeout: that
 * leaves the invoke pending and the next dump is "multiple interactions".
 * Write under the app cache: /data/local/tmp is not writable by the
 * instrumentation UID on API 36.
 */
let cachedXml = '';
let cachedAt = 0;
let dumpInFlight = null;
let lastTabXml = '';
// True only after Detox itself reports the session dead. Never auto-reset:
// retrying dumpWindowHierarchy while an invoke is pending wedges the agent.
let dumpBroken = false;

const xmlHasAppTabs = (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    return (
        blob.indexOf('bottom_navigation') !== -1 ||
        blob.indexOf('tab-settings') !== -1 ||
        (blob.indexOf('>settings<') !== -1 && blob.indexOf('>home<') !== -1) ||
        (blob.indexOf('text="settings"') !== -1 && blob.indexOf('text="home"') !== -1)
    );
};

const rememberDump = (xml) => {
    if (!xml) {
        return;
    }
    cachedXml = xml;
    cachedAt = Date.now();
    if (xmlHasAppTabs(xml)) {
        lastTabXml = xml;
    }
};

// A new app instance (launchApp with newInstance) is a new instrumentation session: dumps work
// again, and the dump settings (uncompressed, no idle wait) must be applied again. Without this
// reset, one disconnect broke dumps for the rest of the run, even after the app was restarted.
const resetAndroidDumpState = () => {
    dumpBroken = false;
    dumpSpecIndex = 0;
    compressedOff = false;
    dumpInFlight = null;
    cachedXml = '';
    cachedAt = 0;
    keypadBounds = null;
    keypadAt = 0;
};

const detoxDisconnected = (err) => {
    const m = String((err && err.message) || err);
    return (
        m.indexOf('can\'t seem to connect') !== -1 ||
        m.indexOf('pending request') !== -1 ||
        m.indexOf('could not be delivered') !== -1 ||
        m.indexOf('unexpectedly disconnected') !== -1
    );
};

const androidDumpXml = async () => {
    if (cachedXml && Date.now() - cachedAt < 400) {
        return cachedXml;
    }
    // One Detox dumpWindowHierarchy at a time. Callers share the in-flight
    // promise instead of queueing a second invoke.
    if (dumpInFlight) {
        return dumpInFlight;
    }
    dumpInFlight = (async () => {
        if (cachedXml && Date.now() - cachedAt < 400) {
            return cachedXml;
        }
        if (dumpBroken) {
            return cachedXml || lastTabXml || '';
        }
        await ensureUncompressedDump();
        const ui = device.getUiDevice();
        const started = Date.now();
        for (;;) {
            const spec = DUMP_SPECS[dumpSpecIndex];
            try {
                await ui.dumpWindowHierarchy(spec.abs);
            } catch (e) {
                const msg = String((e && e.message) || e);
                // eslint-disable-next-line no-console
                console.error('[tapById] dumpWindowHierarchy failed:', spec.abs, msg.slice(0, 180));
                if (detoxDisconnected(e) || msg.indexOf('simultaneously') !== -1) {
                    dumpBroken = true;
                }
            }
            // Invoke can return after waitForIdle while the file is still flushing.
            for (let r = 0; r < 16; r += 1) {
                const xml = readDumpFile(spec);
                if (xml) {
                    rememberDump(xml);
                    noteAndroidDump(xml);
                    if (Date.now() - started > 2000) {
                        // eslint-disable-next-line no-console
                        console.error('[tapById] dump', Date.now() - started, 'ms', dumpSummary(xml).slice(0, 160));
                    }
                    return xml;
                }
                await sleep(80);
            }
            // This location gave nothing (no external files directory yet, or a release build
            // refusing run-as): try the next one.
            if (dumpBroken) {
                return cachedXml || lastTabXml || '';
            }
            if (dumpSpecIndex + 1 >= DUMP_SPECS.length) {
                // No location gave a dump. Do not stay on the last one: a release build can never
                // read it, and the first one may only have been slow (the first dump right after
                // the emulator booted took longer than these reads; the whole run then died in
                // BeforeAll). The next call starts at the first location again; callers poll.
                if (dumpSpecIndex !== 0) {
                    dumpSpecIndex = 0;
                    // eslint-disable-next-line no-console
                    console.error('[tapById] no UI dump from any location; back to', DUMP_SPECS[0].abs);
                }
                return cachedXml || lastTabXml || '';
            }
            dumpSpecIndex += 1;
            // eslint-disable-next-line no-console
            console.error('[tapById] UI dumps now go to', DUMP_SPECS[dumpSpecIndex].abs);
        }
    })().finally(() => {
        dumpInFlight = null;
    });
    return dumpInFlight;
};

const attrValue = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
    return m ? m[1] : '';
};

const resourceIdTail = (resourceId) => {
    const idx = resourceId.lastIndexOf(':id/');
    return idx >= 0 ? resourceId.slice(idx + 4) : resourceId;
};

const boundsFromAttrs = (attrs) => {
    const m = attrs.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!m) {
        return null;
    }
    const x1 = Number(m[1]);
    const y1 = Number(m[2]);
    const x2 = Number(m[3]);
    const y2 = Number(m[4]);
    if (x2 <= x1 || y2 <= y1) {
        return null;
    }
    return {
        x: Math.round((x1 + x2) / 2),
        y: Math.round((y1 + y2) / 2),
        x1,
        y1,
        x2,
        y2,
    };
};

const dumpHasRnContent = (xml) => {
    if (!xml || xml.indexOf('</hierarchy>') === -1) {
        return false;
    }
    // Native Metro splash is still com.xrpllabs.xumm — require RN testIDs.
    return (
        xml.indexOf('lock-overlay') !== -1 ||
        xml.indexOf('virtual-keyboard') !== -1 ||
        xml.indexOf('1-key') !== -1 ||
        xml.indexOf('home-tab') !== -1 ||
        xml.indexOf('settings-tab') !== -1 ||
        xml.indexOf('start-button') !== -1 ||
        xml.indexOf('onboarding') !== -1 ||
        xml.indexOf('pin-code') !== -1 ||
        xml.indexOf('account-') !== -1
    );
};

const dumpHasAppContent = (xml) => {
    if (!xml || xml.indexOf('</hierarchy>') === -1) {
        return false;
    }
    if (dumpHasRnContent(xml)) {
        return true;
    }
    const pkgHits = xml.match(/package="com\.xrpllabs\.xumm"/g);
    return !!(pkgHits && pkgHits.length > 2);
};

/** launchApp(sync 0) returns on native splash; wait until JS mounted. */
const waitUntilAndroidRnReady = async (timeoutMs = 120000) => {
    if (device.getPlatform() !== 'android') {
        return;
    }
    const deadline = Date.now() + timeoutMs;
    let lastXml = '';
    while (Date.now() < deadline) {
        cachedXml = '';
        cachedAt = 0;
        lastXml = await androidDumpXml();
        if (dumpHasRnContent(lastXml)) {
            return;
        }
        await sleep(800);
    }
    throw new Error(`android RN UI not ready after launch (${dumpSummary(lastXml)})`);
};

const aliasesForTestId = (testId) => {
    const aliases = [testId];
    if (testId.indexOf('tab-') === 0) {
        const name = testId.slice(4);
        aliases.push(name, name.toLowerCase());
        if (name === 'XApps') {
            aliases.push('xApps', 'xapps');
        }
    }
    if (testId === 'close-change-log-button') {
        aliases.push('Close', 'close');
    }
    // Footer testIDs are often missing from the dump; the visible label is not.
    if (testId === 'next-button') {
        aliases.push('Next', 'Done');
    }
    if (testId === 'finish-button') {
        aliases.push('Finish');
    }
    if (testId === 'save-button') {
        aliases.push('Save');
    }
    if (testId === 'back-button') {
        aliases.push('Back', 'Previous');
    }
    if (/^\d-key$/.test(testId)) {
        aliases.push(testId[0]);
    }
    return aliases;
};

const nodeHaystack = (attrs) => {
    const resourceId = attrValue(attrs, 'resource-id');
    return [
        resourceIdTail(resourceId),
        resourceId,
        attrValue(attrs, 'content-desc'),
        attrValue(attrs, 'text'),
    ];
};

const nodeMatchesTestId = (attrs, testId) => {
    const aliases = aliasesForTestId(testId);
    const values = nodeHaystack(attrs);
    for (let i = 0; i < aliases.length; i += 1) {
        const alias = aliases[i];
        for (let j = 0; j < values.length; j += 1) {
            if (values[j] && values[j].toLowerCase() === alias.toLowerCase()) {
                return true;
            }
        }
    }
    return false;
};

const parseNodes = (xml) => {
    const nodes = [];
    const nodeRe = /<node\b([^>]*)\/?>/g;
    let m = nodeRe.exec(xml);
    while (m) {
        const attrs = m[1];
        const bounds = boundsFromAttrs(attrs);
        if (bounds) {
            nodes.push({
                attrs,
                bounds,
                clickable: attrValue(attrs, 'clickable') === 'true',
                enabled: attrValue(attrs, 'enabled') !== 'false',
                text: attrValue(attrs, 'text'),
                contentDesc: attrValue(attrs, 'content-desc'),
                resourceId: attrValue(attrs, 'resource-id'),
                package: attrValue(attrs, 'package'),
            });
        }
        m = nodeRe.exec(xml);
    }
    return nodes;
};

const isSystemUiNode = (node) => {
    const pkg = node.package || '';
    const id = node.resourceId || '';
    return (
        pkg === 'com.android.systemui' ||
        pkg.indexOf('systemui') !== -1 ||
        id.indexOf('navigationbar') !== -1 ||
        id.indexOf('navigationBar') !== -1 ||
        id.indexOf('nav_bar') !== -1
    );
};

const pickNodeForTestId = (xml, testId) => {
    if (!xml) {
        return null;
    }
    const nodes = parseNodes(xml).filter((node) => !isSystemUiNode(node));
    const matches = nodes.filter((node) => nodeMatchesTestId(node.attrs, testId));
    // Digit aliases include bare "9". Prefer the real `${n}-key` node so a
    // missed 6th PIN tap is not a click on some other "9" in the dump.
    if (/^\d-key$/.test(testId)) {
        const exact = matches.filter((node) => {
            const tail = resourceIdTail(node.resourceId);
            const desc = node.contentDesc || '';
            return tail === testId || desc === testId;
        });
        if (exact.length) {
            return exact.find((node) => node.clickable) || exact[0];
        }
    }
    const clickable = matches.filter((node) => node.clickable);
    const pool = clickable.length ? clickable : matches;
    if (!pool.length) {
        return null;
    }
    return pool.reduce((best, node) => {
        const area = (node.bounds.x2 - node.bounds.x1) * (node.bounds.y2 - node.bounds.y1);
        const bestArea = (best.bounds.x2 - best.bounds.x1) * (best.bounds.y2 - best.bounds.y1);
        return area < bestArea ? node : best;
    });
};

// A UI dump for a check that must not pass on old data: the dump is made now, and a dump that fails, an old
// file or the file of the other kind of dump fails the step. `forReaders` = the compressed hierarchy (what a
// screen reader gets: only the views that are important for accessibility); else every view.
const androidStrictDumpXml = async (forReaders) => {
    // the dump set-up of the steps first (timeouts, the place of the dump file)
    await androidDumpXml();
    if (dumpBroken) {
        throw new Error('the UI dump session is broken: no new dump');
    }
    const ui = device.getUiDevice();
    const spec = DUMP_SPECS[dumpSpecIndex];
    // the file of an earlier dump goes first: a dump that fails with no error then gives no file
    deleteDumpFile(spec);
    await ui.setCompressedLayoutHeirarchy(!!forReaders);
    try {
        let xml = '';
        // twice: the file of the first dump can still be the one of the dump before
        for (let i = 0; i < 2; i += 1) {
            await ui.dumpWindowHierarchy(spec.abs);
            await sleep(300);
            xml = readDumpFile(spec) || '';
        }
        if (!xml) {
            throw new Error('the UI dump gave no file');
        }
        // The container of the activity is not important for accessibility: it is in the dump with every
        // view and not in the dump for screen readers. So the kind of the dump shows in the dump.
        const everyView = xml.indexOf(':id/action_bar_root') !== -1;
        if (everyView === !!forReaders) {
            const kind = forReaders ? 'for screen readers' : 'every view';
            throw new Error(`the UI dump is not of the kind that was asked for (${kind})`);
        }
        return xml;
    } finally {
        await ui.setCompressedLayoutHeirarchy(false);
        cachedXml = '';
        cachedAt = 0;
    }
};

const androidAccessibilityDumpXml = () => androidStrictDumpXml(true);

// One key of a keyboard (a key code of Android; no key = only look), then a new UI dump with every view.
const androidKeyThenDump = async (keyCode) => {
    if (keyCode !== undefined) {
        await device.getUiDevice().pressKeyCode(keyCode);
        await sleep(400);
    }
    return androidStrictDumpXml(false);
};

const androidBoundsByTestId = async (testId) => {
    const xml = await androidDumpXml();
    const pick = pickNodeForTestId(xml, testId);
    return pick ? pick.bounds : null;
};

// Where the node with this testID is, and the texts inside it with their own bounds: for a check of
// a layout. A text that has no width or no height is not in the list (it has no bounds in the dump).
const androidLayoutByTestId = async (testId) => {
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    const pick = pickNodeForTestId(xml, testId);
    if (!pick) {
        return null;
    }
    const { bounds } = pick;
    const texts = parseNodes(xml)
        .filter(
            (n) =>
                n.text &&
                n.bounds.x1 >= bounds.x1 &&
                n.bounds.x2 <= bounds.x2 &&
                n.bounds.y1 >= bounds.y1 &&
                n.bounds.y2 <= bounds.y2,
        )
        .map((n) => ({ text: n.text, bounds: n.bounds }));
    return { bounds, texts };
};

const androidReadTextByTestId = async (testId) => {
    const xml = await androidDumpXml();
    const pick = pickNodeForTestId(xml, testId);
    if (!pick) {
        return null;
    }
    if (pick.text || pick.contentDesc) {
        return pick.text || pick.contentDesc;
    }
    const nodes = parseNodes(xml);
    const parts = [];
    for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        if (
            n.text &&
            n.bounds.x1 >= pick.bounds.x1 &&
            n.bounds.x2 <= pick.bounds.x2 &&
            n.bounds.y1 >= pick.bounds.y1 &&
            n.bounds.y2 <= pick.bounds.y2
        ) {
            parts.push(n.text);
        }
    }
    return parts.join(' ') || null;
};

const dumpSummary = (xml) => {
    if (!xml) {
        return 'no-xml';
    }
    if (xml.indexOf('</hierarchy>') === -1) {
        return `truncated nodes=${parseNodes(xml).length}`;
    }
    const labels = [];
    const nodes = parseNodes(xml);
    for (let i = 0; i < nodes.length; i += 1) {
        const label = nodes[i].resourceId || nodes[i].contentDesc || nodes[i].text;
        if (!label) {
            continue;
        }
        if (label.indexOf('com.android.systemui') === 0 || label.indexOf('status_bar') !== -1) {
            continue;
        }
        if (labels.indexOf(label) === -1) {
            labels.push(label);
        }
        if (labels.length >= 25) {
            break;
        }
    }
    return labels.join('|') || `nodes=${nodes.length}`;
};

let keypadBounds = null;
let keypadAt = 0;

const adbTap = (x, y) => {
    execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'tap', String(x), String(y)], {
        timeout: 3000,
    });
};

const tapBounds = async (bounds) => {
    if (!bounds) {
        return;
    }
    // InputManager tap. UiDevice.click waits for accessibility idle (changelog
    // WebView / RN Animated) and is the same slot as dumpWindowHierarchy.
    adbTap(bounds.x, bounds.y);
    cachedXml = '';
    cachedAt = 0;
};

const pressAndroidBack = () => {
    try {
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'keyevent', '4'], { timeout: 4000 });
    } catch (e) {
        // no activity
    }
};

const adbTapChangelogClose = async () => {
    cachedXml = '';
    cachedAt = 0;
    const pickClose = (xml) =>
        pickNodeForTestId(xml, 'close-change-log-button') ||
        parseNodes(xml).find((n) => {
            const t = `${n.text || ''} ${n.contentDesc || ''}`.trim().toLowerCase();
            return t === 'close';
        }) ||
        null;
    // not there (the usual case): one look is enough
    if (!pickClose(await androidDumpXml())) {
        return false;
    }
    const { node: close } = await settledNode(pickClose, 'close-change-log-button');
    if (!close) {
        return false;
    }
    await tapBounds(close.bounds);
    return true;
};

const keypadFromXml = (xml) => {
    const pad = {};
    if (!xml) {
        return pad;
    }
    for (let d = 0; d <= 9; d += 1) {
        const pick = pickNodeForTestId(xml, `${d}-key`);
        if (pick) {
            pad[String(d)] = pick.bounds;
        }
    }
    const back = pickNodeForTestId(xml, 'x-key');
    if (back) {
        pad.x = back.bounds;
    }
    return pad;
};

const refreshKeypadBounds = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        cachedXml = '';
        cachedAt = 0;
        // The pad comes with a screen or an overlay that can still move in: all six taps of a passcode
        // use this one look, so the keys have to stand still in it.
        const { node: pad } = await settledNode(keypadFromXml, 'the passcode pad', samePlaces);
        if (Object.keys(pad).filter((k) => k !== 'x').length >= 10) {
            keypadBounds = pad;
            keypadAt = Date.now();
            return pad;
        }
        await sleep(200);
    }
    throw new Error(`passcode keypad missing from hierarchy (${dumpSummary(cachedXml)})`);
};

const clearAndroidPasscodePad = async () => {
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    const back =
        pickNodeForTestId(xml, 'x-key') || (keypadBounds && keypadBounds.x ? { bounds: keypadBounds.x } : null);
    if (!back) {
        return;
    }
    const bounds = back.bounds || back;
    for (let i = 0; i < 8; i += 1) {
        await tapBounds(bounds);
        await sleep(80);
    }
};

const enterAndroidPasscode = async (code) => {
    const digits = String(code).split('');
    for (let attempt = 0; attempt < 3; attempt += 1) {
        // Always clear first. 5/6 dots after resume + a second entry is Invalid.
        await clearAndroidPasscodePad();
        await sleep(attempt === 0 ? 250 : 500);
        if (!(dumpBroken && keypadBounds && Object.keys(keypadBounds).length >= 10)) {
            keypadBounds = null;
            keypadAt = 0;
        }
        let pad = {};
        try {
            pad = await refreshKeypadBounds();
        } catch (e) {
            pad = keypadBounds || {};
        }
        for (let i = 0; i < digits.length; i += 1) {
            const bounds = pad[digits[i]];
            if (!bounds) {
                throw new Error(`passcode key ${digits[i]}-key missing from hierarchy (${dumpSummary(cachedXml)})`);
            }
            await tapBounds(bounds);
            await sleep(280);
        }
        let retryInvalid = false;
        const goneBy = Date.now() + 4000;
        while (Date.now() < goneBy) {
            cachedXml = '';
            cachedAt = 0;
            const xml = await androidDumpXml();
            if (!xml || !dumpHasAppContent(xml)) {
                await sleep(250);
                continue;
            }
            if (xml.toLowerCase().indexOf('invalid') !== -1) {
                retryInvalid = true;
                await sleep(800);
                break;
            }
            // Unlock pad still up = missed digit. Setup/confirm PIN has no lock-overlay.
            if (xmlHasLockOverlay(xml) && pickNodeForTestId(xml, '1-key')) {
                await sleep(250);
                continue;
            }
            return;
        }
        if (retryInvalid || (attempt < 2)) {
            continue;
        }
    }
    throw new Error('passcode did not dismiss lock-overlay');
};

/**
 * Tap a control by testID. Android uses UiDevice hierarchy (no Espresso idle).
 * Digit keys share one keypad dump so PIN entry is not one dump per digit.
 *
 * Never click displayHeight fractions. On 3-button Samsung that is the OS
 * Recents/Home/Back bar (LaunchActivity does not pad those bars). Resolve
 * tabs and footers from the Xaman window dump.
 */
const TAB_LABELS = {
    'tab-Home': ['Home'],
    'tab-Events': ['Events'],
    'tab-XApps': ['xApps', 'XApps', 'xapps'],
    'tab-Settings': ['Settings'],
};

const TAB_SLOT = {
    'tab-Home': 0,
    'tab-Events': 1,
    'tab-XApps': 3,
    'tab-Settings': 4,
};
const TAB_SLOT_COUNT = 5;

let lastStatusBarCollapse = 0;

const collapseAndroidStatusBar = async (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (
        blob.indexOf('google play services notification') === -1 &&
        blob.indexOf('expandablenotificationrow') === -1 &&
        blob.indexOf('status_bar_latest_event_content') === -1 &&
        blob.indexOf('notification:') === -1
    ) {
        return false;
    }
    if (Date.now() - lastStatusBarCollapse < 1500) {
        return false;
    }
    lastStatusBarCollapse = Date.now();
    try {
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'cmd', 'statusbar', 'collapse'], { timeout: 3000 });
    } catch (e) {
        try {
            execFileSync('adb', ['-s', androidSerial(), 'shell', 'service', 'call', 'statusbar', '2'], {
                timeout: 3000,
            });
        } catch (e2) {
            // no status bar service
        }
    }
    cachedXml = '';
    cachedAt = 0;
    return true;
};

const nodePlainLabel = (node) => {
    const text = (node.text || '').trim();
    if (text) {
        return text;
    }
    return (node.contentDesc || '').trim();
};

const OVERLAY_SHEET_IDS = ['switch-network-overlay', 'home-actions-overlay'];

const nodeIsNetworkRow = (node) => {
    const blob = `${node.attrs || ''} ${node.resourceId || ''} ${node.contentDesc || ''}`;
    return blob.indexOf('network-') !== -1 && blob.indexOf('network-switch-button') === -1;
};

/**
 * Home actions and the network list cover the tab bar. Tapping Settings
 * while the list is open hits the row at that spot. Developer mode puts
 * XRPL Devnet last, on the Settings tab, so the suite changes network.
 * Tap the backdrop above the sheet title instead.
 */
const dismissAndroidOverlaySheet = async (xml) => {
    if (!xml || !OVERLAY_SHEET_IDS.some((id) => pickNodeForTestId(xml, id))) {
        return false;
    }
    const nodes = parseNodes(xml).filter((n) => !isSystemUiNode(n));
    const title = nodes.find((n) => {
        const label = nodePlainLabel(n).toLowerCase();
        return label === 'networks' || label === 'recently used';
    });
    const overlay =
        pickNodeForTestId(xml, 'switch-network-overlay') ||
        pickNodeForTestId(xml, 'home-actions-overlay');
    const x = overlay ? Math.round((overlay.bounds.x1 + overlay.bounds.x2) / 2) : 200;
    let tapY = title ? Math.max(160, title.bounds.y1 - 70) : 160;
    const coversRow = (y) =>
        nodes.some((n) => nodeIsNetworkRow(n) && y >= n.bounds.y1 && y <= n.bounds.y2);
    while (tapY > 80 && coversRow(tapY)) {
        tapY -= 40;
    }
    adbTap(x, tapY);
    cachedXml = '';
    cachedAt = 0;
    await sleep(450);
    return true;
};

const pointHitsNetworkControl = (xml, bounds) => {
    if (!xml || !bounds) {
        return false;
    }
    const { x, y } = bounds;
    return parseNodes(xml).some((n) => {
        const blob = `${n.attrs || ''} ${n.resourceId || ''} ${n.contentDesc || ''}`;
        if (blob.indexOf('network-') === -1) {
            return false;
        }
        return x >= n.bounds.x1 && x <= n.bounds.x2 && y >= n.bounds.y1 && y <= n.bounds.y2;
    });
};

const androidClearBlockingUi = async () => {
    try {
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'keyevent', '66'], {
            timeout: 3000,
        });
    } catch (e) {
        // no alert
    }
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    await clickDumpLabel(xml, 'Close');
    await clickDumpLabel(xml, 'OK');
    if (xmlHasLockOverlay(xml) && pickNodeForTestId(xml, '1-key')) {
        await enterAndroidPasscode(getCurrentTestPasscode());
    }
};

const xummContentBottom = (nodes) => {
    const roots = nodes.filter(
        (n) =>
            (n.resourceId || '').indexOf('action_bar_root') !== -1 ||
            (n.resourceId || '').indexOf(':id/content') !== -1,
    );
    if (!roots.length) {
        return 0;
    }
    return roots.reduce((best, n) => (n.bounds.y2 > best.bounds.y2 ? n : best)).bounds.y2;
};

// Samsung 3-button Home/Back sit just below the Xaman window (y=2131 on M21).
const clampClickY = (bounds, nodes) => {
    let y = Math.round(bounds.y1 + Math.max(8, (bounds.y2 - bounds.y1) * 0.3));
    const bottom = xummContentBottom(nodes);
    if (bottom && y > bottom - 24) {
        y = Math.max(bounds.y1 + 4, bottom - 24);
    }
    return y;
};

const tabClickBounds = (bounds, nodes) => ({
    ...bounds,
    y: clampClickY(bounds, nodes || []),
});

const pickTabBarContainer = (nodes) => {
    // RNN `bottomTabs` is the whole window. Only the short nav strip is the bar.
    const strip = (n) => {
        const h = n.bounds.y2 - n.bounds.y1;
        const w = n.bounds.x2 - n.bounds.x1;
        return h >= 40 && h <= 280 && w >= 200;
    };
    const byId = (needles) =>
        nodes.filter(
            (n) => !isSystemUiNode(n) && strip(n) && needles.some((s) => (n.resourceId || '').indexOf(s) !== -1),
        );
    const containers = byId(['bottom_navigation_container']);
    const bars = containers.length ? containers : byId(['bottomTabs', 'bottom_navigation']);
    if (!bars.length) {
        return null;
    }
    return bars.reduce((best, n) => (n.bounds.y1 >= best.bounds.y1 ? n : best));
};

const pickTabNode = (xml, testId) => {
    const labels = TAB_LABELS[testId];
    if (!labels) {
        return pickNodeForTestId(xml, testId);
    }
    const nodes = parseNodes(xml).filter((n) => !isSystemUiNode(n));
    const want = labels.map((label) => label.toLowerCase());
    const labelHits = nodes.filter((n) => want.indexOf(nodePlainLabel(n).toLowerCase()) !== -1);
    if (labelHits.length) {
        const lowest = labelHits.reduce((best, n) => (n.bounds.y1 > best.bounds.y1 ? n : best));
        const item = nodes.find(
            (n) =>
                n.clickable &&
                n.bounds.x1 <= lowest.bounds.x1 &&
                n.bounds.x2 >= lowest.bounds.x2 &&
                n.bounds.y1 <= lowest.bounds.y1 &&
                n.bounds.y2 >= lowest.bounds.y2 &&
                n.bounds.y2 - n.bounds.y1 <= 280 &&
                n.bounds.x2 - n.bounds.x1 <= 420,
        );
        // Prefer the label itself. A full-width tab bar click hits OS Home.
        const hit = item && item.bounds.x2 - item.bounds.x1 <= 420 ? item : lowest;
        return { ...hit, bounds: tabClickBounds(hit.bounds, nodes) };
    }
    const byId = pickNodeForTestId(xml, testId);
    if (byId && byId.bounds.y2 - byId.bounds.y1 <= 280 && byId.bounds.x2 - byId.bounds.x1 <= 420) {
        return { ...byId, bounds: tabClickBounds(byId.bounds, nodes) };
    }
    const bar = pickTabBarContainer(nodes);
    if (!bar || TAB_SLOT[testId] === undefined) {
        return null;
    }
    const slot = TAB_SLOT[testId];
    const w = bar.bounds.x2 - bar.bounds.x1;
    const x1 = bar.bounds.x1 + Math.round((slot * w) / TAB_SLOT_COUNT);
    const x2 = bar.bounds.x1 + Math.round(((slot + 1) * w) / TAB_SLOT_COUNT);
    return {
        bounds: tabClickBounds(
            {
                x: Math.round((x1 + x2) / 2),
                y: bar.bounds.y,
                x1,
                y1: bar.bounds.y1,
                x2,
                y2: bar.bounds.y2,
            },
            nodes,
        ),
    };
};

const FOOTER_LABELS = {
    'next-button': ['Next', 'Done'],
    'finish-button': ['Finish'],
    'save-button': ['Save'],
    'back-button': ['Previous', 'Back'],
};

const pickFooterNode = (xml, testId) => {
    const labels = FOOTER_LABELS[testId];
    if (!labels) {
        return pickNodeForTestId(xml, testId);
    }
    const nodes = parseNodes(xml).filter(
        (n) => !isSystemUiNode(n) && !isKeyboardPackage(n.package),
    );
    const exact = nodes.find(
        (n) => resourceIdTail(n.resourceId) === testId || n.contentDesc === testId,
    );
    if (exact) {
        return exact;
    }
    const want = labels.map((label) => label.toLowerCase());
    const labelHits = nodes.filter((n) => want.indexOf(nodePlainLabel(n).toLowerCase()) !== -1);
    let hit = null;
    if (labelHits.length) {
        const lowest = labelHits.reduce((best, n) => (n.bounds.y1 > best.bounds.y1 ? n : best));
        const item = nodes.find(
            (n) =>
                n.clickable &&
                n.bounds.x1 <= lowest.bounds.x1 &&
                n.bounds.x2 >= lowest.bounds.x2 &&
                n.bounds.y1 <= lowest.bounds.y1 &&
                n.bounds.y2 >= lowest.bounds.y2 &&
                n.bounds.y2 - n.bounds.y1 <= 280 &&
                n.bounds.x2 - n.bounds.x1 <= 520,
        );
        hit = item && item.bounds.x2 - item.bounds.x1 <= 520 ? item : lowest;
    } else {
        hit = pickNodeForTestId(xml, testId);
    }
    if (!hit) {
        return null;
    }
    return { ...hit, bounds: tabClickBounds(hit.bounds, nodes) };
};

// The app uses adjustNothing, so a button under the on-screen keyboard keeps its bounds and a tap
// there lands on a key (a Next tap right after typing an account label was lost that way). Close
// the keyboard first; true means the caller must read the bounds again.
// Hides the on-screen keyboard (Escape) and waits until it is gone. dumpsys says when; the UI dump
// can drop the keyboard while its window is still animating out and still takes taps.
// The keyboard is up when dumpsys says so, or when its window is in a fresh UI dump. One signal is not
// enough. In a full run dumpsys said "not shown" (mInputShown=false) while the keyboard was on screen:
// the text step left it up, the tap helper did not close it either, and the Next tap that followed
// landed on the keyboard (the lost tap of the full suite runs). And a keyboard on its way out is gone
// from dumpsys before its window stops taking the touches.
// The keyboard that is set on the device (not every keyboard has "inputmethod" in its package name).
let keyboardPackageRead = false;
const readKeyboardPackage = () => {
    if (keyboardPackageRead) {
        return;
    }
    keyboardPackageRead = true;
    try {
        const component = String(androidAdb(['shell', 'settings', 'get', 'secure', 'default_input_method'], 5000));
        setKeyboardPackage(component.trim().split('/')[0]);
    } catch (e) {
        // the name rule still applies
    }
};

const androidKeyboardUp = async () => {
    readKeyboardPackage();
    if (androidImeShown()) {
        return true;
    }
    cachedXml = '';
    cachedAt = 0;
    // eslint-disable-next-line no-use-before-define
    return imeTopFromXml(await androidDumpXml()) !== null;
};

// Every time the keyboard needed more than Escape is written to keyboard-fallbacks.txt in the artifacts
// directory, so a run that passed with this help says so (the runner counts the lines).
const reportKeyboardFallback = (what) => {
    const line = `${new Date().toISOString()} ${what}`;
    // eslint-disable-next-line no-console
    console.log(`[keyboard] ${line}`);
    try {
        const dir = process.env.E2E_ARTIFACTS_DIR
            ? path.resolve(process.env.E2E_ARTIFACTS_DIR)
            : path.resolve(__dirname, '../artifacts');
        mkdirSync(dir, { recursive: true });
        appendFileSync(path.join(dir, 'keyboard-fallbacks.txt'), `${line}\n`);
    } catch (e) {
        // the console line is in run.log
    }
};

// The key of the on-screen keyboard that ends the entry (Done, Next, Go, ...), from a UI dump.
const imeActionKeyFromXml = (xml) => {
    const ime = parseNodes(xml).filter((node) => isKeyboardPackage(node.package));
    return (
        ime.find((node) => /key_pos_ime_action/.test(node.resourceId || '')) ||
        ime.find((node) => /^(done|enter|go|next|search|send)$/i.test((node.contentDesc || node.text || '').trim())) ||
        null
    );
};

// True when the keyboard is gone for `clearLooks` looks in a row within `timeoutMs`.
const waitUntilKeyboardGone = async (timeoutMs, clearLooks = 2) => {
    const deadline = Date.now() + timeoutMs;
    let clear = 0;
    while (clear < clearLooks && Date.now() < deadline) {
        await sleep(250);
        clear = (await androidKeyboardUp()) ? 0 : clear + 1;
    }
    return clear >= clearLooks;
};

// Closes the on-screen keyboard and returns only when it is gone: not in dumpsys and not in two UI
// dumps in a row. A tap that is sent while a keyboard is over its target lands on a key.
//
// Escape normally closes it. In full runs it sometimes did nothing for 25 seconds (the keyboard was
// on screen while Android counted it as not shown, so the key never reached it); the Next tap that
// followed then hit the keyboard's own Done key. So when Escape does not work, the Done key of the
// keyboard is tapped (a touch does reach it), then Escape once more. When nothing closes it, this
// throws: the step fails here, with the reason, and no tap is sent onto a keyboard.
//
// `waitForLateMs`: after text entry, how long to look for a keyboard that is not up at this moment
// but comes back. Returns false when there was no keyboard.
const hideAndroidKeyboard = async (waitForLateMs = 0) => {
    let up = await androidKeyboardUp();
    const lateBy = Date.now() + waitForLateMs;
    while (!up && Date.now() < lateBy) {
        await sleep(250);
        up = await androidKeyboardUp();
    }
    if (!up) {
        return false;
    }
    const done = () => {
        cachedXml = '';
        cachedAt = 0;
        return true;
    };

    androidBlurIme();
    if (await waitUntilKeyboardGone(2500)) {
        return done();
    }
    cachedXml = '';
    cachedAt = 0;
    const actionKey = imeActionKeyFromXml(await androidDumpXml());
    reportKeyboardFallback(
        `Escape did not close the keyboard: ${actionKey ? 'tapped its action key' : 'no action key in the dump, Escape again'}`,
    );
    if (actionKey) {
        await tapBounds(actionKey.bounds);
        if (await waitUntilKeyboardGone(4000)) {
            return done();
        }
    }
    androidBlurIme();
    if (await waitUntilKeyboardGone(6000)) {
        return done();
    }
    throw new Error('the on-screen keyboard did not close (Escape, its action key, Escape again)');
};

// Waits until the on-screen keyboard is up (dumpsys or the UI dump) after a text field was tapped. False when it
// never came, so the tap gave the field no focus.
const waitForAndroidIme = async (timeoutMs = 3000) => {
    const deadline = Date.now() + timeoutMs;
    while (!(await androidKeyboardUp())) {
        if (Date.now() >= deadline) {
            return false;
        }
        await sleep(150);
    }
    return true;
};

const screenBottom = (xml) => parseNodes(xml).reduce((bottom, node) => Math.max(bottom, node.bounds.y2), 0);

// The app uses adjustNothing, so a button under the on-screen keyboard keeps its bounds and a tap
// there lands on a key: a Next tap right after typing an account label was lost, and a tab tap
// opened Gboard's settings. Close the keyboard first when it covers the target, or when the target
// sits in the lower half while dumpsys still reports a keyboard the dump no longer shows. True
// means the caller must read the bounds again.
const closeImeOver = async (xml, bounds) => {
    if (!bounds) {
        return false;
    }
    const keyboardTop = imeTopFromXml(xml);
    const covered =
        keyboardTop !== null
            ? bounds.y >= keyboardTop
            : bounds.y > screenBottom(xml) * 0.5 && androidImeShown();
    if (!covered) {
        return false;
    }
    return hideAndroidKeyboard();
};

// Closes the keyboard when it covers the target of a tap on this test id (the rule of closeImeOver).
// For the tap step: it has to know the screen as it is right before the tap, without a keyboard that
// the tap itself would close. True when a keyboard was closed.
const closeAndroidKeyboardOver = async (testId) => {
    const xml = await androidDumpXml();
    // eslint-disable-next-line no-use-before-define
    if (imeTopFromXml(xml) === null && !androidImeShown()) {
        return false;
    }
    const node =
        (TAB_LABELS[testId] && pickTabNode(xml, testId)) ||
        (FOOTER_LABELS[testId] && pickFooterNode(xml, testId)) ||
        pickNodeForTestId(xml, testId);
    return node ? closeImeOver(xml, node.bounds) : false;
};

// The place a tap uses is read at a moment when the element stands still (see androidSettle.js: a
// screen that is pushed slides in for 300 ms, and a look inside that time gives a place beside the
// element). A look of less than 400 ms before counts as the look of now (the cache of androidDumpXml),
// so the looks here are always new ones, but for the first: the look a wait step just made.
const targetNodeIn = (xml, testId) => {
    if (TAB_LABELS[testId]) {
        return pickTabNode(xml, testId);
    }
    if (FOOTER_LABELS[testId]) {
        return pickFooterNode(xml, testId) || pickNodeForTestId(xml, testId);
    }
    return pickNodeForTestId(xml, testId);
};

const freshDumpXml = async () => {
    cachedXml = '';
    cachedAt = 0;
    return androidDumpXml();
};

/**
 * The element that `pick` finds, at rest: `{ xml, node }`.
 * @param pick `(xml) => node | null`
 * @param what the name of the element, for the note when it still moved
 * @param same compares two picks (default: their bounds)
 */
// what the looks for a place at rest cost in this run (written to the run log at its end)
const settleStats = { taps: 0, moved: 0, ms: 0 };

const settledNode = async (pick, what, same) => {
    const started = Date.now();
    const first = cachedXml && Date.now() - cachedAt < 400 ? cachedXml : undefined;
    const settled = await settledPick(pick, freshDumpXml, { first, same });
    settleStats.taps += 1;
    settleStats.ms += Date.now() - started;
    if (settled.moved) {
        settleStats.moved += 1;
        // eslint-disable-next-line no-console
        console.error('[tapById] the place of', what, 'changed between looks; at rest after', settled.looks, 'looks');
    }
    return settled;
};

const androidSettleSummary = () =>
    `${settleStats.taps} places read at rest, ${settleStats.moved} of them still moved at the first look; ` +
    `this took ${Math.round(settleStats.ms / 1000)} s in all` +
    `${settleStats.taps ? ` (${Math.round(settleStats.ms / settleStats.taps)} ms each)` : ''}`;

const settledDumpFor = async (testId) => (await settledNode((xml) => targetNodeIn(xml, testId), testId)).xml;

const clickByTestId = async (testId) => {
    const el = element(by.id(testId));
    if (device.getPlatform() !== 'android') {
        try {
            await el.tap();
        } catch (e) {
            await el.atIndex(0).tap();
        }
        return;
    }
    // One interaction only. Promise.race/tap-loops leave a pending Detox invoke.
    if (/^\d-key$/.test(testId)) {
        if (!keypadBounds || Date.now() - keypadAt > 4000) {
            await refreshKeypadBounds();
        }
        const bounds = keypadBounds[testId[0]];
        if (!bounds) {
            throw new Error(`android hierarchy has no bounds for ${testId}`);
        }
        await tapBounds(bounds);
        return;
    }
    let xml = await settledDumpFor(testId);
    if (await collapseAndroidStatusBar(xml)) {
        xml = await androidDumpXml();
    }
    if (testId === 'add-and-sign-button' && pickNodeForTestId(xml, 'review-transaction-modal')) {
        return;
    }
    if (TAB_LABELS[testId]) {
        if (await dismissAndroidOverlaySheet(xml)) {
            return;
        }
        let tab = pickTabNode(xml, testId) || (lastTabXml && pickTabNode(lastTabXml, testId));
        if (!tab) {
            throw new Error(`android hierarchy has no app tab for ${testId} (${dumpSummary(xml || lastTabXml)})`);
        }
        // With the keyboard up the tab bar sits under it: a tab tap opened Gboard's settings.
        if (await closeImeOver(xml, tab.bounds)) {
            xml = await androidDumpXml();
            tab = pickTabNode(xml, testId) || tab;
        }
        if (pointHitsNetworkControl(xml, tab.bounds)) {
            return;
        }
        await tapBounds(tab.bounds);
        return;
    }
    if (FOOTER_LABELS[testId]) {
        let footer = pickFooterNode(xml, testId);
        if (footer && (await closeImeOver(xml, footer.bounds))) {
            xml = await androidDumpXml();
            footer = pickFooterNode(xml, testId);
        }
        if (footer) {
            await tapBounds(footer.bounds);
            return;
        }
    }
    if (testId === 'close-change-log-button') {
        const close =
            pickNodeForTestId(xml, testId) ||
            parseNodes(xml).find((n) => (n.text || '').trim() === 'Close');
        if (close) {
            await tapBounds(close.bounds);
            return;
        }
    }
    let bounds = await androidBoundsByTestId(testId);
    if (!bounds) {
        await sleep(400);
        bounds = await androidBoundsByTestId(testId);
    }
    if (!bounds) {
        throw new Error(`android hierarchy has no bounds for ${testId} (${dumpSummary(xml)})`);
    }
    if (await closeImeOver(await androidDumpXml(), bounds)) {
        bounds = (await androidBoundsByTestId(testId)) || bounds;
    }
    await tapBounds(bounds);
};

const tapByTestIdIfPresent = async (testId, timeoutMs = 1500) => {
    if (device.getPlatform() === 'android') {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (await androidBoundsByTestId(testId)) {
                // it is there; tap it where it comes to rest (a sheet that still opens moves it)
                const { node } = await settledNode((xml) => pickNodeForTestId(xml, testId), testId);
                if (node) {
                    await tapBounds(node.bounds);
                    return true;
                }
            }
            await sleep(400);
        }
        return false;
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeoutMs);
        await clickByTestId(testId);
        return true;
    } catch (e) {
        return false;
    }
};

const xmlHasLockOverlay = (xml) => {
    if (!xml) {
        return false;
    }
    return !!pickNodeForTestId(xml, 'lock-overlay');
};

const pickLabelNode = (xml, label) => {
    if (!xml || !label) {
        return null;
    }
    const want = String(label).toLowerCase();
    const nodes = parseNodes(xml);
    return (
        nodes.find((n) => n.clickable && (n.text || '').toLowerCase() === want) ||
        nodes.find((n) => (n.text || '').toLowerCase() === want) ||
        null
    );
};

const clickDumpLabel = async (xml, label) => {
    const pick = pickLabelNode(xml, label);
    if (!pick) {
        return false;
    }
    await tapBounds(pick.bounds);
    cachedXml = '';
    cachedAt = 0;
    return true;
};

// A button by its label (an alert button, a prompt). The alert or sheet it is on can still move in.
const clickAndroidLabel = async (label) => {
    cachedXml = '';
    cachedAt = 0;
    // not there: one look is enough (callers ask for labels that are often not on screen)
    if (!pickLabelNode(await androidDumpXml(), label)) {
        return false;
    }
    const { node } = await settledNode((xml) => pickLabelNode(xml, label), `"${label}"`);
    if (!node) {
        return false;
    }
    await tapBounds(node.bounds);
    return true;
};

const androidDumpIncludes = async (snippet) => {
    const xml = await androidDumpXml();
    if (!xml || !snippet) {
        return false;
    }
    return xml.toLowerCase().indexOf(String(snippet).toLowerCase()) !== -1;
};

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

const normalizeText = (value) =>
    String(value || '')
        .replace(/&(amp|lt|gt|quot|apos);/g, (m, name) => XML_ENTITIES[name])
        .replace(/&#(\d+);/g, (m, code) => String.fromCharCode(Number(code)))
        .replace(/\s+/g, ' ')
        .trim();

// Waits until text on screen (an app view or a dialog, not the keyboard or system UI) contains
// the snippet. Reads the hierarchy through Detox's own UiDevice, never a separate
// `uiautomator dump` (that one disconnects the Detox agent).
const waitUntilAndroidText = async (snippet, timeoutMs) => {
    const want = normalizeText(snippet);
    const deadline = Date.now() + timeoutMs;
    let seen = [];
    while (Date.now() < deadline) {
        cachedXml = '';
        cachedAt = 0;
        seen = parseNodes(await androidDumpXml())
            .filter((node) => !isSystemUiNode(node) && !isKeyboardPackage(node.package))
            .map((node) => normalizeText(node.text || node.contentDesc))
            .filter(Boolean);
        if (seen.some((text) => text.includes(want))) {
            return;
        }
        await sleep(500);
    }
    throw new Error(`"${want}" is not on screen; it shows: ${JSON.stringify(seen.slice(0, 12)).slice(0, 600)}`);
};

const dismissAndroidWipeDialog = async (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (blob.indexOf('wipe xaman') === -1 && blob.indexOf('could not be decrypted') === -1) {
        return false;
    }
    if (await clickDumpLabel(xml, 'WIPE XAMAN')) {
        await sleep(800);
        return true;
    }
    return false;
};

/** Gboard "Try out your stylus" covers Next and steals typed label text. */
const dismissAndroidImeChrome = async (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (blob.indexOf('try out your stylus') === -1 && blob.indexOf('write here') === -1) {
        return false;
    }
    if (await clickDumpLabel(xml, 'Cancel')) {
        return true;
    }
    try {
        execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'keyevent', '4'], { timeout: 4000 });
    } catch (e) {
        // BACK already down
    }
    cachedXml = '';
    cachedAt = 0;
    return true;
};

const ANDROID_ANIMATION_SCALES = [
    'window_animation_scale',
    'transition_animation_scale',
    'animator_duration_scale',
];

const putAndroidAnimationScale = (value) => {
    ANDROID_ANIMATION_SCALES.forEach((key) => {
        try {
            execFileSync(
                'adb',
                ['-s', androidSerial(), 'shell', 'settings', 'put', 'global', key, String(value)],
                { timeout: 4000 },
            );
        } catch (e) {
            // ignore
        }
    });
};

const disableAndroidStylusHandwriting = () => {
    try {
        execFileSync(
            'adb',
            ['-s', androidSerial(), 'shell', 'settings', 'put', 'secure', 'stylus_handwriting_enabled', '0'],
            { timeout: 4000 },
        );
    } catch (e) {
        // ignore
    }
};

const restoreAndroidAnimationScale = () => {
    putAndroidAnimationScale(1);
};

const xmlLooksLikePasscodeSetup = (xml) => {
    if (!xml) {
        return false;
    }
    return !!(
        pickNodeForTestId(xml, 'setup-passcode-screen') ||
        pickNodeForTestId(xml, 'pin-code-explanation-view') ||
        pickNodeForTestId(xml, 'go-button') ||
        pickNodeForTestId(xml, '1-key')
    );
};

const xmlLooksLikeHomeEmpty = (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (blob.indexOf('home-tab-empty-view') !== -1) {
        return true;
    }
    if (blob.indexOf('add-account-button') !== -1 && blob.indexOf('welcome to xaman') !== -1) {
        return true;
    }
    return blob.indexOf('welcome to xaman') !== -1 && blob.indexOf('create a new account') !== -1;
};

const xmlLooksLikeChangelog = (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    return (
        blob.indexOf('change-log-overlay') !== -1 ||
        blob.indexOf('close-change-log-button') !== -1 ||
        blob.indexOf('what\'s new') !== -1 ||
        blob.indexOf('whats new') !== -1
    );
};

const xmlLooksLikeSettings = (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (
        blob.indexOf('settings-tab-screen') !== -1 ||
        blob.indexOf('advanced-button') !== -1 ||
        blob.indexOf('general-button') !== -1 ||
        blob.indexOf('address-book-button') !== -1
    ) {
        return true;
    }
    const labels = parseNodes(xml).map((n) => nodePlainLabel(n).toLowerCase());
    const has = (want) => labels.some((l) => l === want || l.indexOf(want) !== -1);
    return has('advanced') && has('security');
};

const dumpXmlForWait = async (testId) => {
    // Changelog WebView keeps accessibility busy after ToS→Home setRoot.
    // Do not start a second dump; BACK lets the in-flight waitForIdle finish.
    if (testId !== 'home-tab-empty-view') {
        return androidDumpXml();
    }
    const dumpP = androidDumpXml();
    const raced = await Promise.race([
        dumpP.then((xml) => ({ xml })),
        sleep(6000).then(() => ({ slow: true })),
    ]);
    if (raced.slow) {
        pressAndroidBack();
        return dumpP;
    }
    return raced.xml;
};

const waitUntilAndroidTestId = async (testId, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    let lastXml = '';
    const dismissOverlay = testId.indexOf('home-tab') === 0 || testId.indexOf('tab-') === 0;
    const unlockIfBlocking =
        dismissOverlay ||
        testId === 'settings-tab-screen' ||
        testId === 'accounts-list-screen' ||
        testId === 'accounts-button' ||
        testId === 'save-button';
    while (Date.now() < deadline) {
        if (TAB_LABELS[testId] && lastTabXml && pickTabNode(lastTabXml, testId)) {
            return;
        }
        lastXml = await dumpXmlForWait(testId);
        if (await dismissAndroidWipeDialog(lastXml)) {
            await sleep(500);
            continue;
        }
        // Samsung keeps GMS rows in the dump after collapse; do not continue.
        await collapseAndroidStatusBar(lastXml);
        // Push opt-in and biometric setup sit between PIN and ToS.
        // Physical devices use skip-button; emu used maybe-later-button.
        if (
            pickNodeForTestId(lastXml, 'maybe-later-button') ||
            pickNodeForTestId(lastXml, 'permission-setup-view') ||
            pickNodeForTestId(lastXml, 'biometric-setup-view') ||
            pickNodeForTestId(lastXml, 'skip-button')
        ) {
            const later =
                pickNodeForTestId(lastXml, 'maybe-later-button') ||
                pickNodeForTestId(lastXml, 'skip-button');
            if (later) {
                await tapBounds(later.bounds);
                cachedXml = '';
                cachedAt = 0;
                await sleep(500);
                continue;
            }
            if (await clickDumpLabel(lastXml, 'Maybe later')) {
                cachedXml = '';
                cachedAt = 0;
                await sleep(500);
                continue;
            }
        }
        if (
            lastXml.toLowerCase().indexOf('alerttitle') !== -1 ||
            lastXml.toLowerCase().indexOf('do not match') !== -1
        ) {
            if (await clickDumpLabel(lastXml, 'OK')) {
                await sleep(300);
                continue;
            }
        }
        if (await dismissAndroidImeChrome(lastXml)) {
            await sleep(300);
            continue;
        }
        if (
            (testId === 'next-button' || testId === 'finish-button' || testId === 'save-button') &&
            lastXml.indexOf('inputmethod.latin') !== -1 &&
            !pickNodeForTestId(lastXml, testId)
        ) {
            // BACK pops import/generate (Upgrade Account). ESC blurs IME only.
            try {
                execFileSync('adb', ['-s', androidSerial(), 'shell', 'input', 'keyevent', '111'], { timeout: 4000 });
            } catch (e) {
                // IME
            }
            cachedXml = '';
            cachedAt = 0;
            await sleep(300);
            continue;
        }
        if (dismissOverlay && lastXml) {
            const close =
                pickNodeForTestId(lastXml, 'close-change-log-button') ||
                parseNodes(lastXml).find((n) => (n.text || '').trim().toLowerCase() === 'close');
            if (close) {
                await tapBounds(close.bounds);
                cachedXml = '';
                cachedAt = 0;
                await sleep(400);
                continue;
            }
            if (xmlLooksLikeChangelog(lastXml)) {
                pressAndroidBack();
                cachedXml = '';
                cachedAt = 0;
                await sleep(400);
                continue;
            }
        }
        if (
            (testId === 'home-tab-view' ||
                testId === 'home-tab-empty-view' ||
                testId === 'account-address-text') &&
            xmlLooksLikeSettings(lastXml)
        ) {
            const tab = pickTabNode(lastXml, 'tab-Home') || (lastTabXml && pickTabNode(lastTabXml, 'tab-Home'));
            if (tab) {
                await tapBounds(tab.bounds);
                cachedXml = '';
                cachedAt = 0;
                await sleep(500);
                continue;
            }
        }
        if (lastXml) {
            const pick = pickNodeForTestId(lastXml, testId);
            if (pick) {
                if (
                    (testId === 'home-tab-view' || testId === 'home-tab-empty-view') &&
                    xmlLooksLikeSettings(lastXml)
                ) {
                    // RNN keeps the Home root mounted on Settings.
                } else {
                    return;
                }
            }
            if (
                TAB_LABELS[testId] &&
                (pickTabNode(lastXml, testId) || (lastTabXml && pickTabNode(lastTabXml, testId)))
            ) {
                return;
            }
            if (FOOTER_LABELS[testId] && pickFooterNode(lastXml, testId)) {
                return;
            }
            if (testId === 'setup-passcode-screen' && xmlLooksLikePasscodeSetup(lastXml)) {
                return;
            }
            if (
                testId === 'pin-code-explanation-view' &&
                (pickNodeForTestId(lastXml, 'pin-code-entry-view') || pickNodeForTestId(lastXml, '1-key'))
            ) {
                return;
            }
            if (testId === 'add-and-sign-button' && pickNodeForTestId(lastXml, 'review-transaction-modal')) {
                return;
            }
            if (testId === 'home-tab-empty-view' && xmlLooksLikeHomeEmpty(lastXml)) {
                return;
            }
            if (testId === 'settings-tab-screen' && xmlLooksLikeSettings(lastXml)) {
                return;
            }
            if (testId === 'settings-tab-screen' && !xmlLooksLikeSettings(lastXml)) {
                if (await dismissAndroidOverlaySheet(lastXml)) {
                    continue;
                }
                const tab = pickTabNode(lastXml, 'tab-Settings');
                if (tab && !pointHitsNetworkControl(lastXml, tab.bounds)) {
                    await tapBounds(tab.bounds);
                    cachedXml = '';
                    cachedAt = 0;
                    await sleep(500);
                    continue;
                }
            }
        }
        // Do not auto-unlock AuthenticateOverlay (same testID) during signing.
        if (unlockIfBlocking && xmlHasLockOverlay(lastXml) && pickNodeForTestId(lastXml, '1-key')) {
            await enterAndroidPasscode(getCurrentTestPasscode());
            await sleep(400);
            cachedXml = '';
            cachedAt = 0;
            continue;
        }
        await sleep(400);
    }
    if (testId === 'home-tab-empty-view' || testId === 'home-tab-view') {
        const fb = lastXml || adbFallbackDump();
        if (xmlLooksLikeSettings(fb)) {
            throw new Error(`android hierarchy timed out waiting for ${testId} (${dumpSummary(lastXml)})`);
        }
        if (xmlLooksLikeHomeEmpty(fb) || pickNodeForTestId(fb, testId) || dumpHasRnContent(fb)) {
            return;
        }
    }
    if (TAB_LABELS[testId] && lastTabXml && pickTabNode(lastTabXml, testId)) {
        return;
    }
    throw new Error(`android hierarchy timed out waiting for ${testId} (${dumpSummary(lastXml)})`);
};

const unlockAndroidPasscodeIfPresent = async () => {
    if (device.getPlatform() !== 'android') {
        return false;
    }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
        cachedXml = '';
        cachedAt = 0;
        const xml = await androidDumpXml();
        if (xmlHasLockOverlay(xml)) {
            await enterAndroidPasscode(getCurrentTestPasscode());
            const goneBy = Date.now() + 5000;
            while (Date.now() < goneBy) {
                cachedXml = '';
                cachedAt = 0;
                const after = await androidDumpXml();
                if (!xmlHasLockOverlay(after)) {
                    return true;
                }
                await sleep(300);
            }
            return true;
        }
        if (dumpHasAppContent(xml) && !xmlHasLockOverlay(xml)) {
            return false;
        }
        await sleep(300);
    }
    return false;
};

/**
 * After something brought the app to the front again (a link opened by intent): the app checks its auto
 * lock a moment later, so the lock screen can come up after the first look. Watch for it for a few seconds.
 */
const unlockAndroidPasscodeWhenItShows = async (timeoutMs = 5000) => {
    if (device.getPlatform() !== 'android') {
        return false;
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await unlockAndroidPasscodeIfPresent()) {
            return true;
        }
        await sleep(700);
    }
    return false;
};

const androidHasTestId = async (testId) => {
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    if (testId === 'settings-tab-screen') {
        return xmlLooksLikeSettings(xml);
    }
    if (testId === 'setup-passcode-screen') {
        return xmlLooksLikePasscodeSetup(xml);
    }
    if (testId === 'home-tab-empty-view') {
        return xmlLooksLikeHomeEmpty(xml);
    }
    return !!pickNodeForTestId(xml, testId);
};

const adbSwipe = (x1, y1, x2, y2) => {
    execFileSync(
        'adb',
        ['-s', androidSerial(), 'shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), '300'],
        { timeout: 5000 },
    );
};

const swipeBounds = async (x1, y1, x2, y2) => {
    adbSwipe(x1, y1, x2, y2);
    cachedXml = '';
    cachedAt = 0;
};

// A slow drag barely flings, so a list moves about as far as the finger did.
const dragBounds = async (x1, y1, x2, y2, durationMs) => {
    execFileSync(
        'adb',
        [
            '-s',
            androidSerial(),
            'shell',
            'input',
            'swipe',
            String(x1),
            String(y1),
            String(x2),
            String(y2),
            String(durationMs),
        ],
        { timeout: 5000 + durationMs },
    );
    cachedXml = '';
    cachedAt = 0;
};

// A long press on the element with this testID: a finger that stays at one place. The place comes from
// the screen as it is now (the element where it stands still), never from a fixed position.
const androidLongPressTestId = async (testId, durationMs = 1000) => {
    await waitUntilAndroidTestId(testId, 10000);
    await settledDumpFor(testId);
    const bounds = await androidBoundsByTestId(testId);
    if (!bounds) {
        throw new Error(`android hierarchy has no bounds for ${testId}`);
    }
    const x = Math.round((bounds.x1 + bounds.x2) / 2);
    const y = Math.round((bounds.y1 + bounds.y2) / 2);
    await dragBounds(x, y, x, y, durationMs);
};

const androidSwipeTestId = async (testId, direction) => {
    await waitUntilAndroidTestId(testId, 10000);
    // a swipe starts at the element too: the place where it stands still
    await settledDumpFor(testId);
    const bounds = await androidBoundsByTestId(testId);
    if (!bounds) {
        throw new Error(`android hierarchy has no bounds for ${testId}`);
    }
    if (direction === 'right') {
        // accept-button testID is the thumb, not the track. Swipe across the
        // review sheet, not the full display (OS nav sits to the right/bottom).
        const xml = await androidDumpXml();
        const sheet =
            pickNodeForTestId(xml, 'review-transaction-modal') ||
            pickNodeForTestId(xml, 'review-content-container');
        const startX = Math.round(bounds.x1 + Math.min(24, Math.max(8, (bounds.x2 - bounds.x1) / 2)));
        const endX = sheet
            ? Math.max(startX + 200, sheet.bounds.x2 - 24)
            : Math.max(startX + 200, bounds.x2 + (bounds.x2 - bounds.x1) * 6);
        await swipeBounds(startX, bounds.y, endX, bounds.y, 80);
        return;
    }
    if (direction === 'up') {
        // Start in the sheet, not at y2. On gesture-nav emu y2 sits on the
        // Home pill (launcher). Stay above the Xaman content bottom.
        // The center dock protrudes above the tab strip and opens Home actions.
        // 96px above the window bottom still lands on it and covers the review slider.
        const xml = await androidDumpXml();
        if (await dismissAndroidOverlaySheet(xml)) {
            return;
        }
        const nodes = parseNodes(xml);
        const h = Math.max(1, bounds.y2 - bounds.y1);
        const x = Math.round((bounds.x1 + bounds.x2) / 2);
        let startY = Math.round(bounds.y1 + h * 0.55);
        let endY = Math.round(bounds.y1 + h * 0.18);
        const tabBar = pickTabBarContainer(nodes);
        const contentBottom = xummContentBottom(nodes) || bounds.y2;
        const dockTop = tabBar ? tabBar.bounds.y1 - 140 : contentBottom - 220;
        if (startY > dockTop) {
            startY = Math.max(bounds.y1 + 48, dockTop);
        }
        if (endY >= startY - 80) {
            endY = Math.max(bounds.y1 + 16, startY - 160);
        }
        await swipeBounds(x, startY, x, endY);
        return;
    }
    await swipeBounds(bounds.x, bounds.y1 + 20, bounds.x, bounds.y2 - 20, 40);
};

const androidAdb = (args, timeout = 8000) =>
    execFileSync('adb', ['-s', androidSerial(), ...args], { timeout, encoding: 'utf8' });

const androidBlurIme = () => {
    // proof runs only (helpers/faultInjection.js): Escape that does not reach the keyboard
    if (imeEscapeDead()) {
        return;
    }
    try {
        androidAdb(['shell', 'input', 'keyevent', '111'], 4000);
    } catch (e) {
        // IME already down
    }
};

// mInputShown is the IME window, not "an EditText is focused".
// Hardware BACK is Navigator.pop on this screen and leaves import entirely
// (Add an account). Hide the keyboard with a tap on the non-pressable
// prompt, then Escape. Escape dismisses an AlertDialog, so callers must
// not use this while a curve prompt is open.
const androidImeShown = () => {
    // proof runs only (helpers/faultInjection.js): dumpsys that does not report a keyboard that is up
    if (imeDumpsysBlind()) {
        return false;
    }
    try {
        const out = androidAdb(['shell', 'dumpsys', 'input_method'], 5000);
        return /mInputShown=true/.test(String(out));
    } catch (e) {
        return false;
    }
};

const androidDismissImeIfShown = async () => {
    if (!(await androidKeyboardUp())) {
        return false;
    }
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    const nodes = parseNodes(xml).filter((n) => !isSystemUiNode(n));
    // The mnemonic title too: without it the blind tap below lands near the 12/16/24 buttons,
    // and a different length drops the words typed so far.
    const prompt = nodes.find((n) =>
        /please provide your account secret|family seed \/ privat|please enter your mnemonic/i.test(n.text || ''),
    );
    if (prompt) {
        await tapBounds(prompt.bounds);
    } else {
        adbTap(540, 420);
        cachedXml = '';
        cachedAt = 0;
    }
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
        if (!(await androidKeyboardUp())) {
            return true;
        }
        await sleep(150);
    }
    try {
        androidAdb(['shell', 'input', 'keyevent', '111'], 4000);
    } catch (e) {
        // IME already down
    }
    await sleep(300);
    return true;
};

// Top edge of the on-screen keyboard in this dump, or null when it is down. The keyboard is its
// own window; the app uses adjustNothing, so rows under it keep on-screen bounds in the app's
// hierarchy and a tap on them lands on a key.
const imeTopFromXml = (xml) => {
    const ime = parseNodes(xml).filter((node) => isKeyboardPackage(node.package));
    const keys = ime.filter((node) => /inputArea|input_area|keyboard_holder|key_pos_/.test(node.resourceId || ''));
    const pool = keys.length ? keys : ime.filter((node) => node.clickable);
    return pool.length ? Math.min(...pool.map((node) => node.bounds.y1)) : null;
};

const boundsLabel = (b) => (b ? `[${b.x1},${b.y1}][${b.x2},${b.y2}]` : 'not in dump');

// Scroll a list until the row sits between the list top and the keyboard, and return the row's
// bounds from that same dump. A second dump between finding and tapping the row is what lost
// word 10: by then the row had moved under the keyboard ("no bounds for word-9-input").
const revealAndroidRowAboveIme = async (testId, listTestId, expectBelow) => {
    let state = '';
    for (let attempt = 0; attempt < 16; attempt += 1) {
        cachedXml = '';
        cachedAt = 0;
        const xml = await androidDumpXml();
        const list = pickNodeForTestId(xml, listTestId);
        if (!list) {
            state = `no ${listTestId} (${dumpSummary(xml)})`;
            await sleep(300);
            continue;
        }
        const keyboardTop = imeTopFromXml(xml);
        const top = list.bounds.y1 + 12;
        const bottom = Math.min(list.bounds.y2, keyboardTop === null ? list.bounds.y2 : keyboardTop) - 12;
        const row = pickNodeForTestId(xml, testId);
        state = `${testId} ${boundsLabel(row && row.bounds)}, list ${boundsLabel(list.bounds)}, keyboard top ${keyboardTop}`;
        if (row && row.bounds.y1 >= top && row.bounds.y2 <= bottom) {
            return row.bounds;
        }
        // Rows that are not in the dump are below the last one typed (or above, for the first).
        const below = row ? row.bounds.y2 > bottom : expectBelow;
        // Drag in the middle of the list (a drag in its left gutter did not scroll it) and inside
        // it: a drag that starts on the length buttons above the list changes the word count.
        const x = Math.round((list.bounds.x1 + list.bounds.x2) / 2);
        const span = Math.max(120, Math.min(360, Math.round((bottom - top) / 2)));
        if (below) {
            // A slow drag barely flings, so the row cannot jump over the band above the keyboard.
            await dragBounds(x, bottom - 8, x, bottom - 8 - span, 700);
            await sleep(450);
        } else {
            // Toward the top a fast swipe: slow drags stopped one row short of the top of the
            // mnemonic list (the first word never showed), and a fling cannot overshoot the top.
            await dragBounds(x, top + 8, x, Math.min(bottom - 8, top + 8 + 2 * span), 200);
            await sleep(1200);
        }
    }
    throw new Error(`${testId} never came between the list top and the keyboard (${state})`);
};

const readAndroidFieldText = async (testId) => {
    cachedXml = '';
    cachedAt = 0;
    const node = pickNodeForTestId(await androidDumpXml(), testId);
    return node ? node.text : null;
};

// One word per row: bring the row above the keyboard, tap it, clear it (developer mode prefills
// a sample), type, and read the row back. No Enter: the screen moves focus to the next row on a
// timer, and a word typed before that timer fired landed in the previous row. Words are never
// logged.
const enterAndroidMnemonicWords = async (words, listTestId = 'mnemonic-words-scroll') => {
    for (let i = 0; i < words.length; i += 1) {
        const testId = `word-${i}-input`;
        let held = false;
        for (let attempt = 0; attempt < 3 && !held; attempt += 1) {
            const bounds = await revealAndroidRowAboveIme(testId, listTestId, i > 0);
            await tapBounds(bounds);
            await sleep(250);
            androidClearFocusedField(20);
            androidTypeText(words[i]);
            const readBy = Date.now() + 2000;
            while (!held && Date.now() < readBy) {
                held = (await readAndroidFieldText(testId)) === words[i];
                if (!held) {
                    await sleep(250);
                }
            }
            if (!held) {
                // eslint-disable-next-line no-console
                console.error(`[mnemonic] word ${i + 1} not in ${testId} after typing (attempt ${attempt + 1})`);
            }
        }
        if (!held) {
            throw new Error(`mnemonic word ${i + 1} did not stay in ${testId} after 3 attempts`);
        }
    }
};

const clickAndroidTextIncludes = async (snippet) => {
    cachedXml = '';
    cachedAt = 0;
    const want = String(snippet || '').toLowerCase();
    if (!want) {
        return false;
    }
    const pickText = (xml) => {
        const nodes = parseNodes(xml).filter((n) => !isSystemUiNode(n));
        return (
            nodes.find((n) => n.clickable && (n.text || '').toLowerCase().indexOf(want) !== -1) ||
            nodes.find((n) => (n.text || '').toLowerCase().indexOf(want) !== -1) ||
            null
        );
    };
    if (!pickText(await androidDumpXml())) {
        return false;
    }
    const { node } = await settledNode(pickText, `text "${want}"`);
    if (!node) {
        return false;
    }
    await tapBounds(node.bounds);
    return true;
};

const androidPasteText = (value) => {
    const text = String(value);
    try {
        androidAdb(['shell', 'cmd', 'clipboard', 'set-text', text], 6000);
        androidAdb(['shell', 'input', 'keyevent', '279'], 4000);
        return true;
    } catch (e) {
        try {
            androidAdb(['shell', 'cmd', 'clipboard', 'set', '--user', '0', 'text', text], 6000);
            androidAdb(['shell', 'input', 'keyevent', '279'], 4000);
            return true;
        } catch (e2) {
            return false;
        }
    }
};

const isAdbTimeout = (err) => {
    const m = String((err && err.message) || err);
    return (
        m.indexOf('ETIMEDOUT') !== -1 || m.indexOf('ETIMEDOUT'.toLowerCase()) !== -1 || m.indexOf('timed out') !== -1
    );
};

const androidTypeChunk = (chunk) => {
    const encoded = String(chunk).replace(/ /g, '%s');
    const quoted = `'${encoded.replace(/'/g, '\'\\\'\'')}'`;
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            androidAdb(['shell', `input text ${quoted}`], 12000);
            return;
        } catch (e) {
            lastErr = e;
            if (!isAdbTimeout(e)) {
                throw e;
            }
        }
    }
    throw lastErr;
};

/**
 * Type into the focused Android field. Long `input text` hangs on some
 * Samsungs (family seeds). Prefer clipboard paste, then short chunks.
 * On adb timeout, paste whatever is left — do not fail the step if the
 * field already accepted the value (caller checks dump).
 * Quote for device sh so `& ; < > | #` in Extra Security passphrases
 * are not split. `input text` maps `%s` to space.
 */
// A controlled TextInput can still show the previous value when the next
// step types. input text appends, so a cleared search would become the old
// partial plus the new address and lookup would return nothing.
const androidClearFocusedField = (count) => {
    const n = Math.max(1, Math.min(80, Number(count) || 1));
    const script = `input keyevent 123; i=0; while [ $i -lt ${n} ]; do input keyevent 67; i=$((i+1)); done`;
    try {
        androidAdb(['shell', script], 20000);
    } catch (e) {
        // field already empty
    }
};

const androidTypeLiteral = (text) => {
    // One input text keeps ':' and '/' in a URL. Chunks that contain those
    // characters were dropped, so a Bithomp link arrived as the address tail.
    if (text.length <= 90) {
        try {
            androidTypeChunk(text);
            return;
        } catch (e) {
            if (!isAdbTimeout(e)) {
                throw e;
            }
        }
    }
    const size = text.length > 10 ? 6 : text.length;
    for (let i = 0; i < text.length; i += size) {
        try {
            androidTypeChunk(text.slice(i, i + size));
        } catch (e) {
            if (!isAdbTimeout(e)) {
                throw e;
            }
            const rest = text.slice(i);
            if (rest) {
                androidPasteText(rest);
            }
            return;
        }
    }
};

const androidTypeText = (value) => {
    const text = String(value);
    if (!text) {
        return;
    }
    // The first input text after a focus is dropped while the IME animates
    // open. A spaced address then starts at J32u instead of rJ9u.
    const readyBy = Date.now() + 1500;
    while (!androidImeShown() && Date.now() < readyBy) {
        try {
            execFileSync('sleep', ['0.12']);
        } catch (e) {
            break;
        }
    }
    // Do not paste first: Samsung cmd clipboard + KEYCODE_PASTE often no-ops
    // in RN TextInput while returning success (empty account label, Next dead).
    // Do not encode a space as %s inside a letter chunk. `input text '%srJ9u'`
    // dropped the whole first chunk, so the recipient field started at J32u
    // and the spaced address never normalized.
    const pieces = text.split(' ');
    for (let p = 0; p < pieces.length; p += 1) {
        if (p > 0) {
            try {
                androidAdb(['shell', 'input', 'keyevent', '62'], 4000);
            } catch (e) {
                // space key already down
            }
        }
        if (pieces[p]) {
            androidTypeLiteral(pieces[p]);
        }
    }
};

// The Edit button of the account row that is nearest to `target` (the address or the label of the row)
const nearestEdit = (nodes, target) => {
    if (!target) {
        return null;
    }
    const edits = nodes.filter(
        (n) => n.clickable && ((n.text || '') === 'Edit' || resourceIdTail(n.resourceId).indexOf('account-') === 0),
    );
    if (!edits.length) {
        return null;
    }
    let best = edits[0];
    let bestDist = Math.abs(best.bounds.y - target.bounds.y);
    for (let i = 1; i < edits.length; i += 1) {
        const dist = Math.abs(edits[i].bounds.y - target.bounds.y);
        if (dist < bestDist) {
            best = edits[i];
            bestDist = dist;
        }
    }
    return best;
};

const pickAccountEdit = (xml, address, label) => {
    const nodes = parseNodes(xml);
    const byAddress = address ? nodes.find((n) => n.text && n.text.indexOf(address) !== -1) : null;
    const byLabel = label ? nodes.find((n) => (n.text || '') === label) : null;
    return nearestEdit(nodes, byAddress) || nearestEdit(nodes, byLabel);
};

// FlatList only mounts on-screen rows. After 03 the target (I-ReadOnly) is below the fold.
const swipeAccountListUp = async (xml) => {
    const list = xml ? pickNodeForTestId(xml, 'account-list-scroll') : null;
    cachedXml = '';
    cachedAt = 0;
    const screen =
        list ||
        (xml && pickNodeForTestId(xml, 'accounts-list-screen')) ||
        (xml && pickNodeForTestId(xml, 'home-tab-view'));
    if (!screen) {
        await sleep(500);
        return;
    }
    const b = screen.bounds;
    const startY = Math.max(b.y1 + 80, b.y2 - 80);
    const endY = b.y1 + 80;
    await swipeBounds(b.x, startY, b.x, endY, 70);
    await sleep(500);
};

const SECRET_LETTERS = 'ABCDEFGH';

const exactNodeForTestId = (xml, testId) => {
    const nodes = parseNodes(xml).filter((n) => !isSystemUiNode(n));
    return nodes.find((n) => {
        const tail = resourceIdTail(n.resourceId);
        return tail === testId || n.contentDesc === testId;
    });
};

const androidShowSecretRowLetter = (xml) => {
    if (!xml) {
        return '';
    }
    const show = xml.match(/secret numbers of row ([a-h])/i);
    if (show) {
        return show[1].toUpperCase();
    }
    const confirm = xml.match(/confirm the numbers of row ([a-h])/i);
    if (confirm) {
        return confirm[1].toUpperCase();
    }
    return '';
};

const dismissAndroidInvalidSecret = async (xml) => {
    if (!xml) {
        return false;
    }
    const blob = xml.toLowerCase();
    if (
        blob.indexOf('invalid') === -1 &&
        blob.indexOf('do not match') === -1 &&
        blob.indexOf('requested row') === -1
    ) {
        return false;
    }
    return clickDumpLabel(xml, 'OK');
};

// Import refuses a full-access secret that is already in Xaman with a single
// OK button. The message is long and the dump truncates it, so match the
// prefix that is actually in the hierarchy ("…has alrea").
const importedSecretAlert = (xml) => {
    const blob = String(xml || '').toLowerCase();
    return (
        blob.indexOf('account secret that you have entered') !== -1 ||
        blob.indexOf('already been imported') !== -1 ||
        blob.indexOf('account already exists') !== -1
    );
};

const dismissAndroidImportedSecretAlert = async () => {
    cachedXml = '';
    cachedAt = 0;
    const xml = await androidDumpXml();
    if (!importedSecretAlert(xml)) {
        return false;
    }
    if (await clickDumpLabel(xml, 'OK')) {
        await sleep(500);
        return true;
    }
    return false;
};

const androidReadSecretRow = async (row) => {
    const letter = SECRET_LETTERS[row];
    const deadline = Date.now() + 40000;
    let lastXml = '';
    while (Date.now() < deadline) {
        lastXml = await androidDumpXml();
        const shown = androidShowSecretRowLetter(lastXml);
        if (shown && shown !== letter) {
            await sleep(250);
            continue;
        }
        const cells = [];
        let missing = false;
        for (let c = 0; c < 6; c += 1) {
            const pick = exactNodeForTestId(lastXml, `${row}.${c}`);
            const text = pick ? String(pick.text || '').trim() : '';
            if (!/^\d$/.test(text)) {
                missing = true;
                break;
            }
            cells.push(text);
        }
        if (!missing) {
            return cells;
        }
        await sleep(300);
    }
    throw new Error(`secret cell ${row}.* missing from hierarchy (${dumpSummary(lastXml)})`);
};

/**
 * Confirm/import secret rows auto-advance 150ms after the 6th digit and ignore
 * extra taps until clearPin. Burst-tapping all 48 keys lands row B on row C's
 * digits (Invalid on B). Pause per key and wait for the row to advance.
 */
const enterAndroidSecretNumbers = async (rows) => {
    for (let r = 0; r < rows.length; r += 1) {
        const letter = SECRET_LETTERS[r];
        let advanced = false;
        for (let attempt = 0; attempt < 3 && !advanced; attempt += 1) {
            const readyBy = Date.now() + 20000;
            while (Date.now() < readyBy) {
                cachedXml = '';
                cachedAt = 0;
                const xml = await androidDumpXml();
                if (await dismissAndroidInvalidSecret(xml)) {
                    await sleep(400);
                    continue;
                }
                if (pickNodeForTestId(xml, '1-key')) {
                    break;
                }
                await sleep(250);
            }
            const digits = rows[r] || [];
            keypadBounds = null;
            keypadAt = 0;
            await refreshKeypadBounds();
            for (let c = 0; c < digits.length; c += 1) {
                const d = String(digits[c]);
                if (!/^\d$/.test(d)) {
                    throw new Error(`secret row ${letter} col ${c} is not a digit: ${JSON.stringify(d)}`);
                }
                const bounds = keypadBounds[d];
                if (!bounds) {
                    throw new Error(`secret keypad missing ${d}-key (${dumpSummary(cachedXml)})`);
                }
                await tapBounds(bounds);
                await sleep(200);
            }
            // validateRow schedules goNext/clearPin after 150ms.
            await sleep(800);
            cachedXml = '';
            cachedAt = 0;
            const xml = await androidDumpXml();
            if (await dismissAndroidInvalidSecret(xml)) {
                await sleep(500);
                continue;
            }
            if (r === rows.length - 1) {
                return;
            }
            const shown = androidShowSecretRowLetter(xml);
            const nextLetter = SECRET_LETTERS[r + 1];
            if (!shown || shown === nextLetter) {
                advanced = true;
            } else if (shown === letter) {
                // still on this row — retry
                continue;
            } else {
                advanced = true;
            }
        }
        if (!advanced && r < rows.length - 1) {
            throw new Error(`secret row ${letter} did not advance after entry`);
        }
    }
};

const clickAndroidAccountRow = async (address, label) => {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
        const xml = await androidDumpXml();
        if (address && pickNodeForTestId(xml, `account-${address}`)) {
            await clickByTestId(`account-${address}`);
            return;
        }
        if (pickAccountEdit(xml, address, label)) {
            // the row is there; tap it where it comes to rest (the list can still slide in)
            const { node } = await settledNode((look) => pickAccountEdit(look, address, label), 'the account row');
            if (node) {
                await tapBounds(node.bounds);
                return;
            }
        }
        await swipeAccountListUp(xml);
    }
    throw new Error(`android account row not found (${address || label || ''})`);
};

/**
 * FinishView → Navigator.startDefault() → Navigation.setRoot(bottomTabs).
 * The ToS WebView root is torn down; Detox dump is empty until we attach to
 * the new DefaultRoot. Same testIDs as iOS (`home-tab-empty-view`, `tab-Settings`).
 */
const waitForAndroidDefaultRoot = async (timeoutMs = 30000) => {
    // Do not dump and waitFor at the same time — that is "multiple interactions"
    // and wedges UiAutomation. setRoot has already swapped the tree; match Home
    // the same way iOS does, then dump once.
    dumpBroken = false;
    cachedXml = '';
    cachedAt = 0;
    try {
        await device.disableSynchronization();
    } catch (e) {
        // already off
    }
    await sleep(2500);
    await waitUntilAndroidTestId('home-tab-empty-view', timeoutMs);
    await captureAndroidTabBar();
};

const captureAndroidTabBar = async () => {
    if (lastTabXml && pickTabNode(lastTabXml, 'tab-Settings')) {
        return lastTabXml;
    }
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
        cachedXml = '';
        cachedAt = 0;
        const xml = await androidDumpXml();
        if (xmlHasAppTabs(xml)) {
            return xml;
        }
        await sleep(800);
    }
    return lastTabXml || '';
};

const waitUntilAndroidEnabled = async (testId, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    let lastXml = '';
    while (Date.now() < deadline) {
        lastXml = await androidDumpXml();
        const pick = pickNodeForTestId(lastXml, testId);
        if (pick && pick.enabled) {
            return;
        }
        await sleep(800);
    }
    throw new Error(`android ${testId} not enabled (${dumpSummary(lastXml)})`);
};

const clearAndroidBlockingDialogs = async () => {
    for (let i = 0; i < 5; i += 1) {
        cachedXml = '';
        cachedAt = 0;
        const xml = await androidDumpXml();
        if (!(await dismissAndroidWipeDialog(xml))) {
            return;
        }
        await sleep(500);
    }
};

module.exports = {
    androidSettleSummary,
    clickByTestId,
    tapByTestIdIfPresent,
    waitUntilAndroidTestId,
    waitUntilAndroidEnabled,
    waitUntilAndroidRnReady,
    unlockAndroidPasscodeIfPresent,
    unlockAndroidPasscodeWhenItShows,
    enterAndroidPasscode,
    clearAndroidPasscodePad,
    androidReadTextByTestId,
    androidLayoutByTestId,
    androidHasTestId,
    androidSwipeTestId,
    androidAccessibilityDumpXml,
    androidKeyThenDump,
    androidLongPressTestId,
    enterAndroidMnemonicWords,
    androidTypeText,
    androidClearFocusedField,
    androidPasteText,
    androidBlurIme,
    androidDismissImeIfShown,
    clickAndroidTextIncludes,
    isAdbTimeout,
    androidDumpIncludes,
    waitUntilAndroidText,
    clickAndroidLabel,
    disableAndroidStylusHandwriting,
    restoreAndroidAnimationScale,
    adbTapChangelogClose,
    androidClearBlockingUi,
    captureAndroidTabBar,
    waitForAndroidDefaultRoot,
    isAndroidDumpBroken: () => dumpBroken,
    androidDumpXml,
    resetAndroidDumpState,
    hideAndroidKeyboard,
    closeAndroidKeyboardOver,
    waitForAndroidIme,
    clickAndroidAccountRow,
    androidReadSecretRow,
    enterAndroidSecretNumbers,
    dismissAndroidWipeDialog,
    dismissAndroidImportedSecretAlert,
    clearAndroidBlockingDialogs,
};
