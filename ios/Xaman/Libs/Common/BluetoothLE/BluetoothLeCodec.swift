//
//  BluetoothLeCodec.swift
//  Xaman
//
//  The parts of the Bluetooth LE module that need no radio: hex, UUIDs, error facts, the rules for a value.
//  Tested in XamanTests/BluetoothLeTest.swift. The same rules are in src/common/libs/bluetoothLe.ts and in
//  android/app/src/main/java/libs/bluetoothle/BluetoothLeCodec.java.
//

import Foundation

// MARK: - Hex

enum BluetoothLeHex {
  /// Bytes of a hex string (upper or lower case, no separators). nil when the text is not hex.
  static func data(_ hex: String) -> Data? {
    let chars = Array(hex.utf8)
    guard chars.count % 2 == 0 else { return nil }
    var out = Data(capacity: chars.count / 2)
    var index = 0
    while index < chars.count {
      guard let high = nibble(chars[index]), let low = nibble(chars[index + 1]) else { return nil }
      out.append(high << 4 | low)
      index += 2
    }
    return out
  }

  /// Upper case hex.
  static func string(_ data: Data) -> String {
    let digits = Array("0123456789ABCDEF".utf8)
    var out = [UInt8]()
    out.reserveCapacity(data.count * 2)
    for byte in data {
      out.append(digits[Int(byte >> 4)])
      out.append(digits[Int(byte & 0x0F)])
    }
    return String(decoding: out, as: UTF8.self)
  }

  private static func nibble(_ char: UInt8) -> UInt8? {
    switch char {
    case 48...57: return char - 48 // 0-9
    case 65...70: return char - 55 // A-F
    case 97...102: return char - 87 // a-f
    default: return nil
    }
  }
}

// MARK: - UUID

enum BluetoothLeUuid {
  static let baseTail = "-0000-1000-8000-00805F9B34FB"

  /// The 128 bit form, upper case, of a 16 bit, 32 bit or 128 bit UUID. nil when the text is not a UUID.
  static func normalize(_ text: String) -> String? {
    let chars = Array(text.utf8)
    switch chars.count {
    case 4:
      guard chars.allSatisfy(isHex) else { return nil }
      return "0000" + text.uppercased() + baseTail
    case 8:
      guard chars.allSatisfy(isHex) else { return nil }
      return text.uppercased() + baseTail
    case 36:
      for (index, char) in chars.enumerated() {
        let dash = index == 8 || index == 13 || index == 18 || index == 23
        if dash ? char != 45 : !isHex(char) { return nil }
      }
      return text.uppercased()
    default:
      return nil
    }
  }

  private static func isHex(_ char: UInt8) -> Bool {
    return (48...57).contains(char) || (65...70).contains(char) || (97...102).contains(char)
  }
}

// MARK: - Limits

enum BluetoothLeLimits {
  /// The longest value of one characteristic (ATT).
  static let maxValueBytes = 512
  /// The longest name in an advertisement: what an Android phone can send next to a 128 bit service UUID.
  static let maxLocalNameBytes = 13
  /// Connections of the central role at one time.
  static let maxConnections = 8
  /// One GATT operation (write of one packet, discover, subscribe, ...) without an answer.
  static let operationTimeoutMs = 10_000
  /// A read (its length is not known before) and a write of more than one packet: they can take many packets.
  static let longOperationTimeoutMs = 30_000
  /// The wait for the radio state after the manager is made.
  static let stateTimeoutMs = 3_000
  /// The wait for the OS to report the end of a connection after disconnect().
  static let disconnectTimeoutMs = 2_000
  /// JS has this long to answer a read or write request of a central.
  static let requestTimeoutMs = 3_000
  /// A notification that the OS does not take (its queue is full).
  static let notifyTimeoutMs = 5_000
  /// Scan results of one device, with allowDuplicates: one event in this time at most.
  static let duplicateIntervalMs = 250
  /// Read and write requests that wait for JS at one time.
  static let maxOpenRequests = 32
  /// And of one central: one central cannot take all the places.
  static let maxOpenRequestsPerCentral = 8
  /// The first events of one device in a scan that have no rate limit (the advertisement, then its scan response).
  static let scanFirstEvents = 2
  /// Devices of one scan. A device above this number gives no event (its address can be one of many of one sender).
  static let maxScanDevices = 256
  /// The value JS gave for a read is used for the next parts of that read (offset above 0) for this long.
  static let readCacheMs = 5_000
  static let maxReadCache = 64
  /// Writes without response of one central that go to JS in one second; more are dropped (they have no answer).
  static let maxWriteCommandsPerSecond = 200
  /// Scan events of all devices together that go to JS in one second; more are dropped.
  static let maxScanEventsPerSecond = 200
  /// Notifications of one connection that go to JS in one second; more are dropped (they have no answer).
  static let maxValuesPerSecond = 200
  /// Central objects that the peripheral side keeps (see BluetoothLeDeviceList).
  static let maxCentrals = 32
}

