const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { androidSerial } = require('../helpers/androidSerial');
const { element, by, waitFor, device } = require('detox');
const { getCurrentTestPasscode } = require('../helpers/testCredentials');

const {
    activateAccount,
    generateTestnetAccount,
    generateFreshTestnetAccount,
    generateSecretNumbers,
    generateFamilySeed,
    generateMnemonic,
    deriveMnemonicAddress,
    deriveFamilySeedAddress,
    SAMPLE_24_WORD_MNEMONIC,
    SAMPLE_FAMILY_SEED_ED_XAHAU,
    SAMPLE_FAMILY_SEED_ED_ADDRESS,
    SAMPLE_FAMILY_SEED_SECP_ADDRESS,
} = require('../helpers/fixtures');
const { dismissKeyboard } = require('../helpers/keyboard');
const { waitForAndroidAlertText, tapAndroidAlertButton } = require('../helpers/androidAlert');
const {
    clickByTestId,
    waitUntilAndroidTestId,
    androidReadTextByTestId,
    androidHasTestId,
    clickAndroidAccountRow,
    androidReadSecretRow,
    enterAndroidSecretNumbers,
    androidTypeText,
    enterAndroidMnemonicWords,
    androidDismissImeIfShown,
    isAdbTimeout,
    androidDumpIncludes,
    clickAndroidLabel,
    clickAndroidTextIncludes,
    dismissAndroidImportedSecretAlert,
    unlockAndroidPasscodeIfPresent,
    hideAndroidKeyboard,
} = require('../helpers/tapById');
const { focusAndroidTextField, typeAndroidTextVerified } = require('../helpers/androidTextEntry');

Then('I write down secret numbers', { timeout: 10 * 60 * 1000 }, async () => {
    this.numbers = [...Array(8)].map(() => Array(6));
    for (let r = 0; r < 8; r++) {
        if (device.getPlatform() === 'android') {
            this.numbers[r] = await androidReadSecretRow(r);
            if (r < 7) {
                await clickByTestId('next-button');
                try {
                    await waitUntilAndroidTestId(`${r + 1}.0`, 8000);
                } catch (e) {
                    await clickByTestId('next-button');
                    await waitUntilAndroidTestId(`${r + 1}.0`, 10000);
                }
            }
        } else if (process.env.E2E_IOS_DEVICE) {
            // A physical iPhone gives what VoiceOver gets: one element for the row, with the six
            // numbers as its value ("6 3 0 4 8 3").
            const row = element(
                by.iosPredicate(`label == "Secret numbers of row ${'ABCDEFGH'[r]}" AND value MATCHES ".*[0-9].*"`),
            );
            await waitFor(row).toExist().withTimeout(15000);
            const digits = (await row.getAttributes()).value.replace(/\D/g, '').split('');
            if (digits.length !== 6) {
                throw new Error(`secret numbers of row ${'ABCDEFGH'[r]}: expected 6 numbers, got "${digits.join(' ')}"`);
            }
            this.numbers[r] = digits;
            if (r < 7) {
                await element(by.id('next-button')).tap();
            }
        } else {
            for (let c = 0; c < 6; c++) {
                const attributes = await element(by.id(`${r}.${c}`)).getAttributes();
                this.numbers[r][c] = attributes.text;
            }
            if (r < 7) {
                await element(by.id('next-button')).tap();
            }
        }
    }
});

Then('I generate new secret number', async () => {
    this.numbers = generateSecretNumbers();
});

Then('I enter my secret number', { timeout: 5 * 60 * 1000 }, async () => {
    if (device.getPlatform() === 'android') {
        await enterAndroidSecretNumbers(this.numbers);
        return;
    }
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 6; c++) {
            await element(by.id(`${this.numbers[r][c]}-key`)).tap();
        }
    }
});

Then('I read my account address', async () => {
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('account-address-text', 15000);
        this.address = await androidReadTextByTestId('account-address-text');
        return;
    }
    const attributes = await element(by.id('account-address-text')).getAttributes();
    this.address = attributes.text;
});

Given('I should see same account address', async () => {
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('account-address-text', 15000);
        const text = await androidReadTextByTestId('account-address-text');
        assert.equal(this.address, text);
        return;
    }
    const attributes = await element(by.id('account-address-text')).getAttributes();
    assert.equal(this.address, attributes.text);
});

// The faucet retries with backoff when it rate-limits, which can take minutes.
Then('I activate the account', { timeout: 5 * 60 * 1000 }, async () => {
    await activateAccount(this.address);
});

Then('I generate testnet account', { timeout: 5 * 60 * 1000 }, async () => {
    const testnetAccount = await generateFreshTestnetAccount();

    this.address = testnetAccount.address;
    this.seed = testnetAccount.secret;
    if (!this.address || this.address[0] !== 'r') {
        throw new Error(`testnet address expected r... got ${this.address}`);
    }
});

