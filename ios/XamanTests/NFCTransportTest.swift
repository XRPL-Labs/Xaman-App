//
//  NFCTransportTest.swift
//  XamanTests
//
//  The NFC transport without an NFC reader: hex, command APDU structure, NDEF records, error facts, the look
//  at the Tangem SDK state, and what the module answers on a device that cannot read tags (the simulator).
//  The same commands are checked in android/app/src/test/java/libs/nfc and in
//  src/common/libs/__tests__/nfcTransport.test.ts.
//

import CoreNFC
import XCTest
@testable import Xaman

// MARK: - Objects with the stored properties of the Tangem module and SDK

private enum LikeCardSessionState {
  case inactive
  case active
}

private final class LikeCardSession {
  var state: LikeCardSessionState = .inactive
}

private final class LikeTangemSdk {
  private var cardSession: LikeCardSession?

  func set(_ session: LikeCardSession?) {
    cardSession = session
  }
}

private final class LikeTangemModule: NSObject {
  private lazy var sdk: LikeTangemSdk = {
    return LikeTangemSdk()
  }()

  func makeSdk() -> LikeTangemSdk {
    return sdk
  }
}

private final class NoSdkModule: NSObject {
  var other = 1
}

private final class SdkWithoutSession {
  var other = 1
}

private final class ModuleWithOtherSdk: NSObject {
  private var sdk = SdkWithoutSession()

  func touch() -> Int {
    return sdk.other
  }
}

/// startSession of the real module (node_modules/tangem-sdk-react-native/ios/SwiftTangemSdkPluging.swift)
@objc private protocol TangemModuleStart {
  func startSession(_ options: NSDictionary, resolve: @escaping (Any?) -> Void, reject: @escaping (String?, String?, Error?) -> Void)
}

class NFCTransportTest: XCTestCase {
  private func apdu(_ hex: String) -> NFCTransportApdu? {
    guard let data = NFCTransportHex.data(hex) else { return nil }
    return NFCTransportApdu.parse(data)
  }

  private func assertApdu(_ hex: String, _ kind: String, _ lc: Int, _ le: Int?, line: UInt = #line) {
    guard let parsed = apdu(hex) else {
      return XCTFail("not a command: \(hex.prefix(40))", line: line)
    }
    XCTAssertEqual(parsed.kind, kind, line: line)
    XCTAssertEqual(parsed.lc, lc, line: line)
    XCTAssertEqual(parsed.le, le, line: line)
    XCTAssertEqual(parsed.extended, kind.hasSuffix("E"), line: line)
  }

  private func rep(_ text: String, _ count: Int) -> String {
    return String(repeating: text, count: count)
  }

  // MARK: - Hex

  func testHex() {
    XCTAssertEqual(NFCTransportHex.data(""), Data())
    XCTAssertEqual(NFCTransportHex.data("00a404Ff"), Data([0x00, 0xA4, 0x04, 0xFF]))
    XCTAssertEqual(NFCTransportHex.string(Data([0x00, 0xA4, 0x04, 0xFF])), "00A404FF")
    XCTAssertEqual(NFCTransportHex.string(Data()), "")

    XCTAssertNil(NFCTransportHex.data("0"))
    XCTAssertNil(NFCTransportHex.data("0G"))
    XCTAssertNil(NFCTransportHex.data("00 A4"))
    XCTAssertNil(NFCTransportHex.data("0x00"))
    XCTAssertNil(NFCTransportHex.data("é0"))
  }

  // MARK: - Command APDU

  func testShortCommands() {
    assertApdu("00A40400", "1", 0, nil)
    assertApdu("00B0000000", "2S", 0, 256)
    assertApdu("00B00000FF", "2S", 0, 255)
    assertApdu("00A4040008A000000812010208", "3S", 8, nil)
    assertApdu("00A4040008A00000081201020800", "4S", 8, 256)
    assertApdu("00A4040008A00000081201020810", "4S", 8, 16)
    assertApdu("00CA0000FF" + rep("AB", 255), "3S", 255, nil)
  }

