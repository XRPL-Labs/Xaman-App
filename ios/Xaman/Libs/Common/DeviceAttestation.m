#import <CommonCrypto/CommonDigest.h>
#import <DeviceCheck/DeviceCheck.h>
#import <React/RCTBridgeModule.h>

@interface DeviceAttestationModule : NSObject <RCTBridgeModule>
@end

@implementation DeviceAttestationModule

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (NSDictionary *)constantsToExport {
    return @{
        @"environment": [[NSBundle mainBundle] objectForInfoDictionaryKey:@"AppAttestEnvironment"] ?: @"",
        @"supported": @([DCAppAttestService sharedService].isSupported)
    };
}

RCT_EXPORT_METHOD(appAttest:(NSString *)challenge
                  device:(NSString *)device
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
    DCAppAttestService *service = DCAppAttestService.sharedService;
    if (!service.isSupported || !challenge.length || !device.length) {
        reject(@"E_ATTEST", @"App Attest unavailable", nil);
        return;
    }

    NSData *data = [challenge dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSData *hash = [NSData dataWithBytes:digest length:sizeof(digest)];

    // Only keep the handle of a pending enrollment. The private key stays in the Secure Enclave.
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSString *pending = [@"AppAttest.pending." stringByAppendingString:device];
    void (^attest)(NSString *) = ^(NSString *keyId) {
        [service attestKey:keyId clientDataHash:hash completionHandler:^(NSData *object, NSError *error) {
            // Apple requires retrying serverUnavailable with the same key on a later launch.
            if (![error.domain isEqualToString:DCErrorDomain] || error.code != DCErrorServerUnavailable) {
                [defaults removeObjectForKey:pending];
            }
            if (error || !object.length) {
                reject(@"E_ATTEST", @"App Attest failed", nil);
                return;
            }
            resolve(@{@"keyId": keyId, @"proof": [object base64EncodedStringWithOptions:0]});
        }];
    };

    NSString *existing = [defaults stringForKey:pending];
    if (existing.length) {
        attest(existing);
        return;
    }
    [service generateKeyWithCompletionHandler:^(NSString *keyId, NSError *error) {
        if (error || !keyId.length) {
            reject(@"E_ATTEST", @"App Attest key unavailable", nil);
            return;
        }
        [defaults setObject:keyId forKey:pending];
        attest(keyId);
    }];
}

@end