Then('I enter the address in the input', async () => {
    if (device.getPlatform() === 'android') {
        const serial = androidSerial();
        const want = String(this.address || '');
        await waitUntilAndroidTestId('address-input', 10000);
        await clickByTestId('address-input');
        await new Promise((resolve) => { setTimeout(resolve, 400); });
        androidTypeText(want);
        await new Promise((resolve) => { setTimeout(resolve, 500); });
        const readField = async () => {
            const raw = String((await androidReadTextByTestId('address-input')) || '');
            if (raw.indexOf('Please enter') !== -1) {
                return '';
            }
            return raw.replace(/\s/g, '');
        };
        let got = await readField();
        // IME often swallows the leading `r` (`rZZx…` → `ZZx…`), which leaves Next disabled.
        if (got !== want && got.indexOf(want) === -1) {
            if (want.endsWith(got) && got.length > 0) {
                execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '122'], { timeout: 3000 });
                androidTypeText(want.slice(0, want.length - got.length));
            } else {
                execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '123'], { timeout: 3000 });
                const n = Math.max(40, got.length + 8);
                for (let i = 0; i < n; i += 1) {
                    execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '67'], { timeout: 2000 });
                }
                androidTypeText(want);
            }
            await new Promise((resolve) => { setTimeout(resolve, 400); });
            got = await readField();
        }
        if (got !== want && got.indexOf(want) === -1) {
            throw new Error(`address-input got ${JSON.stringify(got)} want ${want}`);
        }
        // BACK while focused can immediately reopen IME; ESC blurs. Wait until the keyboard is gone:
        // a Next tap while it was still animating out was lost.
        // (1000 ms: also a keyboard that comes back after the keystrokes)
        await hideAndroidKeyboard(1000);
        return;
    }
    const input = element(by.id('address-input'));
    await input.replaceText(this.address);
    try {
        await input.tapReturnKey();
    } catch (e) {
        await dismissKeyboard();
    }
});

Then('I generate new family seed', async () => {
    this.seed = generateFamilySeed();
});

Then('I enter my seed in the input', async () => {
    if (!this.seed) {
        const acc = await generateTestnetAccount();
        this.address = acc.address;
        this.seed = acc.secret;
    }
    if (device.getPlatform() === 'android') {
        const serial = androidSerial();
        const want = String(this.seed || '');
        const sleepMs = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
        const clearField = () => {
            execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '123'], { timeout: 3000 });
            const n = Math.max(40, want.length + 8);
            for (let i = 0; i < n; i += 1) {
                execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '67'], { timeout: 2000 });
            }
        };
        const seedLooksValid = async () =>
            (await androidDumpIncludes('secp256k1')) ||
            (await androidDumpIncludes('ed25519')) ||
            (await androidDumpIncludes('Keypair curve')) ||
            androidDumpIncludes('Keypair type');
        const readVisibleSeed = async () => {
            const raw = String((await androidReadTextByTestId('seed-input')) || '');
            if (!raw || /please|provide|family seed|secret/i.test(raw) || /^[•·.●]+$/.test(raw)) {
                return '';
            }
            return raw.replace(/\s/g, '');
        };

        await waitUntilAndroidTestId('seed-input', 10000);
        await clickByTestId('seed-input');
        await sleepMs(400);
        try {
            androidTypeText(want);
        } catch (e) {
            if (!isAdbTimeout(e)) {
                throw e;
            }
        }
        await sleepMs(400);
        // Timeout often happens after the seed is already in the field
        // (secp256k1 picker is up). Recover: dump, blur IME, do not Next here.
        if (await seedLooksValid()) {
            // Do not send Escape. The curve prompt opens while this step is
            // still checking the field, and Escape dismisses that dialog.
            return;
        }

        // IME often capitalizes/swallows the leading `s`, so Next alerts Invalid Family Seed.
        if (!(await seedLooksValid())) {
            await clickAndroidLabel('Show secret');
            await sleepMs(300);
            await clickByTestId('seed-input');
            await sleepMs(200);
            const got = await readVisibleSeed();
            try {
                if (want.endsWith(got) && got.length > 0 && got !== want) {
                    execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '122'], { timeout: 3000 });
                    androidTypeText(want.slice(0, want.length - got.length));
                } else {
                    clearField();
                    androidTypeText(want);
                }
            } catch (e) {
                if (!isAdbTimeout(e)) {
                    throw e;
                }
            }
            await sleepMs(400);
        }

        if (!(await seedLooksValid()) && !/^sed/i.test(want)) {
            await clickByTestId('seed-input');
            await sleepMs(200);
            clearField();
            try {
                androidTypeText(want);
            } catch (e) {
                if (!isAdbTimeout(e)) {
                    throw e;
                }
            }
            await sleepMs(400);
        }

        if (!(await seedLooksValid()) && !/^sed/i.test(want)) {
            throw new Error('seed-input did not produce a valid family seed (keypair picker hidden)');
        }
        return;
    }
    const input = element(by.id('seed-input'));
    await input.replaceText(this.seed);
    try {
        await input.tapReturnKey();
    } catch (e) {
        await dismissKeyboard();
    }
});

Then('I generate new mnemonic', async () => {
    // 24 rows do not fit the 1080x2400 AVD. 12 words is a valid BIP39
    // strength-128 mnemonic and stays on screen.
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('12-words-button', 10000);
        await clickByTestId('12-words-button');
        this.mnemonic = generateMnemonic(128);
        return;
    }
    this.mnemonic = generateMnemonic();
});

Then('I generate new mnemonic with ed25519', async () => {
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('12-words-button', 10000);
        await clickByTestId('12-words-button');
        this.mnemonic = generateMnemonic(128, 'ed25519');
        return;
    }
    this.mnemonic = generateMnemonic(256, 'ed25519');
});

const sleepMs = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const tapTestId = async (id, timeout = 10000) => {
    const btn = element(by.id(id));
    try {
        await waitFor(btn).toBeVisible().withTimeout(timeout);
    } catch (e) {
        await waitFor(btn).toExist().withTimeout(timeout);
    }
    await sleepMs(250);
    try {
        await btn.tap();
    } catch (e) {
        await btn.tap({ x: 8, y: 8 });
    }
};

