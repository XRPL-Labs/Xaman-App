//
//  VaultStoreTest.swift
//  XamanTests
//
//  The secure key-value store and the hardware-bound keys for JS (docs/vault-store.md).
//
//  A simulator has no Secure Enclave and can show no system authentication to a test: the hardware-bound keys
//  are software keys here, and a call that would ask for authentication fails in its place (a context that
//  allows no interaction). What a real phone does is in the "Not proven" part of the documentation.
//

import XCTest
import LocalAuthentication
import Security
@testable import Xaman

class VaultStoreTest: XCTestCase {
  private let vaultName = "VAULT_STORE_TEST_VAULT"
  private let vaultKey = "VAULT_STORE_TEST_KEY"

  override func setUp() {
    VaultStore.clear()
    let context = LAContext()
    context.interactionNotAllowed = true
    VaultStore.contextForTests = context
  }

  override func tearDown() {
    VaultStore.addStatusForTests = nil
    VaultStore.indexStatusesForTests = []
    VaultStore.deleteStatusForTests = nil
    VaultStore.clearFailsForTests = false
    VaultStore.clear()
    VaultStore.contextForTests = nil
    _ = VaultManagerModule.purgeVault(vaultName)
  }

  private func code(_ error: Error) -> String {
    return (error as? VaultStore.Failure)?.code ?? ((error as NSError).userInfo["code"] as? String ?? "?")
  }

  private func assertFails(_ expected: String, file: StaticString = #filePath, line: UInt = #line, _ call: () throws -> Any?) {
    do {
      let result = try call()
      XCTFail("no failure, result: \(String(describing: result))", file: file, line: line)
    } catch {
      XCTAssertEqual(code(error), expected, file: file, line: line)
    }
  }

  private func canAuthenticate() -> Bool {
    return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
  }

  /// True when the keychain item has an access control object with a constraint (user presence).
  private func hasAccessControl(_ secClass: CFString, _ match: [CFString: Any]) -> Bool {
    var query = match
    query[kSecClass] = secClass
    query[kSecReturnAttributes] = true
    query[kSecMatchLimit] = kSecMatchLimitOne
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let attributes = result as? [String: Any],
          let control = attributes[kSecAttrAccessControl as String] else {
      return false
    }
    // the description of the object names its constraints: "ak" only = no constraint, "ak;od(cpo(DeviceOwnerAuthentication))" = user presence
    return "\(control)".contains("od")
  }

  /* Key-value store ==================================================================== */

  func testSetGetRemoveList() throws {
    XCTAssertEqual(try VaultStore.listKeys(), [])
    XCTAssertNil(try VaultStore.getItem("first", nil))
    XCTAssertFalse(try VaultStore.hasItem("first"))

    try VaultStore.setItem("first", "value one", nil)
    try VaultStore.setItem("b.second_item-2", "", nil)
    try VaultStore.setItem("Another", "{\"json\":true,\"text\":\"ünï©ode 🔐\"}", nil)

    XCTAssertEqual(try VaultStore.getItem("first", nil), "value one")
    XCTAssertEqual(try VaultStore.getItem("b.second_item-2", nil), "")
    XCTAssertEqual(try VaultStore.getItem("Another", nil), "{\"json\":true,\"text\":\"ünï©ode 🔐\"}")
    XCTAssertTrue(try VaultStore.hasItem("first"))
    // key names keep their case
    XCTAssertNil(try VaultStore.getItem("FIRST", nil))
    XCTAssertEqual(try VaultStore.listKeys(), ["Another", "b.second_item-2", "first"])

    // a new value replaces the old one
    try VaultStore.setItem("first", "value two", nil)
    XCTAssertEqual(try VaultStore.getItem("first", nil), "value two")
    XCTAssertEqual(try VaultStore.listKeys().count, 3)

    XCTAssertTrue(try VaultStore.removeItem("first"))
    XCTAssertFalse(try VaultStore.removeItem("first"))
    XCTAssertNil(try VaultStore.getItem("first", nil))
    XCTAssertFalse(try VaultStore.hasItem("first"))
    XCTAssertEqual(try VaultStore.listKeys(), ["Another", "b.second_item-2"])
  }

  func testLimits() throws {
    // key names
    for bad in ["", " ", "a b", "a/b", "a:b", "ä", "a\n", "a%", String(repeating: "k", count: 129)] {
      assertFails("INVALID_INPUT") { try VaultStore.setItem(bad, "v", nil) }
      assertFails("INVALID_INPUT") { try VaultStore.getItem(bad, nil) }
      assertFails("INVALID_INPUT") { try VaultStore.removeItem(bad) }
      assertFails("INVALID_INPUT") { try VaultStore.hasItem(bad) }
    }
    assertFails("INVALID_INPUT") { try VaultStore.setItem(nil, "v", nil) }
    assertFails("INVALID_INPUT") { try VaultStore.setItem("k", nil, nil) }
    let longest = String(repeating: "k", count: 128)
    try VaultStore.setItem(longest, "v", nil)
    XCTAssertEqual(try VaultStore.getItem(longest, nil), "v")

    // value size: 8192 bytes of UTF-8
    let full = String(repeating: "x", count: 8192)
    try VaultStore.setItem("size", full, nil)
    XCTAssertEqual(try VaultStore.getItem("size", nil), full)
    assertFails("INVALID_INPUT") { try VaultStore.setItem("size", full + "x", nil) }
    // "é" is 2 bytes: 4096 of them fit, 4097 do not
    try VaultStore.setItem("size", String(repeating: "é", count: 4096), nil)
    assertFails("INVALID_INPUT") { try VaultStore.setItem("size", String(repeating: "é", count: 4097), nil) }
    // a refused write leaves the stored value
    XCTAssertEqual(try VaultStore.getItem("size", nil), String(repeating: "é", count: 4096))

    // options
    assertFails("INVALID_INPUT") { try VaultStore.setItem("k", "v", ["requireAuthentication": "yes"]) }
    assertFails("INVALID_INPUT") { try VaultStore.setItem("k", "v", ["requireAuthentication": 1]) }
  }

