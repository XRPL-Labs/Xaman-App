package libs.utils;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The record of the leaves of the front (FrontRecord). The values are static for the process, so each
 * test reads the values that are there first.
 */
public class FrontRecordTest {
    @Test
    public void aLeaveMovesTheCountByOneAndKeepsItsTime() {
        long[] before = FrontRecord.read();
        FrontRecord.leave(1234, 500);
        assertArrayEquals(new long[]{before[0] + 1, 1234, 500}, FrontRecord.read());
    }

    @Test
    public void aReadDoesNotChangeTheRecord() {
        FrontRecord.leave(50, 0);
        long[] first = FrontRecord.read();
        assertArrayEquals(first, FrontRecord.read());
        assertArrayEquals(first, FrontRecord.read());
    }

    @Test
    public void theTimeIsTheOneOfTheLastLeave() {
        long[] before = FrontRecord.read();
        FrontRecord.leave(100, 0);
        FrontRecord.leave(160, 0);
        FrontRecord.leave(161, 7000);
        long[] after = FrontRecord.read();
        assertEquals(before[0] + 3, after[0]);
        assertEquals(161, after[1]);
        assertEquals(7000, after[2]);
    }

    @Test
    public void theReturnedArrayIsACopy() {
        FrontRecord.leave(7, 0);
        long[] read = FrontRecord.read();
        read[0] = -5;
        read[1] = -5;
        assertEquals(7, FrontRecord.read()[1]);
    }

    @Test
    public void leavesFromManyThreadsAreAllCounted() throws InterruptedException {
        long before = FrontRecord.read()[0];
        Thread[] threads = new Thread[8];
        for (int i = 0; i < threads.length; i++) {
            threads[i] = new Thread(() -> {
                for (int n = 0; n < 500; n++) {
                    FrontRecord.leave(n, 0);
                }
            });
            threads[i].start();
        }
        for (Thread thread : threads) {
            thread.join();
        }
        assertEquals(before + 8 * 500, FrontRecord.read()[0]);
    }

    @Test
    public void theTimeAsleepIsTheElapsedRealTimeMinusTheUptime() {
        assertEquals(0, FrontRecord.asleep(5000, 5000));
        assertEquals(3_600_000, FrontRecord.asleep(3_605_000, 5000));
        // the two clocks are read one after the other: a small negative difference is "not asleep"
        assertEquals(0, FrontRecord.asleep(5000, 5003));
    }

    // FrontWatch is what the host activity calls: only its pause is a leave.
    private static FrontWatch watch(long elapsedMs, long uptimeMs) {
        return new FrontWatch(new FrontWatch.Clocks() {
            @Override
            public long elapsedRealtime() {
                return elapsedMs;
            }

            @Override
            public long uptimeMillis() {
                return uptimeMs;
            }
        });
    }

    @Test
    public void thePauseOfTheHostActivityWritesTheRecord() {
        long before = FrontRecord.read()[0];
        watch(90_500, 90_500).onHostPause();
        assertArrayEquals(new long[]{before + 1, 90, 0}, FrontRecord.read());
    }

    @Test
    public void aPauseThatIsHandledAfterASleepKeepsTheTimeAsleep() {
        long before = FrontRecord.read()[0];
        // the device slept for an hour before the pause was handled
        watch(3_690_500, 90_500).onHostPause();
        assertArrayEquals(new long[]{before + 1, 3690, 3_600_000}, FrontRecord.read());
    }

    @Test
    public void aResumeAndTheEndOfTheActivityAreNoLeave() {
        long[] before = FrontRecord.read();
        FrontWatch watch = watch(1000, 1000);
        watch.onHostResume();
        watch.onHostDestroy();
        assertArrayEquals(before, FrontRecord.read());
    }
}
