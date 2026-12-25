/**
 * Feature test, Vault store: the calls at the same time and one after the other (timing.ts).
 */
import { runOneAfterTheOther, runTogether } from '../timing';

const deferred = () => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (error: unknown) => void = () => {};
    const promise = new Promise((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
};

// a clock that the test moves
const makeClock = () => {
    let time = 0;
    const move = (ms: number) => {
        time += ms;
    };
    return { clock: () => time, move };
};

describe('timing.ts of the Vault store test page', () => {
    it('runTogether: starts every call before any answer, and gives the order and the time of each', async () => {
        const { clock, move } = makeClock();
        const calls = [deferred(), deferred(), deferred()];
        const started: number[] = [];
        const group = runTogether(
            calls.map((call, index) => ({
                label: `call ${index + 1}`,
                call: () => {
                    started.push(index);
                    return call.promise;
                },
            })),
            clock,
        );
        expect(started).toEqual([0, 1, 2]);

        move(30);
        calls[1].resolve('two');
        await Promise.resolve();
        move(20);
        calls[2].reject(undefined);
        await Promise.resolve();
        move(10);
        calls[0].reject(new Error('one'));

        const result = await group;
        expect(result.answerOrder).toEqual(['call 2', 'call 3', 'call 1']);
        expect(result.totalMs).toBe(60);
        expect(result.calls[1]).toEqual({ label: 'call 2', startedAtMs: 0, ms: 30, answer: 1, result: 'two' });
        // a rejection without a value is still an error
        expect(result.calls[2]).toEqual({ label: 'call 3', startedAtMs: 0, ms: 50, answer: 2, error: 'undefined' });
        expect(result.calls[0].error).toEqual(new Error('one'));
        expect(result.calls[0].answer).toBe(3);
    });

    it('runOneAfterTheOther: the second call starts after the wait, also when the first answered already', async () => {
        const { clock, move } = makeClock();
        const second = jest.fn(() => Promise.resolve('second'));
        const wait = jest.fn(async (ms: number) => {
            move(ms);
            return true;
        });

        const result = await runOneAfterTheOther(
            { label: 'first', call: () => Promise.resolve('first') },
            { label: 'second', call: second },
            1500,
            wait,
            clock,
        );
        expect(wait.mock.calls).toEqual([[1500]]);
        expect(second).toHaveBeenCalledTimes(1);
        expect(result.firstAnsweredBeforeSecondStarted).toBe(true);
        expect(result.answerOrder).toEqual(['first', 'second']);
        expect(result.calls[1].startedAtMs).toBe(1500);
    });

    it('runOneAfterTheOther: the second answers first; no second call when the page closed', async () => {
        const first = deferred();
        const second = jest.fn(() => Promise.reject(new Error('NOT_AVAILABLE')));

        const running = runOneAfterTheOther(
            { label: 'first', call: () => first.promise },
            { label: 'second', call: second },
            10,
            () => Promise.resolve(true),
        );
        await new Promise((done) => {
            setTimeout(done, 0);
        });
        first.resolve('value');
        const result = await running;
        expect(result.firstAnsweredBeforeSecondStarted).toBe(false);
        expect(result.answerOrder).toEqual(['second', 'first']);

        const closed = await runOneAfterTheOther(
            { label: 'first', call: () => Promise.resolve('value') },
            { label: 'second', call: second },
            10,
            () => Promise.resolve(false),
        );
        expect(second).toHaveBeenCalledTimes(1);
        expect(closed.calls[1]).toEqual({ label: 'second', notStarted: true });
        expect(closed.answerOrder).toEqual(['first']);
    });
});
