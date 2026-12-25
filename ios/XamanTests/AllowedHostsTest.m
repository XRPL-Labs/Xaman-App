//
//  AllowedHostsTest.m
//  XamanTests
//
//  The host check of fetch() / XMLHttpRequest and WebSocket in a release build
//  (RCTXamanAllowedHosts, added to React Native by patches/react-native+0.74.2.patch).
//  The same names are checked on Android in android/app/src/test/java/libs/common/AllowedHostsTest.java.
//

#import <XCTest/XCTest.h>

#import <React/RCTXamanAllowedHosts.h>

@interface AllowedHostsTest : XCTestCase
@end

@implementation AllowedHostsTest

// The hosts of before xaman.app subdomains were accepted. Written out here on purpose: a host
// that leaves a list fails this test.
+ (NSArray<NSString *> *)fixedHTTPHosts {
  return @[
    @"xaman.app", @"cdn.xaman.app", @"xumm.app", @"cdn.xumm.pro", @"xumm-cdn.imgix.net",
    @"image-proxy.xrpl-labs.com", @"xrplcluster.com", @"xahau.network", @"xahau-test.net",
    @"custom-node.xrpl-labs.com", @"rpc.xrpl-labs.com", @"rpc.xahau.network", @"rpc.xahau-test.net",
    @"mainnet.xrpl-rpc.com", @"testnet.xrpl-rpc.com", @"clients3.google.com"
  ];
}

+ (NSArray<NSString *> *)fixedWebSocketHosts {
  return @[
    @"xrplcluster.com", @"xahau.network", @"xahau-test.net", @"xrpl.link", @"s2.ripple.com",
    @"testnet.xrpl-labs.com", @"s.altnet.rippletest.net", @"s.devnet.rippletest.net",
    @"custom-node.xrpl-labs.com", @"rpc.xrpl-labs.com", @"rpc.xahau.network", @"rpc.xahau-test.net",
    @"mainnet.xrpl-rpc.com", @"testnet.xrpl-rpc.com"
  ];
}

+ (NSArray<NSString *> *)acceptedXamanNames {
  return @[
    @"xaman.app", @"XAMAN.APP", @"Xaman.App", @"xaman.app.", @"XAMAN.APP.",
    @"cdn.xaman.app", @"a.xaman.app", @"a.b.xaman.app", @"A.B.Xaman.APP", @"a.b.c.d.xaman.app.",
    @"new-host.xaman.app", @"host2.xaman.app", @"xn--bcher-kva.xaman.app"
  ];
}

static NSString *const kLabel63 = @"abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0";

+ (NSArray<NSString *> *)refusedNames {
  return @[
    // empty
    @"", @".", @"..", @" ",
    // not on a label boundary, or xaman.app is not the end of the name
    @"evilxaman.app", @"evil-xaman.app", @"xaman.app.example.com", @"xaman.app.example.com.",
    @"cdn.xaman.app.example.com", @"xaman.app.xaman.app.example.com", @"xamanapp", @"xaman", @"app",
    @"xaman.ap", @"xaman.apps", @"xaman.app.app", @"example.com", @"localhost", @"127.0.0.1",
    // empty labels
    @"xaman.app..", @".xaman.app", @"a..xaman.app", @"..xaman.app",
    // URL parts that are not a host
    @"xaman.app:443", @"a.xaman.app:443", @"user@xaman.app", @"xaman.app@example.com",
    @"example.com/.xaman.app", @"example.com?.xaman.app", @"example.com#.xaman.app",
    @"example.com\\.xaman.app", @"[::1]", @"::1",
    // percent escapes
    @"xaman%2eapp", @"%78aman.app", @"example.com%2f.xaman.app", @"example.com%00.xaman.app",
    @"a%2examan.app",
    // control characters and white space
    [NSString stringWithFormat:@"example.com%C.xaman.app", (unichar)0],
    [NSString stringWithFormat:@"xaman.app%C.example.com", (unichar)0],
    @" xaman.app", @"xaman.app ", @"xaman.app\n", @"\tcdn.xaman.app", @"cdn.xaman.app\r\n",
    // Unicode look-alikes and IDN separators
    @"xаman.app", // Cyrillic a
    @"ｘaman.app", // full-width x
    @"xaman。app", @"a。xaman.app", @"example.com。xaman.app", // ideographic full stop
    @"xaman．app", // full-width full stop
    @"xaman.app​", @"a​.xaman.app", // zero-width space
    @"bücher.xaman.app",
    // other characters
    @"_dmarc.xaman.app", @"a_b.xaman.app", @"a b.xaman.app", @"a,b.xaman.app", @"*.xaman.app",
    // too long
    [NSString stringWithFormat:@"%@1.xaman.app", kLabel63]
  ];
}