  func testExtendedCommands() {
    assertApdu("00B00000000000", "2E", 0, 65536)
    assertApdu("00B00000000100", "2E", 0, 256)
    assertApdu("00D60000000100" + rep("AB", 256), "3E", 256, nil)
    assertApdu("00D60000000100" + rep("AB", 256) + "0000", "4E", 256, 65536)
    assertApdu("00D60000000100" + rep("AB", 256) + "0400", "4E", 256, 1024)
    assertApdu("00D6000000FFFF" + rep("AB", 65535) + "0000", "4E", 65535, 65536)
  }

  func testCommandsOfTheTangemCliUtility() {
    // frame(0xf2, 0, 0, three zero bytes) and its READ command with the default access code
    assertApdu("00F2000003000000", "3S", 3, nil)
    assertApdu("00F2000022102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203", "3S", 34, nil)
    // data longer than 255 bytes: extended Lc, no Le
    assertApdu("00F2000000012C" + rep("07", 300), "3E", 300, nil)
  }

  func testNotACommand() {
    XCTAssertNil(apdu(""))
    XCTAssertNil(apdu("00"))
    XCTAssertNil(apdu("00A404"))
    // Lc says 8, 2 bytes follow
    XCTAssertNil(apdu("00A4040008A000"))
    // Lc says 3, 5 bytes follow
    XCTAssertNil(apdu("00A4040003AABBCCDDEE"))
    // extended marker and not enough length bytes
    XCTAssertNil(apdu("00A404000000"))
    // extended Lc of zero with bytes after it
    XCTAssertNil(apdu("00A4040000000001"))
    // extended Lc says 256, 255 bytes follow
    XCTAssertNil(apdu("00D60000000100" + rep("AB", 255)))
    // longer than the longest extended command
    XCTAssertNil(apdu("00D6000000FFFF" + rep("AB", 65535) + "000000"))
  }

  /// The command that goes to Core NFC has the parts of the command that JS gave.
  func testTheCoreNfcCommandHasTheSameParts() {
    let commands: [(hex: String, dataLength: Int, le: Int)] = [
      ("00A40400", 0, -1),
      ("00B0000000", 0, 256),
      ("00B0000010", 0, 16),
      ("00A4040008A000000812010208", 8, -1),
      ("00A4040008A00000081201020800", 8, 256),
      ("00A4040008A00000081201020810", 8, 16),
      ("00B00000000100", 0, 256),
      ("00B00000000000", 0, 65536),
      ("00D60000000100" + rep("AB", 256), 256, -1),
      ("00D60000000100" + rep("AB", 256) + "0000", 256, 65536),
      ("00F2000022102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203", 34, -1),
      ("00F2000000012C" + rep("07", 300), 300, -1),
    ]
    for command in commands {
      guard let data = NFCTransportHex.data(command.hex), let parsed = NFCTransportApdu.parse(data) else {
        XCTFail("not a command: \(command.hex.prefix(40))")
        continue
      }
      let apdu = parsed.coreNfcApdu
      let name = String(command.hex.prefix(40))
      XCTAssertEqual(apdu.instructionClass, data[0], name)
      XCTAssertEqual(apdu.instructionCode, data[1], name)
      XCTAssertEqual(apdu.p1Parameter, data[2], name)
      XCTAssertEqual(apdu.p2Parameter, data[3], name)
      XCTAssertEqual(apdu.data?.count ?? 0, command.dataLength, name)
      XCTAssertEqual(apdu.expectedResponseLength, command.le, name)
      // the data is the data of the command, byte for byte
      let offset = parsed.extended ? 7 : 5
      let expected = command.dataLength > 0 ? data.subdata(in: offset..<(offset + command.dataLength)) : Data()
      XCTAssertEqual(apdu.data ?? Data(), expected, name)
      XCTAssertEqual(parsed.data, expected, name)
    }
  }

