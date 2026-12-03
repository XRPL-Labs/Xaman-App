package libs.screenfacts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * The hinge angle and the cheap first look of the Android module, and the texts that the non-SDK check takes
 * (docs/screen-facts.md, "The change event" and "Read by name").
 */
public class ScreenFactsLookStateTest {

    // ---- the hinge angle ----

    @Test
    public void theHingeAngleIsAFactOnlyWhileTheSensorIsOn() {
        ScreenFactsLookState state = new ScreenFactsLookState();
        assertNull(state.hingeAngle());
        // a value before the module listens is not kept
        state.sensorValue(90f);
        assertNull(state.hingeAngle());

        state.setSensorOn(true);
        assertNull(state.hingeAngle());
        state.sensorValue(120f);
        assertEquals(Float.valueOf(120f), state.hingeAngle());
        state.sensorValue(60f);
        assertEquals(Float.valueOf(60f), state.hingeAngle());

        // the last listener goes, or the app leaves the front: no old angle as the angle of now
        state.setSensorOn(false);
        assertNull(state.hingeAngle());
        // a value that was on its way when the sensor stopped
        state.sensorValue(61f);
        assertNull(state.hingeAngle());

        // the sensor starts again: no angle until it tells one
        state.setSensorOn(true);
        assertNull(state.hingeAngle());
        state.sensorValue(180f);
        assertEquals(Float.valueOf(180f), state.hingeAngle());
    }

    // ---- the cheap first look ----

    @Test
    public void aLayoutPassWithTheSameWindowNeedsNoSnapshot() {
        ScreenFactsLookState state = new ScreenFactsLookState();
        Object window = new Object();
        Object insets = Arrays.asList(142, 0, 63, 0);
        Object configuration = Arrays.asList("portrait", 411, 923);

        // the first look has nothing to compare with
        assertFalse(state.layoutIsSame(window, 0, 0, 1080, 2424, insets, configuration));
        // the same values (equal objects, not the same objects): a key that the user types
        assertTrue(state.layoutIsSame(window, 0, 0, 1080, 2424, Arrays.asList(142, 0, 63, 0), Arrays.asList("portrait", 411, 923)));
        assertTrue(state.layoutIsSame(window, 0, 0, 1080, 2424, insets, configuration));

        // each value that a layout pass can change: not the same once, then the same again
        assertFalse(state.layoutIsSame(window, 0, 1225, 1080, 2424, insets, configuration));
        assertTrue(state.layoutIsSame(window, 0, 1225, 1080, 2424, insets, configuration));
        assertFalse(state.layoutIsSame(window, 10, 1225, 1080, 2424, insets, configuration));
        assertFalse(state.layoutIsSame(window, 10, 1225, 1080, 1199, insets, configuration));
        assertFalse(state.layoutIsSame(window, 10, 1225, 540, 1199, insets, configuration));
        // the keyboard comes: other insets
        assertFalse(state.layoutIsSame(window, 10, 1225, 540, 1199, Arrays.asList(142, 0, 883, 0), configuration));
        assertTrue(state.layoutIsSame(window, 10, 1225, 540, 1199, Arrays.asList(142, 0, 883, 0), configuration));
        // another configuration
        assertFalse(state.layoutIsSame(window, 10, 1225, 540, 1199, Arrays.asList(142, 0, 883, 0), Arrays.asList("landscape", 923, 411)));
        // insets or a configuration that go or come
        assertFalse(state.layoutIsSame(window, 10, 1225, 540, 1199, null, Arrays.asList("landscape", 923, 411)));
        assertTrue(state.layoutIsSame(window, 10, 1225, 540, 1199, null, Arrays.asList("landscape", 923, 411)));
        assertFalse(state.layoutIsSame(window, 10, 1225, 540, 1199, insets, null));
        assertTrue(state.layoutIsSame(window, 10, 1225, 540, 1199, insets, null));

        // another window object (another activity), also with the same numbers
        assertFalse(state.layoutIsSame(new Object(), 10, 1225, 540, 1199, insets, null));
        // no window: never the same, and nothing to compare with after it
        assertFalse(state.layoutIsSame(null, 0, 0, 0, 0, null, null));
        assertFalse(state.layoutIsSame(null, 0, 0, 0, 0, null, null));
        assertFalse(state.layoutIsSame(window, 0, 0, 1080, 2424, insets, configuration));
        assertTrue(state.layoutIsSame(window, 0, 0, 1080, 2424, insets, configuration));

        // forgotten (the listener went, or the window is observed again): a full look next
        state.forgetLayout();
        assertFalse(state.layoutIsSame(window, 0, 0, 1080, 2424, insets, configuration));
    }

