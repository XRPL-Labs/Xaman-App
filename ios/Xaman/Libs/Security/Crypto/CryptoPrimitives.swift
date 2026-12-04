//
//  CryptoPrimitives.swift
//  Xaman
//
//  Crypto primitives for JS (docs/crypto-module.md).
//
//  One entry point: CryptoPrimitives.perform(operation, params). The parameters and results are the ones of the
//  JS API; binary values are hex (default) or base64 strings. The same operations, limits and error values
//  exist on Android (android/app/src/main/java/libs/security/crypto/CryptoPrimitives.java).
//
//  CryptoKit, CommonCrypto and Security do the work; secp256k1 uses the libsecp256k1 copy of the Tangem SDK pod
//  (Secp256k1.m); scrypt and Argon2id use the reference implementations in vendor/ (Kdf.c); UOV and SHAKE use the
//  engine in Uov.c (vendor/pqov); the ML-DSA engine for all OS versions is Mldsa.c (vendor/mldsa-native).
//  Nothing here writes a log line, and no error text holds a parameter value.
//  The vault cipher code (Crypto.swift, Vault/Cipher) is not used and not changed by this file.
//

import Foundation
import CryptoKit
import CommonCrypto
import Security

@objc(CryptoPrimitives)
final class CryptoPrimitives: NSObject {
  /* Error values (the same on Android) */
  static let invalidInput = "INVALID_INPUT"
  static let invalidKey = "INVALID_KEY"
  static let notSupported = "NOT_SUPPORTED"
  static let decryptFailed = "DECRYPT_FAILED"
  static let operationFailed = "OPERATION_FAILED"

  /* Limits (the same on Android) */
  static let maxDataBytes = 8 * 1024 * 1024
  static let gcmIvMin = 12
  static let gcmIvMax = 64
  static let gcmTagBytes = 16
  static let kdfMaxOutput = 1024
  // random bytes for one call: the limit of crypto.getRandomValues (WebCrypto)
  static let randomMaxBytes = 65536
  // The salt (pbkdf2, scrypt) or the info (hkdf) is hashed again for each block of output. The bytes of it
  // that one call hashes in total: output blocks x length of the salt / info. 64 MiB.
  static let kdfMaxHashedBytes = 64 * 1024 * 1024
  static let pbkdf2MaxIterations = 10_000_000
  // the total work of one call: iterations x output blocks (a block = one hash length of output)
  static let pbkdf2MaxWork = 10_000_000
  // the three buffers of scrypt together: 128 x r x N + 128 x r x p + 256 x r bytes. 65 MiB, so that
  // N = 65536 with r = 8 (64 MiB for the largest buffer) is inside the limit.
  static let scryptMaxMemory = 65 * 1024 * 1024
  // BouncyCastle (Android) fails for r above 512; no parameter set in use has r above 32
  static let scryptMaxR = 64
  static let scryptMaxP = 16
  // the total work of one call: N x r x p
  static let scryptMaxWork = 4_194_304
  static let argon2MaxMemoryKiB = 64 * 1024
  static let argon2MaxIterations = 64
  static let argon2MaxParallelism = 16
  // the total work of one call: iterations x memoryKiB
  static let argon2MaxWork = 1_048_576
  // UOV and SHAKE: the limits of the C engine (Uov.h)
  static let uovMinM = Int(XAMAN_UOV_MIN_M)
  static let uovMinV = Int(XAMAN_UOV_MIN_V)
  static let uovGf16MaxM = Int(XAMAN_UOV_GF16_MAX_M)
  static let uovGf16MaxV = Int(XAMAN_UOV_GF16_MAX_V)
  static let uovGf256MaxM = Int(XAMAN_UOV_GF256_MAX_M)
  static let uovGf256MaxV = Int(XAMAN_UOV_GF256_MAX_V)
  static let uovMaxSaltBytes = Int(XAMAN_UOV_MAX_SALT_BYTES)
  static let uovMinSecretSeedBytes = Int(XAMAN_UOV_MIN_SECRET_SEED_BYTES)
  static let uovMaxSecretSeedBytes = Int(XAMAN_UOV_MAX_SECRET_SEED_BYTES)
  static let uovPublicSeedBytes = Int(XAMAN_UOV_PUBLIC_SEED_BYTES)
  static let uovMaxMemoryBytes = Int(XAMAN_UOV_MAX_MEMORY_BYTES)
  static let uovMaxSignAttempts = Int(XAMAN_UOV_MAX_SIGN_ATTEMPTS)
  static let xofMaxOutputBytes = Int(XAMAN_XOF_MAX_OUTPUT_BYTES)

  @objc static let errorDomain = "XamanCrypto"

  /// A failure with a stable value for JS and the facts of the native error, when there is one.
  struct Failure: Error {
    let code: String
    let message: String
    var nativeDomain: String?
    var nativeCode: Int?
    var osStatus: Int32?
    var nativeMessage: String?

    init(_ code: String, _ message: String, native: Error? = nil, osStatus: Int32? = nil) {
      self.code = code
      self.message = message
      self.osStatus = osStatus
      if let native = native {
        let error = native as NSError
        nativeDomain = error.domain
        nativeCode = error.code
        nativeMessage = CryptoPrimitives.scrub(String(describing: native))
        if case CryptoKitError.underlyingCoreCryptoError(let status) = native {
          self.osStatus = status
        }
      }
    }

    /// The NSError that the module gives to React Native: userInfo is documented in docs/crypto-module.md.
    func nsError(operation: String) -> NSError {
      var info: [String: Any] = [
        NSLocalizedDescriptionKey: message,
        "code": code,
        "operation": operation,
        "platform": "ios",
      ]
      if let nativeDomain = nativeDomain { info["nativeDomain"] = nativeDomain }
      if let nativeCode = nativeCode { info["nativeCode"] = nativeCode }
      if let osStatus = osStatus { info["osStatus"] = Int(osStatus) }
      if let nativeMessage = nativeMessage { info["nativeMessage"] = nativeMessage }
      return NSError(domain: CryptoPrimitives.errorDomain, code: 1, userInfo: info)
    }
  }

  /// Takes binary values out of a native error text: such a text must never carry key material. Covered:
  /// hex in groups with a space or colon between them (the description of NSData, a hex dump), a list of
  /// decimal byte values, a hex run of 16 or more characters, a base64 / base64url run of 40 or more.
  @objc static func scrub(_ text: String?) -> String? {
    guard let text = text else { return nil }
    var clean = text.replacingOccurrences(of: "(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{2,}(?:[ :][0-9a-fA-F]{2,}){3,}(?![0-9A-Za-z])", with: "[hex]",
                                          options: .regularExpression)
    clean = clean.replacingOccurrences(of: "(?:-?\\d{1,3}\\s*,\\s*){7,}-?\\d{1,3}", with: "[bytes]", options: .regularExpression)
    clean = clean.replacingOccurrences(of: "(?:0x)?[0-9a-fA-F]{16,}", with: "[hex]", options: .regularExpression)
    clean = clean.replacingOccurrences(of: "[A-Za-z0-9+/=_-]{40,}", with: "[data]", options: .regularExpression)
    return clean.count > 300 ? String(clean.prefix(300)) : clean
  }

  /* Capabilities ==================================================================== */

  static var hasPostQuantum: Bool {
    if #available(iOS 26.0, *) { return true }
    return false
  }

  /// What this device and OS version can do. ML-KEM and ML-DSA: CryptoKit of iOS 26 and later.
  @objc static func capabilities() -> NSDictionary {
    let os = ProcessInfo.processInfo.operatingSystemVersion
    var keyPair = ["x25519", "ed25519", "p256", "secp256k1"]
    var signature = ["ed25519", "p256", "secp256k1"]
    var kem: [String] = []
    if hasPostQuantum {
      keyPair += ["mlkem768", "mlkem1024", "mldsa65", "mldsa87"]
      signature += ["mldsa65", "mldsa87"]
      kem = ["mlkem768", "mlkem1024"]
    }
    let result: [String: Any] = [
      "version": 1,
      "platform": "ios",
      "osVersion": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
      "encodings": ["hex", "base64"],
      "digest": ["sha256", "sha512"],
      "hmac": ["sha256", "sha512"],
      "aes": ["gcm", "cbc"],
      "pbkdf2": ["sha256", "sha512"],
      "hkdf": ["sha256", "sha512"],
      "scrypt": true,
      "argon2id": true,
      "random": true,
      "keyPair": keyPair,
      "signature": signature,
      "keyAgreement": ["x25519", "p256", "secp256k1"],
      "kem": kem,
      "xof": ["shake128", "shake256"],
      // UOV signatures with run-time parameters (docs/crypto-module.md, "UOV")
      "uov": [
        "fields": [16, 256],
        "hash": ["shake128", "shake256"],
        "expander": ["aes128ctr", "aes128ctr-4r"],
        "keyForms": ["classic", "compressed"],
      ] as [String: Any],
      // a signature of these algorithms is the same for the same key and data (RFC 6979);
      // Ed25519, P-256 and ML-DSA signatures of CryptoKit / Security are randomized
      "deterministicSignature": ["secp256k1"],
      // the ML-DSA engine (mldsaPublicKey, mldsaSign, mldsaVerify): the same on every OS version
      "mldsa": Mldsa.capabilities,
      "limits": [
        "maxDataBytes": maxDataBytes,
        "gcmIvMinBytes": gcmIvMin,
        "gcmIvMaxBytes": gcmIvMax,
        "kdfMaxOutputBytes": kdfMaxOutput,
        "randomMaxBytes": randomMaxBytes,
        "kdfMaxHashedBytes": kdfMaxHashedBytes,
        "pbkdf2MaxIterations": pbkdf2MaxIterations,
        "pbkdf2MaxWork": pbkdf2MaxWork,
        "scryptMaxMemoryBytes": scryptMaxMemory,
        "scryptMaxR": scryptMaxR,
        "scryptMaxP": scryptMaxP,
        "scryptMaxWork": scryptMaxWork,
        "argon2MaxMemoryKiB": argon2MaxMemoryKiB,
        "argon2MaxIterations": argon2MaxIterations,
        "argon2MaxParallelism": argon2MaxParallelism,
        "argon2MaxWork": argon2MaxWork,
        "xofMaxOutputBytes": xofMaxOutputBytes,
        "uovMinM": uovMinM,
        "uovMinV": uovMinV,
        "uovGf16MaxM": uovGf16MaxM,
        "uovGf16MaxV": uovGf16MaxV,
        "uovGf256MaxM": uovGf256MaxM,
        "uovGf256MaxV": uovGf256MaxV,
        "uovMaxSaltBytes": uovMaxSaltBytes,
        "uovMinSecretSeedBytes": uovMinSecretSeedBytes,
        "uovMaxSecretSeedBytes": uovMaxSecretSeedBytes,
        "uovPublicSeedBytes": uovPublicSeedBytes,
        "uovMaxMemoryBytes": uovMaxMemoryBytes,
        "uovMaxSignAttempts": uovMaxSignAttempts,
        "mldsaMaxContextBytes": Int(XAMAN_MLDSA_MAX_CONTEXT_BYTES),
        "mldsaMaxMessageBytes": Mldsa.maxMessageBytes,
      ] as [String: Any],
    ]
    return result as NSDictionary
  }