  /// Core NFC's own parser, NFCISO7816APDU(data:), agrees with this module on the commands without Le
  /// (the commands of the Tangem protocol). The module does not use it: for a short command with data and
  /// Le = 00 it gave "expected length 0" on the iOS 26.5 simulator, where ISO 7816-4 says 256.
  func testCoreNfcParserAgreesOnCommandsWithoutLe() {
    let commands = [
      "00A40400",
      "00A4040008A000000812010208",
      "00D60000000100" + rep("AB", 256),
      "00F2000003000000",
      "00F2000022102091B4D142823F7D20C5F08DF69122DE43F35F057A988D9619F6D3138485C9A203",
      "00F2000000012C" + rep("07", 300),
    ]
    for hex in commands {
      guard let data = NFCTransportHex.data(hex), let parsed = NFCTransportApdu.parse(data) else {
        XCTFail("not a command: \(hex.prefix(40))")
        continue
      }
      guard let coreNfc = NFCISO7816APDU(data: data) else {
        XCTFail("Core NFC refuses: \(hex.prefix(40))")
        continue
      }
      let mine = parsed.coreNfcApdu
      let name = String(hex.prefix(40))
      XCTAssertEqual(coreNfc.instructionClass, mine.instructionClass, name)
      XCTAssertEqual(coreNfc.instructionCode, mine.instructionCode, name)
      XCTAssertEqual(coreNfc.p1Parameter, mine.p1Parameter, name)
      XCTAssertEqual(coreNfc.p2Parameter, mine.p2Parameter, name)
      XCTAssertEqual(coreNfc.data ?? Data(), mine.data ?? Data(), name)
      XCTAssertEqual(coreNfc.expectedResponseLength, -1, name)
      XCTAssertEqual(mine.expectedResponseLength, -1, name)
    }
  }

  func testALongResponseKeepsEveryByte() {
    // 300 bytes of data + status word
    let data = Data((0..<300).map { UInt8($0 & 0xFF) })
    let hex = NFCTransportApdu.response(data: data, sw1: 0x90, sw2: 0x00)
    XCTAssertEqual(hex.count, 604)
    XCTAssertTrue(hex.hasSuffix("9000"))
    var expected = data
    expected.append(contentsOf: [0x90, 0x00])
    XCTAssertEqual(NFCTransportHex.data(hex), expected)

    XCTAssertEqual(NFCTransportApdu.response(data: Data(), sw1: 0x6A, sw2: 0x82), "6A82")
  }

  // MARK: - NDEF

  func testNdefRecordsRoundTrip() {
    let records: [[String: Any]] = [
      // well known type "U": https://xaman.app
      ["tnf": 1, "type": "55", "id": "", "payload": "0478616D616E2E617070"],
      ["tnf": 2, "type": "746578742F706C61696E", "id": "01", "payload": "68656C6C6F"],
    ]
    guard let payloads = NFCTransportNdef.payloads(records) else {
      return XCTFail("valid records refused")
    }
    XCTAssertEqual(payloads.count, 2)
    XCTAssertEqual(payloads[0].typeNameFormat, .nfcWellKnown)
    XCTAssertEqual(payloads[0].type, Data([0x55]))
    XCTAssertEqual(payloads[1].typeNameFormat, .media)
    XCTAssertEqual(payloads[1].identifier, Data([0x01]))

    let back = payloads.map(NFCTransportNdef.dictionary)
    XCTAssertEqual(back[0]["tnf"] as? Int, 1)
    XCTAssertEqual(back[0]["type"] as? String, "55")
    XCTAssertEqual(back[0]["id"] as? String, "")
    XCTAssertEqual(back[0]["payload"] as? String, "0478616D616E2E617070")
    XCTAssertEqual(back[1]["tnf"] as? Int, 2)
    XCTAssertEqual(back[1]["payload"] as? String, "68656C6C6F")

    // lower case hex in, upper case out
    let lower = NFCTransportNdef.payloads([["tnf": 1, "type": "55", "id": "", "payload": "0478616d616e"]])
    XCTAssertEqual(lower.map { NFCTransportNdef.dictionary($0[0])["payload"] as? String }, "0478616D616E")
  }

