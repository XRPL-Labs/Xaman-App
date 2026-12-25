//
//  NFCTransportCodec.swift
//  Xaman
//
//  The parts of the NFC transport that need no NFC reader: hex, the structure of a command APDU, NDEF records,
//  error facts and the look at the Tangem SDK state. Tested in XamanTests/NFCTransportTest.swift.
//

import CoreNFC
import Foundation

// MARK: - Hex

enum NFCTransportHex {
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

// MARK: - Command APDU

/// The structure of an ISO 7816-4 command APDU. The same rules as parseApdu in src/common/libs/nfcTransport.ts
/// and NFCTransportApdu.java.
struct NFCTransportApdu: Equatable {
  /// 1, 2S, 3S, 4S, 2E, 3E, 4E
  let kind: String
  let cla: UInt8
  let ins: UInt8
  let p1: UInt8
  let p2: UInt8
  /// number of command data bytes
  let lc: Int
  /// expected response length; nil = no Le field
  let le: Int?
  /// the command data
  let data: Data

  var extended: Bool { return kind.hasSuffix("E") }

  /// The command for Core NFC, made from the parts. Not NFCISO7816APDU(data:): that parser reads a short
  /// command with data and Le = 00 as "expected length 0", not 256 (XamanTests/NFCTransportTest.swift).
  /// Core NFC writes the bytes that go to the tag from these parts: -1 = no Le, 256 = 00, 65536 = 0000.
  var coreNfcApdu: NFCISO7816APDU {
    return NFCISO7816APDU(
      instructionClass: cla, instructionCode: ins, p1Parameter: p1, p2Parameter: p2, data: data, expectedResponseLength: le ?? -1)
  }

  static let maxBytes = 4 + 3 + 65535 + 2

  static func parse(_ data: Data) -> NFCTransportApdu? {
    let bytes = [UInt8](data)
    let length = bytes.count
    guard length >= 4, length <= maxBytes else { return nil }

    func make(_ kind: String, lc: Int, le: Int?) -> NFCTransportApdu {
      let offset = kind.hasSuffix("E") ? 7 : 5
      let body = lc > 0 ? Data(bytes[offset..<(offset + lc)]) : Data()
      return NFCTransportApdu(kind: kind, cla: bytes[0], ins: bytes[1], p1: bytes[2], p2: bytes[3], lc: lc, le: le, data: body)
    }

    if length == 4 {
      return make("1", lc: 0, le: nil)
    }
    if length == 5 {
      return make("2S", lc: 0, le: bytes[4] == 0 ? 256 : Int(bytes[4]))
    }

    if bytes[4] != 0 {
      let lc = Int(bytes[4])
      if length == 5 + lc {
        return make("3S", lc: lc, le: nil)
      }
      if length == 6 + lc {
        let le = bytes[length - 1]
        return make("4S", lc: lc, le: le == 0 ? 256 : Int(le))
      }
      return nil
    }

    // extended length: 00 + two length bytes
    guard length >= 7 else { return nil }
    let value = Int(bytes[5]) << 8 | Int(bytes[6])
    if length == 7 {
      return make("2E", lc: 0, le: value == 0 ? 65536 : value)
    }
    guard value != 0 else { return nil }
    if length == 7 + value {
      return make("3E", lc: value, le: nil)
    }
    if length == 9 + value {
      let le = Int(bytes[length - 2]) << 8 | Int(bytes[length - 1])
      return make("4E", lc: value, le: le == 0 ? 65536 : le)
    }
    return nil
  }

  /// Response data + SW1 SW2 as one hex value: what a PC/SC transmit gives.
  static func response(data: Data, sw1: UInt8, sw2: UInt8) -> String {
    var out = data
    out.append(sw1)
    out.append(sw2)
    return NFCTransportHex.string(out)
  }
}

// MARK: - Failures

/// A failure as JS gets it: a value of the module (`code`), a text, and the facts of the OS.
struct NFCTransportFailure {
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

  /// An OS error: JS makes the stable value from domain + code, so that the mapping can change with an OTA update.
  init(error: Error, stage: String, extra: [String: Any] = [:]) {
    let nsError = error as NSError
    var facts = extra
    facts["domain"] = nsError.domain
    facts["code"] = nsError.code
    facts["description"] = nsError.localizedDescription
    if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError {
      facts["underlyingDomain"] = underlying.domain
      facts["underlyingCode"] = underlying.code
    }
    self.init("NATIVE_ERROR", nsError.localizedDescription, stage: stage, facts: facts)
  }

  /// The form of an error inside an event or a synchronous result (a promise rejection has the same three keys).
  var dictionary: [String: Any] {
    return ["code": code, "message": message, "userInfo": facts]
  }
}

// MARK: - NDEF

enum NFCTransportNdef {
  /// {tnf, type, id, payload} with hex values.
  static func dictionary(_ record: NFCNDEFPayload) -> [String: Any] {
    return [
      "tnf": Int(record.typeNameFormat.rawValue),
      "type": NFCTransportHex.string(record.type),
      "id": NFCTransportHex.string(record.identifier),
      "payload": NFCTransportHex.string(record.payload),
    ]
  }

