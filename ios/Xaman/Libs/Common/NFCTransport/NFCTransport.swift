//
//  NFCTransport.swift
//  Xaman
//
//  NFC for JS: one Core NFC tag reader session, command APDUs (ISO 7816-4) and NDEF. See docs/nfc-transport.md.
//
//  Nothing here runs until JS calls NFCTransportModule: the object is made at the first call.
//  All state lives on one serial queue, which is also the queue of the session delegate.
//

import CoreNFC
import Foundation

/// The Objective-C names of this module start with the name of the app, not with `NFC`: that is the prefix of
/// Core NFC, and a later class of the OS with the same name would be a second class with one name.
@objc(XamanNFCTransport)
final class XamanNFCTransport: NSObject, NFCTagReaderSessionDelegate {
  /// result, or (code, message, facts) of a failure
  typealias Completion = (_ result: [String: Any]?, _ code: String?, _ message: String?, _ facts: [String: Any]?) -> Void

  @objc static let shared = XamanNFCTransport()

  /// The blocking call holds the JS thread: it gives up after syncTimeoutMs of the session (3 seconds when not
  /// given, 10 seconds at most). The exchange itself goes on until the OS ends it.
  static let defaultSyncTimeoutMs = 3000
  static let maxSyncTimeoutMs = 10000
  /// endSession resolves after this time when the OS did not report the end of the session.
  static let endWaitSeconds = 2.0

  private let queue = DispatchQueue(label: "app.xaman.nfctransport")

  // the connection to the React Native module of this moment (a reload makes a new one)
  private let attachLock = NSLock()
  private weak var owner: AnyObject?
  private var eventSink: (([String: Any]) -> Void)?
  private var tangemModuleProvider: (() -> Any?)?
  private var syncTimeoutMs = XamanNFCTransport.defaultSyncTimeoutMs

  // state, only on `queue`
  private var session: NFCTagReaderSession?
  private var sessionCounter = 0
  private var sessionId = 0
  private var active = false
  private var endedByApp = false
  private var startCompletion: Completion?
  private var endCompletions = [Completion]()
  private var tag: NFCTag?
  private var tagInfo: [String: Any]?

  private override init() {
    super.init()
  }

  // MARK: - Module connection

  /// `owner`: the React Native module object that the events go to from now on.
  @objc func attach(owner: AnyObject, eventSink: @escaping ([String: Any]) -> Void, tangemModuleProvider: @escaping () -> Any?) {
    attachLock.lock()
    self.owner = owner
    self.eventSink = eventSink
    self.tangemModuleProvider = tangemModuleProvider
    attachLock.unlock()
  }

  /// A React Native module object goes away (reload). Only the object that is attached now ends the session
  /// and stops the events: after a reload the new object can be attached before the old one goes away.
  /// Returns false when another object is attached (nothing is done then).
  @discardableResult
  @objc func detach(owner: AnyObject) -> Bool {
    attachLock.lock()
    guard self.owner === owner else {
      attachLock.unlock()
      return false
    }
    self.owner = nil
    eventSink = nil
    tangemModuleProvider = nil
    attachLock.unlock()

    endForDetach()
    return true
  }

  private func endForDetach() {
    queue.async {
      guard let session = self.session else { return }
      self.endedByApp = true
      session.invalidate()
    }
  }

  private func emit(_ type: String, _ body: [String: Any]) {
    var event = body
    event["type"] = type
    attachLock.lock()
    let sink = eventSink
    attachLock.unlock()
    sink?(event)
  }

  /// The Tangem SDK changes its state on the main queue: read it there.
  private func otherSession(_ then: @escaping (_ state: String, _ detail: String) -> Void) {
    DispatchQueue.main.async {
      self.attachLock.lock()
      let provider = self.tangemModuleProvider
      self.attachLock.unlock()

      // no provider: the module cannot look (NSNull = "unknown"); a provider that gives nil: no Tangem module
      let module: Any? = provider == nil ? NSNull() : provider?()
      let found = NFCTransportOtherSession.state(tangemModule: module)
      self.queue.async { then(found.state, found.detail) }
    }
  }

  private static func fail(_ completion: Completion, _ failure: NFCTransportFailure) {
    completion(nil, failure.code, failure.message, failure.facts)
  }

  // MARK: - Status

  @objc func getStatus(_ completion: @escaping Completion) {
    otherSession { state, detail in
      let supported = NFCTagReaderSession.readingAvailable
      completion([
        "supported": supported,
        // iOS has no switch for NFC
        "enabled": supported,
        "sessionActive": self.session != nil && self.active,
        "sessionId": self.session != nil ? self.sessionId : NSNull(),
        "tagConnected": self.tag != nil,
        "tagAvailable": self.tag?.isAvailable ?? false,
        "tag": self.tagInfo ?? NSNull(),
        "otherSession": state,
        "otherSessionDetail": detail,
      ], nil, nil, nil)
    }
  }

