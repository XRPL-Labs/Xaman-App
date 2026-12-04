//
//  VaultStore.swift
//  Xaman
//
//  A secure key-value store and hardware-bound keys for JS (docs/vault-store.md).
//
//  Key-value store: two keychain items per key, class generic password, in the access group of the vaults
//  (group.app.xaman), protection class WhenUnlockedThisDeviceOnly: the class that the vault items have.
//  - The value: service `app.xaman.vaultstore`, account = KEY#GENERATION. With `requireAuthentication` this
//    item also has an access control of "user presence" (biometrics or the device passcode).
//  - The index entry: service `app.xaman.vaultstore.index`, account = KEY, data = CURRENT|OTHER|OTHER...:
//    the generation of the value, then the generations of every other value item of this key that can exist
//    (a write that is on its way, or an old item whose delete failed). It never has an access control.
//
//  Why the index: on a real iPhone a query that touches an item with an access control asks for the
//  authentication, also when it reads attributes only. hasItem, listKeys and the first step of a write read
//  the index and never name a value item, so they never ask. Only getItem reads a value item.
//
//  A write never puts the value of before at risk, and no value item exists that the index does not name: the
//  write first names the new generation in the index, then adds the new value item, then makes it the current
//  one, and deletes the value item of before only after that. When a step fails, the value of before can
//  still be read, and removeItem / the next write delete every generation that the index names.
//  '#' cannot be in a key.
//
//  The steps that change the store, and the wipe, hold one lock (`writeLock`): they are short and never show
//  a prompt, so the wipe never waits for the user, and a write cannot add an item after the wipe deleted it.
//
//  Hardware-bound keys: P-256 keys made in the Secure Enclave. The private key never leaves it.
//
//  Namespace: every query here names one of the two services (items) or an application tag with a fixed
//  prefix (keys).
//  The vault entries and the storage encryption key are internet password items, the device identifier is a
//  generic password of another service: no call of this file can read, list, change or delete them.
//  Nothing here runs before JS calls the module. No error text of this file holds a key name or a stored
//  value; the text of a system error goes through the filter of the crypto primitives.
//

import Foundation
import CryptoKit
import LocalAuthentication
import Security

@objc(VaultStore)
final class VaultStore: NSObject {
  /* Error values (the same on Android) */
  static let invalidInput = "INVALID_INPUT"
  static let notFound = "NOT_FOUND"
  static let alreadyExists = "ALREADY_EXISTS"
  static let notSupported = "NOT_SUPPORTED"
  static let authCancelled = "AUTH_CANCELLED"
  static let authFailed = "AUTH_FAILED"
  static let authNotAvailable = "AUTH_NOT_AVAILABLE"
  static let operationFailed = "OPERATION_FAILED"

  /* Limits (the same on Android) */
  static let maxKeyLength = 128
  static let maxValueBytes = 8192
  static let maxKeyIdLength = 64

  /* Names */
  static let service = "app.xaman.vaultstore"
  static let indexService = "app.xaman.vaultstore.index"
  static let keyTagPrefix = "app.xaman.vaultstore.key."
  private static let labelPrefix = "app.xaman.vaultstore.key"

  @objc static let errorDomain = "XamanVaultStore"

  struct Failure: Error {
    let code: String
    let message: String
    var osStatus: Int32?
    var nativeDomain: String?
    var nativeCode: Int?
    var nativeMessage: String?

    init(_ code: String, _ message: String, osStatus: Int32? = nil, native: Error? = nil) {
      self.code = code
      self.message = message
      self.osStatus = osStatus
      if let native = native {
        let error = native as NSError
        nativeDomain = error.domain
        nativeCode = error.code
        nativeMessage = CryptoPrimitives.scrub(error.localizedDescription)
        if error.domain == NSOSStatusErrorDomain {
          self.osStatus = Int32(truncatingIfNeeded: error.code)
        }
      }
    }

    func nsError(operation: String) -> NSError {
      var info: [String: Any] = [
        NSLocalizedDescriptionKey: message,
        "code": code,
        "operation": operation,
        "platform": "ios",
      ]
      if let osStatus = osStatus { info["osStatus"] = Int(osStatus) }
      if let nativeDomain = nativeDomain { info["nativeDomain"] = nativeDomain }
      if let nativeCode = nativeCode { info["nativeCode"] = nativeCode }
      if let nativeMessage = nativeMessage { info["nativeMessage"] = nativeMessage }
      return NSError(domain: VaultStore.errorDomain, code: 1, userInfo: info)
    }
  }