    @Test
    public void aSkippedLookCountsForTheIntervalButIsNoLook() {
        ScreenFactsChangeGate gate = new ScreenFactsChangeGate(100, 400, 10.0);
        gate.setListening(true);
        assertEquals(0, gate.signalAt(1000));
        gate.skipCheckAt(1000);
        assertEquals(0, gate.checks());
        assertEquals(0, gate.events());
        // the next signal waits for the rest of the interval, and a look can be planned again
        assertEquals(60, gate.signalAt(1040));
        assertEquals(-1, gate.signalAt(1050));
        assertTrue(gate.beginCheckAt(1100));
        assertEquals(1, gate.checks());

        // a key at each 400 ms for one minute, all skipped: no look at all
        ScreenFactsChangeGate typing = new ScreenFactsChangeGate(100, 400, 10.0);
        typing.setListening(true);
        for (int key = 0; key < 150; key++) {
            long now = 5000 + key * 400L;
            assertEquals(0, typing.signalAt(now));
            typing.skipCheckAt(now);
        }
        assertEquals(150, typing.signals());
        assertEquals(0, typing.checks());

        // without a listener a skip changes nothing
        ScreenFactsChangeGate idle = new ScreenFactsChangeGate(100, 400, 10.0);
        idle.skipCheckAt(1000);
        idle.setListening(true);
        assertEquals(0, idle.signalAt(1001));
    }

    // ---- the non-SDK check: which report is about a look-up ----

    public static class Base {
        public int getBase() {
            return 1;
        }
    }

    public interface Named {
        String getName();
    }

    public static class Thing extends Base implements Named {
        @Override
        public String getName() {
            return "thing";
        }
    }

    @Test
    public void aReportCountsOnlyForTheClassAndTheMemberOfTheLookUp() {
        String thing = "L" + Thing.class.getName().replace('.', '/') + ";";
        String base = "L" + Base.class.getName().replace('.', '/') + ";";
        String named = "L" + Named.class.getName().replace('.', '/') + ";";
        Set<String> classes = ScreenFactsNonSdkCheck.classDescriptors(Thing.class);
        assertTrue(classes.containsAll(Arrays.asList(thing, base, named, "Ljava/lang/Object;")));
        assertEquals(4, classes.size());

        assertEquals(new HashSet<>(Arrays.asList("type", "getType", "isType")), ScreenFactsNonSdkCheck.memberNames("type"));
        assertEquals(new HashSet<>(Arrays.asList("getType", "getGetType", "isGetType")), ScreenFactsNonSdkCheck.memberNames("getType"));
        assertEquals(Collections.emptySet(), ScreenFactsNonSdkCheck.memberNames(""));

        Set<String> members = ScreenFactsNonSdkCheck.memberNames("type");
        // a method and a field of the class, of its superclass and of its interface
        assertTrue(ScreenFactsNonSdkCheck.isAbout(thing + "->getType()I", classes, members));
        assertTrue(ScreenFactsNonSdkCheck.isAbout(thing + "->type:I", classes, members));
        assertTrue(ScreenFactsNonSdkCheck.isAbout(base + "->isType()Z", classes, members));
        assertTrue(ScreenFactsNonSdkCheck.isAbout(named + "->getType()Ljava/lang/String;", classes, members));
        assertTrue(ScreenFactsNonSdkCheck.isAbout("Reflection: " + thing + "->getType()I", classes, members));

        // another member of the same class, a name that only starts the same, another class, another library
        assertFalse(ScreenFactsNonSdkCheck.isAbout(thing + "->getOwnerUid()I", classes, members));
        assertFalse(ScreenFactsNonSdkCheck.isAbout(thing + "->getTypes()I", classes, members));
        assertFalse(ScreenFactsNonSdkCheck.isAbout(thing + "->mType:I", classes, members));
        assertFalse(ScreenFactsNonSdkCheck.isAbout("Landroid/app/ActivityThread;->getType()I", classes, members));
        assertFalse(ScreenFactsNonSdkCheck.isAbout("Lcom/other/Library;->type:I", classes, members));

        // a text of another form is "not about it" here; the check itself then takes the report (it fails closed)
        for (String text : new String[]{null, "", "getType", "->getType()I", "android.view.Display.getType", thing}) {
            assertFalse(String.valueOf(text), ScreenFactsNonSdkCheck.isAbout(text, classes, members));
            assertFalse(String.valueOf(text), ScreenFactsNonSdkCheck.hasForm(text));
        }
        assertTrue(ScreenFactsNonSdkCheck.hasForm(thing + "->getOwnerUid()I"));
        assertTrue(ScreenFactsNonSdkCheck.hasForm("Lcom/other/Library;->type:I"));
    }

    // ---- names that are not given ----

    @Test
    public void theSimCodesOfTheConfigurationAreNotGiven() {
        for (String name : new String[]{"mcc", "mnc", "MCC", "Mnc", "getMcc", "getMnc", "isMcc", "hasMnc"}) {
            assertTrue(name, ScreenFactsReader.isDenied("configuration", name));
        }
        // other names of the configuration, and the same names on a root that does not have them
        for (String name : new String[]{"screenWidthDp", "smallestScreenWidthDp", "fontScale", "orientation", "m", "mccx", "locale"}) {
            assertFalse(name, ScreenFactsReader.isDenied("configuration", name));
        }
        assertFalse(ScreenFactsReader.isDenied("display", "mcc"));
        assertFalse(ScreenFactsReader.isDenied("window", "mnc"));
        // not a name, not a root
        assertFalse(ScreenFactsReader.isDenied("configuration", null));
        assertFalse(ScreenFactsReader.isDenied("configuration", 42));
        assertFalse(ScreenFactsReader.isDenied(null, "mcc"));
        assertFalse(ScreenFactsReader.isDenied(42, "mcc"));
    }
}