  /// The item is where and how the documentation says: generic password, own service, the access group and
  /// the protection class of the vault items, not synchronized.
  func testKeychainAttributes() throws {
    try VaultStore.setItem("attributes", "v", nil)
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "app.xaman.vaultstore",
      // the value item: account = KEY#GENERATION
      kSecAttrAccount: try XCTUnwrap(storeAccounts().first { $0.hasPrefix("attributes#") }),
      kSecReturnAttributes: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecSuccess)
    let attributes = result as! [String: Any]
    XCTAssertEqual(attributes[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    XCTAssertEqual(attributes[kSecAttrSynchronizable as String] as? Bool ?? false, false)

    // the same access group as a vault item that is made now
    XCTAssertTrue(VaultManagerModule.createVault(vaultName, data: "data", key: vaultKey))
    let vaultQuery: [CFString: Any] = [
      kSecClass: kSecClassInternetPassword,
      kSecAttrServer: vaultName,
      kSecReturnAttributes: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ]
    var vaultResult: CFTypeRef?
    XCTAssertEqual(SecItemCopyMatching(vaultQuery as CFDictionary, &vaultResult), errSecSuccess)
    let vaultAttributes = vaultResult as! [String: Any]
    XCTAssertEqual(attributes[kSecAttrAccessGroup as String] as? String, vaultAttributes[kSecAttrAccessGroup as String] as? String)
    XCTAssertEqual(attributes[kSecAttrAccessible as String] as? String, vaultAttributes[kSecAttrAccessible as String] as? String)
    XCTAssertEqual(attributes[kSecAttrAccessGroup as String] as? String, XamanKeychainSharedGroup)
  }

  /// The accounts of the generic password items of one service of the store, sorted.
  private func accounts(_ service: String) -> [String] {
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
      kSecReturnAttributes: true,
      kSecMatchLimit: kSecMatchLimitAll,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let items = result as? [[String: Any]] else {
      return []
    }
    return items.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()
  }

  /// The value items (KEY#GENERATION) and the index entries (KEY) of the store.
  private func storeAccounts() -> [String] { return accounts("app.xaman.vaultstore") }
  private func indexAccounts() -> [String] { return accounts("app.xaman.vaultstore.index") }

  /// Every item of the store has a value item and an index entry: KEY#GENERATION (8 hex characters) and KEY.
  func testValueItemAndIndexEntry() throws {
    try VaultStore.setItem("one", "1", nil)
    try VaultStore.setItem("two.b", "2", nil)
    XCTAssertEqual(indexAccounts(), ["one", "two.b"])
    let values = storeAccounts()
    XCTAssertEqual(values.count, 2)
    for account in values {
      XCTAssertNotNil(account.range(of: "^(one|two\\.b)#[0-9a-f]{8}$", options: .regularExpression), account)
    }
    // a new write: a new value item, the same index entry, and the value item of before is gone
    try VaultStore.setItem("one", "1b", nil)
    XCTAssertEqual(indexAccounts(), ["one", "two.b"])
    XCTAssertEqual(storeAccounts().count, 2)
    XCTAssertNotEqual(storeAccounts(), values)
    XCTAssertEqual(try VaultStore.getItem("one", nil), "1b")
    // removeItem deletes both
    XCTAssertTrue(try VaultStore.removeItem("one"))
    XCTAssertEqual(indexAccounts(), ["two.b"])
    XCTAssertEqual(storeAccounts().count, 1)
    // the wipe deletes both
    XCTAssertTrue(VaultStore.clear())
    XCTAssertEqual(indexAccounts(), [])
    XCTAssertEqual(storeAccounts(), [])
  }

  /// The text of the index entry of a key: CURRENT|OTHER|..., or nil.
  private func indexText(_ key: String) -> String? {
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "app.xaman.vaultstore.index",
      kSecAttrAccount: key,
      kSecReturnData: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  /// A write that fails keeps the value of before, at every step, and leaves no value item that the index does
  /// not name.
  func testFailedOverwriteKeepsTheValue() throws {
    try VaultStore.setItem("x", "old value", nil)
    let before = storeAccounts()
    let indexBefore = indexText("x")
    XCTAssertEqual(before.count, 1)
    XCTAssertEqual(before.first, "x#\(indexBefore ?? "?")")

    func assertUnchanged(file: StaticString = #filePath, line: UInt = #line) {
      XCTAssertEqual(try? VaultStore.getItem("x", nil), "old value", file: file, line: line)
      XCTAssertEqual(try? VaultStore.hasItem("x"), true, file: file, line: line)
      XCTAssertEqual(storeAccounts(), before, file: file, line: line)
      XCTAssertEqual(indexText("x"), indexBefore, file: file, line: line)
    }

    // step 1 fails: the index cannot name the new generation. Nothing changed.
    VaultStore.indexStatusesForTests = [errSecInteractionNotAllowed]
    assertFails("AUTH_FAILED") { try VaultStore.setItem("x", "new value", nil) }
    assertUnchanged()

    // step 2 fails: the keychain refuses the new value item (the status of a locked device, and another one)
    VaultStore.addStatusForTests = errSecInteractionNotAllowed
    assertFails("AUTH_FAILED") { try VaultStore.setItem("x", "new value", nil) }
    VaultStore.addStatusForTests = errSecDuplicateItem
    assertFails("OPERATION_FAILED") { try VaultStore.setItem("x", "new value", nil) }
    VaultStore.addStatusForTests = nil
    assertUnchanged()

    // step 3 fails: the new value item is stored, the index cannot make it the current one. The new item goes.
    VaultStore.indexStatusesForTests = [nil, errSecInteractionNotAllowed]
    assertFails("AUTH_FAILED") { try VaultStore.setItem("x", "new value", nil) }
    XCTAssertEqual(VaultStore.indexStatusesForTests.count, 0)
    assertUnchanged()

    // a first write of another key that fails leaves nothing: no value item, no index entry, no key in the list
    VaultStore.indexStatusesForTests = [nil, errSecInteractionNotAllowed]
    assertFails("AUTH_FAILED") { try VaultStore.setItem("fresh", "value", nil) }
    VaultStore.addStatusForTests = errSecInteractionNotAllowed
    assertFails("AUTH_FAILED") { try VaultStore.setItem("fresh", "value", nil) }
    VaultStore.addStatusForTests = nil
    XCTAssertFalse(try VaultStore.hasItem("fresh"))
    XCTAssertNil(try VaultStore.getItem("fresh", nil))
    XCTAssertEqual(try VaultStore.listKeys(), ["x"])
    XCTAssertNil(indexText("fresh"))
    assertUnchanged()

    // an item with authentication on a device without a passcode: refused before anything changes
    if !canAuthenticate() {
      assertFails("AUTH_NOT_AVAILABLE") { try VaultStore.setItem("x", "new value", ["requireAuthentication": true]) }
      assertUnchanged()
    }

    // a good write: the new value, one value item, not the one of before
    try VaultStore.setItem("x", "new value", nil)
    XCTAssertEqual(try VaultStore.getItem("x", nil), "new value")
    XCTAssertEqual(storeAccounts().count, 1)
    XCTAssertNotEqual(storeAccounts(), before)
    XCTAssertEqual(storeAccounts().first, "x#\(indexText("x") ?? "?")")
  }

  /// A value item whose delete failed stays named in the index: the next write and removeItem delete it. No
  /// value item is left that nothing can remove.
  func testEveryGenerationIsNamedAndRemoved() throws {
    try VaultStore.setItem("x", "one", nil)
    let first = try XCTUnwrap(indexText("x"))

    // step 4 fails: the value item of before cannot be deleted
    VaultStore.deleteStatusForTests = errSecInteractionNotAllowed
    try VaultStore.setItem("x", "two", nil)
    VaultStore.deleteStatusForTests = nil
    XCTAssertEqual(try VaultStore.getItem("x", nil), "two")
    XCTAssertEqual(storeAccounts().count, 2)
    let named = try XCTUnwrap(indexText("x")).components(separatedBy: "|")
    XCTAssertEqual(named.count, 2)
    XCTAssertEqual(named[1], first)
    XCTAssertEqual(Set(storeAccounts()), Set(named.map { "x#\($0)" }))

    // the next write deletes the old one too
    try VaultStore.setItem("x", "three", nil)
    XCTAssertEqual(try VaultStore.getItem("x", nil), "three")
    XCTAssertEqual(storeAccounts().count, 1)
    XCTAssertEqual(storeAccounts().first, "x#\(indexText("x") ?? "?")")

    // removeItem deletes every generation that the index names
    VaultStore.deleteStatusForTests = errSecInteractionNotAllowed
    try VaultStore.setItem("x", "four", nil)
    try VaultStore.setItem("x", "five", nil)
    VaultStore.deleteStatusForTests = nil
    XCTAssertEqual(storeAccounts().count, 3)
    XCTAssertTrue(try VaultStore.removeItem("x"))
    XCTAssertEqual(storeAccounts(), [])
    XCTAssertEqual(indexAccounts(), [])
    XCTAssertNil(try VaultStore.getItem("x", nil))

    // removeItem that cannot delete a value item fails, and the item is still there for a second try
    try VaultStore.setItem("y", "value", nil)
    VaultStore.deleteStatusForTests = errSecInteractionNotAllowed
    assertFails("OPERATION_FAILED") { try VaultStore.removeItem("y") }
    VaultStore.deleteStatusForTests = nil
    XCTAssertEqual(try VaultStore.getItem("y", nil), "value")
    XCTAssertTrue(try VaultStore.removeItem("y"))
    XCTAssertEqual(storeAccounts(), [])

    // a first write that did not end (the process stopped after step 1 or 2): the index names the generation,
    // there is no current value. It is not an item, and removeItem / a new write clean it.
    let pending: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "app.xaman.vaultstore.index",
      kSecAttrAccount: "z",
      kSecValueData: Data("|0a0b0c0d".utf8),
      kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    let orphan: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "app.xaman.vaultstore",
      kSecAttrAccount: "z#0a0b0c0d",
      kSecValueData: Data("a value that was never made current".utf8),
      kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    XCTAssertEqual(Keychain.addItem(pending as [AnyHashable: Any]), errSecSuccess)
    XCTAssertEqual(Keychain.addItem(orphan as [AnyHashable: Any]), errSecSuccess)
    XCTAssertFalse(try VaultStore.hasItem("z"))
    XCTAssertNil(try VaultStore.getItem("z", nil))
    XCTAssertEqual(try VaultStore.listKeys(), [])
    try VaultStore.setItem("z", "real", nil)
    XCTAssertEqual(try VaultStore.getItem("z", nil), "real")
    XCTAssertEqual(storeAccounts().count, 1)
    XCTAssertTrue(try VaultStore.removeItem("z"))
    // the same state again: removeItem deletes the value item that was never made current, and the entry
    XCTAssertEqual(Keychain.addItem(pending as [AnyHashable: Any]), errSecSuccess)
    XCTAssertEqual(Keychain.addItem(orphan as [AnyHashable: Any]), errSecSuccess)
    XCTAssertFalse(try VaultStore.removeItem("z"))
    XCTAssertEqual(storeAccounts(), [])
    XCTAssertEqual(indexAccounts(), [])

    // the index names a value item that is gone: a failure, not a value; a new write repairs it
    try VaultStore.setItem("lost", "value", nil)
    for account in storeAccounts() {
      let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "app.xaman.vaultstore", kSecAttrAccount: account]
      XCTAssertEqual(SecItemDelete(query as CFDictionary), errSecSuccess)
    }
    XCTAssertTrue(try VaultStore.hasItem("lost"))
    assertFails("OPERATION_FAILED") { try VaultStore.getItem("lost", nil) }
    try VaultStore.setItem("lost", "again", nil)
    XCTAssertEqual(try VaultStore.getItem("lost", nil), "again")
    XCTAssertTrue(try VaultStore.removeItem("lost"))

    // a key that starts with the name of another key has its own items
    try VaultStore.setItem("y", "1", nil)
    try VaultStore.setItem("y.z", "2", nil)
    XCTAssertTrue(try VaultStore.removeItem("y"))
    XCTAssertEqual(try VaultStore.getItem("y.z", nil), "2")
  }

  /// An index entry that this code cannot read (not its form) does not stop the store: the other keys are
  /// listed and work; the key itself is an item that cannot be read, and a new write or removeItem repairs it.
  func testAnUnreadableIndexEntryDoesNotBlockTheStore() throws {
    try VaultStore.setItem("good", "value", nil)
    func addUnreadable(_ key: String) {
      let entry: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "app.xaman.vaultstore.index",
        kSecAttrAccount: key,
        kSecValueData: Data("not an index entry".utf8),
        kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      ]
      XCTAssertEqual(Keychain.addItem(entry as [AnyHashable: Any]), errSecSuccess)
    }
    addUnreadable("broken")
    XCTAssertEqual(try VaultStore.listKeys(), ["broken", "good"])
    XCTAssertEqual(try VaultStore.getItem("good", nil), "value")
    XCTAssertTrue(try VaultStore.hasItem("broken"))
    assertFails("OPERATION_FAILED") { try VaultStore.getItem("broken", nil) }
    // a new write replaces the entry
    try VaultStore.setItem("broken", "repaired", nil)
    XCTAssertEqual(try VaultStore.getItem("broken", nil), "repaired")
    XCTAssertEqual(indexText("broken")?.count, 8)
    XCTAssertTrue(try VaultStore.removeItem("broken"))
    // removeItem takes the entry away
    addUnreadable("broken")
    XCTAssertTrue(try VaultStore.removeItem("broken"))
    XCTAssertFalse(try VaultStore.hasItem("broken"))
    XCTAssertEqual(try VaultStore.listKeys(), ["good"])
    // a write that fails on such an entry: the entry that could not be read is gone (there was no value to
    // keep), and the key is not an item
    addUnreadable("broken")
    VaultStore.addStatusForTests = errSecInteractionNotAllowed
    assertFails("AUTH_FAILED") { try VaultStore.setItem("broken", "value", nil) }
    VaultStore.addStatusForTests = nil
    XCTAssertFalse(try VaultStore.hasItem("broken"))
    XCTAssertEqual(try VaultStore.listKeys(), ["good"])
    XCTAssertNil(try VaultStore.getItem("broken", nil))
    _ = try VaultStore.removeItem("broken")
    XCTAssertEqual(indexAccounts(), ["good"])
    XCTAssertEqual(storeAccounts().count, 1)
  }