const tapUntilScreen = async (buttonId, screenId, timeout = 15000) => {
    const deadline = Date.now() + timeout;
    let lastErr;
    while (Date.now() < deadline) {
        try {
            await waitFor(element(by.id(screenId)))
                .toExist()
                .withTimeout(800);
            await sleepMs(300);
            return;
        } catch (e) {
            lastErr = e;
        }
        try {
            await tapTestId(buttonId, 4000);
        } catch (tapErr) {
            lastErr = tapErr;
        }
        await sleepMs(400);
    }
    throw lastErr || new Error(`screen ${screenId} did not appear after tapping ${buttonId}`);
};

const tryTapAlertLabel = async (label) => {
    const alertBtn = element(by.label(label).and(by.type('_UIAlertControllerActionView')));
    try {
        await waitFor(alertBtn).toExist().withTimeout(200);
        await alertBtn.tap();
        return true;
    } catch (e) {
        return false;
    }
};

const androidImportedSecretAlert = async () =>
    (await androidDumpIncludes('account secret that you have entered')) ||
    (await androidDumpIncludes('already been imported')) ||
    androidDumpIncludes('account already exists');

const dismissImportedSecretAlert = async () => {
    if (await dismissAndroidImportedSecretAlert()) {
        return true;
    }
    if (device.getPlatform() === 'android' && (await androidImportedSecretAlert())) {
        await tapAndroidAlertButton('OK', device.id);
        return true;
    }
    return false;
};

const leaveAccountImportIfOpen = async () => {
    await dismissKeyboard();

    // Only treat tab-hosting screens as done. accounts-list and add-account hide
    // the tab bar, so later scenarios cannot tap tab-Settings from there.
    const doneIds = [
        'network-switch-button',
        'home-tab-view',
        'home-tab-empty-view',
        'settings-tab-screen',
    ];
    const alertLabels = ['Go back', 'Cancel', 'OK', 'No'];

    if (device.getPlatform() === 'android') {
        try {
            await device.disableSynchronization();
        } catch (e) {
            // already off
        }
        // The already-imported Error is a native dialog. Matching its buttons
        // through Detox never returns, so the step used to sit until timeout
        // and leave the dialog on screen.
        let hardwareBacks = 0;
        for (let i = 0; i < 20; i += 1) {
            if (await androidHasTestId('onboarding-screen')) {
                return;
            }
            if (await dismissImportedSecretAlert()) {
                await sleepMs(400);
                continue;
            }
            if (await androidDumpIncludes('go back')) {
                if (await clickAndroidLabel('GO BACK')) {
                    await sleepMs(400);
                    continue;
                }
            }
            if (await unlockAndroidPasscodeIfPresent()) {
                await sleepMs(300);
                continue;
            }
            let done = false;
            for (let d = 0; d < doneIds.length; d += 1) {
                if (await androidHasTestId(doneIds[d])) {
                    done = true;
                    break;
                }
            }
            if (done) {
                return;
            }
            if (await androidHasTestId('back-button')) {
                await clickByTestId('back-button');
                await sleepMs(400);
                continue;
            }
            // Explain Activation comments out its footer back, and the import
            // header back exists only on the access-level step. Hardware Back
            // pops that modal. account-import-view stays mounted under other
            // screens, so it must not be the signal for this.
            if (hardwareBacks < 2 && (await androidHasTestId('account-import-explain-activation-view'))) {
                hardwareBacks += 1;
                const serial = androidSerial();
                try {
                    execFileSync('adb', ['-s', serial, 'shell', 'input', 'keyevent', '4'], { timeout: 4000 });
                } catch (backErr) {
                    // activity already gone
                }
                await sleepMs(500);
                continue;
            }
            try {
                await clickByTestId('tab-Home');
            } catch (homeErr) {
                // not on a tab host yet
            }
            await sleepMs(300);
        }
        throw new Error('still inside account import after leave attempts');
    }

    try {
        await waitFor(element(by.id('lock-overlay')))
            .toExist()
            .withTimeout(400);
        const pin = getCurrentTestPasscode();
        for (let i = 0; i < pin.length; i += 1) {
            await element(by.id(`${pin[i]}-key`)).tap();
        }
        await waitFor(element(by.id('lock-overlay')))
            .not.toExist()
            .withTimeout(10000);
    } catch (lockErr) {
        // already unlocked
    }

    // eslint-disable-next-line no-labels
    leaveLoop: for (let i = 0; i < 20; i += 1) {
        for (let d = 0; d < doneIds.length; d += 1) {
            try {
                await waitFor(element(by.id(doneIds[d])))
                    .toBeVisible()
                    .withTimeout(350);
                return;
            } catch (e) {
                // not on this screen
            }
        }

        try {
            await waitFor(element(by.id('picker-modal')))
                .toExist()
                .withTimeout(250);
            try {
                await element(by.id('back-button')).tap();
            } catch (backErr) {
                await element(by.id('picker-modal')).tap({ x: 24, y: 56 });
            }
            await sleepMs(250);
            continue;
        } catch (pickerErr) {
            // not on picker
        }

        for (let a = 0; a < alertLabels.length; a += 1) {
            if (await tryTapAlertLabel(alertLabels[a])) {
                await sleepMs(250);
                // eslint-disable-next-line no-labels
                continue leaveLoop;
            }
        }

        try {
            await element(by.id('back-button')).tap();
            await sleepMs(250);
            continue;
        } catch (backErr) {
            // no footer/header back
        }

        try {
            await waitFor(element(by.id('account-add-screen')))
                .toExist()
                .withTimeout(250);
            await element(by.id('account-add-screen')).tap({ x: 24, y: 80 });
            await sleepMs(250);
            continue;
        } catch (addErr) {
            // not on add-account
        }

        try {
            await element(by.id('tab-Home')).tap();
        } catch (homeErr) {
            // keep trying
        }
    }

    throw new Error('still inside account import after leave attempts');
};

