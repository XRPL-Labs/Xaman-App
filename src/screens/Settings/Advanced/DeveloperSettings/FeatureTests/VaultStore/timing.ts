/**
 * Feature test, Vault store (issue 745): calls at the same time, and two calls one after the other, with the
 * time of each call and the order of the answers. For the checks of the authentication prompt (issue 615).
 *
 * The functions here only start the calls that the page gives them and write down the times: they call no
 * module themselves. Nothing runs at import.
 */

export interface TimedCall {
    /** the name of the call on the page */
    label: string;
    /** the time from the start of the group to the start of this call (ms) */
    startedAtMs?: number;
    /** the time of the call, from its start to its answer (ms) */
    ms?: number;
    /** 1: the first call of the group that answered, 2: the second, ... */
    answer?: number;
    /** the raw result; `undefined`: none */
    result?: unknown;
    /** the raw error; `undefined`: none */
    error?: unknown;
    /** the call did not start (the page closed before its start) */
    notStarted?: boolean;
}

export interface TimedGroup {
    calls: TimedCall[];
    /** the labels in the order of their answers */
    answerOrder: string[];
    /** the time from the start of the group to the last answer (ms) */
    totalMs: number;
}

export type Clock = () => number;

/** the clock of the page: `performance.now()` when the engine has it, else `Date.now()` */
export const pageClock: Clock = () => {
    const clock = (global as any).performance;
    return clock && typeof clock.now === 'function' ? clock.now() : Date.now();
};

const round = (ms: number): number => Math.round(ms * 10) / 10;

/** an error value that the result box can show: a rejection with `undefined` shows as text */
const errorValue = (error: unknown): unknown => (error === undefined ? 'undefined' : error);

/**
 * Starts one call and writes its answer and its time into `record`. Never rejects.
 */
const runOne = async (
    record: TimedCall,
    call: () => Promise<unknown>,
    groupStart: number,
    clock: Clock,
    order: TimedCall[],
): Promise<void> => {
    const started = clock();
    record.startedAtMs = round(started - groupStart);
    try {
        record.result = await call();
    } catch (error: unknown) {
        record.error = errorValue(error);
    }
    record.ms = round(clock() - started);
    order.push(record);
    record.answer = order.length;
};

const summary = (calls: TimedCall[], order: TimedCall[], groupStart: number, clock: Clock): TimedGroup => ({
    calls,
    answerOrder: order.map((call) => call.label),
    totalMs: round(clock() - groupStart),
});

/**
 * Starts all calls in the same moment (one after the other in the same turn of the JavaScript thread, with no
 * wait between them), and resolves when all of them answered.
 */
export const runTogether = async (
    calls: Array<{ label: string; call: () => Promise<unknown> }>,
    clock: Clock = pageClock,
): Promise<TimedGroup> => {
    const groupStart = clock();
    const order: TimedCall[] = [];
    const records: TimedCall[] = calls.map(({ label }) => ({ label }));
    await Promise.all(calls.map(({ call }, index) => runOne(records[index], call, groupStart, clock, order)));
    return summary(records, order, groupStart, clock);
};

export interface OneAfterTheOther extends TimedGroup {
    /** the first call had answered before the second one started: the first prompt was not on the screen */
    firstAnsweredBeforeSecondStarted: boolean;
}

/**
 * Starts `first`, waits `delayMs`, then starts `second` (also when `first` answered already), and resolves when
 * both answered. `wait` resolves false when the page closed: then `second` does not start.
 */
export const runOneAfterTheOther = async (
    first: { label: string; call: () => Promise<unknown> },
    second: { label: string; call: () => Promise<unknown> },
    delayMs: number,
    wait: (ms: number) => Promise<boolean>,
    clock: Clock = pageClock,
): Promise<OneAfterTheOther> => {
    const groupStart = clock();
    const order: TimedCall[] = [];
    const one: TimedCall = { label: first.label };
    const two: TimedCall = { label: second.label };

    const firstDone = runOne(one, first.call, groupStart, clock, order);
    const goOn = await wait(delayMs);
    const firstAnsweredBeforeSecondStarted = one.answer !== undefined;
    if (goOn) {
        await Promise.all([firstDone, runOne(two, second.call, groupStart, clock, order)]);
    } else {
        two.notStarted = true;
        await firstDone;
    }
    return { ...summary([one, two], order, groupStart, clock), firstAnsweredBeforeSecondStarted };
};