  /// True for the operations that can take long: the module runs them on its own queue.
  @objc static func isHeavy(_ operation: String) -> Bool {
    return operation == "pbkdf2" || operation == "scrypt" || operation == "argon2id"
      || operation == "uovPublicKey" || operation == "uovSign" || operation == "uovVerify"
      || operation == "mldsaPublicKey" || operation == "mldsaSign" || operation == "mldsaVerify"
  }

  /* Entry point ==================================================================== */

  /// Returns an NSString (one binary value), an NSNumber boolean (verify) or an NSDictionary of strings.
  /// A failure is an NSError of the domain XamanCrypto (see Failure.nsError).
  @objc static func perform(_ operation: String, params: NSDictionary?) throws -> NSObject {
    do {
      return box(try run(operation, params))
    } catch let failure as Failure {
      throw failure.nsError(operation: operation)
    } catch {
      throw Failure(operationFailed, "\(operation): failed", native: error).nsError(operation: operation)
    }
  }

  private static func box(_ value: Any) -> NSObject {
    if let text = value as? String { return text as NSString }
    if let flag = value as? Bool { return NSNumber(value: flag) }
    if let map = value as? [String: String] { return map as NSDictionary }
    return NSNull()
  }

  private static func run(_ operation: String, _ params: NSDictionary?) throws -> Any {
    do {
      guard let params = params as? [String: Any] else {
        throw Failure(invalidInput, "params: an object is required")
      }
      let input = try Input(params)
      switch operation {
      case "randomBytes":
        return input.out(try randomBytes(try input.integer("length", 0, randomMaxBytes)))
      case "digest":
        let hash = try input.hash()
        return input.out(digest(hash, try input.bytes("data")))
      case "hmac":
        let hash = try input.hash()
        let key = try input.bytes("key", 1, maxDataBytes)
        return input.out(hmac(hash, key: key, data: try input.bytes("data")))
      case "aesEncrypt":
        return try aesEncrypt(input)
      case "aesDecrypt":
        return try aesDecrypt(input)
      case "pbkdf2":
        return try pbkdf2(input)
      case "hkdf":
        return try hkdf(input)
      case "scrypt":
        return try scrypt(input)
      case "argon2id":
        return try argon2id(input)
      case "generateKeyPair":
        return try generateKeyPair(input)
      case "getPublicKey":
        let algorithm = try input.algorithm()
        let privateKey = try input.bytes("privateKey")
        return input.out(try publicKey(algorithm, privateKey, compressed: try input.flag("compressed", true)))
      case "sign":
        return try sign(input)
      case "verify":
        return try verify(input)
      case "keyAgreement":
        return try keyAgreement(input)
      case "kemEncapsulate":
        return try kemEncapsulate(input)
      case "kemDecapsulate":
        return try kemDecapsulate(input)
      case "xof":
        return try xof(input)
      case "uovPublicKey":
        return try uovPublicKey(input)
      case "uovSign":
        return try uovSign(input)
      case "uovVerify":
        return try uovVerify(input)
      case "mldsaPublicKey":
        return try Mldsa.publicKey(input)
      case "mldsaSign":
        return try Mldsa.sign(input)
      case "mldsaVerify":
        return try Mldsa.verify(input)
      default:
        throw Failure(notSupported, "operation: not supported")
      }
    }
  }

  /* Parameters ==================================================================== */

  struct Input {
    let params: [String: Any]
    let base64: Bool

    init(_ params: [String: Any]) throws {
      self.params = params
      let encoding = params["encoding"]
      if encoding == nil || encoding is NSNull || (encoding as? String) == "hex" {
        base64 = false
      } else if (encoding as? String) == "base64" {
        base64 = true
      } else {
        throw Failure(invalidInput, "encoding: hex or base64")
      }
    }

    func value(_ name: String) -> Any? {
      let value = params[name]
      return value is NSNull ? nil : value
    }

    func has(_ name: String) -> Bool {
      return value(name) != nil
    }

    func text(_ name: String) throws -> String {
      guard let value = value(name) as? String else {
        throw Failure(invalidInput, "\(name): a string is required")
      }
      return value
    }

    func choice(_ name: String, _ fallback: String?, _ allowed: [String]) throws -> String {
      let value = self.value(name)
      if value == nil, let fallback = fallback {
        return fallback
      }
      if let text = value as? String, allowed.contains(text) {
        return text
      }
      throw Failure(invalidInput, "\(name): not a known value")
    }

    func hash() throws -> String {
      return try choice("hash", nil, ["sha256", "sha512"])
    }

    func algorithm() throws -> String {
      return try choice("algorithm", nil,
                        ["x25519", "ed25519", "p256", "secp256k1", "mlkem768", "mlkem1024", "mldsa65", "mldsa87"])
    }

    private func isBoolean(_ value: Any) -> Bool {
      return CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID()
    }

    func flag(_ name: String, _ fallback: Bool) throws -> Bool {
      guard let value = value(name) else { return fallback }
      guard isBoolean(value), let flag = value as? Bool else {
        throw Failure(invalidInput, "\(name): true or false")
      }
      return flag
    }

    func integer(_ name: String, _ min: Int, _ max: Int) throws -> Int {
      guard let value = value(name), !isBoolean(value), let number = value as? NSNumber else {
        throw Failure(invalidInput, "\(name): a number is required")
      }
      let double = number.doubleValue
      guard double == double.rounded(), double >= Double(min), double <= Double(max) else {
        throw Failure(invalidInput, "\(name): a whole number from \(min) to \(max)")
      }
      return Int(double)
    }

    func bytes(_ name: String) throws -> Data {
      return try bytes(name, 0, CryptoPrimitives.maxDataBytes)
    }

    func bytes(_ name: String, _ min: Int, _ max: Int) throws -> Data {
      let value = try decode(name, try text(name))
      guard value.count >= min, value.count <= max else {
        throw Failure(invalidInput, min == max ? "\(name): \(min) bytes are required" : "\(name): \(min) to \(max) bytes")
      }
      return value
    }

    /// A secret value (a seed, the input of xof). As `bytes`, but the decoded bytes are set to zero before a
    /// refusal (a wrong length, a character that is not hex), and the hex decoder writes into the result with
    /// no second buffer. The caller sets the result to zero after use. (The text of the value is a string of
    /// JS and of the bridge: it cannot be set to zero.)
    func secretBytes(_ name: String, _ min: Int, _ max: Int) throws -> Data {
      var value = try decodeSecret(name, try text(name))
      guard value.count >= min, value.count <= max else {
        value.resetBytes(in: 0..<value.count)
        throw Failure(invalidInput, min == max ? "\(name): \(min) bytes are required" : "\(name): \(min) to \(max) bytes")
      }
      return value
    }

    private func decodeSecret(_ name: String, _ value: String) throws -> Data {
      if base64 {
        return try decode(name, value)
      }
      let chars = Array(value.utf8)
      guard chars.count % 2 == 0 else {
        throw Failure(invalidInput, "\(name): not hex")
      }
      var out = Data(count: chars.count / 2)
      let valid: Bool = out.withUnsafeMutableBytes { buffer in
        for index in 0..<buffer.count {
          guard let high = CryptoPrimitives.nibble(chars[2 * index]), let low = CryptoPrimitives.nibble(chars[2 * index + 1]) else {
            return false
          }
          buffer[index] = (high << 4) | low
        }
        return true
      }
      guard valid else {
        out.resetBytes(in: 0..<out.count)
        throw Failure(invalidInput, "\(name): not hex")
      }
      return out
    }

    /// The same as bytes(name, min, max), with the limit checked on the length of the text before the text
    /// is decoded: a value above the limit costs no memory and no time.
    func boundedBytes(_ name: String, _ min: Int, _ max: Int) throws -> Data {
      let value = try text(name)
      guard value.utf8.count <= CryptoPrimitives.encodedLength(max, base64: base64) else {
        throw Failure(invalidInput, min == max ? "\(name): \(min) bytes are required" : "\(name): \(min) to \(max) bytes")
      }
      return try bytes(name, min, max)
    }

    func optionalBoundedBytes(_ name: String, _ max: Int) throws -> Data {
      return has(name) ? try boundedBytes(name, 0, max) : Data()
    }

    /// Refuses a parameter name that this build does not know, and a null value. For the functions whose
    /// options select what is signed: a name of a later JS version (or a wrong spelling) must not be dropped
    /// without a sign, because the call would then sign or verify another form.
    func allow(_ names: Set<String>) throws {
      for (name, value) in params {
        guard names.contains(name) else {
          throw Failure(invalidInput, "params: a parameter name that this version does not know")
        }
        guard !(value is NSNull) else {
          throw Failure(invalidInput, "\(name): null is not a value")
        }
      }
    }