  /// A wipe that could not remove all of the store: every call is refused until a wipe works, and a new
  /// process finds the state.
  func testCallsAreRefusedWhileAWipeIsPending() throws {
    try VaultStore.setItem("one", "1", nil)
    VaultStore.clearFailsForTests = true
    XCTAssertFalse(VaultStore.clear())
    XCTAssertTrue(VaultStore.clearPending)
    XCTAssertTrue(UserDefaults.standard.bool(forKey: "app.xaman.vaultstore.clearPending"))
    // getInfo answers and reports it; every other call tries the wipe again and is refused
    let info = try VaultStore.perform("storeGetInfo", arguments: []) as? [String: Any]
    XCTAssertEqual(info?["clearPending"] as? Bool, true)
    for (operation, arguments) in [
      ("storeSetItem", ["new", "value"]), ("storeGetItem", ["one"]), ("storeHasItem", ["one"]), ("storeListKeys", []),
      ("storeRemoveItem", ["one"]), ("hardwareKeyCreate", ["key", ["purpose": "sign"]]), ("hardwareKeyList", []),
    ] as [(String, [Any])] {
      do {
        let result = try VaultStore.perform(operation, arguments: arguments as NSArray)
        XCTFail("\(operation) gave \(result)")
      } catch {
        XCTAssertEqual((error as NSError).userInfo["code"] as? String, "OPERATION_FAILED", operation)
      }
    }
    // nothing was written on top of the store that is not clean
    XCTAssertEqual(try VaultStore.listKeyIds(), [])
    XCTAssertEqual(storeAccounts(), [])

    // the wipe works again: the next call does it and then runs
    VaultStore.clearFailsForTests = false
    XCTAssertEqual(try VaultStore.perform("storeListKeys", arguments: []) as? [String], [])
    XCTAssertFalse(VaultStore.clearPending)
    XCTAssertNil(UserDefaults.standard.object(forKey: "app.xaman.vaultstore.clearPending"))
    try VaultStore.setItem("one", "1", nil)
    XCTAssertEqual(try VaultStore.getItem("one", nil), "1")
  }