// labels of 9 characters and a dot, then xaman.app
+ (NSString *)longNameOfLength:(NSUInteger)length {
  NSMutableString *name = [NSMutableString string];
  NSUInteger tail = @"xaman.app".length;
  while (name.length + tail < length) {
    NSUInteger room = length - tail - name.length;
    NSUInteger label = MIN(room - 1, 9);
    for (NSUInteger i = 0; i < label; i++) {
      [name appendString:@"a"];
    }
    [name appendString:@"."];
  }
  [name appendString:@"xaman.app"];
  return name;
}

- (void)testEveryFixedHostIsStillAccepted {
  NSArray<NSString *> *http = [AllowedHostsTest fixedHTTPHosts];
  NSArray<NSString *> *webSocket = [AllowedHostsTest fixedWebSocketHosts];
  XCTAssertEqual(http.count, 16);
  XCTAssertEqual(webSocket.count, 14);
  XCTAssertEqualObjects([NSSet setWithArray:http], RCTXamanAllowedHTTPHosts());
  XCTAssertEqualObjects([NSSet setWithArray:webSocket], RCTXamanAllowedWebSocketHosts());
  for (NSString *host in http) {
    XCTAssertTrue(RCTXamanIsAllowedHTTPHost(host), @"%@", host);
    XCTAssertTrue(RCTXamanIsAllowedHTTPHost(host.uppercaseString), @"%@ upper case", host);
    XCTAssertTrue(RCTXamanIsAllowedHTTPHost([host stringByAppendingString:@"."]), @"%@ trailing dot", host);
  }
  for (NSString *host in webSocket) {
    XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(host), @"%@", host);
    XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(host.uppercaseString), @"%@ upper case", host);
    XCTAssertTrue(RCTXamanIsAllowedWebSocketHost([host stringByAppendingString:@"."]), @"%@ trailing dot", host);
  }
}

- (void)testXamanAppAndItsSubdomainsAreAccepted {
  for (NSString *host in [AllowedHostsTest acceptedXamanNames]) {
    XCTAssertTrue(RCTXamanIsAllowedHTTPHost(host), @"%@", host);
    XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(host), @"%@", host);
    // also without any fixed host: the rule itself accepts them
    XCTAssertTrue(RCTXamanHostMatches(host, [NSSet set]), @"%@", host);
  }
  NSString *label63 = [kLabel63 stringByAppendingString:@".xaman.app"];
  XCTAssertTrue(RCTXamanIsAllowedHTTPHost(label63));
  XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(label63));
  NSString *name253 = [AllowedHostsTest longNameOfLength:253];
  XCTAssertEqual(name253.length, 253);
  XCTAssertTrue(RCTXamanIsAllowedHTTPHost(name253));
  XCTAssertTrue(RCTXamanIsAllowedHTTPHost([name253 stringByAppendingString:@"."]));
  XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(name253));
}

- (void)testOtherNamesAreRefused {
  XCTAssertFalse(RCTXamanIsAllowedHTTPHost(nil));
  XCTAssertFalse(RCTXamanIsAllowedWebSocketHost(nil));
  XCTAssertFalse(RCTXamanIsAllowedHTTPHost((NSString *)[NSNull null]));
  for (NSString *host in [AllowedHostsTest refusedNames]) {
    XCTAssertFalse(RCTXamanIsAllowedHTTPHost(host), @"[%@]", host);
    XCTAssertFalse(RCTXamanIsAllowedWebSocketHost(host), @"[%@]", host);
  }
  NSString *name254 = [AllowedHostsTest longNameOfLength:254];
  XCTAssertEqual(name254.length, 254);
  XCTAssertFalse(RCTXamanIsAllowedHTTPHost(name254));
  XCTAssertFalse(RCTXamanIsAllowedWebSocketHost(name254));
}