    /// A secret value of exactly `count` bytes, decoded straight into memory that SecretBytes clears: no
    /// Data and no array holds a copy (single values on the way are in registers or on the stack of this
    /// function). The text of the parameter itself is a string of JS and of the bridge, which this code
    /// cannot clear.
    func secret(_ name: String, _ count: Int) throws -> SecretBytes {
      let value = try text(name)
      let failure = Failure(invalidInput, "\(name): \(count) bytes are required")
      guard value.utf8.count == CryptoPrimitives.encodedLength(count, base64: base64) else { throw failure }
      let secret = SecretBytes(count)
      var written = 0
      if base64 {
        // standard base64 with padding, the rule of isBase64
        var group: UInt32 = 0
        var filled = 0
        var padding = 0
        for char in value.utf8 {
          if char == 61 {
            padding += 1
            group <<= 6
          } else {
            guard padding == 0, let six = CryptoPrimitives.sextet(char) else { throw failure }
            group = (group << 6) | UInt32(six)
          }
          filled += 1
          if filled == 4 {
            // the 3 bytes of the group go straight into the secret memory: no array holds them
            guard padding <= 2, written + (3 - padding) <= count else { throw failure }
            for index in 0..<(3 - padding) {
              secret.pointer[written] = UInt8(truncatingIfNeeded: group >> UInt32(16 - 8 * index))
              written += 1
            }
            group = 0
            filled = 0
          }
        }
        guard filled == 0 else { throw failure }
      } else {
        var high: UInt8?
        for char in value.utf8 {
          guard let nibble = CryptoPrimitives.nibble(char) else { throw failure }
          if let first = high {
            guard written < count else { throw failure }
            secret.pointer[written] = (first << 4) | nibble
            written += 1
            high = nil
          } else {
            high = nibble
          }
        }
        guard high == nil else { throw failure }
      }
      guard written == count else { throw failure }
      return secret
    }

    func optionalBytes(_ name: String, _ max: Int) throws -> Data {
      return has(name) ? try bytes(name, 0, max) : Data()
    }

    private func decode(_ name: String, _ value: String) throws -> Data {
      let chars = Array(value.utf8)
      if base64 {
        guard CryptoPrimitives.isBase64(chars), let data = Data(base64Encoded: value) else {
          throw Failure(invalidInput, "\(name): not base64")
        }
        return data
      }
      guard chars.count % 2 == 0 else {
        throw Failure(invalidInput, "\(name): not hex")
      }
      var out = [UInt8]()
      out.reserveCapacity(chars.count / 2)
      var index = 0
      while index < chars.count {
        guard let high = CryptoPrimitives.nibble(chars[index]), let low = CryptoPrimitives.nibble(chars[index + 1]) else {
          throw Failure(invalidInput, "\(name): not hex")
        }
        out.append((high << 4) | low)
        index += 2
      }
      return Data(out)
    }

    func out(_ value: Data) -> String {
      return base64 ? value.base64EncodedString() : CryptoPrimitives.hex(value)
    }
  }

  static func nibble(_ char: UInt8) -> UInt8? {
    switch char {
    case 48...57: return char - 48
    case 97...102: return char - 97 + 10
    case 65...70: return char - 65 + 10
    default: return nil
    }
  }

  static func sextet(_ char: UInt8) -> UInt8? {
    switch char {
    case 65...90: return char - 65
    case 97...122: return char - 97 + 26
    case 48...57: return char - 48 + 52
    case 43: return 62
    case 47: return 63
    default: return nil
    }
  }

  /// The length of the text of `count` bytes: 2 characters for a byte in hex, 4 for each 3 bytes in base64.
  static func encodedLength(_ count: Int, base64: Bool) -> Int {
    return base64 ? ((count + 2) / 3) * 4 : count * 2
  }

  /// Standard base64 with padding: groups of 4 characters, `=` only at the end (the same rule on Android).
  static func isBase64(_ chars: [UInt8]) -> Bool {
    guard chars.count % 4 == 0 else { return false }
    var padding = 0
    for char in chars {
      if char == 61 { // =
        padding += 1
        continue
      }
      let isLetter = (char >= 65 && char <= 90) || (char >= 97 && char <= 122)
      let isOther = (char >= 48 && char <= 57) || char == 43 || char == 47
      guard padding == 0, isLetter || isOther else { return false }
    }
    return padding <= 2
  }

  private static let hexDigits = Array("0123456789abcdef".utf8)

  static func hex(_ data: Data) -> String {
    var out = [UInt8]()
    out.reserveCapacity(data.count * 2)
    for byte in data {
      out.append(hexDigits[Int(byte >> 4)])
      out.append(hexDigits[Int(byte & 0x0f)])
    }
    return String(decoding: out, as: UTF8.self)
  }

  /* Hash, HMAC ==================================================================== */

  private static func digest(_ hash: String, _ data: Data) -> Data {
    return hash == "sha256" ? Data(SHA256.hash(data: data)) : Data(SHA512.hash(data: data))
  }

  private static func hmac(_ hash: String, key: Data, data: Data) -> Data {
    let symmetricKey = SymmetricKey(data: key)
    return hash == "sha256"
      ? Data(HMAC<SHA256>.authenticationCode(for: data, using: symmetricKey))
      : Data(HMAC<SHA512>.authenticationCode(for: data, using: symmetricKey))
  }

  /* AES-256 ==================================================================== */