  /// The data of the keychain item that holds the device identifier (generic password, service "deviceUID").
  private func deviceIdentifierItem() -> Data? {
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "deviceUID",
      kSecAttrAccount: "deviceUID",
      kSecReturnData: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
    return result as? Data
  }

  /// The store cannot read, list, change or delete a vault entry, the storage encryption key or the device
  /// identifier, and the vault functions do not see the items of the store.
  func testNamespaceSeparation() throws {
    // the device identifier: a generic password, the class of the store items, in another service
    let deviceId = UniqueIdProviderModule.getDeviceUniqueId()
    XCTAssertFalse((deviceId ?? "").isEmpty)
    let deviceItem = deviceIdentifierItem()
    XCTAssertNotNil(deviceItem)
    XCTAssertNil(try VaultStore.getItem("deviceUID", nil))
    XCTAssertFalse(try VaultStore.hasItem("deviceUID"))
    XCTAssertFalse(try VaultStore.removeItem("deviceUID"))
    try VaultStore.setItem("deviceUID", "not the device identifier", nil)
    XCTAssertEqual(deviceIdentifierItem(), deviceItem)
    XCTAssertTrue(try VaultStore.removeItem("deviceUID"))
    XCTAssertEqual(deviceIdentifierItem(), deviceItem)
    try VaultStore.setItem("deviceUID", "not the device identifier", nil)
    VaultStore.clear()
    XCTAssertEqual(deviceIdentifierItem(), deviceItem)
    XCTAssertEqual(UniqueIdProviderModule.getDeviceUniqueId(), deviceId)

    XCTAssertTrue(VaultManagerModule.createVault(vaultName, data: "vault data", key: vaultKey))
    let storageKey = VaultManagerModule.getStorageEncryptionKey()
    XCTAssertNotNil(storageKey)
    try VaultStore.setItem("mine", "store value", nil)

    // the store does not see the vault or the storage encryption key
    XCTAssertEqual(try VaultStore.listKeys(), ["mine"])
    XCTAssertNil(try VaultStore.getItem(vaultName, nil))
    XCTAssertFalse(try VaultStore.hasItem(vaultName))
    XCTAssertFalse(try VaultStore.removeItem(vaultName))
    XCTAssertNil(try VaultStore.getItem("xumm-realm-key", nil))
    XCTAssertFalse(try VaultStore.removeItem("xumm-realm-key"))

    // an item of the store with the name of the vault is another item
    try VaultStore.setItem(vaultName, "not the vault", nil)
    XCTAssertEqual(VaultManagerModule.openVault(vaultName, key: vaultKey, recoverable: false), "vault data")
    XCTAssertEqual(try VaultStore.getItem(vaultName, nil), "not the vault")
    try VaultStore.setItem("xumm-realm-key", "not the storage key", nil)
    XCTAssertEqual(VaultManagerModule.getStorageEncryptionKey(), storageKey)

    // removing everything from the store leaves the vault and the storage encryption key
    VaultStore.clear()
    XCTAssertEqual(try VaultStore.listKeys(), [])
    XCTAssertTrue(VaultManagerModule.vaultExist(vaultName))
    XCTAssertEqual(VaultManagerModule.openVault(vaultName, key: vaultKey, recoverable: false), "vault data")
    XCTAssertEqual(VaultManagerModule.getStorageEncryptionKey(), storageKey)

    // the vault functions do not see an item of the store
    try VaultStore.setItem("mine", "store value", nil)
    XCTAssertFalse(VaultManagerModule.vaultExist("mine"))
    XCTAssertNil(try? Keychain.getItem("mine"))
    // purging a vault with the name of a store item does not touch the store item
    _ = VaultManagerModule.purgeVault("mine")
    XCTAssertEqual(try VaultStore.getItem("mine", nil), "store value")
  }

