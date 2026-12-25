package libs.common;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.common.AllowedHostsTest'
 * The same names are checked on iOS in ios/XamanTests/AllowedHostsTest.m.
 */
public class AllowedHostsTest {
    // The hosts of before xaman.app subdomains were accepted. Written out here on purpose: a host
    // that leaves AllowedHosts.HTTP_HOSTS fails this test.
    private static final List<String> FIXED_HTTP_HOSTS = Arrays.asList(
            "xumm-cdn.imgix.net", "xrplcluster.com", "xahau.network", "xahau-test.net",
            "custom-node.xrpl-labs.com", "cdn.xumm.pro", "xumm.app", "cdn.xaman.app", "xaman.app",
            "image-proxy.xrpl-labs.com", "rpc.xrpl-labs.com", "rpc.xahau.network", "rpc.xahau-test.net",
            "mainnet.xrpl-rpc.com", "testnet.xrpl-rpc.com");

    private static final String[] ACCEPTED_XAMAN_NAMES = {
            "xaman.app", "XAMAN.APP", "Xaman.App", "xaman.app.", "XAMAN.APP.",
            "cdn.xaman.app", "a.xaman.app", "a.b.xaman.app", "A.B.Xaman.APP", "a.b.c.d.xaman.app.",
            "new-host.xaman.app", "host2.xaman.app", "xn--bcher-kva.xaman.app",
    };

    private static final String LABEL_63 = "abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0";
    private static final String LABEL_64 = LABEL_63 + "1";

    private static final String[] REFUSED_NAMES = {
            // empty
            "", ".", "..", " ",
            // not on a label boundary, or xaman.app is not the end of the name
            "evilxaman.app", "evil-xaman.app", "xaman.app.example.com", "xaman.app.example.com.",
            "cdn.xaman.app.example.com", "xaman.app.xaman.app.example.com", "xamanapp", "xaman", "app",
            "xaman.ap", "xaman.apps", "xaman.app.app", "example.com", "localhost", "127.0.0.1",
            // empty labels
            "xaman.app..", ".xaman.app", "a..xaman.app", "..xaman.app",
            // URL parts that are not a host
            "xaman.app:443", "a.xaman.app:443", "user@xaman.app", "xaman.app@example.com",
            "example.com/.xaman.app", "example.com?.xaman.app", "example.com#.xaman.app",
            "example.com\\.xaman.app", "[::1]", "::1",
            // percent escapes
            "xaman%2eapp", "%78aman.app", "example.com%2f.xaman.app", "example.com%00.xaman.app",
            "a%2examan.app",
            // control characters and white space
            "example.com\u0000.xaman.app", "xaman.app\u0000.example.com", " xaman.app", "xaman.app ",
            "xaman.app\n", "\tcdn.xaman.app", "cdn.xaman.app\r\n",
            // Unicode look-alikes and IDN separators
            "xаman.app", // Cyrillic a
            "ｘaman.app", // full-width x
            "xaman。app", "a。xaman.app", "example.com。xaman.app", // ideographic full stop
            "xaman．app", // full-width full stop
            "xaman.app​", "a​.xaman.app", // zero-width space
            "bücher.xaman.app",
            // other characters
            "_dmarc.xaman.app", "a_b.xaman.app", "a b.xaman.app", "a,b.xaman.app", "*.xaman.app",
            // too long
            LABEL_64 + ".xaman.app",
    };

    private static String longName(int length) {
        // labels of 9 characters and a dot, then xaman.app
        StringBuilder name = new StringBuilder();
        while (name.length() + "xaman.app".length() < length) {
            int room = length - "xaman.app".length() - name.length();
            int label = Math.min(room - 1, 9);
            for (int i = 0; i < label; i++) {
                name.append('a');
            }
            name.append('.');
        }
        return name + "xaman.app";
    }

    @Test
    public void everyFixedHostIsStillAccepted() {
        assertEquals(15, FIXED_HTTP_HOSTS.size());
        assertEquals(new HashSet<>(FIXED_HTTP_HOSTS), AllowedHosts.HTTP_HOSTS);
        for (String host : FIXED_HTTP_HOSTS) {
            assertTrue(host, AllowedHosts.isAllowedHttpHost(host));
            assertTrue(host + " upper case", AllowedHosts.isAllowedHttpHost(host.toUpperCase()));
            assertTrue(host + " trailing dot", AllowedHosts.isAllowedHttpHost(host + "."));
        }
    }

