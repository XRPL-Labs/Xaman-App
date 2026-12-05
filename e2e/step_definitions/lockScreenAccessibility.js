// While the app is locked, the lock screen is the only content that takes input and that assistive
// technology gets (screen readers, switch control, a keyboard): the keypad is there, what is under the
// lock screen is not. After the unlock, what was under it is back.
const assert = require('assert');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { appWindowCount } = require('../helpers/androidAlert');
const {
    androidAccessibilityDumpXml,
    androidKeyThenDump,
    clearAndroidPasscodePad,
} = require('../helpers/tapById');

// of the lock screen
const KEYPAD = ['1-key', '5-key', '0-key'];
// of the main screen: the Home tab screen and the tab bar
const MAIN = ['home-tab-view', 'network-switch-button', 'account-switch-button', 'tab, 1 out of 5', 'tab, 5 out of 5'];
const MAIN_IPHONE = ['home-tab-view', 'network-switch-button', 'tab-Home', 'tab-Settings'];
// containers of the system and of the activity: they hold no content of the app
const SYSTEM_ID = /^(android:id\/(content|navigationBarBackground|statusBarBackground)|[\w.]+:id\/action_bar_root)$/;

// Android key codes
const KEY = {
    tab: 61, up: 19, down: 20, left: 21, right: 22, center: 23, enter: 66, space: 62, escape: 111, back: 4,
};

const exists = async (testId) => {
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(1500);
        return true;
    } catch (e) {
        return false;
    }
};

// a node with one of these takes input
const ACTS = ['clickable', 'long-clickable', 'focusable', 'scrollable'];

const attribute = (tag, name) => (tag.match(new RegExp(` ${name}="([^"]*)"`)) || [])[1] || '';

// The nodes of a UI dump, each with its parent.
const nodesOf = (xml) => {
    const nodes = [];
    const open = [];
    (xml.match(/<node [^>]*>|<\/node>/g) || []).forEach((tag) => {
        if (tag === '</node>') {
            open.pop();
            return;
        }
        const node = {
            app: attribute(tag, 'package'),
            id: attribute(tag, 'resource-id'),
            text: attribute(tag, 'text'),
            description: attribute(tag, 'content-desc'),
            acts: ACTS.some((name) => attribute(tag, name) === 'true'),
            selected: attribute(tag, 'selected') === 'true',
            focused: attribute(tag, 'focused') === 'true',
            parent: open[open.length - 1],
        };
        nodes.push(node);
        if (!tag.endsWith('/>')) open.push(node);
    });
    return nodes;
};

const isIn = (node, container) => {
    for (let at = node; at; at = at.parent) {
        if (at === container) return true;
    }
    return false;
};

const label = (node) => node.id || node.description || node.text || '(a node that takes input)';

// What a dump of the locked app holds that is not of the lock screen: a node of the app with a test ID, a
// text or a description, or one that takes input, outside the lock overlay. The containers over the lock
// overlay and those of the system hold nothing of the app. (A dump can also hold the windows of the
// system, the status bar for one: they are not of the app.)
const outsideLockScreen = (xml) => {
    const nodes = nodesOf(xml);
    const lock = nodes.find((node) => node.id === 'lock-overlay');
    assert(lock, 'the lock screen is not in the accessibility tree');
    return nodes
        .filter((node) => node.app === lock.app && !isIn(node, lock) && !isIn(lock, node))
        .filter((node) => node.text || node.description || node.acts || (node.id && !SYSTEM_ID.test(node.id)))
        .map(label);
};

// The node with the key focus is of the lock screen, or no node has it.
const focusOutsideLockScreen = (xml) => {
    const nodes = nodesOf(xml);
    const lock = nodes.find((node) => node.id === 'lock-overlay');
    assert(lock, 'the lock screen is not in the accessibility tree');
    return nodes.filter((node) => node.app === lock.app && node.focused && !isIn(node, lock)).map(label);
};

const androidDumps = async () => {
    // the dump with every view (automation tools, a service that asks for all views), then the dump that
    // a screen reader gets
    const all = await androidKeyThenDump();
    const forReaders = await androidAccessibilityDumpXml();
    return [['every view', all], ['for screen readers', forReaders]];
};