  /// An item that needs authentication: it is listed and found without a prompt; the value is not given
  /// without the authentication. On a simulator without a passcode such an item cannot be made.
  func testAuthenticationItems() throws {
    guard canAuthenticate() else {
      assertFails("AUTH_NOT_AVAILABLE") { try VaultStore.setItem("locked", "secret", ["requireAuthentication": true]) }
      XCTAssertFalse(try VaultStore.hasItem("locked"))
      return
    }
    try VaultStore.setItem("locked", "secret", ["requireAuthentication": true])
    try VaultStore.setItem("open", "plain", nil)
    XCTAssertTrue(try VaultStore.hasItem("locked"))
    XCTAssertEqual(try VaultStore.listKeys(), ["locked", "open"])
    // the item has an access control, the item without the option has none
    let lockedAccount = try XCTUnwrap(storeAccounts().first { $0.hasPrefix("locked#") })
    let openAccount = try XCTUnwrap(storeAccounts().first { $0.hasPrefix("open#") })
    XCTAssertTrue(hasAccessControl(kSecClassGenericPassword, [kSecAttrService: "app.xaman.vaultstore", kSecAttrAccount: lockedAccount]))
    XCTAssertFalse(hasAccessControl(kSecClassGenericPassword, [kSecAttrService: "app.xaman.vaultstore", kSecAttrAccount: openAccount]))
    // the index entry of an item with authentication has no access control: hasItem and listKeys read only it
    XCTAssertFalse(hasAccessControl(kSecClassGenericPassword, [kSecAttrService: "app.xaman.vaultstore.index", kSecAttrAccount: "locked"]))
    #if targetEnvironment(simulator)
    // A simulator does not enforce the access control of a keychain item: it gives the value without any
    // authentication. That iOS asks, and refuses without an answer, can only be shown on a real phone.
    XCTAssertEqual(try VaultStore.getItem("locked", nil), "secret")
    #else
    // the test context allows no interaction: the read fails, it does not give the value
    assertFails("AUTH_FAILED") { try VaultStore.getItem("locked", nil) }
    #endif
    XCTAssertEqual(try VaultStore.getItem("open", nil), "plain")
    // a new value without the option replaces the item
    try VaultStore.setItem("locked", "now open", nil)
    XCTAssertEqual(try VaultStore.getItem("locked", nil), "now open")
    try VaultStore.setItem("locked", "secret", ["requireAuthentication": true])
    XCTAssertTrue(try VaultStore.removeItem("locked"))
    XCTAssertFalse(try VaultStore.hasItem("locked"))
  }

