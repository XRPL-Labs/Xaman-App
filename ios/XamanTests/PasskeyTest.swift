//
//  PasskeyTest.swift
//  XamanTests
//
//  The parts of the passkey module that need no system sheet: base64url, the WebAuthn options, the error values
//  and the WebAuthn responses.
//

import AuthenticationServices
import XCTest
@testable import Xaman

class PasskeyTest: XCTestCase {
  let authorizationDomain = "com.apple.AuthenticationServices.AuthorizationError"

  func creationJson(_ change: (inout [String: Any]) -> Void = { _ in }) -> String {
    var options: [String: Any] = [
      "rp": ["id": "xaman.app", "name": "Xaman"],
      "user": ["id": "AQIDBA", "name": "rTest", "displayName": "Test account"],
      "challenge": "AAECAwQFBgcICQoLDA0ODw",
      "pubKeyCredParams": [["type": "public-key", "alg": -7], ["type": "public-key", "alg": -257]],
    ]
    change(&options)
    return String(data: try! JSONSerialization.data(withJSONObject: options), encoding: .utf8)!
  }

  func requestJson(_ change: (inout [String: Any]) -> Void = { _ in }) -> String {
    var options: [String: Any] = [
      "rpId": "xaman.app",
      "challenge": "AAECAwQFBgcICQoLDA0ODw",
    ]
    change(&options)
    return String(data: try! JSONSerialization.data(withJSONObject: options), encoding: .utf8)!
  }

  func failure(_ run: () throws -> Any) -> PasskeyFailure? {
    do {
      _ = try run()
      return nil
    } catch {
      return error as? PasskeyFailure
    }
  }

  /* base64url ==================================================================== */
  func testBase64UrlEncode() {
    XCTAssertEqual("", PasskeyBase64Url.encode(Data()))
    XCTAssertEqual("AA", PasskeyBase64Url.encode(Data([0])))
    XCTAssertEqual("AAE", PasskeyBase64Url.encode(Data([0, 1])))
    XCTAssertEqual("AAEC", PasskeyBase64Url.encode(Data([0, 1, 2])))
    // the two characters that differ from base64, and no padding
    XCTAssertEqual("-_-_", PasskeyBase64Url.encode(Data([0xFB, 0xFF, 0xBF])))
    XCTAssertEqual("_w", PasskeyBase64Url.encode(Data([0xFF])))
  }

  func testBase64UrlDecode() {
    XCTAssertEqual(Data(), PasskeyBase64Url.decode(""))
    XCTAssertEqual(Data([0]), PasskeyBase64Url.decode("AA"))
    XCTAssertEqual(Data([0, 1]), PasskeyBase64Url.decode("AAE"))
    XCTAssertEqual(Data([0xFB, 0xFF, 0xBF]), PasskeyBase64Url.decode("-_-_"))
    XCTAssertEqual(Data([0xFF]), PasskeyBase64Url.decode("_w"))
  }

  func testBase64UrlDecodeRefusesOtherText() {
    // plain base64 characters, padding, white space, a length no encoder gives
    XCTAssertNil(PasskeyBase64Url.decode("+/+/"))
    XCTAssertNil(PasskeyBase64Url.decode("AA=="))
    XCTAssertNil(PasskeyBase64Url.decode("AA E"))
    XCTAssertNil(PasskeyBase64Url.decode("AAECA"))
    XCTAssertNil(PasskeyBase64Url.decode("é"))
  }

  func testBase64UrlRoundTrip() {
    for length in 0 ..< 70 {
      let data = Data((0 ..< length).map { UInt8(($0 * 37 + length) % 256) })
      XCTAssertEqual(data, PasskeyBase64Url.decode(PasskeyBase64Url.encode(data)))
    }
  }

