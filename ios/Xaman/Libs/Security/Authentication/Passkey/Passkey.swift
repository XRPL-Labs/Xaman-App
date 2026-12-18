//
//  Passkey.swift
//  Xaman
//
//  Platform passkeys through AuthenticationServices. WebAuthn JSON in, WebAuthn JSON out.
//  Nothing in this file runs until JS calls PasskeyModule (docs/passkeys.md).
//

import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/* Error values ==================================================================== */
// The same strings on Android (PasskeyErrors.java) and in JS (src/common/libs/passkey.ts).
enum PasskeyErrorCode {
  static let cancelled = "CANCELLED"
  static let noCredential = "NO_CREDENTIAL"
  static let notSupported = "NOT_SUPPORTED"
  static let notConfigured = "NOT_CONFIGURED"
  static let domainNotAssociated = "DOMAIN_NOT_ASSOCIATED"
  static let domainCheckPending = "DOMAIN_CHECK_PENDING"
  static let invalidOptions = "INVALID_OPTIONS"
  static let credentialExcluded = "CREDENTIAL_EXCLUDED"
  static let prfNotSupported = "PRF_NOT_SUPPORTED"
  static let largeBlobNotSupported = "LARGE_BLOB_NOT_SUPPORTED"
  static let inProgress = "IN_PROGRESS"
  static let timedOut = "TIMED_OUT"
  static let failed = "FAILED"
}

struct PasskeyFailure: Error, Equatable {
  let code: String
  let message: String

  static func invalid(_ message: String) -> PasskeyFailure {
    return PasskeyFailure(code: PasskeyErrorCode.invalidOptions, message: message)
  }

  static func notSupported(_ message: String) -> PasskeyFailure {
    return PasskeyFailure(code: PasskeyErrorCode.notSupported, message: message)
  }
}

/* Which authenticators (the JS setting "authenticators") ============================================== */
enum PasskeyAuthenticators: String {
  // a passkey in the passkey provider of this device (the default)
  case platform
  // a FIDO2 security key (NFC, USB, Bluetooth)
  case securityKey = "security-key"
  // both in one sheet
  case any

  var includesPlatform: Bool { return self != .securityKey }
  var includesSecurityKey: Bool { return self != .platform }

  // An unknown or missing value is the default: a newer JS bundle can not make an older app do something else
  static func from(_ settings: [String: Any]?) -> PasskeyAuthenticators {
    guard let value = settings?["authenticators"] as? String else {
      return .platform
    }
    return PasskeyAuthenticators(rawValue: value) ?? .platform
  }
}