Given('the lock screen is the only content for assistive technology', async () => {
    if (device.getPlatform() === 'android') {
        for (const [name, xml] of await androidDumps()) {
            const keys = KEYPAD.filter((id) => xml.indexOf(id) !== -1);
            assert.deepStrictEqual(keys, KEYPAD, `the keypad of the lock screen is not in the tree (${name})`);
            assert.deepStrictEqual(outsideLockScreen(xml), [],
                `the tree holds content from outside the lock screen (${name})`);
        }
        return;
    }
    if (!process.env.E2E_IOS_DEVICE) {
        // Detox on a simulator reads the views of the app, not its accessibility tree: nothing to read here.
        // The driver of a physical iPhone (WebDriverAgent) reads that tree: the check is done there.
        return;
    }
    for (const id of KEYPAD) {
        assert(await exists(id), `${id} of the lock screen is not in the accessibility tree`);
    }
    const under = [];
    for (const id of MAIN_IPHONE) {
        if (await exists(id)) under.push(id);
    }
    assert.deepStrictEqual(under, [], 'the accessibility tree holds content from under the lock screen');
});

// Before the lock (the control: the same looks find the content) and after the unlock (all is back).
const contentIsThere = async (ids, iphoneIds) => {
    if (device.getPlatform() === 'android') {
        for (const [name, xml] of await androidDumps()) {
            const found = ids.filter((id) => xml.indexOf(id) !== -1);
            assert.deepStrictEqual(found, ids, `content is not in the accessibility tree (${name})`);
            assert.strictEqual(xml.indexOf('lock-overlay'), -1, `the lock screen is still in the tree (${name})`);
        }
        return;
    }
    if (!process.env.E2E_IOS_DEVICE) return;
    for (const id of iphoneIds) {
        assert(await exists(id), `${id} is not in the accessibility tree`);
    }
};

Given(/^the main screen is content for assistive technology(?: again)?$/, async () => {
    await contentIsThere(MAIN, MAIN_IPHONE);
});

// 'a|b': one of these test IDs (a screen that has more than one form).
Given(/^'([^']+)' is content for assistive technology(?: again)?$/, async (testIds) => {
    const ids = testIds.split('|');
    if (ids.length === 1) {
        await contentIsThere(ids, ids);
        return;
    }
    if (device.getPlatform() === 'android') {
        for (const [name, xml] of await androidDumps()) {
            const found = ids.some((id) => xml.indexOf(id) !== -1);
            assert(found, `none of ${testIds} is in the accessibility tree (${name})`);
            assert.strictEqual(xml.indexOf('lock-overlay'), -1, `the lock screen is still in the tree (${name})`);
        }
        return;
    }
    if (!process.env.E2E_IOS_DEVICE) return;
    for (const id of ids) {
        if (await exists(id)) return;
    }
    assert.fail(`none of ${testIds} is in the accessibility tree`);
});

// The state of the screen that the lock screen will cover: the parts of the app that are on the screen (the
// test IDs of screens, modals, overlays and tab views) and what is selected (the tab, a category). Views that
// are not visible are in no dump, so a key that got under the lock screen shows only here: after the unlock
// the state must be the one from before the lock (nothing opened, nothing closed, the same selection).
const PART = /(-screen|-modal|-overlay|-tab-view|-view)$/;
let stateBeforeLock = null;

const screenState = (xml) => {
    const nodes = nodesOf(xml).filter((node) => node.app && !/^com\.android\.systemui$/.test(node.app));
    const parts = [...new Set(nodes.map((node) => node.id).filter((id) => id && PART.test(id)))].sort();
    const selected = [...new Set(nodes.filter((node) => node.selected).map(label))].sort();
    return { parts, selected };
};

Then('I note the screen before the lock', async () => {
    if (device.getPlatform() !== 'android') return;
    stateBeforeLock = screenState(await androidKeyThenDump());
    assert(stateBeforeLock.parts.length > 0, 'the dump before the lock holds no part of the app');
});

Given('the screen is as it was before the lock', async () => {
    if (device.getPlatform() !== 'android') return;
    assert(stateBeforeLock, 'no screen state was noted before the lock');
    const now = screenState(await androidKeyThenDump());
    assert.deepStrictEqual(now, stateBeforeLock, 'the screen under the lock screen changed while the app was locked');
    stateBeforeLock = null;
});