  /* create options ==================================================================== */
  func testCreationOptions() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson())
    XCTAssertEqual("xaman.app", options.rpId)
    XCTAssertEqual(Data([1, 2, 3, 4]), options.userId)
    XCTAssertEqual("rTest", options.userName)
    XCTAssertEqual("Test account", options.displayName)
    XCTAssertEqual(Data((0 ..< 16).map { UInt8($0) }), options.challenge)
    XCTAssertEqual([-7, -257], options.algorithms)
    XCTAssertNil(options.userVerification)
    XCTAssertNil(options.residentKey)
    XCTAssertNil(options.attestation)
    XCTAssertEqual([], options.excludeCredentials)
    XCTAssertFalse(options.prfRequested)
    XCTAssertNil(options.prfEval)
    XCTAssertNil(options.largeBlobSupport)
  }

  func testCreationOptionsWithAllParts() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = [
        "authenticatorAttachment": "platform", "residentKey": "required", "userVerification": "required",
      ]
      $0["excludeCredentials"] = [
        ["type": "public-key", "id": "AQID"],
        ["type": "something-else", "id": "not base64url, and ignored"],
        ["type": "public-key", "id": "BAUG", "transports": ["internal"]],
      ]
      $0["extensions"] = ["prf": ["eval": ["first": "AQ", "second": "Ag"]]]
      $0["timeout"] = 60000
      $0["attestation"] = "none"
    })
    XCTAssertEqual("required", options.userVerification)
    XCTAssertEqual("required", options.residentKey)
    XCTAssertEqual("none", options.attestation)
    XCTAssertEqual(
      [
        PasskeyDescriptor(id: Data([1, 2, 3]), transports: []),
        PasskeyDescriptor(id: Data([4, 5, 6]), transports: ["internal"]),
      ],
      options.excludeCredentials
    )
    XCTAssertTrue(options.prfRequested)
    XCTAssertEqual(PasskeyPrfValues(first: Data([1]), second: Data([2])), options.prfEval)
  }

  func testCreationAlgorithmsResidentKeyAndAttestation() throws {
    // the algorithms of the public-key entries, in order; another type and a value that is not a number are left out
    let algorithms = try PasskeyOptionsParser.creation(json: creationJson {
      $0["pubKeyCredParams"] = [
        ["type": "public-key", "alg": -8], ["type": "other", "alg": -7], ["type": "public-key", "alg": true],
        ["type": "public-key", "alg": -7],
      ]
    }).algorithms
    XCTAssertEqual([-8, -7], algorithms)
    XCTAssertEqual([], try PasskeyOptionsParser.creation(json: creationJson {
      $0["pubKeyCredParams"] = [["type": "public-key", "alg": true]]
    }).algorithms)

    // the older field requireResidentKey; residentKey wins when both are there
    XCTAssertEqual("required", try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = ["requireResidentKey": true]
    }).residentKey)
    XCTAssertNil(try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = ["requireResidentKey": false]
    }).residentKey)
    XCTAssertEqual("discouraged", try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = ["requireResidentKey": true, "residentKey": "discouraged"]
    }).residentKey)

    // values that are not known count as not given
    let unknown = try PasskeyOptionsParser.creation(json: creationJson {
      $0["attestation"] = "full"
      $0["authenticatorSelection"] = ["residentKey": "always", "authenticatorAttachment": "cross-platform"]
    })
    XCTAssertNil(unknown.attestation)
    XCTAssertNil(unknown.residentKey)
    XCTAssertEqual("enterprise", try PasskeyOptionsParser.creation(json: creationJson { $0["attestation"] = "enterprise" }).attestation)
  }

  func testCreationLargeBlob() throws {
    func support(_ largeBlob: Any) throws -> String? {
      return try PasskeyOptionsParser.creation(json: creationJson { $0["extensions"] = ["largeBlob": largeBlob] }).largeBlobSupport
    }
    XCTAssertEqual("required", try support(["support": "required"]))
    XCTAssertEqual("preferred", try support(["support": "preferred"]))
    XCTAssertEqual("preferred", try support([:] as [String: Any]))
    XCTAssertNil(try PasskeyOptionsParser.creation(json: creationJson { $0["extensions"] = ["prf": [:] as [String: Any]] }).largeBlobSupport)

    let invalid: [(String, Any)] = [
      ("a text", "required"),
      ("support another value", ["support": "always"]),
      ("support a number", ["support": 1]),
      ("read in create", ["read": true]),
      ("write in create", ["write": "AAEC"]),
    ]
    for (name, largeBlob) in invalid {
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, failure { try support(largeBlob) as Any }?.code, name)
    }
  }

  func testCreationPrfSupportCheckOnly() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson { $0["extensions"] = ["prf": [:] as [String: Any]] })
    XCTAssertTrue(options.prfRequested)
    XCTAssertNil(options.prfEval)
  }

  func testCreationUnknownUserVerificationCountsAsNotGiven() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = ["userVerification": "always"]
    })
    XCTAssertNil(options.userVerification)
  }

  func testCreationInvalidOptions() {
    let cases: [(String, String)] = [
      ("not json", "{"),
      ("a list", "[]"),
      ("no rp", creationJson { $0["rp"] = nil }),
      ("no rp.id", creationJson { $0["rp"] = ["name": "Xaman"] }),
      ("empty rp.id", creationJson { $0["rp"] = ["id": "", "name": "Xaman"] }),
      ("no user", creationJson { $0["user"] = nil }),
      ("no user.id", creationJson { $0["user"] = ["name": "rTest"] }),
      ("user.id not base64url", creationJson { $0["user"] = ["id": "AQ==", "name": "rTest"] }),
      ("user.id too long", creationJson {
        $0["user"] = ["id": PasskeyBase64Url.encode(Data(repeating: 1, count: 65)), "name": "rTest"]
      }),
      ("no user.name", creationJson { $0["user"] = ["id": "AQIDBA"] }),
      ("user.displayName a number", creationJson { $0["user"] = ["id": "AQIDBA", "name": "rTest", "displayName": 1] }),
      ("no challenge", creationJson { $0["challenge"] = nil }),
      ("challenge not base64url", creationJson { $0["challenge"] = "a+b/" }),
      ("challenge a number", creationJson { $0["challenge"] = 12 }),
      ("pubKeyCredParams an object", creationJson { $0["pubKeyCredParams"] = ["alg": -7] }),
      ("authenticatorSelection a string", creationJson { $0["authenticatorSelection"] = "platform" }),
      ("excludeCredentials an object", creationJson { $0["excludeCredentials"] = ["id": "AQID"] }),
      ("excludeCredentials entry a string", creationJson { $0["excludeCredentials"] = ["AQID"] }),
      ("excludeCredentials id not base64url", creationJson {
        $0["excludeCredentials"] = [["type": "public-key", "id": "A Q"]]
      }),
      ("extensions a list", creationJson { $0["extensions"] = ["prf"] }),
      ("prf a string", creationJson { $0["extensions"] = ["prf": "yes"] }),
      ("prf eval without first", creationJson { $0["extensions"] = ["prf": ["eval": ["second": "AQ"]]] }),
      ("prf eval first not base64url", creationJson { $0["extensions"] = ["prf": ["eval": ["first": "="]]] }),
      ("prf eval second not base64url", creationJson {
        $0["extensions"] = ["prf": ["eval": ["first": "AQ", "second": "="]]]
      }),
      ("prf evalByCredential in create", creationJson {
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID": ["first": "AQ"]]]]
      }),
    ]
    for (name, json) in cases {
      let result = failure { try PasskeyOptionsParser.creation(json: json) }
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, result?.code, name)
    }
  }

  func testCreationWithoutPubKeyCredParamsIsEs256() throws {
    XCTAssertEqual([-7], try PasskeyOptionsParser.creation(json: creationJson { $0["pubKeyCredParams"] = nil }).algorithms)
    XCTAssertEqual([-7], try PasskeyOptionsParser.creation(json: creationJson { $0["pubKeyCredParams"] = [Any]() }).algorithms)
  }

  /* which authenticator, and what it can do ==================================================================== */
  func testAuthenticatorsSetting() {
    XCTAssertEqual(PasskeyAuthenticators.platform, PasskeyAuthenticators.from(nil))
    XCTAssertEqual(PasskeyAuthenticators.platform, PasskeyAuthenticators.from([:]))
    XCTAssertEqual(PasskeyAuthenticators.platform, PasskeyAuthenticators.from(["authenticators": "platform"]))
    XCTAssertEqual(PasskeyAuthenticators.securityKey, PasskeyAuthenticators.from(["authenticators": "security-key"]))
    XCTAssertEqual(PasskeyAuthenticators.any, PasskeyAuthenticators.from(["authenticators": "any"]))
    // a value this app version does not know, or another type: the default
    XCTAssertEqual(PasskeyAuthenticators.platform, PasskeyAuthenticators.from(["authenticators": "hybrid"]))
    XCTAssertEqual(PasskeyAuthenticators.platform, PasskeyAuthenticators.from(["authenticators": 2]))

    XCTAssertTrue(PasskeyAuthenticators.platform.includesPlatform)
    XCTAssertFalse(PasskeyAuthenticators.platform.includesSecurityKey)
    XCTAssertFalse(PasskeyAuthenticators.securityKey.includesPlatform)
    XCTAssertTrue(PasskeyAuthenticators.securityKey.includesSecurityKey)
    XCTAssertTrue(PasskeyAuthenticators.any.includesPlatform)
    XCTAssertTrue(PasskeyAuthenticators.any.includesSecurityKey)
  }

  func testWhichRequestsACreateMakes() throws {
    let es256 = try PasskeyOptionsParser.creation(json: creationJson())
    let eddsaOnly = try PasskeyOptionsParser.creation(json: creationJson {
      $0["pubKeyCredParams"] = [["type": "public-key", "alg": -8]]
    })
    let none = try PasskeyOptionsParser.creation(json: creationJson {
      $0["pubKeyCredParams"] = [["type": "other", "alg": -7]]
    })

    XCTAssertTrue(try PasskeyCapabilities.platformCanServe(es256, .platform))
    XCTAssertTrue(try PasskeyCapabilities.platformCanServe(es256, .any))
    XCTAssertFalse(try PasskeyCapabilities.platformCanServe(es256, .securityKey))
    XCTAssertFalse(try PasskeyCapabilities.securityKeyCanServe(es256, .platform))
    XCTAssertTrue(try PasskeyCapabilities.securityKeyCanServe(es256, .securityKey))
    XCTAssertTrue(try PasskeyCapabilities.securityKeyCanServe(es256, .any))

    // Apple platform passkeys are ES256 only: asked for alone it is NOT_SUPPORTED, with a security key the
    // security key request stays
    XCTAssertEqual(PasskeyErrorCode.notSupported, failure { try PasskeyCapabilities.platformCanServe(eddsaOnly, .platform) }?.code)
    XCTAssertFalse(try PasskeyCapabilities.platformCanServe(eddsaOnly, .any))
    XCTAssertTrue(try PasskeyCapabilities.securityKeyCanServe(eddsaOnly, .any))
    XCTAssertTrue(try PasskeyCapabilities.securityKeyCanServe(eddsaOnly, .securityKey))

    XCTAssertEqual(PasskeyErrorCode.notSupported, failure { try PasskeyCapabilities.securityKeyCanServe(none, .securityKey) }?.code)
    XCTAssertEqual(PasskeyErrorCode.notSupported, failure { try PasskeyCapabilities.platformCanServe(none, .platform) }?.code)
  }

  func testExtensionsPerOsVersionStrict() {
    let ios16 = PasskeyCapabilities(platformPrf: false, platformLargeBlob: false, securityKeyPrf: false)
    let ios17 = PasskeyCapabilities(platformPrf: false, platformLargeBlob: true, securityKeyPrf: false)
    let ios18 = PasskeyCapabilities(platformPrf: true, platformLargeBlob: true, securityKeyPrf: false)
    let ios264 = PasskeyCapabilities(platformPrf: true, platformLargeBlob: true, securityKeyPrf: true)

    // strict (the default): the error value, or nil when the request goes on
    func code(_ os: PasskeyCapabilities, _ authenticators: PasskeyAuthenticators, prf: Bool = false, largeBlob: PasskeyLargeBlobNeed = .none) -> String? {
      return failure { try os.plan(authenticators: authenticators, prf: prf, largeBlob: largeBlob, lenient: false) }?.code
    }

    // no extension: every version, every kind
    for os in [ios16, ios17, ios18, ios264] {
      for authenticators in [PasskeyAuthenticators.platform, .securityKey, .any] {
        XCTAssertNil(code(os, authenticators))
        XCTAssertEqual(PasskeyExtensionPlan(), try os.plan(authenticators: authenticators, prf: false, largeBlob: .none, lenient: false))
      }
    }

    // PRF: platform from iOS 18, security key from iOS 26.4; "any" needs both
    XCTAssertEqual(PasskeyErrorCode.prfNotSupported, code(ios16, .platform, prf: true))
    XCTAssertEqual(PasskeyErrorCode.prfNotSupported, code(ios17, .platform, prf: true))
    XCTAssertNil(code(ios18, .platform, prf: true))
    XCTAssertEqual(PasskeyErrorCode.prfNotSupported, code(ios18, .securityKey, prf: true))
    XCTAssertEqual(PasskeyErrorCode.prfNotSupported, code(ios18, .any, prf: true))
    XCTAssertNil(code(ios264, .securityKey, prf: true))
    XCTAssertNil(code(ios264, .any, prf: true))

    // largeBlob required (create) and read / write (get): platform from iOS 17; never for a security key
    for need in [PasskeyLargeBlobNeed.required, .readOrWrite] {
      XCTAssertEqual(PasskeyErrorCode.largeBlobNotSupported, code(ios16, .platform, largeBlob: need))
      XCTAssertNil(code(ios17, .platform, largeBlob: need))
      XCTAssertNil(code(ios264, .platform, largeBlob: need))
      XCTAssertEqual(PasskeyErrorCode.largeBlobNotSupported, code(ios264, .securityKey, largeBlob: need))
      XCTAssertEqual(PasskeyErrorCode.largeBlobNotSupported, code(ios264, .any, largeBlob: need))
    }

    // both asked: PRF is checked first
    XCTAssertEqual(PasskeyErrorCode.prfNotSupported, code(ios17, .platform, prf: true, largeBlob: .required))
    XCTAssertNil(code(ios18, .platform, prf: true, largeBlob: .required))

    // what goes where when everything can be done
    XCTAssertEqual(
      PasskeyExtensionPlan(platformPrf: true, platformLargeBlob: true, securityKeyPrf: false),
      try ios18.plan(authenticators: .platform, prf: true, largeBlob: .required, lenient: false)
    )
    XCTAssertEqual(
      PasskeyExtensionPlan(platformPrf: true, platformLargeBlob: false, securityKeyPrf: true),
      try ios264.plan(authenticators: .any, prf: true, largeBlob: .none, lenient: false)
    )
  }

  // largeBlob "preferred" goes on without the extension where it cannot be done, whatever the setting (WebAuthn)
  func testLargeBlobPreferredIsAlwaysLenient() throws {
    let ios16 = PasskeyCapabilities(platformPrf: false, platformLargeBlob: false, securityKeyPrf: false)
    let ios17 = PasskeyCapabilities(platformPrf: false, platformLargeBlob: true, securityKeyPrf: false)
    for lenient in [false, true] {
      let old = try ios16.plan(authenticators: .platform, prf: false, largeBlob: .preferred, lenient: lenient)
      XCTAssertFalse(old.platformLargeBlob)
      XCTAssertEqual(["largeBlob"], old.platformSkipped)

      let platform = try ios17.plan(authenticators: .platform, prf: false, largeBlob: .preferred, lenient: lenient)
      XCTAssertTrue(platform.platformLargeBlob)
      XCTAssertEqual([], platform.platformSkipped)

      // both kinds in one sheet: the platform passkey gets it, the security key does not
      let any = try ios17.plan(authenticators: .any, prf: false, largeBlob: .preferred, lenient: lenient)
      XCTAssertTrue(any.platformLargeBlob)
      XCTAssertEqual([], any.platformSkipped)
      XCTAssertEqual(["largeBlob"], any.securityKeySkipped)

      let key = try ios17.plan(authenticators: .securityKey, prf: false, largeBlob: .preferred, lenient: lenient)
      XCTAssertFalse(key.platformLargeBlob)
      XCTAssertEqual(["largeBlob"], key.securityKeySkipped)
    }
  }

  // "skip": each kind of authenticator gets the extensions it can do; the rest is named, not refused
  func testLenientExtensions() throws {
    let ios16 = PasskeyCapabilities(platformPrf: false, platformLargeBlob: false, securityKeyPrf: false)
    let ios18 = PasskeyCapabilities(platformPrf: true, platformLargeBlob: true, securityKeyPrf: false)

    // the case strict cannot give: a platform passkey with PRF, a security key without, in one sheet
    let any = try ios18.plan(authenticators: .any, prf: true, largeBlob: .none, lenient: true)
    XCTAssertEqual(
      PasskeyExtensionPlan(platformPrf: true, platformLargeBlob: false, securityKeyPrf: false, platformSkipped: [], securityKeySkipped: ["prf"]),
      any
    )

    let old = try ios16.plan(authenticators: .platform, prf: true, largeBlob: .readOrWrite, lenient: true)
    XCTAssertEqual(
      PasskeyExtensionPlan(platformPrf: false, platformLargeBlob: false, securityKeyPrf: false, platformSkipped: ["prf", "largeBlob"], securityKeySkipped: []),
      old
    )

    let key = try ios18.plan(authenticators: .securityKey, prf: true, largeBlob: .readOrWrite, lenient: true)
    XCTAssertEqual(["prf", "largeBlob"], key.securityKeySkipped)
    XCTAssertFalse(key.securityKeyPrf)

    // "required" stays strict, also with the lenient setting
    XCTAssertEqual(
      PasskeyErrorCode.largeBlobNotSupported,
      failure { try ios16.plan(authenticators: .platform, prf: false, largeBlob: .required, lenient: true) }?.code
    )
    XCTAssertEqual(
      PasskeyErrorCode.largeBlobNotSupported,
      failure { try ios18.plan(authenticators: .any, prf: false, largeBlob: .required, lenient: true) }?.code
    )
  }

  func testSettings() {
    let none = PasskeySettings(nil)
    XCTAssertEqual(.platform, none.authenticators)
    XCTAssertFalse(none.preferImmediatelyAvailable)
    XCTAssertNil(none.timeout)
    XCTAssertFalse(none.lenientExtensions)

    let all = PasskeySettings([
      "authenticators": "any", "preferImmediatelyAvailable": true, "timeoutMs": 2500, "unsupportedExtensions": "skip",
    ])
    XCTAssertEqual(.any, all.authenticators)
    XCTAssertTrue(all.preferImmediatelyAvailable)
    XCTAssertEqual(2.5, all.timeout)
    XCTAssertTrue(all.lenientExtensions)

    // values this app version does not know, or of another type: the defaults
    let odd = PasskeySettings(["timeoutMs": "soon", "preferImmediatelyAvailable": 1, "unsupportedExtensions": "ignore"])
    XCTAssertNil(odd.timeout)
    XCTAssertFalse(odd.preferImmediatelyAvailable)
    XCTAssertFalse(odd.lenientExtensions)
    XCTAssertNil(PasskeySettings(["timeoutMs": 0]).timeout)
    XCTAssertNil(PasskeySettings(["timeoutMs": -5]).timeout)
    XCTAssertNil(PasskeySettings(["timeoutMs": true]).timeout)
    XCTAssertNil(PasskeySettings(["timeoutMs": Double.nan]).timeout)
    // a small value is a limit (1 ms), not "no limit"; a very large one is 24 hours
    XCTAssertEqual(0.001, PasskeySettings(["timeoutMs": 0.2]).timeout)
    XCTAssertEqual(0.001, PasskeySettings(["timeoutMs": 0.5]).timeout)
    XCTAssertEqual(6.0, PasskeySettings(["timeoutMs": 6000]).timeout)
    XCTAssertEqual(86400.0, PasskeySettings(["timeoutMs": 9.2e18]).timeout)
    XCTAssertEqual(86400.0, PasskeySettings(["timeoutMs": Double.infinity]).timeout)
    XCTAssertFalse(PasskeySettings(["unsupportedExtensions": "fail"]).lenientExtensions)
  }

  /* one request at a time: the state machine ==================================================================== */
  final class Answers {
    var list: [String] = []
    func completion(_ name: String) -> PasskeyCompletion {
      return { response, code, message, native in
        let by = (native?["endedBy"] as? String).map { " by the \($0) on \(native?["platform"] as? String ?? "?")" } ?? ""
        self.list.append("\(name): \(response ?? "-") \(code ?? "-") \(message ?? "-") \(native?["tag"] as? String ?? "-")\(by)")
      }
    }
  }

  func testOneRequestAtATimeAndOneAnswer() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let first = slot.begin(answers.completion("first"))
    XCTAssertNotNil(first)
    XCTAssertTrue(slot.current === first)
    // IN_PROGRESS for a second request while the first is open
    XCTAssertNil(slot.begin(answers.completion("second")))

    var released = 0
    first?.onSettled = { released += 1 }
    XCTAssertTrue(slot.finish(first!, response: "{}", code: nil, message: nil, native: nil))
    XCTAssertNil(slot.current)
    XCTAssertTrue(first!.settled)
    // a second answer for the same request is dropped
    XCTAssertFalse(slot.finish(first!, response: nil, code: "FAILED", message: "again", native: nil))
    XCTAssertEqual(["first: {} - - -"], answers.list)
    XCTAssertEqual(1, released)
    // free again
    XCTAssertNotNil(slot.begin(answers.completion("third")))
  }

  // cancel() / the time limit, and the system answers: JS gets the end the module asked for, with the raw values
  func testTheModuleEndsARequestAndTheSystemAnswers() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let pending = slot.begin(answers.completion("get"))!
    var closed = 0
    var forcedEnd: (() -> Void)?

    XCTAssertEqual(.ended, slot.end(pending, code: PasskeyErrorCode.timedOut, message: "limit", close: { closed += 1 }, later: { forcedEnd = $0 }))
    XCTAssertEqual(1, closed)
    XCTAssertEqual(PasskeyErrorCode.timedOut, pending.endCode)
    // a second ask does nothing new: the end is under way, and its error value stays
    XCTAssertEqual(.ended, slot.end(pending, code: PasskeyErrorCode.cancelled, message: "again", close: { closed += 1 }, later: { _ in XCTFail("planned once") }))
    XCTAssertEqual(1, closed)

    // the system answers with "canceled"
    XCTAssertTrue(slot.finish(pending, response: nil, code: PasskeyErrorCode.cancelled, message: "1001", native: ["tag": "raw"]))
    XCTAssertEqual(["get: - TIMED_OUT limit raw by the module on ?"], answers.list)
    XCTAssertNil(slot.current)
    // the forced end that was planned finds a request with its answer
    forcedEnd?()
    XCTAssertEqual(1, answers.list.count)
  }

  // the system never answers: the forced end answers the request and frees the slot; a late answer is dropped
  func testTheSystemNeverAnswers() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let stuck = slot.begin(answers.completion("stuck"))!
    var released = 0
    stuck.onSettled = { released += 1 }
    var forcedEnd: (() -> Void)?
    XCTAssertEqual(.ended, slot.end(stuck, code: PasskeyErrorCode.cancelled, message: "Cancelled by the app", close: {}, later: { forcedEnd = $0 }))
    // still open until the time is over
    XCTAssertTrue(slot.current === stuck)
    XCTAssertNil(slot.begin(answers.completion("too early")))

    forcedEnd?()
    XCTAssertEqual(["stuck: - CANCELLED Cancelled by the app - by the module on ios"], answers.list)
    XCTAssertNil(slot.current)
    XCTAssertEqual(1, released)

    // the next request works; the late callback of the old controller reaches nobody
    let next = slot.begin(answers.completion("next"))!
    XCTAssertFalse(slot.finish(stuck, response: "{\"late\":true}", code: nil, message: nil, native: nil))
    XCTAssertFalse(slot.finish(stuck, response: nil, code: "FAILED", message: "late", native: nil))
    XCTAssertTrue(slot.current === next)
    XCTAssertEqual(1, answers.list.count)
    XCTAssertTrue(slot.finish(next, response: "{}", code: nil, message: nil, native: nil))
    XCTAssertEqual("next: {} - - -", answers.list.last)
  }

  // the user ended the sheet with a result in the moment the module asked for the end: the result is kept
  func testAResultBeforeTheForcedEndIsKept() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let pending = slot.begin(answers.completion("create"))!
    var forcedEnd: (() -> Void)?
    slot.end(pending, code: PasskeyErrorCode.cancelled, message: "Cancelled by the app", close: {}, later: { forcedEnd = $0 })
    XCTAssertTrue(slot.finish(pending, response: "{\"id\":\"x\"}", code: nil, message: nil, native: nil))
    forcedEnd?()
    XCTAssertEqual(["create: {\"id\":\"x\"} - - -"], answers.list)
  }

  func testNothingToEndWhenNothingIsOpen() {
    let slot = PasskeyRequestSlot()
    var closed = 0
    let none: (@escaping () -> Void) -> Void = { _ in XCTFail("no forced end") }
    XCTAssertEqual(.nothingOpen, slot.end(slot.current, code: PasskeyErrorCode.cancelled, message: "x", close: { closed += 1 }, later: none))
    let done = slot.begin({ _, _, _, _ in })!
    slot.finish(done, response: "{}", code: nil, message: nil, native: nil)
    XCTAssertEqual(.nothingOpen, slot.end(done, code: PasskeyErrorCode.cancelled, message: "x", close: { closed += 1 }, later: none))
    XCTAssertEqual(0, closed)
    XCTAssertEqual("ENDED", PasskeyEndResult.ended.rawValue)
    XCTAssertEqual("NOTHING_OPEN", PasskeyEndResult.nothingOpen.rawValue)
  }

  // A reload of JS: the old module instance ends the request it started, as cancel() does. The sheet is asked to
  // close first; the request (and with it the controller) stays until the system answers or the grace time.
  func testAModuleInstanceEndsItsOwnRequestAfterAReload() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let oldModule = NSObject()
    let newModule = NSObject()
    let old = slot.begin(answers.completion("old"), owner: oldModule)!
    XCTAssertTrue(slot.current(of: oldModule) === old)
    XCTAssertNil(slot.current(of: newModule))

    var closed = 0
    var forcedEnd: (() -> Void)?
    let result = slot.end(
      slot.current(of: oldModule),
      code: PasskeyErrorCode.cancelled,
      message: "The app reloaded",
      close: {
        closed += 1
        // the request is still open when the system is asked to close the sheet
        XCTAssertFalse(old.settled)
        XCTAssertTrue(slot.current === old)
      },
      later: { forcedEnd = $0 }
    )
    XCTAssertEqual(.ended, result)
    XCTAssertEqual(1, closed)
    // until the answer of the system (or the grace time) the new JS side gets IN_PROGRESS
    XCTAssertNil(slot.begin(answers.completion("too early"), owner: newModule))

    slot.finish(old, response: nil, code: PasskeyErrorCode.cancelled, message: "1001", native: ["tag": "raw"])
    XCTAssertEqual(["old: - CANCELLED The app reloaded raw by the module on ?"], answers.list)
    XCTAssertNil(slot.current)

    // The new JS side starts a request. The old instance is torn down late, or again: the new request is not
    // touched, and the grace timer of the old one finds a request with its answer.
    let next = slot.begin(answers.completion("next"), owner: newModule)!
    XCTAssertNil(slot.current(of: oldModule))
    let late = slot.end(
      slot.current(of: oldModule),
      code: PasskeyErrorCode.cancelled,
      message: "The app reloaded",
      close: { XCTFail("the request of the new JS side must not be closed") },
      later: { _ in XCTFail("no forced end") }
    )
    XCTAssertEqual(.nothingOpen, late)
    forcedEnd?()
    XCTAssertNil(next.endCode)
    XCTAssertFalse(next.settled)
    XCTAssertTrue(slot.current === next)
    XCTAssertTrue(slot.current(of: newModule) === next)
    XCTAssertEqual(1, answers.list.count)
  }

  // the time limit gives the request to its block when the time is over, and only while the request is open
  func testTheTimeLimitOfARequest() {
    let slot = PasskeyRequestSlot()
    let pending = slot.begin({ _, _, _, _ in })!
    let fired = expectation(description: "time limit")
    pending.startTimeLimit(0.05) { request in
      XCTAssertTrue(request === pending)
      fired.fulfill()
    }
    wait(for: [fired], timeout: 5)
    slot.finish(pending, response: "{}", code: nil, message: nil, native: nil)

    let answered = slot.begin({ _, _, _, _ in })!
    answered.startTimeLimit(0.05) { _ in XCTFail("the request has its answer") }
    slot.finish(answered, response: "{}", code: nil, message: nil, native: nil)
    let waited = expectation(description: "the time is over")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { waited.fulfill() }
    wait(for: [waited], timeout: 5)
  }

  // a request without a module instance (a test), and an instance that is gone, own nothing
  func testARequestBelongsToTheInstanceThatStartedIt() {
    let slot = PasskeyRequestSlot()
    let pending = slot.begin({ _, _, _, _ in })!
    XCTAssertNil(pending.owner)
    XCTAssertNil(slot.current(of: NSObject()))
    slot.finish(pending, response: "{}", code: nil, message: nil, native: nil)

    var module: NSObject? = NSObject()
    let owned = slot.begin({ _, _, _, _ in }, owner: module)!
    XCTAssertTrue(slot.current(of: module!) === owned)
    module = nil
    // the request does not keep the module instance alive
    XCTAssertNil(owned.owner)
  }

  // A stopped timer keeps its block until its time is over. The blocks must not hold the request: when the
  // request has its answer, it and its promise are free at once, not at the end of the time limit.
  func testTheTimersOfARequestDoNotKeepItAlive() {
    final class Token {
      let gone: () -> Void
      init(_ gone: @escaping () -> Void) { self.gone = gone }
      deinit { gone() }
    }
    let slot = PasskeyRequestSlot()
    weak var weakPending: PasskeyPending?
    var promiseReleased = false
    autoreleasepool {
      let token = Token { promiseReleased = true }
      let pending = slot.begin({ _, _, _, _ in _ = token })!
      weakPending = pending
      // the time limit: the function that the module calls (PasskeyAuthorization.start)
      pending.startTimeLimit(60) { _ in XCTFail("the time is not over") }
      // the close grace of an end
      slot.end(pending, code: PasskeyErrorCode.cancelled, message: "x", close: {}, later: { forcedEnd in pending.later(60, forcedEnd) })
      XCTAssertEqual(2, pending.timersWaiting)
      slot.finish(pending, response: nil, code: PasskeyErrorCode.cancelled, message: "1001", native: nil)
    }
    XCTAssertNil(weakPending, "the request is still alive: a timer block holds it")
    XCTAssertTrue(promiseReleased)
  }

  // the timers of a request (time limit, close grace) are stopped when the request has its answer
  func testTheTimersOfARequestStopWhenItHasItsAnswer() {
    let slot = PasskeyRequestSlot()
    let pending = slot.begin({ _, _, _, _ in })!
    var fired = 0
    pending.later(0.05) { fired += 1 }
    pending.later(30) { fired += 1 }
    XCTAssertEqual(2, pending.timersWaiting)

    slot.finish(pending, response: "{}", code: nil, message: nil, native: nil)
    XCTAssertEqual(0, pending.timersWaiting)
    // a timer asked after the answer is not made
    pending.later(0.01) { fired += 1 }
    XCTAssertEqual(0, pending.timersWaiting)

    let waited = expectation(description: "the time of the first timer is over")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { waited.fulfill() }
    wait(for: [waited], timeout: 5)
    XCTAssertEqual(0, fired)

    // a timer of an open request does fire
    let open = slot.begin({ _, _, _, _ in })!
    let done = expectation(description: "timer")
    open.later(0.05) { done.fulfill() }
    wait(for: [done], timeout: 5)
    slot.finish(open, response: "{}", code: nil, message: nil, native: nil)
  }

  // the time limit of an old request fires while a newer request is open: the newer one is not touched
  func testATimeLimitActsOnItsOwnRequestOnly() {
    let slot = PasskeyRequestSlot()
    let answers = Answers()
    let old = slot.begin(answers.completion("old"))!
    slot.finish(old, response: nil, code: PasskeyErrorCode.cancelled, message: "closed by the user", native: nil)
    let newer = slot.begin(answers.completion("newer"))!
    var closed = 0

    let result = slot.end(old, code: PasskeyErrorCode.timedOut, message: "limit", close: { closed += 1 }, later: { _ in XCTFail("no forced end") })
    XCTAssertEqual(.nothingOpen, result)
    XCTAssertEqual(0, closed)
    XCTAssertNil(newer.endCode)
    XCTAssertTrue(slot.current === newer)
    XCTAssertEqual(["old: - CANCELLED closed by the user -"], answers.list)
  }

  func testCapabilitiesOfThisOsVersion() {
    let current = PasskeyCapabilities.current
    if #available(iOS 17.0, *) { XCTAssertTrue(current.platformLargeBlob) } else { XCTAssertFalse(current.platformLargeBlob) }
    if #available(iOS 18.0, *) { XCTAssertTrue(current.platformPrf) } else { XCTAssertFalse(current.platformPrf) }
    if #available(iOS 26.4, *) { XCTAssertTrue(current.securityKeyPrf) } else { XCTAssertFalse(current.securityKeyPrf) }
  }

  func testSecurityKeyRequestValues() {
    guard #available(iOS 16.0, *) else { return }
    XCTAssertEqual([.usb, .nfc, .bluetooth], PasskeyRequests.transports(["usb", "nfc", "ble"]))
    XCTAssertEqual([.nfc], PasskeyRequests.transports(["internal", "nfc", "hybrid"]))
    // none that a security key has: all the transports of this device
    XCTAssertEqual(ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport.allSupported, PasskeyRequests.transports([]))
    XCTAssertEqual(ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport.allSupported, PasskeyRequests.transports(["internal"]))
    XCTAssertEqual("usb", PasskeyRequests.transportName(.usb))
    XCTAssertEqual("nfc", PasskeyRequests.transportName(.nfc))
    XCTAssertEqual("ble", PasskeyRequests.transportName(.bluetooth))

    XCTAssertEqual(.required, PasskeyRequests.userVerification("required"))
    XCTAssertEqual(.discouraged, PasskeyRequests.userVerification("discouraged"))
    XCTAssertNil(PasskeyRequests.userVerification(nil))
    XCTAssertEqual(.required, PasskeyRequests.residentKey("required"))
    XCTAssertEqual(.preferred, PasskeyRequests.residentKey("preferred"))
    XCTAssertNil(PasskeyRequests.residentKey("always"))
    XCTAssertEqual(.direct, PasskeyRequests.attestation("direct"))
    XCTAssertEqual(.enterprise, PasskeyRequests.attestation("enterprise"))
    XCTAssertEqual(ASAuthorizationPublicKeyCredentialAttestationKind.none, PasskeyRequests.attestation("none"))
    XCTAssertNil(PasskeyRequests.attestation(nil))
  }

  func testRequestsCarryTheOptions() throws {
    guard #available(iOS 16.0, *) else { return }
    let creation = try PasskeyOptionsParser.creation(json: creationJson {
      $0["pubKeyCredParams"] = [["type": "public-key", "alg": -7], ["type": "public-key", "alg": -8]]
      $0["authenticatorSelection"] = ["residentKey": "required", "userVerification": "discouraged"]
      $0["attestation"] = "direct"
      $0["excludeCredentials"] = [["type": "public-key", "id": "AQID", "transports": ["nfc"]]]
    })

    let noExtensions = PasskeyExtensionPlan()
    let securityKey = PasskeyRequests.securityKeyRegistration(creation, noExtensions) as? ASAuthorizationSecurityKeyPublicKeyCredentialRegistrationRequest
    XCTAssertEqual("xaman.app", securityKey?.relyingPartyIdentifier)
    XCTAssertEqual(creation.challenge, securityKey?.challenge)
    XCTAssertEqual(Data([1, 2, 3, 4]), securityKey?.userID)
    XCTAssertEqual("rTest", securityKey?.name)
    XCTAssertEqual("Test account", securityKey?.displayName)
    XCTAssertEqual([-7, -8], securityKey?.credentialParameters.map { $0.algorithm.rawValue })
    XCTAssertEqual(.required, securityKey?.residentKeyPreference)
    XCTAssertEqual(.discouraged, securityKey?.userVerificationPreference)
    XCTAssertEqual(.direct, securityKey?.attestationPreference)
    XCTAssertEqual([Data([1, 2, 3])], securityKey?.excludedCredentials.map { $0.credentialID })
    XCTAssertEqual([[.nfc]], securityKey?.excludedCredentials.map { $0.transports })

    let platform = PasskeyRequests.platformRegistration(creation, noExtensions) as? ASAuthorizationPlatformPublicKeyCredentialRegistrationRequest
    XCTAssertEqual("xaman.app", platform?.relyingPartyIdentifier)
    XCTAssertEqual("rTest", platform?.name)
    XCTAssertEqual(.discouraged, platform?.userVerificationPreference)

    let request = try PasskeyOptionsParser.request(json: requestJson {
      $0["allowCredentials"] = [["type": "public-key", "id": "AQID", "transports": ["usb", "nfc"]]]
      $0["userVerification"] = "required"
    })
    let securityKeyGet = PasskeyRequests.securityKeyAssertion(request, noExtensions) as? ASAuthorizationSecurityKeyPublicKeyCredentialAssertionRequest
    XCTAssertEqual(request.challenge, securityKeyGet?.challenge)
    XCTAssertEqual([Data([1, 2, 3])], securityKeyGet?.allowedCredentials.map { $0.credentialID })
    XCTAssertEqual([[.usb, .nfc]], securityKeyGet?.allowedCredentials.map { $0.transports })
    XCTAssertEqual(.required, securityKeyGet?.userVerificationPreference)
    let platformGet = PasskeyRequests.platformAssertion(request, noExtensions) as? ASAuthorizationPlatformPublicKeyCredentialAssertionRequest
    XCTAssertEqual([Data([1, 2, 3])], platformGet?.allowedCredentials.map { $0.credentialID })
  }

  /* get options ==================================================================== */
  func testRequestOptions() throws {
    let options = try PasskeyOptionsParser.request(json: requestJson())
    XCTAssertEqual("xaman.app", options.rpId)
    XCTAssertEqual(Data((0 ..< 16).map { UInt8($0) }), options.challenge)
    XCTAssertEqual([], options.allowCredentials)
    XCTAssertNil(options.userVerification)
    XCTAssertFalse(options.prfRequested)
    XCTAssertNil(options.prfEval)
    XCTAssertEqual([:], options.prfEvalByCredential)
    XCTAssertNil(options.largeBlob)
  }

  func testRequestLargeBlob() throws {
    let one = [["type": "public-key", "id": "AQID"]]
    func operation(_ largeBlob: Any, allow: Any? = nil) throws -> PasskeyLargeBlobOperation? {
      return try PasskeyOptionsParser.request(json: requestJson {
        $0["allowCredentials"] = allow
        $0["extensions"] = ["largeBlob": largeBlob]
      }).largeBlob
    }
    XCTAssertEqual(.read, try operation(["read": true]))
    XCTAssertNil(try operation(["read": false]))
    XCTAssertNil(try operation([:] as [String: Any]))
    XCTAssertEqual(.write(Data([0, 1, 2])), try operation(["write": "AAEC"], allow: one))
    XCTAssertEqual(.write(Data([0, 1, 2])), try operation(["write": "AAEC", "read": false], allow: one))

    let invalid: [(String, Any, Any?)] = [
      ("a list", ["read"], nil),
      ("support in get", ["support": "required"], nil),
      ("read a text", ["read": "yes"], nil),
      ("read a number", ["read": 1], nil),
      ("read and write", ["read": true, "write": "AAEC"], one),
      ("write not base64url", ["write": "a+b/"], one),
      ("write a number", ["write": 12], one),
      ("write without allowCredentials", ["write": "AAEC"], nil),
      ("write with two credentials", ["write": "AAEC"], one + [["type": "public-key", "id": "BAUG"]]),
    ]
    for (name, largeBlob, allow) in invalid {
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, failure { try operation(largeBlob, allow: allow) as Any }?.code, name)
    }
  }

  func testRequestOptionsWithAllParts() throws {
    let options = try PasskeyOptionsParser.request(json: requestJson {
      $0["allowCredentials"] = [["type": "public-key", "id": "AQID"], ["type": "public-key", "id": "BAUG"]]
      $0["userVerification"] = "discouraged"
      $0["extensions"] = [
        "prf": [
          "eval": ["first": "AQ"],
          "evalByCredential": ["BAUG": ["first": "Ag", "second": "Aw"]],
        ],
      ]
    })
    XCTAssertEqual([Data([1, 2, 3]), Data([4, 5, 6])], options.allowCredentials.map { $0.id })
    XCTAssertEqual("discouraged", options.userVerification)
    XCTAssertTrue(options.prfRequested)
    XCTAssertEqual(PasskeyPrfValues(first: Data([1]), second: nil), options.prfEval)
    XCTAssertEqual([Data([4, 5, 6]): PasskeyPrfValues(first: Data([2]), second: Data([3]))], options.prfEvalByCredential)
  }

  func testRequestInvalidOptions() {
    let cases: [(String, String)] = [
      ("not json", "nope"),
      ("no rpId", requestJson { $0["rpId"] = nil }),
      ("rpId a number", requestJson { $0["rpId"] = 5 }),
      ("no challenge", requestJson { $0["challenge"] = nil }),
      ("challenge with padding", requestJson { $0["challenge"] = "AAECAw==" }),
      ("allowCredentials a string", requestJson { $0["allowCredentials"] = "AQID" }),
      ("allowCredentials id missing", requestJson { $0["allowCredentials"] = [["type": "public-key"]] }),
      ("evalByCredential without allowCredentials", requestJson {
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID": ["first": "AQ"]]]]
      }),
      ("evalByCredential for a credential that is not allowed", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["BAUG": ["first": "AQ"]]]]
      }),
      ("evalByCredential key not base64url", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["AQ+D": ["first": "AQ"]]]]
      }),
      ("evalByCredential a list", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID"]]]
      }),
    ]
    for (name, json) in cases {
      let result = failure { try PasskeyOptionsParser.request(json: json) }
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, result?.code, name)
    }
  }

  /* error values ==================================================================== */
  func testErrorMapping() {
    let cases: [(Int, String, String)] = [
      (1001, "The operation couldn’t be completed.", PasskeyErrorCode.cancelled),
      (1001, "No credentials available for login.", PasskeyErrorCode.noCredential),
      (
        1004,
        "Application with identifier LK5BBJNJZ6.com.xrpllabs.xumm is not associated with domain xaman.app",
        PasskeyErrorCode.domainNotAssociated
      ),
      (
        1004,
        "The operation couldn’t be completed. Unable to verify webcredentials association of LK5BBJNJZ6.com.xrpllabs.xumm with domain xaman.app. Please try again in a few seconds.",
        PasskeyErrorCode.domainCheckPending
      ),
      (1004, "The operation couldn’t be completed.", PasskeyErrorCode.failed),
      (1006, "", PasskeyErrorCode.credentialExcluded),
      (1010, "", PasskeyErrorCode.notConfigured),
      (1000, "", PasskeyErrorCode.failed),
      (1002, "", PasskeyErrorCode.failed),
      (1003, "", PasskeyErrorCode.failed),
      (1005, "", PasskeyErrorCode.failed),
      (4242, "", PasskeyErrorCode.failed),
    ]
    for (code, text, expected) in cases {
      XCTAssertEqual(expected, PasskeyErrorMapper.code(domain: authorizationDomain, code: code, text: text), "\(code) \(text)")
    }
  }

  // "No passkey" comes in the language of the device; a user who closes the sheet gives no failure reason.
  // These are the answers of iOS 26.5 on a simulator in Dutch.
  func testNoCredentialDoesNotDependOnTheLanguage() {
    func code(_ text: String, reason: Bool, get: Bool) -> String {
      return PasskeyErrorMapper.code(domain: authorizationDomain, code: 1001, text: text, hasFailureReason: reason, isAssertion: get)
    }
    let dutch = "The operation couldn’t be completed. Geen inloggegevens beschikbaar. Geen inloggegevens beschikbaar."
    let closed = "The operation couldn’t be completed. (com.apple.AuthenticationServices.AuthorizationError error 1001.)"
    XCTAssertEqual(PasskeyErrorCode.noCredential, code(dutch, reason: true, get: true))
    XCTAssertEqual(PasskeyErrorCode.cancelled, code(closed, reason: false, get: true))
    XCTAssertEqual(PasskeyErrorCode.cancelled, code(closed, reason: false, get: false))
    // a create has no "no passkey": a failure reason there stays a cancel
    XCTAssertEqual(PasskeyErrorCode.cancelled, code(dutch, reason: true, get: false))
    // the English text still counts, with or without the other facts
    XCTAssertEqual(PasskeyErrorCode.noCredential, code("No credentials available for login.", reason: false, get: false))
    // only for 1001
    XCTAssertEqual(
      PasskeyErrorCode.failed,
      PasskeyErrorMapper.code(domain: authorizationDomain, code: 1004, text: dutch, hasFailureReason: true, isAssertion: true)
    )
  }

  func testErrorMappingOfAnotherDomainIsFailed() {
    XCTAssertEqual(
      PasskeyErrorCode.failed,
      PasskeyErrorMapper.code(domain: "NSCocoaErrorDomain", code: 1001, text: "No credentials available for login.")
    )
  }

  func testRawErrorValuesForJs() {
    let underlying = NSError(domain: "UnderlyingDomain", code: 12, userInfo: [
      NSLocalizedDescriptionKey: "underlying description",
      NSLocalizedFailureReasonErrorKey: "underlying reason",
    ])
    let error = NSError(domain: authorizationDomain, code: 1004, userInfo: [
      NSLocalizedDescriptionKey: "The operation couldn’t be completed.",
      NSLocalizedFailureReasonErrorKey: "Application with identifier A is not associated with domain xaman.app",
      NSUnderlyingErrorKey: underlying,
    ])
    let raw = PasskeyErrorMapper.raw(error)
    XCTAssertEqual("ios", raw["platform"] as? String)
    XCTAssertEqual(authorizationDomain, raw["domain"] as? String)
    XCTAssertEqual(1004, raw["code"] as? Int)
    XCTAssertEqual("The operation couldn’t be completed.", raw["description"] as? String)
    XCTAssertEqual("Application with identifier A is not associated with domain xaman.app", raw["failureReason"] as? String)
    let rawUnderlying = raw["underlying"] as? [String: Any]
    XCTAssertEqual("UnderlyingDomain", rawUnderlying?["domain"] as? String)
    XCTAssertEqual(12, rawUnderlying?["code"] as? Int)
    XCTAssertEqual("underlying description", rawUnderlying?["description"] as? String)
    XCTAssertEqual("underlying reason", rawUnderlying?["failureReason"] as? String)
    // JSON values only: React Native passes it to JS as it is
    XCTAssertTrue(JSONSerialization.isValidJSONObject(raw))

    // the mapping reads the same texts
    XCTAssertEqual(PasskeyErrorCode.domainNotAssociated, PasskeyErrorMapper.code(domain: error.domain, code: error.code, text: PasskeyErrorMapper.text(error)))
    let inUnderlying = NSError(domain: authorizationDomain, code: 1001, userInfo: [
      NSUnderlyingErrorKey: NSError(domain: "U", code: 1, userInfo: [NSLocalizedFailureReasonErrorKey: "No credentials available for login."]),
    ])
    XCTAssertEqual(PasskeyErrorCode.noCredential, PasskeyErrorMapper.code(domain: inUnderlying.domain, code: inUnderlying.code, text: PasskeyErrorMapper.text(inUnderlying)))

    // without a failure reason and an underlying error the keys are not there
    let plain = PasskeyErrorMapper.raw(NSError(domain: "D", code: 7, userInfo: nil))
    XCTAssertNil(plain["failureReason"])
    XCTAssertNil(plain["underlying"])
    XCTAssertNil(plain["userInfo"])
    XCTAssertEqual(7, plain["code"] as? Int)
  }

  // every entry of the error's userInfo in a form JSON can hold; errors at every level; long texts cut
  func testRawErrorHasTheWholeUserInfoInASafeForm() {
    let deepest = NSError(domain: "Deepest", code: 3, userInfo: [NSDebugDescriptionErrorKey: "debug of the deepest"])
    let middle = NSError(domain: "Middle", code: 2, userInfo: [NSUnderlyingErrorKey: deepest, "Extra": "value"])
    var info: [String: Any] = [
      NSLocalizedDescriptionKey: "top",
      NSUnderlyingErrorKey: middle,
      NSDebugDescriptionErrorKey: "debug of the top",
      NSLocalizedRecoverySuggestionErrorKey: "Try again",
      "Number": 42,
      "Flag": true,
      "Url": URL(string: "https://xaman.app/x")!,
      "ErrorValue": NSError(domain: "Inner", code: 9, userInfo: nil),
      "List": ["a", 1, NSError(domain: "InList", code: 5, userInfo: nil), Date()] as [Any],
      "Long": String(repeating: "x", count: 2000),
      "Object": NSObject(),
      "Data": Data([1, 2, 3]),
    ]
    if #available(iOS 14.5, *) {
      info[NSMultipleUnderlyingErrorsKey] = [NSError(domain: "One", code: 1, userInfo: nil), NSError(domain: "Two", code: 2, userInfo: nil)]
    }
    let raw = PasskeyErrorMapper.raw(NSError(domain: authorizationDomain, code: 1004, userInfo: info))

    XCTAssertTrue(JSONSerialization.isValidJSONObject(raw))
    XCTAssertEqual("debug of the top", raw["debugDescription"] as? String)
    let middleRaw = raw["underlying"] as? [String: Any]
    XCTAssertEqual("Middle", middleRaw?["domain"] as? String)
    XCTAssertEqual("value", (middleRaw?["userInfo"] as? [String: Any])?["Extra"] as? String)
    let deepestRaw = middleRaw?["underlying"] as? [String: Any]
    XCTAssertEqual("Deepest", deepestRaw?["domain"] as? String)
    XCTAssertEqual("debug of the deepest", deepestRaw?["debugDescription"] as? String)
    if #available(iOS 14.5, *) {
      XCTAssertEqual(["One", "Two"], (raw["underlyingErrors"] as? [[String: Any]])?.compactMap { $0["domain"] as? String })
    }

    let userInfo = raw["userInfo"] as? [String: Any]
    XCTAssertEqual("Try again", userInfo?[NSLocalizedRecoverySuggestionErrorKey] as? String)
    XCTAssertEqual(42, userInfo?["Number"] as? Int)
    XCTAssertEqual(true, userInfo?["Flag"] as? Bool)
    XCTAssertEqual("https://xaman.app/x", userInfo?["Url"] as? String)
    XCTAssertEqual("Inner", (userInfo?["ErrorValue"] as? [String: Any])?["domain"] as? String)
    let list = userInfo?["List"] as? [Any]
    XCTAssertEqual(3, list?.count)
    XCTAssertEqual("InList", (list?[2] as? [String: Any])?["domain"] as? String)
    XCTAssertEqual(PasskeyErrorMapper.maxText + 1, (userInfo?["Long"] as? String)?.count)
    // values JSON cannot hold are left out, and the keys that have their own place are not doubled
    XCTAssertNil(userInfo?["Object"])
    XCTAssertNil(userInfo?["Data"])
    XCTAssertNil(userInfo?[NSUnderlyingErrorKey])
    XCTAssertNil(userInfo?[NSLocalizedDescriptionKey])
    XCTAssertNil(userInfo?[NSDebugDescriptionErrorKey])
  }

  func testRawErrorStopsAtADepthAndASize() {
    // a chain of 10 errors: 4 levels below the top are kept
    var error = NSError(domain: "L10", code: 10, userInfo: nil)
    for level in stride(from: 9, through: 0, by: -1) {
      error = NSError(domain: "L\(level)", code: level, userInfo: [NSUnderlyingErrorKey: error])
    }
    var raw = PasskeyErrorMapper.raw(error)
    var depth = 0
    while let next = raw["underlying"] as? [String: Any] {
      raw = next
      depth += 1
    }
    XCTAssertEqual(PasskeyErrorMapper.maxDepth, depth)

    // many entries: a limit
    var many: [String: Any] = [:]
    for index in 0 ..< 100 { many["key\(index)"] = "value" }
    let limited = PasskeyErrorMapper.raw(NSError(domain: "D", code: 1, userInfo: many))["userInfo"] as? [String: Any]
    XCTAssertEqual(PasskeyErrorMapper.maxEntries, limited?.count)
  }

  func testErrorDomainIsTheSystemOne() {
    XCTAssertEqual(ASAuthorizationErrorDomain, PasskeyErrorMapper.authorizationErrorDomain)
    XCTAssertEqual(1001, ASAuthorizationError.canceled.rawValue)
    XCTAssertEqual(1004, ASAuthorizationError.failed.rawValue)
  }

  /* responses ==================================================================== */
  func json(_ text: String?) -> [String: Any] {
    guard let text = text, let parsed = try? JSONSerialization.jsonObject(with: text.data(using: .utf8)!) else {
      return [:]
    }
    return parsed as? [String: Any] ?? [:]
  }

  func testRegistrationResponse() {
    let result = json(PasskeyResponseBuilder.registration(
      credentialId: Data([0xFB, 0xFF, 0xBF]),
      clientDataJSON: Data("{}".utf8),
      attestationObject: Data([1, 2, 3]),
      attachment: "platform",
      transports: ["internal", "hybrid"],
      extensions: PasskeyExtensionResults()
    ))
    XCTAssertEqual("-_-_", result["id"] as? String)
    XCTAssertEqual("-_-_", result["rawId"] as? String)
    XCTAssertEqual("public-key", result["type"] as? String)
    XCTAssertEqual("platform", result["authenticatorAttachment"] as? String)
    let response = result["response"] as? [String: Any]
    XCTAssertEqual("e30", response?["clientDataJSON"] as? String)
    XCTAssertEqual("AQID", response?["attestationObject"] as? String)
    XCTAssertEqual(["internal", "hybrid"], response?["transports"] as? [String])
    XCTAssertEqual(0, (result["clientExtensionResults"] as? [String: Any])?.count)
  }

  func testRegistrationResponseOfASecurityKey() {
    let result = json(PasskeyResponseBuilder.registration(
      credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]),
      attachment: "cross-platform", transports: ["nfc", "usb"], extensions: PasskeyExtensionResults()
    ))
    XCTAssertEqual("cross-platform", result["authenticatorAttachment"] as? String)
    XCTAssertEqual(["nfc", "usb"], (result["response"] as? [String: Any])?["transports"] as? [String])

    // transports not known (below iOS 17.5): the key is not there
    let unknown = json(PasskeyResponseBuilder.registration(
      credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]),
      attachment: "cross-platform", transports: [], extensions: PasskeyExtensionResults()
    ))
    XCTAssertNil((unknown["response"] as? [String: Any])?["transports"])
  }

  func extensions(_ change: (inout PasskeyExtensionResults) -> Void) -> PasskeyExtensionResults {
    var results = PasskeyExtensionResults()
    change(&results)
    return results
  }

  func testRegistrationResponseWithExtensions() {
    func results(_ extensions: PasskeyExtensionResults) -> [String: Any]? {
      return json(PasskeyResponseBuilder.registration(
        credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]), attachment: nil,
        transports: [], extensions: extensions
      ))["clientExtensionResults"] as? [String: Any]
    }

    let enabledOnly = results(extensions { $0.prfEnabled = true })?["prf"] as? [String: Any]
    XCTAssertEqual(true, enabledOnly?["enabled"] as? Bool)
    XCTAssertNil(enabledOnly?["results"])

    let withResults = results(extensions {
      $0.prfEnabled = true
      $0.prfResults = PasskeyPrfValues(first: Data([0xFF]), second: Data([0xFE]))
    })
    let prfResults = (withResults?["prf"] as? [String: Any])?["results"] as? [String: Any]
    XCTAssertEqual("_w", prfResults?["first"] as? String)
    XCTAssertEqual("_g", prfResults?["second"] as? String)
    XCTAssertNil(withResults?["largeBlob"])

    XCTAssertEqual(true, (results(extensions { $0.largeBlobSupported = true })?["largeBlob"] as? [String: Any])?["supported"] as? Bool)
    XCTAssertEqual(false, (results(extensions { $0.largeBlobSupported = false })?["largeBlob"] as? [String: Any])?["supported"] as? Bool)
    XCTAssertNil(results(extensions { $0.largeBlobSupported = true })?["prf"])
  }

  func testAssertionResponse() {
    let result = json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1, 2, 3]),
      clientDataJSON: Data("{}".utf8),
      authenticatorData: Data([4, 5, 6]),
      signature: Data([7, 8, 9]),
      userHandle: Data([1, 2, 3, 4]),
      attachment: "platform",
      extensions: extensions { $0.prfResults = PasskeyPrfValues(first: Data([0xFF]), second: nil) }
    ))
    XCTAssertEqual("AQID", result["id"] as? String)
    XCTAssertEqual("AQID", result["rawId"] as? String)
    XCTAssertEqual("public-key", result["type"] as? String)
    let response = result["response"] as? [String: Any]
    XCTAssertEqual("e30", response?["clientDataJSON"] as? String)
    XCTAssertEqual("BAUG", response?["authenticatorData"] as? String)
    XCTAssertEqual("BwgJ", response?["signature"] as? String)
    XCTAssertEqual("AQIDBA", response?["userHandle"] as? String)
    let prf = (result["clientExtensionResults"] as? [String: Any])?["prf"] as? [String: Any]
    XCTAssertNil(prf?["enabled"])
    XCTAssertEqual("_w", (prf?["results"] as? [String: Any])?["first"] as? String)
    XCTAssertNil((prf?["results"] as? [String: Any])?["second"])
  }

  func testAssertionResponseWithoutUserHandleAndExtensions() {
    let result = json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
      userHandle: nil, attachment: nil, extensions: PasskeyExtensionResults()
    ))
    XCTAssertNil((result["response"] as? [String: Any])?["userHandle"])
    XCTAssertEqual(0, (result["clientExtensionResults"] as? [String: Any])?.count)
  }

  func testResponsesNameTheExtensionsThatWereLeftOut() {
    let registration = json(PasskeyResponseBuilder.registration(
      credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]), attachment: "cross-platform",
      transports: [], extensions: extensions { $0.skipped = ["prf", "largeBlob"] }
    ))
    XCTAssertEqual(["prf", "largeBlob"], registration["skippedExtensions"] as? [String])
    let assertion = json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
      userHandle: nil, attachment: nil, extensions: extensions { $0.skipped = ["prf"] }
    ))
    XCTAssertEqual(["prf"], assertion["skippedExtensions"] as? [String])
    // nothing left out: the field is not there
    XCTAssertNil(json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
      userHandle: nil, attachment: nil, extensions: PasskeyExtensionResults()
    ))["skippedExtensions"])
  }

  func testAssertionResponseWithLargeBlob() {
    func largeBlob(_ extensions: PasskeyExtensionResults) -> [String: Any]? {
      return (json(PasskeyResponseBuilder.assertion(
        credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
        userHandle: nil, attachment: "platform", extensions: extensions
      ))["clientExtensionResults"] as? [String: Any])?["largeBlob"] as? [String: Any]
    }
    // read: the blob
    let read = largeBlob(extensions {
      $0.largeBlobRead = true
      $0.largeBlob = Data([0, 1, 2])
    })
    XCTAssertEqual("AAEC", read?["blob"] as? String)
    XCTAssertNil(read?["written"])
    // read of a passkey without a blob: the object is there, the blob is not
    let empty = largeBlob(extensions { $0.largeBlobRead = true })
    XCTAssertEqual(0, empty?.count)
    // write
    XCTAssertEqual(true, largeBlob(extensions { $0.largeBlobWritten = true })?["written"] as? Bool)
    XCTAssertEqual(false, largeBlob(extensions { $0.largeBlobWritten = false })?["written"] as? Bool)
    // not asked: no object
    XCTAssertNil(largeBlob(PasskeyExtensionResults()))
  }

  /* entry points ==================================================================== */
  func testSupportFollowsTheSystemVersion() {
    if #available(iOS 16.0, *) {
      XCTAssertTrue(Passkey.isSupported())
    } else {
      XCTAssertFalse(Passkey.isSupported())
    }
    if #available(iOS 18.0, *) {
      XCTAssertTrue(Passkey.isPrfSupported())
    } else {
      XCTAssertFalse(Passkey.isPrfSupported())
    }
    if #available(iOS 17.0, *) {
      XCTAssertTrue(Passkey.isLargeBlobSupported())
    } else {
      XCTAssertFalse(Passkey.isLargeBlobSupported())
    }
  }

  func testCancelWithNothingOpenSaysSo() {
    let done = expectation(description: "cancel")
    Passkey.cancel { result in
      XCTAssertEqual("NOTHING_OPEN", result)
      done.fulfill()
    }
    wait(for: [done], timeout: 5)
  }

  // every one of these ends before the system sheet: the completion comes at once, with no raw system error
  func testRequestsThatEndBeforeTheSystemSheet() {
    var supported = false
    if #available(iOS 16.0, *) { supported = true }
    let largeBlob: [String: Any] = ["extensions": ["largeBlob": ["support": "required"]]]
    // with "required" also the lenient setting ends before the sheet

    let creates: [(String, String, [String: Any]?, String)] = [
      ("not JSON", "{", nil, PasskeyErrorCode.invalidOptions),
      ("no ES256 for a platform passkey", creationJson { $0["pubKeyCredParams"] = [["type": "public-key", "alg": -8]] },
       ["authenticators": "platform"], PasskeyErrorCode.notSupported),
      ("no algorithm for a security key", creationJson { $0["pubKeyCredParams"] = [["type": "other", "alg": -7]] },
       ["authenticators": "security-key"], PasskeyErrorCode.notSupported),
      ("largeBlob on a security key", creationJson { $0.merge(largeBlob) { $1 } },
       ["authenticators": "security-key"], PasskeyErrorCode.largeBlobNotSupported),
      ("largeBlob with both kinds", creationJson { $0.merge(largeBlob) { $1 } },
       ["authenticators": "any"], PasskeyErrorCode.largeBlobNotSupported),
      ("largeBlob required on a security key, lenient setting", creationJson { $0.merge(largeBlob) { $1 } },
       ["authenticators": "security-key", "unsupportedExtensions": "skip"], PasskeyErrorCode.largeBlobNotSupported),
    ]
    var waits: [XCTestExpectation] = []
    for (name, json, settings, expected) in creates {
      let done = expectation(description: name)
      waits.append(done)
      Passkey.create(json, settings: settings, owner: nil) { response, code, _, native in
        XCTAssertNil(response, name)
        XCTAssertNil(native, name)
        XCTAssertEqual(supported ? expected : PasskeyErrorCode.notSupported, code, name)
        done.fulfill()
      }
    }

    let gets: [(String, String, [String: Any]?, String)] = [
      ("no rpId", "{}", nil, PasskeyErrorCode.invalidOptions),
      ("largeBlob on a security key", requestJson { $0["extensions"] = ["largeBlob": ["read": true]] },
       ["authenticators": "security-key"], PasskeyErrorCode.largeBlobNotSupported),
    ]
    for (name, json, settings, expected) in gets {
      let done = expectation(description: name)
      waits.append(done)
      Passkey.get(json, settings: settings, owner: nil) { response, code, _, native in
        XCTAssertNil(response, name)
        XCTAssertNil(native, name)
        XCTAssertEqual(supported ? expected : PasskeyErrorCode.notSupported, code, name)
        done.fulfill()
      }
    }
    wait(for: waits, timeout: 5)
  }
}