/* base64url ==================================================================== */
enum PasskeyBase64Url {
  static func encode(_ data: Data) -> String {
    return data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  // Strict: the URL-safe alphabet only, no padding (the WebAuthn JSON form). nil for anything else.
  static func decode(_ value: String) -> Data? {
    let bytes = Array(value.utf8)
    if bytes.count % 4 == 1 {
      return nil
    }
    for byte in bytes {
      let isAlpha = (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
      let isDigit = byte >= 48 && byte <= 57
      if !isAlpha && !isDigit && byte != 45 && byte != 95 {
        return nil
      }
    }
    var base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while base64.count % 4 != 0 {
      base64.append("=")
    }
    return Data(base64Encoded: base64)
  }
}

/* Options ==================================================================== */
struct PasskeyPrfValues: Equatable {
  let first: Data
  let second: Data?
}

struct PasskeyDescriptor: Equatable {
  let id: Data
  // WebAuthn transport names ("usb", "nfc", "ble", "internal", "hybrid"); only a security key request uses them
  let transports: [String]
}

enum PasskeyLargeBlobOperation: Equatable {
  case read
  case write(Data)
}

struct PasskeyCreationOptions: Equatable {
  let rpId: String
  let challenge: Data
  let userId: Data
  let userName: String
  let displayName: String?
  // COSE algorithms of the "public-key" entries of pubKeyCredParams, in order; ES256 when the list is not given
  let algorithms: [Int]
  let userVerification: String?
  // "required", "preferred", "discouraged"; only a security key request uses it
  let residentKey: String?
  // "none", "direct", "indirect", "enterprise"; only a security key request uses it
  let attestation: String?
  let excludeCredentials: [PasskeyDescriptor]
  // the request has extensions.prf
  let prfRequested: Bool
  // extensions.prf.eval, when given
  let prfEval: PasskeyPrfValues?
  // extensions.largeBlob.support: "required" or "preferred"; nil when the request has no extensions.largeBlob
  let largeBlobSupport: String?
}

struct PasskeyRequestOptions: Equatable {
  let rpId: String
  let challenge: Data
  let allowCredentials: [PasskeyDescriptor]
  let userVerification: String?
  let prfRequested: Bool
  let prfEval: PasskeyPrfValues?
  let prfEvalByCredential: [Data: PasskeyPrfValues]
  // extensions.largeBlob.read / .write; nil when the request has neither
  let largeBlob: PasskeyLargeBlobOperation?
}

// Reads PublicKeyCredentialCreationOptionsJSON / PublicKeyCredentialRequestOptionsJSON (WebAuthn level 3).
// Throws PasskeyFailure INVALID_OPTIONS for a request that is not well formed. What a kind of authenticator
// cannot serve is decided later (PasskeyRequests), when the kind is known.
enum PasskeyOptionsParser {
  static let es256 = -7
  static let preferenceValues = ["required", "preferred", "discouraged"]
  static let attestationValues = ["none", "direct", "indirect", "enterprise"]

  static func creation(json: String) throws -> PasskeyCreationOptions {
    let root = try object(json)

    guard let rp = root["rp"] as? [String: Any] else {
      throw PasskeyFailure.invalid("rp is missing")
    }
    let rpId = try string(rp["id"], "rp.id")

    guard let user = root["user"] as? [String: Any] else {
      throw PasskeyFailure.invalid("user is missing")
    }
    let userId = try bytes(user["id"], "user.id")
    if userId.count > 64 {
      throw PasskeyFailure.invalid("user.id is longer than 64 bytes")
    }
    let userName = try string(user["name"], "user.name")
    var displayName: String?
    if let value = user["displayName"], !(value is NSNull) {
      guard let text = value as? String else {
        throw PasskeyFailure.invalid("user.displayName is not a string")
      }
      displayName = text
    }

    let challenge = try bytes(root["challenge"], "challenge")

    // The algorithms of the "public-key" entries, in the order of the request. No list: ES256.
    var algorithms = [es256]
    if let params = root["pubKeyCredParams"], !(params is NSNull) {
      guard let list = params as? [Any] else {
        throw PasskeyFailure.invalid("pubKeyCredParams is not a list")
      }
      if !list.isEmpty {
        algorithms = list.compactMap { item in
          guard let entry = item as? [String: Any], (entry["type"] as? String) == "public-key" else { return nil }
          return integer(entry["alg"])
        }
      }
    }

    var userVerification: String?
    var residentKey: String?
    if let selection = root["authenticatorSelection"], !(selection is NSNull) {
      guard let selection = selection as? [String: Any] else {
        throw PasskeyFailure.invalid("authenticatorSelection is not an object")
      }
      userVerification = known(selection["userVerification"], preferenceValues)
      residentKey = known(selection["residentKey"], preferenceValues)
      // the older field: requireResidentKey true is residentKey "required"
      if residentKey == nil, let required = selection["requireResidentKey"] as? NSNumber,
         CFGetTypeID(required) == CFBooleanGetTypeID(), required.boolValue {
        residentKey = "required"
      }
    }

    let excludeCredentials = try descriptors(root["excludeCredentials"], "excludeCredentials")
    let extensions = try extensionsObject(root["extensions"])
    let prf = try prfInput(extensions, allowByCredential: false)

    return PasskeyCreationOptions(
      rpId: rpId,
      challenge: challenge,
      userId: userId,
      userName: userName,
      displayName: displayName,
      algorithms: algorithms,
      userVerification: userVerification,
      residentKey: residentKey,
      attestation: known(root["attestation"], attestationValues),
      excludeCredentials: excludeCredentials,
      prfRequested: prf.requested,
      prfEval: prf.eval,
      largeBlobSupport: try largeBlobSupport(extensions)
    )
  }

  static func request(json: String) throws -> PasskeyRequestOptions {
    let root = try object(json)

    let rpId = try string(root["rpId"], "rpId")
    let challenge = try bytes(root["challenge"], "challenge")
    let allowCredentials = try descriptors(root["allowCredentials"], "allowCredentials")
    let extensions = try extensionsObject(root["extensions"])
    let prf = try prfInput(extensions, allowByCredential: true)

    if !prf.byCredential.isEmpty {
      if allowCredentials.isEmpty {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential needs allowCredentials")
      }
      for credentialId in prf.byCredential.keys where !allowCredentials.contains(where: { $0.id == credentialId }) {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential has a credential that is not in allowCredentials")
      }
    }

    let largeBlob = try largeBlobOperation(extensions)
    if case .write = largeBlob, allowCredentials.count != 1 {
      throw PasskeyFailure.invalid("extensions.largeBlob.write needs allowCredentials with one credential")
    }

    return PasskeyRequestOptions(
      rpId: rpId,
      challenge: challenge,
      allowCredentials: allowCredentials,
      userVerification: known(root["userVerification"], preferenceValues),
      prfRequested: prf.requested,
      prfEval: prf.eval,
      prfEvalByCredential: prf.byCredential,
      largeBlob: largeBlob
    )
  }

  /* Helpers ==================================================================== */
  private static func object(_ json: String) throws -> [String: Any] {
    guard let data = json.data(using: .utf8),
          let parsed = try? JSONSerialization.jsonObject(with: data, options: []),
          let root = parsed as? [String: Any]
    else {
      throw PasskeyFailure.invalid("the options are not a JSON object")
    }
    return root
  }

  private static func string(_ value: Any?, _ name: String) throws -> String {
    guard let text = value as? String, !text.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is missing")
    }
    return text
  }

  private static func bytes(_ value: Any?, _ name: String) throws -> Data {
    guard let text = value as? String, !text.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is missing")
    }
    guard let data = PasskeyBase64Url.decode(text), !data.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is not base64url")
    }
    return data
  }

  // JSON numbers only: true and false are NSNumber too, and are not an algorithm
  private static func integer(_ value: Any?) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
      return nil
    }
    return number.intValue
  }

  // An unknown value counts as not given (WebAuthn: unknown enumeration values are ignored)
  private static func known(_ value: Any?, _ values: [String]) -> String? {
    guard let text = value as? String, values.contains(text) else {
      return nil
    }
    return text
  }

  // Entries of another type than "public-key" are ignored (WebAuthn)
  private static func descriptors(_ value: Any?, _ name: String) throws -> [PasskeyDescriptor] {
    guard let value = value, !(value is NSNull) else {
      return []
    }
    guard let list = value as? [Any] else {
      throw PasskeyFailure.invalid("\(name) is not a list")
    }
    var result: [PasskeyDescriptor] = []
    for item in list {
      guard let entry = item as? [String: Any] else {
        throw PasskeyFailure.invalid("\(name) has an entry that is not an object")
      }
      if (entry["type"] as? String) != "public-key" {
        continue
      }
      let transports = (entry["transports"] as? [Any])?.compactMap { $0 as? String } ?? []
      result.append(PasskeyDescriptor(id: try bytes(entry["id"], "\(name).id"), transports: transports))
    }
    return result
  }

  private static func extensionsObject(_ value: Any?) throws -> [String: Any] {
    guard let value = value, !(value is NSNull) else {
      return [:]
    }
    guard let extensions = value as? [String: Any] else {
      throw PasskeyFailure.invalid("extensions is not an object")
    }
    return extensions
  }

  private static func largeBlobObject(_ extensions: [String: Any]) throws -> [String: Any]? {
    guard let value = extensions["largeBlob"], !(value is NSNull) else {
      return nil
    }
    guard let largeBlob = value as? [String: Any] else {
      throw PasskeyFailure.invalid("extensions.largeBlob is not an object")
    }
    return largeBlob
  }

  private static func isGiven(_ value: Any?) -> Bool {
    return value != nil && !(value is NSNull)
  }

  // create: extensions.largeBlob.support. Without a value it is "preferred" (WebAuthn).
  private static func largeBlobSupport(_ extensions: [String: Any]) throws -> String? {
    guard let largeBlob = try largeBlobObject(extensions) else {
      return nil
    }
    if isGiven(largeBlob["read"]) || isGiven(largeBlob["write"]) {
      throw PasskeyFailure.invalid("extensions.largeBlob.read and .write are not allowed in create")
    }
    guard isGiven(largeBlob["support"]) else {
      return "preferred"
    }
    guard let support = largeBlob["support"] as? String, ["required", "preferred"].contains(support) else {
      throw PasskeyFailure.invalid("extensions.largeBlob.support is not required or preferred")
    }
    return support
  }

  // get: extensions.largeBlob.read (true) or .write (base64url), not both
  private static func largeBlobOperation(_ extensions: [String: Any]) throws -> PasskeyLargeBlobOperation? {
    guard let largeBlob = try largeBlobObject(extensions) else {
      return nil
    }
    if isGiven(largeBlob["support"]) {
      throw PasskeyFailure.invalid("extensions.largeBlob.support is not allowed in get")
    }
    var read = false
    if isGiven(largeBlob["read"]) {
      guard let value = largeBlob["read"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else {
        throw PasskeyFailure.invalid("extensions.largeBlob.read is not true or false")
      }
      read = value.boolValue
    }
    if isGiven(largeBlob["write"]) {
      if read {
        throw PasskeyFailure.invalid("extensions.largeBlob has read and write")
      }
      guard let text = largeBlob["write"] as? String, let data = PasskeyBase64Url.decode(text) else {
        throw PasskeyFailure.invalid("extensions.largeBlob.write is not base64url")
      }
      return .write(data)
    }
    return read ? .read : nil
  }

  private static func prfValues(_ value: Any?, _ name: String) throws -> PasskeyPrfValues {
    guard let entry = value as? [String: Any] else {
      throw PasskeyFailure.invalid("\(name) is not an object")
    }
    let first = try bytes(entry["first"], "\(name).first")
    var second: Data?
    if let value = entry["second"], !(value is NSNull) {
      second = try bytes(value, "\(name).second")
    }
    return PasskeyPrfValues(first: first, second: second)
  }

  private static func prfInput(
    _ extensions: [String: Any],
    allowByCredential: Bool
  ) throws -> (requested: Bool, eval: PasskeyPrfValues?, byCredential: [Data: PasskeyPrfValues]) {
    guard let value = extensions["prf"], !(value is NSNull) else {
      return (false, nil, [:])
    }
    guard let prf = value as? [String: Any] else {
      throw PasskeyFailure.invalid("extensions.prf is not an object")
    }

    var eval: PasskeyPrfValues?
    if let value = prf["eval"], !(value is NSNull) {
      eval = try prfValues(value, "extensions.prf.eval")
    }

    var byCredential: [Data: PasskeyPrfValues] = [:]
    if let value = prf["evalByCredential"], !(value is NSNull) {
      if !allowByCredential {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential is not allowed in create")
      }
      guard let map = value as? [String: Any] else {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential is not an object")
      }
      for (key, entry) in map {
        guard let credentialId = PasskeyBase64Url.decode(key), !credentialId.isEmpty else {
          throw PasskeyFailure.invalid("extensions.prf.evalByCredential has a key that is not base64url")
        }
        byCredential[credentialId] = try prfValues(entry, "extensions.prf.evalByCredential")
      }
    }

    return (true, eval, byCredential)
  }
}