Then('I leave account import if open', leaveAccountImportIfOpen);

// Home shows Send only when the selected account is signable and has a
// balance (AccountRepository.getSpendableAccounts). Feature 09 leaves the
// unactivated secp import selected, so Send is hidden until an earlier
// funded account is selected.
const SPENDABLE_ACCOUNT_LABELS = [
    'G-Passcode-1',
    'G-Passphrase-2',
    'I-SN-Passcode',
    'I-FS-Passcode',
    'I-MN-Passcode',
    'I-MN-Secp',
    'I-MN-Ed',
    'I-MN-Ed-Auto',
    'I-FS-Passphrase',
];

// An incomplete r-string is not a local address (tryNormalizeDestination
// returns null). handle-lookup then runs. The directory may return a match
// or nothing; either way the list must leave the spinner and show Search results.
Then('I should see the recipient search settle', { timeout: 40 * 1000 }, async () => {
    const settled = async () => {
        if (device.getPlatform() === 'android') {
            return (
                (await androidDumpIncludes('Search results')) &&
                ((await androidHasTestId('recipient-no-search-result')) || androidDumpIncludes('recipient-r'))
            );
        }
        const settledIds = [
            'recipient-no-search-result',
            'recipient-rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ',
        ];
        for (let i = 0; i < settledIds.length; i += 1) {
            try {
                await waitFor(element(by.id(settledIds[i]))).toExist().withTimeout(400);
                return true;
            } catch (e) {
                // still looking
            }
        }
        try {
            await waitFor(element(by.text('Search results'))).toExist().withTimeout(400);
            return true;
        } catch (e) {
            return false;
        }
    };
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
        if (await settled()) {
            return;
        }
        await sleepMs(400);
    }
    throw new Error('recipient search did not settle');
});

Then('I select a spendable account if Send is hidden', { timeout: 60 * 1000 }, async () => {
    if (device.getPlatform() === 'android') {
        if (await androidHasTestId('send-button')) {
            return;
        }
        await clickByTestId('account-switch-button');
        await waitUntilAndroidTestId('switch-account-overlay', 10000);
        const serial = androidSerial();
        for (let pass = 0; pass < 8; pass += 1) {
            for (let i = 0; i < SPENDABLE_ACCOUNT_LABELS.length; i += 1) {
                const label = SPENDABLE_ACCOUNT_LABELS[i];
                if (!(await androidDumpIncludes(label))) {
                    continue;
                }
                if (!(await clickAndroidLabel(label))) {
                    continue;
                }
                const deadline = Date.now() + 12000;
                while (Date.now() < deadline) {
                    if (await androidHasTestId('send-button')) {
                        return;
                    }
                    await sleepMs(400);
                }
            }
            try {
                execFileSync(
                    'adb',
                    ['-s', serial, 'shell', 'input', 'swipe', '540', '1700', '540', '900', '300'],
                    { timeout: 5000 },
                );
            } catch (swipeErr) {
                // overlay may already be gone
            }
            await sleepMs(400);
        }
        throw new Error('no funded account from earlier scenarios exposed Send');
    }

    try {
        await waitFor(element(by.id('send-button'))).toExist().withTimeout(2000);
        return;
    } catch (e) {
        // current account is not spendable
    }
    await element(by.id('account-switch-button')).tap();
    await waitFor(element(by.id('switch-account-overlay'))).toExist().withTimeout(8000);
    let lastErr = new Error('no funded account from earlier scenarios exposed Send');
    for (let i = 0; i < SPENDABLE_ACCOUNT_LABELS.length; i += 1) {
        const label = SPENDABLE_ACCOUNT_LABELS[i];
        const row = element(by.text(label));
        try {
            await waitFor(row).toBeVisible().withTimeout(1500);
        } catch (e) {
            try {
                await waitFor(row)
                    .toBeVisible()
                    .whileElement(by.id('switch-account-scroll'))
                    .scroll(220, 'up');
            } catch (upErr) {
                try {
                    await waitFor(row)
                        .toBeVisible()
                        .whileElement(by.id('switch-account-scroll'))
                        .scroll(220, 'down');
                } catch (downErr) {
                    lastErr = downErr;
                    continue;
                }
            }
        }
        try {
            await row.tap();
            await waitFor(element(by.id('send-button'))).toExist().withTimeout(8000);
            return;
        } catch (e) {
            lastErr = e;
        }
    }
    throw lastErr;
});

Then('I open the family seed import screen', async () => {
    await tapUntilScreen('tab-Settings', 'settings-tab-screen');
    await tapUntilScreen('accounts-button', 'accounts-list-screen');
    await tapUntilScreen('add-account-button', 'account-add-screen');
    await tapUntilScreen('account-import-button', 'account-import-access-level-view');
    await tapUntilScreen('next-button', 'account-import-secret-type-view');
    await tapTestId('family-seed-radio-button');
    await tapUntilScreen('next-button', 'account-import-enter-family-seed-view');
});