  /// The stable value for a keychain / Security / LocalAuthentication status.
  static func failure(_ operation: String, status: OSStatus) -> Failure {
    switch status {
    case errSecUserCanceled:
      return Failure(authCancelled, "\(operation): the authentication was cancelled", osStatus: status)
    case errSecAuthFailed:
      return Failure(authFailed, "\(operation): the authentication failed", osStatus: status)
    case errSecInteractionNotAllowed:
      return Failure(authFailed, "\(operation): the authentication is not possible now", osStatus: status)
    default:
      return Failure(operationFailed, "\(operation): failed", osStatus: status)
    }
  }

  static func failure(_ operation: String, error: Error?) -> Failure {
    guard let error = error else {
      return Failure(operationFailed, "\(operation): failed")
    }
    let nsError = error as NSError
    if nsError.domain == LAError.errorDomain {
      switch LAError.Code(rawValue: nsError.code) {
      case .userCancel, .systemCancel, .appCancel:
        return Failure(authCancelled, "\(operation): the authentication was cancelled", native: error)
      case .passcodeNotSet, .biometryNotAvailable, .biometryNotEnrolled:
        return Failure(authNotAvailable, "\(operation): the device has no authentication", native: error)
      default:
        return Failure(authFailed, "\(operation): the authentication failed", native: error)
      }
    }
    if nsError.domain == NSOSStatusErrorDomain {
      var failure = VaultStore.failure(operation, status: OSStatus(truncatingIfNeeded: nsError.code))
      failure.nativeDomain = nsError.domain
      failure.nativeCode = nsError.code
      failure.nativeMessage = CryptoPrimitives.scrub(nsError.localizedDescription)
      return failure
    }
    return Failure(operationFailed, "\(operation): failed", native: error)
  }

  /* Parameters ==================================================================== */

  /// Key names and key ids: A-Z a-z 0-9 . _ - only. The same rule on Android, where the name is part of a
  /// preferences key and of a Keystore alias.
  static func checkName(_ name: String?, _ what: String, _ maxLength: Int) throws -> String {
    guard let name = name, !name.isEmpty, name.utf8.count <= maxLength else {
      throw Failure(invalidInput, "\(what): 1 to \(maxLength) characters are required")
    }
    for char in name.utf8 {
      let isLetter = (char >= 65 && char <= 90) || (char >= 97 && char <= 122)
      let isDigit = char >= 48 && char <= 57
      guard isLetter || isDigit || char == 46 || char == 95 || char == 45 else {
        throw Failure(invalidInput, "\(what): only A-Z a-z 0-9 . _ - are accepted")
      }
    }
    return name
  }

  private static func flag(_ options: NSDictionary?, _ name: String) throws -> Bool {
    guard let value = options?[name], !(value is NSNull) else { return false }
    guard CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID(), let flag = value as? Bool else {
      throw Failure(invalidInput, "\(name): true or false")
    }
    return flag
  }

  private static func text(_ options: NSDictionary?, _ name: String) throws -> String? {
    guard let value = options?[name], !(value is NSNull) else { return nil }
    guard let text = value as? String else {
      throw Failure(invalidInput, "\(name): a string is required")
    }
    return text
  }

  private static func choice(_ options: NSDictionary?, _ name: String, _ fallback: String?, _ allowed: [String]) throws -> String {
    guard let text = try text(options, name) else {
      if let fallback = fallback { return fallback }
      throw Failure(invalidInput, "\(name): not a known value")
    }
    guard allowed.contains(text) else {
      throw Failure(invalidInput, "\(name): not a known value")
    }
    return text
  }

  /// The context of a call that can show the system authentication. `prompt` is the reason that iOS shows.
  private static func authenticationContext(_ options: NSDictionary?) throws -> LAContext {
    let context = LAContext()
    let prompt = try text(options, "prompt") ?? ""
    context.localizedReason = prompt.isEmpty ? "Authenticate" : String(prompt.prefix(200))
    return context
  }

  #if DEBUG
  /// Test seam (Debug builds only): a context that never shows the system authentication.
  static var contextForTests: LAContext?
  #endif

  private static func context(_ options: NSDictionary?) throws -> LAContext {
    #if DEBUG
    if let context = contextForTests { return context }
    #endif
    return try authenticationContext(options)
  }

  /* Key-value store ==================================================================== */

