// Issue 721: how long the app was away in a pause that the runner made, by the runner's own clock.
//
// The runner can not make a pause of an exact length: the leave step and the return step take time, and so
// do the pictures between them. Two limits are known:
// - at least: from the end of the leave step to the start of the return (the app was away all that time);
// - at most: from the start of the leave step to the end of the return.
// A scenario of the kind "a pause under N seconds does not lock" measures nothing when the least time is
// above N: the lock is then the rule (seen on a slow phone: "0 seconds" with a pause of 5.9 s, limit 5 s).

// The leave step can end a moment before the app is away: a least time this close to the limit is no proof.
const MARGIN_SECONDS = 0.5;

const isTime = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * @param pause the moments of the leave step and the return step (ms): leaveStart, leaveEnd, returnStart, returnEnd
 * @returns the limits in seconds, or undefined when the pause was not measured from its start to its end
 */
const pauseBounds = (pause) => {
    const { leaveStart, leaveEnd, returnStart, returnEnd } = pause || {};
    if (![leaveStart, leaveEnd, returnStart, returnEnd].every(isTime)) return undefined;
    if (leaveEnd < leaveStart || returnStart < leaveEnd || returnEnd < returnStart) return undefined;
    return { least: (returnStart - leaveEnd) / 1000, most: (returnEnd - leaveStart) / 1000 };
};

/** The app was away for longer than `limit` seconds for certain. Not measured = not certain. */
const pauseTooLong = (bounds, limit) => !!bounds && bounds.least > limit + MARGIN_SECONDS;

const pauseText = (bounds) =>
    bounds
        ? `the app was away for ${bounds.least.toFixed(1)} s at least and ${bounds.most.toFixed(1)} s at most, by the clock of the runner`
        : 'the pause was not measured';

module.exports = { MARGIN_SECONDS, pauseBounds, pauseTooLong, pauseText };
