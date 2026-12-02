package libs.common;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.common.WebSocketHostFilterTest'
 * The client is made the way React Native makes it for a WebSocket: a new builder, then the filter.
 * A last interceptor answers in place of the network, so the tests send nothing.
 */
public class WebSocketHostFilterTest {
    // The WebSocket hosts of iOS (RCTXamanAllowedWebSocketHosts). Written out here on purpose: a host
    // that leaves AllowedHosts.WEBSOCKET_HOSTS fails this test.
    private static final List<String> FIXED_WEBSOCKET_HOSTS = Arrays.asList(
            "xrplcluster.com", "xahau.network", "xahau-test.net", "xrpl.link", "s2.ripple.com",
            "testnet.xrpl-labs.com", "s.altnet.rippletest.net", "s.devnet.rippletest.net",
            "custom-node.xrpl-labs.com", "rpc.xrpl-labs.com", "rpc.xahau.network", "rpc.xahau-test.net",
            "mainnet.xrpl-rpc.com", "testnet.xrpl-rpc.com");

    private static final String[] REFUSED_HOSTS = {
            "example.com", "evilxaman.app", "xaman.app.example.com", "a.xrplcluster.com", "127.0.0.1",
            "localhost", "10.0.2.2",
            // fetch only
            "xumm.app", "cdn.xumm.pro", "xumm-cdn.imgix.net", "image-proxy.xrpl-labs.com",
    };

    private final AtomicInteger reachedNetwork = new AtomicInteger();

    private OkHttpClient client() {
        OkHttpClient.Builder builder = new OkHttpClient.Builder();
        new WebSocketHostFilter().apply(builder);
        builder.addInterceptor(chain -> {
            reachedNetwork.incrementAndGet();
            return new Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(ResponseBody.create((MediaType) null, ""))
                    .build();
        });
        return builder.build();
    }

    private static Request request(String url) {
        return new Request.Builder().url(url).build();
    }

    // what the listener of a WebSocket gets: the failure, or "open"
    private String webSocketResult(String url) throws Exception {
        OkHttpClient client = client();
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        client.newWebSocket(request(url), new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                result.set("open");
                done.countDown();
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                result.set(t.getClass().getSimpleName() + ": " + t.getMessage());
                done.countDown();
            }
        });
        assertTrue("no answer for " + url, done.await(10, TimeUnit.SECONDS));
        client.dispatcher().executorService().shutdown();
        return result.get();
    }

    @Test
    public void theListIsTheListOfIos() {
        assertEquals(14, FIXED_WEBSOCKET_HOSTS.size());
        assertEquals(new HashSet<>(FIXED_WEBSOCKET_HOSTS), AllowedHosts.WEBSOCKET_HOSTS);
    }

    @Test
    public void fixedHostsAndXamanAppAreAccepted() {
        for (String host : FIXED_WEBSOCKET_HOSTS) {
            assertTrue(host, AllowedHosts.isAllowedWebSocketHost(host));
            assertTrue(host, AllowedHosts.isAllowedWebSocketHost(host.toUpperCase()));
            assertTrue(host, AllowedHosts.isAllowedWebSocketHost(host + "."));
            // only xaman.app has the subdomain rule
            assertFalse(host, AllowedHosts.isAllowedWebSocketHost("a." + host));
        }
        for (String host : new String[]{"xaman.app", "XAMAN.APP.", "cdn.xaman.app", "a.b.xaman.app"}) {
            assertTrue(host, AllowedHosts.isAllowedWebSocketHost(host));
        }
    }

    @Test
    public void otherHostsAreRefused() {
        assertFalse(AllowedHosts.isAllowedWebSocketHost(null));
        assertFalse(AllowedHosts.isAllowedWebSocketHost(""));
        for (String host : REFUSED_HOSTS) {
            assertFalse(host, AllowedHosts.isAllowedWebSocketHost(host));
        }
        // WebSocket only: fetch does not get these
        for (String host : new String[]{"xrpl.link", "s2.ripple.com", "testnet.xrpl-labs.com",
                "s.altnet.rippletest.net", "s.devnet.rippletest.net"}) {
            assertTrue(host, AllowedHosts.isAllowedWebSocketHost(host));
            assertFalse(host, AllowedHosts.isAllowedHttpHost(host));
        }
    }

    @Test
    public void aRequestToAnAcceptedHostGoesOn() throws Exception {
        OkHttpClient client = client();
        int expected = 0;
        for (String host : FIXED_WEBSOCKET_HOSTS) {
            for (String url : new String[]{"wss://" + host + "/", "ws://" + host + ":51233/path?x=1"}) {
                try (Response response = client.newCall(request(url)).execute()) {
                    assertEquals(url, 200, response.code());
                    assertEquals(url, host, response.request().url().host());
                }
                expected += 1;
            }
        }
        for (String url : new String[]{"wss://xaman.app/", "wss://new-host.xaman.app/x", "wss://A.B.Xaman.App/"}) {
            try (Response response = client.newCall(request(url)).execute()) {
                assertEquals(url, 200, response.code());
            }
            expected += 1;
        }
        assertEquals(expected, reachedNetwork.get());
    }

    @Test
    public void aRequestToAnotherHostFailsBeforeAnythingIsSent() throws Exception {
        OkHttpClient client = client();
        for (String host : REFUSED_HOSTS) {
            for (String url : new String[]{"wss://" + host + "/", "ws://" + host + ":8099/"}) {
                try (Response response = client.newCall(request(url)).execute()) {
                    fail("not refused: " + url + " " + response.code());
                } catch (IOException e) {
                    assertEquals(url, WebSocketHostFilter.DENIED_MESSAGE, e.getMessage());
                }
            }
        }
        // OkHttp turns an IDN into its ASCII form before the interceptor sees it
        try (Response response = client.newCall(request("wss://xаman.app/")).execute()) {
            fail("not refused: " + response.code());
        } catch (IOException e) {
            assertEquals(WebSocketHostFilter.DENIED_MESSAGE, e.getMessage());
        }
        assertEquals(0, reachedNetwork.get());
    }

    @Test
    public void aWebSocketToAnotherHostGetsTheFailure() throws Exception {
        assertEquals("IOException: " + WebSocketHostFilter.DENIED_MESSAGE, webSocketResult("wss://example.com/"));
        assertEquals("IOException: " + WebSocketHostFilter.DENIED_MESSAGE,
                webSocketResult("wss://xaman.app.example.com/"));
        assertEquals("IOException: " + WebSocketHostFilter.DENIED_MESSAGE, webSocketResult("ws://10.0.2.2:8081/hot"));
        assertEquals(0, reachedNetwork.get());
    }

    @Test
    public void aWebSocketToAnAcceptedHostPassesTheFilter() throws Exception {
        // the answer of the test (200, not 101) is no WebSocket: the failure is OkHttp's, not the filter's
        String result = webSocketResult("wss://xrplcluster.com/");
        assertNotNull(result);
        assertTrue(result, result.startsWith("ProtocolException: Expected HTTP 101 response"));
        assertTrue(webSocketResult("wss://xaman.app/"), webSocketResult("wss://new-host.xaman.app/")
                .startsWith("ProtocolException: Expected HTTP 101 response"));
        assertEquals(3, reachedNetwork.get());
    }

    @Test
    public void redirectsAreNotFollowed() {
        OkHttpClient client = client();
        assertFalse(client.followRedirects());
        assertFalse(client.followSslRedirects());
        // the filter is the first interceptor: nothing runs before the check
        assertTrue(client.interceptors().get(0) instanceof WebSocketHostFilter.HostCheckInterceptor);
        assertNull(client.cache());
    }
}