  private static func aesEncrypt(_ input: Input) throws -> Any {
    let mode = try input.choice("mode", nil, ["gcm", "cbc"])
    let key = try input.bytes("key", 32, 32)
    if mode == "gcm" {
      let iv = try input.bytes("iv", gcmIvMin, gcmIvMax)
      let data = try input.bytes("data")
      let aad = try input.optionalBytes("aad", maxDataBytes)
      let box = try AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: try AES.GCM.Nonce(data: iv), authenticating: aad)
      return ["ciphertext": input.out(box.ciphertext), "tag": input.out(box.tag)]
    }
    let iv = try input.bytes("iv", 16, 16)
    let data = try input.bytes("data")
    return ["ciphertext": input.out(try aesCbc(CCOperation(kCCEncrypt), key: key, iv: iv, data: data, padding: true))]
  }

  private static func aesDecrypt(_ input: Input) throws -> Any {
    let mode = try input.choice("mode", nil, ["gcm", "cbc"])
    let key = try input.bytes("key", 32, 32)
    if mode == "gcm" {
      let iv = try input.bytes("iv", gcmIvMin, gcmIvMax)
      let data = try input.bytes("data")
      let tag = try input.bytes("tag", gcmTagBytes, gcmTagBytes)
      let aad = try input.optionalBytes("aad", maxDataBytes)
      do {
        let box = try AES.GCM.SealedBox(nonce: try AES.GCM.Nonce(data: iv), ciphertext: data, tag: tag)
        return input.out(try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad))
      } catch {
        throw Failure(decryptFailed, "aesDecrypt: the data, tag, key, iv and aad do not match", native: error)
      }
    }
    let iv = try input.bytes("iv", 16, 16)
    let data = try input.bytes("data")
    guard !data.isEmpty, data.count % kCCBlockSizeAES128 == 0 else {
      throw Failure(decryptFailed, "aesDecrypt: the data is not a whole number of blocks")
    }
    // Decrypt without the padding option and check PKCS#7 here: the result does not depend on how an
    // OS version reports a padding error.
    let padded: Data
    do {
      padded = try aesCbc(CCOperation(kCCDecrypt), key: key, iv: iv, data: data, padding: false)
    } catch let failure as Failure {
      throw Failure(decryptFailed, "aesDecrypt: the padding is not correct", osStatus: failure.osStatus)
    }
    let count = Int(padded[padded.count - 1])
    var wrong: UInt8 = (count >= 1 && count <= kCCBlockSizeAES128) ? 0 : 1
    if wrong == 0 {
      for byte in padded.suffix(count) {
        wrong |= byte ^ UInt8(count)
      }
    }
    guard wrong == 0 else {
      throw Failure(decryptFailed, "aesDecrypt: the padding is not correct")
    }
    return input.out(padded.prefix(padded.count - count))
  }

  private static func aesCbc(_ operation: CCOperation, key: Data, iv: Data, data: Data, padding: Bool) throws -> Data {
    var output = [UInt8](repeating: 0, count: data.count + kCCBlockSizeAES128)
    var moved = 0
    let capacity = output.count
    let status = key.withUnsafeBytes { keyBytes in
      iv.withUnsafeBytes { ivBytes in
        data.withUnsafeBytes { dataBytes in
          CCCrypt(operation, CCAlgorithm(kCCAlgorithmAES), CCOptions(padding ? kCCOptionPKCS7Padding : 0),
                  keyBytes.baseAddress, key.count, ivBytes.baseAddress,
                  dataBytes.baseAddress, data.count, &output, capacity, &moved)
        }
      }
    }
    guard status == CCCryptorStatus(kCCSuccess) else {
      throw Failure(operationFailed, "aes: failed", osStatus: status)
    }
    return Data(output.prefix(moved))
  }

  /* Random bytes ==================================================================== */

  #if DEBUG
  /// Test seam (Debug builds only): the status that the system generator gives.
  static var randomStatusForTests: OSStatus?
  #endif

  /// Bytes of the system generator (SecRandomCopyBytes). The status is checked: a failure is an error with the
  /// status, never a short or empty result. The key generation of this file takes its bytes here too.
  static func randomBytes(_ count: Int) throws -> Data {
    guard count >= 0, count <= randomMaxBytes else {
      throw Failure(invalidInput, "length: 0 to \(randomMaxBytes) is required")
    }
    var bytes = [UInt8](repeating: 0, count: count)
    var status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    #if DEBUG
    if let forced = randomStatusForTests {
      status = forced
    }
    #endif
    guard status == errSecSuccess else {
      throw Failure(operationFailed, "randomBytes: failed", osStatus: status)
    }
    return Data(bytes)
  }

  /// The blocking form, for the native module: the bytes as text (hex or base64), or nil for a parameter that
  /// is not valid and for a failure of the generator. Never a shorter or empty text for a length above 0.
  /// An encoding of nil / null is the default (hex).
  @objc(randomBytesTextOrNil:encoding:)
  static func randomBytesTextOrNil(_ length: Any?, encoding: Any?) -> NSString? {
    let params = NSMutableDictionary()
    if let length = length, !(length is NSNull) {
      params["length"] = length
    }
    if let encoding = encoding, !(encoding is NSNull) {
      params["encoding"] = encoding
    }
    guard let text = (try? perform("randomBytes", params: params)) as? NSString else {
      return nil
    }
    return text
  }

  /* Key derivation ==================================================================== */

  private static func pbkdf2(_ input: Input) throws -> Any {
    let hash = try input.hash()
    let password = try input.bytes("password", 1, maxDataBytes)
    let salt = try input.bytes("salt")
    let iterations = try input.integer("iterations", 1, pbkdf2MaxIterations)
    let length = try input.integer("length", 1, kdfMaxOutput)
    let hashLength = hash == "sha256" ? 32 : 64
    let blocks = (length + hashLength - 1) / hashLength
    guard iterations * blocks <= pbkdf2MaxWork else {
      throw Failure(invalidInput, "iterations, length: more work than the limit")
    }
    // each block of output hashes the whole salt once
    guard blocks * salt.count <= kdfMaxHashedBytes else {
      throw Failure(invalidInput, "salt, length: more bytes to hash than the limit")
    }
    return input.out(try pbkdf2(hash, password: password, salt: salt, iterations: iterations, length: length))
  }

  static func pbkdf2(_ hash: String, password: Data, salt: Data, iterations: Int, length: Int) throws -> Data {
    var output = [UInt8](repeating: 0, count: length)
    let prf = CCPseudoRandomAlgorithm(hash == "sha256" ? kCCPRFHmacAlgSHA256 : kCCPRFHmacAlgSHA512)
    // an empty Data has no base address: give CommonCrypto a pointer that is not NULL for a salt of 0 bytes
    let empty: [UInt8] = [0]
    let status = password.withUnsafeBytes { passwordBytes in
      salt.withUnsafeBytes { saltBytes in
        empty.withUnsafeBufferPointer { emptyBytes in
          CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                               passwordBytes.bindMemory(to: Int8.self).baseAddress, password.count,
                               saltBytes.bindMemory(to: UInt8.self).baseAddress ?? emptyBytes.baseAddress, salt.count,
                               prf, UInt32(iterations), &output, length)
        }
      }
    }
    guard status == kCCSuccess else {
      throw Failure(operationFailed, "pbkdf2: failed", osStatus: status)
    }
    return Data(output)
  }

  private static func hkdf(_ input: Input) throws -> Any {
    let hash = try input.hash()
    let ikm = try input.bytes("ikm", 1, maxDataBytes)
    let salt = try input.optionalBytes("salt", maxDataBytes)
    let info = try input.optionalBytes("info", maxDataBytes)
    let hashLength = hash == "sha256" ? 32 : 64
    // the limit of RFC 5869
    let length = try input.integer("length", 1, 255 * hashLength)
    // each block of output hashes the whole info once
    guard ((length + hashLength - 1) / hashLength) * info.count <= kdfMaxHashedBytes else {
      throw Failure(invalidInput, "info, length: more bytes to hash than the limit")
    }
    let key = SymmetricKey(data: ikm)
    let derived = hash == "sha256"
      ? HKDF<SHA256>.deriveKey(inputKeyMaterial: key, salt: salt, info: info, outputByteCount: length)
      : HKDF<SHA512>.deriveKey(inputKeyMaterial: key, salt: salt, info: info, outputByteCount: length)
    return input.out(derived.withUnsafeBytes { Data($0) })
  }

  private static func scrypt(_ input: Input) throws -> Any {
    let password = try input.bytes("password", 1, maxDataBytes)
    let salt = try input.bytes("salt")
    let n = try input.integer("N", 2, 1 << 30)
    let r = try input.integer("r", 1, scryptMaxR)
    let p = try input.integer("p", 1, scryptMaxP)
    let length = try input.integer("length", 1, kdfMaxOutput)
    guard n & (n - 1) == 0 else {
      throw Failure(invalidInput, "N: a power of 2 is required")
    }
    // RFC 7914: N is less than 2^(128 * r / 8); only r = 1 can break this rule below the memory limit
    guard r > 1 || n < 65536 else {
      throw Failure(invalidInput, "N, r: N is too large for r = 1")
    }
    // the three buffers that the algorithm needs: V (128 x r x N), B (128 x r x p), XY (256 x r)
    guard 128 * r * n + 128 * r * p + 256 * r <= scryptMaxMemory else {
      throw Failure(invalidInput, "N, r, p: more memory than the limit")
    }
    guard n * r * p <= scryptMaxWork else {
      throw Failure(invalidInput, "N, r, p: more work than the limit")
    }
    // the first step of scrypt is PBKDF2 with 128 x r x p bytes of output: 4 x r x p blocks, each hashes the salt
    guard 4 * r * p * salt.count <= kdfMaxHashedBytes else {
      throw Failure(invalidInput, "salt, r, p: more bytes to hash than the limit")
    }
    var output = [UInt8](repeating: 0, count: length)
    let status = password.withUnsafeBytes { passwordBytes in
      salt.withUnsafeBytes { saltBytes in
        XamanScrypt(passwordBytes.bindMemory(to: UInt8.self).baseAddress, password.count,
                    saltBytes.bindMemory(to: UInt8.self).baseAddress, salt.count,
                    UInt64(n), UInt32(r), UInt32(p), &output, length)
      }
    }
    guard status == 0 else {
      // the errno value of the reference code (12 = no memory)
      throw Failure(operationFailed, "scrypt: failed", osStatus: status)
    }
    return input.out(Data(output))
  }

  /// Argon2id, version 1.3 (RFC 9106).
  private static func argon2id(_ input: Input) throws -> Any {
    let password = try input.bytes("password", 1, maxDataBytes)
    let salt = try input.bytes("salt", 8, maxDataBytes)
    let secret = try input.optionalBytes("secret", maxDataBytes)
    let associatedData = try input.optionalBytes("associatedData", maxDataBytes)
    let iterations = try input.integer("iterations", 1, argon2MaxIterations)
    let parallelism = try input.integer("parallelism", 1, argon2MaxParallelism)
    let memoryKiB = try input.integer("memoryKiB", 8 * parallelism, argon2MaxMemoryKiB)
    let length = try input.integer("length", 4, kdfMaxOutput)
    guard iterations * memoryKiB <= argon2MaxWork else {
      throw Failure(invalidInput, "iterations, memoryKiB: more work than the limit")
    }
    var output = [UInt8](repeating: 0, count: length)
    let status = password.withUnsafeBytes { passwordBytes in
      salt.withUnsafeBytes { saltBytes in
        secret.withUnsafeBytes { secretBytes in
          associatedData.withUnsafeBytes { dataBytes in
            XamanArgon2id(passwordBytes.bindMemory(to: UInt8.self).baseAddress, password.count,
                          saltBytes.bindMemory(to: UInt8.self).baseAddress, salt.count,
                          secretBytes.bindMemory(to: UInt8.self).baseAddress, secret.count,
                          dataBytes.bindMemory(to: UInt8.self).baseAddress, associatedData.count,
                          UInt32(iterations), UInt32(memoryKiB), UInt32(parallelism), &output, length)
          }
        }
      }
    }
    guard status == 0 else {
      // the error value of the reference code (vendor/argon2/include/argon2.h; -22 = no memory)
      throw Failure(operationFailed, "argon2id: failed", osStatus: status)
    }
    return input.out(Data(output))
  }

  /* Keys ==================================================================== */

  private static func requireLength(_ name: String, _ value: Data, _ length: Int) throws {
    guard value.count == length else {
      throw Failure(invalidInput, "\(name): \(length) bytes are required")
    }
  }

  /// A P-256 or secp256k1 private scalar: 32 bytes, 1 to n - 1.
  private static func checkScalar(_ algorithm: String, _ privateKey: Data) throws {
    try requireLength("privateKey", privateKey, 32)
    let valid: Bool
    if algorithm == "p256" {
      valid = (try? P256.Signing.PrivateKey(rawRepresentation: privateKey)) != nil
    } else {
      valid = XamanSecp256k1.isValidPrivateKey(privateKey)
    }
    guard valid else {
      throw Failure(invalidKey, "privateKey: not valid for this curve")
    }
  }

  /// A public point: P-256 takes the uncompressed form only, secp256k1 the compressed and uncompressed form.
  private static func checkPoint(_ algorithm: String, _ publicKey: Data) throws {
    let uncompressed = publicKey.count == 65 && publicKey[publicKey.startIndex] == 0x04
    let compressed = publicKey.count == 33 && (publicKey[publicKey.startIndex] == 0x02 || publicKey[publicKey.startIndex] == 0x03)
    guard uncompressed || (compressed && algorithm == "secp256k1") else {
      throw Failure(invalidInput, algorithm == "p256"
                      ? "publicKey: the 65-byte uncompressed point is required"
                      : "publicKey: a 33-byte or 65-byte point is required")
    }
    let valid: Bool
    if algorithm == "p256" {
      // the module's own check first: CryptoKit of iOS 16 takes a point that is not on the curve (P256Point)
      valid = P256Point.isOnCurve(publicKey) && (try? P256.Signing.PublicKey(x963Representation: publicKey)) != nil
    } else {
      valid = XamanSecp256k1.isValidPublicKey(publicKey)
    }
    guard valid else {
      throw Failure(invalidKey, "publicKey: not a point of this curve")
    }
  }

  private static func publicKey(_ algorithm: String, _ privateKey: Data, compressed: Bool) throws -> Data {
    switch algorithm {
    case "x25519":
      try requireLength("privateKey", privateKey, 32)
      return try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey).publicKey.rawRepresentation
    case "ed25519":
      try requireLength("privateKey", privateKey, 32)
      return try Curve25519.Signing.PrivateKey(rawRepresentation: privateKey).publicKey.rawRepresentation
    case "p256":
      try checkScalar(algorithm, privateKey)
      return try P256.Signing.PrivateKey(rawRepresentation: privateKey).publicKey.x963Representation
    case "secp256k1":
      try checkScalar(algorithm, privateKey)
      guard let publicKey = XamanSecp256k1.publicKey(forPrivateKey: privateKey, compressed: compressed) else {
        throw Failure(invalidKey, "privateKey: not valid for this curve")
      }
      return publicKey
    default:
      guard #available(iOS 26.0, *) else {
        throw Failure(notSupported, "algorithm: not supported on this device")
      }
      return try PostQuantum.publicKey(algorithm, privateKey)
    }
  }

  private static func generateKeyPair(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    let compressed = try input.flag("compressed", true)
    let privateKey: Data
    switch algorithm {
    case "x25519", "ed25519":
      privateKey = try randomBytes(32)
    case "p256":
      privateKey = P256.Signing.PrivateKey().rawRepresentation
    case "secp256k1":
      var candidate = try randomBytes(32)
      while !XamanSecp256k1.isValidPrivateKey(candidate) {
        candidate = try randomBytes(32)
      }
      privateKey = candidate
    default:
      guard #available(iOS 26.0, *) else {
        throw Failure(notSupported, "algorithm: not supported on this device")
      }
      privateKey = try PostQuantum.generate(algorithm)
    }
    return [
      "privateKey": input.out(privateKey),
      "publicKey": input.out(try publicKey(algorithm, privateKey, compressed: compressed)),
    ]
  }

  /* Signatures ==================================================================== */

  /// The 32-byte value that ECDSA signs: SHA-256 of the data, or the data itself with hash none.
  private static func ecdsaDigest(_ input: Input, _ data: Data) throws -> Data {
    let hash = try input.choice("hash", "sha256", ["sha256", "none"])
    if hash == "none" {
      guard data.count == 32 else {
        throw Failure(invalidInput, "data: with hash none, a 32-byte digest is required")
      }
      return data
    }
    return digest("sha256", data)
  }

  private static func p256SecKey(_ x963: Data, isPrivate: Bool) throws -> SecKey {
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: isPrivate ? kSecAttrKeyClassPrivate : kSecAttrKeyClassPublic,
      kSecAttrKeySizeInBits: 256,
    ]
    var error: Unmanaged<CFError>?
    // a key object in memory: SecKeyCreateWithData does not put the key in the keychain
    guard let key = SecKeyCreateWithData(x963 as CFData, attributes as CFDictionary, &error) else {
      throw Failure(invalidKey, "key: not valid for this curve", native: error?.takeRetainedValue())
    }
    return key
  }

  private static func sign(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    let privateKey = try input.bytes("privateKey")
    let data = try input.bytes("data")
    switch algorithm {
    case "ed25519":
      try requireLength("privateKey", privateKey, 32)
      return input.out(try Curve25519.Signing.PrivateKey(rawRepresentation: privateKey).signature(for: data))
    case "p256":
      let format = try input.choice("format", "raw", ["raw", "der"])
      let digest = try ecdsaDigest(input, data)
      try checkScalar(algorithm, privateKey)
      let key = try p256SecKey(try P256.Signing.PrivateKey(rawRepresentation: privateKey).x963Representation, isPrivate: true)
      var error: Unmanaged<CFError>?
      guard let der = SecKeyCreateSignature(key, .ecdsaSignatureDigestX962SHA256, digest as CFData, &error) as Data? else {
        throw Failure(operationFailed, "sign: failed", native: error?.takeRetainedValue())
      }
      guard let parsed = EcdsaSignature.parse(der, format: "der") else {
        throw Failure(operationFailed, "sign: the system gave an unknown signature form")
      }
      return input.out(EcdsaSignature.encode(parsed, format: format))
    case "secp256k1":
      let format = try input.choice("format", "raw", ["raw", "der"])
      let digest = try ecdsaDigest(input, data)
      try checkScalar(algorithm, privateKey)
      guard let raw = XamanSecp256k1.signDigest(digest, privateKey: privateKey), let parsed = EcdsaSignature.parse(raw, format: "raw") else {
        throw Failure(operationFailed, "sign: failed")
      }
      return input.out(EcdsaSignature.encode(parsed, format: format))
    case "mldsa65", "mldsa87":
      guard #available(iOS 26.0, *) else {
        throw Failure(notSupported, "algorithm: not supported on this device")
      }
      return input.out(try PostQuantum.sign(algorithm, privateKey, data, context: try input.optionalBytes("context", 255)))
    default:
      throw Failure(notSupported, "algorithm: no signature with this algorithm on this device")
    }
  }

  /// True or false. False also for a signature or a public key of the correct length that is not valid;
  /// an error only for a parameter that is missing or has the wrong form or length.
  private static func verify(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    let publicKey = try input.bytes("publicKey")
    let data = try input.bytes("data")
    let signature = try input.bytes("signature")
    switch algorithm {
    case "ed25519":
      try requireLength("publicKey", publicKey, 32)
      guard signature.count == 64, !Ed25519SmallOrder.contains(publicKey),
            let key = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKey) else {
        return false
      }
      return key.isValidSignature(signature, for: data)
    case "p256", "secp256k1":
      let format = try input.choice("format", "raw", ["raw", "der"])
      let digest = try ecdsaDigest(input, data)
      do {
        try checkPoint(algorithm, publicKey)
      } catch let failure as Failure where failure.code == invalidKey {
        return false
      }
      guard let parsed = EcdsaSignature.parse(signature, format: format) else {
        return false
      }
      if algorithm == "secp256k1" {
        return XamanSecp256k1.verifyDigest(digest, signature: EcdsaSignature.encode(parsed, format: "raw"), publicKey: publicKey)
      }
      guard let key = try? p256SecKey(publicKey, isPrivate: false) else {
        return false
      }
      let der = EcdsaSignature.encode(parsed, format: "der")
      return SecKeyVerifySignature(key, .ecdsaSignatureDigestX962SHA256, digest as CFData, der as CFData, nil)
    case "mldsa65", "mldsa87":
      guard #available(iOS 26.0, *) else {
        throw Failure(notSupported, "algorithm: not supported on this device")
      }
      try PostQuantum.checkPublicKeyLength(algorithm, publicKey)
      return PostQuantum.verify(algorithm, publicKey, data, signature, context: try input.optionalBytes("context", 255))
    default:
      throw Failure(notSupported, "algorithm: no signature with this algorithm on this device")
    }
  }

  /* Key agreement ==================================================================== */

  /// X25519: the 32-byte output of RFC 7748. P-256, secp256k1: the 32-byte x coordinate of the shared point.
  private static func keyAgreement(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    let privateKey = try input.bytes("privateKey")
    let publicKey = try input.bytes("publicKey")
    switch algorithm {
    case "x25519":
      try requireLength("privateKey", privateKey, 32)
      try requireLength("publicKey", publicKey, 32)
      let shared: Data
      do {
        let secret = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey)
          .sharedSecretFromKeyAgreement(with: try Curve25519.KeyAgreement.PublicKey(rawRepresentation: publicKey))
        shared = secret.withUnsafeBytes { Data($0) }
      } catch {
        throw Failure(invalidKey, "publicKey: the shared secret is all zero")
      }
      guard shared.contains(where: { $0 != 0 }) else {
        throw Failure(invalidKey, "publicKey: the shared secret is all zero")
      }
      return input.out(shared)
    case "p256":
      try checkScalar(algorithm, privateKey)
      try checkPoint(algorithm, publicKey)
      let secret = try P256.KeyAgreement.PrivateKey(rawRepresentation: privateKey)
        .sharedSecretFromKeyAgreement(with: try P256.KeyAgreement.PublicKey(x963Representation: publicKey))
      return input.out(secret.withUnsafeBytes { Data($0) })
    case "secp256k1":
      try checkScalar(algorithm, privateKey)
      try checkPoint(algorithm, publicKey)
      guard let shared = XamanSecp256k1.sharedSecret(withPrivateKey: privateKey, publicKey: publicKey) else {
        throw Failure(invalidKey, "publicKey: not valid for a key agreement")
      }
      return input.out(shared)
    default:
      throw Failure(notSupported, "algorithm: no key agreement with this algorithm on this device")
    }
  }

  /* Key encapsulation (ML-KEM) ==================================================================== */

  private static func kemEncapsulate(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    guard #available(iOS 26.0, *), algorithm.hasPrefix("mlkem") else {
      throw Failure(notSupported, "algorithm: not supported on this device")
    }
    let (ciphertext, sharedSecret) = try PostQuantum.encapsulate(algorithm, try input.bytes("publicKey"))
    return ["ciphertext": input.out(ciphertext), "sharedSecret": input.out(sharedSecret)]
  }

  private static func kemDecapsulate(_ input: Input) throws -> Any {
    let algorithm = try input.algorithm()
    guard #available(iOS 26.0, *), algorithm.hasPrefix("mlkem") else {
      throw Failure(notSupported, "algorithm: not supported on this device")
    }
    return input.out(try PostQuantum.decapsulate(algorithm, try input.bytes("privateKey"), try input.bytes("ciphertext")))
  }
}