  // MARK: - Session

  @objc func startSession(_ options: [String: Any], completion: @escaping Completion) {
    otherSession { state, detail in
      if self.session != nil {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("SESSION_ACTIVE", "This module has a session", stage: "start"))
      }
      if state == "tangem" {
        return XamanNFCTransport.fail(completion, NFCTransportFailure(
          "OTHER_SESSION_ACTIVE", "The Tangem SDK has a card session", stage: "start", facts: ["otherSessionDetail": detail]))
      }
      guard NFCTagReaderSession.readingAvailable else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NOT_SUPPORTED", "NFC tag reading is not available", stage: "start"))
      }

      let polling = NFCTransportOptions.polling(options["poll"])
      guard let pollingOption = polling.option else {
        if polling.refused == "poll" {
          return XamanNFCTransport.fail(completion, NFCTransportFailure("INVALID_OPTIONS", "poll is not valid", stage: "start"))
        }
        return XamanNFCTransport.fail(completion, NFCTransportFailure(
          "NOT_SUPPORTED", "This build cannot poll for \(polling.refused ?? "")", stage: "start", facts: ["poll": polling.refused ?? ""]))
      }

      guard let session = NFCTagReaderSession(pollingOption: pollingOption, delegate: self, queue: self.queue) else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NOT_SUPPORTED", "No NFC tag reader session", stage: "start"))
      }
      if let message = options["message"] as? String, !message.isEmpty {
        session.alertMessage = message
      }

      var syncTimeout = XamanNFCTransport.defaultSyncTimeoutMs
      if let value = options["syncTimeoutMs"] as? NSNumber {
        syncTimeout = max(100, min(XamanNFCTransport.maxSyncTimeoutMs, value.intValue))
      }
      self.attachLock.lock()
      self.syncTimeoutMs = syncTimeout
      self.attachLock.unlock()

      self.sessionCounter += 1
      self.sessionId = self.sessionCounter
      self.session = session
      self.active = false
      self.endedByApp = false
      self.tag = nil
      self.tagInfo = nil
      self.startCompletion = completion
      session.begin()
    }
  }

  @objc func setMessage(_ text: String, completion: @escaping Completion) {
    queue.async {
      guard let session = self.session else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NO_SESSION", "No session", stage: "setMessage"))
      }
      session.alertMessage = text
      completion(["applied": true], nil, nil, nil)
    }
  }

  @objc func restartPolling(_ completion: @escaping Completion) {
    queue.async {
      guard let session = self.session, self.active else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NO_SESSION", "No session", stage: "restartPolling"))
      }
      self.tag = nil
      self.tagInfo = nil
      session.restartPolling()
      completion([:], nil, nil, nil)
    }
  }

  @objc func endSession(_ options: [String: Any], completion: @escaping Completion) {
    queue.async {
      guard let session = self.session else {
        return completion(["ended": false], nil, nil, nil)
      }
      let ending = self.sessionId
      self.endedByApp = true
      self.endCompletions.append(completion)

      if let errorMessage = options["errorMessage"] as? String, !errorMessage.isEmpty {
        session.invalidate(errorMessage: errorMessage)
      } else {
        session.invalidate()
      }

      // the OS reports the end to the delegate; do not let JS wait for ever when it does not
      self.queue.asyncAfter(deadline: .now() + XamanNFCTransport.endWaitSeconds) {
        if self.session === session, self.sessionId == ending {
          self.sessionDidEnd(error: nil)
        }
      }
    }
  }

  /// The one place where a session stops to exist for this module.
  private func sessionDidEnd(error: Error?) {
    let wasActive = active
    let byApp = endedByApp
    let ended = sessionId

    session = nil
    tag = nil
    tagInfo = nil
    active = false
    endedByApp = false

    let failure = error.map { NFCTransportFailure(error: $0, stage: wasActive ? "session" : "start") }

    if let start = startCompletion {
      startCompletion = nil
      if let failure = failure, !byApp {
        XamanNFCTransport.fail(start, failure)
      } else {
        XamanNFCTransport.fail(start, NFCTransportFailure("NO_SESSION", "The session ended before it started", stage: "start"))
      }
    }

    // The event first, then the answer of endSession (the same order as Android): JS that does
    // `await endSession()` and then `startSession()` has the end of the old session before the new start.
    // A session that never started has told its failure through startSession.
    if wasActive {
      emit("sessionEnded", [
        "sessionId": ended,
        "cause": byApp ? "app" : NSNull(),
        "error": byApp ? NSNull() : (failure?.dictionary ?? NSNull()),
      ])
    }

    let waiting = endCompletions
    endCompletions = []
    waiting.forEach { $0(["ended": true], nil, nil, nil) }
  }

  // MARK: - NFCTagReaderSessionDelegate (on `queue`)

  func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {
    guard session === self.session else { return }
    active = true
    if let start = startCompletion {
      startCompletion = nil
      start(["sessionId": sessionId], nil, nil, nil)
    }
  }

  func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
    guard session === self.session else { return }
    sessionDidEnd(error: error)
  }

  func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
    guard session === self.session else { return }
    let found = sessionId

    // which tag to use, and when to look again, is for JS to decide
    guard tags.count == 1, let first = tags.first else {
      emit("multipleTags", ["sessionId": found, "count": tags.count])
      return
    }

    session.connect(to: first) { error in
      guard session === self.session else { return }
      if let error = error {
        self.emit("tagConnectFailed", [
          "sessionId": found,
          "error": NFCTransportFailure(error: error, stage: "connect").dictionary,
        ])
        return
      }
      let info = XamanNFCTransport.info(first)
      self.tag = first
      self.tagInfo = info
      self.emit("tagFound", ["sessionId": found, "tag": info])
    }
  }

  // MARK: - APDU

  @objc func transceive(_ apduHex: String, completion: @escaping Completion) {
    queue.async {
      // the same order of checks as on Android: the command, the session, the tag
      guard let bytes = NFCTransportHex.data(apduHex), let parsed = NFCTransportApdu.parse(bytes) else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("INVALID_APDU", "Not an ISO 7816-4 command APDU", stage: "transceive"))
      }
      let apdu = parsed.coreNfcApdu
      guard self.session != nil, self.active else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NO_SESSION", "No session", stage: "transceive"))
      }
      guard let tag = self.tag else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("NO_TAG", "No connected tag", stage: "transceive"))
      }

      let started = DispatchTime.now()
      let answer: (Data, UInt8, UInt8, Error?) -> Void = { data, sw1, sw2, error in
        if let error = error {
          let elapsed = Int((DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds) / 1_000_000)
          return XamanNFCTransport.fail(completion, NFCTransportFailure(error: error, stage: "transceive", extra: ["elapsedMs": elapsed]))
        }
        completion(["response": NFCTransportApdu.response(data: data, sw1: sw1, sw2: sw2)], nil, nil, nil)
      }

      switch tag {
      case .iso7816(let iso7816):
        iso7816.sendCommand(apdu: apdu, completionHandler: answer)
      case .miFare(let miFare):
        // MIFARE Ultralight has no ISO 7816 commands (the same answer as Android for a tag without ISO-DEP)
        if miFare.mifareFamily == .ultralight {
          return XamanNFCTransport.fail(completion, NFCTransportFailure("TAG_NOT_SUPPORTED", "The tag has no ISO 7816 commands", stage: "transceive"))
        }
        // an ISO 14443-4 Type A tag that selected no application of the identifier list comes as a MIFARE tag
        miFare.sendMiFareISO7816Command(apdu, completionHandler: answer)
      default:
        XamanNFCTransport.fail(completion, NFCTransportFailure("TAG_NOT_SUPPORTED", "The tag has no ISO 7816 commands", stage: "transceive"))
      }
    }
  }

  /// Blocking form of transceive, for the JS thread. Never call it on `queue`.
  @objc func transceiveSync(_ apduHex: String) -> [String: Any] {
    let done = DispatchSemaphore(value: 0)
    var out: [String: Any]?

    transceive(apduHex) { result, code, message, facts in
      if let result = result {
        out = result
      } else {
        out = ["error": ["code": code ?? "NATIVE_ERROR", "message": message ?? "", "userInfo": facts ?? [:]]]
      }
      done.signal()
    }

    attachLock.lock()
    let limit = syncTimeoutMs
    attachLock.unlock()
    if done.wait(timeout: .now() + .milliseconds(limit)) == .timedOut {
      return ["error": NFCTransportFailure(
        "SYNC_TIMEOUT", "No answer in time", stage: "transceive", facts: ["elapsedMs": limit, "timeoutMs": limit, "blocking": true]).dictionary]
    }
    return out ?? ["error": NFCTransportFailure("NATIVE_ERROR", "No result", stage: "transceive").dictionary]
  }

  // MARK: - NDEF

  private func ndefTag(_ completion: Completion, stage: String) -> NFCNDEFTag? {
    guard session != nil, active else {
      XamanNFCTransport.fail(completion, NFCTransportFailure("NO_SESSION", "No session", stage: stage))
      return nil
    }
    guard let tag = tag else {
      XamanNFCTransport.fail(completion, NFCTransportFailure("NO_TAG", "No connected tag", stage: stage))
      return nil
    }
    switch tag {
    case .iso7816(let ndef): return ndef
    case .miFare(let ndef): return ndef
    case .iso15693(let ndef): return ndef
    case .feliCa(let ndef): return ndef
    @unknown default:
      XamanNFCTransport.fail(completion, NFCTransportFailure("TAG_NOT_SUPPORTED", "The tag has no NDEF", stage: stage))
      return nil
    }
  }

  @objc func ndefRead(_ completion: @escaping Completion) {
    queue.async {
      guard let ndef = self.ndefTag(completion, stage: "ndefRead") else { return }

      ndef.queryNDEFStatus { status, capacity, error in
        if let error = error {
          return XamanNFCTransport.fail(completion, NFCTransportFailure(error: error, stage: "ndefQuery"))
        }
        let statusName = NFCTransportNdef.statusName(status)
        if status == .notSupported {
          return completion(["status": statusName, "capacity": 0, "records": []], nil, nil, nil)
        }

        ndef.readNDEF { message, error in
          if let error = error {
            return XamanNFCTransport.fail(completion, NFCTransportFailure(
              error: error, stage: "ndefRead", extra: ["ndefStatus": statusName, "capacity": capacity]))
          }
          completion([
            "status": statusName,
            "capacity": capacity,
            "records": (message?.records ?? []).map(NFCTransportNdef.dictionary),
          ], nil, nil, nil)
        }
      }
    }
  }

  @objc func ndefWrite(_ records: [Any], completion: @escaping Completion) {
    queue.async {
      guard let payloads = NFCTransportNdef.payloads(records) else {
        return XamanNFCTransport.fail(completion, NFCTransportFailure("INVALID_NDEF", "The NDEF records are not valid", stage: "ndefWrite"))
      }
      guard let ndef = self.ndefTag(completion, stage: "ndefWrite") else { return }

      ndef.writeNDEF(NFCNDEFMessage(records: payloads)) { error in
        if let error = error {
          return XamanNFCTransport.fail(completion, NFCTransportFailure(error: error, stage: "ndefWrite"))
        }
        completion([:], nil, nil, nil)
      }
    }
  }

  // MARK: - Tag information

  private static func hexOrNull(_ data: Data?) -> Any {
    return data.map(NFCTransportHex.string) ?? NSNull()
  }

  private static func info(_ tag: NFCTag) -> [String: Any] {
    switch tag {
    case .iso7816(let iso7816):
      return [
        "type": "iso7816",
        "uid": NFCTransportHex.string(iso7816.identifier),
        "historicalBytes": hexOrNull(iso7816.historicalBytes),
        "applicationData": hexOrNull(iso7816.applicationData),
        "selectedAid": iso7816.initialSelectedAID.uppercased(),
        "proprietaryApplicationDataCoding": iso7816.proprietaryApplicationDataCoding,
      ]
    case .miFare(let miFare):
      let family: String
      switch miFare.mifareFamily {
      case .ultralight: family = "ultralight"
      case .plus: family = "plus"
      case .desfire: family = "desfire"
      default: family = "unknown"
      }
      return [
        "type": "mifare",
        "family": family,
        "uid": NFCTransportHex.string(miFare.identifier),
        "historicalBytes": hexOrNull(miFare.historicalBytes),
        "applicationData": NSNull(),
        "selectedAid": NSNull(),
      ]
    case .iso15693(let iso15693):
      return [
        "type": "iso15693",
        "uid": NFCTransportHex.string(iso15693.identifier),
        "historicalBytes": NSNull(),
        "applicationData": NSNull(),
        "selectedAid": NSNull(),
        "icManufacturerCode": iso15693.icManufacturerCode,
        "icSerialNumber": NFCTransportHex.string(iso15693.icSerialNumber),
      ]
    case .feliCa(let feliCa):
      return [
        "type": "felica",
        "uid": NFCTransportHex.string(feliCa.currentIDm),
        "historicalBytes": NSNull(),
        "applicationData": NSNull(),
        "selectedAid": NSNull(),
        "systemCode": NFCTransportHex.string(feliCa.currentSystemCode),
      ]
    @unknown default:
      return ["type": "unknown", "uid": NSNull(), "historicalBytes": NSNull(), "applicationData": NSNull(), "selectedAid": NSNull()]
    }
  }
}
