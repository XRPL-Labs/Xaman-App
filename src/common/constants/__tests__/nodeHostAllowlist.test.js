const { readFileSync } = jest.requireActual('fs');
const { join } = jest.requireActual('path');

// The native host lists, as they were before xaman.app subdomains were accepted (issue 583).
// A host that leaves a list fails this test. The matchers themselves have native unit tests:
// ios/XamanTests/AllowedHostsTest.m and android/app/src/test/java/libs/common/AllowedHostsTest.java.
const IOS_HTTP_HOSTS = [
    'xaman.app',
    'cdn.xaman.app',
    'xumm.app',
    'cdn.xumm.pro',
    'xumm-cdn.imgix.net',
    'image-proxy.xrpl-labs.com',
    'xrplcluster.com',
    'xahau.network',
    'xahau-test.net',
    'custom-node.xrpl-labs.com',
    'rpc.xrpl-labs.com',
    'rpc.xahau.network',
    'rpc.xahau-test.net',
    'mainnet.xrpl-rpc.com',
    'testnet.xrpl-rpc.com',
    'clients3.google.com',
];

const IOS_WEBSOCKET_HOSTS = [
    'xrplcluster.com',
    'xahau.network',
    'xahau-test.net',
    'xrpl.link',
    's2.ripple.com',
    'testnet.xrpl-labs.com',
    's.altnet.rippletest.net',
    's.devnet.rippletest.net',
    'custom-node.xrpl-labs.com',
    'rpc.xrpl-labs.com',
    'rpc.xahau.network',
    'rpc.xahau-test.net',
    'mainnet.xrpl-rpc.com',
    'testnet.xrpl-rpc.com',
];

const ANDROID_HTTP_HOSTS = [
    'xumm-cdn.imgix.net',
    'xrplcluster.com',
    'xahau.network',
    'xahau-test.net',
    'custom-node.xrpl-labs.com',
    'cdn.xumm.pro',
    'xumm.app',
    'cdn.xaman.app',
    'xaman.app',
    'image-proxy.xrpl-labs.com',
    'rpc.xrpl-labs.com',
    'rpc.xahau.network',
    'rpc.xahau-test.net',
    'mainnet.xrpl-rpc.com',
    'testnet.xrpl-rpc.com',
];

const REQUIRED_NODE_HOSTS = ['xahau-test.net', 'rpc.xahau-test.net', 'rpc.xrpl-labs.com'];

const repoRoot = join(__dirname, '../../../..');

const iosPatch = () => readFileSync(join(repoRoot, 'patches/react-native+0.74.2.patch'), 'utf8');
const androidHosts = () =>
    readFileSync(join(repoRoot, 'android/app/src/main/java/libs/common/AllowedHosts.java'), 'utf8');
const androidFactory = () =>
    readFileSync(join(repoRoot, 'android/app/src/main/java/libs/common/HTTPClientFactory.java'), 'utf8');

