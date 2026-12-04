//
//  BluetoothLeTest.swift
//  XamanTests
//
//  The Bluetooth LE module without a radio: the rules of BluetoothLe.swift with a fake of Core Bluetooth, of
//  the app state and of the clock behind the protocols of BluetoothLeDriver.swift. What these tests cannot
//  show is Core Bluetooth itself (BluetoothLeCoreCentral / BluetoothLeCorePeripheral): that needs two phones,
//  see docs/bluetooth-le.md.
//  The same rules are tested for Android in android/app/src/test/java/libs/bluetoothle.
//

import CoreBluetooth
import ObjectiveC
import XCTest
@testable import Xaman

// MARK: - Fakes

private final class FakeTimer: BluetoothLeCancellable {
  let atMs: Int
  let work: () -> Void
  var cancelled = false

  init(atMs: Int, work: @escaping () -> Void) {
    self.atMs = atMs
    self.work = work
  }

  func cancel() {
    cancelled = true
  }
}

private final class FakeCentral: BluetoothLeCentralDriver {
  weak var events: BluetoothLeCentralEvents?
  var state: String
  var log = [String]()
  var known: Set<String> = ["D1", "D2"]
  var connected = Set<String>()
  /// device → service → characteristics
  var gatt: [String: [String: [BluetoothLeCharacteristicSpec]]] = [:]
  var canWrite = true
  var mtuValue = 185

  init(state: String) {
    self.state = state
  }

  private func has(_ deviceId: String, _ service: String, _ characteristic: String) -> Bool {
    return connected.contains(deviceId) && (gatt[deviceId]?[service]?.contains(where: { $0.uuid == characteristic }) ?? false)
  }

  func startScan(serviceUuids: [String], allowDuplicates: Bool) { log.append("startScan \(serviceUuids.count) \(allowDuplicates)") }
  func stopScan() { log.append("stopScan") }

  func connect(deviceId: String) -> Bool {
    log.append("connect \(deviceId)")
    return known.contains(deviceId)
  }

  func cancelConnection(deviceId: String) {
    log.append("cancel \(deviceId)")
    connected.remove(deviceId)
  }

  func discoverServices(deviceId: String, serviceUuids: [String]) -> Bool {
    log.append("discoverServices \(deviceId)")
    return connected.contains(deviceId)
  }

  func discoverCharacteristics(deviceId: String, service: String) -> Bool {
    log.append("discoverCharacteristics \(service.prefix(8))")
    return gatt[deviceId]?[service] != nil
  }

  func read(deviceId: String, service: String, characteristic: String) -> Bool {
    log.append("read \(characteristic.prefix(8))")
    return has(deviceId, service, characteristic)
  }

  func write(deviceId: String, service: String, characteristic: String, value: Data, withResponse: Bool) -> Bool {
    log.append("write \(characteristic.prefix(8)) \(value.count) \(withResponse)")
    return has(deviceId, service, characteristic)
  }

  func setNotify(deviceId: String, service: String, characteristic: String, enabled: Bool) -> Bool {
    log.append("setNotify \(characteristic.prefix(8)) \(enabled)")
    return has(deviceId, service, characteristic)
  }

  func readRssi(deviceId: String) -> Bool {
    log.append("readRssi")
    return connected.contains(deviceId)
  }

  func mtu(deviceId: String) -> Int { return mtuValue }
  func canWriteWithoutResponse(deviceId: String) -> Bool { return canWrite }

  func reset() {
    log.append("reset")
    connected.removeAll()
  }

  func shutdown() {
    log.append("shutdown")
    events = nil
  }
}

private final class FakePeripheral: BluetoothLePeripheralDriver {
  weak var events: BluetoothLePeripheralEvents?
  var state: String
  var log = [String]()
  var responses = [(token: Int, attCode: Int, value: Data?)]()
  var takesUpdates = true
  var updates = [(value: Data, centralId: String?)]()
  var maxLength = 182

  init(state: String) {
    self.state = state
  }

  func addService(uuid: String, characteristics: [BluetoothLeCharacteristicSpec]) { log.append("addService \(uuid.prefix(8)) \(characteristics.count)") }
  func removeAllServices() { log.append("removeAllServices") }
  func startAdvertising(serviceUuid: String, localName: String?) { log.append("startAdvertising \(serviceUuid.prefix(8)) \(localName ?? "-")") }
  func stopAdvertising() { log.append("stopAdvertising") }

  func respond(token: Int, attCode: Int, value: Data?) {
    responses.append((token, attCode, value))
  }

  func update(value: Data, service: String, characteristic: String, centralId: String?) -> Bool {
    guard takesUpdates else { return false }
    updates.append((value, centralId))
    return true
  }

  func maxUpdateLength(centralId: String) -> Int { return maxLength }

  func reset() {
    log.append("reset")
  }

  func shutdown() {
    log.append("shutdown")
    events = nil
  }
}

private final class FakeEnvironment: BluetoothLeEnvironment {
  var unsupportedReason: String?
  var status = "granted"
  var inFront = true
  var initialState = "poweredOn"

  var central: FakeCentral?
  var peripheral: FakePeripheral?
  var centralsMade = 0
  var peripheralsMade = 0
  var watches = 0
  var unwatches = 0
  var onBackground: (() -> Void)?
  /// true: the answer to "is the app in front" waits until the test gives it
  var holdLifecycle = false
  var heldAnswer: ((Bool) -> Void)?
  var timers = [FakeTimer]()
  var now = 0

  func authorization() -> String { return status }

  func makeCentral(queue: DispatchQueue) -> BluetoothLeCentralDriver {
    centralsMade += 1
    let made = FakeCentral(state: initialState)
    central = made
    return made
  }

  func makePeripheral(queue: DispatchQueue) -> BluetoothLePeripheralDriver {
    peripheralsMade += 1
    let made = FakePeripheral(state: initialState)
    peripheral = made
    return made
  }

  func watchLifecycle(onBackground: @escaping () -> Void, then: @escaping (_ inFront: Bool) -> Void) {
    watches += 1
    self.onBackground = onBackground
    if holdLifecycle {
      heldAnswer = then
    } else {
      then(inFront)
    }
  }

  func unwatchLifecycle() {
    unwatches += 1
    onBackground = nil
  }

  func schedule(afterMs: Int, on queue: DispatchQueue, _ work: @escaping () -> Void) -> BluetoothLeCancellable {
    let timer = FakeTimer(atMs: now + afterMs, work: work)
    timers.append(timer)
    return timer
  }

  func nowMs() -> Int { return now }

  /// The timers that are due, in the order of their time. Call it on the queue of the module.
  func advance(_ ms: Int) {
    let end = now + ms
    while let next = timers.filter({ !$0.cancelled && $0.atMs <= end }).min(by: { $0.atMs < $1.atMs }) {
      timers.removeAll { $0 === next }
      now = max(now, next.atMs)
      next.work()
    }
    timers.removeAll { $0.cancelled }
    now = end
  }
}

/// The answer to one call: how many times it came, and what it was.
private final class Answer {
  var count = 0
  var result: [String: Any]?
  var code: String?
  var facts: [String: Any]?

  var completion: XamanBluetoothLe.Completion {
    return { result, code, _, facts in
      self.count += 1
      self.result = result
      self.code = code
      self.facts = facts
    }
  }
}

// MARK: - Tests

final class BluetoothLeTest: XCTestCase {
  private let service = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
  private let rx = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
  private let tx = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

  private var environment: FakeEnvironment!
  private var core: XamanBluetoothLe!
  private var events = [[String: Any]]()
  private var answers = [Answer]()
  /// Calls that a test leaves open on purpose (the stop at the end answers them).
  private var leftOpen = [Answer]()

  override func setUp() {
    super.setUp()
    environment = FakeEnvironment()
    core = XamanBluetoothLe(environment: environment)
    events = []
    answers = []
    core.setEventSink { [weak self] event in self?.events.append(event) }
    flush()
  }

  override func tearDown() {
    // a call without an answer at the end of a test is a call that would hang: only the ones a test names may
    flush()
    for (index, answer) in answers.enumerated() where !leftOpen.contains(where: { $0 === answer }) {
      XCTAssertEqual(answer.count, 1, "call \(index) has no answer at the end of the test")
    }
    leftOpen = []
    // every call got its answer, one time
    let end = answer()
    core.stopAll(end.completion)
    flush()
    for (index, answer) in answers.enumerated() {
      XCTAssertEqual(answer.count, 1, "call \(index) got \(answer.count) answers")
    }
    core = nil
    environment = nil
    super.tearDown()
  }

  // MARK: Helpers

  private func answer() -> Answer {
    let made = Answer()
    answers.append(made)
    return made
  }

  /// Everything that waits on the queue of the module, also work that such work puts there.
  private func flush() {
    for _ in 0..<6 {
      core.queue.sync {}
    }
  }

  private func onQueue(_ work: () -> Void) {
    core.queue.sync(execute: work)
    flush()
  }

  private func advance(_ ms: Int) {
    onQueue { self.environment.advance(ms) }
  }

  private func types() -> [String] {
    return events.compactMap { $0["type"] as? String }
  }

  private func last(_ type: String) -> [String: Any]? {
    return events.last(where: { $0["type"] as? String == type })
  }

  private var central: FakeCentral { return environment.central! }
  private var peripheral: FakePeripheral { return environment.peripheral! }

  private func spec(_ uuid: String, _ properties: [String]) -> BluetoothLeCharacteristicSpec {
    return BluetoothLeCharacteristicSpec(uuid: uuid, properties: properties, value: nil)
  }

  /// A connection to D1 with the service discovered.
  private func connectAndDiscover() {
    let connect = answer()
    core.connect("D1", options: [:], completion: connect.completion)
    flush()
    onQueue {
      self.central.connected.insert("D1")
      self.central.gatt["D1"] = [self.service: [self.spec(self.rx, ["write", "writeWithoutResponse"]), self.spec(self.tx, ["read", "notify"])]]
      self.central.events?.centralConnected(deviceId: "D1")
    }
    XCTAssertEqual(connect.result?["mtu"] as? Int, 185)

    let discover = answer()
    core.discover("D1", options: [:], completion: discover.completion)
    flush()
    onQueue {
      self.central.events?.centralServices(deviceId: "D1", services: [self.service], error: nil)
      self.central.events?.centralCharacteristics(deviceId: "D1", service: self.service, characteristics: self.central.gatt["D1"]![self.service]!, error: nil)
    }
    XCTAssertEqual(discover.count, 1)
    XCTAssertNotNil(discover.result)
  }

  /// A service with a characteristic that JS answers, one with a fixed value, and one for notifications.
  private func addTestService() {
    let add = answer()
    core.addService([
      "uuid": service,
      "characteristics": [
        ["uuid": rx, "properties": ["read", "write"]],
        ["uuid": "2A00", "properties": ["read"], "value": "0102030405"],
        ["uuid": tx, "properties": ["notify"]],
        ["uuid": "2A01", "properties": ["writeWithoutResponse"]],
      ],
    ], completion: add.completion)
    flush()
    onQueue { self.peripheral.events?.peripheralServiceAdded(uuid: self.service, error: nil) }
    XCTAssertNotNil(add.result)
  }

  // MARK: Codec

  func testHex() {
    XCTAssertEqual(BluetoothLeHex.data("0a0B"), Data([0x0A, 0x0B]))
    XCTAssertEqual(BluetoothLeHex.data(""), Data())
    XCTAssertNil(BluetoothLeHex.data("0"))
    XCTAssertNil(BluetoothLeHex.data("0g"))
    XCTAssertEqual(BluetoothLeHex.string(Data([0x00, 0xFF, 0x1A])), "00FF1A")
  }

  func testUuidHasOneForm() {
    XCTAssertEqual(BluetoothLeUuid.normalize("180d"), "0000180D-0000-1000-8000-00805F9B34FB")
    XCTAssertEqual(BluetoothLeUuid.normalize("12345678"), "12345678-0000-1000-8000-00805F9B34FB")
    XCTAssertEqual(BluetoothLeUuid.normalize(service.lowercased()), service)
    for bad in ["", "180", "180G", "6E400001B5A3F393E0A9E50E24DCCA9E", service + "0", " 180D"] {
      XCTAssertNil(BluetoothLeUuid.normalize(bad), bad)
    }
  }