  /// The rules for one NDEF record, the same in JS (checkedRecords) and on Android (NFCTransportApdu.isNdefRecord):
  /// type name format 0 to 5 (6 "unchanged" is for a chunk and 7 is reserved: not a record of its own);
  /// format 0 (empty) has no type, id or payload; format 5 (unknown) has no type; type and id have 255 bytes
  /// at most. (NFCTypeNameFormat(rawValue:) itself takes any number.)
  static func isRecord(tnf: Int, typeLength: Int, idLength: Int, payloadLength: Int) -> Bool {
    guard tnf >= 0, tnf <= 5, typeLength <= 255, idLength <= 255 else { return false }
    if tnf == 0 { return typeLength == 0 && idLength == 0 && payloadLength == 0 }
    if tnf == 5 { return typeLength == 0 }
    return true
  }

  /// No key or null: empty. Text: its bytes, nil when it is not hex. Any other value: nil.
  static func hexValue(_ value: Any?) -> Data? {
    guard let value = value, !(value is NSNull) else { return Data() }
    guard let text = value as? String else { return nil }
    return NFCTransportHex.data(text)
  }

  /// nil when a record is not valid.
  static func payloads(_ records: [Any]) -> [NFCNDEFPayload]? {
    guard !records.isEmpty else { return nil }
    var out = [NFCNDEFPayload]()
    for item in records {
      guard let record = item as? [String: Any],
            let tnf = record["tnf"] as? NSNumber,
            tnf.doubleValue == Double(tnf.intValue),
            let type = hexValue(record["type"]),
            let identifier = hexValue(record["id"]),
            let payload = hexValue(record["payload"]),
            isRecord(tnf: tnf.intValue, typeLength: type.count, idLength: identifier.count, payloadLength: payload.count),
            let format = NFCTypeNameFormat(rawValue: UInt8(tnf.intValue))
      else {
        return nil
      }
      out.append(NFCNDEFPayload(format: format, type: type, identifier: identifier, payload: payload))
    }
    return out
  }

  static func statusName(_ status: NFCNDEFStatus) -> String {
    switch status {
    case .readWrite: return "readWrite"
    case .readOnly: return "readOnly"
    case .notSupported: return "notSupported"
    @unknown default: return "unknown"
    }
  }
}

// MARK: - Options

enum NFCTransportOptions {
  /// The polling option for the `poll` list, or the value that this build cannot poll for.
  static func polling(_ value: Any?) -> (option: NFCTagReaderSession.PollingOption?, refused: String?) {
    guard let value = value, !(value is NSNull) else { return (.iso14443, nil) }
    guard let names = value as? [String], !names.isEmpty else { return (nil, "poll") }
    var option: NFCTagReaderSession.PollingOption = []
    for name in names {
      switch name {
      case "iso14443": option.insert(.iso14443)
      case "iso15693": option.insert(.iso15693)
      // iso18092 (FeliCa) needs a system code list in Info.plist: this build has none
      default: return (nil, name)
      }
    }
    return (option, nil)
  }
}

// MARK: - The other user of the NFC reader

/// Does the Tangem SDK have a card session? The SDK and its React Native module have no API for this, and they
/// are not changed for it: the state is read from their stored properties (RNTangemSdk.sdk -> TangemSdk.cardSession
/// -> CardSession.state). When a property is not found the answer is "unknown" and the OS decides.
enum NFCTransportOtherSession {
  /// state: none | tangem | unknown. detail: where the answer comes from.
  static func state(tangemModule: Any?) -> (state: String, detail: String) {
    guard let module = tangemModule else { return ("none", "moduleNotLoaded") }
    if module is NSNull { return ("unknown", "moduleNotReadable") }

    guard let sdkSlot = child(of: module, named: ["$__lazy_storage_$_sdk", "sdk"]) else {
      return ("unknown", "sdkNotFound")
    }
    guard let sdk = unwrap(sdkSlot) else { return ("none", "sdkNotMade") }

    guard let sessionSlot = child(of: sdk, named: ["cardSession"]) else { return ("unknown", "cardSessionNotFound") }
    guard let session = unwrap(sessionSlot) else { return ("none", "noCardSession") }

    guard let stateValue = child(of: session, named: ["state"]) else { return ("unknown", "stateNotFound") }
    switch String(describing: stateValue) {
    case "active": return ("tangem", "active")
    case "inactive": return ("none", "inactive")
    default: return ("unknown", "stateNotReadable")
    }
  }

  static func child(of value: Any, named names: [String]) -> Any? {
    var mirror: Mirror? = Mirror(reflecting: value)
    while let current = mirror {
      for child in current.children {
        if let label = child.label, names.contains(label) {
          return child.value
        }
      }
      mirror = current.superclassMirror
    }
    return nil
  }

  /// The value inside an Optional (nil when it is empty); any other value as it is.
  static func unwrap(_ value: Any) -> Any? {
    let mirror = Mirror(reflecting: value)
    guard mirror.displayStyle == .optional else { return value }
    return mirror.children.first?.value
  }
}