// the quoted names between a start marker and the first end marker after it
function hostsBetween(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    if (start === -1) {
        throw new Error(`Host list not found: ${startMarker}`);
    }
    const end = source.indexOf(endMarker, start);
    if (end === -1) {
        throw new Error(`End of the host list not found: ${startMarker}`);
    }
    return [...source.slice(start + startMarker.length, end).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

const iosHttpHosts = () => hostsBetween(iosPatch(), '+NSSet<NSString *> *RCTXamanAllowedHTTPHosts(void)', 'nil];');
const iosWebsocketHosts = () =>
    hostsBetween(iosPatch(), '+NSSet<NSString *> *RCTXamanAllowedWebSocketHosts(void)', 'nil];');
const androidHttpHosts = () => hostsBetween(androidHosts(), 'HTTP_HOSTS = ', ')));');
const androidWebsocketHosts = () => hostsBetween(androidHosts(), 'WEBSOCKET_HOSTS = ', ')));');
const androidFilter = () =>
    readFileSync(join(repoRoot, 'android/app/src/main/java/libs/common/WebSocketHostFilter.java'), 'utf8');
const androidApplication = () =>
    readFileSync(join(repoRoot, 'android/app/src/main/java/com/xrpllabs/xumm/ApplicationLoader.java'), 'utf8');

describe('native host lists', () => {
    test.each([
        ['iOS fetch', iosHttpHosts, IOS_HTTP_HOSTS],
        ['iOS WebSocket', iosWebsocketHosts, IOS_WEBSOCKET_HOSTS],
        ['Android fetch', androidHttpHosts, ANDROID_HTTP_HOSTS],
        ['Android WebSocket', androidWebsocketHosts, IOS_WEBSOCKET_HOSTS],
    ])('%s keeps every fixed host', (_label, readHosts, expected) => {
        expect([...readHosts()].sort()).toEqual([...expected].sort());
    });

    test.each([
        ['iOS WebSocket', iosWebsocketHosts],
        ['iOS fetch', iosHttpHosts],
        ['Android fetch', androidHttpHosts],
        ['Android WebSocket', androidWebsocketHosts],
    ])('%s allows Xahau testnet and the XRPL Labs RPC hosts', (_label, readHosts) => {
        const hosts = readHosts();

        REQUIRED_NODE_HOSTS.forEach((host) => {
            expect(hosts).toContain(host);
        });
    });

    test('the iOS checks go through the matcher', () => {
        const patch = iosPatch();

        expect(patch).toContain('+    BOOL allowed = RCTXamanIsAllowedHTTPHost(host);');
        expect(patch).toContain('+    if (!RCTXamanIsAllowedWebSocketHost(host)) {');
        // the lists of before the matcher are gone: nothing can check against them
        expect(patch).not.toContain('allowedEndpoints containsObject');
        expect(patch).not.toContain('allowedHosts containsObject');
    });

    test('the Android check goes through the matcher', () => {
        const factory = androidFactory();

        expect(factory).toContain('if (!AllowedHosts.isAllowedHttpHost(originalHost)) {');
        expect(factory).not.toContain('trustedHosts');
    });

    test('Android and iOS have the same WebSocket hosts', () => {
        expect([...androidWebsocketHosts()].sort()).toEqual([...iosWebsocketHosts()].sort());
    });

    test('every node of the app is a WebSocket host on both platforms', () => {
        const network = readFileSync(join(repoRoot, 'src/common/constants/network.ts'), 'utf8');
        const nodeHosts = [...network.matchAll(/'wss?:\/\/([^':/]+)/g)].map((match) => match[1]);

        expect(nodeHosts.length).toBeGreaterThan(10);
        nodeHosts.forEach((host) => {
            expect(iosWebsocketHosts()).toContain(host);
            expect(androidWebsocketHosts()).toContain(host);
        });
    });

    test('the Android WebSocket check goes through the matcher, in release builds', () => {
        expect(androidFilter()).toContain(
            'if (!AllowedHosts.isAllowedWebSocketHost(chain.request().url().host())) {',
        );
        expect(androidFilter()).toContain('.addInterceptor(new HostCheckInterceptor());');
        // a debug build skips the check, as on iOS: Metro uses WebSocket
        const install = 'WebSocketModule.setCustomClientBuilder(new WebSocketHostFilter());';
        expect(androidApplication().replace(/\s+/g, ' ')).toContain(`if (!BuildConfig.DEBUG) { ${install} }`);
    });

    test('both platforms accept xaman.app and its subdomains on a label boundary', () => {
        expect(iosPatch()).toContain('+  return [name hasSuffix:[@"." stringByAppendingString:RCTXamanDomain]];');
        expect(iosPatch()).toContain('+static NSString *const RCTXamanDomain = @"xaman.app";');
        expect(androidHosts()).toContain('return name.endsWith("." + XAMAN_DOMAIN);');
        expect(androidHosts()).toContain('static final String XAMAN_DOMAIN = "xaman.app";');
    });
});