  func testLongWriteParts() {
    XCTAssertEqual(BluetoothLeValues.assemble([(2, Data([3])), (0, Data([1, 2]))]), Data([1, 2, 3]))
    XCTAssertNil(BluetoothLeValues.assemble([(1, Data([1]))]), "a gap at the start")
    XCTAssertNil(BluetoothLeValues.assemble([(0, Data([1])), (2, Data([1]))]), "a gap")
    XCTAssertNil(BluetoothLeValues.assemble([(0, Data(count: 512)), (512, Data([1]))]), "longer than the limit")
    XCTAssertEqual(BluetoothLeValues.assemble([(0, Data(count: 512))])?.count, 512)
    XCTAssertEqual(BluetoothLeValues.slice(Data([1, 2, 3]), from: 1), Data([2, 3]))
    XCTAssertEqual(BluetoothLeValues.slice(Data([1, 2, 3]), from: 3), Data())
    XCTAssertNil(BluetoothLeValues.slice(Data([1, 2, 3]), from: 4))
  }

  func testFailureHasNoTextOfTheOs() {
    let error = NSError(domain: "CBErrorDomain", code: 7, userInfo: [NSLocalizedDescriptionKey: "The device \"Phone of Anna\" left"])
    let failure = BluetoothLeFailure(error: error, stage: "read")
    XCTAssertEqual(failure.code, "NATIVE_ERROR")
    XCTAssertEqual(failure.facts["domain"] as? String, "CBErrorDomain")
    XCTAssertEqual(failure.facts["code"] as? Int, 7)
    XCTAssertEqual(failure.facts["stage"] as? String, "read")
    XCTAssertFalse("\(failure.dictionary)".contains("Anna"))
  }

  // MARK: Dormant

  func testNothingIsMadeBeforeACallNeedsIt() {
    XCTAssertEqual(environment.centralsMade, 0)
    XCTAssertEqual(environment.peripheralsMade, 0)
    XCTAssertEqual(environment.watches, 0)
    XCTAssertTrue(environment.timers.isEmpty)

    // the questions about the state and the permission make nothing while the user was not asked
    environment.status = "notDetermined"
    let state = answer()
    let permission = answer()
    core.getState(state.completion)
    core.getPermissionStatus(permission.completion)
    flush()
    XCTAssertEqual(state.result?["permission"] as? String, "notDetermined")
    XCTAssertTrue(state.result?["poweredOn"] is NSNull)
    XCTAssertEqual(permission.result?["status"] as? String, "notDetermined")
    XCTAssertEqual(environment.centralsMade, 0)
    XCTAssertEqual(environment.watches, 0)
    XCTAssertTrue(events.isEmpty)
  }

  func testTheReactModuleMakesNothingWhenItIsMade() throws {
    let moduleClass: AnyClass = try XCTUnwrap(NSClassFromString("XamanBluetoothLeModule"))
    XCTAssertEqual((moduleClass as AnyObject).value(forKey: "requiresMainQueueSetup") as? Bool, false)
    // no constants: React Native has no reason to make the module at start-up
    XCTAssertFalse(moduleClass.instancesRespond(to: NSSelectorFromString("constantsToExport")))

    let module = try XCTUnwrap((moduleClass as? NSObject.Type)?.init())
    let ivar = try XCTUnwrap(class_getInstanceVariable(moduleClass, "_core"))
    XCTAssertNil(object_getIvar(module, ivar), "the object with the rules is made at the first call")
  }

  func testTheRealEnvironmentOnASimulatorHasNoBluetooth() {
    #if targetEnvironment(simulator)
    let real = XamanBluetoothLe()
    let state = Answer()
    let permission = Answer()
    let scan = Answer()
    real.getState(state.completion)
    real.requestPermission(permission.completion)
    real.startScan(["serviceUuids": [service]], completion: scan.completion)
    for _ in 0..<6 { real.queue.sync {} }
    XCTAssertEqual(state.result?["supported"] as? Bool, false)
    XCTAssertEqual(state.result?["unsupportedReason"] as? String, "simulator")
    XCTAssertEqual(permission.result?["status"] as? String, "notSupported")
    XCTAssertEqual(scan.code, "NOT_SUPPORTED")
    #endif
  }

  // MARK: Permission

  func testACallWithoutThePermissionStartsNothing() {
    environment.status = "notDetermined"
    let scan = answer()
    let add = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    core.addService(["uuid": service, "characteristics": [["uuid": rx, "properties": ["read"]]]], completion: add.completion)
    flush()
    XCTAssertEqual(scan.code, "PERMISSION_REQUIRED")
    XCTAssertEqual(add.code, "PERMISSION_REQUIRED")

    environment.status = "denied"
    let connect = answer()
    core.connect("D1", options: [:], completion: connect.completion)
    flush()
    XCTAssertEqual(connect.code, "PERMISSION_DENIED")

    // no manager = no question of iOS
    XCTAssertEqual(environment.centralsMade, 0)
    XCTAssertEqual(environment.peripheralsMade, 0)
    XCTAssertEqual(environment.watches, 0)
  }

  func testRequestPermissionMakesTheManagerAndAnswersWhenTheUserAnswered() {
    environment.status = "notDetermined"
    environment.initialState = "unknown"
    let request = answer()
    let second = answer()
    core.requestPermission(request.completion)
    core.requestPermission(second.completion)
    flush()
    XCTAssertEqual(environment.centralsMade, 1, "the manager is what shows the question")
    XCTAssertEqual(request.count, 0)

    // the user said yes: the manager reports its state
    onQueue {
      self.environment.status = "granted"
      self.central.state = "poweredOn"
      self.central.events?.centralStateChanged("poweredOn")
    }
    XCTAssertEqual(request.result?["status"] as? String, "granted")
    XCTAssertEqual(request.result?["blocked"] as? Bool, false)
    XCTAssertEqual(second.result?["status"] as? String, "granted")

    // with the answer known there is no question and no new manager
    let again = answer()
    core.requestPermission(again.completion)
    flush()
    XCTAssertEqual(again.result?["status"] as? String, "granted")
    XCTAssertEqual(environment.centralsMade, 1)
  }

  func testARefusalIsAStatusAndEndsTheModule() {
    environment.status = "notDetermined"
    environment.initialState = "unknown"
    let request = answer()
    core.requestPermission(request.completion)
    flush()
    onQueue {
      self.environment.status = "denied"
      self.central.state = "unauthorized"
      self.central.events?.centralStateChanged("unauthorized")
    }
    XCTAssertEqual(request.result?["status"] as? String, "denied")
    XCTAssertEqual(request.result?["blocked"] as? Bool, true)
    XCTAssertNil(last("stopped"), "nothing was going: no event")
    XCTAssertEqual(central.log.last, "shutdown", "the manager of the question is let go")
    XCTAssertEqual(environment.unwatches, 1)
  }

  func testTheAppToTheBackgroundDuringTheQuestionGivesTheStatusOfThatMoment() {
    environment.status = "notDetermined"
    environment.initialState = "unknown"
    let request = answer()
    core.requestPermission(request.completion)
    flush()
    environment.onBackground?()
    flush()
    XCTAssertEqual(request.result?["status"] as? String, "notDetermined")
  }

  func testNotSupported() {
    environment.unsupportedReason = "simulator"
    let state = answer()
    let request = answer()
    let scan = answer()
    let advertise = answer()
    core.getState(state.completion)
    core.requestPermission(request.completion)
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    core.startAdvertising(["serviceUuid": service], completion: advertise.completion)
    flush()
    XCTAssertEqual(state.result?["supported"] as? Bool, false)
    XCTAssertEqual(state.result?["permission"] as? String, "notSupported")
    XCTAssertEqual(request.result?["status"] as? String, "notSupported")
    XCTAssertEqual(scan.code, "NOT_SUPPORTED")
    XCTAssertEqual(advertise.code, "NOT_SUPPORTED")
    XCTAssertEqual(environment.centralsMade + environment.peripheralsMade, 0)
  }

  // MARK: The gate of every call

  /// Every call other than getState(), getPermissionStatus() and requestPermission(), with valid input.
  private func everyOtherCall() -> [(name: String, answer: Answer)] {
    var made = [(name: String, answer: Answer)]()
    func next(_ name: String) -> XamanBluetoothLe.Completion {
      let one = answer()
      made.append((name, one))
      return one.completion
    }
    core.startScan(["serviceUuids": [service]], completion: next("startScan"))
    core.stopScan(next("stopScan"))
    core.connect("D1", options: [:], completion: next("connect"))
    core.disconnect("D1", completion: next("disconnect"))
    core.discover("D1", options: [:], completion: next("discover"))
    core.read("D1", service: service, characteristic: rx, completion: next("read"))
    core.write("D1", service: service, characteristic: rx, value: "00", withResponse: true, completion: next("write"))
    core.setNotify("D1", service: service, characteristic: tx, enabled: true, completion: next("setNotify"))
    core.requestMtu("D1", mtu: 517, completion: next("requestMtu"))
    core.readRssi("D1", completion: next("readRssi"))
    core.addService(["uuid": service, "characteristics": [["uuid": rx, "properties": ["read"]]]], completion: next("addService"))
    core.removeAllServices(next("removeAllServices"))
    core.startAdvertising(["serviceUuid": service], completion: next("startAdvertising"))
    core.stopAdvertising(next("stopAdvertising"))
    core.respond(1, status: 0, value: "", completion: next("respond"))
    core.notify(service, characteristic: tx, value: "00", centralId: nil, completion: next("notify"))
    core.stopAll(next("stopAll"))
    flush()
    return made
  }

  /// The methods that Objective-C (the React Native module) can call are the calls of JS: the list above must
  /// have them all.
  func testTheListOfEveryOtherCallIsComplete() {
    var count: UInt32 = 0
    var found = Set<String>()
    if let methods = class_copyMethodList(XamanBluetoothLe.self, &count) {
      for index in 0..<Int(count) {
        let selector = NSStringFromSelector(method_getName(methods[index]))
        found.insert(String(selector.split(separator: ":").first ?? ""))
      }
      free(methods)
    }
    found.subtract(["init", ".cxx_destruct", "setEventSink", "invalidate"])
    var expected = Set(everyOtherCall().map { $0.name })
    expected.formUnion(["getState", "getPermissionStatus", "requestPermission"])
    XCTAssertEqual(found, expected)
  }

  private let stopCalls = ["stopScan", "disconnect", "removeAllServices", "stopAdvertising", "stopAll"]

  /// A stop call with the gate closed: "nothing was going", never an error.
  private func assertNothingWasGoing(_ name: String, _ answer: Answer) {
    XCTAssertEqual(answer.count, 1, name)
    XCTAssertNil(answer.code, name)
    XCTAssertNotNil(answer.result, name)
    if let stopped = answer.result?["stopped"] { XCTAssertEqual(stopped as? Bool, false, name) }
    if let disconnected = answer.result?["disconnected"] { XCTAssertEqual(disconnected as? Bool, false, name) }
  }

  private func assertNothingStarted(_ note: String) {
    XCTAssertEqual(environment.centralsMade + environment.peripheralsMade, 0, "no manager = no question of iOS (\(note))")
    XCTAssertEqual(environment.watches, 0, "no look at the app state (\(note))")
    XCTAssertTrue(environment.timers.isEmpty, "no timer (\(note))")
    XCTAssertTrue(events.isEmpty, "no event (\(note))")
  }