  /// A value item (account = KEY#GENERATION). With nil: all value items, only for a delete.
  private static func itemQuery(_ account: String?) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
    ]
    if let account = account { query[kSecAttrAccount] = account }
    return query
  }

  /// An index entry (account = KEY). With nil: all index entries.
  private static func indexQuery(_ key: String?) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: indexService,
    ]
    if let key = key { query[kSecAttrAccount] = key }
    return query
  }

  /// Held by every step that changes the store and by the wipe. Never held while a prompt can show.
  private static let writeLock = NSLock()

  #if DEBUG
  /// Test seams (Debug builds only): the status that the keychain gives for the add of a new value item, for
  /// the n-th write of an index entry in a call (nil: the real write), and for the delete of a value item.
  static var addStatusForTests: OSStatus?
  static var indexStatusesForTests: [OSStatus?] = []
  static var deleteStatusForTests: OSStatus?
  #endif

  private static func addItem(_ attributes: [CFString: Any]) -> OSStatus {
    #if DEBUG
    if let status = addStatusForTests { return status }
    #endif
    // the access group of the vaults; the default group in a build without the app group (Keychain.addItem)
    return Keychain.addItem(attributes as [AnyHashable: Any])
  }

  private static func account(_ key: String, _ generation: String) -> String {
    return "\(key)#\(generation)"
  }

  private static func newGeneration(not known: [String]) -> String {
    while true {
      let generation = String(format: "%08x", UInt32.random(in: UInt32.min...UInt32.max))
      if !known.contains(generation) { return generation }
    }
  }

  /// What the index says about a key: the generation of its value (nil: a first write did not end) and the
  /// generations of the other value items of this key that can exist.
  private struct IndexEntry {
    var current: String?
    var others: [String]

    var all: [String] { return (current.map { [$0] } ?? []) + others }
    var data: Data { return Data(([current ?? ""] + others).joined(separator: "|").utf8) }

    init(current: String?, others: [String]) {
      self.current = current
      self.others = others
    }

    init?(data: Data) {
      guard let text = String(data: data, encoding: .utf8) else { return nil }
      let parts = text.components(separatedBy: "|")
      for (position, part) in parts.enumerated() {
        let valid = part.count == 8 && part.allSatisfy { $0.isHexDigit }
        // only the first field (the current generation) can be empty
        guard valid || (position == 0 && part.isEmpty) else { return nil }
      }
      current = parts[0].isEmpty ? nil : parts[0]
      others = Array(parts.dropFirst())
    }
  }

  /// The index entry of a key: nil when there is none. `unreadable` is true when an entry exists whose data is
  /// not in the form of this code (then `entry` is nil). The entry has no access control: this never shows the
  /// system authentication.
  private static func readIndex(_ operation: String, _ key: String) throws -> (entry: IndexEntry?, unreadable: Bool) {
    var query = indexQuery(key)
    query[kSecReturnData] = true
    query[kSecMatchLimit] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return (nil, false)
    }
    guard status == errSecSuccess else {
      throw failure(operation, status: status)
    }
    guard let data = result as? Data, let entry = IndexEntry(data: data) else {
      return (nil, true)
    }
    return (entry, false)
  }

  /// Writes the index entry of a key: an update of the entry, or a new entry.
  private static func writeIndex(_ key: String, _ entry: IndexEntry, exists: Bool) -> OSStatus {
    #if DEBUG
    if !indexStatusesForTests.isEmpty, let status = indexStatusesForTests.removeFirst() { return status }
    #endif
    if exists {
      return SecItemUpdate(indexQuery(key) as CFDictionary, [kSecValueData: entry.data] as CFDictionary)
    }
    var attributes = indexQuery(key)
    attributes[kSecValueData] = entry.data
    attributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    return Keychain.addItem(attributes as [AnyHashable: Any])
  }

  /// Deletes the value item of one generation, in every access group of the app (an item of a build without
  /// the app group is in the default group). A delete never asks for authentication. True: the item is gone.
  private static func deleteValue(_ key: String, _ generation: String) -> Bool {
    #if DEBUG
    if let status = deleteStatusForTests { return status == errSecSuccess || status == errSecItemNotFound }
    #endif
    let status = SecItemDelete(itemQuery(account(key, generation)) as CFDictionary)
    return status == errSecSuccess || status == errSecItemNotFound
  }

  static func setItem(_ key: String?, _ value: String?, _ options: NSDictionary?) throws {
    let key = try checkName(key, "key", maxKeyLength)
    guard let value = value else {
      throw Failure(invalidInput, "value: a string is required")
    }
    let data = Data(value.utf8)
    guard data.count <= maxValueBytes else {
      throw Failure(invalidInput, "value: at most \(maxValueBytes) bytes (UTF-8)")
    }
    let requireAuthentication = try flag(options, "requireAuthentication")
    var access: SecAccessControl?
    if requireAuthentication {
      // without a device passcode nobody could read the item again
      var policyError: NSError?
      guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
        throw Failure(authNotAvailable, "setItem: the device has no passcode", native: policyError)
      }
      var error: Unmanaged<CFError>?
      guard let control = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, &error) else {
        throw failure("setItem", error: error?.takeRetainedValue())
      }
      access = control
    }

    writeLock.lock()
    defer { writeLock.unlock() }

    // An index entry that cannot be read (not in the form of this code) is replaced by this write: the store
    // does not know its value items, only the wipe removes those.
    let found = try readIndex("setItem", key)
    let before = found.entry
    let indexExists = found.entry != nil || found.unreadable
    // value items of an earlier write that did not end, or whose delete failed: they go with this write
    let old = before?.all ?? []
    let generation = newGeneration(not: old)
    var attributes = itemQuery(account(key, generation))
    attributes[kSecValueData] = data
    if let access = access {
      attributes[kSecAttrAccessControl] = access
    } else {
      attributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }

    // Puts the index back as it was; for a first write, removes it. Best effort: an index that still names
    // the new generation is harmless (the value item of that generation does not exist, or was deleted).
    func restoreIndex() {
      if let before = before {
        _ = writeIndex(key, before, exists: true)
      } else if !found.unreadable {
        SecItemDelete(indexQuery(key) as CFDictionary)
      }
    }

    // 1. the index names the new generation before its value item exists: no value item is ever without a name
    let named = writeIndex(key, IndexEntry(current: before?.current, others: (before?.others ?? []) + [generation]), exists: indexExists)
    guard named == errSecSuccess else {
      throw failure("setItem", status: named)
    }
    // 2. the new value item. The value item of before is not touched.
    let added = addItem(attributes)
    guard added == errSecSuccess else {
      restoreIndex()
      throw failure("setItem", status: added)
    }
    // 3. the new generation is now the value; the generations of before are named as items to delete
    let switched = writeIndex(key, IndexEntry(current: generation, others: old), exists: true)
    guard switched == errSecSuccess else {
      // the index still gives the value of before
      if deleteValue(key, generation) {
        restoreIndex()
      }
      throw failure("setItem", status: switched)
    }
    // 4. the value items of before go; one that cannot be deleted stays named in the index
    let left = old.filter { !deleteValue(key, $0) }
    if left != old {
      _ = writeIndex(key, IndexEntry(current: generation, others: left), exists: true)
    }
  }

  /// The value, or nil when there is no item with this key.
  static func getItem(_ key: String?, _ options: NSDictionary?) throws -> String? {
    let key = try checkName(key, "key", maxKeyLength)
    let found = try readIndex("getItem", key)
    guard !found.unreadable else {
      throw Failure(operationFailed, "getItem: the index entry of this key cannot be read")
    }
    guard let generation = found.entry?.current else {
      return nil
    }
    var query = itemQuery(account(key, generation))
    query[kSecReturnData] = true
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext] = try context(options)
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
      // errSecItemNotFound here: the index names a value item that is gone
      throw failure("getItem", status: status == errSecSuccess ? errSecDecode : status)
    }
    return value
  }

  static func removeItem(_ key: String?) throws -> Bool {
    let key = try checkName(key, "key", maxKeyLength)
    writeLock.lock()
    defer { writeLock.unlock() }
    let found = try readIndex("removeItem", key)
    guard found.entry != nil || found.unreadable else {
      return false
    }
    // every value item that the index names, then the index entry: when a delete fails, the index still
    // names what is left, and a second removeItem can end the work. (An entry that cannot be read names
    // nothing: the entry goes, and only the wipe removes its value items.)
    for generation in found.entry?.all ?? [] where !deleteValue(key, generation) {
      throw Failure(operationFailed, "removeItem: failed")
    }
    let status = SecItemDelete(indexQuery(key) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw failure("removeItem", status: status)
    }
    return found.unreadable || found.entry?.current != nil
  }

  /// True also for an item that needs authentication. Reads the index only: never shows the system
  /// authentication.
  static func hasItem(_ key: String?) throws -> Bool {
    let key = try checkName(key, "key", maxKeyLength)
    let found = try readIndex("hasItem", key)
    // an entry that cannot be read is an item that getItem cannot give: removeItem or a new write repairs it
    return found.unreadable || found.entry?.current != nil
  }

  /// The keys of all items, sorted. Reads the index only: never shows the system authentication.
  static func listKeys() throws -> [String] {
    var query = indexQuery(nil)
    query[kSecMatchLimit] = kSecMatchLimitAll
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return []
    }
    guard status == errSecSuccess, let items = result as? [[String: Any]] else {
      throw failure("listKeys", status: status)
    }
    let keys = Set(items.compactMap { $0[kSecAttrAccount as String] as? String })
    // An entry without a current generation is a first write that did not end: not an item. One entry that
    // cannot be read does not stop the list: it is listed, as hasItem says true for it.
    return keys.filter { key in
      guard let found = try? readIndex("listKeys", key) else { return true }
      return found.unreadable || found.entry?.current != nil
    }.sorted()
  }

  /* Hardware-bound keys ==================================================================== */

  private static func keyTag(_ keyId: String) -> Data {
    return Data((keyTagPrefix + keyId).utf8)
  }

  private static func keyQuery(_ keyId: String?) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassKey,
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPrivate,
    ]
    if let keyId = keyId { query[kSecAttrApplicationTag] = keyTag(keyId) }
    return query
  }

  /// True on a device with a Secure Enclave. A simulator has none: there the keys are software keys of the
  /// keychain, so that the code paths can be tested (compiled for the simulator only).
  static var hasSecureEnclave: Bool {
    #if targetEnvironment(simulator)
    return false
    #else
    return SecureEnclave.isAvailable
    #endif
  }

  private static func keyAttributes(_ keyId: String) throws -> [String: Any]? {
    var query = keyQuery(keyId)
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let attributes = result as? [String: Any] else {
      throw failure("hardwareKey", status: status)
    }
    return attributes
  }

  private static func keyReference(_ operation: String, _ keyId: String, _ context: LAContext?) throws -> SecKey {
    var query = keyQuery(keyId)
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecReturnRef] = true
    if let context = context { query[kSecUseAuthenticationContext] = context }
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      throw Failure(notFound, "\(operation): no key with this id")
    }
    guard status == errSecSuccess, let reference = result else {
      throw failure(operation, status: status)
    }
    // swiftlint:disable:next force_cast
    return reference as! SecKey
  }

  /// purpose and requireAuthentication are kept in the label of the key: `app.xaman.vaultstore.key:sign:1`.
  private static func describe(_ keyId: String, _ attributes: [String: Any], _ publicKey: Data?) -> [String: Any] {
    let parts = ((attributes[kSecAttrLabel as String] as? String) ?? "").components(separatedBy: ":")
    let inEnclave = (attributes[kSecAttrTokenID as String] as? String) == (kSecAttrTokenIDSecureEnclave as String)
    var info: [String: Any] = [
      "keyId": keyId,
      "algorithm": "p256",
      "purpose": parts.count == 3 ? parts[1] : "sign",
      "requireAuthentication": parts.count == 3 && parts[2] == "1",
      "hardware": inEnclave ? "secureEnclave" : "software",
    ]
    if let publicKey = publicKey {
      info["publicKey"] = CryptoPrimitives.hex(publicKey)
    }
    return info
  }

  private static func publicKeyData(_ operation: String, _ key: SecKey) throws -> Data {
    var error: Unmanaged<CFError>?
    guard let publicKey = SecKeyCopyPublicKey(key), let data = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
      throw failure(operation, error: error?.takeRetainedValue())
    }
    return data
  }

  static func createKey(_ keyId: String?, _ options: NSDictionary?) throws -> [String: Any] {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    let purpose = try choice(options, "purpose", nil, ["sign", "keyAgreement"])
    let requireAuthentication = try flag(options, "requireAuthentication")
    writeLock.lock()
    defer { writeLock.unlock() }
    guard try keyAttributes(keyId) == nil else {
      throw Failure(alreadyExists, "hardwareKeyCreate: a key with this id exists")
    }
    if requireAuthentication {
      var policyError: NSError?
      guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
        throw Failure(authNotAvailable, "hardwareKeyCreate: the device has no passcode", native: policyError)
      }
    }

    var privateAttributes: [CFString: Any] = [
      kSecAttrIsPermanent: true,
      kSecAttrApplicationTag: keyTag(keyId),
      kSecAttrLabel: "\(labelPrefix):\(purpose):\(requireAuthentication ? "1" : "0")",
    ]
    var attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
    ]
    #if targetEnvironment(simulator)
    // no Secure Enclave in a simulator: a software key with the protection class of the vault items
    if requireAuthentication {
      var error: Unmanaged<CFError>?
      guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, &error) else {
        throw failure("hardwareKeyCreate", error: error?.takeRetainedValue())
      }
      privateAttributes[kSecAttrAccessControl] = access
    } else {
      privateAttributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }
    #else
    guard SecureEnclave.isAvailable else {
      throw Failure(notSupported, "hardwareKeyCreate: this device has no Secure Enclave")
    }
    var accessError: Unmanaged<CFError>?
    let flags: SecAccessControlCreateFlags = requireAuthentication ? [.privateKeyUsage, .userPresence] : [.privateKeyUsage]
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &accessError) else {
      throw failure("hardwareKeyCreate", error: accessError?.takeRetainedValue())
    }
    privateAttributes[kSecAttrAccessControl] = access
    attributes[kSecAttrTokenID] = kSecAttrTokenIDSecureEnclave
    #endif

    // the access group of the vaults first; the default group in a build without the app group
    var key: SecKey?
    var lastError: Error?
    for group in [XamanKeychainSharedGroup as String?, nil] {
      var withGroup = privateAttributes
      if let group = group { withGroup[kSecAttrAccessGroup] = group }
      attributes[kSecPrivateKeyAttrs] = withGroup
      var error: Unmanaged<CFError>?
      key = SecKeyCreateRandomKey(attributes as CFDictionary, &error)
      if key != nil { break }
      lastError = error?.takeRetainedValue()
    }
    guard let created = key else {
      throw failure("hardwareKeyCreate", error: lastError)
    }
    let publicKey = try publicKeyData("hardwareKeyCreate", created)
    guard let stored = try keyAttributes(keyId) else {
      throw Failure(operationFailed, "hardwareKeyCreate: the key was not stored")
    }
    return describe(keyId, stored, publicKey)
  }

  /// The facts of a key, or nil when there is no key with this id. Never shows the system authentication.
  static func keyInfo(_ keyId: String?) throws -> [String: Any]? {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    guard let attributes = try keyAttributes(keyId) else {
      return nil
    }
    let context = LAContext()
    context.interactionNotAllowed = true
    let key = try keyReference("hardwareKeyGetInfo", keyId, context)
    return describe(keyId, attributes, try publicKeyData("hardwareKeyGetInfo", key))
  }

  static func deleteKey(_ keyId: String?) throws -> Bool {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    writeLock.lock()
    defer { writeLock.unlock() }
    let status = SecItemDelete(keyQuery(keyId) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw failure("hardwareKeyDelete", status: status)
    }
    return status == errSecSuccess
  }

  static func listKeyIds() throws -> [String] {
    var query = keyQuery(nil)
    query[kSecMatchLimit] = kSecMatchLimitAll
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return []
    }
    guard status == errSecSuccess, let items = result as? [[String: Any]] else {
      throw failure("hardwareKeyList", status: status)
    }
    // only the keys of this store: the tag prefix (the key of the biometric module has another tag)
    let ids = items.compactMap { item -> String? in
      guard let tag = item[kSecAttrApplicationTag as String] as? Data, let text = String(data: tag, encoding: .utf8),
            text.hasPrefix(keyTagPrefix) else { return nil }
      return String(text.dropFirst(keyTagPrefix.count))
    }
    return Array(Set(ids)).sorted()
  }

  private static func usableKey(_ operation: String, _ keyId: String?, _ purpose: String, _ options: NSDictionary?) throws -> SecKey {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    guard let attributes = try keyAttributes(keyId) else {
      throw Failure(notFound, "\(operation): no key with this id")
    }
    guard describe(keyId, attributes, nil)["purpose"] as? String == purpose else {
      throw Failure(invalidInput, "\(operation): the key was made for another purpose")
    }
    return try keyReference(operation, keyId, try context(options))
  }

  private static func binary(_ operation: String, _ name: String, _ value: String?, _ options: NSDictionary?) throws -> Data {
    let encoding = try choice(options, "encoding", "hex", ["hex", "base64"])
    guard let value = value else {
      throw Failure(invalidInput, "\(name): a string is required")
    }
    let chars = Array(value.utf8)
    if encoding == "base64" {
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

  private static func encoded(_ data: Data, _ options: NSDictionary?) throws -> String {
    return try choice(options, "encoding", "hex", ["hex", "base64"]) == "base64" ? data.base64EncodedString() : CryptoPrimitives.hex(data)
  }

  /// ECDSA with the key. hash sha256 (default): of the data; hash none: the data is a 32-byte digest.
  /// format raw (default): r | s, 64 bytes; der: the ASN.1 form.
  static func sign(_ keyId: String?, _ data: String?, _ options: NSDictionary?) throws -> String {
    let hash = try choice(options, "hash", "sha256", ["sha256", "none"])
    let format = try choice(options, "format", "raw", ["raw", "der"])
    let message = try binary("hardwareKeySign", "data", data, options)
    guard message.count <= CryptoPrimitives.maxDataBytes else {
      throw Failure(invalidInput, "data: at most \(CryptoPrimitives.maxDataBytes) bytes")
    }
    guard hash == "sha256" || message.count == 32 else {
      throw Failure(invalidInput, "data: with hash none, a 32-byte digest is required")
    }
    let key = try usableKey("hardwareKeySign", keyId, "sign", options)
    let algorithm: SecKeyAlgorithm = hash == "none" ? .ecdsaSignatureDigestX962SHA256 : .ecdsaSignatureMessageX962SHA256
    var error: Unmanaged<CFError>?
    guard let der = SecKeyCreateSignature(key, algorithm, message as CFData, &error) as Data? else {
      throw failure("hardwareKeySign", error: error?.takeRetainedValue())
    }
    guard let parsed = EcdsaSignature.parse(der, format: "der") else {
      throw Failure(operationFailed, "hardwareKeySign: the system gave an unknown signature form")
    }
    return try encoded(EcdsaSignature.encode(parsed, format: format), options)
  }

  /// ECDH with the key and a P-256 public key (65 bytes, uncompressed): the 32-byte x coordinate.
  static func keyAgreement(_ keyId: String?, _ publicKey: String?, _ options: NSDictionary?) throws -> String {
    let peer = try binary("hardwareKeyAgreement", "publicKey", publicKey, options)
    guard peer.count == 65, peer[peer.startIndex] == 0x04 else {
      throw Failure(invalidInput, "publicKey: the 65-byte uncompressed point is required")
    }
    // the module's own check first: CryptoKit of iOS 16 takes a point that is not on the curve (P256Point)
    guard P256Point.isOnCurve(peer), (try? P256.KeyAgreement.PublicKey(x963Representation: peer)) != nil else {
      throw Failure(invalidInput, "publicKey: not a point of this curve")
    }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPublic,
      kSecAttrKeySizeInBits: 256,
    ]
    var error: Unmanaged<CFError>?
    guard let peerKey = SecKeyCreateWithData(peer as CFData, attributes as CFDictionary, &error) else {
      throw Failure(invalidInput, "publicKey: not a point of this curve")
    }
    let key = try usableKey("hardwareKeyAgreement", keyId, "keyAgreement", options)
    guard let shared = SecKeyCopyKeyExchangeResult(key, .ecdhKeyExchangeStandard, peerKey, [:] as CFDictionary, &error) as Data? else {
      throw failure("hardwareKeyAgreement", error: error?.takeRetainedValue())
    }
    return try encoded(shared, options)
  }

  /* Facts and wipe ==================================================================== */

  static func info() -> [String: Any] {
    let context = LAContext()
    var error: NSError?
    let canAuthenticate = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    let os = ProcessInfo.processInfo.operatingSystemVersion
    return [
      "version": 1,
      "platform": "ios",
      "osVersion": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
      "maxKeyLength": maxKeyLength,
      "maxValueBytes": maxValueBytes,
      "maxKeyIdLength": maxKeyIdLength,
      // a device passcode is set: items and keys with requireAuthentication are possible
      "authentication": canAuthenticate,
      // true: a wipe of the app could not remove all of the store (each call tries again, and is refused
      // while it does not work)
      "clearPending": clearPending,
      "hardwareKeys": [
        "available": hasSecureEnclave,
        "hardware": hasSecureEnclave ? "secureEnclave" : "software",
        "algorithms": ["p256"],
        "purposes": ["sign", "keyAgreement"],
      ] as [String: Any],
    ]
  }

  /// A wipe that could not remove all of the store. In memory, and in the preferences of the app, where a new
  /// process finds it. Best effort: a problem with the preferences changes nothing of the wipe.
  private static let clearPendingKey = "app.xaman.vaultstore.clearPending"
  private static var clearPendingInMemory = false
  // the store queue reads the value and the queue of the vault module (the wipe) writes it
  private static let stateLock = NSLock()

  static var clearPending: Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return clearPendingInMemory || UserDefaults.standard.bool(forKey: clearPendingKey)
  }

  private static func setClearPending(_ pending: Bool) {
    stateLock.lock()
    defer { stateLock.unlock() }
    clearPendingInMemory = pending
    if pending {
      UserDefaults.standard.set(true, forKey: clearPendingKey)
    } else if UserDefaults.standard.object(forKey: clearPendingKey) != nil {
      UserDefaults.standard.removeObject(forKey: clearPendingKey)
    }
  }

  #if DEBUG
  /// Test seam (Debug builds only): the wipe reports that something is left.
  static var clearFailsForTests = false
  #endif

  /// Removes every item and key of this store, in every access group of the app. Part of the wipe of the app
  /// (VaultManagerModule clearStorage / wipeLocalDatastore). It never throws and never waits for the user: a
  /// problem here must not stop the wipe of the vaults. Returns false when something of the store is left:
  /// the store then refuses every call until a clear works.
  @objc @discardableResult static func clear() -> Bool {
    writeLock.lock()
    defer { writeLock.unlock() }
    // the marker first: a wipe that the system stops midway is finished by the next call of the store
    setClearPending(true)
    var complete = true
    // the value items and the index entries; a delete never asks for authentication
    for query in [itemQuery(nil), indexQuery(nil)] {
      let status = SecItemDelete(query as CFDictionary)
      if status != errSecSuccess && status != errSecItemNotFound {
        complete = false
      }
    }
    if let keyIds = try? listKeyIds() {
      for keyId in keyIds {
        let keyStatus = SecItemDelete(keyQuery(keyId) as CFDictionary)
        if keyStatus != errSecSuccess && keyStatus != errSecItemNotFound {
          complete = false
        }
      }
    } else {
      complete = false
    }
    #if DEBUG
    if clearFailsForTests { complete = false }
    #endif
    setClearPending(!complete)
    return complete
  }

  /* Entry point of the module ==================================================================== */

  /// One call of the JS API. Returns NSString, NSNumber, NSArray, NSDictionary or NSNull (no item / no key).
  /// A failure is an NSError of the domain XamanVaultStore (see Failure.nsError).
  @objc static func perform(_ operation: String, arguments: NSArray) throws -> NSObject {
    func string(_ index: Int) -> String? { return arguments.count > index ? arguments[index] as? String : nil }
    func options(_ index: Int) -> NSDictionary? { return arguments.count > index ? arguments[index] as? NSDictionary : nil }
    do {
      if operation != "storeGetInfo", clearPending, !clear() {
        // A wipe could not remove all of the store, and it still cannot: nothing is read, and nothing new is
        // written on top of it (a later clear would delete that too).
        throw Failure(operationFailed, "\(operation): the store could not be wiped, no call is possible until a wipe works")
      }
      switch operation {
      case "storeGetInfo":
        return info() as NSDictionary
      case "storeSetItem":
        try setItem(string(0), string(1), options(2))
        return NSNumber(value: true)
      case "storeGetItem":
        return (try getItem(string(0), options(1)) as NSString?) ?? NSNull()
      case "storeRemoveItem":
        return NSNumber(value: try removeItem(string(0)))
      case "storeHasItem":
        return NSNumber(value: try hasItem(string(0)))
      case "storeListKeys":
        return try listKeys() as NSArray
      case "hardwareKeyCreate":
        return try createKey(string(0), options(1)) as NSDictionary
      case "hardwareKeyGetInfo":
        return (try keyInfo(string(0)) as NSDictionary?) ?? NSNull()
      case "hardwareKeySign":
        return try sign(string(0), string(1), options(2)) as NSString
      case "hardwareKeyAgreement":
        return try keyAgreement(string(0), string(1), options(2)) as NSString
      case "hardwareKeyDelete":
        return NSNumber(value: try deleteKey(string(0)))
      case "hardwareKeyList":
        return try listKeyIds() as NSArray
      default:
        throw Failure(notSupported, "operation: not supported")
      }
    } catch let failure as Failure {
      throw failure.nsError(operation: operation)
    } catch {
      throw Failure(operationFailed, "\(operation): failed", native: error).nsError(operation: operation)
    }
  }
}
