//
//  CryptoPrimitivesTest.swift
//  XamanTests
//
//  The crypto primitives for JS (docs/crypto-module.md).
//
//  The known-answer vectors are scripts/crypto-vectors/vectors.json and vectors-pq.json (Wycheproof, RFC and
//  NIST cases); the Android code runs the same files in
//  android/app/src/test/java/libs/security/crypto/CryptoPrimitivesTest.java. Each run writes one line per case
//  to ios/build/crypto-outcomes/ios.txt (or $XAMAN_CRYPTO_OUTCOMES; with xcodebuild:
//  TEST_RUNNER_XAMAN_CRYPTO_OUTCOMES): scripts/crypto-vectors/compare-outcomes.js compares that file with the
//  one of Android.
//

import XCTest
import CryptoKit
@testable import Xaman

class CryptoPrimitivesTest: XCTestCase {
  private static let repoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

  private func perform(_ operation: String, _ params: [String: Any]) throws -> Any {
    return try CryptoPrimitives.perform(operation, params: params as NSDictionary)
  }

  /// The stable error value of a call that must fail.
  private func failure(_ operation: String, _ params: [String: Any], file: StaticString = #filePath, line: UInt = #line) -> String {
    do {
      let result = try perform(operation, params)
      XCTFail("\(operation) gave a result: \(result)", file: file, line: line)
      return ""
    } catch {
      let info = (error as NSError).userInfo
      XCTAssertEqual((error as NSError).domain, "XamanCrypto", file: file, line: line)
      XCTAssertEqual(info["operation"] as? String, operation, file: file, line: line)
      XCTAssertEqual(info["platform"] as? String, "ios", file: file, line: line)
      return info["code"] as? String ?? ""
    }
  }

  private func canonical(_ value: Any) -> String {
    if let map = value as? [String: Any] {
      return map.keys.sorted().map { "\($0)=\(canonical(map[$0]!));" }.joined()
    }
    if let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() {
      return number.boolValue ? "true" : "false"
    }
    return "\(value)"
  }

  /// The SHA-256 of the bytes of a hex value.
  private func sha256Hex(_ hex: String) -> String {
    let bytes = (try? Crypto.HexToData(hexString: hex)) ?? Data()
    return CryptoPrimitives.hex(Data(SHA256.hash(data: bytes)))
  }

  private func shortHash(_ text: String) -> String {
    return String(CryptoPrimitives.hex(Data(SHA256.hash(data: Data(text.utf8)))).prefix(16))
  }

  private func isFalse(_ value: Any?) -> Bool {
    guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
    return !number.boolValue
  }

  /* The vector files ==================================================================== */

  private func runVectors(_ fileName: String, _ outcomes: inout [String: String], _ problems: inout [String]) throws -> Int {
    let url = CryptoPrimitivesTest.repoRoot.appendingPathComponent("scripts/crypto-vectors/\(fileName)")
    let file = try JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as! [String: Any]
    let capabilities = CryptoPrimitives.capabilities() as! [String: Any]
    let deterministic = capabilities["deterministicSignature"] as! [String]
    var count = 0
    for group in file["groups"] as! [[String: Any]] {
      let operation = group["op"] as! String
      if operation == "uovKat" { continue }  // the known answers of the UOV engine: testUovKnownAnswerVectors
      let common = group["common"] as! [String: Any]
      for entry in group["cases"] as! [[String: Any]] {
        var params = common
        for (key, value) in entry["p"] as! [String: Any] { params[key] = value }
        let expect = entry["x"] as! String
        let expected = entry["r"]
        let name = "\(group["source"]!) | \(operation) | \(entry["id"]!)"
        count += 1

        var result: Any?
        var code: String?
        var errorText = ""
        do {
          result = try perform(operation, params)
        } catch {
          let info = (error as NSError).userInfo
          code = info["code"] as? String ?? "?"
          errorText = "\(error.localizedDescription) \(info["nativeMessage"] as? String ?? "")"
        }

        // a signature of a randomized algorithm cannot be compared: check it with verify
        let randomized = operation == "sign" && !deterministic.contains(params["algorithm"] as? String ?? "")
        var outcome: String
        if let code = code {
          outcome = "err:\(code)"
        } else if randomized, expect == "valid", let publicKey = entry["pub"] as? String {
          var verifyParams = params
          verifyParams["privateKey"] = nil
          verifyParams["publicKey"] = publicKey
          verifyParams["signature"] = result
          let verified = try? perform("verify", verifyParams)
          outcome = "ok:verified"
          if isFalse(verified) || verified == nil {
            problems.append("\(name): the signature does not verify")
          }
          result = expected
        } else {
          outcome = "ok:\(shortHash(canonical(result!)))"
        }
        outcomes[name] = outcome

        if code == CryptoPrimitives.notSupported {
          // accepted only for the primitives that this OS does not have: ML-KEM and ML-DSA before iOS 26
          let known = fileName.contains("pq") && !CryptoPrimitives.hasPostQuantum
          if !known {
            problems.append("\(name): NOT_SUPPORTED")
          }
          continue
        }

        // an error text must never hold a value of the call
        if code != nil {
          for value in params.values {
            if let text = value as? String, text.count >= 16, errorText.contains(text) {
              problems.append("\(name): the error text holds a parameter value")
            }
          }
        }

        let isVerify = operation == "verify" || operation == "uovVerify"
        let failed = code != nil || (isVerify && isFalse(result))
        switch expect {
        case "valid":
          if failed {
            problems.append("\(name): expected a result, got \(outcome)")
          } else if let expected = expected, canonical(expected) != canonical(result!) {
            problems.append("\(name): wrong result")
          } else if let hash = entry["rh"] as? String, hash != sha256Hex(result as? String ?? "") {
            // a large result is in the file as its SHA-256
            problems.append("\(name): wrong result (hash)")
          }
        case "invalid":
          if !failed {
            problems.append("\(name): expected a refusal, got a result")
          } else if code == CryptoPrimitives.operationFailed {
            // a refusal is INVALID_INPUT, INVALID_KEY or DECRYPT_FAILED (or verify = false): never a failure of
            // the native code that the module did not see coming
            problems.append("\(name): refused with OPERATION_FAILED")
          } else if let wanted = entry["e"] as? String, code != wanted {
            problems.append("\(name): expected \(wanted), got \(outcome)")
          }
        case "either":
          if !failed, !isVerify, let expected = expected, canonical(expected) != canonical(result!) {
            problems.append("\(name): wrong result")
          }
        default:
          problems.append("\(name): unknown expectation \(expect)")
        }
      }
    }
    return count
  }

  func testKnownAnswerVectors() throws {
    var outcomes: [String: String] = [:]
    var problems: [String] = []
    let count = try runVectors("vectors.json", &outcomes, &problems)
    let countPq = try runVectors("vectors-pq.json", &outcomes, &problems)

    let target = ProcessInfo.processInfo.environment["XAMAN_CRYPTO_OUTCOMES"] ?? ""
    let out = target.isEmpty
      ? CryptoPrimitivesTest.repoRoot.appendingPathComponent("ios/build/crypto-outcomes/ios.txt")
      : URL(fileURLWithPath: target)
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    let lines = outcomes.keys.sorted().map { "\($0)\t\(outcomes[$0]!)\n" }.joined()
    try lines.write(to: out, atomically: true, encoding: .utf8)

    XCTAssertGreaterThan(count, 3000)
    XCTAssertGreaterThan(countPq, 50)
    XCTAssertEqual(problems.count, 0, "\(problems.count) problems: \(problems)")

    // ML-KEM and ML-DSA: every case ran on iOS 26 and later
    if CryptoPrimitives.hasPostQuantum {
      for (name, outcome) in outcomes where name.contains("mlkem") || name.contains("mldsa") {
        XCTAssertNotEqual(outcome, "err:NOT_SUPPORTED", name)
      }
    }
  }

  /* What one platform makes, the other one accepts ================================================ */

  /// New keys, signatures and ciphertexts of this platform, as calls with the result that every platform must
  /// give: verify = true, aesDecrypt = the clear data, keyAgreement = the secret that this platform computed.
  private func makeArtifacts() throws -> [[String: Any]] {
    var artifacts: [[String: Any]] = []
    let capabilities = CryptoPrimitives.capabilities() as! [String: Any]
    let data = (try perform("generateKeyPair", ["algorithm": "x25519"]) as! [String: String])["publicKey"]! + "00ff"
    let digest = try perform("digest", ["hash": "sha256", "data": data]) as! String

    for algorithm in capabilities["signature"] as! [String] {
      let pair = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let ecdsa = algorithm == "p256" || algorithm == "secp256k1"
      for format in ecdsa ? ["raw", "der"] : ["raw"] {
        for hash in ecdsa ? ["sha256", "none"] : ["sha256"] {
          var params: [String: Any] = ["algorithm": algorithm, "data": hash == "none" ? digest : data]
          if ecdsa {
            params["format"] = format
            params["hash"] = hash
          }
          let signature = try perform("sign", params.merging(["privateKey": pair["privateKey"]!]) { $1 }) as! String
          artifacts.append(["op": "verify", "params": params.merging(["publicKey": pair["publicKey"]!, "signature": signature]) { $1 }, "result": true])
        }
      }
    }
    for algorithm in capabilities["keyAgreement"] as! [String] {
      let mine = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let other = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let shared = try perform("keyAgreement", ["algorithm": algorithm, "privateKey": mine["privateKey"]!, "publicKey": other["publicKey"]!]) as! String
      artifacts.append(["op": "keyAgreement", "params": ["algorithm": algorithm, "privateKey": other["privateKey"]!, "publicKey": mine["publicKey"]!], "result": shared])
    }
    let key = try perform("digest", ["hash": "sha256", "data": data + "01"]) as! String
    let iv = String((try perform("digest", ["hash": "sha256", "data": data + "02"]) as! String).prefix(24))
    let gcm = try perform("aesEncrypt", ["mode": "gcm", "key": key, "iv": iv, "data": data, "aad": digest]) as! [String: String]
    artifacts.append(["op": "aesDecrypt", "params": ["mode": "gcm", "key": key, "iv": iv, "data": gcm["ciphertext"]!, "tag": gcm["tag"]!, "aad": digest], "result": data])
    let cbc = try perform("aesEncrypt", ["mode": "cbc", "key": key, "iv": iv + "00000000", "data": data]) as! [String: String]
    artifacts.append(["op": "aesDecrypt", "params": ["mode": "cbc", "key": key, "iv": iv + "00000000", "data": cbc["ciphertext"]!], "result": data])
    // the same GCM call in base64
    let b64 = { (hex: String) in try Crypto.HexToData(hexString: hex).base64EncodedString() }
    let gcm64 = try perform("aesEncrypt", ["mode": "gcm", "encoding": "base64", "key": try b64(key), "iv": try b64(iv), "data": try b64(data)]) as! [String: String]
    artifacts.append(["op": "aesDecrypt", "params": ["mode": "gcm", "encoding": "base64", "key": try b64(key), "iv": try b64(iv), "data": gcm64["ciphertext"]!, "tag": gcm64["tag"]!], "result": try b64(data)])
    // UOV: a new seed and a signature of this platform for each parameter set of the library (compressed public
    // key; the classic form too for the set of the Xahau proposal). The salt is random.
    for set in CryptoPrimitivesTest.uovSets {
      for keyForm in set[1] == 119 ? ["compressed", "classic"] : ["compressed"] {
        let uovParams = self.uovParams(set[0], set[1], set[2], keyForm)
        let seed = try perform("digest", ["hash": "sha256", "data": data + (keyForm == "classic" ? "0301" : "0302")]) as! String
        let publicKey = try perform("uovPublicKey", ["params": uovParams, "secretSeed": seed]) as! String
        let signature = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": data]) as! String
        artifacts.append(["op": "uovVerify", "params": ["params": uovParams, "publicKey": publicKey, "message": data, "signature": signature], "result": true])
      }
    }
    return artifacts
  }

  /// Writes the artifacts of iOS, and checks the artifacts of Android when a run of the Android tests left them
  /// (android/app/build/crypto-outcomes/artifacts-android.json, or $XAMAN_CRYPTO_PEER_ARTIFACTS).
  func testArtifactsOfTheOtherPlatform() throws {
    let environment = ProcessInfo.processInfo.environment
    let own = environment["XAMAN_CRYPTO_ARTIFACTS"].map { URL(fileURLWithPath: $0) }
      ?? CryptoPrimitivesTest.repoRoot.appendingPathComponent("ios/build/crypto-outcomes/artifacts-ios.json")
    let peer = environment["XAMAN_CRYPTO_PEER_ARTIFACTS"].map { URL(fileURLWithPath: $0) }
      ?? CryptoPrimitivesTest.repoRoot.appendingPathComponent("android/app/build/crypto-outcomes/artifacts-android.json")

    let artifacts = try makeArtifacts()
    // every artifact is correct on the platform that made it
    for artifact in artifacts {
      let result = try perform(artifact["op"] as! String, artifact["params"] as! [String: Any])
      XCTAssertEqual(canonical(result), canonical(artifact["result"]!))
    }
    try FileManager.default.createDirectory(at: own.deletingLastPathComponent(), withIntermediateDirectories: true)
    try JSONSerialization.data(withJSONObject: artifacts, options: [.sortedKeys]).write(to: own)

    guard let peerData = try? Data(contentsOf: peer) else {
      print("CRYPTO-PEER-CHECK ios: no artifacts of the other platform at \(peer.path)")
      return
    }
    var checked = 0
    var notSupported = 0
    for artifact in try JSONSerialization.jsonObject(with: peerData) as! [[String: Any]] {
      let operation = artifact["op"] as! String
      do {
        let result = try perform(operation, artifact["params"] as! [String: Any])
        XCTAssertEqual(canonical(result), canonical(artifact["result"]!), "\(operation) \((artifact["params"] as! [String: Any])["algorithm"] ?? "")")
        checked += 1
      } catch {
        XCTAssertEqual((error as NSError).userInfo["code"] as? String, "NOT_SUPPORTED", operation)
        notSupported += 1
      }
    }
    XCTAssertGreaterThan(checked, 10)
    let summary = "CRYPTO-PEER-CHECK ios: \(checked) artifacts of the other platform accepted, \(notSupported) not supported here"
    print(summary)
    try summary.write(to: own.deletingLastPathComponent().appendingPathComponent("peer-check-ios.txt"), atomically: true, encoding: .utf8)
  }

  /* Round trips with new keys ==================================================================== */

