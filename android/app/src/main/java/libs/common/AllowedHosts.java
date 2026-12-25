package libs.common;

import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * The hosts that fetch() / XMLHttpRequest (see HTTPClientFactory) and WebSocket (see WebSocketHostFilter)
 * can reach. iOS has the same rules in React Native's RCTXamanAllowedHosts
 * (patches/react-native+0.74.2.patch).
 */
public final class AllowedHosts {
    static final String XAMAN_DOMAIN = "xaman.app";
    private static final int MAX_HOST_LENGTH = 253;
    private static final int MAX_LABEL_LENGTH = 63;

    // TODO: remove "xumm-cdn.imgix.net", "cdn.xumm.pro". "xumm.app" after migration period
    /** The fixed hosts for fetch() / XMLHttpRequest, next to xaman.app and its subdomains. */
    static final Set<String> HTTP_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "xumm-cdn.imgix.net", "xrplcluster.com", "xahau.network", "xahau-test.net",
            "custom-node.xrpl-labs.com", "cdn.xumm.pro", "xumm.app", "cdn.xaman.app", "xaman.app",
            "image-proxy.xrpl-labs.com", "rpc.xrpl-labs.com", "rpc.xahau.network", "rpc.xahau-test.net",
            "mainnet.xrpl-rpc.com", "testnet.xrpl-rpc.com")));

    /**
     * The fixed hosts for WebSocket, next to xaman.app and its subdomains.
     * The same hosts as RCTXamanAllowedWebSocketHosts on iOS (a jest test compares the two lists).
     */
    static final Set<String> WEBSOCKET_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "xrplcluster.com", "xahau.network", "xahau-test.net", "xrpl.link", "s2.ripple.com",
            "testnet.xrpl-labs.com", "s.altnet.rippletest.net", "s.devnet.rippletest.net",
            "custom-node.xrpl-labs.com", "rpc.xrpl-labs.com", "rpc.xahau.network", "rpc.xahau-test.net",
            "mainnet.xrpl-rpc.com", "testnet.xrpl-rpc.com")));

    private AllowedHosts() {
    }

    /**
     * The host name in the form the lists use: lower case, without one trailing dot.
     * null when the name is not a plain DNS name: null or empty, a character other than a-z 0-9 - .
     * (so no percent escapes, no Unicode, no IPv6 literal), an empty label, a label longer than 63
     * or a name longer than 253 characters.
     */
    public static String normalize(String host) {
        if (host == null) {
            return null;
        }
        int length = host.length();
        // "xaman.app." is the same name as "xaman.app": one trailing dot is the DNS root
        if (length > 0 && host.charAt(length - 1) == '.') {
            length -= 1;
        }
        if (length == 0 || length > MAX_HOST_LENGTH) {
            return null;
        }
        char[] characters = new char[length];
        int labelLength = 0;
        for (int i = 0; i < length; i++) {
            char character = host.charAt(i);
            if (character == '.') {
                if (labelLength == 0) {
                    return null; // empty label: ".xaman.app", "a..xaman.app"
                }
                labelLength = 0;
            } else {
                if (character >= 'A' && character <= 'Z') {
                    character += 'a' - 'A';
                } else if (!((character >= 'a' && character <= 'z') || (character >= '0' && character <= '9')
                        || character == '-')) {
                    return null; // percent escape, Unicode, white space, port, user info, IPv6 literal, ...
                }
                labelLength += 1;
                if (labelLength > MAX_LABEL_LENGTH) {
                    return null;
                }
            }
            characters[i] = character;
        }
        if (labelLength == 0) {
            return null; // the name ends with an empty label: "xaman.app.."
        }
        return new String(characters);
    }

    /**
     * true when the host is one of exactHosts (lower-case names), or is xaman.app, or is a subdomain
     * of xaman.app. The subdomain match is on a label boundary: "a.b.xaman.app" matches,
     * "evilxaman.app" and "xaman.app.example.com" do not.
     */
    public static boolean matches(String host, Collection<String> exactHosts) {
        String name = normalize(host);
        if (name == null) {
            return false;
        }
        if (exactHosts.contains(name) || name.equals(XAMAN_DOMAIN)) {
            return true;
        }
        // the dot keeps the match on a label boundary
        return name.endsWith("." + XAMAN_DOMAIN);
    }

    /** true when fetch() / XMLHttpRequest can reach this host. */
    public static boolean isAllowedHttpHost(String host) {
        return matches(host, HTTP_HOSTS);
    }

    /** true when a WebSocket can connect to this host. */
    public static boolean isAllowedWebSocketHost(String host) {
        return matches(host, WEBSOCKET_HOSTS);
    }
}