Then('I remember family seed address for curve {string}', async (curve) => {
    this.expectedFamilySeedAddress = deriveFamilySeedAddress(this.seed, curve);
});

Then('I should see the derived family seed address', { timeout: 20 * 1000 }, async () => {
    const expected = this.expectedFamilySeedAddress;
    const node = element(by.id('derived-curve-address'));
    await waitFor(node).toExist().withTimeout(15000);
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('derived-curve-address', 10000);
        const text = await androidReadTextByTestId('derived-curve-address');
        assert.equal(text, expected);
        return;
    }
    const attributes = await node.getAttributes();
    assert.equal(attributes.text, expected);
});

Then('I should see family seed curve {string}', { timeout: 30 * 1000 }, async (curve) => {
    await dismissKeyboard();
    const value = element(by.id('keypair-curve-value'));
    await waitFor(value).toExist().withTimeout(15000);
    const deadline = Date.now() + 20000;
    let last = '';
    while (Date.now() < deadline) {
        try {
            const attrs = await value.getAttributes();
            last = attrs.text || attrs.label || '';
            if (String(last).indexOf(curve) !== -1) {
                return;
            }
        } catch (e) {
            // keep polling
        }
        await new Promise((resolve) => { setTimeout(resolve, 400); });
    }
    throw new Error(`expected curve value to contain "${curve}", got "${last}"`);
});

Then('I choose family seed curve {string}', async (curve) => {
    await dismissKeyboard();
    await device.disableSynchronization();

    if (device.getPlatform() === 'android') {
        // The seed field is still focused after typing. A tap on the curve
        // row is swallowed to close the keyboard, or lands on the IME and
        // never opens the picker. Hide the keyboard without hardware Back
        // (Back pops the whole import screen).
        if (await androidDismissImeIfShown()) {
            await sleepMs(400);
        }
        const pickerOpen = async () =>
            (await androidHasTestId('picker-modal')) || androidHasTestId(`${curve}-item`);
        await clickByTestId('keypair-curve-row');
        let opened = false;
        const openDeadline = Date.now() + 4000;
        while (Date.now() < openDeadline) {
            if (await pickerOpen()) {
                opened = true;
                break;
            }
            await sleepMs(250);
        }
        if (!opened) {
            if (await androidDismissImeIfShown()) {
                await sleepMs(400);
            }
            await clickByTestId('keypair-curve-row');
            const retryDeadline = Date.now() + 4000;
            while (Date.now() < retryDeadline) {
                if (await pickerOpen()) {
                    opened = true;
                    break;
                }
                await sleepMs(250);
            }
        }
        if (!opened) {
            throw new Error(`family seed curve picker did not open for ${curve}`);
        }
        let last = '';
        // A tap while the picker is still sliding in can miss the row: the picker then stays open
        // with the old curve. Tap again while it is open.
        for (let attempt = 0; attempt < 3; attempt += 1) {
            if (attempt > 0 && !(await pickerOpen())) {
                break;
            }
            if (await androidHasTestId(`${curve}-item`)) {
                await clickByTestId(`${curve}-item`);
            } else if (!(await clickAndroidTextIncludes(curve))) {
                await clickByTestId(`${curve}-item`);
            }
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                last = String((await androidReadTextByTestId('keypair-curve-value')) || '');
                if (last.indexOf(curve) !== -1) {
                    return;
                }
                await sleepMs(400);
            }
        }
        throw new Error(`did not select family seed curve ${curve}, value ${JSON.stringify(last)}`);
    }

    try {
        await element(by.id('keypair-curve-row')).tap({ x: 12, y: 12 });
    } catch (e) {
        await element(by.id('keypair-curve-row')).tap();
    }
    await sleepMs(800);

    const label = curve;
    try {
        await element(by.id(`${curve}-item`)).tap({ x: 24, y: 16 });
    } catch (e) {
        try {
            await element(by.text(label)).tap();
        } catch (e2) {
            await element(by.id(`${curve}-item`)).tap();
        }
    }

    const deadline = Date.now() + 15000;
    let lastErr;
    while (Date.now() < deadline) {
        try {
            const attrs = await element(by.id('keypair-curve-value')).getAttributes();
            const text = attrs.text || attrs.label || '';
            if (String(text).indexOf(curve) !== -1) {
                return;
            }
            lastErr = new Error(`curve value ${JSON.stringify(text)}`);
        } catch (e) {
            lastErr = e;
        }
        await sleepMs(400);
    }
    throw lastErr || new Error(`did not select family seed curve ${curve}`);
});

Then('I should confirm expected family seed address', async () => {
    if (device.getPlatform() === 'android' && (await androidImportedSecretAlert())) {
        await dismissImportedSecretAlert();
        throw new Error('already-imported secret alert was up; expected the family seed address screen');
    }
    const expected = this.expectedFamilySeedAddress;
    await waitFor(element(by.id('account-import-show-address-view')))
        .toExist()
        .withTimeout(20000);
    const attributes = await element(by.id('account-address-text')).getAttributes();
    this.address = attributes.text;
    assert.equal(this.address, expected);
});

