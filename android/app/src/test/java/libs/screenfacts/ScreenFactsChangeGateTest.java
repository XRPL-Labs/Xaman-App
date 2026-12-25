package libs.screenfacts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The rules of the change event (docs/screen-facts.md, "The change event"): when the module looks, and when
 * a look gives an event. The same cases as in ios/XamanTests/ScreenFactsTest.m.
 */
public class ScreenFactsChangeGateTest {

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> map = new HashMap<>();
        for (int index = 0; index < pairs.length; index += 2) {
            map.put((String) pairs[index], pairs[index + 1]);
        }
        return map;
    }

    private static Map<String, Object> hinge(double degrees) {
        return map("sensorName", "hinge", "angleDegrees", degrees);
    }

    private static Map<String, Object> facts(double window, Map<String, Object> hinge) {
        return map("seq", 1.0, "window", map("a", window), "configuration", map("b", 1.0), "hinge", hinge);
    }

    private static ScreenFactsChangeGate gate() {
        return new ScreenFactsChangeGate(100, 400, 10.0);
    }

    private static List<String> changed(Map<String, Object> before, Map<String, Object> after) {
        return ScreenFactsChangeGate.changedGroups(before, after, 10.0);
    }

    private static Object changedOf(Map<String, Object> event) {
        return event == null ? null : event.get("changed");
    }

    @Test
    public void changedGroups() {
        Map<String, Object> one = facts(1, hinge(90));
        // the sequence number and the list of an event are not compared
        Map<String, Object> same = facts(1, hinge(90));
        same.put("seq", 9.0);
        same.put("changed", Collections.singletonList("window"));
        assertEquals(Collections.emptyList(), changed(one, same));
        assertEquals(Collections.singletonList("window"), changed(one, facts(2, hinge(90))));
        // no snapshot before: every group, sorted
        assertEquals(Arrays.asList("configuration", "hinge", "window"), changed(null, one));
        // a group that one side does not have
        Map<String, Object> more = facts(1, hinge(90));
        more.put("insetsPx", map());
        assertEquals(Collections.singletonList("insetsPx"), changed(one, more));
        assertEquals(Collections.singletonList("insetsPx"), changed(more, one));

        // the hinge: a move below the step is no change, from the step it is one, in both directions
        assertEquals(Collections.emptyList(), changed(one, facts(1, hinge(99.9))));
        assertEquals(Collections.emptyList(), changed(one, facts(1, hinge(80.1))));
        assertEquals(Collections.singletonList("hinge"), changed(one, facts(1, hinge(100))));
        assertEquals(Collections.singletonList("hinge"), changed(one, facts(1, hinge(80))));
        // another sensor, an angle that comes or goes, a hinge that comes or goes: a change
        Map<String, Object> other = map("sensorName", "other", "angleDegrees", 90.0);
        Map<String, Object> noAngle = map("sensorName", "hinge", "angleDegrees", null);
        assertEquals(Collections.singletonList("hinge"), changed(one, facts(1, other)));
        assertEquals(Collections.singletonList("hinge"), changed(one, facts(1, noAngle)));
        assertEquals(Collections.singletonList("hinge"), changed(facts(1, noAngle), one));
        assertEquals(Collections.emptyList(), changed(facts(1, noAngle), facts(1, noAngle)));
        assertEquals(Collections.singletonList("hinge"), changed(one, facts(1, null)));
        assertEquals(Collections.singletonList("hinge"), changed(facts(1, null), one));
        assertEquals(Collections.emptyList(), changed(facts(1, null), facts(1, null)));
    }

    @Test
    public void withoutAListenerNothingHappens() {
        ScreenFactsChangeGate gate = gate();
        assertEquals(-1, gate.signalAt(1000));
        assertFalse(gate.beginCheckAt(1000));
        assertFalse(gate.planSettle());
        assertFalse(gate.beginSettleCheckAt(1000));
        assertNull(gate.eventFor(facts(1, null)));
        assertEquals(1, gate.signals());
        assertEquals(0, gate.checks());
        assertEquals(0, gate.events());
    }

    @Test
    public void theFirstListenerGetsAnEventAndTheSameSnapshotGivesNoSecond() {
        ScreenFactsChangeGate gate = gate();
        gate.setListening(true);
        assertEquals(0, gate.signalAt(1000));
        assertTrue(gate.beginCheckAt(1000));
        Map<String, Object> snapshot = facts(1, null);
        Map<String, Object> event = gate.eventFor(snapshot);
        assertEquals(Arrays.asList("configuration", "hinge", "window"), changedOf(event));
        assertEquals(map("a", 1.0), event.get("window"));
        // the snapshot itself is not changed
        assertFalse(snapshot.containsKey("changed"));

        // the same facts again (another sequence number): no event
        Map<String, Object> again = facts(1, null);
        again.put("seq", 2.0);
        assertNull(gate.eventFor(again));
        // a change: an event with the group that changed
        assertEquals(Collections.singletonList("window"), changedOf(gate.eventFor(facts(2, null))));
        assertNull(gate.eventFor(facts(2, null)));
        assertEquals(2, gate.events());
    }

    @Test
    public void theLooksAreLimited() {
        ScreenFactsChangeGate gate = gate();
        gate.setListening(true);
        // a burst of signals in one moment: one look
        assertEquals(0, gate.signalAt(10000));
        for (int index = 0; index < 50; index++) {
            assertEquals(-1, gate.signalAt(10000));
        }
        assertTrue(gate.beginCheckAt(10000));
        // a signal just after a look: the next look waits for the rest of the interval
        assertEquals(70, gate.signalAt(10030));
        assertEquals(-1, gate.signalAt(10050));
        assertTrue(gate.beginCheckAt(10100));
        // a signal long after a look: at once
        assertEquals(0, gate.signalAt(20000));
        assertTrue(gate.beginCheckAt(20000));

        // a layout pass at each frame for one second (an animation): at most one look per interval
        ScreenFactsChangeGate animated = gate();
        animated.setListening(true);
        long lookAt = -1;
        for (int frame = 0; frame <= 60; frame++) {
            long now = 100000 + Math.round(frame * 1000.0 / 60.0);
            if (lookAt >= 0 && now >= lookAt) {
                assertTrue(animated.beginCheckAt(lookAt));
                lookAt = -1;
            }
            long wait = animated.signalAt(now);
            if (wait >= 0) {
                lookAt = now + wait;
            }
        }
        assertEquals(61, animated.signals());
        assertTrue(String.valueOf(animated.checks()), animated.checks() <= 11 && animated.checks() >= 9);
    }

    @Test
    public void theSettleLookComesOncePerBurst() {
        ScreenFactsChangeGate gate = gate();
        gate.setListening(true);
        assertEquals(400, gate.settleDelayMs());
        assertEquals(0, gate.signalAt(1000));
        assertTrue(gate.beginCheckAt(1000));
        assertTrue(gate.planSettle());
        // more looks before the settle look runs: no second settle look
        assertTrue(gate.signalAt(1200) >= 0);
        assertTrue(gate.beginCheckAt(1200));
        assertFalse(gate.planSettle());
        assertTrue(gate.beginSettleCheckAt(1400));
        assertEquals(3, gate.checks());
        // the settle look counts for the interval too
        assertEquals(50, gate.signalAt(1450));
        assertTrue(gate.beginCheckAt(1500));
        assertTrue(gate.planSettle());
    }

    @Test
    public void aListenerThatComesAgainGetsAFirstEvent() {
        ScreenFactsChangeGate gate = gate();
        gate.setListening(true);
        assertNotNull(gate.eventFor(facts(1, null)));
        assertNull(gate.eventFor(facts(1, null)));

        // the last listener goes: planned looks do nothing
        assertEquals(0, gate.signalAt(5000));
        assertTrue(gate.planSettle());
        gate.setListening(false);
        assertFalse(gate.isListening());
        assertFalse(gate.beginCheckAt(5000));
        assertFalse(gate.beginSettleCheckAt(5400));
        assertNull(gate.eventFor(facts(2, null)));

        // a listener comes again, with the same facts as the last event: a first event with every group
        gate.setListening(true);
        assertTrue(gate.signalAt(6000) >= 0);
        assertTrue(gate.beginCheckAt(6000));
        assertEquals(Arrays.asList("configuration", "hinge", "window"), changedOf(gate.eventFor(facts(1, null))));
        assertNull(gate.eventFor(facts(1, null)));
    }

    @Test
    public void theHingeAngleGoesInSteps() {
        ScreenFactsChangeGate gate = gate();
        gate.setListening(true);
        assertNotNull(gate.eventFor(facts(1, hinge(90))));
        // the angle moves around a value: no event (no flood at the edge of a step)
        for (double degrees : new double[]{89.9, 90.1, 95, 99.9, 85, 80.1, 90}) {
            assertNull(String.valueOf(degrees), gate.eventFor(facts(1, hinge(degrees))));
        }
        // a full step from the angle of the last hinge event: one event, and the next step counts from there
        assertEquals(Collections.singletonList("hinge"), changedOf(gate.eventFor(facts(1, hinge(100)))));
        assertNull(gate.eventFor(facts(1, hinge(91))));
        assertNull(gate.eventFor(facts(1, hinge(109))));
        assertEquals(hinge(110), gate.eventFor(facts(1, hinge(110))).get("hinge"));

        // an event for another group has the angle of now, but the hinge still counts from the last hinge event:
        // small steps add up to a hinge change
        Map<String, Object> other = gate.eventFor(facts(2, hinge(116)));
        assertEquals(Collections.singletonList("window"), changedOf(other));
        assertEquals(hinge(116), other.get("hinge"));
        assertNull(gate.eventFor(facts(2, hinge(119))));
        assertEquals(Arrays.asList("hinge", "window"), changedOf(gate.eventFor(facts(3, hinge(120)))));

        // a phone that opens from 0 to 180 degrees in steps of 1: 18 events after the first
        ScreenFactsChangeGate opening = gate();
        opening.setListening(true);
        assertNotNull(opening.eventFor(facts(1, hinge(0))));
        for (int degrees = 1; degrees <= 180; degrees++) {
            opening.eventFor(facts(1, hinge(degrees)));
        }
        assertEquals(19, opening.events());
    }
}