/* P-256: is a point on the curve ==================================================================== */

/// The check that a P-256 public point is a point of the curve, done by the module itself.
///
/// CryptoKit decides this at the import of a key (`P256.Signing.PublicKey(x963Representation:)`) on current iOS
/// versions. CryptoKit of iOS 16 does not: it takes a point that is not on the curve, and the key agreement
/// fails later with another error value (seen on an iPhone with iOS 16.7.1: `OPERATION_FAILED`, where a current
/// iOS gives `INVALID_KEY`). With this check the answer is the same on every iOS version.
///
/// Numbers are four 64-bit limbs, the lowest first. The values are public (a public key), so the time of a call
/// can depend on them.
enum P256Point {
  // the prime of the field: 2^256 - 2^224 + 2^192 + 2^96 - 1
  private static let p: [UInt64] = [0xFFFF_FFFF_FFFF_FFFF, 0x0000_0000_FFFF_FFFF, 0x0000_0000_0000_0000, 0xFFFF_FFFF_0000_0001]
  // the constant b of the curve y^2 = x^3 - 3x + b
  private static let b: [UInt64] = [0x3BCE_3C3E_27D2_604B, 0x651D_06B0_CC53_B0F6, 0xB3EB_BD55_7698_86BC, 0x5AC6_35D8_AA3A_93E7]

  private static func number<Bytes: Collection>(_ bytes: Bytes) -> [UInt64] where Bytes.Element == UInt8 {
    var limbs = [UInt64](repeating: 0, count: 4)
    for (index, byte) in bytes.enumerated() {
      limbs[3 - index / 8] = (limbs[3 - index / 8] << 8) | UInt64(byte)
    }
    return limbs
  }

  private static func isLess(_ a: [UInt64], _ b: [UInt64]) -> Bool {
    for index in (0..<4).reversed() where a[index] != b[index] {
      return a[index] < b[index]
    }
    return false
  }

  private static func add(_ a: [UInt64], _ b: [UInt64]) -> (sum: [UInt64], carry: Bool) {
    var sum = [UInt64](repeating: 0, count: 4)
    var carry = false
    for index in 0..<4 {
      let (first, overflowA) = a[index].addingReportingOverflow(b[index])
      let (second, overflowB) = first.addingReportingOverflow(carry ? 1 : 0)
      sum[index] = second
      carry = overflowA || overflowB
    }
    return (sum, carry)
  }