- (void)testASubdomainOfAnotherFixedHostIsRefused {
  // only xaman.app has the subdomain rule
  for (NSString *host in [AllowedHostsTest fixedHTTPHosts]) {
    if (![host isEqualToString:@"xaman.app"] && ![host hasSuffix:@".xaman.app"]) {
      XCTAssertFalse(RCTXamanIsAllowedHTTPHost([@"a." stringByAppendingString:host]), @"%@", host);
    }
  }
  for (NSString *host in [AllowedHostsTest fixedWebSocketHosts]) {
    XCTAssertFalse(RCTXamanIsAllowedWebSocketHost([@"a." stringByAppendingString:host]), @"%@", host);
  }
}

- (void)testEachListKeepsItsOwnHosts {
  // fetch only
  for (NSString *host in @[ @"xumm.app", @"cdn.xumm.pro", @"xumm-cdn.imgix.net", @"image-proxy.xrpl-labs.com",
                            @"clients3.google.com" ]) {
    XCTAssertTrue(RCTXamanIsAllowedHTTPHost(host), @"%@", host);
    XCTAssertFalse(RCTXamanIsAllowedWebSocketHost(host), @"%@", host);
  }
  // WebSocket only
  for (NSString *host in @[ @"xrpl.link", @"s2.ripple.com", @"testnet.xrpl-labs.com", @"s.altnet.rippletest.net",
                            @"s.devnet.rippletest.net" ]) {
    XCTAssertTrue(RCTXamanIsAllowedWebSocketHost(host), @"%@", host);
    XCTAssertFalse(RCTXamanIsAllowedHTTPHost(host), @"%@", host);
  }
}

- (void)testNormalizedHostIsLowerCaseWithoutTheTrailingDot {
  XCTAssertEqualObjects(RCTXamanNormalizedHost(@"XAMAN.APP."), @"xaman.app");
  XCTAssertEqualObjects(RCTXamanNormalizedHost(@"A.b.Xaman.app"), @"a.b.xaman.app");
  XCTAssertEqualObjects(RCTXamanNormalizedHost(@"example.com"), @"example.com");
  XCTAssertNil(RCTXamanNormalizedHost(nil));
  XCTAssertNil(RCTXamanNormalizedHost(@""));
  XCTAssertNil(RCTXamanNormalizedHost(@"."));
  XCTAssertNil(RCTXamanNormalizedHost(@"xaman.app.."));
  XCTAssertNil(RCTXamanNormalizedHost(@"xaman%2eapp"));
}

// The host that NSURL gives for a URL is what the checks see in the app
- (void)testHostsAsNSURLGivesThem {
  NSDictionary<NSString *, NSNumber *> *urls = @{
    @"https://xaman.app/api/v1/platform/ping" : @YES,
    @"https://CDN.Xaman.App/x.png" : @YES,
    @"https://new-host.xaman.app:8443/path?x=1#y" : @YES,
    @"https://xaman.app./" : @YES,
    @"https://user:pass@a.b.xaman.app/" : @YES,
    @"https://evilxaman.app/" : @NO,
    @"https://xaman.app.example.com/" : @NO,
    @"https://xaman.app@example.com/" : @NO,
    @"https://example.com/.xaman.app" : @NO,
    @"https://example.com?.xaman.app" : @NO,
    @"https://example.com#.xaman.app" : @NO,
    @"https://example.com%2f.xaman.app/" : @NO,
    @"https://example.com%00.xaman.app/" : @NO,
    @"https://xaman%2eapp.example.com/" : @NO,
    @"https://127.0.0.1/" : @NO,
    @"https://[::1]/" : @NO,
    @"https:///path" : @NO,
  };
  [urls enumerateKeysAndObjectsUsingBlock:^(NSString *string, NSNumber *accepted, BOOL *stop) {
    NSURL *url = [NSURL URLWithString:string];
    XCTAssertEqual(RCTXamanIsAllowedHTTPHost(url.host), accepted.boolValue, @"%@ (host %@)", string, url.host);
    XCTAssertEqual(RCTXamanIsAllowedWebSocketHost(url.host), accepted.boolValue, @"%@ (host %@)", string, url.host);
  }];
}

@end