// The secp sample is imported by an earlier run of this feature. Next then
// raises the already-imported error instead of the address screen. Accept
// that, tap OK, and leave. A fresh install still walks the wizard to Home.
Then('I finish importing this family seed unless it is already in Xaman', { timeout: 3 * 60 * 1000 }, async () => {
    const expected = this.expectedFamilySeedAddress;

    if (device.getPlatform() === 'android') {
        const deadline = Date.now() + 20000;
        let imported = false;
        let sawAddress = false;
        while (Date.now() < deadline) {
            if (await androidImportedSecretAlert()) {
                imported = true;
                break;
            }
            if (
                (await androidHasTestId('account-address-text')) ||
                (await androidHasTestId('account-import-show-address-view'))
            ) {
                sawAddress = true;
                break;
            }
            await sleepMs(400);
        }
        if (imported) {
            await dismissImportedSecretAlert();
            await leaveAccountImportIfOpen();
            return;
        }
        if (!sawAddress) {
            throw new Error('family seed Next did not open the address screen or the already-imported alert');
        }
        assert.equal(await androidReadTextByTestId('account-address-text'), expected);
        await clickByTestId('next-button');
        await waitUntilAndroidTestId('account-import-explain-activation-view', 20000);
        await clickByTestId('next-button');
        await waitUntilAndroidTestId('account-import-security-view', 20000);
        await clickByTestId('next-button');
        await waitUntilAndroidTestId('account-import-label-view', 20000);
        await focusAndroidTextField('label-input');
        await new Promise((resolve) => { setTimeout(resolve, 500); });
        await typeAndroidTextVerified(
            'label-input',
            'E2E-FS-Secp',
            String((await androidReadTextByTestId('label-input')) || ''),
        );
        // Wait until the keyboard is gone: a Next tap while it was still animating out was lost.
        // (1000 ms: also a keyboard that comes back after the keystrokes)
        await hideAndroidKeyboard(1000);
        await clickByTestId('next-button');
        await waitUntilAndroidTestId('account-import-finish-view', 20000);
        await clickByTestId('finish-button');
        await waitUntilAndroidTestId('home-tab-view', 30000);
        return;
    }

    const address = element(by.id('account-address-text'));
    // (an alert without buttons of its own: the "Ok" of the app's language)
    const importedOk = element(by.label('Ok').and(by.type('_UIAlertControllerActionView')));
    let imported = false;
    try {
        await waitFor(address).toExist().withTimeout(15000);
    } catch (e) {
        await waitFor(importedOk).toExist().withTimeout(4000);
        imported = true;
    }
    if (imported) {
        await importedOk.tap();
        await leaveAccountImportIfOpen();
        return;
    }
    const attributes = await address.getAttributes();
    assert.equal(attributes.text, expected);
    await element(by.id('next-button')).tap();
    await waitFor(element(by.id('account-import-explain-activation-view'))).toExist().withTimeout(20000);
    await element(by.id('next-button')).tap();
    await waitFor(element(by.id('account-import-security-view'))).toExist().withTimeout(20000);
    await element(by.id('next-button')).tap();
    await waitFor(element(by.id('account-import-label-view'))).toExist().withTimeout(20000);
    const label = element(by.id('label-input'));
    await waitFor(label).toBeVisible().withTimeout(5000);
    await label.replaceText('E2E-FS-Secp');
    try {
        await label.tapReturnKey();
    } catch (e) {
        await dismissKeyboard();
    }
    // The keyboard can still be on its way out (seen on iOS 26.5): a tap on a button that it still covers is
    // refused by the test tool, not lost, so the tap is tried again.
    const next = element(by.id('next-button'));
    for (let attempt = 0; ; attempt += 1) {
        try {
            await next.tap();
            break;
        } catch (e) {
            if (attempt >= 5) throw e;
            await new Promise((resolve) => {
                setTimeout(resolve, 700);
            });
        }
    }
    await waitFor(element(by.id('account-import-finish-view'))).toExist().withTimeout(20000);
    await element(by.id('finish-button')).tap();
    await waitFor(element(by.id('home-tab-view'))).toExist().withTimeout(30000);
});

Then('I activate expected family seed address', { timeout: 5 * 60 * 1000 }, async () => {
    await activateAccount(this.expectedFamilySeedAddress);
});

Then('I use the xahau testnet ed25519 family seed', async () => {
    this.seed = SAMPLE_FAMILY_SEED_ED_XAHAU;
    this.expectedFamilySeedAddress = SAMPLE_FAMILY_SEED_ED_ADDRESS;
    this.expectedFamilySeedSecpAddress = SAMPLE_FAMILY_SEED_SECP_ADDRESS;
});

Then('I should see the already imported secret alert', { timeout: 30 * 1000 }, async () => {
    if (device.getPlatform() === 'android') {
        await waitForAndroidAlertText('already been imported', device.id);
        return;
    }
    // (an alert without buttons of its own: the "Ok" of the app's language)
    await waitFor(element(by.label('Ok').and(by.type('_UIAlertControllerActionView'))))
        .toExist()
        .withTimeout(15000);
});

Then('I should see the family seed different curve prompt', { timeout: 50 * 1000 }, async () => {
    if (device.getPlatform() === 'android') {
        await waitForAndroidAlertText('ed25519', device.id);
        return;
    }
    await waitFor(element(by.label('Different curve')))
        .toExist()
        .withTimeout(20000);
    await waitFor(element(by.label('ed25519 rN1SEY…').and(by.type('_UIAlertControllerActionView'))))
        .toExist()
        .withTimeout(5000);
    await waitFor(element(by.label('secp256k1 rE1b4i…').and(by.type('_UIAlertControllerActionView'))))
        .toExist()
        .withTimeout(5000);
});