/* Errors ==================================================================== */
enum PasskeyErrorMapper {
  static let authorizationErrorDomain = "com.apple.AuthenticationServices.AuthorizationError"

  // ASAuthorizationError has no own code for "no passkey for this request", "the app is not associated with the
  // domain" and "the association is not checked yet": the system reports them as canceled (1001) and failed
  // (1004).
  //
  // "No passkey" (a get): the system gives 1001 with a failure reason ("No credentials available for login.",
  // in the language of the device: "Geen inloggegevens beschikbaar." in Dutch). A user who closes the sheet, and
  // cancel(), give 1001 without a failure reason. So the rule is the failure reason, not its text.
  // The two domain texts came in English on a device in Dutch (iOS 26.5); only the text tells them apart.
  //
  // JS gets the raw values too (PasskeyErrorMapper.raw) and can correct this mapping (src/common/libs/passkey.ts).
  static func code(
    domain: String,
    code: Int,
    text: String,
    hasFailureReason: Bool = false,
    isAssertion: Bool = false
  ) -> String {
    guard domain == authorizationErrorDomain else {
      return PasskeyErrorCode.failed
    }
    let lower = text.lowercased()
    switch code {
    case 1001: // canceled
      if (isAssertion && hasFailureReason) || lower.contains("no credentials available") {
        return PasskeyErrorCode.noCredential
      }
      return PasskeyErrorCode.cancelled
    case 1004: // failed
      // just after an install the system has not read the association yet ("Unable to verify webcredentials
      // association of <app> with domain <domain>. Please try again in a few seconds.")
      if lower.contains("unable to verify webcredentials association") {
        return PasskeyErrorCode.domainCheckPending
      }
      return lower.contains("not associated with domain")
        ? PasskeyErrorCode.domainNotAssociated
        : PasskeyErrorCode.failed
    case 1006: // matchedExcludedCredential (iOS 18)
      return PasskeyErrorCode.credentialExcluded
    case 1010: // deviceNotConfiguredForPasskeyCreation (iOS 26)
      return PasskeyErrorCode.notConfigured
    default:
      return PasskeyErrorCode.failed
    }
  }

  // The text the mapping reads: the description and the failure reason of the error and of its underlying error
  static func text(_ error: NSError) -> String {
    let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError
    return [
      error.localizedDescription,
      error.localizedFailureReason ?? "",
      underlying?.localizedDescription ?? "",
      underlying?.localizedFailureReason ?? "",
    ].joined(separator: " ")
  }

  // The raw values of a system error, for JS (the "native" field of a PasskeyError). JSON values only.
  //   { platform: "ios", domain, code, description, failureReason?, debugDescription?,
  //     userInfo: { <key>: text | number | error | list },       every other entry of the error's userInfo
  //     underlying?: <the same shape, without platform>,         NSUnderlyingErrorKey, to a depth of 4
  //     underlyingErrors?: [ <the same shape> ] }                NSMultipleUnderlyingErrorsKey
  // No value of a request or a result is in a system error; long texts are cut.
  static let maxText = 500
  static let maxEntries = 30
  static let maxDepth = 4

  static func raw(_ error: NSError) -> [String: Any] {
    var result = values(error, depth: 0)
    result["platform"] = "ios"
    return result
  }

  private static func cut(_ text: String) -> String {
    return text.count > maxText ? String(text.prefix(maxText)) + "…" : text
  }

  private static func values(_ error: NSError, depth: Int) -> [String: Any] {
    var result: [String: Any] = [
      "domain": error.domain,
      "code": error.code,
      "description": cut(error.localizedDescription),
    ]
    if let failureReason = error.localizedFailureReason {
      result["failureReason"] = cut(failureReason)
    }
    if let debug = error.userInfo[NSDebugDescriptionErrorKey] as? String {
      result["debugDescription"] = cut(debug)
    }
    guard depth < maxDepth else {
      return result
    }
    if let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError {
      result["underlying"] = values(underlying, depth: depth + 1)
    }
    if #available(iOS 14.5, *), let many = error.userInfo[NSMultipleUnderlyingErrorsKey] as? [NSError], !many.isEmpty {
      result["underlyingErrors"] = many.prefix(maxEntries).map { values($0, depth: depth + 1) }
    }

    // the other entries, in a form JSON can hold
    var info: [String: Any] = [:]
    var skip: Set<String> = [
      NSUnderlyingErrorKey, NSLocalizedDescriptionKey, NSLocalizedFailureReasonErrorKey, NSDebugDescriptionErrorKey,
    ]
    if #available(iOS 14.5, *) {
      skip.insert(NSMultipleUnderlyingErrorsKey)
    }
    for key in error.userInfo.keys.sorted() where !skip.contains(key) {
      if info.count >= maxEntries {
        break
      }
      if let value = safe(error.userInfo[key], depth: depth + 1) {
        info[key] = value
      }
    }
    if !info.isEmpty {
      result["userInfo"] = info
    }
    return result
  }

  // A text, a number, an error, a URL, or a list of these. Anything else is left out.
  private static func safe(_ value: Any?, depth: Int) -> Any? {
    switch value {
    case let text as String:
      return cut(text)
    case let number as NSNumber:
      return number
    case let url as URL:
      return cut(url.absoluteString)
    case let error as NSError:
      return depth <= maxDepth ? values(error, depth: depth) : nil
    case let list as [Any]:
      return depth <= maxDepth ? list.prefix(maxEntries).compactMap { safe($0, depth: depth + 1) } : nil
    default:
      return nil
    }
  }
}

/* Responses ==================================================================== */
struct PasskeyExtensionResults {
  var prfEnabled: Bool?
  var prfResults: PasskeyPrfValues?
  // create: the passkey can hold a blob
  var largeBlobSupported: Bool?
  // get, read: the blob (nil: the passkey has none)
  var largeBlobRead = false
  var largeBlob: Data?
  // get, write: the blob was written
  var largeBlobWritten: Bool?
  // Extensions of the request that were not sent to the kind of authenticator that answered, because it cannot
  // do them on this OS version ("prf", "largeBlob"). Not a WebAuthn field.
  var skipped: [String] = []
}

