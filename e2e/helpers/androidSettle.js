// Android: where an element is, read at a moment when it stands still.
//
// A screen that is pushed slides in from the bottom of the window in 300 ms (react-native-navigation),
// and it is in the UI hierarchy while it moves. A look inside that time gives the place of an element
// at that moment. The tap comes later, when the screen is at rest, and lands beside the element: on
// the button under it, or on nothing. A fast machine looks inside the 300 ms; a slow one does not, so
// the same code passed there. Measured for issue 641 (Release build, Android 16 emulator): taps came
// 388 ms or more after a push started, and the lost ones were 184 to 304 px too low, the place of
// about 200 ms into the push. The app itself took every tap at the right place from 257 ms on
// (121 of 121), and none before 254 ms (0 of 141): the element is not at its place before that.
//
// So the place that a tap (or a swipe) uses is read until two looks in a row give the same place.
// The looks are at least SETTLE_LOOK_GAP_MS apart: half of the push, so two looks inside one push
// always differ (its last few milliseconds move less than a pixel, and that is the place of rest).
// What this can not see: an element that stands still now and moves later (a list that gets more
// rows, a keyboard that closes). Those have their own waits.
const SETTLE_LOOK_GAP_MS = 150;
const SETTLE_MAX_LOOKS = 12;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const sameBounds = (a, b) =>
    (!a && !b) || (!!a && !!b && a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2);

// one place for a set of elements (the keys of the passcode pad): all of them have to stand still
const samePlaces = (a, b) => {
    const keys = Object.keys(a || {});
    return keys.length === Object.keys(b || {}).length && keys.every((key) => sameBounds(a[key], (b || {})[key]));
};

/**
 * Looks at the screen until `pick` gives the same place twice in a row.
 * @param pick `(xml) => node | null`: the element in a UI dump (a node has `bounds`)
 * @param look `() => Promise<xml>`: a new UI dump, never one from before
 * @param options `first`: a dump that was just made, used as the first look;
 * `same`: compares two picks (default: the bounds of the two nodes); `wait`: the pause between looks
 * @returns `{ xml, node, looks, moved }`: the last dump, the element in it, how many looks it took and
 * whether the place changed between looks. After SETTLE_MAX_LOOKS the last look is returned as it is:
 * an element that never stands still (a spinner) must not stop a run.
 */
const settledPick = async (pick, look, options = {}) => {
    const same = options.same || ((a, b) => sameBounds(a && a.bounds, b && b.bounds));
    const wait = options.wait || sleep;
    let xml = options.first || (await look());
    let node = pick(xml);
    let looks = 1;
    let moved = false;
    while (looks < SETTLE_MAX_LOOKS) {
        await wait(SETTLE_LOOK_GAP_MS);
        xml = await look();
        const now = pick(xml);
        looks += 1;
        if (same(now, node)) {
            node = now;
            break;
        }
        moved = true;
        node = now;
    }
    return { xml, node, looks, moved };
};

module.exports = { settledPick, sameBounds, samePlaces, SETTLE_LOOK_GAP_MS, SETTLE_MAX_LOOKS };
