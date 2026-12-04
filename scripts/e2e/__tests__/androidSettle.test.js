/**
 * The e2e harness on Android: the place of an element is read when it stands still (issue 641).
 * A screen that is pushed slides in from the bottom of the window in 300 ms; a look inside that time
 * gave a place beside the element, and the tap that followed missed it.
 */
const {
    settledPick,
    sameBounds,
    samePlaces,
    SETTLE_LOOK_GAP_MS,
    SETTLE_MAX_LOOKS,
} = require('../../../e2e/helpers/androidSettle');
const { laterFailureNote } = require('../../../e2e/helpers/storyNotes');

const WINDOW_HEIGHT = 2400;
const PUSH_MS = 300;
// the button of the test: its place when the screen is at rest
const AT_REST = { x1: 210, y1: 1967, x2: 870, y2: 2096 };

// how far a pushed screen is below its place of rest, `ms` after the push started
// (react-native-navigation on Android: the height of the window to 0 in 300 ms, decelerating)
const pushOffset = (ms) => {
    if (ms < 0) {
        return null; // not pushed yet
    }
    const left = Math.max(0, 1 - ms / PUSH_MS);
    return Math.round(WINDOW_HEIGHT * left * left);
};

// A device with a clock: every look costs `lookMs`, every pause moves the clock, and the screen is
// where the push has brought it at that moment.
const device = ({ pushedAt = 0, lookMs = 40 } = {}) => {
    const state = { now: 0, looks: 0, lookTimes: [] };
    const nodeAt = (ms) => {
        const offset = pushOffset(ms - pushedAt);
        if (offset === null) {
            return null;
        }
        return { bounds: { x1: AT_REST.x1, y1: AT_REST.y1 + offset, x2: AT_REST.x2, y2: AT_REST.y2 + offset } };
    };
    return {
        state,
        // a "dump" is the moment it was made; pick reads the place of the button at that moment
        look: async () => {
            state.now += lookMs;
            state.looks += 1;
            state.lookTimes.push(state.now);
            return state.now;
        },
        pick: (moment) => nodeAt(moment),
        wait: async (ms) => {
            state.now += ms;
        },
    };
};

describe('the same place', () => {
    it('two bounds with the same four numbers; two missing ones count as the same', () => {
        expect(sameBounds(AT_REST, { ...AT_REST })).toBe(true);
        expect(sameBounds(AT_REST, { ...AT_REST, y1: AT_REST.y1 + 1 })).toBe(false);
        expect(sameBounds(null, null)).toBe(true);
        expect(sameBounds(AT_REST, null)).toBe(false);
        expect(sameBounds(undefined, AT_REST)).toBe(false);
    });

    it('a set of elements (the passcode pad): every one of them has to be at the same place', () => {
        const pad = { 1: AT_REST, 2: { ...AT_REST, x1: 400 } };
        expect(samePlaces(pad, { 1: { ...AT_REST }, 2: { ...AT_REST, x1: 400 } })).toBe(true);
        expect(samePlaces(pad, { 1: { ...AT_REST }, 2: { ...AT_REST, x1: 401 } })).toBe(false);
        expect(samePlaces(pad, { 1: { ...AT_REST } })).toBe(false);
        expect(samePlaces({}, {})).toBe(true);
        expect(samePlaces(pad, undefined)).toBe(false);
    });
});