// RegistrationResponseJSON / AuthenticationResponseJSON (WebAuthn level 3), as a JSON string.
enum PasskeyResponseBuilder {
  static func registration(
    credentialId: Data,
    clientDataJSON: Data,
    attestationObject: Data,
    attachment: String?,
    transports: [String],
    extensions: PasskeyExtensionResults
  ) -> String? {
    let id = PasskeyBase64Url.encode(credentialId)
    var response: [String: Any] = [
      "clientDataJSON": PasskeyBase64Url.encode(clientDataJSON),
      "attestationObject": PasskeyBase64Url.encode(attestationObject),
    ]
    if !transports.isEmpty {
      response["transports"] = transports
    }
    var result: [String: Any] = [
      "id": id,
      "rawId": id,
      "type": "public-key",
      "response": response,
      "clientExtensionResults": extensionResults(extensions),
    ]
    if let attachment = attachment {
      result["authenticatorAttachment"] = attachment
    }
    if !extensions.skipped.isEmpty {
      result["skippedExtensions"] = extensions.skipped
    }
    return serialize(result)
  }

  static func assertion(
    credentialId: Data,
    clientDataJSON: Data,
    authenticatorData: Data,
    signature: Data,
    userHandle: Data?,
    attachment: String?,
    extensions: PasskeyExtensionResults
  ) -> String? {
    let id = PasskeyBase64Url.encode(credentialId)
    var response: [String: Any] = [
      "clientDataJSON": PasskeyBase64Url.encode(clientDataJSON),
      "authenticatorData": PasskeyBase64Url.encode(authenticatorData),
      "signature": PasskeyBase64Url.encode(signature),
    ]
    if let userHandle = userHandle, !userHandle.isEmpty {
      response["userHandle"] = PasskeyBase64Url.encode(userHandle)
    }
    var result: [String: Any] = [
      "id": id,
      "rawId": id,
      "type": "public-key",
      "response": response,
      "clientExtensionResults": extensionResults(extensions),
    ]
    if let attachment = attachment {
      result["authenticatorAttachment"] = attachment
    }
    if !extensions.skipped.isEmpty {
      result["skippedExtensions"] = extensions.skipped
    }
    return serialize(result)
  }

  private static func extensionResults(_ extensions: PasskeyExtensionResults) -> [String: Any] {
    var result: [String: Any] = [:]

    var prf: [String: Any] = [:]
    if let prfEnabled = extensions.prfEnabled {
      prf["enabled"] = prfEnabled
    }
    if let prfResults = extensions.prfResults {
      var results: [String: Any] = ["first": PasskeyBase64Url.encode(prfResults.first)]
      if let second = prfResults.second {
        results["second"] = PasskeyBase64Url.encode(second)
      }
      prf["results"] = results
    }
    if !prf.isEmpty {
      result["prf"] = prf
    }

    var largeBlob: [String: Any] = [:]
    if let supported = extensions.largeBlobSupported {
      largeBlob["supported"] = supported
    }
    if let blob = extensions.largeBlob {
      largeBlob["blob"] = PasskeyBase64Url.encode(blob)
    }
    if let written = extensions.largeBlobWritten {
      largeBlob["written"] = written
    }
    // a read of a passkey without a blob gives an empty largeBlob object (WebAuthn: blob is not there)
    if !largeBlob.isEmpty || extensions.largeBlobRead {
      result["largeBlob"] = largeBlob
    }

    return result
  }

  private static func serialize(_ value: [String: Any]) -> String? {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: []) else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }
}

// How much a request needs the largeBlob extension
enum PasskeyLargeBlobNeed: Equatable {
  case none
  // create: support "preferred"
  case preferred
  // create: support "required"
  case required
  // get: read or write
  case readOrWrite
}

// Which extensions go to which kind of authenticator, and which were left out
struct PasskeyExtensionPlan: Equatable {
  var platformPrf = false
  var platformLargeBlob = false
  var securityKeyPrf = false
  var platformSkipped: [String] = []
  var securityKeySkipped: [String] = []
}

/* What an OS version can do ==================================================================== */
// The checks before a sheet: what the asked kinds of authenticator can do on this OS version. The versions are
// values, so that a test can ask for another OS version than the one it runs on.
struct PasskeyCapabilities: Equatable {
  // extensions of a platform passkey
  let platformPrf: Bool
  let platformLargeBlob: Bool
  // PRF of a security key
  let securityKeyPrf: Bool

  static var current: PasskeyCapabilities {
    var prf = false
    var largeBlob = false
    var securityKeyPrf = false
    if #available(iOS 18.0, *) { prf = true }
    if #available(iOS 17.0, *) { largeBlob = true }
    if #available(iOS 26.4, *) { securityKeyPrf = true }
    return PasskeyCapabilities(platformPrf: prf, platformLargeBlob: largeBlob, securityKeyPrf: securityKeyPrf)
  }

  // What to do with the extensions of a request.
  //
  // strict ("fail", the default): every kind of authenticator that is asked for must be able to do every
  // extension that is asked for, or the request ends before a sheet (PRF_NOT_SUPPORTED, LARGE_BLOB_NOT_SUPPORTED):
  // a flow that needs the extension then never ends with a passkey without it.
  // lenient ("skip"): each kind gets the extensions it can do; the result names the ones that were left out for
  // the kind that answered (skippedExtensions).
  // Two cases do not follow the setting, as WebAuthn says: largeBlob support "preferred" is always lenient, and
  // largeBlob support "required" is always strict.
  func plan(
    authenticators: PasskeyAuthenticators,
    prf: Bool,
    largeBlob: PasskeyLargeBlobNeed,
    lenient: Bool
  ) throws -> PasskeyExtensionPlan {
    var plan = PasskeyExtensionPlan()

    if prf {
      plan.platformPrf = authenticators.includesPlatform && platformPrf
      plan.securityKeyPrf = authenticators.includesSecurityKey && securityKeyPrf
      if authenticators.includesPlatform && !platformPrf {
        if !lenient {
          throw PasskeyFailure(code: PasskeyErrorCode.prfNotSupported, message: "The PRF extension needs iOS 18 or later")
        }
        plan.platformSkipped.append("prf")
      }
      if authenticators.includesSecurityKey && !securityKeyPrf {
        if !lenient {
          throw PasskeyFailure(
            code: PasskeyErrorCode.prfNotSupported,
            message: "The PRF extension of a security key needs iOS 26.4 or later"
          )
        }
        plan.securityKeySkipped.append("prf")
      }
    }

    if largeBlob != .none {
      let skip = largeBlob == .preferred || (lenient && largeBlob != .required)
      plan.platformLargeBlob = authenticators.includesPlatform && platformLargeBlob
      if authenticators.includesSecurityKey {
        if !skip {
          throw PasskeyFailure(
            code: PasskeyErrorCode.largeBlobNotSupported,
            message: "iOS has no largeBlob extension for a security key"
          )
        }
        plan.securityKeySkipped.append("largeBlob")
      }
      if authenticators.includesPlatform && !platformLargeBlob {
        if !skip {
          throw PasskeyFailure(
            code: PasskeyErrorCode.largeBlobNotSupported,
            message: "The largeBlob extension needs iOS 17 or later"
          )
        }
        plan.platformSkipped.append("largeBlob")
      }
    }
    return plan
  }