  /* Hardware-bound keys ==================================================================== */

  private func verify(_ publicKey: String, _ data: String, _ signature: String, hash: String, format: String) throws -> Bool {
    let params: [String: Any] = ["algorithm": "p256", "publicKey": publicKey, "data": data, "signature": signature, "hash": hash, "format": format]
    return try CryptoPrimitives.perform("verify", params: params as NSDictionary) as? Bool ?? false
  }

  func testHardwareSignKey() throws {
    XCTAssertEqual(try VaultStore.listKeyIds(), [])
    XCTAssertNil(try VaultStore.keyInfo("signer"))

    let created = try VaultStore.createKey("signer", ["purpose": "sign"])
    XCTAssertEqual(created["keyId"] as? String, "signer")
    XCTAssertEqual(created["algorithm"] as? String, "p256")
    XCTAssertEqual(created["purpose"] as? String, "sign")
    XCTAssertEqual(created["requireAuthentication"] as? Bool, false)
    XCTAssertEqual(created["hardware"] as? String, VaultStore.hasSecureEnclave ? "secureEnclave" : "software")
    let publicKey = created["publicKey"] as! String
    XCTAssertEqual(publicKey.count, 130)
    XCTAssertTrue(publicKey.hasPrefix("04"))

    let info = try VaultStore.keyInfo("signer")
    XCTAssertEqual(info?["publicKey"] as? String, publicKey)
    XCTAssertEqual(info?["purpose"] as? String, "sign")
    XCTAssertEqual(try VaultStore.listKeyIds(), ["signer"])

    // signatures verify with the software P-256 code, in every form
    let data = "00112233445566778899aabbccddeeff"
    let digest = try CryptoPrimitives.perform("digest", params: ["hash": "sha256", "data": data] as NSDictionary) as! String
    let raw = try VaultStore.sign("signer", data, nil)
    XCTAssertEqual(raw.count, 128)
    XCTAssertTrue(try verify(publicKey, data, raw, hash: "sha256", format: "raw"))
    let der = try VaultStore.sign("signer", data, ["format": "der"])
    XCTAssertTrue(der.hasPrefix("30"))
    XCTAssertTrue(try verify(publicKey, data, der, hash: "sha256", format: "der"))
    let prehashed = try VaultStore.sign("signer", digest, ["hash": "none"])
    XCTAssertTrue(try verify(publicKey, digest, prehashed, hash: "none", format: "raw"))
    XCTAssertTrue(try verify(publicKey, data, prehashed, hash: "sha256", format: "raw"))
    let base64 = try VaultStore.sign("signer", try Crypto.HexToData(hexString: data).base64EncodedString(), ["encoding": "base64"])
    XCTAssertEqual(Data(base64Encoded: base64)?.count, 64)
    XCTAssertFalse(try verify(publicKey, data + "00", raw, hash: "sha256", format: "raw"))

    // refusals
    assertFails("ALREADY_EXISTS") { try VaultStore.createKey("signer", ["purpose": "sign"]) }
    assertFails("INVALID_INPUT") { try VaultStore.createKey("other", nil) }
    assertFails("INVALID_INPUT") { try VaultStore.createKey("other", ["purpose": "encrypt"]) }
    assertFails("INVALID_INPUT") { try VaultStore.createKey("bad id", ["purpose": "sign"]) }
    assertFails("INVALID_INPUT") { try VaultStore.createKey(String(repeating: "k", count: 65), ["purpose": "sign"]) }
    assertFails("INVALID_INPUT") { try VaultStore.sign("signer", "zz", nil) }
    assertFails("INVALID_INPUT") { try VaultStore.sign("signer", "00", ["hash": "none"]) }
    assertFails("INVALID_INPUT") { try VaultStore.sign("signer", data, ["hash": "sha512"]) }
    assertFails("INVALID_INPUT") { try VaultStore.sign("signer", data, ["format": "pem"]) }
    assertFails("NOT_FOUND") { try VaultStore.sign("nobody", data, nil) }
    // a key for signatures does no key agreement
    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("signer", publicKey, nil) }

