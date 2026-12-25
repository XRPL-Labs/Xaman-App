package libs.utils;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.utils.BootIdentityTest'
 * The value on a device is checked with a real restart (it must change) and in
 * ios/XamanTests/DeviceClockTest.m for iOS.
 */
public class BootIdentityTest {
    @Test
    public void aBootCountGivesOneIdentity() {
        assertEquals("android-boot-1", BootIdentity.fromBootCount(1));
        assertEquals("android-boot-57", BootIdentity.fromBootCount(57));
        assertEquals(BootIdentity.fromBootCount(57), BootIdentity.fromBootCount(57));
    }

    @Test
    public void anotherBootCountGivesAnotherIdentity() {
        assertNotEquals(BootIdentity.fromBootCount(57), BootIdentity.fromBootCount(58));
        assertNotEquals(BootIdentity.fromBootCount(5), BootIdentity.fromBootCount(50));
    }

    @Test
    public void aCountThatIsNotUsableGivesNoIdentity() {
        assertNull(BootIdentity.fromBootCount(0));
        assertNull(BootIdentity.fromBootCount(-1));
        assertNull(BootIdentity.fromBootCount(Integer.MIN_VALUE));
    }

    @Test
    public void noAccessToTheSettingGivesNoIdentityAndNoCrash() {
        // no context (and, in a JVM test, no Settings provider): null, never an exception
        assertNull(BootIdentity.read(null));
    }
}