  // Apple platform passkeys are ES256 only. True: make the platform request.
  static func platformCanServe(_ options: PasskeyCreationOptions, _ authenticators: PasskeyAuthenticators) throws -> Bool {
    guard authenticators.includesPlatform else {
      return false
    }
    if options.algorithms.contains(PasskeyOptionsParser.es256) {
      return true
    }
    if authenticators == .platform {
      throw PasskeyFailure.notSupported("pubKeyCredParams has no ES256 (-7)")
    }
    // any: the security key request stays
    return false
  }

  static func securityKeyCanServe(_ options: PasskeyCreationOptions, _ authenticators: PasskeyAuthenticators) throws -> Bool {
    guard authenticators.includesSecurityKey else {
      return false
    }
    if options.algorithms.isEmpty {
      throw PasskeyFailure.notSupported("pubKeyCredParams has no public-key algorithm")
    }
    return true
  }
}

/* Requests ==================================================================== */
@available(iOS 16.0, *)
enum PasskeyRequests {
  static func userVerification(_ value: String?) -> ASAuthorizationPublicKeyCredentialUserVerificationPreference? {
    switch value {
    case "required": return .required
    case "preferred": return .preferred
    case "discouraged": return .discouraged
    default: return nil
    }
  }

  static func residentKey(_ value: String?) -> ASAuthorizationPublicKeyCredentialResidentKeyPreference? {
    switch value {
    case "required": return .required
    case "preferred": return .preferred
    case "discouraged": return .discouraged
    default: return nil
    }
  }

  static func attestation(_ value: String?) -> ASAuthorizationPublicKeyCredentialAttestationKind? {
    switch value {
    case "none": return ASAuthorizationPublicKeyCredentialAttestationKind.none
    case "direct": return .direct
    case "indirect": return .indirect
    case "enterprise": return .enterprise
    default: return nil
    }
  }

  // WebAuthn transport names to the ones of a security key. None that a security key has: all of them.
  static func transports(_ names: [String]) -> [ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport] {
    var result: [ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport] = []
    for name in names {
      switch name {
      case "usb": result.append(.usb)
      case "nfc": result.append(.nfc)
      case "ble": result.append(.bluetooth)
      default: break
      }
    }
    return result.isEmpty ? ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport.allSupported : result
  }

  static func transportName(_ transport: ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport) -> String {
    switch transport {
    case .usb: return "usb"
    case .nfc: return "nfc"
    case .bluetooth: return "ble"
    default: return transport.rawValue
    }
  }

  static func securityKeyDescriptors(
    _ descriptors: [PasskeyDescriptor]
  ) -> [ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor] {
    return descriptors.map {
      ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor(credentialID: $0.id, transports: transports($0.transports))
    }
  }

  static func platformRegistration(_ options: PasskeyCreationOptions, _ plan: PasskeyExtensionPlan) -> ASAuthorizationRequest {
    let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
    let request = provider.createCredentialRegistrationRequest(
      challenge: options.challenge,
      name: options.userName,
      userID: options.userId
    )
    if let displayName = options.displayName {
      request.displayName = displayName
    }
    if let preference = userVerification(options.userVerification) {
      request.userVerificationPreference = preference
    }
    if #available(iOS 17.4, *), !options.excludeCredentials.isEmpty {
      request.excludedCredentials = options.excludeCredentials.map {
        ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0.id)
      }
    }
    if #available(iOS 17.0, *), plan.platformLargeBlob, let support = options.largeBlobSupport {
      request.largeBlob = support == "required" ? .supportRequired : .supportPreferred
    }
    if #available(iOS 18.0, *), plan.platformPrf, options.prfRequested {
      if let eval = options.prfEval {
        request.prf = .inputValues(.init(saltInput1: eval.first, saltInput2: eval.second))
      } else {
        request.prf = .checkForSupport
      }
    }
    return request
  }

  static func securityKeyRegistration(_ options: PasskeyCreationOptions, _ plan: PasskeyExtensionPlan) -> ASAuthorizationRequest {
    let provider = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
    let request = provider.createCredentialRegistrationRequest(
      challenge: options.challenge,
      displayName: options.displayName ?? options.userName,
      name: options.userName,
      userID: options.userId
    )
    request.credentialParameters = options.algorithms.map {
      ASAuthorizationPublicKeyCredentialParameters(algorithm: ASCOSEAlgorithmIdentifier(rawValue: $0))
    }
    if !options.excludeCredentials.isEmpty {
      request.excludedCredentials = securityKeyDescriptors(options.excludeCredentials)
    }
    if let preference = userVerification(options.userVerification) {
      request.userVerificationPreference = preference
    }
    if let preference = residentKey(options.residentKey) {
      request.residentKeyPreference = preference
    }
    if let kind = attestation(options.attestation) {
      request.attestationPreference = kind
    }
    if #available(iOS 26.4, *), plan.securityKeyPrf, options.prfRequested {
      if let eval = options.prfEval {
        request.prf = .inputValues(.init(saltInput1: eval.first, saltInput2: eval.second))
      } else {
        request.prf = .checkForSupport
      }
    }
    return request
  }

  @available(iOS 18.0, *)
  static func prfAssertionInput(_ options: PasskeyRequestOptions) -> ASAuthorizationPublicKeyCredentialPRFAssertionInput? {
    var byCredential: [Data: ASAuthorizationPublicKeyCredentialPRFAssertionInput.InputValues] = [:]
    for (credentialId, values) in options.prfEvalByCredential {
      byCredential[credentialId] = .init(saltInput1: values.first, saltInput2: values.second)
    }
    if let eval = options.prfEval {
      return .inputValues(
        .init(saltInput1: eval.first, saltInput2: eval.second),
        perCredentialInputValues: byCredential.isEmpty ? nil : byCredential
      )
    }
    return byCredential.isEmpty ? nil : .perCredentialInputValues(byCredential)
  }

  static func platformAssertion(_ options: PasskeyRequestOptions, _ plan: PasskeyExtensionPlan) -> ASAuthorizationRequest {
    let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
    let request = provider.createCredentialAssertionRequest(challenge: options.challenge)
    if !options.allowCredentials.isEmpty {
      request.allowedCredentials = options.allowCredentials.map {
        ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0.id)
      }
    }
    if let preference = userVerification(options.userVerification) {
      request.userVerificationPreference = preference
    }
    if #available(iOS 17.0, *), plan.platformLargeBlob, let operation = options.largeBlob {
      switch operation {
      case .read: request.largeBlob = .read
      case let .write(data): request.largeBlob = .write(data)
      }
    }
    if #available(iOS 18.0, *), plan.platformPrf, options.prfRequested {
      request.prf = prfAssertionInput(options)
    }
    return request
  }

  static func securityKeyAssertion(_ options: PasskeyRequestOptions, _ plan: PasskeyExtensionPlan) -> ASAuthorizationRequest {
    let provider = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
    let request = provider.createCredentialAssertionRequest(challenge: options.challenge)
    if !options.allowCredentials.isEmpty {
      request.allowedCredentials = securityKeyDescriptors(options.allowCredentials)
    }
    if let preference = userVerification(options.userVerification) {
      request.userVerificationPreference = preference
    }
    if #available(iOS 26.4, *), plan.securityKeyPrf, options.prfRequested {
      request.prf = prfAssertionInput(options)
    }
    return request
  }
}

