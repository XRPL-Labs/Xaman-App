package libs.screenfacts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

/**
 * The parts of the Android snapshot that are plain arithmetic (docs/screen-facts.md, "Units"): pixels to
 * layout units, the status bar in the form of iOS, the safe area of one view. The parts that read the system
 * are checked on emulators (the Release-build probe, results in the pull request).
 */
public class ScreenFactsSnapshotTest {

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> map = new HashMap<>();
        for (int index = 0; index < pairs.length; index += 2) {
            map.put((String) pairs[index], pairs[index + 1]);
        }
        return map;
    }

    @Test
    public void pixelsToLayoutUnits() {
        assertEquals(48.0, ScreenFactsSnapshot.dp(126, 2.625), 0.0);
        assertEquals(0.0, ScreenFactsSnapshot.dp(0, 3), 0.0);
        // a density that is not one: the value stays
        assertEquals(126.0, ScreenFactsSnapshot.dp(126, 0), 0.0);
        assertEquals(126.0, ScreenFactsSnapshot.dp(126, -1), 0.0);

        assertEquals(map("x", 0.0, "y", 48.0, "width", 411.0, "height", 800.0),
                ScreenFactsSnapshot.rectDp(map("x", 0.0, "y", 126.0, "width", 1078.875, "height", 2100.0), 2.625));
        assertEquals(map("top", 48.0, "left", 0.0, "bottom", 24.0, "right", 0.0),
                ScreenFactsSnapshot.insetsDp(map("top", 126.0, "left", 0.0, "bottom", 63.0, "right", 0.0), 2.625));
        // a side that the system did not give stays null; no rectangle stays null
        assertEquals(map("x", 0.0, "y", 0.0, "width", null, "height", 100.0),
                ScreenFactsSnapshot.rectDp(map("x", 0.0, "y", 0.0, "width", null, "height", 200.0), 2));
        assertNull(ScreenFactsSnapshot.rectDp(null, 2));
        assertNull(ScreenFactsSnapshot.insetsDp(null, 2));
    }

    @Test
    public void theStatusBarHasTheFormOfIos() {
        Map<String, Object> shown = ScreenFactsSnapshot.statusBar(true, 126, 1080, 2.625);
        assertEquals(false, shown.get("hidden"));
        assertEquals(map("x", 0.0, "y", 0.0, "width", 1080 / 2.625, "height", 48.0), shown.get("frame"));
        assertEquals(126.0, shown.get("heightPx"));

        // hidden: no height, as on iOS; the size that the system keeps for the bar stays in heightPx
        Map<String, Object> hidden = ScreenFactsSnapshot.statusBar(false, 126, 1080, 2.625);
        assertEquals(true, hidden.get("hidden"));
        assertEquals(map("x", 0.0, "y", 0.0, "width", 1080 / 2.625, "height", 0.0), hidden.get("frame"));
        assertEquals(126.0, hidden.get("heightPx"));
    }

    @Test
    public void theSafeAreaOfOneView() {
        // a window of 1080 x 2400 with insets: top 126, bottom 63
        // a view that fills the window: the insets of the window
        assertEquals(map("top", 126.0, "left", 0.0, "bottom", 63.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(0, 126, 0, 63, 0, 0, 1080, 2400, 1080, 2400));
        // a bar at the bottom of the window (y 2200, 200 high): only the bottom
        assertEquals(map("top", 0.0, "left", 0.0, "bottom", 63.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(0, 126, 0, 63, 0, 2200, 1080, 200, 1080, 2400));
        // a view in the middle: no side
        assertEquals(map("top", 0.0, "left", 0.0, "bottom", 0.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(0, 126, 0, 63, 100, 500, 500, 500, 1080, 2400));
        // a view that starts 100 below the top: the part of the top inset that is left
        assertEquals(map("top", 26.0, "left", 0.0, "bottom", 0.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(0, 126, 0, 63, 0, 100, 1080, 500, 1080, 2400));
        // landscape with a cutout on the left (132) and a navigation bar on the right (126)
        assertEquals(map("top", 0.0, "left", 132.0, "bottom", 0.0, "right", 126.0),
                ScreenFactsSnapshot.overlap(132, 0, 126, 0, 0, 0, 2400, 1080, 2400, 1080));
        assertEquals(map("top", 0.0, "left", 32.0, "bottom", 0.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(132, 0, 126, 0, 100, 0, 1000, 1080, 2400, 1080));
        // a view outside the window: never negative
        assertEquals(map("top", 0.0, "left", 0.0, "bottom", 0.0, "right", 0.0),
                ScreenFactsSnapshot.overlap(0, 126, 0, 63, 3000, 3000, 100, 100, 1080, 2400));
    }
}