  func testNdefRecordsThatAreNotValid() {
    XCTAssertNil(NFCTransportNdef.payloads([]))
    XCTAssertNil(NFCTransportNdef.payloads(["text"]))
    XCTAssertNil(NFCTransportNdef.payloads([["type": "55", "payload": "00"]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 7, "type": "", "id": "", "payload": ""]]))
    // "unchanged" is for a chunk, not for a record of its own
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 6, "type": "", "id": "", "payload": "00"]]))
    // an empty record has no type, id or payload
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 0, "type": "", "id": "", "payload": "00"]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 0, "type": "55", "id": "", "payload": ""]]))
    // a record of unknown type has no type
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 5, "type": "55", "id": "", "payload": "00"]]))
    // a value that is not text
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1, "type": 55, "id": "", "payload": ""]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1, "type": "55", "id": "", "payload": ["00"]]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": "1", "type": "55", "id": "", "payload": ""]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": -1, "type": "", "id": "", "payload": ""]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1.5, "type": "55", "id": "", "payload": ""]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1, "type": "5", "id": "", "payload": ""]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1, "type": "55", "id": "", "payload": "zz"]]))
    XCTAssertNil(NFCTransportNdef.payloads([["tnf": 1, "type": rep("55", 256), "id": "", "payload": ""]]))
    // one record that is not valid refuses the message
    XCTAssertNil(NFCTransportNdef.payloads([
      ["tnf": 1, "type": "55", "id": "", "payload": "00"],
      ["tnf": 1, "type": "55", "id": "", "payload": "0"],
    ]))
  }

  /// The same answers as Android (NFCTransportApduTest.ndefRecordRules) and JS (nfcTransport.test.ts).
  func testNdefRecordRules() {
    // no key and null are "empty"
    XCTAssertEqual(NFCTransportNdef.payloads([["tnf": 0]])?.count, 1)
    XCTAssertEqual(NFCTransportNdef.payloads([["tnf": 0, "type": NSNull(), "id": NSNull(), "payload": NSNull()]])?.count, 1)
    XCTAssertEqual(NFCTransportNdef.payloads([["tnf": 1, "type": "55", "id": NSNull(), "payload": "00"]])?.count, 1)
    XCTAssertEqual(NFCTransportNdef.payloads([["tnf": 5, "payload": "00"]])?.first?.typeNameFormat, .unknown)
    XCTAssertEqual(NFCTransportNdef.payloads([["tnf": 5, "id": "01", "payload": "00"]])?.count, 1)
    for tnf in 1...4 {
      XCTAssertEqual(NFCTransportNdef.payloads([["tnf": tnf, "type": "55", "id": "01", "payload": "00"]])?.count, 1, "\(tnf)")
      XCTAssertEqual(NFCTransportNdef.payloads([["tnf": tnf]])?.count, 1, "\(tnf)")
    }

    XCTAssertTrue(NFCTransportNdef.isRecord(tnf: 0, typeLength: 0, idLength: 0, payloadLength: 0))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 0, typeLength: 0, idLength: 1, payloadLength: 0))
    XCTAssertTrue(NFCTransportNdef.isRecord(tnf: 1, typeLength: 255, idLength: 255, payloadLength: 70000))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 1, typeLength: 256, idLength: 0, payloadLength: 0))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 1, typeLength: 0, idLength: 256, payloadLength: 0))
    XCTAssertTrue(NFCTransportNdef.isRecord(tnf: 5, typeLength: 0, idLength: 3, payloadLength: 9))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 5, typeLength: 1, idLength: 0, payloadLength: 0))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 6, typeLength: 0, idLength: 0, payloadLength: 0))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: 7, typeLength: 0, idLength: 0, payloadLength: 0))
    XCTAssertFalse(NFCTransportNdef.isRecord(tnf: -1, typeLength: 0, idLength: 0, payloadLength: 0))
  }

  func testNdefStatusNames() {
    XCTAssertEqual(NFCTransportNdef.statusName(.readWrite), "readWrite")
    XCTAssertEqual(NFCTransportNdef.statusName(.readOnly), "readOnly")
    XCTAssertEqual(NFCTransportNdef.statusName(.notSupported), "notSupported")
  }

  // MARK: - Options

  func testPollingOptions() {
    XCTAssertEqual(NFCTransportOptions.polling(nil).option, [.iso14443])
    XCTAssertEqual(NFCTransportOptions.polling(NSNull()).option, [.iso14443])
    XCTAssertEqual(NFCTransportOptions.polling(["iso14443"]).option, [.iso14443])
    XCTAssertEqual(NFCTransportOptions.polling(["iso14443", "iso15693"]).option, [.iso14443, .iso15693])
    XCTAssertEqual(NFCTransportOptions.polling(["iso15693"]).option, [.iso15693])

    // FeliCa needs a system code list in Info.plist: this build has none
    XCTAssertNil(NFCTransportOptions.polling(["iso18092"]).option)
    XCTAssertEqual(NFCTransportOptions.polling(["iso18092"]).refused, "iso18092")
    XCTAssertNil(NFCTransportOptions.polling(["iso14443", "other"]).option)
    XCTAssertEqual(NFCTransportOptions.polling([String]()).refused, "poll")
    XCTAssertEqual(NFCTransportOptions.polling("iso14443").refused, "poll")
  }

  // MARK: - Failures

  func testFailureOfAnOsErrorGivesDomainCodeDescription() {
    let underlying = NSError(domain: "nfcd", code: 28, userInfo: nil)
    let error = NSError(domain: NFCErrorDomain, code: NFCReaderError.Code.readerSessionInvalidationErrorUserCanceled.rawValue, userInfo: [
      NSLocalizedDescriptionKey: "Session invalidated by user",
      NSUnderlyingErrorKey: underlying,
    ])
    let failure = NFCTransportFailure(error: error, stage: "session")

    XCTAssertEqual(failure.code, "NATIVE_ERROR")
    XCTAssertEqual(failure.message, "Session invalidated by user")
    XCTAssertEqual(failure.facts["platform"] as? String, "ios")
    XCTAssertEqual(failure.facts["stage"] as? String, "session")
    // the JS mapping uses this domain text and these codes
    XCTAssertEqual(failure.facts["domain"] as? String, "NFCError")
    XCTAssertEqual(failure.facts["code"] as? Int, 200)
    XCTAssertEqual(failure.facts["description"] as? String, "Session invalidated by user")
    XCTAssertEqual(failure.facts["underlyingDomain"] as? String, "nfcd")
    XCTAssertEqual(failure.facts["underlyingCode"] as? Int, 28)

    let dictionary = failure.dictionary
    XCTAssertEqual(dictionary["code"] as? String, "NATIVE_ERROR")
    XCTAssertEqual((dictionary["userInfo"] as? [String: Any])?["code"] as? Int, 200)
    XCTAssertTrue(JSONSerialization.isValidJSONObject(dictionary))
  }

  func testTheCoreNfcCodesOfTheJsMapping() {
    XCTAssertEqual(NFCReaderError.Code.readerErrorUnsupportedFeature.rawValue, 1)
    XCTAssertEqual(NFCReaderError.Code.readerErrorSecurityViolation.rawValue, 2)
    XCTAssertEqual(NFCReaderError.Code.readerErrorRadioDisabled.rawValue, 6)
    XCTAssertEqual(NFCReaderError.Code.readerTransceiveErrorTagConnectionLost.rawValue, 100)
    XCTAssertEqual(NFCReaderError.Code.readerTransceiveErrorTagResponseError.rawValue, 102)
    XCTAssertEqual(NFCReaderError.Code.readerTransceiveErrorSessionInvalidated.rawValue, 103)
    XCTAssertEqual(NFCReaderError.Code.readerTransceiveErrorTagNotConnected.rawValue, 104)
    XCTAssertEqual(NFCReaderError.Code.readerTransceiveErrorPacketTooLong.rawValue, 105)
    XCTAssertEqual(NFCReaderError.Code.readerSessionInvalidationErrorUserCanceled.rawValue, 200)
    XCTAssertEqual(NFCReaderError.Code.readerSessionInvalidationErrorSessionTimeout.rawValue, 201)
    XCTAssertEqual(NFCReaderError.Code.readerSessionInvalidationErrorSessionTerminatedUnexpectedly.rawValue, 202)
    XCTAssertEqual(NFCReaderError.Code.readerSessionInvalidationErrorSystemIsBusy.rawValue, 203)
    XCTAssertEqual(NFCReaderError.Code.ndefReaderSessionErrorTagNotWritable.rawValue, 400)
    XCTAssertEqual(NFCReaderError.Code.ndefReaderSessionErrorTagSizeTooSmall.rawValue, 402)
    XCTAssertEqual(NFCReaderError.Code.ndefReaderSessionErrorZeroLengthMessage.rawValue, 403)
  }

  func testFailureOfTheModule() {
    let failure = NFCTransportFailure("APDU_TOO_LONG", "too long", stage: "transceive", facts: ["length": 300])
    XCTAssertEqual(failure.code, "APDU_TOO_LONG")
    XCTAssertEqual(failure.facts["platform"] as? String, "ios")
    XCTAssertEqual(failure.facts["stage"] as? String, "transceive")
    XCTAssertEqual(failure.facts["length"] as? Int, 300)
    XCTAssertNil(failure.facts["domain"])
  }

  // MARK: - The identifier list of the build

  /// Core NFC tries the identifiers in this order. The first two are the list of before this module: a Tangem
  /// card must keep selecting the Tangem application first. docs/nfc-transport.md has the reason for each one.
  func testTheIdentifierListOfTheBuild() throws {
    let key = "com.apple.developer.nfc.readersession.iso7816.select-identifiers"
    let list = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: key) as? [String])
    XCTAssertEqual(list, [
      "A000000812010208",
      "D2760000850101",
      "A0000006472F0001",
      "A000000308",
      "D27600012401",
      "A00000080400010101",
      "5361746F43686970",
      "F0436F696E6B697465434152447631",
    ])
    for identifier in list {
      let bytes = try XCTUnwrap(NFCTransportHex.data(identifier), identifier)
      // ISO 7816-4: an application identifier has 5 to 16 bytes
      XCTAssertTrue((5...16).contains(bytes.count), identifier)
      XCTAssertEqual(identifier, identifier.uppercased())
    }
    XCTAssertEqual(Set(list).count, list.count)
  }

  // MARK: - The Tangem SDK state

  func testOtherSessionWithoutModule() {
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: nil).state, "none")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: nil).detail, "moduleNotLoaded")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: NSNull()).state, "unknown")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: NSNull()).detail, "moduleNotReadable")
  }

  func testOtherSessionFollowsTheStoredProperties() {
    let module = LikeTangemModule()
    // the lazy SDK object is not made yet; the look does not make it
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "sdkNotMade")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "sdkNotMade")

    let sdk = module.makeSdk()
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).state, "none")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "noCardSession")

    let session = LikeCardSession()
    sdk.set(session)
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).state, "none")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "inactive")

    session.state = .active
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).state, "tangem")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "active")

    session.state = .inactive
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).state, "none")

    sdk.set(nil)
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "noCardSession")
  }

  func testOtherSessionIsUnknownWhenAPropertyIsNotThere() {
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: NoSdkModule()).state, "unknown")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: NoSdkModule()).detail, "sdkNotFound")

    let module = ModuleWithOtherSdk()
    XCTAssertEqual(module.touch(), 1)
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).state, "unknown")
    XCTAssertEqual(NFCTransportOtherSession.state(tangemModule: module).detail, "cardSessionNotFound")
  }

  /// The real Tangem module and the real TangemSdk object have the stored properties the look reads.
  /// (CardSession.state itself needs a card session, which needs an NFC reader: not covered here.)
  func testOtherSessionReadsTheRealTangemModule() throws {
    let moduleClass = try XCTUnwrap(NSClassFromString("RNTangemSdk") as? NSObject.Type, "no RNTangemSdk class in the app")
    let module = moduleClass.init()

    let before = NFCTransportOtherSession.state(tangemModule: module)
    XCTAssertEqual(before.state, "none")
    XCTAssertEqual(before.detail, "sdkNotMade")

    // startSession of the module sets the SDK configuration: this makes the TangemSdk object
    let started = expectation(description: "Tangem startSession")
    unsafeBitCast(module, to: TangemModuleStart.self).startSession(
      NSDictionary(),
      resolve: { _ in started.fulfill() },
      reject: { _, _, _ in started.fulfill() }
    )
    wait(for: [started], timeout: 10)

    let after = NFCTransportOtherSession.state(tangemModule: module)
    XCTAssertEqual(after.state, "none")
    XCTAssertEqual(after.detail, "noCardSession")
  }

  // MARK: - Names and owner

  /// The Objective-C class names start with the name of the app (`NFC` is the prefix of Core NFC); the JS
  /// name of the module stays NFCTransportModule.
  func testTheObjectiveCNames() throws {
    XCTAssertNotNil(NSClassFromString("XamanNFCTransport"))
    XCTAssertNil(NSClassFromString("NFCTransport"))
    XCTAssertNil(NSClassFromString("NFCTransportModule"))
    let moduleClass = try XCTUnwrap(NSClassFromString("XamanNFCTransportModule") as? NSObject.Type)
    let name = moduleClass.perform(NSSelectorFromString("moduleName"))?.takeUnretainedValue() as? String
    XCTAssertEqual(name, "NFCTransportModule")
  }

  /// A module object that goes away after a newer one was attached (a reload) does not take the events and
  /// the Tangem look away from the newer one.
  func testOnlyTheAttachedOwnerCanDetach() {
    let transport = XamanNFCTransport.shared
    let older = NSObject()
    let newer = NSObject()
    let module = LikeTangemModule()
    let session = LikeCardSession()
    session.state = .active
    module.makeSdk().set(session)

    transport.attach(owner: older, eventSink: { _ in }, tangemModuleProvider: { return nil })
    transport.attach(owner: newer, eventSink: { _ in }, tangemModuleProvider: { return module })

    XCTAssertFalse(transport.detach(owner: older))
    XCTAssertEqual(run("getStatus") { transport.getStatus($0) }.result?["otherSessionDetail"] as? String, "active")

    XCTAssertTrue(transport.detach(owner: newer))
    XCTAssertEqual(run("getStatus") { transport.getStatus($0) }.result?["otherSessionDetail"] as? String, "moduleNotReadable")
    XCTAssertFalse(transport.detach(owner: newer))
  }

  // MARK: - The module on a device that cannot read tags (the simulator)

  private typealias Outcome = (result: [String: Any]?, code: String?, facts: [String: Any]?)

  private func run(_ name: String, _ call: (@escaping XamanNFCTransport.Completion) -> Void) -> Outcome {
    let done = expectation(description: name)
    var outcome: Outcome = (nil, nil, nil)
    call { result, code, _, facts in
      outcome = (result, code, facts)
      done.fulfill()
    }
    wait(for: [done], timeout: 10)
    return outcome
  }

  func testTheModuleWithoutAReader() throws {
    try XCTSkipIf(NFCTagReaderSession.readingAvailable, "this device can read tags")
    let transport = XamanNFCTransport.shared
    transport.attach(owner: self, eventSink: { _ in }, tangemModuleProvider: { return nil })

    let status = run("getStatus") { transport.getStatus($0) }
    XCTAssertEqual(status.result?["supported"] as? Bool, false)
    XCTAssertEqual(status.result?["enabled"] as? Bool, false)
    XCTAssertEqual(status.result?["sessionActive"] as? Bool, false)
    XCTAssertTrue(status.result?["sessionId"] is NSNull)
    XCTAssertEqual(status.result?["tagConnected"] as? Bool, false)
    XCTAssertTrue(status.result?["tag"] is NSNull)
    XCTAssertEqual(status.result?["otherSession"] as? String, "none")
    XCTAssertEqual(status.result?["otherSessionDetail"] as? String, "moduleNotLoaded")

    let start = run("startSession") { transport.startSession(["message": "Hold the card"], completion: $0) }
    XCTAssertNil(start.result)
    XCTAssertEqual(start.code, "NOT_SUPPORTED")
    XCTAssertEqual(start.facts?["stage"] as? String, "start")
    XCTAssertEqual(start.facts?["platform"] as? String, "ios")

    let transceive = run("transceive") { transport.transceive("00A40400", completion: $0) }
    XCTAssertEqual(transceive.code, "NO_SESSION")
    // what is not a command is refused before the question "is there a session"
    XCTAssertEqual(run("transceive not valid") { transport.transceive("00A404", completion: $0) }.code, "INVALID_APDU")
    XCTAssertEqual(run("transceive not hex") { transport.transceive("zz", completion: $0) }.code, "INVALID_APDU")
    XCTAssertEqual((transport.transceiveSync("00A4040008A0")["error"] as? [String: Any])?["code"] as? String, "INVALID_APDU")

    let sync = transport.transceiveSync("00A40400")
    XCTAssertEqual((sync["error"] as? [String: Any])?["code"] as? String, "NO_SESSION")
    XCTAssertNil(sync["response"])

    XCTAssertEqual(run("setMessage") { transport.setMessage("text", completion: $0) }.code, "NO_SESSION")
    XCTAssertEqual(run("restartPolling") { transport.restartPolling($0) }.code, "NO_SESSION")
    XCTAssertEqual(run("ndefRead") { transport.ndefRead($0) }.code, "NO_SESSION")
    XCTAssertEqual(run("ndefWrite") {
      transport.ndefWrite([["tnf": 1, "type": "55", "id": "", "payload": "00"]], completion: $0)
    }.code, "NO_SESSION")
    XCTAssertEqual(run("ndefWrite not valid") { transport.ndefWrite([], completion: $0) }.code, "INVALID_NDEF")

    let end = run("endSession") { transport.endSession([:], completion: $0) }
    XCTAssertEqual(end.result?["ended"] as? Bool, false)

    transport.detach(owner: self)
  }

  func testTheModuleRefusesWhenTheTangemSdkHasASession() throws {
    let transport = XamanNFCTransport.shared
    let module = LikeTangemModule()
    let session = LikeCardSession()
    session.state = .active
    module.makeSdk().set(session)
    transport.attach(owner: self, eventSink: { _ in }, tangemModuleProvider: { return module })

    let status = run("getStatus") { transport.getStatus($0) }
    XCTAssertEqual(status.result?["otherSession"] as? String, "tangem")
    XCTAssertEqual(status.result?["otherSessionDetail"] as? String, "active")

    // this answer comes before the question "can this device read tags"
    let start = run("startSession") { transport.startSession([:], completion: $0) }
    XCTAssertNil(start.result)
    XCTAssertEqual(start.code, "OTHER_SESSION_ACTIVE")
    XCTAssertEqual(start.facts?["otherSessionDetail"] as? String, "active")

    // the Tangem session ends: the module goes on to the next check
    session.state = .inactive
    let next = run("startSession") { transport.startSession([:], completion: $0) }
    XCTAssertNotEqual(next.code, "OTHER_SESSION_ACTIVE")
    if !NFCTagReaderSession.readingAvailable {
      XCTAssertEqual(next.code, "NOT_SUPPORTED")
    } else {
      _ = run("endSession") { transport.endSession([:], completion: $0) }
    }

    transport.detach(owner: self)
  }

  func testPollValuesThatThisBuildCannotUse() throws {
    try XCTSkipIf(NFCTagReaderSession.readingAvailable, "this device can read tags")
    // on the simulator "not supported" comes first; the poll check itself is in testPollingOptions
    let transport = XamanNFCTransport.shared
    transport.attach(owner: self, eventSink: { _ in }, tangemModuleProvider: { return nil })
    XCTAssertEqual(run("startSession") { transport.startSession(["poll": ["iso18092"]], completion: $0) }.code, "NOT_SUPPORTED")
    transport.detach(owner: self)
  }
}