/* One request at a time ==================================================================== */
typealias PasskeyCompletion = (_ response: String?, _ code: String?, _ message: String?, _ native: [String: Any]?) -> Void

// The promise of one create or get. It is answered once.
final class PasskeyPending {
  fileprivate let completion: PasskeyCompletion
  // the module instance that started the request: after a reload of JS only that instance ends it
  private(set) weak var owner: AnyObject?
  private(set) var settled = false
  // set when the module itself ends the request (cancel(), the time limit): the error value JS gets
  fileprivate(set) var endCode: String?
  fileprivate var endMessage: String?
  // runs when the request has its answer (the owner lets go of the system objects)
  var onSettled: (() -> Void)?
  // The timers of this request (time limit, close grace): stopped when the request has its answer. A stopped
  // timer keeps its block until its time is over, so a block must not hold the request (use [weak pending]):
  // then the request, its promise and the system objects are free at once.
  private var timers: [DispatchWorkItem] = []

  // Runs the task after the delay, unless the request has its answer by then. The task must not hold the request.
  func later(_ delay: TimeInterval, _ task: @escaping () -> Void) {
    guard !settled else {
      return
    }
    let item = DispatchWorkItem(block: task)
    timers.append(item)
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
  }

  // The time limit of this request. `onTime` gets the request when the time is over and the request is still
  // there. The timer does not hold the request: this function is the one place that makes that timer, so that
  // the test of "a timer does not keep the request alive" runs the same code as the module.
  func startTimeLimit(_ seconds: TimeInterval, onTime: @escaping (PasskeyPending) -> Void) {
    later(seconds) { [weak self] in
      guard let pending = self else {
        return
      }
      onTime(pending)
    }
  }

  fileprivate func stopTimers() {
    timers.forEach { $0.cancel() }
    timers.removeAll()
  }

  var timersWaiting: Int {
    return timers.filter { !$0.isCancelled }.count
  }

  fileprivate init(completion: @escaping PasskeyCompletion, owner: AnyObject?) {
    self.completion = completion
    self.owner = owner
  }

  fileprivate func settle() -> Bool {
    if settled {
      return false
    }
    settled = true
    return true
  }
}

// The open request of the module: at most one. Main thread only. No system type in here, so that a test can
// drive it: the answers of the system, a cancel, a time limit, a system that never answers, a late answer.
final class PasskeyRequestSlot {
  private(set) var current: PasskeyPending?

  // nil: another request is open (IN_PROGRESS)
  func begin(_ completion: @escaping PasskeyCompletion, owner: AnyObject? = nil) -> PasskeyPending? {
    if current != nil {
      return nil
    }
    let pending = PasskeyPending(completion: completion, owner: owner)
    current = pending
    return pending
  }

  // The answer of a request, given to JS once. An answer for a request that already has one (a late callback of
  // the system, after a forced end) is dropped, and it does not touch a newer request.
  @discardableResult
  func finish(_ pending: PasskeyPending, response: String?, code: String?, message: String?, native: [String: Any]?) -> Bool {
    guard pending.settle() else {
      return false
    }
    if current === pending {
      current = nil
    }
    pending.stopTimers()
    pending.onSettled?()
    pending.onSettled = nil
    // an error after the module asked for the end is that end (CANCELLED, TIMED_OUT), with the raw system values
    // and a mark: the module decided this error value, JS must not read another one from the raw values
    if response == nil, let endCode = pending.endCode {
      var values = native ?? ["platform": "ios"]
      values["endedBy"] = "module"
      pending.completion(nil, endCode, pending.endMessage ?? message, values)
    } else {
      pending.completion(response, code, message, native)
    }
    return true
  }

  // The module ends a request: cancel() or the time limit. It acts on this request only: a request that has its
  // answer, or that is not the open one, is left alone (a time limit that fires late cannot end a newer request).
  // `close` asks the system to close its sheet; the system then answers the request ("canceled"). When no answer
  // comes, `later` runs the forced end: the request is answered with `code` and the slot is free again, so that a
  // system that never answers cannot block every later request.
  // .ended: the end is asked (now, or before). .nothingOpen: this request is not open.
  @discardableResult
  func end(
    _ pending: PasskeyPending?,
    code: String,
    message: String,
    close: () -> Void,
    later: (@escaping () -> Void) -> Void
  ) -> PasskeyEndResult {
    guard let pending = pending, current === pending, !pending.settled else {
      return .nothingOpen
    }
    if pending.endCode != nil {
      return .ended
    }
    pending.endCode = code
    pending.endMessage = message
    close()
    later { [weak self, weak pending] in
      guard let pending = pending else {
        return
      }
      _ = self?.finish(pending, response: nil, code: code, message: message, native: nil)
    }
    return .ended
  }

  // The open request, when this module instance started it. After a reload of JS the old instance ends its own
  // request only: a request that the new JS side has started by then is not touched.
  func current(of owner: AnyObject) -> PasskeyPending? {
    guard let pending = current, pending.owner === owner else {
      return nil
    }
    return pending
  }
}

// What the module did when it was asked to end a request: the value cancel() gives to JS. iOS can always close
// its sheet, so the Android values CANNOT_CLOSE and FORCED do not occur here.
enum PasskeyEndResult: String {
  case ended = "ENDED"
  case nothingOpen = "NOTHING_OPEN"
}

/* Authorization ==================================================================== */
// Keeps the controller and itself alive until the request has its answer. Main thread only.
@available(iOS 16.0, *)
final class PasskeyAuthorization: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding {
  static let slot = PasskeyRequestSlot()
  // how long the system gets to answer after the module asked it to close the sheet
  static let closeGrace: TimeInterval = 1.0
  private static var active: PasskeyAuthorization?

  private let pending: PasskeyPending
  private let window: UIWindow
  // a get (true) or a create (false)
  private let isAssertion: Bool
  private let plan: PasskeyExtensionPlan
  private var controller: ASAuthorizationController?

  private init(pending: PasskeyPending, window: UIWindow, isAssertion: Bool, plan: PasskeyExtensionPlan) {
    self.pending = pending
    self.window = window
    self.isAssertion = isAssertion
    self.plan = plan
  }

  static func start(
    requests: [ASAuthorizationRequest],
    isAssertion: Bool,
    plan: PasskeyExtensionPlan,
    preferImmediatelyAvailable: Bool,
    timeout: TimeInterval?,
    owner: AnyObject?,
    completion: @escaping PasskeyCompletion
  ) {
    guard let window = keyWindow() else {
      completion(nil, PasskeyErrorCode.failed, "No window to show the passkey sheet in", nil)
      return
    }
    guard let pending = slot.begin(completion, owner: owner) else {
      completion(nil, PasskeyErrorCode.inProgress, "Another passkey request is open", nil)
      return
    }

    let authorization = PasskeyAuthorization(pending: pending, window: window, isAssertion: isAssertion, plan: plan)
    let controller = ASAuthorizationController(authorizationRequests: requests)
    controller.delegate = authorization
    controller.presentationContextProvider = authorization
    authorization.controller = controller
    active = authorization
    pending.onSettled = { [weak authorization] in
      // let go of the controller; a late callback of it finds a request that has its answer
      authorization?.controller = nil
      if active === authorization {
        active = nil
      }
    }

    if preferImmediatelyAvailable {
      controller.performRequests(options: .preferImmediatelyAvailableCredentials)
    } else {
      controller.performRequests()
    }

    // the time limit of JS: for a sheet that stays open, and for a system that never answers
    if let timeout = timeout, timeout > 0 {
      pending.startTimeLimit(timeout) { pending in
        // its own request only: a newer request is not touched
        end(pending, code: PasskeyErrorCode.timedOut, message: "No answer within the time limit")
      }
    }
  }

