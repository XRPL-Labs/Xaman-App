import { isUserInApp, setUserInApp, showWhenUserInApp, waitingLine, whenUserInApp } from '../lockGate';

const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('lock gate', () => {
    it('"not known" counts as locked: closed from the start, until the lock service opens it', () => {
        // (jest.setup.js opens the gate for the tests of other code: this is the module as the app loads it)
        jest.isolateModules(() => {
            const fresh = jest.requireActual('../lockGate');
            expect(fresh.isUserInApp()).toBe(false);
            fresh.setUserInApp(true);
            expect(fresh.isUserInApp()).toBe(true);
        });
        // the tests of other code run with the gate open
        expect(isUserInApp()).toBe(true);
    });

    describe('closed', () => {
        beforeEach(() => {
            setUserInApp(false);
        });
        afterEach(() => {
            setUserInApp(true);
        });

        it('a waiter waits until the lock service opens it', async () => {
            expect(isUserInApp()).toBe(false);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });

        it('resolves at once when the user is in the app', async () => {
            setUserInApp(true);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });

        it('releases every waiter one time, in the order of the requests, and not again', async () => {
            const order: number[] = [];
            whenUserInApp().then(() => order.push(1));
            whenUserInApp().then(() => order.push(2));
            setUserInApp(false);
            await flush();
            expect(order).toEqual([]);
            setUserInApp(true);
            await flush();
            expect(order).toEqual([1, 2]);
            setUserInApp(false);
            setUserInApp(true);
            await flush();
            expect(order).toEqual([1, 2]);
        });

        it('a gate that opens and closes again in the same turn releases nobody', async () => {
            const done = jest.fn();
            whenUserInApp().then(done);
            setUserInApp(true);
            setUserInApp(false);
            await flush();
            expect(done).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });

        describe('a line of work of one kind (the links, the opened notifications)', () => {
            it('runs the pieces that waited one after the other, in the order they came', async () => {
                const line = waitingLine();
                const order: string[] = [];
                let endFirst: () => void = () => undefined;
                const first = line(
                    () =>
                        new Promise<void>((resolve) => {
                            order.push('first starts');
                            endFirst = () => {
                                order.push('first ends');
                                resolve();
                            };
                        }),
                );
                const second = line(() => {
                    order.push('second starts');
                });
                await flush();
                expect(order).toEqual([]);
                setUserInApp(true);
                await flush();
                // the second one does not start while the first one runs (also when it is the faster one)
                expect(order).toEqual(['first starts']);
                endFirst();
                await Promise.all([first, second]);
                expect(order).toEqual(['first starts', 'first ends', 'second starts']);
            });

            it('a piece that fails does not stop the next one, and gives its error to its caller', async () => {
                const line = waitingLine();
                const second = jest.fn();
                const failed = line(() => {
                    throw new Error('no');
                });
                const next = line(second);
                setUserInApp(true);
                await expect(failed).rejects.toThrow('no');
                await next;
                expect(second).toHaveBeenCalledTimes(1);
            });

            it('a piece that does not end keeps the line for 15 s at most', async () => {
                jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
                try {
                    const line = waitingLine();
                    const second = jest.fn();
                    line(() => new Promise<void>(() => {}));
                    line(second);
                    setUserInApp(true);
                    await flush();
                    expect(second).not.toHaveBeenCalled();
                    jest.advanceTimersByTime(15000);
                    await flush();
                    expect(second).toHaveBeenCalledTimes(1);
                } finally {
                    jest.useRealTimers();
                }
            });

            it('the app locks again before the next piece starts: that piece waits for the next unlock', async () => {
                const line = waitingLine();
                const second = jest.fn();
                const first = line(() => {
                    setUserInApp(false);
                });
                line(second);
                setUserInApp(true);
                await first;
                await flush();
                expect(second).not.toHaveBeenCalled();
                setUserInApp(true);
                await flush();
                expect(second).toHaveBeenCalledTimes(1);
            });
        });

        describe('something to show, one per kind', () => {
            it('the first one of a kind waits and is shown; the same kind again in that time gets false', async () => {
                const show = jest.fn(async () => 'shown');
                const again = jest.fn(async () => 'shown again');
                const other = jest.fn(async () => 'other');
                const first = showWhenUserInApp('overlay A', show);
                const second = showWhenUserInApp('overlay A', again);
                const third = showWhenUserInApp('overlay B', other);
                await expect(second).resolves.toBe(false);
                expect(show).not.toHaveBeenCalled();
                setUserInApp(true);
                await expect(first).resolves.toBe('shown');
                await expect(third).resolves.toBe('other');
                expect(again).not.toHaveBeenCalled();
                // after it was shown, the kind can wait again
                setUserInApp(false);
                const later = showWhenUserInApp('overlay A', again);
                setUserInApp(true);
                await expect(later).resolves.toBe('shown again');
            });
        });

        it('a waiter that comes while the gate is closed again waits for the next opening', async () => {
            setUserInApp(true);
            setUserInApp(false);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });
    });
});