describe('the place of an element is read when it stands still', () => {
    it('a screen at rest: two looks, the place of rest, nothing moved', async () => {
        const d = device({ pushedAt: -1000 });
        const settled = await settledPick(d.pick, d.look, { wait: d.wait });
        expect(settled.node.bounds).toEqual(AT_REST);
        expect(settled.looks).toBe(2);
        expect(settled.moved).toBe(false);
    });

    it('the looks are at least the gap apart', async () => {
        const d = device({ pushedAt: -1000, lookMs: 1 });
        await settledPick(d.pick, d.look, { wait: d.wait });
        expect(d.state.lookTimes[1] - d.state.lookTimes[0]).toBeGreaterThanOrEqual(SETTLE_LOOK_GAP_MS);
    });

    // the fault of issue 641: the first look is inside the push
    it.each([0, 20, 60, 100, 150, 200, 250, 280, 295])(
        'a first look %i ms into a push: the place of rest is what comes back, and it says the element moved',
        async (ms) => {
            const d = device({ pushedAt: 40 - ms });
            const settled = await settledPick(d.pick, d.look, { wait: d.wait });
            expect(settled.node.bounds).toEqual(AT_REST);
            expect(settled.moved).toBe(true);
            expect(settled.looks).toBeGreaterThanOrEqual(3);
        },
    );

    it('one look alone inside the push is up to the height of the window beside the element', () => {
        // why one look is not enough: 200 ms into the push the button reads 267 px too low,
        // that is on the button under it or on nothing
        expect(pushOffset(200)).toBe(267);
        expect(pushOffset(150)).toBe(600);
        expect(pushOffset(299)).toBe(0);
    });

    it('two looks a gap apart are never the same inside one push, on a fast and on a slow machine', () => {
        [1, 40, 150, 400, 2000].forEach((lookMs) => {
            for (let first = 0; first < PUSH_MS - 5; first += 1) {
                const second = first + SETTLE_LOOK_GAP_MS + lookMs;
                expect(pushOffset(first)).not.toBe(pushOffset(second));
            }
        });
    });

    it('a look from just before (the look of the wait step) is the first look: one new look when at rest', async () => {
        const d = device({ pushedAt: -1000 });
        d.state.now = 1;
        const settled = await settledPick(d.pick, d.look, { wait: d.wait, first: 1 });
        expect(d.state.looks).toBe(1);
        expect(settled.looks).toBe(2);
        expect(settled.node.bounds).toEqual(AT_REST);
    });

    it('a first look from inside the push is not trusted, also when it came from the wait step', async () => {
        // the look of the wait step, 100 ms into the push
        const d = device({ pushedAt: -99 });
        d.state.now = 1;
        const settled = await settledPick(d.pick, d.look, { wait: d.wait, first: 1 });
        expect(settled.node.bounds).toEqual(AT_REST);
        expect(settled.moved).toBe(true);
    });

    it('an element that is not there yet and then slides in: its place of rest', async () => {
        const d = device({ pushedAt: 100 });
        const settled = await settledPick(d.pick, d.look, { wait: d.wait });
        expect(settled.node.bounds).toEqual(AT_REST);
        expect(settled.moved).toBe(true);
    });

    it('an element that is not there in two looks: no element, two looks, no error', async () => {
        const d = device({ pushedAt: 1e9 });
        const settled = await settledPick(d.pick, d.look, { wait: d.wait });
        expect(settled.node).toBeNull();
        expect(settled.looks).toBe(2);
    });

    it('an element that never stands still does not stop the run: the last look after the limit', async () => {
        let y = 0;
        const look = async () => {
            y += 7;
            return y;
        };
        const pick = (at) => ({ bounds: { ...AT_REST, y1: at, y2: at + 100 } });
        const settled = await settledPick(pick, look, { wait: async () => {} });
        expect(settled.looks).toBe(SETTLE_MAX_LOOKS);
        expect(settled.moved).toBe(true);
        expect(settled.node.bounds.y1).toBe(7 * SETTLE_MAX_LOOKS);
    });

    it('its own comparison (the passcode pad): the dump and the pick of the last look come back', async () => {
        const pads = [{ 1: { ...AT_REST, y1: 2100 } }, { 1: AT_REST }, { 1: { ...AT_REST } }];
        let i = -1;
        const look = async () => {
            i += 1;
            return i;
        };
        const pick = (at) => pads[Math.min(at, 2)];
        const settled = await settledPick(pick, look, { wait: async () => {}, same: samePlaces });
        expect(settled.xml).toBe(2);
        expect(settled.node).toEqual({ 1: AT_REST });
        expect(settled.moved).toBe(true);
    });

    it('an empty first look (a dump that failed) is not used: a new look is made', async () => {
        const d = device({ pushedAt: -1000 });
        const settled = await settledPick(d.pick, d.look, { wait: d.wait, first: '' });
        expect(d.state.looks).toBe(2);
        expect(settled.node.bounds).toEqual(AT_REST);
    });

    it('an error of a look is passed on', async () => {
        const look = async () => {
            throw new Error('no dump');
        };
        await expect(settledPick(() => null, look, { wait: async () => {} })).rejects.toThrow('no dump');
    });
});

describe('a failure after a scenario that failed in every attempt', () => {
    it('names that scenario: the suite is one story', () => {
        const lines = laterFailureNote({ name: 'Change Passphrase', where: 'e2e/02_generate_account.feature:122' });
        expect(lines).toHaveLength(2);
        expect(lines[0]).toBe(
            'an earlier scenario failed in every attempt: "Change Passphrase" (e2e/02_generate_account.feature:122)',
        );
        expect(lines[1]).toMatch(/one story/);
    });

    it('no earlier failure: no note', () => {
        expect(laterFailureNote(null)).toEqual([]);
        expect(laterFailureNote(undefined)).toEqual([]);
    });
});