  func testSignaturesOfNewKeys() throws {
    let data = "00112233445566778899aabbccddeeff"
    let capabilities = CryptoPrimitives.capabilities() as! [String: Any]
    for algorithm in capabilities["signature"] as! [String] {
      let pair = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let privateKey = pair["privateKey"]!
      let publicKey = pair["publicKey"]!
      XCTAssertEqual(publicKey, try perform("getPublicKey", ["algorithm": algorithm, "privateKey": privateKey]) as? String, algorithm)
      let lengths: [String: (Int, Int)] = [
        "ed25519": (64, 64), "p256": (64, 130), "secp256k1": (64, 66), "mldsa65": (64, 3904), "mldsa87": (64, 5184),
      ]
      XCTAssertEqual(privateKey.count, lengths[algorithm]!.0, algorithm)
      XCTAssertEqual(publicKey.count, lengths[algorithm]!.1, algorithm)

      let formats = (algorithm == "p256" || algorithm == "secp256k1") ? ["raw", "der"] : ["raw"]
      for format in formats {
        let base: [String: Any] = ["algorithm": algorithm, "format": format]
        let signature = try perform("sign", base.merging(["privateKey": privateKey, "data": data]) { $1 }) as! String
        let check: [String: Any] = base.merging(["publicKey": publicKey, "data": data, "signature": signature]) { $1 }
        XCTAssertEqual(try perform("verify", check) as? Bool, true, algorithm)
        // other data, other key, changed signature: false, not an error
        XCTAssertEqual(try perform("verify", check.merging(["data": data + "00"]) { $1 }) as? Bool, false, algorithm)
        let other = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
        XCTAssertEqual(try perform("verify", check.merging(["publicKey": other["publicKey"]!]) { $1 }) as? Bool, false, algorithm)
        let changed = String(signature.dropLast()) + (signature.last == "0" ? "1" : "0")
        XCTAssertEqual(try perform("verify", check.merging(["signature": changed]) { $1 }) as? Bool, false, algorithm)
        XCTAssertEqual(try perform("verify", check.merging(["signature": ""]) { $1 }) as? Bool, false, algorithm)
      }
    }
    let pair = try perform("generateKeyPair", ["algorithm": "secp256k1", "compressed": false]) as! [String: String]
    XCTAssertEqual(pair["publicKey"]!.count, 130)
  }

  func testKeyAgreementsOfNewKeys() throws {
    for algorithm in ["x25519", "p256", "secp256k1"] {
      let a = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let b = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      let ab = try perform("keyAgreement", ["algorithm": algorithm, "privateKey": a["privateKey"]!, "publicKey": b["publicKey"]!]) as! String
      let ba = try perform("keyAgreement", ["algorithm": algorithm, "privateKey": b["privateKey"]!, "publicKey": a["publicKey"]!]) as! String
      XCTAssertEqual(ab, ba, algorithm)
      XCTAssertEqual(ab.count, 64, algorithm)
    }
    XCTAssertEqual(failure("keyAgreement", ["algorithm": "ed25519", "privateKey": "00", "publicKey": "00"]), "NOT_SUPPORTED")
    XCTAssertEqual(failure("sign", ["algorithm": "x25519", "privateKey": "00", "data": "00"]), "NOT_SUPPORTED")
  }

  /// The module's own check that a P-256 public point is a point of the curve (issue 653). CryptoKit of iOS 16
  /// takes such a point at the import of a key, and the key agreement then fails with OPERATION_FAILED; a
  /// current iOS refuses it at the import. The answer of the module must not depend on that: this test runs
  /// the check itself on every P-256 point of the vector file.
  func testP256PointOnCurve() throws {
    let url = CryptoPrimitivesTest.repoRoot.appendingPathComponent("scripts/crypto-vectors/vectors.json")
    let file = try JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as! [String: Any]
    var onCurve = 0
    var refused: [String] = []
    for group in file["groups"] as! [[String: Any]] {
      let common = group["common"] as! [String: Any]
      let operation = group["op"] as! String
      for entry in group["cases"] as! [[String: Any]] {
        var params = common
        for (key, value) in entry["p"] as! [String: Any] { params[key] = value }
        guard params["algorithm"] as? String == "p256", let publicKey = params["publicKey"] as? String,
              publicKey.count == 130, publicKey.hasPrefix("04") else { continue }
        let name = "\(group["source"]!) | \(entry["id"]!)"
        let point = try Crypto.HexToData(hexString: publicKey)
        // a valid case has a point of the curve; in the key agreement group an invalid case with a 65-byte
        // uncompressed point is a point that is not on the curve, or a coordinate that is not below the prime
        let expected = !(operation == "keyAgreement" && entry["x"] as? String == "invalid")
        XCTAssertEqual(P256Point.isOnCurve(point), expected, name)
        if expected {
          onCurve += 1
        } else {
          refused.append(entry["id"] as! String)
          // every path that takes a public key of the caller gives the documented answer
          XCTAssertEqual(failure("keyAgreement", params), "INVALID_KEY", name)
          let verified = try perform("verify", ["algorithm": "p256", "publicKey": publicKey, "data": "00",
                                                "signature": String(repeating: "01", count: 64)])
          XCTAssertTrue(isFalse(verified), name)
        }
      }
    }
    // the 16 Wycheproof points: #332 to #343 have coordinates that fit the field and are not on the curve
    // (the ones CryptoKit of iOS 16 takes), #344 to #347 have an X that is not below the prime
    XCTAssertEqual(refused, (332...347).map { "ecdh_secp256r1_ecpoint_test#\($0)" })
    XCTAssertGreaterThanOrEqual(onCurve, 330)

    // the generator; the two points with X = 0; a coordinate at the edge of the field
    let gx = "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
    let gy = "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
    let zero = String(repeating: "00", count: 32)
    let prime = "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff"
    let on = { (hex: String) -> Bool in P256Point.isOnCurve(try Crypto.HexToData(hexString: hex)) }
    XCTAssertTrue(try on("04" + gx + gy))
    XCTAssertTrue(try on("04" + zero + "66485c780e2f83d72433bd5d84a06bb6541c2af31dae871728bf856a174f93f4"))
    XCTAssertTrue(try on("04" + zero + "99b7a386f1d07c29dbcc42a27b5f9449abe3d50de25178e8d7407a95e8b06c0b"))
    XCTAssertFalse(try on("04" + gx + String(gy.dropLast(2)) + "f4"))   // Y changed by one
    XCTAssertFalse(try on("04" + String(gx.dropLast(2)) + "97" + gy))   // X changed by one
    XCTAssertFalse(try on("04" + gy + gx))                               // X and Y the other way round
    XCTAssertFalse(try on("04" + zero + zero))
    XCTAssertFalse(try on("04" + prime + gy))                            // X = p
    XCTAssertFalse(try on("04" + gx + prime))                            // Y = p
    XCTAssertFalse(try on("04" + gx + String(repeating: "ff", count: 32)))
    // a coordinate that is not below the prime is refused, also when the point is a point of the curve after a
    // reduction: (0, y) written with X = p, and the point (x, 5) written with Y = 5 + p
    let yOfZero = "66485c780e2f83d72433bd5d84a06bb6541c2af31dae871728bf856a174f93f4"
    let xOfFive = "d7325d7646cd60d80a92738ceb345f844cffaf35841022cab176f692de8de1d7"
    XCTAssertTrue(try on("04" + xOfFive + String(repeating: "00", count: 31) + "05"))
    XCTAssertFalse(try on("04" + xOfFive + "ffffffff00000001000000000000000000000001000000000000000000000004"))
    XCTAssertFalse(try on("04" + prime + yOfZero))
    // the form: 65 bytes that start with 04
    XCTAssertFalse(try on("03" + gx + gy))
    XCTAssertFalse(try on("04" + gx))
    XCTAssertFalse(try on("04" + gx + gy + "00"))
    XCTAssertFalse(P256Point.isOnCurve(Data()))

    // new keys are points of the curve, with every bit of a coordinate changed they are not
    for _ in 0..<50 {
      let key = P256.Signing.PrivateKey().publicKey.x963Representation
      XCTAssertTrue(P256Point.isOnCurve(key))
      var changed = key
      changed[1 + Int.random(in: 0..<64)] ^= UInt8(1 << Int.random(in: 0..<8))
      XCTAssertFalse(P256Point.isOnCurve(changed), CryptoPrimitives.hex(changed))
    }
  }

  func testKeyEncapsulationOfNewKeys() throws {
    guard CryptoPrimitives.hasPostQuantum else {
      XCTAssertEqual(failure("generateKeyPair", ["algorithm": "mlkem768"]), "NOT_SUPPORTED")
      XCTAssertEqual(failure("kemEncapsulate", ["algorithm": "mlkem768", "publicKey": "00"]), "NOT_SUPPORTED")
      XCTAssertEqual(failure("kemDecapsulate", ["algorithm": "mlkem768", "privateKey": "00", "ciphertext": "00"]), "NOT_SUPPORTED")
      return
    }
    for (algorithm, publicLength, cipherLength) in [("mlkem768", 1184, 1088), ("mlkem1024", 1568, 1568)] {
      let pair = try perform("generateKeyPair", ["algorithm": algorithm]) as! [String: String]
      XCTAssertEqual(pair["privateKey"]!.count, 128, algorithm)
      XCTAssertEqual(pair["publicKey"]!.count, publicLength * 2, algorithm)
      let sealed = try perform("kemEncapsulate", ["algorithm": algorithm, "publicKey": pair["publicKey"]!]) as! [String: String]
      XCTAssertEqual(sealed["ciphertext"]!.count, cipherLength * 2, algorithm)
      XCTAssertEqual(sealed["sharedSecret"]!.count, 64, algorithm)
      let opened = try perform("kemDecapsulate", ["algorithm": algorithm, "privateKey": pair["privateKey"]!, "ciphertext": sealed["ciphertext"]!]) as! String
      XCTAssertEqual(opened, sealed["sharedSecret"], algorithm)
      XCTAssertEqual(failure("kemDecapsulate", ["algorithm": algorithm, "privateKey": pair["privateKey"]!, "ciphertext": "00"]), "INVALID_INPUT")
      XCTAssertEqual(failure("kemDecapsulate", ["algorithm": algorithm, "privateKey": "00", "ciphertext": sealed["ciphertext"]!]), "INVALID_INPUT")
      // a public key of the wrong length: INVALID_INPUT; of the correct length but not a valid key: INVALID_KEY
      XCTAssertEqual(failure("kemEncapsulate", ["algorithm": algorithm, "publicKey": "00"]), "INVALID_INPUT")
      XCTAssertEqual(failure("kemEncapsulate", ["algorithm": algorithm, "publicKey": String(repeating: "ff", count: publicLength)]), "INVALID_KEY")
    }
    // ML-DSA: the same rule for the public key of verify
    for (algorithm, publicLength) in [("mldsa65", 1952), ("mldsa87", 2592)] {
      XCTAssertEqual(failure("verify", ["algorithm": algorithm, "publicKey": "00", "data": "00", "signature": "00"]), "INVALID_INPUT")
      let zeroKey = String(repeating: "00", count: publicLength)
      XCTAssertEqual(try perform("verify", ["algorithm": algorithm, "publicKey": zeroKey, "data": "00", "signature": "00"]) as? Bool, false, algorithm)
    }
    XCTAssertEqual(failure("kemEncapsulate", ["algorithm": "x25519", "publicKey": "00"]), "NOT_SUPPORTED")
  }

  func testAesRoundTripAndEncodings() throws {
    let key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    let keyData = try Crypto.HexToData(hexString: key)
    let iv = try Crypto.HexToData(hexString: "0102030405060708090a0b0c")
    let data = "The same call with hex and with base64".data(using: .utf8)!
    let dataHex = CryptoPrimitives.hex(data)
    let ivHex = CryptoPrimitives.hex(iv)

    let hex = try perform("aesEncrypt", ["mode": "gcm", "key": key, "iv": ivHex, "data": dataHex]) as! [String: String]
    let base64 = try perform("aesEncrypt", [
      "mode": "gcm", "encoding": "base64", "key": keyData.base64EncodedString(),
      "iv": iv.base64EncodedString(), "data": data.base64EncodedString(),
    ]) as! [String: String]
    XCTAssertEqual(try Crypto.HexToData(hexString: hex["ciphertext"]!), Data(base64Encoded: base64["ciphertext"]!))
    XCTAssertEqual(try Crypto.HexToData(hexString: hex["tag"]!), Data(base64Encoded: base64["tag"]!))
    let gcm: [String: Any] = ["mode": "gcm", "key": key, "iv": ivHex, "data": hex["ciphertext"]!, "tag": hex["tag"]!]
    XCTAssertEqual(try perform("aesDecrypt", gcm) as? String, dataHex)

    // a wrong tag or aad, a wrong block count: DECRYPT_FAILED
    let tag = hex["tag"]!
    let wrongTag = (tag.first == "0" ? "1" : "0") + tag.dropFirst()
    XCTAssertEqual(failure("aesDecrypt", gcm.merging(["tag": wrongTag]) { $1 }), "DECRYPT_FAILED")
    XCTAssertEqual(failure("aesDecrypt", gcm.merging(["aad": "00"]) { $1 }), "DECRYPT_FAILED")
    let cbcIv = "000102030405060708090a0b0c0d0e0f"
    XCTAssertEqual(failure("aesDecrypt", ["mode": "cbc", "key": key, "iv": cbcIv, "data": "00"]), "DECRYPT_FAILED")
    XCTAssertEqual(failure("aesDecrypt", ["mode": "cbc", "key": key, "iv": cbcIv, "data": ""]), "DECRYPT_FAILED")

    let cbc = try perform("aesEncrypt", ["mode": "cbc", "key": key, "iv": cbcIv, "data": dataHex]) as! [String: String]
    XCTAssertEqual(try perform("aesDecrypt", ["mode": "cbc", "key": key, "iv": cbcIv, "data": cbc["ciphertext"]!]) as? String, dataHex)
    XCTAssertNil(cbc["tag"])
  }

  /* Refusals ==================================================================== */

