package libs.screenfacts;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Decides when the screen facts module looks at the screen again, and when a look gives a change event.
 * Plain Java with no clock of its own: the module gives the time, so the JVM tests cover the rules.
 * The same rules as ScreenFactsChangeGate.m on iOS (docs/screen-facts.md, "The change event").
 *
 * - The system gives many signals for one change. A look is at most once per `minimumIntervalMs` (from the
 *   look before it), and one more look comes `settleDelayMs` after a signal.
 * - A look gives an event only when the snapshot differs from the one of the last event.
 * - The hinge angle counts as a change only when it is `hingeStepDegrees` or more away from the angle of the
 *   last event that told a hinge change.
 * - The first look after the first listener always gives an event. When the last listener goes, the gate
 *   forgets the last event: a listener that comes later gets a first event again.
 *
 * One thread (the UI thread of the module).
 */
final class ScreenFactsChangeGate {
    private final long minimumIntervalMs;
    private final long settleDelayMs;
    private final double hingeStepDegrees;

    private boolean listening;
    private boolean checkPlanned;
    private boolean settlePlanned;
    private boolean hasLastCheck;
    private long lastCheckAt;
    private Map<String, Object> lastSent;

    private long signals;
    private long checks;
    private long events;

    ScreenFactsChangeGate(long minimumIntervalMs, long settleDelayMs, double hingeStepDegrees) {
        this.minimumIntervalMs = minimumIntervalMs;
        this.settleDelayMs = settleDelayMs;
        this.hingeStepDegrees = hingeStepDegrees;
    }

    long settleDelayMs() {
        return settleDelayMs;
    }

    boolean isListening() {
        return listening;
    }

    long signals() {
        return signals;
    }

    long checks() {
        return checks;
    }

    long events() {
        return events;
    }

    /** The first listener came (true) or the last one went (false). */
    void setListening(boolean listening) {
        this.listening = listening;
        if (!listening) {
            // a listener that comes later gets a first event again
            lastSent = null;
            checkPlanned = false;
            settlePlanned = false;
        }
    }

    /**
     * A signal of the system at `now`. Answer: the time to wait before the look (0 or more), or -1 when no
     * look is to be planned (no listener, or a look is planned already).
     */
    long signalAt(long now) {
        signals += 1;
        if (!listening || checkPlanned) {
            return -1;
        }
        checkPlanned = true;
        if (!hasLastCheck) {
            return 0;
        }
        return Math.max(0, minimumIntervalMs - (now - lastCheckAt));
    }

    /** The planned look runs at `now`. False when there is no listener any more (do not build a snapshot). */
    boolean beginCheckAt(long now) {
        checkPlanned = false;
        return countCheck(now);
    }

    /**
     * The planned look runs at `now`, and the module saw without a snapshot that nothing changed (Android: only
     * layout passes asked for the look, and the window is the same). It counts for the interval, not as a look.
     */
    void skipCheckAt(long now) {
        checkPlanned = false;
        if (listening) {
            hasLastCheck = true;
            lastCheckAt = now;
        }
    }

    /** True (once) when the module must plan the look that comes `settleDelayMs` after a signal. */
    boolean planSettle() {
        if (!listening || settlePlanned) {
            return false;
        }
        settlePlanned = true;
        return true;
    }

    boolean beginSettleCheckAt(long now) {
        settlePlanned = false;
        return countCheck(now);
    }

    private boolean countCheck(long now) {
        if (!listening) {
            return false;
        }
        hasLastCheck = true;
        lastCheckAt = now;
        checks += 1;
        return true;
    }

    /**
     * The snapshot of a look. Answer: the body of the event (the snapshot with `changed`: the names of its
     * top-level groups that differ from the last event, sorted; all groups for the first event), or null when
     * nothing changed.
     */
    Map<String, Object> eventFor(Map<String, Object> snapshot) {
        if (!listening || snapshot == null) {
            return null;
        }
        List<String> changed = changedGroups(lastSent, snapshot, hingeStepDegrees);
        if (changed.isEmpty()) {
            return null;
        }
        // the hinge is compared with the hinge of the last event that told a hinge change: many small steps
        // then add up to a change
        Map<String, Object> kept = new HashMap<>(snapshot);
        if (lastSent != null && !changed.contains("hinge") && lastSent.containsKey("hinge")) {
            kept.put("hinge", lastSent.get("hinge"));
        }
        lastSent = kept;
        events += 1;
        Map<String, Object> body = new HashMap<>(snapshot);
        body.put("changed", new ArrayList<Object>(changed));
        return body;
    }

    /**
     * The names of the top-level groups that differ between two snapshots, sorted. `seq` and `changed` are not
     * compared. The hinge angle differs only from `hingeStepDegrees`.
     */
    static List<String> changedGroups(Map<String, Object> before, Map<String, Object> after, double hingeStepDegrees) {
        Set<String> names = new HashSet<>(after.keySet());
        if (before != null) {
            names.addAll(before.keySet());
        }
        names.remove("seq");
        names.remove("changed");
        List<String> changed = new ArrayList<>();
        for (String name : names) {
            if (before == null) {
                changed.add(name);
                continue;
            }
            Object old = before.get(name);
            Object now = after.get(name);
            boolean differs = "hinge".equals(name)
                    ? hingeDiffers(old, now, hingeStepDegrees)
                    : !(old == null ? now == null : old.equals(now));
            if (differs) {
                changed.add(name);
            }
        }
        Collections.sort(changed);
        return changed;
    }

    @SuppressWarnings("unchecked")
    private static boolean hingeDiffers(Object before, Object after, double step) {
        boolean hasBefore = before instanceof Map;
        boolean hasAfter = after instanceof Map;
        if (!hasBefore || !hasAfter) {
            return hasBefore != hasAfter;
        }
        Map<String, Object> restBefore = new HashMap<>((Map<String, Object>) before);
        Map<String, Object> restAfter = new HashMap<>((Map<String, Object>) after);
        Object angleBefore = restBefore.remove("angleDegrees");
        Object angleAfter = restAfter.remove("angleDegrees");
        if (!restBefore.equals(restAfter)) {
            return true;
        }
        boolean numberBefore = angleBefore instanceof Number;
        boolean numberAfter = angleAfter instanceof Number;
        if (!numberBefore || !numberAfter) {
            return numberBefore != numberAfter;
        }
        return Math.abs(((Number) angleAfter).doubleValue() - ((Number) angleBefore).doubleValue()) >= step;
    }
}
