/**
 * Dialogs of a page in a web view (the page of an xApp): alert().
 *
 * Such a dialog is a window of the system. While the app is locked a page gets no dialog (its
 * alert() returns at once). A dialog that is open when the app locks: on Android the app closes it
 * (the page gets its answer then), on iOS it stays in the window of the app, under the lock screen,
 * and the user answers it after the unlock.
 *
 * The page tells its state in an attribute of its body: the test can read it only while no dialog
 * holds the page (a script does not run in a page that waits in alert()).
 */
const { Given, Then } = require('@cucumber/cucumber');
const assert = require('assert');

// the one web view on the screen (the page of the xApp)
const pageBody = () => web.element(by.web.tag('body'));

const attribute = (mark) => `data-xaman-e2e-${mark.replace(/[^a-z0-9]+/gi, '-')}`;

// "asked" when the page called alert(), "answered" when alert() returned
const stateOf = async (mark) => {
    const state = await pageBody().runScript(
        (element, name) => document.body.getAttribute(name) || 'not asked',
        [attribute(mark)],
    );
    return String(state);
};

Then(
    'the page of the xApp asks alert in {int} sec, with the name {string}',
    { timeout: 60 * 1000 },
    async (seconds, mark) => {
        await pageBody().runScript(
            (element, name, text, wait) => {
                setTimeout(() => {
                    document.body.setAttribute(name, 'asked');
                    window.alert(text);
                    document.body.setAttribute(name, 'answered');
                }, wait);
                return 'set';
            },
            [attribute(mark), `Alert of the page: ${mark}`, seconds * 1000],
        );
    },
);

Given('the page of the xApp has the answer for its alert {string}', { timeout: 60 * 1000 }, async (mark) => {
    const deadline = Date.now() + 30 * 1000;
    let state = '';
    do {
        state = await stateOf(mark);
        if (state === 'answered') return;
        await new Promise((resolve) => { setTimeout(resolve, 500); });
    } while (Date.now() < deadline);
    assert.fail(`the alert "${mark}" of the page is "${state}", not "answered"`);
});

// iOS: the dialog of the page stayed in the window of the app, under the lock screen: the user answers
// it now. Android: the app closed it at the lock: nothing is there to answer.
Then('I answer the alert of the page if it is on the screen', { timeout: 60 * 1000 }, async () => {
    if (device.getPlatform() === 'android') return;
    const ok = element(by.label('Ok').and(by.type('_UIAlertControllerActionView')));
    await waitFor(ok).toExist().withTimeout(10000);
    await ok.tap();
});
