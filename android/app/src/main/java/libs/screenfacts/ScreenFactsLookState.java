package libs.screenfacts;

/**
 * Two small pieces of state of the screen facts module, in plain Java so that the JVM tests cover them
 * (docs/screen-facts.md, "The change event").
 *
 * Hinge: the last angle of the hinge sensor. It is a fact only while the module listens to the sensor: when the
 * sensor stops (the last JS listener goes, or the app leaves the front) the angle is forgotten, so a snapshot
 * never gives an old angle as the angle of now.
 *
 * Layout: what a layout pass of the window can change (the place and size of the window, its insets, the
 * configuration). A layout signal whose values are those of the look before needs no full snapshot.
 *
 * One thread (the UI thread of the module).
 */
final class ScreenFactsLookState {
    private boolean sensorOn;
    private Float hingeAngle;

    private boolean hasLayout;
    private Object layoutOwner;
    private int x;
    private int y;
    private int width;
    private int height;
    private Object insets;
    private Object configuration;

    /** The module started (true) or stopped (false) to listen to the hinge sensor. */
    void setSensorOn(boolean on) {
        sensorOn = on;
        if (!on) {
            hingeAngle = null;
        }
    }

    /** A value of the sensor. A value that comes after the sensor stopped is not kept. */
    void sensorValue(float degrees) {
        if (sensorOn) {
            hingeAngle = degrees;
        }
    }

    /** The angle of now, or null when the module does not listen to the sensor or has no value yet. */
    Float hingeAngle() {
        return hingeAngle;
    }

    /**
     * True when the values are those of the call before (the same window object, place, size, insets and
     * configuration; the two objects are compared with equals). The values are kept for the next call.
     * A null owner (no window) is never "the same".
     */
    boolean layoutIsSame(Object owner, int x, int y, int width, int height, Object insets, Object configuration) {
        boolean same = hasLayout && owner != null && owner == layoutOwner
                && x == this.x && y == this.y && width == this.width && height == this.height
                && (insets == null ? this.insets == null : insets.equals(this.insets))
                && (configuration == null ? this.configuration == null : configuration.equals(this.configuration));
        hasLayout = owner != null;
        layoutOwner = owner;
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
        this.insets = insets;
        this.configuration = configuration;
        return same;
    }

    /** Forget the layout values: the next layout signal gets a full look. */
    void forgetLayout() {
        hasLayout = false;
        layoutOwner = null;
        insets = null;
        configuration = null;
    }
}