Then('I open the mnemonic import screen', async () => {
    await tapUntilScreen('tab-Settings', 'settings-tab-screen');
    await tapUntilScreen('accounts-button', 'accounts-list-screen');
    await tapUntilScreen('add-account-button', 'account-add-screen');
    await tapUntilScreen('account-import-button', 'account-import-access-level-view');
    await tapUntilScreen('next-button', 'account-import-secret-type-view');
    await tapTestId('mnemonic-radio-button');
    await tapUntilScreen('next-button', 'account-import-mnemonic-alert-view');
    await tapUntilScreen('next-button', 'account-import-enter-mnemonic-view');
});

Then('I use the sample 24-word mnemonic', async () => {
    this.mnemonic = SAMPLE_24_WORD_MNEMONIC.split(' ');
});

Then('I choose mnemonic curve {string}', async (curve) => {
    const id = curve === 'ed25519' ? 'curve-ed25519-button' : 'curve-secp256k1-button';
    const btn = element(by.id(id));
    const scroller = element(by.id('mnemonic-words-scroll'));
    for (let attempt = 0; attempt < 8; attempt++) {
        try {
            await waitFor(btn).toBeVisible().withTimeout(800);
            break;
        } catch (e) {
            try {
                await scroller.swipe('up', 'slow', 0.45);
            } catch (swipeErr) {
                // already at edge
            }
        }
    }
    try {
        await waitFor(btn).toBeVisible().withTimeout(2500);
    } catch (e) {
        await waitFor(btn).toExist().withTimeout(4000);
    }
    try {
        await btn.tap();
    } catch (e) {
        await btn.tap({ x: 12, y: 12 });
    }
    await sleepMs(350);
    try {
        await btn.tap();
    } catch (e) {
        await btn.tap({ x: 12, y: 12 });
    }
    await sleepMs(200);
});

Then('I reveal mnemonic import options', async () => {
    await dismissKeyboard();
    const scroller = element(by.id('mnemonic-words-scroll'));
    const sw = element(by.id('choose-curve-switch'));
    for (let i = 0; i < 12; i += 1) {
        try {
            await waitFor(sw).toBeVisible().withTimeout(800);
            return;
        } catch (e) {
            try {
                await scroller.swipe('up', 'slow', 0.7);
            } catch (swipeErr) {
                // already at edge
            }
        }
    }
    await waitFor(sw).toBeVisible().withTimeout(5000);
});

Then('I remember mnemonic address for curve {string}', async (curve) => {
    this.expectedMnemonicAddress = deriveMnemonicAddress(this.mnemonic, curve);
    if (Array.isArray(this.mnemonic) && this.mnemonic.join(' ') === SAMPLE_24_WORD_MNEMONIC) {
        const expected =
            curve === 'ed25519' ? 'r4wtygUBUyzLiibEwwKsA1YA9CKoWjUujS' : 'r9w2RvKA6rYyBsN3WWFBuEKB7XM83jVqbU';
        assert.equal(this.expectedMnemonicAddress, expected);
    }
});

Then('I should see expected mnemonic address', async () => {
    if (device.getPlatform() === 'android') {
        await waitUntilAndroidTestId('account-address-text', 15000);
        this.address = await androidReadTextByTestId('account-address-text');
    } else {
        const attributes = await element(by.id('account-address-text')).getAttributes();
        this.address = attributes.text;
    }
    assert.equal(this.address, this.expectedMnemonicAddress);
});

Then('I should see both mnemonic curves activated prompt', async () => {
    if (device.getPlatform() === 'android') {
        await waitForAndroidAlertText('secp256k1', device.id);
        return;
    }
    await waitFor(element(by.label('secp256k1 r9w2Rv…')))
        .toExist()
        .withTimeout(20000);
    await waitFor(element(by.label('ed25519 r4wtyg…')))
        .toExist()
        .withTimeout(5000);
});

Then('I should confirm expected mnemonic address', async () => {
    const expected = this.expectedMnemonicAddress;
    try {
        if (device.getPlatform() === 'android') {
            await waitUntilAndroidTestId('account-address-text', 20000);
        } else {
            await waitFor(element(by.id('account-import-show-address-view')))
                .toExist()
                .withTimeout(20000);
        }
    } catch (e) {
        if (device.getPlatform() === 'android') {
            await waitForAndroidAlertText(expected, device.id);
            return;
        }
        await waitFor(element(by.label(expected)))
            .toExist()
            .withTimeout(8000);
        return;
    }

    if (device.getPlatform() === 'android') {
        this.address = await androidReadTextByTestId('account-address-text');
    } else {
        const attributes = await element(by.id('account-address-text')).getAttributes();
        this.address = attributes.text;
    }
    assert.equal(this.address, expected);
});

Then('I activate expected mnemonic address', { timeout: 5 * 60 * 1000 }, async () => {
    await activateAccount(this.expectedMnemonicAddress);
});