  // a - b, modulo 2^256
  private static func subtract(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
    var difference = [UInt64](repeating: 0, count: 4)
    var borrow = false
    for index in 0..<4 {
      let (first, overflowA) = a[index].subtractingReportingOverflow(b[index])
      let (second, overflowB) = first.subtractingReportingOverflow(borrow ? 1 : 0)
      difference[index] = second
      borrow = overflowA || overflowB
    }
    return difference
  }

  // a and b are below p
  private static func addMod(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
    let (sum, carry) = add(a, b)
    return carry || !isLess(sum, p) ? subtract(sum, p) : sum
  }

  // a and b are below p
  private static func subtractMod(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
    let difference = subtract(a, b)
    return isLess(a, b) ? add(difference, p).sum : difference
  }

  // a and b are below p; one doubling and at most one addition for each bit of b
  private static func multiplyMod(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
    var result = [UInt64](repeating: 0, count: 4)
    for bit in (0..<256).reversed() {
      result = addMod(result, result)
      if (b[bit / 64] >> UInt64(bit % 64)) & 1 == 1 {
        result = addMod(result, a)
      }
    }
    return result
  }

  /// True when `x963` is 04 | X | Y (65 bytes) with X and Y below the prime and Y^2 = X^3 - 3X + b (mod p).
  static func isOnCurve(_ x963: Data) -> Bool {
    guard x963.count == 65, x963[x963.startIndex] == 0x04 else { return false }
    let bytes = [UInt8](x963)
    let x = number(bytes[1...32])
    let y = number(bytes[33...64])
    guard isLess(x, p), isLess(y, p) else { return false }
    let left = multiplyMod(y, y)
    let cube = multiplyMod(multiplyMod(x, x), x)
    let right = addMod(subtractMod(cube, addMod(addMod(x, x), x)), b)
    return left == right
  }
}

/* ECDSA signature forms ==================================================================== */

/// The two forms of an ECDSA signature of a 256-bit curve: raw = r | s (32 bytes each, IEEE P1363) and
/// der = SEQUENCE { INTEGER r, INTEGER s } in strict DER. The parser accepts only the one correct encoding
/// (the same rule as EcdsaSignature.java on Android).
enum EcdsaSignature {
  /// r and s as 32-byte big-endian values, or nil when the bytes are not a signature in this form.
  static func parse(_ signature: Data, format: String) -> (r: [UInt8], s: [UInt8])? {
    let bytes = [UInt8](signature)
    if format != "der" {
      guard bytes.count == 64 else { return nil }
      return (Array(bytes[0..<32]), Array(bytes[32..<64]))
    }
    // 30 len 02 lenR r 02 lenS s; r and s at most 33 bytes, so every length is one byte below 0x80
    guard bytes.count >= 8, bytes.count <= 72, bytes[0] == 0x30 else { return nil }
    let total = Int(bytes[1])
    guard total < 0x80, total == bytes.count - 2 else { return nil }
    var position = 2
    guard let r = integer(bytes, &position), let s = integer(bytes, &position), position == bytes.count else {
      return nil
    }
    return (r, s)
  }

  private static func integer(_ bytes: [UInt8], _ position: inout Int) -> [UInt8]? {
    let at = position
    guard at + 2 <= bytes.count, bytes[at] == 0x02 else { return nil }
    let length = Int(bytes[at + 1])
    let start = at + 2
    guard length != 0, length <= 33, start + length <= bytes.count else { return nil }
    // negative values are not valid
    guard bytes[start] & 0x80 == 0 else { return nil }
    // a leading zero is only correct in front of a byte with the top bit set
    if length > 1, bytes[start] == 0x00, bytes[start + 1] & 0x80 == 0 { return nil }
    var value = Array(bytes[start..<(start + length)])
    if value.count == 33 {
      // 33 bytes are only correct as a zero in front of a 32-byte value: any other first byte is a value of
      // 2^256 and above, which is never a valid r or s
      guard value[0] == 0x00 else { return nil }
      value.removeFirst()
    }
    position = start + length
    return [UInt8](repeating: 0, count: 32 - value.count) + value
  }

  static func encode(_ signature: (r: [UInt8], s: [UInt8]), format: String) -> Data {
    if format != "der" {
      return Data(signature.r + signature.s)
    }
    let r = derInteger(signature.r)
    let s = derInteger(signature.s)
    return Data([0x30, UInt8(r.count + s.count)] + r + s)
  }

  private static func derInteger(_ value: [UInt8]) -> [UInt8] {
    var body = Array(value.drop(while: { $0 == 0 }))
    if body.isEmpty {
      body = [0]
    } else if body[0] & 0x80 != 0 {
      body.insert(0, at: 0)
    }
    return [0x02, UInt8(body.count)] + body
  }
}

/* Ed25519 public keys of small order ============================================================ */

/// The 8 points of small order of Curve25519 in Edwards form (the identity included), in every encoding.
/// With such a public key a signature can verify for any message, and the libraries do not agree on them
/// (CryptoKit accepts them, BouncyCastle refuses them): `verify` gives false on both platforms.
/// The list is the one of libsodium: the y coordinate, compared without the sign bit of x.
enum Ed25519SmallOrder {
  private static let encodings: [[UInt8]] = [
    "0000000000000000000000000000000000000000000000000000000000000000", // y = 0, order 4
    "0100000000000000000000000000000000000000000000000000000000000000", // y = 1, the identity
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", // order 8
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", // order 8
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p - 1, order 2
    "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p: 0, not canonical
    "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", // y = p + 1: 1, not canonical
  ].map { text in
    let chars = Array(text.utf8)
    return stride(from: 0, to: chars.count, by: 2).map { (CryptoPrimitives.nibble(chars[$0])! << 4) | CryptoPrimitives.nibble(chars[$0 + 1])! }
  }

  static func contains(_ publicKey: Data) -> Bool {
    var key = [UInt8](publicKey)
    guard key.count == 32 else { return false }
    key[31] &= 0x7f
    return encodings.contains(key)
  }
}

/* ML-KEM (FIPS 203) and ML-DSA (FIPS 204) ==================================================================== */

/// CryptoKit of iOS 26 and later. The private key of this API is the seed (ML-KEM: 64 bytes, ML-DSA: 32 bytes),
/// the form that FIPS 203 / 204 name for storage; the public key is the encoded key of the standard.
@available(iOS 26.0, *)
enum PostQuantum {
  private static func unsupported() -> CryptoPrimitives.Failure {
    return CryptoPrimitives.Failure(CryptoPrimitives.notSupported, "algorithm: not supported on this device")
  }

  private static func keyFailure(_ error: Error) -> CryptoPrimitives.Failure {
    return CryptoPrimitives.Failure(CryptoPrimitives.invalidKey, "key: not valid for this algorithm", native: error)
  }

  static func generate(_ algorithm: String) throws -> Data {
    switch algorithm {
    case "mlkem768": return try MLKEM768.PrivateKey.generate().seedRepresentation
    case "mlkem1024": return try MLKEM1024.PrivateKey.generate().seedRepresentation
    case "mldsa65": return try MLDSA65.PrivateKey().seedRepresentation
    case "mldsa87": return try MLDSA87.PrivateKey().seedRepresentation
    default: throw unsupported()
    }
  }

  static func publicKey(_ algorithm: String, _ seed: Data) throws -> Data {
    let expected = algorithm.hasPrefix("mlkem") ? 64 : 32
    guard seed.count == expected else {
      throw CryptoPrimitives.Failure(CryptoPrimitives.invalidInput, "privateKey: \(expected) bytes are required")
    }
    do {
      switch algorithm {
      case "mlkem768": return try MLKEM768.PrivateKey(seedRepresentation: seed, publicKey: nil).publicKey.rawRepresentation
      case "mlkem1024": return try MLKEM1024.PrivateKey(seedRepresentation: seed, publicKey: nil).publicKey.rawRepresentation
      case "mldsa65": return try MLDSA65.PrivateKey(seedRepresentation: seed, publicKey: nil).publicKey.rawRepresentation
      case "mldsa87": return try MLDSA87.PrivateKey(seedRepresentation: seed, publicKey: nil).publicKey.rawRepresentation
      default: throw unsupported()
      }
    } catch let failure as CryptoPrimitives.Failure {
      throw failure
    } catch {
      throw keyFailure(error)
    }
  }

  /// The length of the encoded public key of FIPS 203 / 204.
  static func publicKeyLength(_ algorithm: String) -> Int {
    switch algorithm {
    case "mlkem768": return 1184
    case "mlkem1024": return 1568
    case "mldsa65": return 1952
    default: return 2592
    }
  }

  static func checkPublicKeyLength(_ algorithm: String, _ publicKey: Data) throws {
    let expected = publicKeyLength(algorithm)
    guard publicKey.count == expected else {
      throw CryptoPrimitives.Failure(CryptoPrimitives.invalidInput, "publicKey: \(expected) bytes are required")
    }
  }

  static func encapsulate(_ algorithm: String, _ publicKey: Data) throws -> (Data, Data) {
    try checkPublicKeyLength(algorithm, publicKey)
    do {
      let result: KEM.EncapsulationResult
      switch algorithm {
      case "mlkem768": result = try MLKEM768.PublicKey(rawRepresentation: publicKey).encapsulate()
      case "mlkem1024": result = try MLKEM1024.PublicKey(rawRepresentation: publicKey).encapsulate()
      default: throw unsupported()
      }
      return (result.encapsulated, result.sharedSecret.withUnsafeBytes { Data($0) })
    } catch let failure as CryptoPrimitives.Failure {
      throw failure
    } catch {
      throw keyFailure(error)
    }
  }

  static func decapsulate(_ algorithm: String, _ seed: Data, _ ciphertext: Data) throws -> Data {
    guard seed.count == 64 else {
      throw CryptoPrimitives.Failure(CryptoPrimitives.invalidInput, "privateKey: 64 bytes are required")
    }
    let expected = algorithm == "mlkem768" ? 1088 : 1568
    guard ciphertext.count == expected else {
      throw CryptoPrimitives.Failure(CryptoPrimitives.invalidInput, "ciphertext: \(expected) bytes are required")
    }
    do {
      let secret: SymmetricKey
      switch algorithm {
      case "mlkem768": secret = try MLKEM768.PrivateKey(seedRepresentation: seed, publicKey: nil).decapsulate(ciphertext)
      case "mlkem1024": secret = try MLKEM1024.PrivateKey(seedRepresentation: seed, publicKey: nil).decapsulate(ciphertext)
      default: throw unsupported()
      }
      return secret.withUnsafeBytes { Data($0) }
    } catch let failure as CryptoPrimitives.Failure {
      throw failure
    } catch {
      throw keyFailure(error)
    }
  }

