/* eslint-disable no-await-in-loop */
// Settings > Open Source Licenses (issue 645): the long list.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Then, Given } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { androidHasTestId, androidReadTextByTestId, clickByTestId } = require('../helpers/tapById');

const LIST = 'oss-licenses-list';
const LAST = 'oss-license-row-last';

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const adb = (...args) => execFileSync('adb', ['-s', androidSerial(), ...args], { encoding: 'utf8', timeout: 15000 });

// `wm size` gives "Physical size: 1080x2400" and, when the size was changed, a second line "Override size:":
// the last line is the size that the screen has now.
const androidScreen = () => {
    const sizes = [...adb('shell', 'wm', 'size').matchAll(/(\d+)x(\d+)/g)];
    assert.ok(sizes.length > 0, 'adb gave no screen size');
    const last = sizes[sizes.length - 1];
    return { width: Number(last[1]), height: Number(last[2]) };
};

// A fast swipe in the middle of the screen: the list goes on by itself for many rows.
const androidFling = (direction = 'up') => {
    const { width, height } = androidScreen();
    const x = Math.round(width / 2);
    const low = Math.round(height * 0.72);
    const high = Math.round(height * 0.28);
    const [from, to] = direction === 'up' ? [low, high] : [high, low];
    adb('shell', 'input', 'swipe', String(x), String(from), String(x), String(to), '70');
};

// The text of an element with a test id, '' when it is not there.
const textOf = async (testId) => {
    if (isAndroid()) {
        try {
            return String((await androidReadTextByTestId(testId)) || '');
        } catch (e) {
            return '';
        }
    }
    try {
        const attributes = await element(by.id(testId)).getAttributes();
        return String(attributes.text || attributes.label || '');
    } catch (e) {
        return '';
    }
};

const waitForText = async (testId, timeoutMs) => {
    const end = Date.now() + timeoutMs;
    let text = await textOf(testId);
    while (!text && Date.now() < end) {
        await sleep(500);
        text = await textOf(testId);
    }
    return text;
};

// The row of the licences is the last row of Settings: on a small phone it is below the screen.
Then('I scroll the settings to their end', async () => {
    if (isAndroid()) {
        androidFling('up');
        await sleep(800);
        return;
    }
    await element(by.id('settings-scroll')).scrollTo('bottom');
});

// The next feature must find Settings at its start again.
Then('I scroll the settings back to the start', async () => {
    if (isAndroid()) {
        androidFling('down');
        await sleep(800);
        return;
    }
    await element(by.id('settings-scroll')).scrollTo('top');
});

// An open entry shows its licence text: the paragraph with this number has these words. The head of the entry
// (its copyright lines) is not enough, a text that did not come from the data file would pass.
Given(
    'paragraph {int} of the first entry of the Open Source Licenses list should be {string}',
    { timeout: 60 * 1000 },
    async (position, words) => {
        const text = await waitForText(`oss-license-paragraph-0-${position}`, 15000);
        assert.equal(text.trim(), words);
    },
);

// The first paragraph of the first entry, as the data file of the app has it (issue 678: the step follows the data,
// it does not name a package). The screen joins the fixed line ends of a plain paragraph and can cut a very long
// one into rows: the words of the row on screen are the first words of that paragraph.
Then(
    'paragraph 0 of the first entry of the Open Source Licenses list should be the start of its licence text',
    { timeout: 60 * 1000 },
    async () => {
        const data = JSON.parse(
            fs.readFileSync(
                path.join(__dirname, '..', '..', 'src/screens/Settings/OpenSourceLicenses/licenses.json'),
                'utf8',
            ),
        );
        const platform = device.getPlatform();
        const first = data.components.find((component) => component.p === 'both' || component.p === platform);
        const words = (text) => text.split(/\s+/).filter(Boolean).join(' ');
        const expected = words(data.chunks[data.texts[first.t[0]][0]]);
        const shown = words(await waitForText('oss-license-paragraph-0-0', 15000));
        assert.ok(shown.length > 0, 'the first paragraph is empty');
        assert.ok(
            expected.startsWith(shown),
            `paragraph 0 of ${first.n} is "${shown}", the data file has "${expected}"`,
        );
    },
);

// A second tap on the same row inside half a second is not taken by the app (the row keeps double taps out),
// so the step waits, taps, and then waits until the text is gone.
Then('I close the first entry of the Open Source Licenses list', { timeout: 60 * 1000 }, async () => {
    await sleep(800);
    if (isAndroid()) {
        await clickByTestId('oss-license-row-0');
        for (let i = 0; i < 20 && (await androidHasTestId('oss-license-text-0')); i += 1) {
            await sleep(500);
        }
        assert.equal(await androidHasTestId('oss-license-text-0'), false, 'the first entry is still open');
        return;
    }
    await element(by.id('oss-license-row-0')).tap();
    await waitFor(element(by.id('oss-license-text-0')))
        .not.toExist()
        .withTimeout(10000);
});

// The list is virtual: its rows are made while it scrolls, so the end of the list moves away some times before
// the last entry is there.
Then('I scroll the Open Source Licenses list to its last entry', { timeout: 15 * 60 * 1000 }, async () => {
    if (isAndroid()) {
        for (let i = 0; i < 400; i += 1) {
            if (i % 4 === 0 && (await androidHasTestId(LAST))) {
                return;
            }
            androidFling();
            await sleep(350);
        }
        assert.equal(await androidHasTestId(LAST), true, 'the last entry of the list did not come on screen');
        return;
    }
    for (let i = 0; i < 80; i += 1) {
        await element(by.id(LIST)).scrollTo('bottom');
        try {
            await waitFor(element(by.id(LAST)))
                .toBeVisible()
                .withTimeout(700);
            return;
        } catch (e) {
            // more rows were made below: scroll again
        }
    }
    throw new Error('the last entry of the list did not come on screen');
});

// The licence text opens under the entry: when the entry is at the lower edge, the text is below the screen.
// The first paragraph of the text must be there with words in it. The list goes up in small steps: a fast swipe
// would take the first paragraph off the screen again.
Then(
    'the last entry of the Open Source Licenses list should show its licence text',
    { timeout: 2 * 60 * 1000 },
    async () => {
        const paragraph = 'oss-license-paragraph-last-0';
        let text = await waitForText(paragraph, 3000);
        for (let i = 0; i < 8 && text.trim().length < 8; i += 1) {
            if (isAndroid()) {
                const { width, height } = androidScreen();
                const x = String(Math.round(width / 2));
                adb(
                    'shell',
                    'input',
                    'swipe',
                    x,
                    String(Math.round(height * 0.6)),
                    x,
                    String(Math.round(height * 0.45)),
                    '600',
                );
            } else {
                try {
                    await element(by.id(LIST)).scroll(150, 'down');
                } catch (e) {
                    // the list is at its end
                }
            }
            await sleep(900);
            text = await textOf(paragraph);
        }
        assert.ok(text.trim().length >= 8, `the licence text of the last entry did not show (got "${text}")`);
    },
);