  func testRefusals() {
    let key32 = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    let input = "INVALID_INPUT"
    XCTAssertEqual(failure("noSuchOperation", [:]), "NOT_SUPPORTED")
    XCTAssertEqual(failure("digest", ["hash": "sha1", "data": "00"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": 5]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": "0"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": "zz"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": "00", "encoding": "utf8"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": "!!!!", "encoding": "base64"]), input)
    XCTAssertEqual(failure("digest", ["hash": "sha256", "data": "AAA", "encoding": "base64"]), input)
    XCTAssertEqual(failure("hmac", ["hash": "sha256", "key": "", "data": "00"]), input)
    // AES: only 256-bit keys, the IV and tag lengths of the documentation
    XCTAssertEqual(failure("aesEncrypt", ["mode": "gcm", "key": String(key32.prefix(32)), "iv": "000102030405060708090a0b", "data": "00"]), input)
    XCTAssertEqual(failure("aesEncrypt", ["mode": "gcm", "key": key32, "iv": "0001020304050607080910", "data": "00"]), input)
    XCTAssertEqual(failure("aesEncrypt", ["mode": "ctr", "key": key32, "iv": "000102030405060708090a0b", "data": "00"]), input)
    XCTAssertEqual(failure("aesEncrypt", ["mode": "cbc", "key": key32, "iv": "000102030405060708090a0b", "data": "00"]), input)
    XCTAssertEqual(failure("aesDecrypt", ["mode": "gcm", "key": key32, "iv": "000102030405060708090a0b", "data": "00", "tag": "0011"]), input)
    XCTAssertEqual(failure("aesDecrypt", ["mode": "gcm", "key": key32, "iv": "000102030405060708090a0b", "data": "00"]), input)
    // key derivation limits
    let pbkdf2: [String: Any] = ["hash": "sha256", "password": "70", "salt": "00", "iterations": 1, "length": 32]
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": 0]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": 1.5]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": true]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": 10_000_001]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["length": 1025]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["password": ""]) { $1 }), input)
    // total work: iterations x output blocks
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": 10_000_000, "length": 33]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["hash": "sha512", "iterations": 5_000_001, "length": 65]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["iterations": 312_501, "length": 1024]) { $1 }), input)
    XCTAssertNoThrow(try perform("pbkdf2", pbkdf2.merging(["iterations": 312_500, "length": 1024]) { $1 }))
    // the salt bytes that one call hashes: output blocks x salt length, at most 64 MiB (32 blocks x 2 MiB)
    let salt2MiB = String(repeating: "5a", count: 2 * 1024 * 1024)
    XCTAssertNoThrow(try perform("pbkdf2", pbkdf2.merging(["salt": salt2MiB, "length": 1024]) { $1 }))
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["salt": salt2MiB + "5a", "length": 1024]) { $1 }), input)
    XCTAssertEqual(failure("pbkdf2", pbkdf2.merging(["salt": String(repeating: "5a", count: 8 * 1024 * 1024), "length": 1024]) { $1 }), input)
    XCTAssertNoThrow(try perform("pbkdf2", pbkdf2.merging(["salt": String(repeating: "5a", count: 8 * 1024 * 1024), "length": 256]) { $1 }))
    // the same for the salt of scrypt (4 x r x p blocks) and the info of hkdf
    XCTAssertEqual(failure("scrypt", ["password": "70", "salt": String(repeating: "5a", count: 8 * 1024 * 1024), "N": 2, "r": 64, "p": 16, "length": 32]), input)
    XCTAssertEqual(failure("hkdf", ["hash": "sha256", "ikm": "00", "info": String(repeating: "5a", count: 8 * 1024 * 1024), "length": 8160]), input)
    XCTAssertNoThrow(try perform("hkdf", ["hash": "sha256", "ikm": "00", "info": String(repeating: "5a", count: 8 * 1024 * 1024), "length": 256]))
    XCTAssertEqual(failure("hkdf", ["hash": "sha256", "ikm": "", "length": 32]), input)
    XCTAssertEqual(failure("hkdf", ["hash": "sha256", "ikm": "00", "length": 0]), input)
    let scrypt: [String: Any] = ["password": "70", "salt": "00", "N": 16, "r": 8, "p": 1, "length": 32]
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 3]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 1_048_576]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["r": 0]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["p": 17]) { $1 }), input)
    // RFC 7914: N is less than 2^(128 * r / 8)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 65536, "r": 1]) { $1 }), input)
    XCTAssertNoThrow(try perform("scrypt", scrypt.merging(["N": 32768, "r": 1]) { $1 }))
    // total work: N x r x p
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 65536, "r": 8, "p": 16]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 524_288, "r": 1, "p": 16]) { $1 }), input)
    // r: 1 to 64 (BouncyCastle on Android fails above 512; the limit is the same on both platforms)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 4, "r": 65]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 8, "r": 1024]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 8, "r": 65536, "p": 8]) { $1 }), input)
    XCTAssertNoThrow(try perform("scrypt", scrypt.merging(["N": 4, "r": 64]) { $1 }))
    // memory: the three buffers together, 128 x r x N + 128 x r x p + 256 x r, at most 65 MiB
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 65536, "r": 9]) { $1 }), input)
    XCTAssertEqual(failure("scrypt", scrypt.merging(["N": 16384, "r": 64]) { $1 }), input)
    XCTAssertNoThrow(try perform("scrypt", scrypt.merging(["N": 65536, "r": 8]) { $1 }))
    XCTAssertNoThrow(try perform("scrypt", scrypt.merging(["N": 8192, "r": 64]) { $1 }))
    let argon2id: [String: Any] = ["password": "70", "salt": "0001020304050607", "iterations": 1, "memoryKiB": 64, "parallelism": 1, "length": 32]
    XCTAssertEqual(failure("argon2id", argon2id.merging(["salt": "00010203040506"]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["memoryKiB": 7]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["memoryKiB": 65537]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["iterations": 65]) { $1 }), input)
    // total work: iterations x memoryKiB
    XCTAssertEqual(failure("argon2id", argon2id.merging(["iterations": 17, "memoryKiB": 65536]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["iterations": 64, "memoryKiB": 16385]) { $1 }), input)
    XCTAssertNoThrow(try perform("argon2id", argon2id.merging(["iterations": 64, "memoryKiB": 64]) { $1 }))
    XCTAssertEqual(failure("argon2id", argon2id.merging(["parallelism": 0]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["length": 1025]) { $1 }), input)
    XCTAssertEqual(failure("argon2id", argon2id.merging(["secret": "zz"]) { $1 }), input)
    // keys
    XCTAssertEqual(failure("getPublicKey", ["algorithm": "rsa", "privateKey": key32]), input)
    XCTAssertEqual(failure("getPublicKey", ["algorithm": "ed25519", "privateKey": "00"]), input)
    XCTAssertEqual(failure("getPublicKey", ["algorithm": "p256", "privateKey": "00"]), input)
    XCTAssertEqual(failure("getPublicKey", ["algorithm": "p256", "privateKey": String(repeating: "0", count: 64)]), "INVALID_KEY")
    XCTAssertEqual(failure("getPublicKey", ["algorithm": "p256", "privateKey": "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"]), "INVALID_KEY")
    XCTAssertEqual(failure("verify", ["algorithm": "p256", "publicKey": "00", "data": "00", "signature": "00"]), input)
    XCTAssertEqual(failure("verify", ["algorithm": "p256", "publicKey": "0260fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6", "data": "00", "signature": "00"]), input)
    XCTAssertEqual(failure("sign", ["algorithm": "p256", "privateKey": key32, "data": "00", "hash": "none"]), input)
    XCTAssertEqual(failure("sign", ["algorithm": "p256", "privateKey": key32, "data": "00", "hash": "sha512"]), input)
    XCTAssertEqual(failure("sign", ["algorithm": "p256", "privateKey": key32, "data": "00", "format": "pem"]), input)
    XCTAssertEqual(failure("keyAgreement", ["algorithm": "p256", "privateKey": key32, "publicKey": "04" + key32 + key32]), "INVALID_KEY")
    XCTAssertEqual(failure("keyAgreement", ["algorithm": "x25519", "privateKey": key32, "publicKey": String(repeating: "0", count: 64)]), "INVALID_KEY")
  }

  /// The vendored C code (scrypt, Argon2, BLAKE2b) is in the app binary with the prefix xaman_kdf_ only: no
  /// global function with a short, common name that a pod could also have (KdfSymbols.h).
  func testVendoredCodeHasPrefixedSymbols() {
    let all = UnsafeMutableRawPointer(bitPattern: -2)  // RTLD_DEFAULT
    // the test can see a global function of the app binary
    XCTAssertNotNil(dlsym(all, "XamanScrypt"))
    XCTAssertNotNil(dlsym(all, "xaman_kdf_argon2id_ctx"))
    XCTAssertNotNil(dlsym(all, "xaman_kdf_crypto_scrypt"))
    XCTAssertNotNil(dlsym(all, "xaman_kdf_blake2b"))
    let plain = [
      "FLAG_clear_internal_memory", "PBKDF2_SHA256", "allocate_memory", "argon2_ctx", "argon2_encodedlen", "argon2_error_message",
      "argon2_hash", "argon2_type2string", "argon2_verify", "argon2_verify_ctx", "argon2d_ctx", "argon2d_hash_encoded",
      "argon2d_hash_raw", "argon2d_verify", "argon2d_verify_ctx", "argon2i_ctx", "argon2i_hash_encoded", "argon2i_hash_raw",
      "argon2i_verify", "argon2i_verify_ctx", "argon2id_ctx", "argon2id_hash_encoded", "argon2id_hash_raw", "argon2id_verify",
      "argon2id_verify_ctx", "b64len", "blake2b", "blake2b_final", "blake2b_init", "blake2b_init_key", "blake2b_init_param",
      "blake2b_long", "blake2b_update", "clear_internal_memory", "copy_block", "crypto_scrypt", "decode_string", "encode_string",
      "fill_first_blocks", "fill_memory_blocks", "fill_segment", "finalize", "free_memory", "index_alpha", "init_block_value",
      "initial_hash", "initialize", "numlen", "secure_wipe_memory", "validate_inputs", "xor_block",
    ]
    // dladdr tells which image a symbol is in: a system library can have a function with one of these names
    for name in plain {
      guard let address = dlsym(all, name) else { continue }
      var info = Dl_info()
      XCTAssertNotEqual(dladdr(address, &info), 0, name)
      let image = info.dli_fname.map { String(cString: $0) } ?? "?"
      XCTAssertFalse(image.hasSuffix("/Xaman") || image.contains("Xaman.debug.dylib"), "\(name) is a global symbol of the app binary (\(image))")
    }
  }

  /// randomBytes: the length that was asked for, in both encodings; the refusals; a generator that does not
  /// work is an error, never a short result.
  func testRandomBytes() throws {
    for length in [0, 1, 32, 65536] {
      let hex = try perform("randomBytes", ["length": length]) as! String
      XCTAssertEqual(hex.count, length * 2)
      XCTAssertNil(hex.range(of: "[^0-9a-f]", options: .regularExpression))
      let base64 = try perform("randomBytes", ["length": length, "encoding": "base64"]) as! String
      // standard base64 with padding, no line breaks
      XCTAssertEqual(base64.count, (length + 2) / 3 * 4)
      XCTAssertNotNil(base64.range(of: "^[A-Za-z0-9+/]*={0,2}$", options: .regularExpression))
      XCTAssertEqual(Data(base64Encoded: base64)?.count, length)
    }
    // two calls differ, and the bytes are not all zero
    let first = try perform("randomBytes", ["length": 32]) as! String
    let second = try perform("randomBytes", ["length": 32]) as! String
    XCTAssertNotEqual(first, second)
    XCTAssertNotEqual(first, String(repeating: "0", count: 64))

    let input = "INVALID_INPUT"
    XCTAssertEqual(failure("randomBytes", [:]), input)
    XCTAssertEqual(failure("randomBytes", ["length": -1]), input)
    XCTAssertEqual(failure("randomBytes", ["length": 1.5]), input)
    XCTAssertEqual(failure("randomBytes", ["length": 65537]), input)
    XCTAssertEqual(failure("randomBytes", ["length": "16"]), input)
    XCTAssertEqual(failure("randomBytes", ["length": true]), input)
    XCTAssertEqual(failure("randomBytes", ["length": Double.nan]), input)
    XCTAssertEqual(failure("randomBytes", ["length": Double.infinity]), input)
    XCTAssertEqual(failure("randomBytes", ["length": 16, "encoding": "utf8"]), input)

    // A check for a generator that is stuck or cut off, on 1 MiB. It is no proof of quality.
    var counts = [Int](repeating: 0, count: 256)
    var ones = 0
    for _ in 0..<16 {
      for byte in try CryptoPrimitives.randomBytes(65536) {
        counts[Int(byte)] += 1
        ones += byte.nonzeroBitCount
      }
    }
    // each byte value: 4096 expected, standard deviation 64
    XCTAssertGreaterThan(counts.min()!, 4096 - 512)
    XCTAssertLessThan(counts.max()!, 4096 + 512)
    let ratio = Double(ones) / Double(8 * 16 * 65536)
    XCTAssertEqual(ratio, 0.5, accuracy: 0.002)

    // The system generator fails: an error with the status, never bytes. The seam for the status is in Debug
    // builds only (this test target is built in Debug); a Release build has no such field.
    #if DEBUG
    CryptoPrimitives.randomStatusForTests = errSecAllocate
    defer { CryptoPrimitives.randomStatusForTests = nil }
    XCTAssertEqual(failure("randomBytes", ["length": 32]), "OPERATION_FAILED")
    XCTAssertEqual(failure("randomBytes", ["length": 0]), "OPERATION_FAILED")
    do {
      _ = try perform("randomBytes", ["length": 32])
      XCTFail("no failure")
    } catch {
      XCTAssertEqual((error as NSError).userInfo["osStatus"] as? Int, Int(errSecAllocate))
    }
    // the blocking form: nil, never a text
    XCTAssertNil(CryptoPrimitives.randomBytesTextOrNil(32, encoding: "hex"))
    XCTAssertNil(CryptoPrimitives.randomBytesTextOrNil(0, encoding: "hex"))
    #endif
  }

  /// The blocking form of the native module: text of the exact length, or nil. Never a short text.
  func testRandomBytesTextOrNil() {
    let text = { (length: Any?, encoding: Any?) -> String? in
      CryptoPrimitives.randomBytesTextOrNil(length, encoding: encoding) as String?
    }
    let matches = { (value: String?, pattern: String) -> Bool in
      value?.range(of: "^" + pattern + "$", options: .regularExpression) != nil
    }
    let hex = text(32, "hex")
    XCTAssertTrue(matches(hex, "[0-9a-f]{64}"))
    // the same form as the operation with a promise
    XCTAssertTrue(matches(text(33, "base64"), "[A-Za-z0-9+/]{44}"))
    XCTAssertTrue(matches(text(32, "base64"), "[A-Za-z0-9+/]{43}="))
    XCTAssertEqual(text(0, "hex"), "")
    XCTAssertEqual(text(65536, "hex")?.count, 131072)
    // no encoding (nil, or null from JS): hex
    XCTAssertTrue(matches(text(16, nil), "[0-9a-f]{32}"))
    XCTAssertTrue(matches(text(16, NSNull()), "[0-9a-f]{32}"))
    XCTAssertNotEqual(hex, text(32, "hex"))

    let refused: [(Any?, Any?)] = [
      (-1, "hex"), (1.5, "hex"), (65537, "hex"), (Double.nan, "hex"), (Double.infinity, "hex"),
      (nil, "hex"), (NSNull(), "hex"), ("16", "hex"), (true, "hex"), (16, "utf8"), (16, "HEX"), (16, 5), (16, ""),
    ]
    for (length, encoding) in refused {
      XCTAssertNil(text(length, encoding), "\(String(describing: length)) / \(String(describing: encoding))")
    }
  }

  func testErrorTextHasNoKeyMaterial() {
    XCTAssertEqual(CryptoPrimitives.scrub("key 000102030405060708090a0b0c0d0e0f refused"), "key [hex] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key 000102030405060708090A0B0C0D0E0F101112131415161718191a1b1c1d1e1f refused"), "key [hex] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("value QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9w"), "value [data]")
    XCTAssertEqual(CryptoPrimitives.scrub("authenticationFailure"), "authenticationFailure")
    // the description of NSData / Data, a hex dump, a list of byte values
    let bytes = Data((0..<24).map { UInt8($0 * 7 + 3) })
    XCTAssertEqual(CryptoPrimitives.scrub("key \((bytes as NSData).description) refused"), "key {length = 24, bytes = [hex]} refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key <030a1118 1f262d34 3b424950 575e656c> refused"), "key <[hex]> refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key 0x030a1118 1f262d34 3b424950 575e656c refused"), "key [hex] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key 0x030a11181f262d343b424950575e656c refused"), "key [hex] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key 03:0a:11:18:1f:26:2d:34 refused"), "key [hex] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key \(Array(bytes)) refused"), "key [[bytes]] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("key [3, -10, 17, 24, 31, 38, 45, 52] refused"), "key [[bytes]] refused")
    XCTAssertEqual(CryptoPrimitives.scrub("error -25300, status 12"), "error -25300, status 12")
    // the group rule starts and ends at a word boundary: no part of a word goes
    XCTAssertEqual(CryptoPrimitives.scrub("padded 16 32 48 64 blocks"), "padded [hex] blocks")
    XCTAssertEqual(CryptoPrimitives.scrub("the feed added a bad cafe"), "the feed added a bad cafe")
    XCTAssertNil(CryptoPrimitives.scrub(nil))
    XCTAssertEqual(CryptoPrimitives.scrub(String(repeating: "word ", count: 100))?.count, 300)

    // a failed decrypt gives the facts of the native error, and no parameter value
    let key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    XCTAssertThrowsError(try perform("aesDecrypt", [
      "mode": "gcm", "key": key, "iv": "000102030405060708090a0b", "data": "00112233", "tag": "000102030405060708090a0b0c0d0e0f",
    ])) { error in
      let info = (error as NSError).userInfo
      XCTAssertEqual(info["code"] as? String, "DECRYPT_FAILED")
      XCTAssertEqual(info["nativeDomain"] as? String, "CryptoKit.CryptoKitError")
      XCTAssertNotNil(info["nativeCode"] as? Int)
      XCTAssertEqual(info["nativeMessage"] as? String, "authenticationFailure")
      XCTAssertFalse("\(info)".contains(key))
      // React Native sends userInfo to JS as JSON
      XCTAssertTrue(JSONSerialization.isValidJSONObject(info))
    }
  }

  func testCapabilities() throws {
    let capabilities = CryptoPrimitives.capabilities() as! [String: Any]
    XCTAssertEqual(capabilities["version"] as? Int, 1)
    XCTAssertEqual(capabilities["platform"] as? String, "ios")
    XCTAssertNotNil(capabilities["osVersion"] as? String)
    XCTAssertEqual(capabilities["encodings"] as? [String], ["hex", "base64"])
    XCTAssertEqual(capabilities["aes"] as? [String], ["gcm", "cbc"])
    XCTAssertEqual(capabilities["argon2id"] as? Bool, true)
    XCTAssertEqual(capabilities["random"] as? Bool, true)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["randomMaxBytes"] as? Int, 65536)
    XCTAssertEqual(capabilities["scrypt"] as? Bool, true)
    XCTAssertEqual(capabilities["keyAgreement"] as? [String], ["x25519", "p256", "secp256k1"])
    XCTAssertEqual(capabilities["deterministicSignature"] as? [String], ["secp256k1"])
    let postQuantum: Bool
    if #available(iOS 26.0, *) { postQuantum = true } else { postQuantum = false }
    XCTAssertEqual(capabilities["kem"] as? [String], postQuantum ? ["mlkem768", "mlkem1024"] : [])
    XCTAssertEqual(capabilities["signature"] as? [String],
                   ["ed25519", "p256", "secp256k1"] + (postQuantum ? ["mldsa65", "mldsa87"] : []))
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["maxDataBytes"] as? Int, 8 * 1024 * 1024)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["pbkdf2MaxWork"] as? Int, 10_000_000)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["kdfMaxHashedBytes"] as? Int, 64 * 1024 * 1024)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["scryptMaxP"] as? Int, 16)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["scryptMaxR"] as? Int, 64)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["scryptMaxMemoryBytes"] as? Int, 65 * 1024 * 1024)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["scryptMaxWork"] as? Int, 4_194_304)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["argon2MaxWork"] as? Int, 1_048_576)
    XCTAssertTrue(JSONSerialization.isValidJSONObject(capabilities))
    // every algorithm that the capabilities name works
    for algorithm in capabilities["keyPair"] as! [String] {
      XCTAssertNotNil(try perform("generateKeyPair", ["algorithm": algorithm]), algorithm)
    }
    // the memory-hard functions work at their largest memory setting (64 MiB)
    let scrypt: [String: Any] = ["password": "70", "salt": "00", "N": 65536, "r": 8, "p": 1, "length": 32]
    XCTAssertEqual((try perform("scrypt", scrypt) as? String)?.count, 64)
    let argon2id: [String: Any] = ["password": "70", "salt": "0001020304050607", "iterations": 1, "memoryKiB": 65536, "parallelism": 4, "length": 64]
    XCTAssertEqual((try perform("argon2id", argon2id) as? String)?.count, 128)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["argon2MaxMemoryKiB"] as? Int, 65536)
    XCTAssertTrue(CryptoPrimitives.isHeavy("scrypt"))
    XCTAssertTrue(CryptoPrimitives.isHeavy("argon2id"))
    XCTAssertTrue(CryptoPrimitives.isHeavy("pbkdf2"))
    XCTAssertFalse(CryptoPrimitives.isHeavy("sign"))
    XCTAssertEqual(capabilities["xof"] as? [String], ["shake128", "shake256"])
    let uov = capabilities["uov"] as? [String: Any]
    XCTAssertEqual(uov?["fields"] as? [Int], [16, 256])
    XCTAssertEqual(uov?["hash"] as? [String], ["shake128", "shake256"])
    XCTAssertEqual(uov?["expander"] as? [String], ["aes128ctr", "aes128ctr-4r"])
    XCTAssertEqual(uov?["keyForms"] as? [String], ["classic", "compressed"])
    XCTAssertTrue(CryptoPrimitives.isHeavy("uovSign"))
    XCTAssertTrue(CryptoPrimitives.isHeavy("uovPublicKey"))
    XCTAssertTrue(CryptoPrimitives.isHeavy("uovVerify"))
    XCTAssertFalse(CryptoPrimitives.isHeavy("xof"))
  }

  func testDeterministicAndRandomSignatures() throws {
    let key = "c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721"
    let digest = "af2bdbe1aa9b6ec1e2ade1d694f41fc71a831d0268e9891562113d8a62add1bf"
    let k1: [String: Any] = ["algorithm": "secp256k1", "privateKey": key, "data": digest, "hash": "none"]
    XCTAssertEqual(try perform("sign", k1) as? String, try perform("sign", k1) as? String)
    // CryptoKit / Security: a new random value for each Ed25519 and P-256 signature
    for algorithm in ["ed25519", "p256"] {
      let params: [String: Any] = ["algorithm": algorithm, "privateKey": key, "data": digest]
      XCTAssertNotEqual(try perform("sign", params) as? String, try perform("sign", params) as? String, algorithm)
    }
  }

  /// Ed25519: a public key of small order is refused in every encoding (with and without the sign bit).
  func testEd25519SmallOrderPublicKeys() throws {
    let keys = [
      "0000000000000000000000000000000000000000000000000000000000000000",
      "0100000000000000000000000000000000000000000000000000000000000000",
      "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
      "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    ]
    // a signature that verifies for the identity key with a library that does not refuse it (Wycheproof ed25519 #152)
    // R = the base point, S = 1: it verifies for every message when the public key is the identity
    let forged = "5866666666666666666666666666666666666666666666666666666666666666" + "01" + String(repeating: "0", count: 62)
    for key in keys {
      for signBit in [false, true] {
        var bytes = [UInt8](try Crypto.HexToData(hexString: key))
        if signBit { bytes[31] |= 0x80 }
        let publicKey = CryptoPrimitives.hex(Data(bytes))
        XCTAssertTrue(Ed25519SmallOrder.contains(Data(bytes)), publicKey)
        XCTAssertEqual(try perform("verify", ["algorithm": "ed25519", "publicKey": publicKey, "data": "", "signature": forged]) as? Bool, false, publicKey)
      }
    }
    // a normal key is not in the list (RFC 8032 test 1)
    XCTAssertFalse(Ed25519SmallOrder.contains(try Crypto.HexToData(hexString: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")))
  }

  /// The strict DER rule, apart from the Wycheproof cases.
  func testSignatureForms() {
    let r = [UInt8](repeating: 0, count: 31) + [0x01]
    let s = [UInt8](repeating: 0xff, count: 32)
    let der = EcdsaSignature.encode((r, s), format: "der")
    XCTAssertEqual(CryptoPrimitives.hex(der), "3026020101022100" + String(repeating: "ff", count: 32))
    let parsed = EcdsaSignature.parse(der, format: "der")
    XCTAssertEqual(parsed?.r, r)
    XCTAssertEqual(parsed?.s, s)
    XCTAssertEqual(EcdsaSignature.encode((r, s), format: "raw"), Data(r + s))
    // not strict DER: long length form, zero padding, data after the end, negative value, empty value,
    // a value of 2^256 and above (33 bytes that do not start with 00)
    for bad in ["308126020101022100" + String(repeating: "ff", count: 32),
                "3026020101022101" + String(repeating: "ff", count: 32),
                "302702020001022100" + String(repeating: "ff", count: 32),
                "3026020101022100" + String(repeating: "ff", count: 32) + "00",
                "30250201010220" + String(repeating: "ff", count: 32),
                "30050200020101", ""] {
      XCTAssertNil(EcdsaSignature.parse((try? Crypto.HexToData(hexString: bad)) ?? Data(), format: "der"), bad)
    }
    XCTAssertNil(EcdsaSignature.parse(Data(count: 63), format: "raw"))
  }

  /* UOV and SHAKE (Uov.c) ==================================================================== */

  // the 4 parameter sets of the pqov library: field, n, m
  private static let uovSets = [[16, 160, 64], [256, 119, 45], [256, 193, 72], [256, 259, 96]]

  private func uovParams(_ field: Int, _ n: Int, _ m: Int, _ keyForm: String) -> [String: Any] {
    return ["field": field, "n": n, "m": m, "hash": "shake256", "expander": "aes128ctr", "saltBytes": 16,
            "secretSeedBytes": 32, "publicSeedBytes": 16, "keyForm": keyForm]
  }

  private func hexData(_ hex: String) throws -> Data {
    // Crypto.HexToData refuses an empty text; a parameter set can have a salt of 0 bytes
    return hex.isEmpty ? Data() : try Crypto.HexToData(hexString: hex)
  }

  /// The parameter set of the JS API as the struct of the C engine.
  private func engineParams(_ params: [String: Any]) -> XamanUovParams {
    return XamanUovParams(field: UInt32(params["field"] as! Int), n: UInt32(params["n"] as! Int), m: UInt32(params["m"] as! Int),
                          hashBits: params["hash"] as! String == "shake128" ? 128 : 256,
                          expanderRounds: params["expander"] as! String == "aes128ctr" ? 10 : 4,
                          saltBytes: UInt32(params["saltBytes"] as! Int), secretSeedBytes: UInt32(params["secretSeedBytes"] as! Int),
                          publicSeedBytes: UInt32(params["publicSeedBytes"] as! Int),
                          compressedPublicKey: params["keyForm"] as! String == "compressed" ? 1 : 0)
  }

  /// A signature with a given salt: a direct call of the C engine. No function of the module takes a salt, so
  /// the tests with known answers go below the module. Returns the result value of the engine and the signature.
  private func engineSign(_ uovParams: [String: Any], seed: String, message: String, salt: String, publicKey: String? = nil) throws -> (Int32, String) {
    var params = engineParams(uovParams)
    var sizes = XamanUovSizes()
    guard XamanUovCheck(&params, &sizes) == XAMAN_UOV_OK else { return (XAMAN_UOV_INVALID, "") }
    let seedData = try hexData(seed)
    let messageData = try hexData(message)
    let saltData = try hexData(salt)
    let keyData = try hexData(publicKey ?? "")
    var signature = [UInt8](repeating: 0, count: sizes.signatureBytes)
    let status = seedData.withUnsafeBytes { seedBytes in
      messageData.withUnsafeBytes { messageBytes in
        saltData.withUnsafeBytes { saltBytes in
          keyData.withUnsafeBytes { keyBytes in
            XamanUovSign(&params,
                         seedBytes.bindMemory(to: UInt8.self).baseAddress, seedData.count,
                         messageBytes.bindMemory(to: UInt8.self).baseAddress, messageData.count,
                         saltBytes.bindMemory(to: UInt8.self).baseAddress, saltData.count,
                         keyData.isEmpty ? nil : keyBytes.bindMemory(to: UInt8.self).baseAddress, keyData.count,
                         &signature, signature.count)
          }
        }
      }
    }
    return (status, CryptoPrimitives.hex(Data(signature)))
  }

  /// scripts/crypto-vectors/vectors-uov.json: the known answers of the pqov library (README.md there), the SHAKE
  /// values and the refusals. One line per case goes to ios/build/crypto-outcomes/uov-ios.txt (or
  /// $XAMAN_UOV_OUTCOMES) for compare-outcomes.js. $XAMAN_UOV_KAT_LIMIT: at most that number of cases of a group
  /// (with xcodebuild: TEST_RUNNER_XAMAN_UOV_KAT_LIMIT); below 100 it is a reduced run, which needs
  /// XAMAN_UOV_KAT_REDUCED_OK=1.
  func testUovKnownAnswerVectors() throws {
    var outcomes: [String: String] = [:]
    var problems: [String] = []
    let generic = try runVectors("vectors-uov.json", &outcomes, &problems)
    XCTAssertGreaterThan(generic, 200, "SHAKE cases and refusals")

    let environment = ProcessInfo.processInfo.environment
    let limit = Int(environment["XAMAN_UOV_KAT_LIMIT"] ?? "") ?? Int.max
    // a limit makes the run shorter, never empty (5 cases of each group or more), and a run with a limit below
    // the 100 cases of a set is a REDUCED RUN: it fails unless XAMAN_UOV_KAT_REDUCED_OK=1 allows it
    XCTAssertGreaterThanOrEqual(limit, 5, "XAMAN_UOV_KAT_LIMIT is below 5")
    let reduced = limit < 100
    if reduced {
      print("UOV-VECTORS ios: REDUCED RUN, XAMAN_UOV_KAT_LIMIT=\(limit) (not all known answers)")
      XCTAssertEqual(environment["XAMAN_UOV_KAT_REDUCED_OK"], "1",
                     "REDUCED RUN of the UOV known answers (XAMAN_UOV_KAT_LIMIT=\(limit)): set XAMAN_UOV_KAT_REDUCED_OK=1 to allow it")
    }
    let url = CryptoPrimitivesTest.repoRoot.appendingPathComponent("scripts/crypto-vectors/vectors-uov.json")
    let file = try JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as! [String: Any]
    var groups = 0
    var cases = 0
    for group in file["groups"] as! [[String: Any]] where group["op"] as? String == "uovKat" {
      groups += 1
      let base = (group["common"] as! [String: Any])["params"] as! [String: Any]
      let saltBytes = base["saltBytes"] as! Int
      let small = (base["m"] as! Int) <= 4
      for form in group["forms"] as! [String] {
        var uovParams = base
        uovParams["keyForm"] = form
        for (index, entry) in (group["cases"] as! [[String: Any]]).enumerated() where index < limit {
          let name = "\(group["source"]!) | uovKat | \(entry["id"]!) \(form)"
          let seed = entry["seed"] as! String
          let message = entry["msg"] as! String
          let expected = entry["sig"] as! String
          let salt = entry["salt"] as! String
          cases += 1
          do {
            // the public key of the seed
            let publicKey = try perform("uovPublicKey", ["params": uovParams, "secretSeed": seed]) as! String
            let keyHash = sha256Hex(publicKey)
            if keyHash != (entry["pk"] as! [String: String])[form] {
              problems.append("\(name): wrong public key")
            }
            // the signature with the salt of the library, with and without the public key of the caller
            let (status, signature) = try engineSign(uovParams, seed: seed, message: message, salt: salt)
            if status != XAMAN_UOV_OK || signature != expected {
              problems.append("\(name): wrong signature (\(status))")
            }
            let (statusWithKey, withKey) = try engineSign(uovParams, seed: seed, message: message, salt: salt, publicKey: publicKey)
            if statusWithKey != XAMAN_UOV_OK || withKey != expected {
              problems.append("\(name): wrong signature with the public key (\(statusWithKey))")
            }
            // verify: the signature of the library, a changed signature, a changed message
            let verify = { (text: String, sig: String) -> Any? in
              try? self.perform("uovVerify", ["params": uovParams, "publicKey": publicKey, "message": text, "signature": sig])
            }
            if verify(message, expected) as? Bool != true {
              problems.append("\(name): the signature of the library is refused")
            }
            let changed = (expected.hasPrefix("0") ? "1" : "0") + expected.dropFirst()
            if !isFalse(verify(message, changed)), !small {
              problems.append("\(name): a changed signature is accepted")
            }
            if !isFalse(verify(message + "00", expected)), !small {
              problems.append("\(name): a changed message is accepted")
            }
            // the call of the module: a random salt, and a `salt` of the caller is not read
            if index < 3 {
              let random = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": message, "salt": salt]) as! String
              if verify(message, random) as? Bool != true {
                problems.append("\(name): the signature of the module is refused")
              }
              if saltBytes >= 8, random == expected {
                problems.append("\(name): the module used the salt of the caller")
              }
            }
            outcomes[name] = "ok:\(shortHash(keyHash + signature))"
          } catch {
            let code = (error as NSError).userInfo["code"] as? String ?? "?"
            outcomes[name] = "err:\(code)"
            problems.append("\(name): \(code) \(error.localizedDescription)")
          }
        }
      }
    }
    let out = environment["XAMAN_UOV_OUTCOMES"].map { URL(fileURLWithPath: $0) }
      ?? CryptoPrimitivesTest.repoRoot.appendingPathComponent("ios/build/crypto-outcomes/uov-ios.txt")
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    let lines = outcomes.keys.sorted().map { "\($0)\t\(outcomes[$0]!)\n" }.joined()
    try lines.write(to: out, atomically: true, encoding: .utf8)
    print("UOV-VECTORS ios: \(generic) SHAKE and refusal cases, \(groups) groups with \(cases) known-answer cases"
      + (reduced ? " (REDUCED RUN, XAMAN_UOV_KAT_LIMIT \(limit))" : "") + ", \(problems.count) problems")
    XCTAssertGreaterThanOrEqual(cases, 150, "too few known-answer cases")
    XCTAssertEqual(problems.count, 0, problems.prefix(20).joined(separator: "\n"))
    // the 4 parameter sets of the library, the 6 build options and the 14 other sizes
    XCTAssertEqual(groups, 24)
    // 4 sets x 100 cases x 2 key forms, and 23 group / key form pairs x 10 cases
    if limit >= 100 {
      XCTAssertEqual(cases, 1030)
    }
  }

  /// scripts/crypto-vectors/vectors-uov-ledger.json: the known answers of a ledger implementation of UOV
  /// (README.md there, "UOV, ledger vectors"). No value of the file was made with this engine: the public key of
  /// a seed is checked by the hashes of its key form, a fixed signature must verify and must come again with its
  /// salt, and the seed of a family seed is the first half of its SHA-512.
  func testUovLedgerVectors() throws {
    let url = CryptoPrimitivesTest.repoRoot.appendingPathComponent("scripts/crypto-vectors/vectors-uov-ledger.json")
    let file = try JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as! [String: Any]
    let uovParams = file["params"] as! [String: Any]
    let prefix = file["keyFormPrefix"] as! String
    var problems: [String] = []
    var seeds = 0
    var keys = 0
    var signatures = 0
    for entry in file["cases"] as! [[String: Any]] {
      let name = "ledger case \(entry["id"]!)"
      let seed = entry["seed"] as! String
      if let family = entry["familySeed"] as? String {
        seeds += 1
        let half = CryptoPrimitives.hex(Data(Data(SHA512.hash(data: try hexData(family))).prefix(32)))
        if half != seed {
          problems.append("\(name): wrong seed of the family seed")
        }
      }
      guard let keyFormHash = entry["keyFormSha256"] as? String else { continue }
      keys += 1
      let publicKey = try perform("uovPublicKey", ["params": uovParams, "secretSeed": seed]) as! String
      let keyForm = prefix + publicKey
      if sha256Hex(keyForm) != keyFormHash {
        problems.append("\(name): wrong public key (SHA-256 of the key form)")
      }
      let keyHash = CryptoPrimitives.hex(Data(Data(SHA512.hash(data: try hexData(keyForm))).prefix(32)))
      if keyHash != entry["keyHash"] as? String {
        problems.append("\(name): wrong public key (SHA-512Half of the key form)")
      }
      guard let expected = entry["sig"] as? String else { continue }
      signatures += 1
      let message = entry["msg"] as! String
      let salt = entry["salt"] as! String
      let verify = { (text: String, sig: String) -> Any? in
        try? self.perform("uovVerify", ["params": uovParams, "publicKey": publicKey, "message": text, "signature": sig])
      }
      if verify(message, expected) as? Bool != true {
        problems.append("\(name): the signature of the ledger implementation is refused")
      }
      let (status, signature) = try engineSign(uovParams, seed: seed, message: message, salt: salt)
      if status != XAMAN_UOV_OK || signature != expected {
        problems.append("\(name): wrong signature (\(status))")
      }
      let (statusWithKey, withKey) = try engineSign(uovParams, seed: seed, message: message, salt: salt, publicKey: publicKey)
      if statusWithKey != XAMAN_UOV_OK || withKey != expected {
        problems.append("\(name): wrong signature with the public key (\(statusWithKey))")
      }
      let changed = (expected.hasPrefix("0") ? "1" : "0") + expected.dropFirst()
      if !isFalse(verify(message, changed)) {
        problems.append("\(name): a changed signature is accepted")
      }
      if !isFalse(verify(message + "00", expected)) {
        problems.append("\(name): a changed message is accepted")
      }
      // the call of the module (a random salt): its signature verifies with the key of the ledger vector
      let random = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": message, "publicKey": publicKey]) as! String
      if verify(message, random) as? Bool != true || random == expected {
        problems.append("\(name): the signature of the module is refused, or has the salt of the vector")
      }
    }
    print("UOV-LEDGER-VECTORS ios: \(seeds) seed rules, \(keys) public keys, \(signatures) signatures, \(problems.count) problems")
    XCTAssertEqual(problems.count, 0, problems.joined(separator: "\n"))
    XCTAssertEqual(seeds, 2)
    XCTAssertEqual(keys, 4)
    XCTAssertEqual(signatures, 3)
  }

  /// The limits that JS reads are the limits of the C engine, and the engine refuses one step above each.
  func testUovLimitsAreTheLimitsOfTheEngine() {
    let limits = (CryptoPrimitives.capabilities() as! [String: Any])["limits"] as! [String: Any]
    XCTAssertEqual(limits["uovMinM"] as? Int, 2)
    XCTAssertEqual(limits["uovMinV"] as? Int, 16)
    XCTAssertEqual(limits["uovGf16MaxM"] as? Int, 64)
    XCTAssertEqual(limits["uovGf16MaxV"] as? Int, 96)
    XCTAssertEqual(limits["uovGf256MaxM"] as? Int, 96)
    XCTAssertEqual(limits["uovGf256MaxV"] as? Int, 163)
    XCTAssertEqual(limits["uovMaxSaltBytes"] as? Int, 64)
    XCTAssertEqual(limits["uovMinSecretSeedBytes"] as? Int, 16)
    XCTAssertEqual(limits["uovMaxSecretSeedBytes"] as? Int, 64)
    XCTAssertEqual(limits["uovPublicSeedBytes"] as? Int, 16)
    XCTAssertEqual(limits["uovMaxMemoryBytes"] as? Int, 8 * 1024 * 1024)
    XCTAssertEqual(limits["uovMaxSignAttempts"] as? Int, 256)
    XCTAssertEqual(limits["xofMaxOutputBytes"] as? Int, 1024 * 1024)

    var sizes = XamanUovSizes()
    var largest = XamanUovParams(field: 256, n: 259, m: 96, hashBits: 256, expanderRounds: 10, saltBytes: 64,
                                 secretSeedBytes: 64, publicSeedBytes: 16, compressedPublicKey: 0)
    XCTAssertEqual(XamanUovCheck(&largest, &sizes), XAMAN_UOV_OK)
    XCTAssertEqual(sizes.publicKeyBytes, 96 * (259 * 260 / 2))
    XCTAssertEqual(sizes.signatureBytes, 259 + 64)
    XCTAssertLessThanOrEqual(sizes.memoryBytes, Int(XAMAN_UOV_MAX_MEMORY_BYTES))
    var gf16 = XamanUovParams(field: 16, n: 160, m: 64, hashBits: 128, expanderRounds: 4, saltBytes: 0,
                              secretSeedBytes: 16, publicSeedBytes: 16, compressedPublicKey: 1)
    XCTAssertEqual(XamanUovCheck(&gf16, &sizes), XAMAN_UOV_OK)
    XCTAssertEqual(sizes.publicKeyBytes, 16 + 32 * (64 * 65 / 2))
    XCTAssertEqual(sizes.signatureBytes, 80)
    for (n, m, field) in [(260, 97, 256), (260, 96, 256), (162, 66, 16), (162, 64, 16), (60, 45, 256), (45, 45, 256), (44, 45, 256),
                              // not more vinegar than oil variables: v = m, v = m - 1 (v is 16 or more in the two)
                              (90, 45, 256), (89, 45, 256), (128, 64, 16), (192, 96, 256)] {
      var bad = XamanUovParams(field: UInt32(field), n: UInt32(n), m: UInt32(m), hashBits: 256, expanderRounds: 10, saltBytes: 16,
                               secretSeedBytes: 32, publicSeedBytes: 16, compressedPublicKey: 0)
      XCTAssertEqual(XamanUovCheck(&bad, &sizes), XAMAN_UOV_INVALID, "\(field),\(n),\(m)")
    }
    XCTAssertEqual(XamanUovCheck(nil, &sizes), XAMAN_UOV_INVALID)
    // one more vinegar than oil variables is the first set that the engine takes
    var smallest = XamanUovParams(field: 256, n: 91, m: 45, hashBits: 256, expanderRounds: 10, saltBytes: 16,
                                  secretSeedBytes: 32, publicSeedBytes: 16, compressedPublicKey: 1)
    XCTAssertEqual(XamanUovCheck(&smallest, &sizes), XAMAN_UOV_OK)
  }

  /// New seeds: sign and verify for each set and key form, the two encodings, the error values.
  func testUovRoundTripsAndRefusals() throws {
    let message = "00112233445566778899aabbccddeeff"
    for set in CryptoPrimitivesTest.uovSets {
      for keyForm in ["classic", "compressed"] {
        let uovParams = self.uovParams(set[0], set[1], set[2], keyForm)
        let label = "\(set) \(keyForm)"
        let seed = try perform("digest", ["hash": "sha256", "data": message + String(format: "%02x", set[2])]) as! String
        let publicKey = try perform("uovPublicKey", ["params": uovParams, "secretSeed": seed]) as! String
        let first = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": message]) as! String
        let second = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": message, "publicKey": publicKey]) as! String
        XCTAssertNotEqual(first, second, "\(label): two signatures have two salts")
        let verify = { (key: String, text: String, sig: String) -> Bool? in
          try self.perform("uovVerify", ["params": uovParams, "publicKey": key, "message": text, "signature": sig]) as? Bool
        }
        for signature in [first, second] {
          XCTAssertEqual(try verify(publicKey, message, signature), true, label)
          XCTAssertEqual(try verify(publicKey, "", signature), false, label)
        }
        // a signature of the wrong length is `false`, not an error
        XCTAssertEqual(try verify(publicKey, message, ""), false, label)
        XCTAssertEqual(try verify(publicKey, message, first + "00"), false, label)
        XCTAssertEqual(try verify(publicKey, message, String(first.dropFirst(2))), false, label)
        // an empty message
        let empty = try perform("uovSign", ["params": uovParams, "secretSeed": seed, "message": ""]) as! String
        XCTAssertEqual(try verify(publicKey, "", empty), true, label)
        // the public key of another seed: sign refuses it, verify gives false
        let otherSeed = try perform("digest", ["hash": "sha256", "data": seed]) as! String
        let otherKey = try perform("uovPublicKey", ["params": uovParams, "secretSeed": otherSeed]) as! String
        XCTAssertNotEqual(publicKey, otherKey)
        XCTAssertEqual(failure("uovSign", ["params": uovParams, "secretSeed": seed, "message": message, "publicKey": otherKey]), "INVALID_KEY", label)
        XCTAssertEqual(try verify(otherKey, message, first), false, label)
      }
    }
    // base64 gives the same bytes as hex
    let ip = uovParams(256, 119, 45, "compressed")
    let seed = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    let b64 = { (hex: String) in try Crypto.HexToData(hexString: hex).base64EncodedString() }
    let publicKey = try perform("uovPublicKey", ["params": ip, "secretSeed": seed]) as! String
    XCTAssertEqual(publicKey.count, 46591 * 2)
    let publicKey64 = try perform("uovPublicKey", ["params": ip, "encoding": "base64", "secretSeed": try b64(seed)]) as! String
    XCTAssertEqual(publicKey, CryptoPrimitives.hex(Data(base64Encoded: publicKey64)!))
    let signature64 = try perform("uovSign", ["params": ip, "encoding": "base64", "secretSeed": try b64(seed), "message": try b64(message)]) as! String
    let signature = Data(base64Encoded: signature64)!
    XCTAssertEqual(signature.count, 135)
    XCTAssertEqual(try perform("uovVerify", ["params": ip, "publicKey": publicKey, "message": message, "signature": CryptoPrimitives.hex(signature)]) as? Bool, true)
    XCTAssertEqual(try perform("xof", ["hash": "shake256", "data": "", "length": 32]) as? String,
                   "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f")
    XCTAssertEqual(try perform("xof", ["hash": "shake128", "encoding": "base64", "data": "", "length": 32]) as? String,
                   "f5wrpOiPgn1hYEVQdgWFPtc7gJP277yI6xpurPpm7yY=")
    // a parameter set is an object with every value
    XCTAssertEqual(failure("uovPublicKey", ["secretSeed": seed]), "INVALID_INPUT")
    XCTAssertEqual(failure("uovPublicKey", ["params": "OV(256,119,45)", "secretSeed": seed]), "INVALID_INPUT")
    var noForm = ip
    noForm["keyForm"] = nil
    XCTAssertEqual(failure("uovPublicKey", ["params": noForm, "secretSeed": seed]), "INVALID_INPUT")
    // the engine refuses a salt of the wrong length
    XCTAssertEqual(try engineSign(ip, seed: seed, message: message, salt: "0011").0, XAMAN_UOV_INVALID)
    // a public key with the correct public seed and another P3: no signature is given
    var otherP3 = [UInt8](try hexData(publicKey))
    // a different change for each byte (the same change for all bytes can leave the signature valid)
    for index in 16..<otherP3.count { otherP3[index] ^= UInt8((index * 31 + 7) & 0xff) | 1 }
    XCTAssertEqual(failure("uovSign", ["params": ip, "secretSeed": seed, "message": message, "publicKey": CryptoPrimitives.hex(Data(otherP3))]), "INVALID_KEY")
    let (mismatch, wiped) = try engineSign(ip, seed: seed, message: message, salt: String(repeating: "00", count: 16), publicKey: CryptoPrimitives.hex(Data(otherP3)))
    XCTAssertEqual(mismatch, XAMAN_UOV_KEY_MISMATCH)
    XCTAssertEqual(wiped, String(repeating: "00", count: 135), "the signature buffer is set to zero")
    // a parameter set with v <= m is refused by the module
    var broken = ip
    broken["n"] = 90
    XCTAssertEqual(failure("uovPublicKey", ["params": broken, "secretSeed": seed]), "INVALID_INPUT")

    // the times of the set of the Xahau proposal on this device
    let clock = { () -> Double in Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
    let start = clock()
    for _ in 0..<5 { _ = try perform("uovPublicKey", ["params": ip, "secretSeed": seed]) }
    let afterKey = clock()
    for _ in 0..<5 { _ = try perform("uovSign", ["params": ip, "secretSeed": seed, "message": message]) }
    let afterSign = clock()
    for _ in 0..<5 { _ = try perform("uovVerify", ["params": ip, "publicKey": publicKey, "message": message, "signature": String(repeating: "00", count: 135)]) }
    let afterVerify = clock()
    print(String(format: "UOV-TIMING ios OV(256,119,45) compressed: publicKey %.1f ms, sign %.1f ms, verify %.1f ms",
                 (afterKey - start) / 5, (afterSign - afterKey) / 5, (afterVerify - afterSign) / 5))
  }

  /// The vendored pqov code is in the app binary with the prefix xaman_uov_ only (UovSymbols.h).
  func testUovCodeHasPrefixedSymbols() {
    let all = UnsafeMutableRawPointer(bitPattern: -2)  // RTLD_DEFAULT
    XCTAssertNotNil(dlsym(all, "XamanUovSign"))
    XCTAssertNotNil(dlsym(all, "xaman_uov_gf256mat_prod"))
    XCTAssertNotNil(dlsym(all, "xaman_uov_gf16mat_prod"))
    XCTAssertNotNil(dlsym(all, "xaman_uov_shake256_absorb"))
    XCTAssertNotNil(dlsym(all, "xaman_uov_aes128_encrypt_ffs"))
    let plain = [
      "aes128_keyschedule_ffs_lut", "aes128_encrypt_ffs", "aes128_4r_keyschedule_ffs_lut", "aes128_4r_encrypt_ffs",
      "shake128_init", "shake128_absorb", "shake128_finalize", "shake128_squeeze", "shake256_init", "shake256_absorb",
      "shake256_finalize", "shake256_squeeze", "shake128", "shake256", "sha3_256", "sha3_512",
      "ov_fips202_ref_shake256_absorb", "gf16mat_prod", "gf256mat_prod", "gf16mat_gaussian_elim", "gf256mat_gaussian_elim",
      "gf16mat_back_substitute", "gf256mat_back_substitute", "batch_trimat_madd_gf16", "batch_trimat_madd_gf256",
      "batch_2trimat_madd_gf16", "batch_2trimat_madd_gf256", "batch_upper_matTr_x_mat_gf16", "batch_upper_matTr_x_mat_gf256",
      "batch_quad_trimat_eval_gf16", "batch_quad_trimat_eval_gf256", "pqov_uov_Is_ref_gf16mat_prod", "pqov_uov_Is_amd64_gf16mat_prod",
    ]
    for name in plain {
      guard let address = dlsym(all, name) else { continue }
      var info = Dl_info()
      XCTAssertNotEqual(dladdr(address, &info), 0, name)
      let image = info.dli_fname.map { String(cString: $0) } ?? "?"
      XCTAssertFalse(image.hasSuffix("/Xaman") || image.contains("Xaman.debug.dylib"), "\(name) is a global symbol of the app binary (\(image))")
    }
  }
}

/* ML-DSA engine (docs/crypto-module.md, "ML-DSA") ============================================================ */

/// mldsaPublicKey, mldsaSign, mldsaVerify. The known-answer file is scripts/crypto-vectors/vectors-mldsa.json
/// (a sample of the NIST ACVP and Wycheproof cases; scripts/crypto-vectors/mldsa-host/run.sh runs all of them
/// through the same C code on the host). The Android tests read the same file. Each run writes one line per
/// case to ios/build/crypto-outcomes/ios-mldsa.txt (or the directory of $XAMAN_CRYPTO_OUTCOMES).
extension CryptoPrimitivesTest {
  private static let mldsaSets: [(set: Int, publicKey: Int, secretKey: Int, signature: Int)] = [
    (44, 1312, 2560, 2420), (65, 1952, 4032, 3309), (87, 2592, 4896, 4627),
  ]

  private func outcomesDirectory() -> URL {
    let target = ProcessInfo.processInfo.environment["XAMAN_CRYPTO_OUTCOMES"] ?? ""
    return target.isEmpty
      ? CryptoPrimitivesTest.repoRoot.appendingPathComponent("ios/build/crypto-outcomes")
      : URL(fileURLWithPath: target).deletingLastPathComponent()
  }

  private func sha256OfHex(_ hex: String) throws -> String {
    return CryptoPrimitives.hex(Data(SHA256.hash(data: try Crypto.HexToData(hexString: hex))))
  }

  private func mldsaVectorGroups() throws -> [[String: Any]] {
    let url = CryptoPrimitivesTest.repoRoot.appendingPathComponent("scripts/crypto-vectors/vectors-mldsa.json")
    let file = try JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as! [String: Any]
    return file["groups"] as! [[String: Any]]
  }

  /// A seed with its expanded secret key and its public key, from the first NIST key generation case of the
  /// set in the vector file: a key pair that every build can use (a build without the test functions cannot
  /// make the expanded key of a seed).
  private func mldsaKeyPair(_ set: Int) throws -> (seed: String, secretKey: String, publicKey: String) {
    for group in try mldsaVectorGroups() where group["op"] as? String == "mldsaPublicKey" {
      guard (group["common"] as! [String: Any])["parameterSet"] as? Int == set else { continue }
      for entry in group["cases"] as! [[String: Any]] {
        if let secretKey = entry["sk"] as? String {
          return ((entry["p"] as! [String: Any])["seed"] as! String, secretKey, entry["r"] as! String)
        }
      }
    }
    throw NSError(domain: "test", code: 1, userInfo: [NSLocalizedDescriptionKey: "no key pair for ML-DSA-\(set) in the vector file"])
  }

  func testMldsaKnownAnswerVectors() throws {
    var outcomes: [String: String] = [:]
    var problems: [String] = []
    var counts: [String: Int] = [:]
    var hedgedWithRandom = 0
    var hedgedVerified = 0
    var secretKeys = 0
    for group in try mldsaVectorGroups() {
      let operation = group["op"] as! String
      let common = group["common"] as! [String: Any]
      for entry in group["cases"] as! [[String: Any]] {
        var params = common
        for (key, value) in entry["p"] as! [String: Any] { params[key] = value }
        let expect = entry["x"] as! String
        let name = "\(group["source"]!) | \(operation) | \(entry["id"]!)"
        counts["\(operation) \(params["parameterSet"]!)", default: 0] += 1
        counts["all", default: 0] += 1
        if params["preHash"] != nil { counts["preHash", default: 0] += 1 }
        if params["externalMu"] != nil { counts["externalMu", default: 0] += 1 }
        if params["context"] != nil { counts["context", default: 0] += 1 }
        if params["secretKey"] != nil { counts["secretKey", default: 0] += 1 }

        var result: Any?
        var code: String?
        var errorText = ""
        // true: a hedged case whose signature this build cannot compare (no test functions): verified only
        var verifiedOnly = false
        do {
          if operation == "mldsaSign", entry["rnd"] != nil {
            // The function of the app (new random bytes): another signature than the one of the case, and it
            // verifies with the public key of the key. This part runs in every build.
            let hedged = try perform(operation, params) as! String
            var check = params
            check["seed"] = nil; check["secretKey"] = nil; check["deterministic"] = nil
            let keyParams = params.filter { ["parameterSet", "seed", "secretKey"].contains($0.key) }
            check["publicKey"] = try perform("mldsaPublicKey", keyParams)
            check["signature"] = hedged
            let verified = try perform("mldsaVerify", check) as? Bool
            if (try sha256OfHex(hedged)) == entry["rh"] as? String || verified != true {
              problems.append("\(name): the hedged signature of the app function is not correct")
            }
            hedgedVerified += 1
            result = hedged
            verifiedOnly = true
#if DEBUG
            // a DEBUG build can also sign with the random bytes of the case: the signature of the case
            let rnd = entry["rnd"] as! String
            result = try Mldsa.signWithRandomForTests(params, rnd: try Crypto.HexToData(hexString: rnd))
            hedgedWithRandom += 1
            verifiedOnly = false
#endif
          } else {
            result = try perform(operation, params)
          }
        } catch {
          let info = (error as NSError).userInfo
          code = info["code"] as? String ?? "?"
          errorText = "\(error.localizedDescription) \(info["nativeMessage"] as? String ?? "")"
        }
        outcomes[name] = code.map { "err:\($0)" } ?? (verifiedOnly ? "ok:verified" : "ok:\(shortHash(canonical(result!)))")
        if code != nil {
          for value in params.values {
            if let text = value as? String, text.count >= 16, errorText.contains(text) {
              problems.append("\(name): the error text holds a parameter value")
            }
          }
        }
        let failed = code != nil || (operation == "mldsaVerify" && isFalse(result))
        if expect == "valid" {
          if failed {
            problems.append("\(name): expected a result, got \(outcomes[name]!)")
          } else if let expected = entry["r"], canonical(expected) != canonical(result!) {
            problems.append("\(name): wrong result")
          } else if !verifiedOnly, let expectedHash = entry["rh"] as? String, try sha256OfHex(result as! String) != expectedHash {
            problems.append("\(name): wrong signature")
          }
          // the key pair of the file that every build can use: the expanded key gives the same public key
          if let secretKey = entry["sk"] as? String {
            let fromSecretKey = try perform("mldsaPublicKey", ["parameterSet": params["parameterSet"]!, "secretKey": secretKey]) as? String
            let secretKeyHash = try sha256OfHex(secretKey)
            if fromSecretKey != (result as? String) || secretKeyHash != entry["skh"] as? String {
              problems.append("\(name): the expanded secret key of the file is not the key of the seed")
            }
          }
#if DEBUG
          // key generation: the expanded secret key too (the test function of a DEBUG build)
          if let expectedHash = entry["skh"] as? String, let seed = params["seed"] as? String {
            let secretKey = Mldsa.secretKeyForTests(parameterSet: UInt32(params["parameterSet"] as! Int), seed: try Crypto.HexToData(hexString: seed))
            secretKeys += 1
            let secretKeyHash = try secretKey.map { try sha256OfHex($0) }
            if secretKeyHash != expectedHash {
              problems.append("\(name): wrong expanded secret key")
            } else {
              let fromSecretKey = try perform("mldsaPublicKey", ["parameterSet": params["parameterSet"]!, "secretKey": secretKey!]) as? String
              if fromSecretKey != (result as? String) {
                problems.append("\(name): the public key of the expanded secret key is another key")
              }
            }
          }
#endif
        } else {
          if !failed {
            problems.append("\(name): expected a refusal, got a result")
          } else if code == CryptoPrimitives.operationFailed || code == CryptoPrimitives.notSupported {
            problems.append("\(name): refused with \(code!)")
          } else if let wanted = entry["e"] as? String, code != wanted {
            problems.append("\(name): expected \(wanted), got \(outcomes[name]!)")
          }
        }
      }
    }
    let out = outcomesDirectory().appendingPathComponent("ios-mldsa.txt")
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    try outcomes.keys.sorted().map { "\($0)\t\(outcomes[$0]!)\n" }.joined().write(to: out, atomically: true, encoding: .utf8)

    // the exact numbers of cases of the file (build-mldsa-vectors.js has the same numbers): a file that lost
    // or got cases must fail here
    let summary = counts.keys.sorted().map { "\($0)=\(counts[$0]!)" }.joined(separator: ", ")
    print("MLDSA-VECTORS ios: \(summary); hedged: \(hedgedVerified) verified, \(hedgedWithRandom) also with the random bytes of the case; expanded secret keys: \(secretKeys); problems: \(problems.count)")
    let expected: [String: Int] = [
      "all": 491, "context": 131, "externalMu": 144, "preHash": 66, "secretKey": 90,
      "mldsaPublicKey 44": 25, "mldsaPublicKey 65": 25, "mldsaPublicKey 87": 25,
      "mldsaSign 44": 90, "mldsaSign 65": 90, "mldsaSign 87": 90,
      "mldsaVerify 44": 48, "mldsaVerify 65": 48, "mldsaVerify 87": 50,
    ]
    XCTAssertEqual(counts, expected)
    XCTAssertEqual(hedgedVerified, 102)
#if DEBUG
    XCTAssertEqual(hedgedWithRandom, 102)
    XCTAssertEqual(secretKeys, 75)
#else
    // a build without the test functions: nothing of them ran
    XCTAssertEqual(hedgedWithRandom, 0)
    XCTAssertEqual(secretKeys, 0)
#endif
    XCTAssertEqual(problems.count, 0, "\(problems.count) problems: \(problems.prefix(10))")
  }

  func testMldsaRoundTripsOptionsAndEncodings() throws {
    let message = "00112233445566778899aabbccddeeff"
    let digest32 = try perform("digest", ["hash": "sha256", "data": message]) as! String
    let digest64 = try perform("digest", ["hash": "sha512", "data": message]) as! String
    let b64 = { (hex: String) in try Crypto.HexToData(hexString: hex).base64EncodedString() }
    for (set, publicBytes, secretBytes, signatureBytes) in CryptoPrimitivesTest.mldsaSets {
      let (seed, secretKey, expectedPublicKey) = try mldsaKeyPair(set)
      let publicKey = try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed]) as! String
      XCTAssertEqual(publicKey, expectedPublicKey)
      XCTAssertEqual(publicKey.count, publicBytes * 2, "\(set)")
      XCTAssertEqual(secretKey.count, secretBytes * 2, "\(set)")
      XCTAssertEqual(try perform("mldsaPublicKey", ["parameterSet": set, "secretKey": secretKey]) as? String, publicKey)
#if DEBUG
      XCTAssertEqual(Mldsa.secretKeyForTests(parameterSet: UInt32(set), seed: try Crypto.HexToData(hexString: seed)), secretKey)
#endif

      let options: [[String: Any]] = [
        [:], ["context": "a1b2"], ["context": String(repeating: "5a", count: 255)],
        ["preHash": "sha512", "data": digest64], ["preHash": "sha256", "data": digest32, "context": "00"],
        ["preHash": "shake256", "data": digest64], ["externalMu": true, "data": digest64],
      ]
      for option in options {
        let base: [String: Any] = ["parameterSet": set, "data": message].merging(option) { $1 }
        // deterministic: the same signature for the seed and the expanded key, two times
        let first = try perform("mldsaSign", base.merging(["seed": seed, "deterministic": true]) { $1 }) as! String
        XCTAssertEqual(first.count, signatureBytes * 2)
        XCTAssertEqual(try perform("mldsaSign", base.merging(["seed": seed, "deterministic": true]) { $1 }) as? String, first)
        XCTAssertEqual(try perform("mldsaSign", base.merging(["secretKey": secretKey, "deterministic": true]) { $1 }) as? String, first)
        // hedged (the default): another signature each time
        let hedged = try perform("mldsaSign", base.merging(["seed": seed]) { $1 }) as! String
        XCTAssertNotEqual(hedged, first)
        XCTAssertNotEqual(try perform("mldsaSign", base.merging(["seed": seed]) { $1 }) as? String, hedged)
        for signature in [first, hedged] {
          let check = base.merging(["publicKey": publicKey, "signature": signature]) { $1 }
          XCTAssertEqual(try perform("mldsaVerify", check) as? Bool, true, "\(set) \(option.keys)")
          // changed data, changed signature, a signature of another length, another option: false
          let data = check["data"] as! String
          XCTAssertEqual(try perform("mldsaVerify", check.merging(["data": String(data.dropLast(2)) + (data.hasSuffix("00") ? "01" : "00")]) { $1 }) as? Bool, false)
          XCTAssertEqual(try perform("mldsaVerify", check.merging(["signature": (signature.hasPrefix("0") ? "1" : "0") + signature.dropFirst()]) { $1 }) as? Bool, false)
          XCTAssertEqual(try perform("mldsaVerify", check.merging(["signature": String(signature.dropLast(2))]) { $1 }) as? Bool, false)
          XCTAssertEqual(try perform("mldsaVerify", check.merging(["signature": ""]) { $1 }) as? Bool, false)
          if option["externalMu"] == nil {
            XCTAssertEqual(try perform("mldsaVerify", check.merging(["context": "ff"]) { $1 }) as? Bool, false)
          }
        }
        // a signature of one mode is not a signature of another mode
        if option.isEmpty {
          let other: [String: Any] = ["parameterSet": set, "publicKey": publicKey, "signature": first, "data": digest32, "preHash": "sha256"]
          XCTAssertEqual(try perform("mldsaVerify", other) as? Bool, false)
        }
      }
      // base64 gives the same bytes
      let hexSignature = try perform("mldsaSign", ["parameterSet": set, "seed": seed, "data": message, "deterministic": true]) as! String
      let base64Signature = try perform("mldsaSign", ["parameterSet": set, "encoding": "base64", "seed": try b64(seed), "data": try b64(message), "deterministic": true]) as! String
      XCTAssertEqual(base64Signature, try b64(hexSignature))
      XCTAssertEqual(try perform("mldsaSign", ["parameterSet": set, "encoding": "base64", "secretKey": try b64(secretKey), "data": try b64(message), "deterministic": true]) as? String, base64Signature)
      XCTAssertEqual(try perform("mldsaVerify", ["parameterSet": set, "encoding": "base64", "publicKey": try b64(publicKey), "data": try b64(message), "signature": base64Signature]) as? Bool, true)
      // upper case hex
      XCTAssertEqual(try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed.uppercased()]) as? String, publicKey)
      // an empty message and the largest context
      let empty = try perform("mldsaSign", ["parameterSet": set, "seed": seed, "data": ""]) as! String
      XCTAssertEqual(try perform("mldsaVerify", ["parameterSet": set, "publicKey": publicKey, "data": "", "signature": empty]) as? Bool, true)
    }
  }

  func testMldsaRefusals() throws {
    let input = "INVALID_INPUT"
    let (seed, secretKey, publicKey) = try mldsaKeyPair(44)
    let data = "00ff"
    let signature = try perform("mldsaSign", ["parameterSet": 44, "seed": seed, "data": data]) as! String
    let sign: [String: Any] = ["parameterSet": 44, "seed": seed, "data": data]
    let verify: [String: Any] = ["parameterSet": 44, "publicKey": publicKey, "data": data, "signature": signature]

    // the parameter set
    for set in [0, 43, 45, 64, 128, 1000, 1001, -44, 44.5] as [Any] {
      XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": set, "seed": seed]), input, "\(set)")
      XCTAssertEqual(failure("mldsaSign", sign.merging(["parameterSet": set]) { $1 }), input, "\(set)")
      XCTAssertEqual(failure("mldsaVerify", verify.merging(["parameterSet": set]) { $1 }), input, "\(set)")
    }
    for set in ["44", "mldsa44", true, NSNull()] as [Any] {
      // null: refused as a null value
      XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": set, "seed": seed]), input, "\(set)")
    }
    XCTAssertEqual(failure("mldsaPublicKey", ["seed": seed]), input)

    // the key: one of seed and secretKey, with the exact length
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44]), input)
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "seed": seed, "secretKey": secretKey]), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["secretKey": secretKey]) { $1 }), input)
    for bad in ["", "11", String(repeating: "11", count: 31), String(repeating: "11", count: 33), String(repeating: "11", count: 64),
                String(repeating: "zz", count: 32), String(repeating: "1", count: 63), secretKey] {
      XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "seed": bad]), input, "\(bad.count)")
      XCTAssertEqual(failure("mldsaSign", sign.merging(["seed": bad]) { $1 }), input, "\(bad.count)")
    }
    for bad in ["", seed, String(secretKey.dropLast(2)), secretKey + "00", String(repeating: "zz", count: 2560)] {
      XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "secretKey": bad]), input, "\(bad.count)")
    }
    // the expanded key of another set has another length
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 65, "secretKey": secretKey]), input)
    // an expanded key of the correct length that is not a key: INVALID_KEY
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "secretKey": String(repeating: "ff", count: 2560)]), "INVALID_KEY")
    XCTAssertEqual(failure("mldsaSign", ["parameterSet": 44, "data": data, "secretKey": String(repeating: "ff", count: 2560)]), "INVALID_KEY")
    // a changed byte of tr (bytes 64 to 128 of the expanded key): INVALID_KEY
    let chars = Array(secretKey)
    let changed = String(chars[0..<200]) + (chars[200] == "0" ? "1" : "0") + String(chars[201...])
    XCTAssertEqual(failure("mldsaSign", ["parameterSet": 44, "data": data, "secretKey": changed]), "INVALID_KEY")
    // base64 of a wrong form
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "encoding": "base64", "seed": String(repeating: "A", count: 43) + "*"]), input)
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "encoding": "base64", "seed": String(repeating: "A", count: 42) + "=="]), input)
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "encoding": "base64", "seed": "=" + String(repeating: "A", count: 43)]), input)
    XCTAssertNoThrow(try perform("mldsaPublicKey", ["parameterSet": 44, "encoding": "base64", "seed": String(repeating: "A", count: 43) + "="]))

    // the context: at most 255 bytes
    XCTAssertEqual(failure("mldsaSign", sign.merging(["context": String(repeating: "5a", count: 256)]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["context": String(repeating: "5a", count: 256)]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["context": String(repeating: "5a", count: 8 * 1024 * 1024)]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["context": 5]) { $1 }), input)
    // the message: at most 8 MiB
    let large = String(repeating: "5a", count: 8 * 1024 * 1024)
    XCTAssertNoThrow(try perform("mldsaSign", sign.merging(["data": large]) { $1 }))
    XCTAssertEqual(failure("mldsaSign", sign.merging(["data": large + "5a"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["data": large + "5a"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", ["parameterSet": 44, "seed": seed]), input)
    // pre-hash: a known name, and a digest of the length of the hash
    for name in ["sha1", "none", "SHA256", "sha3", ""] {
      XCTAssertEqual(failure("mldsaSign", sign.merging(["preHash": name, "data": seed]) { $1 }), input, name)
    }
    XCTAssertEqual(failure("mldsaSign", sign.merging(["preHash": 2, "data": seed]) { $1 }), input)
    let lengths = ["sha224": 28, "sha256": 32, "sha384": 48, "sha512": 64, "sha512-224": 28, "sha512-256": 32,
                   "sha3-224": 28, "sha3-256": 32, "sha3-384": 48, "sha3-512": 64, "shake128": 32, "shake256": 64]
    let capabilities = (CryptoPrimitives.capabilities() as! [String: Any])["mldsa"] as! [String: Any]
    XCTAssertEqual(Set(capabilities["preHash"] as! [String]), Set(lengths.keys))
    for (name, length) in lengths {
      let digest = String(repeating: "ab", count: length)
      let made = try perform("mldsaSign", sign.merging(["preHash": name, "data": digest]) { $1 }) as! String
      XCTAssertEqual(try perform("mldsaVerify", verify.merging(["preHash": name, "data": digest, "signature": made]) { $1 }) as? Bool, true, name)
      for wrong in [length - 1, length + 1, 0] {
        XCTAssertEqual(failure("mldsaSign", sign.merging(["preHash": name, "data": String(repeating: "ab", count: wrong)]) { $1 }), input, name)
        XCTAssertEqual(failure("mldsaVerify", verify.merging(["preHash": name, "data": String(repeating: "ab", count: wrong)]) { $1 }), input, name)
      }
    }
    // external mu: 64 bytes, no pre-hash, no context
    let mu = String(repeating: "cd", count: 64)
    XCTAssertNoThrow(try perform("mldsaSign", sign.merging(["externalMu": true, "data": mu, "context": ""]) { $1 }))
    XCTAssertEqual(failure("mldsaSign", sign.merging(["externalMu": true, "data": String(mu.dropLast(2))]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["externalMu": true, "data": mu, "context": "00"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["externalMu": true, "data": mu, "preHash": "sha512"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["externalMu": true, "data": mu, "context": "00"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["externalMu": "yes", "data": mu]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["deterministic": 1]) { $1 }), input)

    // verify: the public key has the exact length; a signature above 8 MiB is refused
    for bad in ["", String(publicKey.dropLast(2)), publicKey + "00"] {
      XCTAssertEqual(failure("mldsaVerify", verify.merging(["publicKey": bad]) { $1 }), input)
    }
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["parameterSet": 65]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["signature": large + "5a"]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", ["parameterSet": 44, "publicKey": publicKey, "data": data]), input)
    // a public key of the correct length that is random bytes: false, not an error
    XCTAssertEqual(try perform("mldsaVerify", verify.merging(["publicKey": String(repeating: "ff", count: 1312)]) { $1 }) as? Bool, false)

    // A parameter name that this build does not know is refused, never dropped: a wrong spelling or an option
    // of a later version must not give a signature of another form. This also means that no caller can give
    // the random bytes of a hedged signature: there is no name for them.
    for name in ["rnd", "random", "randomness", "salt", "contex", "Context", "externalMU", "prehash", "hash", "algorithm", "privateKey", "message"] {
      XCTAssertEqual(failure("mldsaSign", sign.merging([name: String(repeating: "00", count: 32)]) { $1 }), input, name)
      XCTAssertEqual(failure("mldsaVerify", verify.merging([name: String(repeating: "00", count: 32)]) { $1 }), input, name)
      XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "seed": seed, name: "00"]), input, name)
    }
    // the names of one function are not names of another one
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "seed": seed, "data": data]), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["deterministic": true]) { $1 }), input)
    XCTAssertEqual(failure("mldsaVerify", verify.merging(["seed": seed]) { $1 }), input)
    XCTAssertEqual(failure("mldsaSign", sign.merging(["publicKey": publicKey]) { $1 }), input)
    // null is not "the option is not there": preHash null must not sign the data as a plain message
    for name in ["preHash", "context", "externalMu", "deterministic", "encoding", "data"] {
      XCTAssertEqual(failure("mldsaSign", sign.merging([name: NSNull()]) { $1 }), input, name)
      XCTAssertEqual(failure("mldsaVerify", verify.merging([name: NSNull()]) { $1 }), input, name)
    }
    XCTAssertEqual(failure("mldsaPublicKey", ["parameterSet": 44, "seed": seed, "secretKey": NSNull()]), input)
    // two hedged signatures of the same input are different
    XCTAssertNotEqual(try perform("mldsaSign", sign) as? String, try perform("mldsaSign", sign) as? String)
    // no error text holds the seed
    do {
      _ = try perform("mldsaSign", sign.merging(["context": String(repeating: "5a", count: 256)]) { $1 })
      XCTFail("expected a refusal")
    } catch {
      XCTAssertFalse("\(error) \((error as NSError).userInfo)".contains(seed))
    }
  }

  func testMldsaCapabilitiesAndQueue() throws {
    let capabilities = CryptoPrimitives.capabilities() as! [String: Any]
    let mldsa = try XCTUnwrap(capabilities["mldsa"] as? [String: Any])
    XCTAssertEqual(mldsa["parameterSets"] as? [Int], [44, 65, 87])
    XCTAssertEqual(mldsa["keyForms"] as? [String], ["seed", "secretKey"])
    XCTAssertEqual(mldsa["engine"] as? String, "mldsa-native v2.1.0 (C)")
    XCTAssertEqual(mldsa["version"] as? Int, 1)
    XCTAssertEqual(mldsa["externalMu"] as? Bool, true)
    XCTAssertEqual(mldsa["deterministic"] as? Bool, true)
    XCTAssertEqual(mldsa["hedged"] as? Bool, true)
    XCTAssertEqual((mldsa["preHash"] as? [String])?.count, 12)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["mldsaMaxContextBytes"] as? Int, 255)
    XCTAssertEqual((capabilities["limits"] as? [String: Any])?["mldsaMaxMessageBytes"] as? Int, 8 * 1024 * 1024)
    XCTAssertTrue(JSONSerialization.isValidJSONObject(capabilities))
    // the lists of the functions of #589 are not changed by this engine
    XCTAssertFalse((capabilities["signature"] as! [String]).contains("mldsa44"))
    // the work is for the queue of the long operations, not for the method queue of the module
    for operation in ["mldsaPublicKey", "mldsaSign", "mldsaVerify"] {
      XCTAssertTrue(CryptoPrimitives.isHeavy(operation), operation)
    }
    // the React Native module has the three methods
    let module: AnyClass = try XCTUnwrap(NSClassFromString("CryptoModule"))
    for selector in ["mldsaPublicKey:resolver:rejecter:", "mldsaSign:resolver:rejecter:", "mldsaVerify:resolver:rejecter:"] {
      XCTAssertTrue(module.instancesRespond(to: NSSelectorFromString(selector)), selector)
    }
  }

  /// The engine on a thread of the size that a dispatch queue gives (512 KiB of stack): the largest set, with
  /// the stack scrub of the engine.
  func testMldsaOnASmallStack() throws {
    let seed = String(repeating: "22", count: 32)
    var signature: String?
    var verified: Bool?
    let thread = Thread {
      signature = try? CryptoPrimitives.perform("mldsaSign", params: ["parameterSet": 87, "seed": seed, "data": "00"] as NSDictionary) as? String
      if let signature = signature, let publicKey = try? CryptoPrimitives.perform("mldsaPublicKey", params: ["parameterSet": 87, "seed": seed] as NSDictionary) as? String {
        verified = (try? CryptoPrimitives.perform("mldsaVerify", params: ["parameterSet": 87, "publicKey": publicKey, "data": "00", "signature": signature] as NSDictionary)) as? Bool
      }
    }
    thread.stackSize = 512 * 1024
    let done = expectation(description: "thread")
    let observer = NotificationCenter.default.addObserver(forName: .NSThreadWillExit, object: thread, queue: nil) { _ in done.fulfill() }
    thread.start()
    wait(for: [done], timeout: 30)
    NotificationCenter.default.removeObserver(observer)
    XCTAssertEqual(signature?.count, 4627 * 2)
    XCTAssertEqual(verified, true)
  }

  /// The global symbols of the engine: the functions of Mldsa.h, and none of the vendored library.
  func testMldsaSymbols() {
    let all = UnsafeMutableRawPointer(bitPattern: -2)  // RTLD_DEFAULT
    XCTAssertNotNil(dlsym(all, "XamanMldsaSign"))
    XCTAssertNotNil(dlsym(all, "XamanMldsaVerify"))
    XCTAssertNotNil(dlsym(all, "XamanMldsaPublicKey"))
    XCTAssertNotNil(dlsym(all, "XamanMldsaPlatformRandom"))
    let testFunctions = ["XamanMldsaSignWithRandomForTests", "XamanMldsaKeyPairForTests", "XamanMldsaStackScrubBytesForTests", "XamanMldsaStackDepthForTests"]
#if DEBUG
    // a DEBUG build has the test functions
    for name in testFunctions { XCTAssertNotNil(dlsym(all, name), name) }
#else
    // a build without DEBUG (the Release configuration) has none of them
    for name in testFunctions { XCTAssertNil(dlsym(all, name), name) }
#endif
    // every function of the library is static: these names are the ones that a build without `static` has
    var names: [String] = []
    for set in ["44", "65", "87"] {
      for function in ["keypair_internal", "signature_internal", "verify_internal", "verify", "pk_from_sk", "signature_pre_hash_internal",
                       "verify_pre_hash_internal", "verify_extmu", "prepare_domain_separation_prefix"] {
        names.append("xaman_mldsa\(set)_\(function)")
        names.append("PQCP_MLDSA_NATIVE_MLDSA\(set)_\(function)")
      }
    }
    names += ["xaman_mldsa_keccakf1600_permute", "xaman_mldsa_shake256", "xaman_mldsa_ntt", "xaman_mldsa_zeroize", "randombytes"]
    for name in names {
      guard let address = dlsym(all, name) else { continue }
      var info = Dl_info()
      XCTAssertNotEqual(dladdr(address, &info), 0, name)
      let image = info.dli_fname.map { String(cString: $0) } ?? "?"
      XCTAssertFalse(image.hasSuffix("/Xaman") || image.contains("Xaman.debug.dylib"), "\(name) is a global symbol of the app binary (\(image))")
    }
  }

  /// The engine against CryptoKit, on iOS 26 and later: the module has two implementations of ML-DSA-65 and
  /// ML-DSA-87 (`sign` / `verify` with mldsa65 / mldsa87 = CryptoKit; `mldsaSign` / `mldsaVerify` = the
  /// engine). The same seed gives the same public key, and each one accepts the signatures of the other one,
  /// with and without a context.
  func testMldsaEngineAgainstCryptoKit() throws {
    guard CryptoPrimitives.hasPostQuantum else {
      print("MLDSA-CRYPTOKIT ios: not run, CryptoKit has no ML-DSA before iOS 26")
      return
    }
    var checks = 0
    for (algorithm, set) in [("mldsa65", 65), ("mldsa87", 87)] {
      for round in 0..<3 {
        let seed = round == 0 ? try mldsaKeyPair(set).seed
          : (try perform("generateKeyPair", ["algorithm": "x25519"]) as! [String: String])["privateKey"]!
        let publicKey = try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed]) as! String
        XCTAssertEqual(try perform("getPublicKey", ["algorithm": algorithm, "privateKey": seed]) as? String, publicKey, algorithm)
        for context in ["", "c0ffee", String(repeating: "5a", count: 255)] {
          let data = "0a0b0c" + String(format: "%02x", round)
          var engine: [String: Any] = ["parameterSet": set, "data": data]
          var system: [String: Any] = ["algorithm": algorithm, "data": data]
          if !context.isEmpty {
            engine["context"] = context
            system["context"] = context
          }
          // CryptoKit signs, the engine verifies
          let fromSystem = try perform("sign", system.merging(["privateKey": seed]) { $1 }) as! String
          XCTAssertEqual(try perform("mldsaVerify", engine.merging(["publicKey": publicKey, "signature": fromSystem]) { $1 }) as? Bool, true, "\(algorithm) \(context.count)")
          // the engine signs (hedged and deterministic), CryptoKit verifies
          for deterministic in [false, true] {
            let fromEngine = try perform("mldsaSign", engine.merging(["seed": seed, "deterministic": deterministic]) { $1 }) as! String
            XCTAssertEqual(try perform("verify", system.merging(["publicKey": publicKey, "signature": fromEngine]) { $1 }) as? Bool, true, "\(algorithm) \(context.count)")
            // and not with another context
            XCTAssertEqual(try perform("verify", system.merging(["publicKey": publicKey, "signature": fromEngine, "context": "ff"]) { $1 }) as? Bool, false)
            checks += 1
          }
          XCTAssertEqual(try perform("mldsaVerify", engine.merging(["publicKey": publicKey, "signature": fromSystem, "context": "ff"]) { $1 }) as? Bool, false)
          checks += 1
        }
      }
    }
    print("MLDSA-CRYPTOKIT ios: \(checks) signatures of one implementation accepted by the other one (ML-DSA-65 and 87, 3 seeds, 3 contexts)")
    XCTAssertEqual(checks, 54)
  }