Then('I enter my mnemonic', { timeout: 4 * 60 * 1000 }, async () => {
    const words = this.mnemonic;
    if (!Array.isArray(words) || words.length < 12) {
        throw new Error(`mnemonic not ready: ${Array.isArray(words) ? words.length : typeof words} words`);
    }

    // iOS typeText + return advances to the next word field.
    // Android taps, types and reads back each row (enterAndroidMnemonicWords).
    if (device.getPlatform() === 'android') {
        // The 12/16/24 buttons sit above the list. A scroll gesture that
        // starts on them resets the length, so only swipe inside the list.
        await clickByTestId(`${words.length}-words-button`);
        await new Promise((resolve) => { setTimeout(resolve, 300); });
        await enterAndroidMnemonicWords(words);
        await androidDismissImeIfShown();
        return;
    }

    const scroller = element(by.id('mnemonic-words-scroll'));
    try {
        await scroller.scrollTo('top');
    } catch (e) {
        // already at top
    }

    if (process.env.E2E_IOS_DEVICE) {
        // A physical iPhone gives what VoiceOver gets: a row ("#1") is one element, the field in it
        // has no entry of its own. Activating the row puts the cursor in its field; the return key
        // of the keyboard goes on to the next word.
        // eslint-disable-next-line global-require
        const { typeOnKeyboard } = require('../iosDevice/detox');
        await element(by.label('#1')).tap();
        await new Promise((resolve) => { setTimeout(resolve, 1000); });
        for (let i = 0; i < words.length; i++) {
            await typeOnKeyboard(words[i]);
            await typeOnKeyboard('\n');
            await new Promise((resolve) => { setTimeout(resolve, 600); });
        }
        await dismissKeyboard();
        return;
    }

    for (let i = 0; i < words.length; i++) {
        const field = element(by.id(`word-${i}-input`));
        await waitFor(field).toExist().withTimeout(8000);
        if (i > 2) {
            await dismissKeyboard();
            try {
                await waitFor(field)
                    .toBeVisible()
                    .whileElement(by.id('mnemonic-words-scroll'))
                    .scroll(70, 'down');
            } catch (e) {
                // already visible or at edge
            }
        }
        try {
            await field.tap();
            await field.replaceText(words[i]);
        } catch (e) {
            await dismissKeyboard();
            try {
                await scroller.scroll(70, 'down');
            } catch (scrollErr) {
                // at edge
            }
            await field.tap();
            await field.replaceText(words[i]);
        }
    }
    await dismissKeyboard();
});

// Import and upgrade pick the intended account (feature 11). The accounts are made up for the
// scenario: nothing is activated or funded, the app only has to recognise the address.
Then('I prepare a new mnemonic account on curve {string}', async (curve) => {
    // 12 words: 24 rows do not fit the Android emulator screen
    this.mnemonic = generateMnemonic(128);
    this.seed = undefined;
    this.address = deriveMnemonicAddress(this.mnemonic, curve);
});

Then('I prepare a new family seed account on curve {string}', async (curve) => {
    this.seed = generateFamilySeed();
    this.mnemonic = undefined;
    this.address = deriveFamilySeedAddress(this.seed, curve);
});

Then('I prepare a new address without a secret', async () => {
    this.seed = undefined;
    this.mnemonic = undefined;
    this.address = deriveFamilySeedAddress(generateFamilySeed());
});

Then('I keep this account as {string}', async (name) => {
    this.keptAccounts = this.keptAccounts || {};
    this.keptAccounts[name] = { address: this.address, seed: this.seed, mnemonic: this.mnemonic };
});

Then('I use the account kept as {string}', async (name) => {
    const kept = (this.keptAccounts || {})[name];
    if (!kept) {
        throw new Error(`no account was kept as ${name}`);
    }
    this.address = kept.address;
    this.seed = kept.seed;
    this.mnemonic = kept.mnemonic;
});

// Back on the address confirmation asks first: the secret has to be entered again.
Then('I go back from the address confirmation', { timeout: 30 * 1000 }, async () => {
    if (device.getPlatform() === 'android') {
        await clickByTestId('back-button');
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
            if ((await androidDumpIncludes('go back')) && (await clickAndroidLabel('GO BACK'))) {
                return;
            }
            await sleepMs(400);
        }
        throw new Error('the Go back prompt did not show on the address confirmation');
    }
    await element(by.id('back-button')).tap();
    const goBack = element(by.label('Go back').and(by.type('_UIAlertControllerActionView')));
    await waitFor(goBack).toExist().withTimeout(8000);
    await goBack.tap();
});

Then('I tap my account in the list', async () => {
    const rowId = `account-${this.address}`;
    const row = element(by.id(rowId)).atIndex(0);
    const list = element(by.id('account-list-scroll'));

    if (device.getPlatform() === 'android') {
        if (!this.address) {
            const acc = await generateTestnetAccount();
            this.address = acc.address;
            this.seed = acc.secret;
        }
        await clickAndroidAccountRow(this.address, 'I-ReadOnly');
        return;
    }

    // Detox list.scroll() starts at the bottom edge. The tab bar swallows it
    // so the list does not move (I-ReadOnly stays below the fold). Swipe from
    // the middle of the list instead.
    // Edit Button + inner native control share account-{address} (multiple match).
    let scrolled = false;
    for (let i = 0; i < 12; i += 1) {
        try {
            await waitFor(row).toBeVisible().withTimeout(400);
            break;
        } catch (e) {
            try {
                await list.swipe('up', 'slow', 0.55);
                scrolled = true;
            } catch (scrollErr) {
                break;
            }
            await new Promise((resolve) => {
                setTimeout(resolve, 500);
            });
        }
    }

    // The last row of a long list: the list still bounces at its end right after the swipe and a
    // tap then only stops the bounce. Let it settle, and tap again when the settings did not open.
    if (scrolled) {
        await sleepMs(1200);
    }

    const tapRow = async () => {
        try {
            await row.tap();
        } catch (e) {
            await row.tap({ x: 24, y: 24 });
        }
    };

    await tapRow();
    try {
        await waitFor(element(by.id('account-settings-screen')))
            .toExist()
            .withTimeout(5000);
    } catch (e) {
        await tapRow();
    }
});