  func testOnADeviceWithoutSupportEveryCallSaysSoWithTheReasonAndStartsNothing() {
    for reason in ["simulator", "noHardware"] {
      environment.unsupportedReason = reason
      // the permission does not matter then
      for status in ["granted", "notDetermined", "denied"] {
        environment.status = status
        for (name, answer) in everyOtherCall() {
          if stopCalls.contains(name) {
            assertNothingWasGoing("\(reason) \(status) \(name)", answer)
            continue
          }
          XCTAssertEqual(answer.count, 1, "\(reason) \(status) \(name)")
          XCTAssertEqual(answer.code, "NOT_SUPPORTED", "\(reason) \(status) \(name)")
          XCTAssertEqual(answer.facts?["reason"] as? String, reason, "\(reason) \(status) \(name)")
          XCTAssertEqual(answer.facts?["platform"] as? String, "ios", name)
        }
      }
      let state = answer()
      let status = answer()
      let request = answer()
      core.getState(state.completion)
      core.getPermissionStatus(status.completion)
      core.requestPermission(request.completion)
      flush()
      XCTAssertEqual(state.result?["supported"] as? Bool, false)
      XCTAssertEqual(state.result?["unsupportedReason"] as? String, reason)
      XCTAssertEqual(state.result?["adapterState"] as? String, "unsupported")
      XCTAssertEqual(status.result?["status"] as? String, "notSupported")
      XCTAssertEqual(request.result?["status"] as? String, "notSupported")
      XCTAssertEqual(request.result?["blocked"] as? Bool, true)
      assertNothingStarted(reason)
    }
  }

  func testADeviceWhoseManagerReportsNoRadioIsNotSupportedFromThenOn() {
    // iOS tells it only through a manager, and a manager is made only with the permission
    environment.initialState = "unsupported"
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertEqual(scan.code, "NOT_SUPPORTED")
    XCTAssertEqual(scan.facts?["reason"] as? String, "noHardware")
    XCTAssertEqual(environment.centralsMade, 1)

    for (name, answer) in everyOtherCall() {
      if stopCalls.contains(name) {
        assertNothingWasGoing(name, answer)
        continue
      }
      XCTAssertEqual(answer.code, "NOT_SUPPORTED", name)
      XCTAssertEqual(answer.facts?["reason"] as? String, "noHardware", name)
    }
    let state = answer()
    let status = answer()
    core.getState(state.completion)
    core.getPermissionStatus(status.completion)
    flush()
    XCTAssertEqual(state.result?["supported"] as? Bool, false)
    XCTAssertEqual(state.result?["unsupportedReason"] as? String, "noHardware")
    XCTAssertEqual(status.result?["status"] as? String, "notSupported")
    XCTAssertEqual(environment.centralsMade + environment.peripheralsMade, 1, "no more managers after the first one said it")
  }

  func testTheStateEventOfAManagerWithoutRadioMakesTheDeviceNotSupported() {
    environment.initialState = "unknown"
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    onQueue {
      self.central.state = "unsupported"
      self.central.events?.centralStateChanged("unsupported")
    }
    XCTAssertEqual(scan.count, 1)
    let state = answer()
    let read = answer()
    core.getState(state.completion)
    core.read("D1", service: service, characteristic: rx, completion: read.completion)
    flush()
    XCTAssertEqual(state.result?["unsupportedReason"] as? String, "noHardware")
    XCTAssertEqual(read.code, "NOT_SUPPORTED")
    XCTAssertEqual(read.facts?["reason"] as? String, "noHardware")
  }

  func testWithoutThePermissionEveryCallIsRefusedAndMakesNoManager() {
    let expected = ["notDetermined": "PERMISSION_REQUIRED", "denied": "PERMISSION_DENIED", "restricted": "PERMISSION_DENIED"]
    for (status, code) in expected {
      environment.status = status
      for (name, answer) in everyOtherCall() {
        if stopCalls.contains(name) {
          assertNothingWasGoing("\(status) \(name)", answer)
          continue
        }
        XCTAssertEqual(answer.count, 1, "\(status) \(name)")
        XCTAssertEqual(answer.code, code, "\(status) \(name)")
      }
      // a manager is what makes iOS show its question: there is none
      assertNothingStarted(status)
    }
  }

  func testWithThePermissionTheGateLetsEveryCallThrough() {
    let made = everyOtherCall()
    for (name, answer) in made {
      XCTAssertEqual(answer.count, 1, name)
      XCTAssertFalse(["NOT_SUPPORTED", "PERMISSION_REQUIRED", "PERMISSION_DENIED"].contains(answer.code ?? ""), "\(name): \(answer.code ?? "")")
    }
    let codes = Dictionary(uniqueKeysWithValues: made.map { ($0.name, $0.answer.code) })
    // the calls for a connection that is not there say so
    for name in ["discover", "read", "write", "setNotify", "requestMtu", "readRssi"] {
      XCTAssertEqual(codes[name] ?? nil, "NOT_CONNECTED", name)
    }
    XCTAssertEqual(codes["respond"] ?? nil, "NOT_FOUND")
    XCTAssertNil(codes["stopAll"] ?? nil)
  }

  func testAServiceOfThisModuleNeverAsksForAnEncryptedLink() {
    // "encryption required" is what makes iOS show its pairing question to the other device
    let all = BluetoothLeNames.permissions(["read", "write", "writeWithoutResponse", "notify", "indicate"])
    XCTAssertEqual(all, [.readable, .writeable])
    XCTAssertFalse(all.contains(.readEncryptionRequired))
    XCTAssertFalse(all.contains(.writeEncryptionRequired))
    let properties = BluetoothLeNames.properties(["read", "write", "writeWithoutResponse", "notify", "indicate"])
    XCTAssertFalse(properties.contains(.notifyEncryptionRequired))
    XCTAssertFalse(properties.contains(.indicateEncryptionRequired))
    XCTAssertFalse(properties.contains(.authenticatedSignedWrites))
  }

  // MARK: State

  func testStateWithThePermission() {
    let state = answer()
    core.getState(state.completion)
    flush()
    XCTAssertEqual(state.result?["poweredOn"] as? Bool, true)
    XCTAssertEqual(state.result?["adapterState"] as? String, "poweredOn")
    XCTAssertEqual(state.result?["scanning"] as? Bool, false)
  }

  func testACallWaitsForTheStateOfANewManager() {
    environment.initialState = "unknown"
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertEqual(scan.count, 0)
    XCTAssertFalse(central.log.contains(where: { $0.hasPrefix("startScan") }))

    onQueue {
      self.central.state = "poweredOn"
      self.central.events?.centralStateChanged("poweredOn")
    }
    XCTAssertEqual(scan.result?["scanId"] as? Int, 1)
    XCTAssertTrue(central.log.contains("startScan 1 false"))
    XCTAssertEqual(last("stateChanged")?["poweredOn"] as? Bool, true)
  }

  func testNoStateInTimeIsATimeOut() {
    environment.initialState = "unknown"
    let scan = answer()
    let state = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    core.getState(state.completion)
    flush()
    advance(BluetoothLeLimits.stateTimeoutMs)
    XCTAssertEqual(scan.code, "TIMEOUT")
    // the state never fails: "not known"
    XCTAssertTrue(state.result?["poweredOn"] is NSNull)
  }

  func testBluetoothOffAtTheStart() {
    environment.initialState = "poweredOff"
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertEqual(scan.code, "POWERED_OFF")
  }

  func testBluetoothOffWithNothingGoingIsOneEventAndOneManager() {
    environment.initialState = "unknown"
    let first = answer()
    core.startScan(["serviceUuids": [service]], completion: first.completion)
    flush()
    onQueue {
      self.central.state = "poweredOff"
      self.central.events?.centralStateChanged("poweredOff")
    }
    XCTAssertEqual(first.code, "POWERED_OFF")

    // more calls and state questions: no new manager, no event
    for _ in 0..<3 {
      let state = answer()
      let scan = answer()
      core.getState(state.completion)
      core.startScan(["serviceUuids": [service]], completion: scan.completion)
      flush()
      XCTAssertEqual(state.result?["poweredOn"] as? Bool, false)
      XCTAssertEqual(state.result?["adapterState"] as? String, "poweredOff")
      XCTAssertEqual(scan.code, "POWERED_OFF")
    }
    XCTAssertEqual(environment.centralsMade, 1)
    XCTAssertEqual(types(), ["stateChanged"], "one state event; nothing was going, so no `stopped`")

    // the user switches Bluetooth on: JS hears it, and the next call works with the same manager
    onQueue {
      self.central.state = "poweredOn"
      self.central.events?.centralStateChanged("poweredOn")
    }
    XCTAssertEqual(last("stateChanged")?["poweredOn"] as? Bool, true)
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertNotNil(scan.result)
    XCTAssertEqual(environment.centralsMade, 1)
    XCTAssertEqual(environment.watches, 1)

    // the app to the background still ends everything, also the manager that only watched
    environment.onBackground?()
    flush()
    XCTAssertEqual(environment.unwatches, 1)
    XCTAssertEqual(last("stopped")?["reason"] as? String, "background")
  }

  func testTheAppNotInFront() {
    environment.inFront = false
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertEqual(scan.code, "STOPPED")
    XCTAssertEqual(scan.facts?["reason"] as? String, "background")
    XCTAssertEqual(environment.centralsMade, 0)
    XCTAssertEqual(environment.unwatches, 1)
  }

  func testCallsDuringTheLookAtTheAppStateWaitForIt() {
    environment.holdLifecycle = true
    let scan = answer()
    let connect = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    core.connect("D1", options: [:], completion: connect.completion)
    flush()
    XCTAssertEqual(environment.watches, 1)
    XCTAssertEqual(scan.count, 0)
    XCTAssertEqual(environment.centralsMade, 0, "no manager before the app is known to be in front")
    environment.heldAnswer?(true)
    flush()
    XCTAssertNotNil(scan.result)
    XCTAssertTrue(central.log.contains("connect D1"))
    // the connect waits for the OS, with its time limit
    leftOpen = [connect]
  }

  func testAStopDuringTheLookAtTheAppState() {
    environment.holdLifecycle = true
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    let stop = answer()
    core.stopAll(stop.completion)
    flush()
    XCTAssertEqual(scan.code, "STOPPED")
    XCTAssertEqual(environment.unwatches, 1)

    // the late answer of the look is not used: nothing starts, and the module does not think it watches the app
    let late = environment.heldAnswer
    environment.holdLifecycle = false
    late?(true)
    flush()
    XCTAssertEqual(environment.centralsMade, 0)
    let again = answer()
    core.startScan(["serviceUuids": [service]], completion: again.completion)
    flush()
    XCTAssertNotNil(again.result)
    XCTAssertEqual(environment.watches, 2, "a new start watches the app again")
  }

  // MARK: Scan

  func testScanOptions() {
    let cases: [[String: Any]] = [[:], ["serviceUuids": [String]()], ["serviceUuids": ["x"]], ["serviceUuids": [service, 5] as [Any]]]
    for options in cases {
      let scan = answer()
      core.startScan(options, completion: scan.completion)
      flush()
      XCTAssertEqual(scan.code, "INVALID_OPTIONS")
    }
    XCTAssertEqual(environment.centralsMade, 0)
  }