  static func sign(_ algorithm: String, _ seed: Data, _ data: Data, context: Data) throws -> Data {
    guard seed.count == 32 else {
      throw CryptoPrimitives.Failure(CryptoPrimitives.invalidInput, "privateKey: 32 bytes are required")
    }
    switch algorithm {
    case "mldsa65":
      let key: MLDSA65.PrivateKey
      do { key = try MLDSA65.PrivateKey(seedRepresentation: seed, publicKey: nil) } catch { throw keyFailure(error) }
      return context.isEmpty ? try key.signature(for: data) : try key.signature(for: data, context: context)
    case "mldsa87":
      let key: MLDSA87.PrivateKey
      do { key = try MLDSA87.PrivateKey(seedRepresentation: seed, publicKey: nil) } catch { throw keyFailure(error) }
      return context.isEmpty ? try key.signature(for: data) : try key.signature(for: data, context: context)
    default:
      throw unsupported()
    }
  }

  static func verify(_ algorithm: String, _ publicKey: Data, _ data: Data, _ signature: Data, context: Data) -> Bool {
    switch algorithm {
    case "mldsa65":
      guard let key = try? MLDSA65.PublicKey(rawRepresentation: publicKey) else { return false }
      return context.isEmpty ? key.isValidSignature(signature, for: data) : key.isValidSignature(signature, for: data, context: context)
    case "mldsa87":
      guard let key = try? MLDSA87.PublicKey(rawRepresentation: publicKey) else { return false }
      return context.isEmpty ? key.isValidSignature(signature, for: data) : key.isValidSignature(signature, for: data, context: context)
    default:
      return false
    }
  }
}

/* SHAKE and UOV (Uov.c) ==================================================================== */

extension CryptoPrimitives {
  /// SHAKE128 / SHAKE256 with an output length. The input and the output can be secrets (a seed rule of JS):
  /// the decoded input and the output bytes are set to zero before the function returns.
  fileprivate static func xof(_ input: Input) throws -> Any {
    let bits: UInt32 = try input.choice("hash", nil, ["shake128", "shake256"]) == "shake128" ? 128 : 256
    let length = try input.integer("length", 1, xofMaxOutputBytes)
    var data = try input.secretBytes("data", 0, maxDataBytes)
    var output = Data(count: length)
    defer {
      data.resetBytes(in: 0..<data.count)
      output.resetBytes(in: 0..<output.count)
    }
    let status = data.withUnsafeBytes { bytes in
      output.withUnsafeMutableBytes { out in
        XamanXof(bits, bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count, out.bindMemory(to: UInt8.self).baseAddress, length)
      }
    }
    try uovCheck(status, "xof")
    return input.out(output)
  }

  /// The parameter set of a UOV call: the object `params` of the JS call. Every value is required; a value
  /// outside the limits of the engine (Uov.h) is INVALID_INPUT.
  fileprivate static func uovParameters(_ input: Input) throws -> (XamanUovParams, XamanUovSizes) {
    guard let map = input.value("params") as? [String: Any] else {
      throw Failure(invalidInput, "params: an object is required")
    }
    let values = try Input(map)
    var params = XamanUovParams()
    let field = try values.integer("field", 16, 256)
    guard field == 16 || field == 256 else {
      throw Failure(invalidInput, "params.field: 16 or 256")
    }
    params.field = UInt32(field)
    let maxM = field == 16 ? uovGf16MaxM : uovGf256MaxM
    let maxV = field == 16 ? uovGf16MaxV : uovGf256MaxV
    params.m = UInt32(try values.integer("m", uovMinM, maxM))
    params.n = UInt32(try values.integer("n", uovMinM + uovMinV, maxM + maxV))
    params.hashBits = try values.choice("hash", nil, ["shake128", "shake256"]) == "shake128" ? 128 : 256
    params.expanderRounds = try values.choice("expander", nil, ["aes128ctr", "aes128ctr-4r"]) == "aes128ctr" ? 10 : 4
    params.saltBytes = UInt32(try values.integer("saltBytes", 0, uovMaxSaltBytes))
    params.secretSeedBytes = UInt32(try values.integer("secretSeedBytes", uovMinSecretSeedBytes, uovMaxSecretSeedBytes))
    params.publicSeedBytes = UInt32(try values.integer("publicSeedBytes", uovPublicSeedBytes, uovPublicSeedBytes))
    params.compressedPublicKey = try values.choice("keyForm", nil, ["classic", "compressed"]) == "compressed" ? 1 : 0
    // the engine has the last word: n - m, even values for GF(16), the memory of one call
    var sizes = XamanUovSizes()
    guard XamanUovCheck(&params, &sizes) == XAMAN_UOV_OK else {
      throw Failure(invalidInput, "params: outside the limits")
    }
    return (params, sizes)
  }

  /// The result value of the engine as an error for JS.
  fileprivate static func uovCheck(_ status: Int32, _ operation: String) throws {
    switch status {
    case XAMAN_UOV_OK:
      return
    case XAMAN_UOV_INVALID:
      throw Failure(invalidInput, "\(operation): a parameter or a length is not valid")
    case XAMAN_UOV_KEY_MISMATCH:
      throw Failure(invalidKey, "publicKey: not the public key of the secret seed")
    case XAMAN_UOV_NO_MEMORY:
      throw Failure(operationFailed, "\(operation): not enough memory", osStatus: 12)
    default:
      throw Failure(operationFailed, "\(operation): failed", osStatus: status)
    }
  }

  fileprivate static func uovPublicKey(_ input: Input) throws -> Any {
    let (checked, sizes) = try uovParameters(input)
    var params = checked
    let seedLength = Int(params.secretSeedBytes)
    var seed = try input.secretBytes("secretSeed", seedLength, seedLength)
    defer { seed.resetBytes(in: 0..<seed.count) }
    var publicKey = [UInt8](repeating: 0, count: sizes.publicKeyBytes)
    let status = seed.withUnsafeBytes { seedBytes in
      XamanUovPublicKey(&params, seedBytes.bindMemory(to: UInt8.self).baseAddress, seed.count, &publicKey, publicKey.count)
    }
    try uovCheck(status, "uovPublicKey")
    return input.out(Data(publicKey))
  }

  /// A signature. The salt is new random bytes of the system for each call: no parameter of JS is a salt, and
  /// this file has no function that takes one. (The tests with known answers call the C engine, XamanUovSign.)
  fileprivate static func uovSign(_ input: Input) throws -> Any {
    let (checked, sizes) = try uovParameters(input)
    var params = checked
    let seedLength = Int(params.secretSeedBytes)
    var seed = try input.secretBytes("secretSeed", seedLength, seedLength)
    defer { seed.resetBytes(in: 0..<seed.count) }
    let message = try input.bytes("message")
    let publicKey = input.has("publicKey") ? try input.bytes("publicKey", sizes.publicKeyBytes, sizes.publicKeyBytes) : Data()
    let saltLength = Int(params.saltBytes)
    let salt = saltLength == 0 ? Data() : try randomBytes(saltLength)
    var signature = [UInt8](repeating: 0, count: sizes.signatureBytes)
    let status = seed.withUnsafeBytes { seedBytes in
      message.withUnsafeBytes { messageBytes in
        salt.withUnsafeBytes { saltBytes in
          publicKey.withUnsafeBytes { keyBytes in
            XamanUovSign(&params,
                         seedBytes.bindMemory(to: UInt8.self).baseAddress, seed.count,
                         messageBytes.bindMemory(to: UInt8.self).baseAddress, message.count,
                         saltBytes.bindMemory(to: UInt8.self).baseAddress, salt.count,
                         publicKey.isEmpty ? nil : keyBytes.bindMemory(to: UInt8.self).baseAddress, publicKey.count,
                         &signature, signature.count)
          }
        }
      }
    }
    try uovCheck(status, "uovSign")
    return input.out(Data(signature))
  }

  fileprivate static func uovVerify(_ input: Input) throws -> Any {
    let (checked, sizes) = try uovParameters(input)
    var params = checked
    let publicKey = try input.bytes("publicKey", sizes.publicKeyBytes, sizes.publicKeyBytes)
    let message = try input.bytes("message")
    let signature = try input.bytes("signature")
    let status = publicKey.withUnsafeBytes { keyBytes in
      message.withUnsafeBytes { messageBytes in
        signature.withUnsafeBytes { signatureBytes in
          XamanUovVerify(&params,
                         keyBytes.bindMemory(to: UInt8.self).baseAddress, publicKey.count,
                         messageBytes.bindMemory(to: UInt8.self).baseAddress, message.count,
                         signatureBytes.bindMemory(to: UInt8.self).baseAddress, signature.count)
        }
      }
    }
    if status == XAMAN_UOV_REJECTED {
      return false
    }
    try uovCheck(status, "uovVerify")
    return true
  }
}

/* ML-DSA (FIPS 204), all OS versions ==================================================================== */

/// Memory for a secret value: all zero before it is given back to the system.
final class SecretBytes {
  let pointer: UnsafeMutablePointer<UInt8>
  let count: Int

  init(_ count: Int) {
    self.count = count
    pointer = UnsafeMutablePointer<UInt8>.allocate(capacity: max(count, 1))
    pointer.initialize(repeating: 0, count: max(count, 1))
  }

  deinit {
    memset_s(pointer, count, 0, count)
    pointer.deallocate()
  }
}

/// mldsaPublicKey, mldsaSign, mldsaVerify: the engine of Mldsa.c (the vendored mldsa-native library, portable C),
/// the same code as on Android. Parameter sets 44, 65 and 87; plain ML-DSA, HashML-DSA (the caller gives the
/// digest) and external mu; deterministic or hedged. The engine checks every limit again, makes the random
/// bytes of a hedged signature itself and verifies each new signature before it returns it.
/// CryptoKit (PostQuantum above) stays the engine of `sign` / `verify` with mldsa65 / mldsa87 on iOS 26.
enum Mldsa {
  static let maxMessageBytes = Int(8 * 1024 * 1024)
  static let version = 1

