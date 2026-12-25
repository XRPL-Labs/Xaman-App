package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 * The objects here have the field of the real RNTangemSdkModule (a private Kotlin `var sessionStarted`
 * is a private boolean field); theRealTangemModuleHasTheField checks the real class of this build.
 * That the look reads the field in a Release (R8) build is checked with a probe: docs/nfc-transport.md.
 */
public class NFCTransportOtherSessionTest {
    private static class TangemLike {
        @SuppressWarnings("unused")
        private boolean sessionStarted;

        TangemLike(boolean sessionStarted) {
            this.sessionStarted = sessionStarted;
        }
    }

    private static class Renamed {
        @SuppressWarnings("unused")
        private boolean a = true;
    }

    private static class OtherType {
        @SuppressWarnings("unused")
        private String sessionStarted = "true";
    }

    @Test
    public void noModuleIsNoSession() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(null);
        assertEquals("none", state.state);
        assertEquals("moduleNotLoaded", state.detail);
        assertFalse(state.isTangem());
    }

    @Test
    public void sessionStartedIsTangem() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(new TangemLike(true));
        assertEquals("tangem", state.state);
        assertEquals("sessionStarted", state.detail);
        assertTrue(state.isTangem());
    }

    @Test
    public void sessionNotStartedIsNone() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(new TangemLike(false));
        assertEquals("none", state.state);
        assertEquals("sessionNotStarted", state.detail);
        assertFalse(state.isTangem());
    }

    @Test
    public void theStateFollowsTheField() {
        TangemLike module = new TangemLike(false);
        assertFalse(NFCTransportOtherSession.of(module).isTangem());
        module.sessionStarted = true;
        assertTrue(NFCTransportOtherSession.of(module).isTangem());
        module.sessionStarted = false;
        assertFalse(NFCTransportOtherSession.of(module).isTangem());
    }

    @Test
    public void aFieldThatIsNotThereIsUnknownAndNeverTangem() {
        NFCTransportOtherSession renamed = NFCTransportOtherSession.of(new Renamed());
        assertEquals("unknown", renamed.state);
        assertEquals("fieldNotFound", renamed.detail);
        assertFalse(renamed.isTangem());

        NFCTransportOtherSession otherType = NFCTransportOtherSession.of(new OtherType());
        assertEquals("unknown", otherType.state);
        assertEquals("fieldNotReadable", otherType.detail);
        assertFalse(otherType.isTangem());
    }

    /**
     * The real module class of this build (tangem-sdk-react-native, with the patch of this repository):
     * a rename of the class or of the field fails here. An object of the class needs a React context,
     * so the field is checked on the class.
     */
    @Test
    public void theRealTangemModuleHasTheField() throws Exception {
        Class<?> module = Class.forName(NFCTransportOtherSession.TANGEM_MODULE_CLASS);
        Field field = module.getDeclaredField(NFCTransportOtherSession.TANGEM_MODULE_FIELD);
        assertEquals(boolean.class, field.getType());
        assertFalse(Modifier.isStatic(field.getModifiers()));

        // the name that React Native knows the module by: getName() of the class returns this text
        boolean found = false;
        for (java.lang.reflect.Method method : module.getDeclaredMethods()) {
            if (method.getName().equals("getName") && method.getParameterTypes().length == 0) {
                found = true;
            }
        }
        assertTrue(found);
        assertEquals("RNTangemSdk", NFCTransportOtherSession.TANGEM_MODULE_NAME);
    }

    /** The look is done before every exchange: it must cost nothing that counts. */
    @Test
    public void theLookIsCheap() {
        TangemLike module = new TangemLike(true);
        long started = System.nanoTime();
        int tangem = 0;
        for (int i = 0; i < 100000; i++) {
            if (NFCTransportOtherSession.of(module).isTangem()) {
                tangem++;
            }
        }
        long micros = (System.nanoTime() - started) / 1000;
        assertEquals(100000, tangem);
        System.out.println("NFCTransportOtherSession.of: 100000 looks in " + micros + " microseconds");
        // 100000 looks in less than 2 seconds: less than 20 microseconds for one
        assertTrue("100000 looks took " + micros + " microseconds", micros < 2000000);
    }
}