  func testScanResultsAndTheRepeatRules() {
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    let busy = answer()
    core.startScan(["serviceUuids": [service]], completion: busy.completion)
    flush()
    XCTAssertEqual(busy.code, "BUSY")

    var advertisement = BluetoothLeAdvertisement()
    advertisement.serviceUuids = [service]
    onQueue {
      self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -50)
      // the same again: not a new result
      self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -51)
    }
    XCTAssertEqual(types().filter { $0 == "scanResult" }.count, 1)

    // the scan response came: more data, a new result
    advertisement.serviceData = [service: Data("Xaman-2".utf8)]
    advertisement.localName = "Xaman-1"
    onQueue { self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -52) }
    XCTAssertEqual(types().filter { $0 == "scanResult" }.count, 2)
    let result = last("scanResult")
    XCTAssertEqual(result?["deviceId"] as? String, "D1")
    XCTAssertEqual(result?["localName"] as? String, "Xaman-1")
    XCTAssertEqual((result?["serviceData"] as? [String: String])?[service], "58616D616E2D32")
    XCTAssertEqual(result?["rssi"] as? Int, -52)
    XCTAssertEqual(result?["scanId"] as? Int, 1)

    let stop = answer()
    core.stopScan(stop.completion)
    flush()
    XCTAssertEqual(stop.result?["stopped"] as? Bool, true)
    XCTAssertEqual(last("scanStopped")?["reason"] as? String, "stopped")
    XCTAssertTrue(central.log.contains("stopScan"))

    // a late result of the OS after the stop is not an event
    onQueue { self.central.events?.centralDiscovered(deviceId: "D2", advertisement: advertisement, rssi: -40) }
    XCTAssertEqual(types().filter { $0 == "scanResult" }.count, 2)
  }

  private func scanResults() -> Int {
    return types().filter { $0 == "scanResult" }.count
  }

  func testScanWithDuplicatesHasARateLimit() {
    let scan = answer()
    core.startScan(["serviceUuids": [service], "allowDuplicates": true], completion: scan.completion)
    flush()
    let advertisement = BluetoothLeAdvertisement()
    // the first two events of a device are free (the advertisement, then its scan response)
    onQueue {
      for rssi in [-50, -51, -52, -53] {
        self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: rssi)
      }
    }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.scanFirstEvents)
    advance(BluetoothLeLimits.duplicateIntervalMs)
    onQueue {
      self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -54)
      self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -55)
    }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.scanFirstEvents + 1)
  }

  func testADeviceThatChangesItsDataWithEachPacketDoesNotGiveAnEventForEachPacket() {
    for duplicates in [false, true] {
      tearDown()
      setUp()
      let scan = answer()
      core.startScan(["serviceUuids": [service], "allowDuplicates": duplicates], completion: scan.completion)
      flush()
      onQueue {
        for index in 0..<100 {
          var advertisement = BluetoothLeAdvertisement()
          advertisement.manufacturerData = Data([UInt8(index)])
          self.central.events?.centralDiscovered(deviceId: "D1", advertisement: advertisement, rssi: -50)
        }
      }
      XCTAssertEqual(scanResults(), BluetoothLeLimits.scanFirstEvents, "allowDuplicates \(duplicates)")

      // after the interval the device gives one event, with the data of then
      advance(BluetoothLeLimits.duplicateIntervalMs)
      onQueue {
        var later = BluetoothLeAdvertisement()
        later.manufacturerData = Data([0xFF])
        self.central.events?.centralDiscovered(deviceId: "D1", advertisement: later, rssi: -50)
        self.central.events?.centralDiscovered(deviceId: "D1", advertisement: BluetoothLeAdvertisement(), rssi: -50)
      }
      XCTAssertEqual(scanResults(), BluetoothLeLimits.scanFirstEvents + 1)
      XCTAssertEqual(last("scanResult")?["manufacturerData"] as? String, "FF")
    }
  }

  func testAScanHasALimitOnTheNumberOfDevicesAndTellsJs() {
    // a sender with a new address for each packet
    let scan = answer()
    core.startScan(["serviceUuids": [service], "allowDuplicates": true], completion: scan.completion)
    flush()
    for start in stride(from: 0, to: BluetoothLeLimits.maxScanDevices + 500, by: 100) {
      advance(1000)
      onQueue {
        for index in start..<(start + 100) {
          self.central.events?.centralDiscovered(deviceId: "X\(index)", advertisement: BluetoothLeAdvertisement(), rssi: -50)
        }
      }
    }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.maxScanDevices)
    // JS is told, one time: a device that starts now gives no event in this scan
    XCTAssertEqual(types().filter { $0 == "scanFull" }.count, 1)
    XCTAssertEqual(last("scanFull")?["scanId"] as? Int, 1)
    XCTAssertEqual(last("scanFull")?["maxDevices"] as? Int, BluetoothLeLimits.maxScanDevices)
    // a device from before the limit still reports
    advance(1000)
    onQueue { self.central.events?.centralDiscovered(deviceId: "X0", advertisement: BluetoothLeAdvertisement(), rssi: -40) }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.maxScanDevices + 1)

    // the next scan starts from zero
    let stop = answer()
    let next = answer()
    core.stopScan(stop.completion)
    core.startScan(["serviceUuids": [service]], completion: next.completion)
    flush()
    events = []
    onQueue { self.central.events?.centralDiscovered(deviceId: "NEW", advertisement: BluetoothLeAdvertisement(), rssi: -50) }
    XCTAssertEqual(scanResults(), 1)
    XCTAssertEqual(types().filter { $0 == "scanFull" }.count, 0)
  }

  func testTheAdapterCanTellThatItsListOfDevicesIsFull() {
    let state = answer()
    core.getState(state.completion)
    flush()
    onQueue { self.central.events?.centralScanListFull() }
    XCTAssertEqual(types().filter { $0 == "scanFull" }.count, 0, "no scan: nothing")
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    onQueue {
      self.central.events?.centralScanListFull()
      self.central.events?.centralScanListFull()
    }
    XCTAssertEqual(types().filter { $0 == "scanFull" }.count, 1)
  }

  func testAllDevicesOfAScanTogetherHaveALimitInASecond() {
    let scan = answer()
    core.startScan(["serviceUuids": [service], "allowDuplicates": true], completion: scan.completion)
    flush()
    // 250 devices that each keep to their own limit
    onQueue {
      for index in 0..<250 {
        self.central.events?.centralDiscovered(deviceId: "X\(index)", advertisement: BluetoothLeAdvertisement(), rssi: -50)
      }
    }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.maxScanEventsPerSecond)
    // a device that was dropped is not lost: it reports in the next second
    advance(1000)
    onQueue { self.central.events?.centralDiscovered(deviceId: "X249", advertisement: BluetoothLeAdvertisement(), rssi: -50) }
    XCTAssertEqual(scanResults(), BluetoothLeLimits.maxScanEventsPerSecond + 1)
    XCTAssertEqual(last("scanResult")?["deviceId"] as? String, "X249")
  }

  func testTheListOfDeviceObjectsHasALimitAndANewScanStartsWithTheDevicesInUse() {
    // the list that the Core Bluetooth side keeps (BluetoothLeDeviceList): one scan with many addresses must
    // not make the next scans blind
    var list = BluetoothLeDeviceList<String>(max: 4)
    for id in ["A", "B", "C", "D"] {
      XCTAssertTrue(list.put(id, id.lowercased()))
    }
    XCTAssertFalse(list.put("REAL", "real"), "a sender with a new address for each packet")
    XCTAssertNil(list["REAL"])
    XCTAssertEqual(list.count, 4)
    XCTAssertTrue(list.put("A", "a2"), "a device that is in the list gets its new object")
    XCTAssertEqual(list["A"], "a2")

    // the start of a scan: only the devices in use stay
    list.keep { id, _ in id == "B" }
    XCTAssertEqual(list.count, 1)
    XCTAssertEqual(list["B"], "b")
    XCTAssertTrue(list.put("REAL", "real"))
    XCTAssertEqual(list.all.sorted(), ["b", "real"])
    list.removeAll()
    XCTAssertEqual(list.count, 0)
  }

  func testAScanEndsAtItsTimeLimit() {
    let scan = answer()
    core.startScan(["serviceUuids": [service], "timeoutMs": 2000], completion: scan.completion)
    flush()
    advance(1999)
    XCTAssertNil(last("scanStopped"))
    advance(1)
    XCTAssertEqual(last("scanStopped")?["reason"] as? String, "timeout")
    let stop = answer()
    core.stopScan(stop.completion)
    flush()
    XCTAssertEqual(stop.result?["stopped"] as? Bool, false)
  }

  // MARK: Connection

  func testConnectAndDisconnect() {
    connectAndDiscover()
    XCTAssertEqual(last("connectionState")?["state"] as? String, "connected")

    // a second connect to a connected device answers at once
    let again = answer()
    core.connect("D1", options: [:], completion: again.completion)
    flush()
    XCTAssertEqual(again.result?["deviceId"] as? String, "D1")
    XCTAssertEqual(central.log.filter { $0 == "connect D1" }.count, 1)

    let disconnect = answer()
    core.disconnect("D1", completion: disconnect.completion)
    flush()
    XCTAssertEqual(disconnect.count, 0, "the answer comes when the OS reported the end")
    XCTAssertTrue(central.log.contains("cancel D1"))
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    XCTAssertEqual(disconnect.result?["disconnected"] as? Bool, true)
    XCTAssertEqual(last("connectionState")?["reason"] as? String, "local")

    let none = answer()
    core.disconnect("D1", completion: none.completion)
    flush()
    XCTAssertEqual(none.result?["disconnected"] as? Bool, false)
  }

  func testDisconnectDoesNotWaitForEverForTheOs() {
    connectAndDiscover()
    let disconnect = answer()
    core.disconnect("D1", completion: disconnect.completion)
    flush()
    advance(BluetoothLeLimits.disconnectTimeoutMs)
    XCTAssertEqual(disconnect.result?["disconnected"] as? Bool, true)
    XCTAssertEqual(last("connectionState")?["state"] as? String, "disconnected")
  }

  func testConnectFailures() {
    let unknown = answer()
    core.connect("D9", options: [:], completion: unknown.completion)
    flush()
    XCTAssertEqual(unknown.code, "NOT_FOUND")

    let failed = answer()
    core.connect("D1", options: [:], completion: failed.completion)
    flush()
    let busy = answer()
    core.connect("D1", options: [:], completion: busy.completion)
    flush()
    XCTAssertEqual(busy.code, "BUSY")
    onQueue { self.central.events?.centralConnectFailed(deviceId: "D1", error: NSError(domain: "CBErrorDomain", code: 10)) }
    XCTAssertEqual(failed.code, "NATIVE_ERROR")
    XCTAssertEqual(failed.facts?["code"] as? Int, 10)
    XCTAssertEqual(failed.facts?["stage"] as? String, "connect")
    XCTAssertNil(last("connectionState"), "a connection that was never made has no event")
  }

  func testConnectHasATimeLimitAndALateConnectionIsLetGo() {
    let connect = answer()
    core.connect("D1", options: ["timeoutMs": 5000], completion: connect.completion)
    flush()
    advance(5000)
    XCTAssertEqual(connect.code, "TIMEOUT")
    XCTAssertEqual(central.log.filter { $0 == "cancel D1" }.count, 1)

    // the OS connects after all: the module lets go of it
    onQueue { self.central.events?.centralConnected(deviceId: "D1") }
    XCTAssertEqual(central.log.filter { $0 == "cancel D1" }.count, 2)
    XCTAssertNil(last("connectionState"))
  }

  func testDisconnectDuringAConnect() {
    let connect = answer()
    core.connect("D1", options: [:], completion: connect.completion)
    flush()
    let disconnect = answer()
    core.disconnect("D1", completion: disconnect.completion)
    flush()
    XCTAssertEqual(connect.code, "DISCONNECTED")
    XCTAssertEqual(disconnect.result?["disconnected"] as? Bool, true)
    XCTAssertNil(last("connectionState"))
  }

  func testThePeerGoesAwayInTheMiddleOfAnExchange() {
    connectAndDiscover()
    let read = answer()
    let write = answer()
    core.read("D1", service: service, characteristic: tx, completion: read.completion)
    core.write("D1", service: service, characteristic: rx, value: "00", withResponse: true, completion: write.completion)
    flush()
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: NSError(domain: "CBErrorDomain", code: 7)) }

    XCTAssertEqual(read.code, "DISCONNECTED")
    XCTAssertEqual(read.facts?["code"] as? Int, 7)
    XCTAssertEqual(write.code, "DISCONNECTED", "the call that waited behind it too")
    let event = last("connectionState")
    XCTAssertEqual(event?["reason"] as? String, "remote")
    XCTAssertEqual(((event?["error"] as? [String: Any])?["userInfo"] as? [String: Any])?["code"] as? Int, 7)

    let after = answer()
    core.read("D1", service: service, characteristic: tx, completion: after.completion)
    flush()
    XCTAssertEqual(after.code, "NOT_CONNECTED")
  }

  // MARK: Operations

  func testOneOperationAtATimeInTheOrderOfTheCalls() {
    connectAndDiscover()
    central.log = []
    let first = answer()
    let second = answer()
    let rssi = answer()
    core.read("D1", service: service, characteristic: tx, completion: first.completion)
    core.write("D1", service: service, characteristic: rx, value: "0102", withResponse: true, completion: second.completion)
    core.readRssi("D1", completion: rssi.completion)
    flush()
    XCTAssertEqual(central.log, ["read 6E400003"], "the second call waits for the answer to the first")

    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([0xAB]), error: nil) }
    XCTAssertEqual(first.result?["value"] as? String, "AB")
    XCTAssertEqual(central.log, ["read 6E400003", "write 6E400002 2 true"])

    onQueue { self.central.events?.centralWrote(deviceId: "D1", service: self.service, characteristic: self.rx, error: NSError(domain: "CBATTErrorDomain", code: 3)) }
    XCTAssertEqual(second.code, "NATIVE_ERROR")
    XCTAssertEqual(second.facts?["domain"] as? String, "CBATTErrorDomain")
    XCTAssertEqual(central.log.last, "readRssi")

    onQueue { self.central.events?.centralRssi(deviceId: "D1", rssi: -61, error: nil) }
    XCTAssertEqual(rssi.result?["rssi"] as? Int, -61)
  }

  func testAnOperationWithoutAnswerEndsTheConnection() {
    connectAndDiscover()
    let stuck = answer()
    let next = answer()
    core.read("D1", service: service, characteristic: tx, completion: stuck.completion)
    core.readRssi("D1", completion: next.completion)
    flush()
    // a read can be many packets: its limit is the long one
    advance(BluetoothLeLimits.operationTimeoutMs)
    XCTAssertEqual(stuck.count, 0)
    advance(BluetoothLeLimits.longOperationTimeoutMs - BluetoothLeLimits.operationTimeoutMs)
    XCTAssertEqual(stuck.code, "TIMEOUT")
    // The OS does not say for which call an answer is. The next operation is NOT started: the link ends.
    XCTAssertFalse(central.log.contains("readRssi"))
    XCTAssertEqual(central.log.last, "cancel D1")
    XCTAssertEqual(next.code, "DISCONNECTED")
    XCTAssertEqual(next.facts?["reason"] as? String, "timeout")

    // Until the OS reported the end, the device is "disconnecting": a new connect waits (BUSY). The report of the
    // OS has no mark of which connection it is for: it must not hit a new one.
    let early = answer()
    core.connect("D1", options: [:], completion: early.completion)
    flush()
    XCTAssertEqual(early.code, "BUSY")
    XCTAssertEqual(last("connectionState")?["state"] as? String, "connected", "the event comes with the report of the OS")

    // the late answers find no operation
    onQueue {
      self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([1]), error: nil)
      self.central.events?.centralRssi(deviceId: "D1", rssi: -40, error: nil)
    }
    XCTAssertEqual(stuck.count, 1)
    XCTAssertEqual(next.count, 1)

    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    XCTAssertEqual(last("connectionState")?["state"] as? String, "disconnected")
    XCTAssertEqual(last("connectionState")?["reason"] as? String, "timeout")
    let before = events.count
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    XCTAssertEqual(events.count, before)

    // now a new connect goes
    let again = answer()
    core.connect("D1", options: [:], completion: again.completion)
    flush()
    onQueue { self.central.events?.centralConnected(deviceId: "D1") }
    XCTAssertNotNil(again.result)
  }

  func testTheOsThatDoesNotReportTheEndAfterATimeOut() {
    connectAndDiscover()
    let stuck = answer()
    core.readRssi("D1", completion: stuck.completion)
    flush()
    advance(BluetoothLeLimits.operationTimeoutMs)
    XCTAssertEqual(stuck.code, "TIMEOUT")
    XCTAssertEqual(last("connectionState")?["state"] as? String, "connected")
    advance(BluetoothLeLimits.disconnectTimeoutMs)
    XCTAssertEqual(last("connectionState")?["reason"] as? String, "timeout", "the module reports the end itself after 2 seconds")
  }

  func testTheEndOfAConnectThatWasGivenUpDoesNotHitANewConnect() {
    // connect with a time limit that runs out; JS connects again; the OS then reports the end of the first one
    let first = answer()
    core.connect("D1", options: ["timeoutMs": 1000], completion: first.completion)
    flush()
    advance(1000)
    XCTAssertEqual(first.code, "TIMEOUT")

    let early = answer()
    core.connect("D1", options: [:], completion: early.completion)
    flush()
    XCTAssertEqual(early.code, "BUSY", "the report for the connect before is not there yet")
    XCTAssertEqual(central.log.filter { $0 == "connect D1" }.count, 1)

    // the report of the OS for the first connect
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    let second = answer()
    core.connect("D1", options: [:], completion: second.completion)
    flush()
    XCTAssertEqual(second.count, 0)
    onQueue { self.central.events?.centralConnected(deviceId: "D1") }
    XCTAssertNotNil(second.result)

    // and with no report at all: the wait ends after 2 seconds
    let disconnect = answer()
    core.disconnect("D1", completion: disconnect.completion)
    flush()
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    let third = answer()
    core.connect("D1", options: ["timeoutMs": 1000], completion: third.completion)
    flush()
    advance(1000)
    XCTAssertEqual(third.code, "TIMEOUT")
    advance(BluetoothLeLimits.disconnectTimeoutMs)
    let fourth = answer()
    core.connect("D1", options: [:], completion: fourth.completion)
    flush()
    XCTAssertEqual(fourth.count, 0, "the connect goes to the OS")
    XCTAssertEqual(central.log.filter { $0 == "connect D1" }.count, 4)
    leftOpen = [fourth]
  }

  func testADisconnectDuringAConnectFollowedByALateReport() {
    let first = answer()
    core.connect("D1", options: [:], completion: first.completion)
    flush()
    let disconnect = answer()
    core.disconnect("D1", completion: disconnect.completion)
    flush()
    XCTAssertEqual(first.code, "DISCONNECTED")
    // the report of the OS for that connect comes after its 2 seconds, with a new connect under way
    advance(BluetoothLeLimits.disconnectTimeoutMs)
    let second = answer()
    core.connect("D1", options: [:], completion: second.completion)
    flush()
    XCTAssertEqual(second.count, 0)
    let cancels = central.log.filter { $0 == "cancel D1" }.count
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    XCTAssertEqual(second.code, "CONNECT_FAILED")
    XCTAssertEqual(central.log.filter { $0 == "cancel D1" }.count, cancels + 1, "the OS must not keep the connect as one that waits")
    XCTAssertNil(last("connectionState"), "a connection that was never made has no event")
    // and the device is not "in use" for ever: after the report (or 2 seconds) a connect goes again
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }
    let third = answer()
    core.connect("D1", options: [:], completion: third.completion)
    flush()
    onQueue { self.central.events?.centralConnected(deviceId: "D1") }
    XCTAssertNotNil(third.result)
  }

  func testAConnectAfterAStopDoesNotWaitForReportsOfBefore() {
    // a connect that was given up, then stopAll(): the report for it has nowhere to come from any more
    let first = answer()
    core.connect("D1", options: ["timeoutMs": 1000], completion: first.completion)
    flush()
    advance(1000)
    XCTAssertEqual(first.code, "TIMEOUT")
    let stop = answer()
    core.stopAll(stop.completion)
    flush()
    let second = answer()
    core.connect("D1", options: [:], completion: second.completion)
    flush()
    XCTAssertEqual(second.count, 0, "no BUSY for a report that will not come")
    onQueue { self.central.events?.centralConnected(deviceId: "D1") }
    XCTAssertNotNil(second.result)
  }

  func testDroppedNotificationsAreCountedAndJsIsToldOneTimeForEachSecond() {
    connectAndDiscover()
    let subscribe = answer()
    core.setNotify("D1", service: service, characteristic: tx, enabled: true, completion: subscribe.completion)
    flush()
    onQueue { self.central.events?.centralNotifyState(deviceId: "D1", service: self.service, characteristic: self.tx, enabled: true, error: nil) }
    func send(_ count: Int) {
      onQueue {
        for _ in 0..<count {
          self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([1]), error: nil)
        }
      }
    }
    send(BluetoothLeLimits.maxValuesPerSecond + 37)
    XCTAssertEqual(types().filter { $0 == "valuesDropped" }.count, 0, "not before the second is over")
    advance(1000)
    XCTAssertEqual(types().filter { $0 == "valuesDropped" }.count, 1)
    XCTAssertEqual(last("valuesDropped")?["deviceId"] as? String, "D1")
    XCTAssertEqual(last("valuesDropped")?["count"] as? Int, 37)
    // a second with no drop: no event; then the count starts again
    send(1)
    advance(2000)
    XCTAssertEqual(types().filter { $0 == "valuesDropped" }.count, 1)
    send(BluetoothLeLimits.maxValuesPerSecond + 5)
    advance(1000)
    XCTAssertEqual(types().filter { $0 == "valuesDropped" }.count, 2)
    XCTAssertEqual(last("valuesDropped")?["count"] as? Int, 5)
  }

  func testTheTimeLimitOfAnOperationIsLongerForManyPackets() {
    connectAndDiscover()
    // one packet: 10 seconds
    let small = answer()
    core.write("D1", service: service, characteristic: rx, value: "0102", withResponse: true, completion: small.completion)
    flush()
    advance(BluetoothLeLimits.operationTimeoutMs - 1)
    XCTAssertEqual(small.count, 0)
    advance(1)
    XCTAssertEqual(small.code, "TIMEOUT")
    XCTAssertEqual(small.facts?["timeoutMs"] as? Int, BluetoothLeLimits.operationTimeoutMs)
    onQueue { self.central.events?.centralDisconnected(deviceId: "D1", error: nil) }

    // more than one packet (the MTU of the fake is 185): 30 seconds
    tearDown()
    setUp()
    connectAndDiscover()
    let large = answer()
    core.write("D1", service: service, characteristic: rx, value: String(repeating: "00", count: 300), withResponse: true, completion: large.completion)
    flush()
    advance(BluetoothLeLimits.longOperationTimeoutMs - 1)
    XCTAssertEqual(large.count, 0, "a write of 300 bytes that is only slow is not cut at 10 seconds")
    onQueue { self.central.events?.centralWrote(deviceId: "D1", service: self.service, characteristic: self.rx, error: nil) }
    XCTAssertNotNil(large.result)
  }

  func testALateAnswerIsNeverTheAnswerOfTheNextCallOfTheSameKind() {
    // write(X, A) gets no answer, JS sends write(X, B): the late answer of A must not be the answer of B
    connectAndDiscover()
    let a = answer()
    core.write("D1", service: service, characteristic: rx, value: "0A", withResponse: true, completion: a.completion)
    flush()
    advance(BluetoothLeLimits.operationTimeoutMs)
    XCTAssertEqual(a.code, "TIMEOUT")

    let b = answer()
    core.write("D1", service: service, characteristic: rx, value: "0B", withResponse: true, completion: b.completion)
    flush()
    XCTAssertEqual(b.code, "NOT_CONNECTED", "the connection is gone: B is not sent on it")
    onQueue { self.central.events?.centralWrote(deviceId: "D1", service: self.service, characteristic: self.rx, error: nil) }
    XCTAssertEqual(b.count, 1)
    XCTAssertEqual(central.log.filter { $0.hasPrefix("write") }.count, 1)
  }

  func testCharacteristicsMustBeDiscoveredFirst() {
    let connect = answer()
    core.connect("D1", options: [:], completion: connect.completion)
    flush()
    onQueue {
      self.central.connected.insert("D1")
      self.central.events?.centralConnected(deviceId: "D1")
    }
    let read = answer()
    let notConnected = answer()
    let badUuid = answer()
    core.read("D1", service: service, characteristic: tx, completion: read.completion)
    core.read("D2", service: service, characteristic: tx, completion: notConnected.completion)
    core.read("D1", service: "x", characteristic: tx, completion: badUuid.completion)
    flush()
    XCTAssertEqual(read.code, "NOT_FOUND")
    XCTAssertEqual(notConnected.code, "NOT_CONNECTED")
    XCTAssertEqual(badUuid.code, "INVALID_VALUE")
  }

  func testWriteWithoutResponse() {
    connectAndDiscover()
    let write = answer()
    core.write("D1", service: service, characteristic: rx, value: "0102", withResponse: false, completion: write.completion)
    flush()
    XCTAssertNotNil(write.result, "no confirmation exists: the answer comes when the OS took it")

    // one packet: MTU 185 - 3
    let tooLong = answer()
    core.write("D1", service: service, characteristic: rx, value: String(repeating: "00", count: 183), withResponse: false, completion: tooLong.completion)
    flush()
    XCTAssertEqual(tooLong.code, "VALUE_TOO_LONG")
    XCTAssertEqual(tooLong.facts?["maxLength"] as? Int, 182)

    // the OS cannot take it now: the write waits until it can
    central.canWrite = false
    central.log = []
    let waits = answer()
    core.write("D1", service: service, characteristic: rx, value: "03", withResponse: false, completion: waits.completion)
    flush()
    XCTAssertEqual(waits.count, 0)
    XCTAssertTrue(central.log.isEmpty)
    onQueue { self.central.events?.centralReadyToWrite(deviceId: "D1") }
    XCTAssertNotNil(waits.result)
    XCTAssertEqual(central.log, ["write 6E400002 1 false"])
  }

  func testWriteValueRules() {
    connectAndDiscover()
    let notHex = answer()
    let tooLong = answer()
    let longest = answer()
    core.write("D1", service: service, characteristic: rx, value: "zz", withResponse: true, completion: notHex.completion)
    core.write("D1", service: service, characteristic: rx, value: String(repeating: "00", count: 513), withResponse: true, completion: tooLong.completion)
    core.write("D1", service: service, characteristic: rx, value: String(repeating: "00", count: 512), withResponse: true, completion: longest.completion)
    flush()
    XCTAssertEqual(notHex.code, "INVALID_VALUE")
    XCTAssertEqual(tooLong.code, "VALUE_TOO_LONG")
    XCTAssertEqual(central.log.last, "write 6E400002 512 true")
    onQueue { self.central.events?.centralWrote(deviceId: "D1", service: self.service, characteristic: self.rx, error: nil) }
    XCTAssertNotNil(longest.result)
  }

  func testNotificationsComeOnlyAfterSubscribeAndAReadTakesItsAnswer() {
    connectAndDiscover()
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([1]), error: nil) }
    XCTAssertNil(last("valueChanged"), "not subscribed")

    let subscribe = answer()
    core.setNotify("D1", service: service, characteristic: tx, enabled: true, completion: subscribe.completion)
    flush()
    onQueue { self.central.events?.centralNotifyState(deviceId: "D1", service: self.service, characteristic: self.tx, enabled: true, error: nil) }
    XCTAssertNotNil(subscribe.result)

    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([2, 3]), error: nil) }
    XCTAssertEqual(last("valueChanged")?["value"] as? String, "0203")

    // Core Bluetooth has one callback for a read answer and a notification: an open read takes the value
    events = []
    let read = answer()
    core.read("D1", service: service, characteristic: tx, completion: read.completion)
    flush()
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([9]), error: nil) }
    XCTAssertEqual(read.result?["value"] as? String, "09")
    XCTAssertNil(last("valueChanged"))

    let unsubscribe = answer()
    core.setNotify("D1", service: service, characteristic: tx, enabled: false, completion: unsubscribe.completion)
    flush()
    onQueue { self.central.events?.centralNotifyState(deviceId: "D1", service: self.service, characteristic: self.tx, enabled: false, error: nil) }
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([4]), error: nil) }
    XCTAssertNil(last("valueChanged"))
  }

  func testThePeerChangesItsServices() {
    connectAndDiscover()
    let subscribe = answer()
    core.setNotify("D1", service: service, characteristic: tx, enabled: true, completion: subscribe.completion)
    flush()
    onQueue { self.central.events?.centralNotifyState(deviceId: "D1", service: self.service, characteristic: self.tx, enabled: true, error: nil) }

    // also what a central sees when only the app of the peer ends: the link stays, the services go
    onQueue {
      self.central.events?.centralServicesChanged(deviceId: "D1")
      self.central.events?.centralServicesChanged(deviceId: "D2")
    }
    XCTAssertEqual(types().filter { $0 == "servicesChanged" }.count, 1)
    XCTAssertEqual(last("servicesChanged")?["deviceId"] as? String, "D1")

    let read = answer()
    core.read("D1", service: service, characteristic: tx, completion: read.completion)
    flush()
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([1]), error: nil) }
    XCTAssertEqual(read.code, "NOT_FOUND")
    XCTAssertNil(last("valueChanged"), "the subscription went with the services")

    // discover again, and the characteristic can be used again
    let discover = answer()
    core.discover("D1", options: [:], completion: discover.completion)
    flush()
    onQueue {
      self.central.events?.centralServices(deviceId: "D1", services: [self.service], error: nil)
      self.central.events?.centralCharacteristics(deviceId: "D1", service: self.service, characteristics: self.central.gatt["D1"]![self.service]!, error: nil)
    }
    let again = answer()
    core.read("D1", service: service, characteristic: tx, completion: again.completion)
    flush()
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([7]), error: nil) }
    XCTAssertEqual(again.result?["value"] as? String, "07")
  }

  func testMtuIsTheValueOfTheOs() {
    connectAndDiscover()
    central.mtuValue = 527
    let mtu = answer()
    let none = answer()
    core.requestMtu("D1", mtu: 517, completion: mtu.completion)
    core.requestMtu("D2", mtu: 517, completion: none.completion)
    flush()
    XCTAssertEqual(mtu.result?["mtu"] as? Int, 527)
    XCTAssertEqual(none.code, "NOT_CONNECTED")
  }

  // MARK: Peripheral role

  func testServiceRules() {
    let bad: [[String: Any]] = [
      [:],
      ["uuid": service, "characteristics": []],
      ["uuid": service, "characteristics": [["uuid": rx, "properties": []]]],
      ["uuid": service, "characteristics": [["uuid": rx, "properties": ["fly"]]]],
      ["uuid": service, "characteristics": [["uuid": rx, "properties": ["read"]], ["uuid": rx.lowercased(), "properties": ["read"]]]],
      ["uuid": service, "characteristics": [["uuid": rx, "properties": ["write"], "value": "00"]]],
    ]
    for item in bad {
      let add = answer()
      core.addService(item, completion: add.completion)
      flush()
      XCTAssertEqual(add.code, "INVALID_OPTIONS")
    }
    XCTAssertEqual(environment.peripheralsMade, 0)

    addTestService()
    XCTAssertTrue(peripheral.log.contains("addService 6E400001 4"))
    let twice = answer()
    core.addService(["uuid": service, "characteristics": [["uuid": rx, "properties": ["read"]]]], completion: twice.completion)
    flush()
    XCTAssertEqual(twice.code, "BUSY")

    let state = answer()
    core.getState(state.completion)
    flush()
    XCTAssertEqual(state.result?["services"] as? [String], [service])
  }

  func testAFixedValueIsAnsweredWithoutJs() {
    addTestService()
    let fixed = "00002A00-0000-1000-8000-00805F9B34FB"
    onQueue {
      self.peripheral.events?.peripheralReadRequest(token: 1, centralId: "C1", service: self.service, characteristic: fixed, offset: 0)
      self.peripheral.events?.peripheralReadRequest(token: 2, centralId: "C1", service: self.service, characteristic: fixed, offset: 3)
      self.peripheral.events?.peripheralReadRequest(token: 3, centralId: "C1", service: self.service, characteristic: fixed, offset: 5)
      self.peripheral.events?.peripheralReadRequest(token: 4, centralId: "C1", service: self.service, characteristic: fixed, offset: 6)
    }
    XCTAssertNil(last("readRequest"))
    XCTAssertEqual(peripheral.responses.map { $0.attCode }, [0, 0, 0, BluetoothLeAtt.invalidOffset])
    XCTAssertEqual(peripheral.responses[0].value, Data([1, 2, 3, 4, 5]))
    XCTAssertEqual(peripheral.responses[1].value, Data([4, 5]))
    XCTAssertEqual(peripheral.responses[2].value, Data())
  }

  func testAReadGoesToJsOneTimeAndALongReadUsesTheSameValue() {
    addTestService()
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 11, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0) }
    let request = last("readRequest")
    let requestId = request?["requestId"] as? Int ?? -1
    XCTAssertEqual(request?["centralId"] as? String, "C1")
    XCTAssertTrue(peripheral.responses.isEmpty)

    let value = String(repeating: "AB", count: 300)
    let respond = answer()
    core.respond(requestId, status: 0, value: value, completion: respond.completion)
    flush()
    XCTAssertNotNil(respond.result)
    XCTAssertEqual(peripheral.responses.last?.token, 11)
    XCTAssertEqual(peripheral.responses.last?.value?.count, 300)

    // the next parts of the same read: no second question to JS
    events = []
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 12, centralId: "C1", service: self.service, characteristic: self.rx, offset: 182) }
    XCTAssertNil(last("readRequest"))
    XCTAssertEqual(peripheral.responses.last?.value?.count, 118)

    // a new read (offset 0) asks JS again; another central has no value yet
    onQueue {
      self.peripheral.events?.peripheralReadRequest(token: 13, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0)
      self.peripheral.events?.peripheralReadRequest(token: 14, centralId: "C2", service: self.service, characteristic: self.rx, offset: 5)
    }
    XCTAssertEqual(types().filter { $0 == "readRequest" }.count, 2)

    // one answer for one request
    let twice = answer()
    core.respond(requestId, status: 0, value: "00", completion: twice.completion)
    flush()
    XCTAssertEqual(twice.code, "NOT_FOUND")
  }

  func testAnErrorAnswerAndAnswerRules() {
    addTestService()
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 21, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0) }
    let requestId = last("readRequest")?["requestId"] as? Int ?? -1

    let badStatus = answer()
    let badValue = answer()
    core.respond(requestId, status: 0x99, value: "", completion: badStatus.completion)
    core.respond(requestId, status: 0, value: "zz", completion: badValue.completion)
    flush()
    XCTAssertEqual(badStatus.code, "INVALID_OPTIONS")
    XCTAssertEqual(badValue.code, "INVALID_VALUE")
    XCTAssertTrue(peripheral.responses.isEmpty, "a call that is not valid does not use up the request")

    let refuse = answer()
    core.respond(requestId, status: 0x02, value: "", completion: refuse.completion)
    flush()
    XCTAssertEqual(peripheral.responses.last?.attCode, 0x02)
    XCTAssertNil(peripheral.responses.last?.value)
  }

  func testJsDoesNotAnswerInTime() {
    addTestService()
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 31, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0) }
    let requestId = last("readRequest")?["requestId"] as? Int ?? -1
    advance(BluetoothLeLimits.requestTimeoutMs)
    XCTAssertEqual(peripheral.responses.last?.token, 31)
    XCTAssertEqual(peripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError)
    XCTAssertEqual(last("requestTimedOut")?["requestId"] as? Int, requestId)

    let late = answer()
    core.respond(requestId, status: 0, value: "00", completion: late.completion)
    flush()
    XCTAssertEqual(late.code, "NOT_FOUND")
    XCTAssertEqual(peripheral.responses.count, 1, "the central got one answer")
  }

  func testWriteRequests() {
    addTestService()
    // a long write: parts with offsets, one request for JS
    onQueue {
      self.peripheral.events?.peripheralWriteRequests(token: 41, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 0, value: Data([1, 2])),
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 2, value: Data([3])),
      ])
    }
    let request = last("writeRequest")
    XCTAssertEqual(request?["value"] as? String, "010203")
    XCTAssertEqual(request?["responseNeeded"] as? Bool, true)
    let respond = answer()
    core.respond(request?["requestId"] as? Int ?? -1, status: 0, value: "", completion: respond.completion)
    flush()
    XCTAssertEqual(peripheral.responses.last?.token, 41)
    XCTAssertEqual(peripheral.responses.last?.attCode, 0)

    // a characteristic with "write without response" only: no answer from JS
    events = []
    onQueue {
      self.peripheral.events?.peripheralWriteRequests(token: 42, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: "00002A01-0000-1000-8000-00805F9B34FB", offset: 0, value: Data([7])),
      ])
    }
    XCTAssertTrue(last("writeRequest")?["requestId"] is NSNull)
    XCTAssertEqual(last("writeRequest")?["responseNeeded"] as? Bool, false)

    // parts with a gap, parts of two characteristics, a characteristic that is not there: an error, nothing to JS
    events = []
    onQueue {
      self.peripheral.events?.peripheralWriteRequests(token: 43, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 1, value: Data([1])),
      ])
      self.peripheral.events?.peripheralWriteRequests(token: 44, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 0, value: Data([1])),
        BluetoothLeWritePart(service: self.service, characteristic: self.tx, offset: 0, value: Data([1])),
      ])
      self.peripheral.events?.peripheralWriteRequests(token: 45, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: "0000FFFF-0000-1000-8000-00805F9B34FB", offset: 0, value: Data([1])),
      ])
      self.peripheral.events?.peripheralWriteRequests(token: 46, centralId: "C1", parts: [
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 0, value: Data(count: 512)),
        BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 512, value: Data([1])),
      ])
    }
    XCTAssertNil(last("writeRequest"))
    XCTAssertEqual(peripheral.responses.suffix(4).map { $0.attCode }, [
      BluetoothLeAtt.invalidOffset, BluetoothLeAtt.requestNotSupported, BluetoothLeAtt.unlikelyError, BluetoothLeAtt.invalidLength,
    ])
  }

  func testNotifications() {
    addTestService()
    let nobody = answer()
    core.notify(service, characteristic: tx, value: "01", centralId: nil, completion: nobody.completion)
    flush()
    XCTAssertEqual(nobody.code, "NOT_SUBSCRIBED")

    onQueue {
      self.peripheral.events?.peripheralSubscribed(centralId: "C1", service: self.service, characteristic: self.tx, maxUpdateLength: 182)
      self.peripheral.events?.peripheralSubscribed(centralId: "C2", service: self.service, characteristic: self.tx, maxUpdateLength: 182)
    }
    XCTAssertEqual(last("subscriptionChanged")?["maxUpdateLength"] as? Int, 182)

    let all = answer()
    let one = answer()
    let other = answer()
    let tooLong = answer()
    let noSuch = answer()
    core.notify(service, characteristic: tx, value: "0102", centralId: nil, completion: all.completion)
    core.notify(service, characteristic: tx, value: "03", centralId: "C2", completion: one.completion)
    core.notify(service, characteristic: tx, value: "03", centralId: "C3", completion: other.completion)
    core.notify(service, characteristic: tx, value: String(repeating: "00", count: 183), centralId: nil, completion: tooLong.completion)
    core.notify(service, characteristic: rx, value: "00", centralId: nil, completion: noSuch.completion)
    flush()
    XCTAssertEqual(all.result?["sent"] as? Int, 2)
    XCTAssertEqual(one.result?["sent"] as? Int, 1)
    XCTAssertEqual(peripheral.updates.last?.centralId, "C2")
    XCTAssertEqual(other.code, "NOT_SUBSCRIBED")
    XCTAssertEqual(tooLong.code, "VALUE_TOO_LONG")
    XCTAssertEqual(tooLong.facts?["maxLength"] as? Int, 182)
    XCTAssertEqual(noSuch.code, "NOT_FOUND")

    onQueue { self.peripheral.events?.peripheralUnsubscribed(centralId: "C1", service: self.service, characteristic: self.tx) }
    XCTAssertEqual(last("subscriptionChanged")?["subscribed"] as? Bool, false)
  }

  func testANotificationWaitsWhenTheOsIsFullAndKeepsTheOrder() {
    addTestService()
    onQueue { self.peripheral.events?.peripheralSubscribed(centralId: "C1", service: self.service, characteristic: self.tx, maxUpdateLength: 182) }
    peripheral.takesUpdates = false
    let first = answer()
    let second = answer()
    core.notify(service, characteristic: tx, value: "01", centralId: nil, completion: first.completion)
    core.notify(service, characteristic: tx, value: "02", centralId: nil, completion: second.completion)
    flush()
    XCTAssertEqual(first.count + second.count, 0)

    onQueue {
      self.peripheral.takesUpdates = true
      self.peripheral.events?.peripheralReadyToUpdate()
    }
    XCTAssertEqual(peripheral.updates.map { $0.value }, [Data([1]), Data([2])])
    XCTAssertEqual(first.result?["sent"] as? Int, 1)
    XCTAssertEqual(second.result?["sent"] as? Int, 1)

    // the OS never has room: a time limit, and the next one is not stuck behind it
    peripheral.takesUpdates = false
    let stuck = answer()
    core.notify(service, characteristic: tx, value: "03", centralId: nil, completion: stuck.completion)
    flush()
    advance(BluetoothLeLimits.notifyTimeoutMs)
    XCTAssertEqual(stuck.code, "TIMEOUT")
  }

  func testAdvertising() {
    let badName = answer()
    core.startAdvertising(["serviceUuid": service, "localName": String(repeating: "a", count: 14)], completion: badName.completion)
    flush()
    XCTAssertEqual(badName.code, "INVALID_OPTIONS")

    let start = answer()
    core.startAdvertising(["serviceUuid": service.lowercased(), "localName": "Xaman-1"], completion: start.completion)
    flush()
    XCTAssertEqual(start.count, 0, "the answer comes when the OS reported the start")
    XCTAssertTrue(peripheral.log.contains("startAdvertising 6E400001 Xaman-1"))
    let busy = answer()
    core.startAdvertising(["serviceUuid": service], completion: busy.completion)
    flush()
    XCTAssertEqual(busy.code, "BUSY")

    onQueue { self.peripheral.events?.peripheralAdvertisingStarted(error: nil) }
    XCTAssertNotNil(start.result)

    let state = answer()
    core.getState(state.completion)
    flush()
    XCTAssertEqual(state.result?["advertising"] as? Bool, true)
    XCTAssertEqual(state.result?["canAdvertise"] as? Bool, true)

    let stop = answer()
    core.stopAdvertising(stop.completion)
    flush()
    XCTAssertEqual(stop.result?["stopped"] as? Bool, true)
    XCTAssertEqual(last("advertisingStopped")?["reason"] as? String, "stopped")

    // the OS refuses the start
    let refused = answer()
    core.startAdvertising(["serviceUuid": service], completion: refused.completion)
    flush()
    onQueue { self.peripheral.events?.peripheralAdvertisingStarted(error: NSError(domain: "CBErrorDomain", code: 9)) }
    XCTAssertEqual(refused.code, "NATIVE_ERROR")
    XCTAssertEqual(refused.facts?["stage"] as? String, "advertise")
  }

  // MARK: The stop rule

  /// A scan, an advertisement, a service with an open request, a connection with an open read.
  private func startEverything() -> [Answer] {
    connectAndDiscover()
    addTestService()
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    let advertise = answer()
    core.startAdvertising(["serviceUuid": service], completion: advertise.completion)
    flush()
    onQueue {
      self.peripheral.events?.peripheralAdvertisingStarted(error: nil)
      self.peripheral.events?.peripheralReadRequest(token: 91, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0)
      self.peripheral.events?.peripheralSubscribed(centralId: "C1", service: self.service, characteristic: self.tx, maxUpdateLength: 182)
    }
    peripheral.takesUpdates = false

    let read = answer()
    let queued = answer()
    let notify = answer()
    let secondConnect = answer()
    core.read("D1", service: service, characteristic: tx, completion: read.completion)
    core.readRssi("D1", completion: queued.completion)
    core.notify(service, characteristic: tx, value: "01", centralId: nil, completion: notify.completion)
    core.connect("D2", options: [:], completion: secondConnect.completion)
    flush()
    events = []
    return [read, queued, notify, secondConnect]
  }

  func testTheAppToTheBackgroundEndsEverything() {
    let open = startEverything()
    let oldCentral = central
    let oldPeripheral = peripheral
    environment.onBackground?()
    flush()

    for call in open {
      XCTAssertEqual(call.code, "STOPPED")
      XCTAssertEqual(call.facts?["reason"] as? String, "background")
    }
    XCTAssertEqual(types(), ["scanStopped", "connectionState", "advertisingStopped", "stopped"])
    XCTAssertEqual(last("scanStopped")?["reason"] as? String, "background")
    XCTAssertEqual(last("connectionState")?["reason"] as? String, "background")
    XCTAssertEqual(last("stopped")?["reason"] as? String, "background")

    XCTAssertTrue(oldCentral.log.contains("stopScan"))
    XCTAssertTrue(oldCentral.log.contains("cancel D1"))
    XCTAssertTrue(oldCentral.log.contains("cancel D2"))
    XCTAssertEqual(oldCentral.log.last, "shutdown")
    XCTAssertTrue(oldPeripheral.log.contains("stopAdvertising"))
    XCTAssertEqual(oldPeripheral.log.last, "shutdown")
    XCTAssertEqual(oldPeripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError, "the central that waited got an answer")
    XCTAssertEqual(environment.unwatches, 1)
    XCTAssertTrue(environment.timers.filter { !$0.cancelled }.isEmpty, "no timer is left")

    let state = answer()
    environment.status = "notDetermined" // so that the state call makes no manager
    core.getState(state.completion)
    flush()
    XCTAssertEqual(state.result?["scanning"] as? Bool, false)
    XCTAssertEqual(state.result?["advertising"] as? Bool, false)
    XCTAssertEqual((state.result?["connections"] as? [String])?.count, 0)
    XCTAssertEqual((state.result?["services"] as? [String])?.count, 0)
  }

  func testBluetoothOffEndsEverythingWithItsOwnValue() {
    let open = startEverything()
    onQueue {
      self.central.state = "poweredOff"
      self.central.events?.centralStateChanged("poweredOff")
    }
    for call in open {
      XCTAssertEqual(call.code, "POWERED_OFF")
    }
    XCTAssertEqual(types(), ["stateChanged", "scanStopped", "connectionState", "advertisingStopped", "stopped"])
    XCTAssertEqual(last("stopped")?["reason"] as? String, "poweredOff")
    XCTAssertEqual(peripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError)
    XCTAssertTrue(environment.timers.filter { !$0.cancelled }.isEmpty, "no timer is left")

    // the managers stay to report the switch; what they held is let go
    XCTAssertEqual(central.log.last, "reset")
    XCTAssertEqual(peripheral.log.last, "reset")
    XCTAssertEqual(environment.unwatches, 0)
    let state = answer()
    core.getState(state.completion)
    flush()
    XCTAssertEqual(state.result?["poweredOn"] as? Bool, false)
    XCTAssertEqual((state.result?["connections"] as? [String])?.count, 0)
    XCTAssertEqual((state.result?["services"] as? [String])?.count, 0)

    // a second "off" of the other manager is not a new event
    events = []
    onQueue {
      self.peripheral.state = "poweredOff"
      self.peripheral.events?.peripheralStateChanged("poweredOff")
    }
    XCTAssertTrue(events.isEmpty)
  }

  func testStopAllAndANewStartAfterIt() {
    let open = startEverything()
    let oldCentral = central
    let stop = answer()
    core.stopAll(stop.completion)
    flush()
    XCTAssertNotNil(stop.result)
    open.forEach { XCTAssertEqual($0.code, "STOPPED") }
    XCTAssertEqual(types().last, "stopped", "the event comes before the answer of stopAll and is the last one")

    // what the old manager still reports changes nothing
    events = []
    oldCentral.events?.centralDisconnected(deviceId: "D1", error: nil)
    flush()
    XCTAssertTrue(events.isEmpty)

    // a new start makes new managers and watches the app again
    let scan = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    flush()
    XCTAssertEqual(scan.result?["scanId"] as? Int, 2)
    XCTAssertEqual(environment.centralsMade, 2)
    XCTAssertEqual(environment.watches, 2)
    XCTAssertFalse(central === oldCentral)
  }

  func testStopAllWithNothingGoingIsQuiet() {
    let stop = answer()
    core.stopAll(stop.completion)
    flush()
    XCTAssertNotNil(stop.result)
    XCTAssertTrue(events.isEmpty)
    XCTAssertEqual(environment.unwatches, 0)
  }

  func testAReloadEndsEverythingAndSendsNoEvent() {
    let open = startEverything()
    let oldCentral = central
    core.invalidate()
    flush()
    open.forEach { XCTAssertEqual($0.code, "STOPPED") }
    XCTAssertTrue(events.isEmpty, "the JS of before the reload gets no event")
    XCTAssertEqual(oldCentral.log.last, "shutdown")

    // a call that still comes for this module object starts nothing
    let made = environment.centralsMade
    let scan = answer()
    let request = answer()
    core.startScan(["serviceUuids": [service]], completion: scan.completion)
    environment.status = "notDetermined"
    core.requestPermission(request.completion)
    flush()
    XCTAssertEqual(scan.code, "STOPPED")
    XCTAssertEqual(scan.facts?["reason"] as? String, "reload")
    XCTAssertEqual(request.code, "STOPPED")
    XCTAssertEqual(environment.centralsMade, made)
  }

  // MARK: Limits for what a central can make the module do

  func testWritesWithoutResponseOfOneCentralHaveARateLimit() {
    addTestService()
    let command = "00002A01-0000-1000-8000-00805F9B34FB"
    func write(_ centralId: String, _ token: Int, _ byte: UInt8) {
      peripheral.events?.peripheralWriteRequests(token: token, centralId: centralId, parts: [
        BluetoothLeWritePart(service: service, characteristic: command, offset: 0, value: Data([byte])),
      ])
    }
    onQueue {
      for index in 0..<(BluetoothLeLimits.maxWriteCommandsPerSecond + 300) { write("C1", index, 1) }
      // another central has its own number
      write("C2", 9000, 2)
    }
    XCTAssertEqual(types().filter { $0 == "writeRequest" }.count, BluetoothLeLimits.maxWriteCommandsPerSecond + 1)
    // the OS gets its answer for each one: it has no place for a request without one
    XCTAssertEqual(peripheral.responses.count, BluetoothLeLimits.maxWriteCommandsPerSecond + 301)
    advance(1000)
    onQueue { write("C1", 9999, 3) }
    XCTAssertEqual(types().filter { $0 == "writeRequest" }.count, BluetoothLeLimits.maxWriteCommandsPerSecond + 2)
    XCTAssertEqual(last("writeRequest")?["value"] as? String, "03")
  }

  func testOneCentralCannotTakeAllThePlacesOfOpenRequests() {
    addTestService()
    // Core Bluetooth does not tell a write without response from a write: a central can send them in a row
    onQueue {
      for index in 0..<(BluetoothLeLimits.maxOpenRequestsPerCentral + 20) {
        self.peripheral.events?.peripheralWriteRequests(token: index, centralId: "GREEDY", parts: [
          BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 0, value: Data([1])),
        ])
      }
    }
    XCTAssertEqual(types().filter { $0 == "writeRequest" }.count, BluetoothLeLimits.maxOpenRequestsPerCentral)
    XCTAssertEqual(peripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError)
    // another central still gets its place
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 500, centralId: "C2", service: self.service, characteristic: self.rx, offset: 0) }
    XCTAssertEqual(last("readRequest")?["centralId"] as? String, "C2")

    // and all of them: the request after the limit gets an error answer
    advance(BluetoothLeLimits.requestTimeoutMs)
    events = []
    onQueue {
      for index in 0..<BluetoothLeLimits.maxOpenRequests {
        self.peripheral.events?.peripheralReadRequest(token: 600 + index, centralId: "C\(index % 8)", service: self.service, characteristic: self.rx, offset: 0)
      }
      self.peripheral.events?.peripheralReadRequest(token: 999, centralId: "C99", service: self.service, characteristic: self.rx, offset: 0)
    }
    XCTAssertEqual(types().filter { $0 == "readRequest" }.count, BluetoothLeLimits.maxOpenRequests)
    XCTAssertEqual(peripheral.responses.last?.token, 999)
    XCTAssertEqual(peripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError)
  }

  func testTheValueOfAReadIsKeptForAShortTimeOnly() {
    addTestService()
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 1, centralId: "C1", service: self.service, characteristic: self.rx, offset: 0) }
    let respond = answer()
    core.respond(last("readRequest")?["requestId"] as? Int ?? -1, status: 0, value: String(repeating: "AB", count: 30), completion: respond.completion)
    flush()
    events = []
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 2, centralId: "C1", service: self.service, characteristic: self.rx, offset: 22) }
    XCTAssertNil(last("readRequest"), "the next part comes from the value JS gave")
    XCTAssertEqual(peripheral.responses.last?.value?.count, 8)

    // the time starts again with each part: a long read on a slow link stays one read for JS
    advance(BluetoothLeLimits.readCacheMs - 1)
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 3, centralId: "C1", service: self.service, characteristic: self.rx, offset: 24) }
    advance(BluetoothLeLimits.readCacheMs - 1)
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 4, centralId: "C1", service: self.service, characteristic: self.rx, offset: 26) }
    XCTAssertNil(last("readRequest"))
    XCTAssertEqual(peripheral.responses.last?.value?.count, 4)

    advance(BluetoothLeLimits.readCacheMs)
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 5, centralId: "C1", service: self.service, characteristic: self.rx, offset: 22) }
    XCTAssertEqual(last("readRequest")?["offset"] as? Int, 22, "after the time JS is asked again")
  }

  func testTheNumberOfKeptReadValuesHasALimit() {
    addTestService()
    for index in 0...BluetoothLeLimits.maxReadCache {
      advance(1)
      onQueue { self.peripheral.events?.peripheralReadRequest(token: index, centralId: "C\(index)", service: self.service, characteristic: self.rx, offset: 0) }
      let respond = answer()
      core.respond(last("readRequest")?["requestId"] as? Int ?? -1, status: 0, value: "AABBCC", completion: respond.completion)
      flush()
      XCTAssertNotNil(respond.result)
    }
    // the oldest value went when the list was full: the first central is asked again for the next part
    events = []
    onQueue { self.peripheral.events?.peripheralReadRequest(token: 900, centralId: "C0", service: self.service, characteristic: self.rx, offset: 1) }
    XCTAssertNotNil(last("readRequest"))
    // only the oldest one: a central in the middle of its read keeps its value
    events = []
    onQueue {
      self.peripheral.events?.peripheralReadRequest(token: 902, centralId: "C1", service: self.service, characteristic: self.rx, offset: 1)
      self.peripheral.events?.peripheralReadRequest(token: 901, centralId: "C\(BluetoothLeLimits.maxReadCache)", service: self.service, characteristic: self.rx, offset: 1)
    }
    XCTAssertNil(last("readRequest"))
  }

  func testTheConnectionAfterTheLimitIsRefused() {
    // the manager is there after the first call; then the fake knows the devices of the test
    let state = answer()
    core.getState(state.completion)
    flush()
    var made = [Answer]()
    for index in 0...BluetoothLeLimits.maxConnections {
      onQueue { self.central.known.insert("K\(index)") }
      let connect = answer()
      made.append(connect)
      core.connect("K\(index)", options: [:], completion: connect.completion)
    }
    flush()
    XCTAssertEqual(made.last?.code, "BUSY")
    XCTAssertEqual(made.last?.facts?["maxConnections"] as? Int, BluetoothLeLimits.maxConnections)
    leftOpen = made
  }

  func testTheServiceAfterTheLimitIsRefused() {
    for index in 0..<4 {
      let uuid = "0000A00\(index)-0000-1000-8000-00805F9B34FB"
      let add = answer()
      core.addService(["uuid": uuid, "characteristics": [["uuid": rx, "properties": ["read"]]]], completion: add.completion)
      flush()
      onQueue { self.peripheral.events?.peripheralServiceAdded(uuid: uuid, error: nil) }
      XCTAssertNotNil(add.result)
    }
    let more = answer()
    core.addService(["uuid": "A009", "characteristics": [["uuid": rx, "properties": ["read"]]]], completion: more.completion)
    flush()
    XCTAssertEqual(more.code, "BUSY")
    XCTAssertEqual(more.facts?["maxServices"] as? Int, 4)
  }

  func testNotificationsOfOneConnectionHaveARateLimit() {
    connectAndDiscover()
    let subscribe = answer()
    core.setNotify("D1", service: service, characteristic: tx, enabled: true, completion: subscribe.completion)
    flush()
    onQueue { self.central.events?.centralNotifyState(deviceId: "D1", service: self.service, characteristic: self.tx, enabled: true, error: nil) }
    XCTAssertNotNil(subscribe.result)
    onQueue {
      for index in 0..<(BluetoothLeLimits.maxValuesPerSecond + 300) {
        self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([UInt8(index % 256)]), error: nil)
      }
    }
    XCTAssertEqual(types().filter { $0 == "valueChanged" }.count, BluetoothLeLimits.maxValuesPerSecond)
    advance(1000)
    onQueue { self.central.events?.centralValue(deviceId: "D1", service: self.service, characteristic: self.tx, value: Data([9]), error: nil) }
    XCTAssertEqual(types().filter { $0 == "valueChanged" }.count, BluetoothLeLimits.maxValuesPerSecond + 1)
    XCTAssertEqual(last("valueChanged")?["value"] as? String, "09")
  }

  func testWritesToACharacteristicWithBothKindsOfWriteHaveTheSameLimit() {
    // Core Bluetooth does not tell a write without response from a write: JS gets a request for each one
    let add = answer()
    core.addService(["uuid": service, "characteristics": [["uuid": rx, "properties": ["write", "writeWithoutResponse"]]]], completion: add.completion)
    flush()
    onQueue { self.peripheral.events?.peripheralServiceAdded(uuid: self.service, error: nil) }
    var answered = 0
    core.setEventSink { [weak self] event in
      self?.events.append(event)
      // JS answers each request at once: the limit of open requests does not stop the flood
      if event["type"] as? String == "writeRequest", let requestId = event["requestId"] as? Int {
        answered += 1
        self?.core.respond(requestId, status: 0, value: "") { _, _, _, _ in }
      }
    }
    flush()
    for index in 0..<(BluetoothLeLimits.maxWriteCommandsPerSecond + 300) {
      onQueue {
        self.peripheral.events?.peripheralWriteRequests(token: index, centralId: "C1", parts: [
          BluetoothLeWritePart(service: self.service, characteristic: self.rx, offset: 0, value: Data([1])),
        ])
      }
    }
    XCTAssertEqual(answered, BluetoothLeLimits.maxWriteCommandsPerSecond)
    XCTAssertEqual(peripheral.responses.last?.attCode, BluetoothLeAtt.unlikelyError)
    XCTAssertEqual(peripheral.responses.count, BluetoothLeLimits.maxWriteCommandsPerSecond + 300, "the OS gets an answer for each one")
  }

  func testRemoveAllServicesTellsAboutEachSubscriptionThatEnded() {
    addTestService()
    onQueue {
      self.peripheral.events?.peripheralSubscribed(centralId: "C1", service: self.service, characteristic: self.tx, maxUpdateLength: 182)
      self.peripheral.events?.peripheralSubscribed(centralId: "C2", service: self.service, characteristic: self.tx, maxUpdateLength: 182)
    }
    events = []
    let remove = answer()
    core.removeAllServices(remove.completion)
    flush()
    XCTAssertNotNil(remove.result)
    let ended = events.filter { $0["type"] as? String == "subscriptionChanged" }
    XCTAssertEqual(ended.compactMap { $0["centralId"] as? String }, ["C1", "C2"])
    XCTAssertEqual(ended.compactMap { $0["subscribed"] as? Bool }, [false, false])
    let notify = answer()
    core.notify(service, characteristic: tx, value: "01", centralId: nil, completion: notify.completion)
    flush()
    XCTAssertEqual(notify.code, "NOT_FOUND")
  }

  func testTwoModuleObjectsDoNotTouchEachOther() {
    // a reload: the object of the new JS starts before the old one is ended
    _ = startEverything()
    let secondEnvironment = FakeEnvironment()
    let second = XamanBluetoothLe(environment: secondEnvironment)
    var secondEvents = [[String: Any]]()
    second.setEventSink { secondEvents.append($0) }
    let scan = Answer()
    second.startScan(["serviceUuids": [service]], completion: scan.completion)
    for _ in 0..<6 { second.queue.sync {} }
    XCTAssertEqual(scan.result?["scanId"] as? Int, 1)

    core.invalidate()
    flush()
    for _ in 0..<6 { second.queue.sync {} }
    XCTAssertTrue(secondEvents.isEmpty, "the end of the old object is not an event of the new one")
    XCTAssertFalse(secondEnvironment.central!.log.contains("stopScan"))
    XCTAssertFalse(secondEnvironment.central!.log.contains("shutdown"))

    let state = Answer()
    second.getState(state.completion)
    for _ in 0..<6 { second.queue.sync {} }
    XCTAssertEqual(state.result?["scanning"] as? Bool, true)
    second.invalidate()
    for _ in 0..<6 { second.queue.sync {} }
  }
}