    @Test
    public void xamanAppAndItsSubdomainsAreAccepted() {
        for (String host : ACCEPTED_XAMAN_NAMES) {
            assertTrue(host, AllowedHosts.isAllowedHttpHost(host));
            // also without any fixed host: the rule itself accepts them
            assertTrue(host, AllowedHosts.matches(host, Collections.<String>emptySet()));
        }
        assertTrue(AllowedHosts.isAllowedHttpHost(LABEL_63 + ".xaman.app"));
        assertEquals(253, longName(253).length());
        assertTrue(AllowedHosts.isAllowedHttpHost(longName(253)));
        assertTrue(AllowedHosts.isAllowedHttpHost(longName(253) + "."));
    }

    @Test
    public void otherNamesAreRefused() {
        assertFalse("null", AllowedHosts.isAllowedHttpHost(null));
        for (String host : REFUSED_NAMES) {
            assertFalse("[" + host + "]", AllowedHosts.isAllowedHttpHost(host));
        }
        assertEquals(254, longName(254).length());
        assertFalse(AllowedHosts.isAllowedHttpHost(longName(254)));
    }

    @Test
    public void aSubdomainOfAnotherFixedHostIsRefused() {
        // only xaman.app has the subdomain rule
        for (String host : FIXED_HTTP_HOSTS) {
            if (!host.equals("xaman.app") && !host.endsWith(".xaman.app")) {
                assertFalse(host, AllowedHosts.isAllowedHttpHost("a." + host));
            }
        }
        assertFalse(AllowedHosts.isAllowedHttpHost("s2.ripple.com"));
    }

    @Test
    public void normalizeGivesTheLowerCaseNameWithoutTheTrailingDot() {
        assertEquals("xaman.app", AllowedHosts.normalize("XAMAN.APP."));
        assertEquals("a.b.xaman.app", AllowedHosts.normalize("A.b.Xaman.app"));
        assertEquals("example.com", AllowedHosts.normalize("example.com"));
        assertNull(AllowedHosts.normalize(null));
        assertNull(AllowedHosts.normalize(""));
        assertNull(AllowedHosts.normalize("."));
        assertNull(AllowedHosts.normalize("xaman.app.."));
        assertNull(AllowedHosts.normalize("xaman%2eapp"));
    }

    // ---- the interceptor of HTTPClientFactory: a request to a refused host goes to xaman.app

    private static String hostThatIsReached(String url) throws Exception {
        OkHttpClient client = new OkHttpClient.Builder()
                .addInterceptor(new HTTPClientFactory.HostSelectionInterceptor())
                // answers in place of the network: the test sends nothing
                .addInterceptor(chain -> new Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(200)
                        .message("OK")
                        .body(ResponseBody.create((MediaType) null, ""))
                        .build())
                .build();
        try (Response response = client.newCall(new Request.Builder().url(url).build()).execute()) {
            return response.request().url().host();
        }
    }

    @Test
    public void theInterceptorLeavesAcceptedHostsAsTheyAre() throws Exception {
        for (String host : FIXED_HTTP_HOSTS) {
            assertEquals(host, hostThatIsReached("https://" + host + "/path?x=1"));
        }
        assertEquals("new-host.xaman.app", hostThatIsReached("https://new-host.xaman.app/path"));
        assertEquals("a.b.xaman.app", hostThatIsReached("https://A.B.Xaman.App/path"));
    }

    @Test
    public void theInterceptorSendsOtherHostsToXamanApp() throws Exception {
        for (String host : new String[]{"example.com", "evilxaman.app", "xaman.app.example.com",
                "a.xrplcluster.com", "s2.ripple.com", "127.0.0.1"}) {
            assertEquals(host, "xaman.app", hostThatIsReached("https://" + host + "/path?x=1"));
        }
        // OkHttp turns an IDN into its ASCII form before the interceptor sees it
        assertEquals("xaman.app", hostThatIsReached("https://xаman.app/"));
    }
}