#if DEBUG
  /// The stack of the engine in this build: one signature with a seed (the deepest operation) on a thread with
  /// a painted stack, through the test function of the engine. The scrub of the engine must cover it with a
  /// margin of 16 KiB or more. (The engine file has the per-file flag -O2 in every configuration.)
  func testMldsaStackDepthAndScrub() {
    var lines: [String] = []
    for (set, _, _, _) in CryptoPrimitivesTest.mldsaSets {
      let (depth, scrub) = Mldsa.stackForTests(parameterSet: UInt32(set))
      lines.append("ML-DSA-\(set): \(depth) bytes, margin \(scrub - depth)")
      XCTAssertGreaterThan(depth, 20_000, "\(set)")
      XCTAssertEqual(scrub, 192 * 1024)
      XCTAssertGreaterThanOrEqual(scrub - depth, 16 * 1024, "\(set)")
    }
    print("MLDSA-STACK ios: " + lines.joined(separator: "; ") + "; scrub 196608 bytes")
  }
#endif

  /// Signatures of new seeds for every set and mode, for the other platform (artifacts-mldsa-ios.json next to
  /// the outcome file), and the check of the file of Android when a run of the Android tests left it
  /// (android/app/build/crypto-outcomes/artifacts-mldsa-android.json, or $XAMAN_CRYPTO_PEER_MLDSA_ARTIFACTS).
  func testMldsaArtifactsOfTheOtherPlatform() throws {
    var artifacts: [[String: Any]] = []
    let digest = try perform("digest", ["hash": "sha512", "data": "0a0b0c"]) as! String
    for (set, _, _, _) in CryptoPrimitivesTest.mldsaSets {
      let seed = (try perform("generateKeyPair", ["algorithm": "x25519"]) as! [String: String])["privateKey"]!
      let publicKey = try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed]) as! String
      let options: [[String: Any]] = [
        ["data": "0a0b0c"], ["data": "0a0b0c", "context": "c0ffee"], ["data": digest, "preHash": "sha512", "context": "01"],
        ["data": digest, "externalMu": true], ["data": "", "deterministic": true],
      ]
      for option in options {
        let params: [String: Any] = ["parameterSet": set].merging(option) { $1 }
        let signature = try perform("mldsaSign", params.merging(["seed": seed]) { $1 }) as! String
        var check = params.merging(["publicKey": publicKey, "signature": signature]) { $1 }
        check["deterministic"] = nil
        artifacts.append(["op": "mldsaVerify", "params": check, "result": true])
      }
      // the same seed gives the same public key and the same deterministic signature on every platform
      let fixed = String(repeating: String(format: "%02x", set), count: 32)
      artifacts.append(["op": "mldsaPublicKey", "params": ["parameterSet": set, "seed": fixed],
                        "result": try perform("mldsaPublicKey", ["parameterSet": set, "seed": fixed])])
      let fixedParams: [String: Any] = ["parameterSet": set, "seed": fixed, "data": "0a0b0c", "context": "c0ffee", "deterministic": true]
      artifacts.append(["op": "mldsaSign", "params": fixedParams, "result": try perform("mldsaSign", fixedParams)])
    }
    let directory = outcomesDirectory()
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try JSONSerialization.data(withJSONObject: artifacts, options: [.sortedKeys])
      .write(to: directory.appendingPathComponent("artifacts-mldsa-ios.json"))

    let peerPath = ProcessInfo.processInfo.environment["XAMAN_CRYPTO_PEER_MLDSA_ARTIFACTS"] ?? ""
    let peer = peerPath.isEmpty
      ? CryptoPrimitivesTest.repoRoot.appendingPathComponent("android/app/build/crypto-outcomes/artifacts-mldsa-android.json")
      : URL(fileURLWithPath: peerPath)
    guard let data = try? Data(contentsOf: peer) else {
      print("MLDSA-PEER-CHECK ios: no file of the other platform at \(peer.path)")
      return
    }
    var checked = 0
    for artifact in try JSONSerialization.jsonObject(with: data) as! [[String: Any]] {
      let result = try perform(artifact["op"] as! String, artifact["params"] as! [String: Any])
      XCTAssertEqual(canonical(result), canonical(artifact["result"]!), "\(artifact["op"]!)")
      checked += 1
    }
    XCTAssertGreaterThanOrEqual(checked, 21)
    let summary = "MLDSA-PEER-CHECK ios: \(checked) artifacts of the other platform accepted"
    print(summary)
    try summary.write(to: directory.appendingPathComponent("peer-check-mldsa-ios.txt"), atomically: true, encoding: .utf8)
  }

  func testMldsaTimes() throws {
    let seed = String(repeating: "33", count: 32)
    var lines: [String] = []
    for (set, _, _, _) in CryptoPrimitivesTest.mldsaSets {
      let publicKey = try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed]) as! String
      let signature = try perform("mldsaSign", ["parameterSet": set, "seed": seed, "data": "00"]) as! String
      func median(_ work: (Int) throws -> Void) rethrows -> Double {
        var times: [Double] = []
        for run in 0..<50 {
          let start = CFAbsoluteTimeGetCurrent()
          try work(run)
          times.append((CFAbsoluteTimeGetCurrent() - start) * 1000)
        }
        return times.sorted()[25]
      }
      let key = try median { _ in _ = try perform("mldsaPublicKey", ["parameterSet": set, "seed": seed]) }
      let sign = try median { run in _ = try perform("mldsaSign", ["parameterSet": set, "seed": seed, "data": String(format: "%04x", run)]) }
      let verify = try median { _ in _ = try perform("mldsaVerify", ["parameterSet": set, "publicKey": publicKey, "data": "00", "signature": signature]) }
      lines.append(String(format: "ML-DSA-%d: public key %.2f ms, sign %.2f ms, verify %.2f ms", set, key, sign, verify))
    }
    print("MLDSA-TIMES ios (median of 50, through CryptoPrimitives.perform): " + lines.joined(separator: "; "))
  }
}