    XCTAssertTrue(try VaultStore.deleteKey("signer"))
    XCTAssertFalse(try VaultStore.deleteKey("signer"))
    XCTAssertNil(try VaultStore.keyInfo("signer"))
    assertFails("NOT_FOUND") { try VaultStore.sign("signer", data, nil) }
    XCTAssertEqual(try VaultStore.listKeyIds(), [])
  }

  func testHardwareKeyAgreement() throws {
    let created = try VaultStore.createKey("agree.1", ["purpose": "keyAgreement"])
    XCTAssertEqual(created["purpose"] as? String, "keyAgreement")
    let publicKey = created["publicKey"] as! String

    // the other side is a software key: both sides get the same secret
    let peer = try CryptoPrimitives.perform("generateKeyPair", params: ["algorithm": "p256"] as NSDictionary) as! [String: String]
    let mine = try VaultStore.keyAgreement("agree.1", peer["publicKey"], nil)
    let theirs = try CryptoPrimitives.perform("keyAgreement", params: [
      "algorithm": "p256", "privateKey": peer["privateKey"]!, "publicKey": publicKey,
    ] as NSDictionary) as! String
    XCTAssertEqual(mine, theirs)
    XCTAssertEqual(mine.count, 64)

    // two hardware-bound keys
    let second = try VaultStore.createKey("agree.2", ["purpose": "keyAgreement"])
    XCTAssertEqual(try VaultStore.keyAgreement("agree.1", second["publicKey"] as? String, nil),
                   try VaultStore.keyAgreement("agree.2", publicKey, nil))
    XCTAssertEqual(try VaultStore.listKeyIds(), ["agree.1", "agree.2"])

    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("agree.1", "00", nil) }
    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("agree.1", "04" + String(repeating: "11", count: 64), nil) }
    // points that are not on the curve, with coordinates that fit the field: (0, 0) and (0, 1). CryptoKit of iOS 16
    // takes such a point at the import of a key; the module's own check refuses it (issue 653)
    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("agree.1", "04" + String(repeating: "00", count: 64), nil) }
    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("agree.1", "04" + String(repeating: "00", count: 63) + "01", nil) }
    assertFails("INVALID_INPUT") { try VaultStore.keyAgreement("agree.1", "02" + String(publicKey.dropFirst(2).prefix(64)), nil) }
    assertFails("NOT_FOUND") { try VaultStore.keyAgreement("nobody", publicKey, nil) }
    // a key for key agreement does not sign
    assertFails("INVALID_INPUT") { try VaultStore.sign("agree.1", "00", nil) }
  }

  /// A key that needs authentication: its facts and public key are there without a prompt; a use is not.
  func testHardwareKeyWithAuthentication() throws {
    guard canAuthenticate() else {
      assertFails("AUTH_NOT_AVAILABLE") { try VaultStore.createKey("locked", ["purpose": "sign", "requireAuthentication": true]) }
      XCTAssertNil(try VaultStore.keyInfo("locked"))
      return
    }
    let created = try VaultStore.createKey("locked", ["purpose": "sign", "requireAuthentication": true])
    XCTAssertEqual(created["requireAuthentication"] as? Bool, true)
    XCTAssertEqual((try VaultStore.keyInfo("locked"))?["publicKey"] as? String, created["publicKey"] as? String)
    XCTAssertEqual((try VaultStore.keyInfo("locked"))?["requireAuthentication"] as? Bool, true)
    let tag = Data("app.xaman.vaultstore.key.locked".utf8)
    XCTAssertTrue(hasAccessControl(kSecClassKey, [kSecAttrApplicationTag: tag]))
    #if targetEnvironment(simulator)
    // see testAuthenticationItems: a simulator does not enforce the access control
    XCTAssertEqual(try VaultStore.sign("locked", "00", nil).count, 128)
    #else
    assertFails("AUTH_FAILED") { try VaultStore.sign("locked", "00", nil) }
    #endif
    XCTAssertTrue(try VaultStore.deleteKey("locked"))
  }

  /// The keys of the store are the keys with its tag prefix only: another key of the app is not listed,
  /// not used and not deleted.
  func testHardwareKeyNamespace() throws {
    let tag = Data("VaultStoreTestOtherKey".utf8)
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecPrivateKeyAttrs: [kSecAttrIsPermanent: true, kSecAttrApplicationTag: tag] as [CFString: Any],
    ]
    var error: Unmanaged<CFError>?
    XCTAssertNotNil(SecKeyCreateRandomKey(attributes as CFDictionary, &error))
    let otherQuery: [CFString: Any] = [kSecClass: kSecClassKey, kSecAttrApplicationTag: tag]
    defer { SecItemDelete(otherQuery as CFDictionary) }

    _ = try VaultStore.createKey("mine", ["purpose": "sign"])
    XCTAssertEqual(try VaultStore.listKeyIds(), ["mine"])
    XCTAssertNil(try VaultStore.keyInfo("VaultStoreTestOtherKey"))
    XCTAssertFalse(try VaultStore.deleteKey("VaultStoreTestOtherKey"))
    VaultStore.clear()
    XCTAssertEqual(try VaultStore.listKeyIds(), [])
    XCTAssertEqual(SecItemCopyMatching(otherQuery as CFDictionary, nil), errSecSuccess)
  }

  /* Wipe ==================================================================== */

  /// The wipe of the app (clearStorage / wipeLocalDatastore) removes every item and key of the store.
  func testWipeRemovesTheStore() throws {
    try VaultStore.setItem("one", "1", nil)
    try VaultStore.setItem("two", "2", nil)
    _ = try VaultStore.createKey("key.one", ["purpose": "sign"])
    _ = try VaultStore.createKey("key.two", ["purpose": "keyAgreement"])
    XCTAssertTrue(VaultManagerModule.createVault(vaultName, data: "data", key: vaultKey))

    VaultManagerModule.wipeLocalDatastore()

    XCTAssertEqual(try VaultStore.listKeys(), [])
    XCTAssertNil(try VaultStore.getItem("one", nil))
    XCTAssertEqual(try VaultStore.listKeyIds(), [])
    XCTAssertNil(try VaultStore.keyInfo("key.one"))
    // as before: the vaults are gone too
    XCTAssertFalse(VaultManagerModule.vaultExist(vaultName))

    // and clearStorage does the same
    try VaultStore.setItem("three", "3", nil)
    _ = try VaultStore.createKey("key.three", ["purpose": "sign"])
    VaultManagerModule.clearStorage()
    XCTAssertEqual(try VaultStore.listKeys(), [])
    XCTAssertEqual(try VaultStore.listKeyIds(), [])

    // the wipe of the store alone says that nothing is left
    try VaultStore.setItem("four", "4", nil)
    XCTAssertTrue(VaultStore.clear())
    XCTAssertEqual(storeAccounts(), [])
    XCTAssertEqual(VaultStore.info()["clearPending"] as? Bool, false)
  }

  /* The entry point of the module ==================================================================== */

  func testModuleEntryPoint() throws {
    func perform(_ operation: String, _ arguments: [Any]) throws -> Any {
      return try VaultStore.perform(operation, arguments: arguments as NSArray)
    }
    let info = try perform("storeGetInfo", []) as! [String: Any]
    XCTAssertEqual(info["version"] as? Int, 1)
    XCTAssertEqual(info["platform"] as? String, "ios")
    XCTAssertEqual(info["maxKeyLength"] as? Int, 128)
    XCTAssertEqual(info["maxValueBytes"] as? Int, 8192)
    XCTAssertEqual(info["maxKeyIdLength"] as? Int, 64)
    XCTAssertEqual(info["authentication"] as? Bool, canAuthenticate())
    let hardware = info["hardwareKeys"] as! [String: Any]
    XCTAssertEqual(hardware["purposes"] as? [String], ["sign", "keyAgreement"])
    XCTAssertEqual(hardware["hardware"] as? String, VaultStore.hasSecureEnclave ? "secureEnclave" : "software")
    XCTAssertTrue(JSONSerialization.isValidJSONObject(info))

    XCTAssertEqual(try perform("storeSetItem", ["k", "v", NSNull()]) as? Bool, true)
    XCTAssertEqual(try perform("storeGetItem", ["k", ["prompt": "Read the value"]]) as? String, "v")
    XCTAssertEqual(try perform("storeHasItem", ["k"]) as? Bool, true)
    XCTAssertEqual(try perform("storeListKeys", []) as? [String], ["k"])
    XCTAssertEqual(try perform("storeRemoveItem", ["k"]) as? Bool, true)
    // no item: null for JS
    XCTAssertTrue(try perform("storeGetItem", ["k", NSNull()]) is NSNull)
    XCTAssertTrue(try perform("hardwareKeyGetInfo", ["nobody"]) is NSNull)
    XCTAssertEqual(try perform("hardwareKeyList", []) as? [String], [])
    let key = try perform("hardwareKeyCreate", ["entry", ["purpose": "sign"]]) as! [String: Any]
    XCTAssertTrue(JSONSerialization.isValidJSONObject(key))
    XCTAssertEqual((try perform("hardwareKeySign", ["entry", "00", NSNull()]) as? String)?.count, 128)
    XCTAssertEqual(try perform("hardwareKeyDelete", ["entry"]) as? Bool, true)

    // a failure: the stable value and the facts, as JSON for React Native, without the value of the call
    let secret = "a value that must not be in an error 0123456789abcdef0123456789abcdef"
    XCTAssertThrowsError(try perform("storeSetItem", ["bad key", secret, NSNull()])) { error in
      let nsError = error as NSError
      XCTAssertEqual(nsError.domain, "XamanVaultStore")
      XCTAssertEqual(nsError.userInfo["code"] as? String, "INVALID_INPUT")
      XCTAssertEqual(nsError.userInfo["operation"] as? String, "storeSetItem")
      XCTAssertEqual(nsError.userInfo["platform"] as? String, "ios")
      XCTAssertTrue(JSONSerialization.isValidJSONObject(nsError.userInfo))
      XCTAssertFalse("\(nsError)".contains("must not be in an error"))
    }
    XCTAssertThrowsError(try perform("hardwareKeySign", ["nobody", "00", NSNull()])) { error in
      XCTAssertEqual((error as NSError).userInfo["code"] as? String, "NOT_FOUND")
    }
    XCTAssertThrowsError(try perform("noSuchOperation", [])) { error in
      XCTAssertEqual((error as NSError).userInfo["code"] as? String, "NOT_SUPPORTED")
    }
    // missing arguments are INVALID_INPUT, not a crash
    XCTAssertThrowsError(try perform("storeSetItem", [])) { error in
      XCTAssertEqual((error as NSError).userInfo["code"] as? String, "INVALID_INPUT")
    }
    XCTAssertThrowsError(try perform("storeGetItem", [NSNull(), NSNull()])) { error in
      XCTAssertEqual((error as NSError).userInfo["code"] as? String, "INVALID_INPUT")
    }
  }

  /// The stable values for the statuses of the keychain and of the system authentication.
  func testErrorValues() {
    XCTAssertEqual(VaultStore.failure("op", status: errSecUserCanceled).code, "AUTH_CANCELLED")
    XCTAssertEqual(VaultStore.failure("op", status: errSecAuthFailed).code, "AUTH_FAILED")
    XCTAssertEqual(VaultStore.failure("op", status: errSecInteractionNotAllowed).code, "AUTH_FAILED")
    XCTAssertEqual(VaultStore.failure("op", status: errSecMissingEntitlement).code, "OPERATION_FAILED")
    XCTAssertEqual(VaultStore.failure("op", status: errSecMissingEntitlement).osStatus, errSecMissingEntitlement)
    XCTAssertEqual(VaultStore.failure("op", error: LAError(.userCancel)).code, "AUTH_CANCELLED")
    XCTAssertEqual(VaultStore.failure("op", error: LAError(.systemCancel)).code, "AUTH_CANCELLED")
    XCTAssertEqual(VaultStore.failure("op", error: LAError(.passcodeNotSet)).code, "AUTH_NOT_AVAILABLE")
    XCTAssertEqual(VaultStore.failure("op", error: LAError(.authenticationFailed)).code, "AUTH_FAILED")
    XCTAssertEqual(VaultStore.failure("op", error: LAError(.biometryLockout)).code, "AUTH_FAILED")
    let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(errSecUserCanceled))
    XCTAssertEqual(VaultStore.failure("op", error: osError).code, "AUTH_CANCELLED")
    XCTAssertEqual(VaultStore.failure("op", error: osError).osStatus, errSecUserCanceled)
    XCTAssertEqual(VaultStore.failure("op", error: nil).code, "OPERATION_FAILED")
    let facts = VaultStore.failure("op", error: LAError(.userCancel)).nsError(operation: "op").userInfo
    XCTAssertEqual(facts["nativeDomain"] as? String, LAError.errorDomain)
    XCTAssertEqual(facts["nativeCode"] as? Int, LAError.Code.userCancel.rawValue)
  }
}
