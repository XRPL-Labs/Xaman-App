// An alert of the app that was on the screen shortly before a scenario failed is very often the reason
// ("This token already exists": the step then waits for a screen that never comes). The hierarchy at
// the moment of the failure does not always have it any more, and it was only in a screenshot of an
// earlier step. So: every Android UI dump is looked at for a native alert, and the last one is kept for
// the failure evidence (error.txt). iOS: the alert is read at the moment of the failure.
const KEPT_MS = 3 * 60 * 1000;

let last = null;

const unescape = (text) =>
    String(text)
        .replace(/&#10;/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, '\'')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

const textOf = (xml, resourceId) => {
    const node = new RegExp(`<node[^>]*resource-id="${resourceId}"[^>]*>`).exec(xml);
    if (!node) return '';
    const text = /\btext="([^"]*)"/.exec(node[0]);
    return text ? unescape(text[1]).trim() : '';
};

/**
 * The native alert in an Android UI dump: `{ title, message }`, or undefined when there is none.
 */
const androidAlertIn = (xml) => {
    if (!xml || String(xml).indexOf('android:id/message') === -1) return undefined;
    const title = textOf(xml, 'android:id/alertTitle');
    const message = textOf(xml, 'android:id/message');
    return title || message ? { title, message } : undefined;
};

const noteAndroidDump = (xml, now = Date.now()) => {
    try {
        const alert = androidAlertIn(xml);
        if (alert) last = { ...alert, at: now };
    } catch (e) {
        // a note is a help, never a reason for a step to fail
    }
};

const resetAlertSeen = () => {
    last = null;
};

/**
 * The lines for error.txt: the alert that was on the screen in the last minutes, with how long ago.
 */
const alertSeenNote = (now = Date.now()) => {
    if (!last || now - last.at > KEPT_MS) return [];
    const text = [last.title, last.message].filter(Boolean).join(': ');
    return [`alert on the screen ${Math.round((now - last.at) / 1000)} s before this failure: ${text}`];
};

/**
 * iOS: the texts of an alert that is on the screen now (Detox), as lines for error.txt.
 * @param detox `{ element, by }`
 */
const iosAlertNote = async ({ element, by }) => {
    const texts = [];
    const read = async () => {
        for (let index = 0; index < 2; index += 1) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const attributes = await element(
                    by.type('UILabel').withAncestor(by.type('_UIAlertControllerView')),
                )
                    .atIndex(index)
                    .getAttributes();
                const text = String(attributes.text || attributes.label || '').trim();
                if (text) texts.push(text);
            } catch (e) {
                break;
            }
        }
    };
    await Promise.race([
        read(),
        new Promise((resolve) => {
            setTimeout(resolve, 8000);
        }),
    ]);
    return texts.length ? [`alert on the screen at this failure: ${texts.join(': ')}`] : [];
};

module.exports = { androidAlertIn, noteAndroidDump, alertSeenNote, iosAlertNote, resetAlertSeen };