  /* The parameter names of version 1. Every other name is refused (Input.allow). */
  private static let keyNames: Set<String> = ["encoding", "parameterSet", "seed", "secretKey"]
  private static let messageNames: Set<String> = ["data", "context", "preHash", "externalMu"]
  private static let signNames = keyNames.union(messageNames).union(["deterministic"])
  private static let verifyNames = messageNames.union(["encoding", "parameterSet", "publicKey", "signature"])

  /// The pre-hash functions of FIPS 204 and their numbers in Mldsa.h, in the order of the capabilities.
  static let hashes: [(name: String, number: UInt32)] = [
    ("sha224", 1), ("sha256", 2), ("sha384", 3), ("sha512", 4), ("sha512-224", 5), ("sha512-256", 6),
    ("sha3-224", 7), ("sha3-256", 8), ("sha3-384", 9), ("sha3-512", 10), ("shake128", 11), ("shake256", 12),
  ]

  static var capabilities: [String: Any] {
    return [
      "engine": String(cString: XamanMldsaEngine()),
      // the set of parameter names and options that this build knows (docs/crypto-module.md, "ML-DSA"):
      // a later build that knows more has a higher number
      "version": Mldsa.version,
      "parameterSets": [44, 65, 87],
      "keyForms": ["seed", "secretKey"],
      "preHash": hashes.map { $0.name },
      "externalMu": true,
      "deterministic": true,
      "hedged": true,
    ]
  }

  private typealias Failure = CryptoPrimitives.Failure

  private static func sizes(_ input: CryptoPrimitives.Input) throws -> (set: UInt32, sizes: XamanMldsaSizes) {
    let set = UInt32(try input.integer("parameterSet", 0, 1000))
    var sizes = XamanMldsaSizes()
    guard XamanMldsaGetSizes(set, &sizes) == XAMAN_MLDSA_OK else {
      throw Failure(CryptoPrimitives.invalidInput, "parameterSet: 44, 65 or 87")
    }
    return (set, sizes)
  }

  /// The signing key: `seed` (32 bytes) or `secretKey` (the expanded key of the set), exactly one of the two.
  private static func key(_ input: CryptoPrimitives.Input, _ sizes: XamanMldsaSizes) throws -> (form: UInt32, bytes: SecretBytes) {
    let hasSeed = input.has("seed")
    guard hasSeed != input.has("secretKey") else {
      throw Failure(CryptoPrimitives.invalidInput, "seed, secretKey: one of the two is required")
    }
    if hasSeed {
      return (UInt32(XAMAN_MLDSA_KEY_SEED), try input.secret("seed", Int(XAMAN_MLDSA_SEED_BYTES)))
    }
    return (UInt32(XAMAN_MLDSA_KEY_EXPANDED), try input.secret("secretKey", sizes.secretKeyBytes))
  }

  /// What is signed: the mode, the pre-hash number, the context and the data.
  private struct Message {
    var mode = UInt32(XAMAN_MLDSA_MODE_PURE)
    var preHash: UInt32 = 0
    var context = Data()
    var data = Data()

    init(_ input: CryptoPrimitives.Input) throws {
      let externalMu = try input.flag("externalMu", false)
      if externalMu {
        // mu is the whole input of the signature: a context or a pre-hash has no place in this call
        guard !input.has("preHash") else {
          throw Failure(CryptoPrimitives.invalidInput, "preHash: not with externalMu")
        }
        mode = UInt32(XAMAN_MLDSA_MODE_EXTERNAL_MU)
        context = try input.optionalBoundedBytes("context", 0)
        data = try input.boundedBytes("data", Int(XAMAN_MLDSA_MU_BYTES), Int(XAMAN_MLDSA_MU_BYTES))
        return
      }
      context = try input.optionalBoundedBytes("context", Int(XAMAN_MLDSA_MAX_CONTEXT_BYTES))
      if input.has("preHash") {
        let name = try input.choice("preHash", nil, Mldsa.hashes.map { $0.name })
        preHash = Mldsa.hashes.first { $0.name == name }!.number
        mode = UInt32(XAMAN_MLDSA_MODE_PREHASH)
        let digestBytes = XamanMldsaDigestBytes(preHash)
        data = try input.boundedBytes("data", digestBytes, digestBytes)
      } else {
        data = try input.boundedBytes("data", 0, Mldsa.maxMessageBytes)
      }
    }

    /// Calls `body` with the request of Mldsa.h for this message.
    func withRequest<T>(_ set: UInt32, _ body: (UnsafePointer<XamanMldsaRequest>) -> T) -> T {
      return context.withUnsafeBytes { contextBytes in
        data.withUnsafeBytes { dataBytes in
          var request = XamanMldsaRequest()
          request.parameterSet = set
          request.mode = mode
          request.preHash = preHash
          request.context = contextBytes.bindMemory(to: UInt8.self).baseAddress
          request.contextLength = context.count
          request.message = dataBytes.bindMemory(to: UInt8.self).baseAddress
          request.messageLength = data.count
          return body(&request)
        }
      }
    }
  }

  /// The error of a result value of the engine that is not XAMAN_MLDSA_OK.
  private static func failure(_ operation: String, _ status: Int32) -> Failure {
    switch status {
    case XAMAN_MLDSA_INVALID:
      return Failure(CryptoPrimitives.invalidInput, "\(operation): a parameter is outside its limits")
    case XAMAN_MLDSA_INVALID_KEY:
      return Failure(CryptoPrimitives.invalidKey, "secretKey: not a valid key of this parameter set")
    default:
      return Failure(CryptoPrimitives.operationFailed, "\(operation): failed", osStatus: status)
    }
  }

  static func publicKey(_ input: CryptoPrimitives.Input) throws -> Any {
    try input.allow(keyNames)
    let (set, sizes) = try sizes(input)
    let key = try key(input, sizes)
    var output = [UInt8](repeating: 0, count: sizes.publicKeyBytes)
    // the secret memory must live until the engine returns: SecretBytes wipes and frees it in deinit, and
    // the language does not keep an object alive for a pointer that was read from it
    let status = withExtendedLifetime(key.bytes) {
      XamanMldsaPublicKey(set, key.form, key.bytes.pointer, key.bytes.count, &output, output.count)
    }
    guard status == XAMAN_MLDSA_OK else { throw failure("mldsaPublicKey", status) }
    return input.out(Data(output))
  }

  static func sign(_ input: CryptoPrimitives.Input) throws -> Any {
    try input.allow(signNames)
    let (set, sizes) = try sizes(input)
    let deterministic = try input.flag("deterministic", false)
    let message = try Message(input)
    let key = try key(input, sizes)
    var output = [UInt8](repeating: 0, count: sizes.signatureBytes)
    let status = withExtendedLifetime(key.bytes) {
      message.withRequest(set) { request in
        XamanMldsaSign(request, key.form, key.bytes.pointer, key.bytes.count, deterministic ? 1 : 0, &output, output.count)
      }
    }
    guard status == XAMAN_MLDSA_OK else { throw failure("mldsaSign", status) }
    return input.out(Data(output))
  }

  /// True or false. False also for a signature of the wrong length; an error for a parameter that is missing
  /// or outside its limits, a public key of the wrong length included.
  static func verify(_ input: CryptoPrimitives.Input) throws -> Any {
    try input.allow(verifyNames)
    let (set, sizes) = try sizes(input)
    let message = try Message(input)
    let publicKey = try input.boundedBytes("publicKey", sizes.publicKeyBytes, sizes.publicKeyBytes)
    let signature = try input.boundedBytes("signature", 0, CryptoPrimitives.maxDataBytes)
    let status = message.withRequest(set) { request in
      publicKey.withUnsafeBytes { keyBytes in
        signature.withUnsafeBytes { signatureBytes in
          XamanMldsaVerify(request, keyBytes.bindMemory(to: UInt8.self).baseAddress, publicKey.count,
                           signatureBytes.bindMemory(to: UInt8.self).baseAddress, signature.count)
        }
      }
    }
    switch status {
    case XAMAN_MLDSA_OK: return true
    case XAMAN_MLDSA_REJECTED: return false
    default: throw failure("mldsaVerify", status)
    }
  }

#if DEBUG
  /* DEBUG builds only: for the known-answer tests (XamanTests). A Release build has none of this, and the
     engine of a Release build has no function that takes random bytes or gives an expanded secret key. */

  /// mldsaSign with the 32 random bytes `rnd` of the caller in place of new random bytes.
  static func signWithRandomForTests(_ params: [String: Any], rnd: Data) throws -> String {
    let input = try CryptoPrimitives.Input(params)
    let (set, sizes) = try sizes(input)
    let message = try Message(input)
    let key = try key(input, sizes)
    var output = [UInt8](repeating: 0, count: sizes.signatureBytes)
    let status = withExtendedLifetime(key.bytes) {
      message.withRequest(set) { request in
        rnd.withUnsafeBytes { random in
          XamanMldsaSignWithRandomForTests(request, key.form, key.bytes.pointer, key.bytes.count,
                                           rnd.count == 32 ? random.bindMemory(to: UInt8.self).baseAddress : nil,
                                           &output, output.count)
        }
      }
    }
    guard status == XAMAN_MLDSA_OK else { throw failure("mldsaSign", status).nsError(operation: "mldsaSign") }
    return input.out(Data(output))
  }

  /// The expanded secret key of a seed (hex).
  static func secretKeyForTests(parameterSet: UInt32, seed: Data) -> String? {
    var sizes = XamanMldsaSizes()
    guard XamanMldsaGetSizes(parameterSet, &sizes) == XAMAN_MLDSA_OK, seed.count == 32 else { return nil }
    var publicKey = [UInt8](repeating: 0, count: sizes.publicKeyBytes)
    var secretKey = [UInt8](repeating: 0, count: sizes.secretKeyBytes)
    let status = seed.withUnsafeBytes { seedBytes in
      XamanMldsaKeyPairForTests(parameterSet, seedBytes.bindMemory(to: UInt8.self).baseAddress, &publicKey, publicKey.count,
                                &secretKey, secretKey.count)
    }
    return status == XAMAN_MLDSA_OK ? CryptoPrimitives.hex(Data(secretKey)) : nil
  }

  /// The stack bytes of one signature with a seed (without the scrub), and the bytes that the engine clears
  /// below its frame after a call.
  static func stackForTests(parameterSet: UInt32) -> (depth: Int, scrub: Int) {
    return (XamanMldsaStackDepthForTests(parameterSet), XamanMldsaStackScrubBytesForTests())
  }
#endif
}