// A keyboard (USB, Bluetooth), a D-pad: before the lock, put the key focus on content of the main screen.
Then('I move the keyboard focus to {string}', { timeout: 240000 }, async (testId) => {
    if (device.getPlatform() !== 'android') return;
    const seen = [];
    for (let i = 0; i < 16; i += 1) {
        const focused = nodesOf(await androidKeyThenDump(KEY.tab)).find((node) => node.focused);
        if (focused && focused.id === testId) return;
        seen.push(focused ? label(focused) : '(none)');
    }
    assert.fail(`the keyboard focus did not reach ${testId}; it was on: ${seen.join(', ')}`);
});

// While locked: the key focus is not under the lock screen (also when it was there before the lock came),
// the keys that move the focus keep it on the lock screen, and the keys that act (Enter, Space, the
// centre of a D-pad, Escape, Back) leave the lock screen up. What they did under it shows after the
// unlock: the step "... is content for assistive technology again" then finds the same screen.
Given('the keyboard reaches only the lock screen', { timeout: 300000 }, async () => {
    if (device.getPlatform() !== 'android') {
        // iOS: the views of the app take no keyboard focus; a physical iPhone is checked by hand
        // (Full Keyboard Access, Switch Control)
        return;
    }
    assert.deepStrictEqual(focusOutsideLockScreen(await androidKeyThenDump()), [],
        'the key focus is on content that is not of the lock screen');
    const moves = [KEY.tab, KEY.tab, KEY.tab, KEY.down, KEY.down, KEY.right, KEY.up, KEY.left, KEY.tab, KEY.tab];
    const wrong = [];
    for (const key of moves) {
        focusOutsideLockScreen(await androidKeyThenDump(key)).forEach((name) => wrong.push(`key ${key}: ${name}`));
    }
    assert.deepStrictEqual(wrong, [], 'a key moved the focus to content that is not of the lock screen');
    for (const key of [KEY.enter, KEY.space, KEY.center, KEY.escape, KEY.back]) {
        const xml = await androidKeyThenDump(key);
        assert.notStrictEqual(xml.indexOf('lock-overlay'), -1, `the lock screen is gone after key ${key}`);
        assert.deepStrictEqual(outsideLockScreen(xml), [], `content from outside the lock screen after key ${key}`);
    }
    // a key that acts can type a digit on the keypad: start the passcode again
    await clearAndroidPasscodePad();
});

// After the unlock a keyboard reaches the content again.
Given('the keyboard reaches the main screen again', { timeout: 180000 }, async () => {
    if (device.getPlatform() !== 'android') return;
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
        const focused = nodesOf(await androidKeyThenDump(KEY.tab)).find((node) => node.focused);
        if (focused && (focused.id || focused.description)) return;
        seen.push(focused ? label(focused) : '(none)');
    }
    assert.fail(`the keyboard focus did not reach the main screen after the unlock: ${seen.join(', ')}`);
});

// A dialog of the system (an alert, a prompt, an action sheet) is a window of its own, over every screen of
// the app. Android: the app has more than one window. iOS: an alert controller is on the screen.
const systemDialogIsUp = async () => {
    if (device.getPlatform() === 'android') {
        return appWindowCount(device.id) >= 2;
    }
    try {
        await waitFor(element(by.type('_UIAlertControllerActionView')).atIndex(0)).toExist().withTimeout(500);
        return true;
    } catch (e) {
        return false;
    }
};

const waitForSystemDialog = async (wanted, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    do {
        if ((await systemDialogIsUp()) === wanted) return true;
        await new Promise((resolve) => { setTimeout(resolve, 300); });
    } while (Date.now() < deadline);
    return false;
};

Given('a system dialog of the app is on the screen', async () => {
    assert(await waitForSystemDialog(true, 10000), 'no system dialog of the app is on the screen');
});

Given('no system dialog of the app is on the screen', async () => {
    assert(await waitForSystemDialog(false, 10000), 'a system dialog of the app is on the screen');
});

// For some time: a dialog that waits for the unlock must not come while the app is locked.
Given('no system dialog of the app comes in {int} sec', { timeout: 120 * 1000 }, async (seconds) => {
    const deadline = Date.now() + seconds * 1000;
    do {
        assert(!(await systemDialogIsUp()), 'a system dialog of the app came on the screen');
        await new Promise((resolve) => { setTimeout(resolve, 300); });
    } while (Date.now() < deadline);
});