  // Ends a request from the module's side: the open one (cancel()), or the one of a time limit.
  @discardableResult
  static func end(_ pending: PasskeyPending?, code: String, message: String) -> PasskeyEndResult {
    return slot.end(
      pending,
      code: code,
      message: message,
      close: { active?.controller?.cancel() },
      later: { forcedEnd in pending?.later(closeGrace, forcedEnd) }
    )
  }

  // A reload of JS ended the module instance `owner`. Its open request has nobody to answer: it is ended as by
  // cancel(). The system is asked to close the sheet first; the controller and the slot are kept until the system
  // answers, or 1 second (closeGrace). A call of the new JS side inside that time gets IN_PROGRESS.
  static func abandon(owner: AnyObject) {
    end(slot.current(of: owner), code: PasskeyErrorCode.cancelled, message: "The app reloaded")
  }

  private static func keyWindow() -> UIWindow? {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive }
      .flatMap { $0.windows }
    // not a window that can never be the key window (the screenshot cover at the back)
    return windows.first { $0.isKeyWindow } ?? windows.first { $0.canBecomeKey }
  }

  private func finish(_ response: String?, _ code: String?, _ message: String?, _ native: [String: Any]? = nil) {
    PasskeyAuthorization.slot.finish(pending, response: response, code: code, message: message, native: native)
  }

  private func finishWith(_ response: String?) {
    if let response = response {
      finish(response, nil, nil)
    } else {
      finish(nil, PasskeyErrorCode.failed, "The response could not be written as JSON")
    }
  }

  private static func data(_ key: SymmetricKey) -> Data {
    return key.withUnsafeBytes { Data($0) }
  }

  @available(iOS 18.0, *)
  private static func values(_ output: ASAuthorizationPublicKeyCredentialPRFAssertionOutput) -> PasskeyPrfValues {
    return PasskeyPrfValues(first: data(output.first), second: output.second.map { data($0) })
  }

  @available(iOS 18.0, *)
  private static func add(_ output: ASAuthorizationPublicKeyCredentialPRFRegistrationOutput, to results: inout PasskeyExtensionResults) {
    results.prfEnabled = output.isSupported
    if let first = output.first {
      results.prfResults = PasskeyPrfValues(first: data(first), second: output.second.map { data($0) })
    }
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    return window
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    switch authorization.credential {
    case let credential as ASAuthorizationPlatformPublicKeyCredentialRegistration:
      var attachment: String?
      if #available(iOS 16.6, *) {
        attachment = credential.attachment == .platform ? "platform" : "cross-platform"
      }
      var extensions = PasskeyExtensionResults()
      extensions.skipped = plan.platformSkipped
      if #available(iOS 17.0, *), let largeBlob = credential.largeBlob {
        extensions.largeBlobSupported = largeBlob.isSupported
      }
      if #available(iOS 18.0, *), let prf = credential.prf {
        PasskeyAuthorization.add(prf, to: &extensions)
      }
      finishRegistration(credential, attachment: attachment, transports: ["internal", "hybrid"], extensions: extensions)

    case let credential as ASAuthorizationSecurityKeyPublicKeyCredentialRegistration:
      var transports: [String] = []
      if #available(iOS 17.5, *) {
        transports = credential.transports.map { PasskeyRequests.transportName($0) }
      }
      var extensions = PasskeyExtensionResults()
      extensions.skipped = plan.securityKeySkipped
      if #available(iOS 26.4, *), let prf = credential.prf {
        PasskeyAuthorization.add(prf, to: &extensions)
      }
      finishRegistration(credential, attachment: "cross-platform", transports: transports, extensions: extensions)

    case let credential as ASAuthorizationPlatformPublicKeyCredentialAssertion:
      var attachment: String?
      if #available(iOS 16.6, *) {
        attachment = credential.attachment == .platform ? "platform" : "cross-platform"
      }
      var extensions = PasskeyExtensionResults()
      extensions.skipped = plan.platformSkipped
      if #available(iOS 17.0, *), let largeBlob = credential.largeBlob {
        switch largeBlob.result {
        case let .read(data):
          extensions.largeBlobRead = true
          extensions.largeBlob = data
        case let .write(success):
          extensions.largeBlobWritten = success
        @unknown default:
          break
        }
      }
      if #available(iOS 18.0, *), let prf = credential.prf {
        extensions.prfResults = PasskeyAuthorization.values(prf)
      }
      finishAssertion(credential, attachment: attachment, extensions: extensions)

    case let credential as ASAuthorizationSecurityKeyPublicKeyCredentialAssertion:
      var extensions = PasskeyExtensionResults()
      extensions.skipped = plan.securityKeySkipped
      if #available(iOS 26.4, *), let prf = credential.prf {
        extensions.prfResults = PasskeyAuthorization.values(prf)
      }
      finishAssertion(credential, attachment: "cross-platform", extensions: extensions)

    default:
      finish(nil, PasskeyErrorCode.failed, "The system gave another kind of credential")
    }
  }

  private func finishRegistration(
    _ credential: ASAuthorizationPublicKeyCredentialRegistration,
    attachment: String?,
    transports: [String],
    extensions: PasskeyExtensionResults
  ) {
    guard let attestationObject = credential.rawAttestationObject else {
      finish(nil, PasskeyErrorCode.failed, "The system gave no attestation object")
      return
    }
    finishWith(PasskeyResponseBuilder.registration(
      credentialId: credential.credentialID,
      clientDataJSON: credential.rawClientDataJSON,
      attestationObject: attestationObject,
      attachment: attachment,
      transports: transports,
      extensions: extensions
    ))
  }

  private func finishAssertion(
    _ credential: ASAuthorizationPublicKeyCredentialAssertion,
    attachment: String?,
    extensions: PasskeyExtensionResults
  ) {
    let authenticatorData: Data? = credential.rawAuthenticatorData
    let signature: Data? = credential.signature
    let userHandle: Data? = credential.userID
    guard let authenticatorData = authenticatorData, let signature = signature else {
      finish(nil, PasskeyErrorCode.failed, "The system gave no signature")
      return
    }
    finishWith(PasskeyResponseBuilder.assertion(
      credentialId: credential.credentialID,
      clientDataJSON: credential.rawClientDataJSON,
      authenticatorData: authenticatorData,
      signature: signature,
      userHandle: userHandle,
      attachment: attachment,
      extensions: extensions
    ))
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    let nsError = error as NSError
    let code = PasskeyErrorMapper.code(
      domain: nsError.domain,
      code: nsError.code,
      text: PasskeyErrorMapper.text(nsError),
      hasFailureReason: !(nsError.localizedFailureReason ?? "").isEmpty,
      isAssertion: isAssertion
    )
    finish(
      nil,
      code,
      "\(nsError.domain) \(nsError.code): \(nsError.localizedDescription)",
      PasskeyErrorMapper.raw(nsError)
    )
  }
}