/// ATT error codes the module sends to a central.
enum BluetoothLeAtt {
  static let success = 0x00
  static let requestNotSupported = 0x06
  static let invalidOffset = 0x07
  static let invalidLength = 0x0D
  static let unlikelyError = 0x0E
  /// What JS may give to respond().
  static let allowed: Set<Int> = [0x00, 0x02, 0x03, 0x06, 0x07, 0x0D, 0x0E]
}

// MARK: - Device objects

/// The device objects that the Core Bluetooth side must keep for the rules (the rules know a device by its id
/// only). Tested in BluetoothLeTest.
///
/// The list has a limit: a sender can use a new address for each packet. A device above the limit is not kept
/// (and then gets no event). The list is cut back to the devices in use at the start of each scan and at each
/// end of the module, so that one scan with many addresses does not make the next scans blind.
struct BluetoothLeDeviceList<Device> {
  let max: Int
  private var devices = [String: Device]()

  init(max: Int) {
    self.max = max
  }

  /// false: the list is full and this device is not in it. It is not kept.
  mutating func put(_ id: String, _ device: Device) -> Bool {
    if devices[id] == nil && devices.count >= max {
      return false
    }
    devices[id] = device
    return true
  }

  subscript(id: String) -> Device? {
    return devices[id]
  }

  /// Only the devices that are in use stay.
  mutating func keep(where inUse: (String, Device) -> Bool) {
    devices = devices.filter { inUse($0.key, $0.value) }
  }

  mutating func removeAll() {
    devices.removeAll()
  }

  var count: Int { return devices.count }
  var all: [Device] { return Array(devices.values) }
}

// MARK: - Failure

/// A failure for JS: a stable code, or NATIVE_ERROR with the facts of the OS (JS makes the stable value from
/// them). The facts never hold a name, a value or a device identifier.
struct BluetoothLeFailure {
  let code: String
  let message: String
  let facts: [String: Any]

  init(_ code: String, _ message: String, stage: String, facts: [String: Any] = [:]) {
    self.code = code
    self.message = message
    var all = facts
    all["platform"] = "ios"
    all["stage"] = stage
    self.facts = all
  }

  /// An OS error: the domain and the code only. The text of the OS can name a device: it is not passed.
  init(error: Error, stage: String) {
    let nsError = error as NSError
    self.init(
      "NATIVE_ERROR", "\(nsError.domain) \(nsError.code)", stage: stage,
      facts: ["domain": nsError.domain, "code": nsError.code])
  }

  /// The form of an error inside an event (a promise rejection has the same three keys).
  var dictionary: [String: Any] {
    return ["code": code, "message": message, "userInfo": facts]
  }
}

// MARK: - Values of a long write

enum BluetoothLeValues {
  /// One value from the parts of a write (a long write comes as parts with offsets). nil when the parts do not
  /// make one value from offset 0 without a gap, or when it is longer than the limit.
  static func assemble(_ parts: [(offset: Int, value: Data)]) -> Data? {
    var out = Data()
    for part in parts.sorted(by: { $0.offset < $1.offset }) {
      guard part.offset == out.count else { return nil }
      out.append(part.value)
      guard out.count <= BluetoothLeLimits.maxValueBytes else { return nil }
    }
    return out
  }

  /// The part of a value from an offset (a long read). nil when the offset is past the end.
  static func slice(_ value: Data, from offset: Int) -> Data? {
    guard offset >= 0, offset <= value.count else { return nil }
    return value.subdata(in: offset..<value.count)
  }
}
