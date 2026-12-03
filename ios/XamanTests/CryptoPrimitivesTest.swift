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