/* Entry points (called by PasskeyModule.m) ==================================================================== */
// The settings of a request: values JS gives next to the WebAuthn options.
struct PasskeySettings: Equatable {
  let authenticators: PasskeyAuthenticators
  let preferImmediatelyAvailable: Bool
  // seconds; nil: no time limit
  let timeout: TimeInterval?
  // "skip": an extension that a kind of authenticator cannot do is left out for that kind (see plan)
  let lenientExtensions: Bool

  init(_ settings: [String: Any]?) {
    authenticators = PasskeyAuthenticators.from(settings)
    preferImmediatelyAvailable = PasskeySettings.bool(settings?["preferImmediatelyAvailable"])
    timeout = PasskeySettings.timeLimit(PasskeySettings.number(settings?["timeoutMs"]))
    lenientExtensions = (settings?["unsupportedExtensions"] as? String) == "skip"
  }

  // 24 hours
  static let maxTimeLimitMs: Double = 24 * 60 * 60 * 1000

  // The time limit JS gave (milliseconds), in seconds: nil for no limit (no number, not above 0), else 1 ms to
  // 24 hours. A value below 1 ms is 1 ms, not "no limit".
  static func timeLimit(_ milliseconds: Double?) -> TimeInterval? {
    guard let milliseconds = milliseconds, !milliseconds.isNaN, milliseconds > 0 else {
      return nil
    }
    return min(max(milliseconds.rounded(), 1), maxTimeLimitMs) / 1000.0
  }

  private static func bool(_ value: Any?) -> Bool {
    guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else {
      return false
    }
    return number.boolValue
  }

  private static func number(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
      return nil
    }
    return number.doubleValue
  }
}

@objc class Passkey: NSObject {
  // Passkeys (in the passkey provider of the device, and on a security key): iOS 16 and later. The deployment
  // target is iOS 15.
  @objc static func isSupported() -> Bool {
    if #available(iOS 16.0, *) {
      return true
    }
    return false
  }

  // The PRF extension of a platform passkey: iOS 18 and later.
  @objc static func isPrfSupported() -> Bool {
    return isSupported() && PasskeyCapabilities.current.platformPrf
  }

  // The largeBlob extension of a platform passkey: iOS 17 and later.
  @objc static func isLargeBlobSupported() -> Bool {
    return isSupported() && PasskeyCapabilities.current.platformLargeBlob
  }

  // Close the system sheet of an open create or get; that call then ends with CANCELLED, also when the system
  // does not answer. The completion gets "ENDED", or "NOTHING_OPEN" when no request is open.
  @objc static func cancel(_ completion: @escaping (String) -> Void) {
    guard #available(iOS 16.0, *) else {
      completion(PasskeyEndResult.nothingOpen.rawValue)
      return
    }
    DispatchQueue.main.async {
      let result = PasskeyAuthorization.end(
        PasskeyAuthorization.slot.current,
        code: PasskeyErrorCode.cancelled,
        message: "Cancelled by the app"
      )
      completion(result.rawValue)
    }
  }

  // The JS side of this module instance is gone (a reload): end the request that this instance started.
  @objc static func invalidate(_ owner: AnyObject) {
    guard #available(iOS 16.0, *) else {
      return
    }
    let work = { PasskeyAuthorization.abandon(owner: owner) }
    if Thread.isMainThread {
      work()
    } else {
      DispatchQueue.main.async(execute: work)
    }
  }

  private static func fail(_ error: Error, _ completion: PasskeyCompletion) {
    if let failure = error as? PasskeyFailure {
      completion(nil, failure.code, failure.message, nil)
    } else {
      completion(nil, PasskeyErrorCode.invalidOptions, "The options could not be read", nil)
    }
  }

  // settings: { authenticators: "platform" (default) | "security-key" | "any", timeoutMs: number,
  //             unsupportedExtensions: "fail" (default) | "skip" }
  @objc static func create(
    _ json: String,
    settings: [String: Any]?,
    owner: AnyObject?,
    completion: @escaping PasskeyCompletion
  ) {
    guard #available(iOS 16.0, *) else {
      completion(nil, PasskeyErrorCode.notSupported, "Passkeys need iOS 16 or later", nil)
      return
    }

    let values = PasskeySettings(settings)
    let options: PasskeyCreationOptions
    let platform: Bool
    let securityKey: Bool
    let plan: PasskeyExtensionPlan
    do {
      options = try PasskeyOptionsParser.creation(json: json)
      platform = try PasskeyCapabilities.platformCanServe(options, values.authenticators)
      securityKey = try PasskeyCapabilities.securityKeyCanServe(options, values.authenticators)
      var largeBlob = PasskeyLargeBlobNeed.none
      if let support = options.largeBlobSupport {
        largeBlob = support == "required" ? .required : .preferred
      }
      plan = try PasskeyCapabilities.current.plan(
        authenticators: platform ? values.authenticators : .securityKey,
        prf: options.prfRequested,
        largeBlob: largeBlob,
        lenient: values.lenientExtensions
      )
    } catch {
      fail(error, completion)
      return
    }

    DispatchQueue.main.async {
      var requests: [ASAuthorizationRequest] = []
      if platform {
        requests.append(PasskeyRequests.platformRegistration(options, plan))
      }
      if securityKey {
        requests.append(PasskeyRequests.securityKeyRegistration(options, plan))
      }
      PasskeyAuthorization.start(
        requests: requests,
        isAssertion: false,
        plan: plan,
        preferImmediatelyAvailable: false,
        timeout: values.timeout,
        owner: owner,
        completion: completion
      )
    }
  }

  // settings: as for create, and { preferImmediatelyAvailable: Bool }
  @objc static func get(
    _ json: String,
    settings: [String: Any]?,
    owner: AnyObject?,
    completion: @escaping PasskeyCompletion
  ) {
    guard #available(iOS 16.0, *) else {
      completion(nil, PasskeyErrorCode.notSupported, "Passkeys need iOS 16 or later", nil)
      return
    }

    let values = PasskeySettings(settings)
    let options: PasskeyRequestOptions
    let plan: PasskeyExtensionPlan
    do {
      options = try PasskeyOptionsParser.request(json: json)
      plan = try PasskeyCapabilities.current.plan(
        authenticators: values.authenticators,
        prf: options.prfRequested,
        largeBlob: options.largeBlob != nil ? .readOrWrite : .none,
        lenient: values.lenientExtensions
      )
    } catch {
      fail(error, completion)
      return
    }

    DispatchQueue.main.async {
      var requests: [ASAuthorizationRequest] = []
      if values.authenticators.includesPlatform {
        requests.append(PasskeyRequests.platformAssertion(options, plan))
      }
      if values.authenticators.includesSecurityKey {
        requests.append(PasskeyRequests.securityKeyAssertion(options, plan))
      }
      PasskeyAuthorization.start(
        requests: requests,
        isAssertion: true,
        plan: plan,
        // only a platform passkey can be "immediately available"
        preferImmediatelyAvailable: values.preferImmediatelyAvailable && values.authenticators == .platform,
        timeout: values.timeout,
        owner: owner,
        completion: completion
      )
    }
  }
}
