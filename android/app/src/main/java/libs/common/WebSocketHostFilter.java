package libs.common;

import com.facebook.react.modules.network.CustomClientBuilder;

import java.io.IOException;

import okhttp3.Interceptor;
import okhttp3.OkHttpClient;
import okhttp3.Response;

/**
 * Limits the WebSocket connections of React Native (JS `new WebSocket(...)`) to the hosts that
 * AllowedHosts accepts for WebSocket: the same hosts as on iOS (RCTWebSocketModule in
 * patches/react-native+0.74.2.patch).
 *
 * React Native makes a new OkHttp client for each WebSocket and lets the app change its builder
 * (WebSocketModule.setCustomClientBuilder); HTTPClientFactory is not used for WebSocket.
 * A connection to another host fails before anything is sent: JS gets the error event with
 * DENIED_MESSAGE and then the close event.
 */
public final class WebSocketHostFilter implements CustomClientBuilder {
    public static final String DENIED_MESSAGE = "Connection denied: host is not allowed";

    @Override
    public void apply(OkHttpClient.Builder builder) {
        builder
                // A redirect is followed after the interceptor below, so it could end at another host.
                // A WebSocket handshake is not redirected on iOS either.
                .followRedirects(false)
                .followSslRedirects(false)
                .addInterceptor(new HostCheckInterceptor());
    }

    // not private: the unit test runs it
    static final class HostCheckInterceptor implements Interceptor {
        @Override
        public Response intercept(Chain chain) throws IOException {
            if (!AllowedHosts.isAllowedWebSocketHost(chain.request().url().host())) {
                throw new IOException(DENIED_MESSAGE);
            }
            return chain.proceed(chain.request());
        }
    }
}
