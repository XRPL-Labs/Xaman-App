//
//  BluetoothLe.swift
//  Xaman
//
//  Bluetooth LE for JS: the rules. State and permission, the central role (scan, connect, discover, read,
//  write, notifications) and the peripheral role (advertise, a GATT server, answers, notifications).
//  See docs/bluetooth-le.md.
//
//  - One object for each React Native module object (no shared object): a reload ends the old one and cannot
//    touch what the new JS started.
//  - Nothing runs until JS calls the module. The Core Bluetooth managers are made at the first call that needs
//    them and only with the permission given; requestPermission() is the one call that makes a manager without
//    it, and that is what shows the question of iOS.
//  - All state lives on one serial queue, which is also the queue of both managers and of every timer.
//  - Every call of JS is in `pendings` from its first moment until it gets its ONE answer. stop() answers all
//    that are open.
//  - Foreground only: the app in the background, Bluetooth off, the permission taken away, a reload and
//    stopAll() end everything (stop()).
//

import Foundation

@objc(XamanBluetoothLe)
final class XamanBluetoothLe: NSObject, BluetoothLeCentralEvents, BluetoothLePeripheralEvents {
  typealias Reply = (_ result: [String: Any]?, _ failure: BluetoothLeFailure?) -> Void
  /// The form for Objective-C: the value, or (code, message, facts).
  typealias Completion = (_ result: [String: Any]?, _ code: String?, _ message: String?, _ facts: [String: Any]?) -> Void

  let queue = DispatchQueue(label: "app.xaman.bluetoothle")

  private let environment: BluetoothLeEnvironment
  private var eventSink: (([String: Any]) -> Void)?

  // MARK: State (only on `queue`)

  /// invalidate() was called: the React Native module object is gone.
  private var ended = false
  /// A manager of the OS reported "unsupported": the device has no Bluetooth LE radio. It does not change.
  private var noHardware = false
  /// The app state is watched and the app was in front at the last look.
  private var active = false
  private var activating = false
  private var activationWaiters = [(id: Int, then: () -> Void)]()
  /// Goes up at every stop(): an answer that was on its way for the time before the stop is not used.
  private var generation = 0

  private struct Pending {
    let stage: String
    let reply: Reply
    var timer: BluetoothLeCancellable?
  }

  private var pendings = [Int: Pending]()
  private var pendingCounter = 0
  private var permissionWaiters = [Int]()
  private var lastAdapterState: String?

  // central role
  private var central: BluetoothLeCentralDriver?
  private var centralWaiters = [(id: Int, then: () -> Void)]()

  private struct Scan {
    let scanId: Int
    let allowDuplicates: Bool
    var timer: BluetoothLeCancellable?
    /// at most BluetoothLeLimits.maxScanDevices keys
    var seen = [String: (advertisement: BluetoothLeAdvertisement, atMs: Int, events: Int)]()
    /// JS was told that the list of devices is full.
    var full = false
    var windowStartMs = 0
    var windowCount = 0
  }

  private var scan: Scan?
  private var scanCounter = 0

  private enum OperationKind {
    case discover(serviceUuids: [String])
    case read
    case write(value: Data, withResponse: Bool)
    case notify(enabled: Bool)
    case rssi
  }

  private final class Operation {
    let id: Int
    let kind: OperationKind
    let service: String
    let characteristic: String
    // discover
    var order = [String]()
    var remaining = Set<String>()
    var found = [String: [BluetoothLeCharacteristicSpec]]()
    // write without response: waits until the OS can take it
    var waitsForReady = false

    init(id: Int, kind: OperationKind, service: String = "", characteristic: String = "") {
      self.id = id
      self.kind = kind
      self.service = service
      self.characteristic = characteristic
    }
  }

  private enum ConnectionState {
    case connecting
    case connected
    case disconnecting
  }

  private final class Connection {
    var state = ConnectionState.connecting
    var connectId: Int?
    var disconnectIds = [Int]()
    var disconnectTimer: BluetoothLeCancellable?
    var services = [String: [BluetoothLeCharacteristicSpec]]()
    var waiting = [Operation]()
    var current: Operation?
    var subscribed = Set<String>()
    /// Why the module ends this connection, when it is not disconnect() of JS ("timeout").
    var endReason: String?
    var valueWindowStartMs = 0
    var valueWindowCount = 0
    var valuesDropped = 0
  }

  /// Devices for which the module gave up a connect and the OS has not reported the end yet (2 seconds at most).
  /// A new connect to such a device waits (BUSY): the report of the old one would be taken as the end of the
  /// new one. Core Bluetooth does not say for which connect a report is.
  private var ending = [String: BluetoothLeCancellable]()

  private func expectEnd(of deviceId: String) {
    ending[deviceId]?.cancel()
    ending[deviceId] = environment.schedule(afterMs: BluetoothLeLimits.disconnectTimeoutMs, on: queue) { [weak self] in
      self?.ending[deviceId] = nil
    }
  }

  /// true: this report of the OS was for a connect that the module gave up.
  private func wasExpectedEnd(of deviceId: String) -> Bool {
    guard connections[deviceId] == nil, let timer = ending.removeValue(forKey: deviceId) else { return false }
    timer.cancel()
    return true
  }

  private var connections = [String: Connection]()

  // peripheral role
  private var peripheral: BluetoothLePeripheralDriver?
  private var peripheralWaiters = [(id: Int, then: () -> Void)]()
  private var services = [String: [BluetoothLeCharacteristicSpec]]()
  private var serviceAdds = [String: (id: Int, specs: [BluetoothLeCharacteristicSpec])]()
  private var advertising = false
  private var advertiseId: Int?

  private struct OpenRequest {
    let centralId: String
    let token: Int
    let isRead: Bool
    let cacheKey: String
    let offset: Int
    var timer: BluetoothLeCancellable?
  }

  private var requests = [Int: OpenRequest]()
  private var requestCounter = 0
  /// The value JS gave for a read, for the next parts of the same long read, for a short time
  /// (BluetoothLeLimits.readCacheMs).
  private var readCache = [String: (value: Data, atMs: Int)]()
  /// central to (start of its second, writes without response in it)
  private var writeCommands = [String: (startMs: Int, count: Int)]()
  private var subscriptions = [String: Set<String>]()

  private struct NotifyJob {
    let id: Int
    let service: String
    let characteristic: String
    let value: Data
    let centralId: String?
    let count: Int
    var started = false
  }

  private var notifyJobs = [NotifyJob]()

  // MARK: - Life

  @objc convenience override init() {
    self.init(environment: BluetoothLeSystemEnvironment())
  }

  init(environment: BluetoothLeEnvironment) {
    self.environment = environment
    super.init()
  }

  /// The events go to this block (on the queue of the module).
  @objc func setEventSink(_ sink: (([String: Any]) -> Void)?) {
    queue.async { self.eventSink = sink }
  }

  /// The React Native module object goes away (reload): end everything and answer every open call. No event
  /// goes to the JS that is going away.
  @objc func invalidate() {
    queue.async {
      self.eventSink = nil
      self.stop("reload")
      self.ended = true
    }
  }

  private func emit(_ type: String, _ body: [String: Any]) {
    var event = body
    event["type"] = type
    eventSink?(event)
  }

  // MARK: - Calls that wait for their answer

  private func open(_ stage: String, _ reply: @escaping Reply) -> Int {
    pendingCounter += 1
    pendings[pendingCounter] = Pending(stage: stage, reply: reply, timer: nil)
    return pendingCounter
  }

  private func isOpen(_ id: Int) -> Bool {
    return pendings[id] != nil
  }

  /// The answer. A call that has its answer already gets nothing more.
  private func settle(_ id: Int, _ result: [String: Any]) {
    guard let pending = pendings.removeValue(forKey: id) else { return }
    pending.timer?.cancel()
    pending.reply(result, nil)
  }

  private func fail(_ id: Int, _ code: String, _ message: String, facts: [String: Any] = [:]) {
    guard let pending = pendings.removeValue(forKey: id) else { return }
    pending.timer?.cancel()
    pending.reply(nil, BluetoothLeFailure(code, message, stage: pending.stage, facts: facts))
  }

  private func fail(_ id: Int, _ failure: BluetoothLeFailure) {
    guard let pending = pendings.removeValue(forKey: id) else { return }
    pending.timer?.cancel()
    pending.reply(nil, failure)
  }

  private func fail(_ id: Int, error: Error?, otherwise code: String, _ message: String) {
    guard let pending = pendings.removeValue(forKey: id) else { return }
    pending.timer?.cancel()
    if let error = error {
      pending.reply(nil, BluetoothLeFailure(error: error, stage: pending.stage))
    } else {
      pending.reply(nil, BluetoothLeFailure(code, message, stage: pending.stage))
    }
  }

  /// A time limit for a call: after it the call fails with TIMEOUT and `cleanUp` runs.
  private func limit(_ id: Int, ms: Int, cleanUp: @escaping () -> Void) {
    guard pendings[id] != nil else { return }
    pendings[id]?.timer?.cancel()
    pendings[id]?.timer = environment.schedule(afterMs: ms, on: queue) { [weak self] in
      guard let self = self, self.isOpen(id) else { return }
      self.fail(id, "TIMEOUT", "No answer in time", facts: ["timeoutMs": ms])
      cleanUp()
    }
  }

  private func noLimit(_ id: Int) {
    pendings[id]?.timer?.cancel()
    pendings[id]?.timer = nil
  }

  // MARK: - The start of a call

  /// nil when the device has Bluetooth LE for the app; else why not (the same text that getState() gives).
  private var unsupportedReason: String? {
    return environment.unsupportedReason ?? (noHardware ? "noHardware" : nil)
  }

  /// The gate of EVERY call other than getState(), getPermissionStatus() and requestPermission(): nil when the
  /// call can go on. It reads two values and makes nothing: no manager (so no question of iOS), no observer.
  private func refusal(stage: String, needsPermission: Bool = true) -> BluetoothLeFailure? {
    if ended {
      return BluetoothLeFailure("STOPPED", "The module is not in use any more", stage: stage, facts: ["reason": "reload"])
    }
    if let reason = unsupportedReason {
      return BluetoothLeFailure("NOT_SUPPORTED", "No Bluetooth LE for the app", stage: stage, facts: ["reason": reason])
    }
    guard needsPermission else { return nil }
    switch environment.authorization() {
    case "granted": return nil
    case "notDetermined": return BluetoothLeFailure("PERMISSION_REQUIRED", "Call requestPermission() first", stage: stage)
    default: return BluetoothLeFailure("PERMISSION_DENIED", "The app has no Bluetooth permission", stage: stage)
    }
  }

  /// For the calls that only stop something (stopScan, stopAdvertising, removeAllServices, disconnect, stopAll):
  /// true when the gate is closed. Nothing of the module can be going then, so such a call answers "nothing was
  /// going" and touches nothing. A clean-up never needs a catch for "there was nothing to stop".
  private func nothingCanRun() -> Bool {
    return refusal(stage: "") != nil
  }

  /// For a call that uses something that must be there (read, write, respond, notify, ...): true when the gate
  /// refused it. The answer went out then.
  private func refused(_ stage: String, _ completion: @escaping Completion) -> Bool {
    guard let failure = refusal(stage: stage) else { return false }
    XamanBluetoothLe.reply(completion)(nil, failure)
    return true
  }

  /// What every call that uses the radio needs first: the module lives, the device has Bluetooth LE, the user
  /// gave the permission (`needsPermission`), and the app is in front.
  private func activate(_ id: Int, needsPermission: Bool = true, _ then: @escaping () -> Void) {
    if let failure = refusal(stage: pendings[id]?.stage ?? "", needsPermission: needsPermission) {
      return fail(id, failure)
    }
    if active {
      return then()
    }

    activationWaiters.append((id, then))
    guard !activating else { return }
    activating = true
    let started = generation
    environment.watchLifecycle(
      onBackground: { [weak self] in
        self?.queue.async {
          guard let self = self, self.generation == started else { return }
          self.stop("background")
        }
      },
      then: { [weak self] inFront in
        self?.queue.async {
          // a stop() in between has answered the calls that waited
          guard let self = self, self.generation == started, self.activating else { return }
          self.activating = false
          let waiters = self.activationWaiters
          self.activationWaiters = []
          guard inFront else {
            self.environment.unwatchLifecycle()
            waiters.forEach {
              self.fail($0.id, "STOPPED", "The app is not in front", facts: ["reason": "background"])
            }
            return
          }
          self.active = true
          for waiter in waiters where self.isOpen(waiter.id) && self.generation == started {
            waiter.then()
          }
        }
      })
  }

  /// A call for one of the roles: after activate(), with the manager made and the radio on.
  private func whenReady(_ id: Int, central forCentral: Bool, state: String, _ then: @escaping () -> Void) {
    switch state {
    case "poweredOn":
      then()
    case "poweredOff", "resetting":
      fail(id, "POWERED_OFF", "Bluetooth is off")
    case "unauthorized":
      fail(id, "PERMISSION_DENIED", "The app has no Bluetooth permission")
    case "unsupported":
      noHardware = true
      fail(id, "NOT_SUPPORTED", "No Bluetooth LE for the app", facts: ["reason": "noHardware"])
    default:
      // the manager is new: the OS reports the state of the radio in a moment
      if forCentral {
        centralWaiters.append((id, then))
      } else {
        peripheralWaiters.append((id, then))
      }
      limit(id, ms: BluetoothLeLimits.stateTimeoutMs) {}
    }
  }

  private func makeCentral() -> BluetoothLeCentralDriver {
    if let central = central { return central }
    let made = environment.makeCentral(queue: queue)
    made.events = self
    central = made
    return made
  }

  private func makePeripheral() -> BluetoothLePeripheralDriver {
    if let peripheral = peripheral { return peripheral }
    let made = environment.makePeripheral(queue: queue)
    made.events = self
    peripheral = made
    return made
  }

  private func withCentral(_ id: Int, _ then: @escaping (BluetoothLeCentralDriver) -> Void) {
    activate(id) {
      let driver = self.makeCentral()
      self.whenReady(id, central: true, state: driver.state) {
        self.noLimit(id)
        then(driver)
      }
    }
  }

  private func withPeripheral(_ id: Int, _ then: @escaping (BluetoothLePeripheralDriver) -> Void) {
    activate(id) {
      let driver = self.makePeripheral()
      self.whenReady(id, central: false, state: driver.state) {
        self.noLimit(id)
        then(driver)
      }
    }
  }

  private func run(_ waiters: [(id: Int, then: () -> Void)]) {
    for waiter in waiters where isOpen(waiter.id) {
      waiter.then()
    }
  }

  // MARK: - Stop

  /// The one place where everything of the module ends. Every open call gets its answer here.
  ///
  /// keepWatching (the user switched Bluetooth off): the managers and the look at the app state stay, so that JS
  /// gets `stateChanged` when Bluetooth is on again and the next call needs no new manager. They go with the
  /// next full stop (the app to the background, stopAll, a reload).
  private func stop(_ reason: String, keepWatching: Bool = false) {
    let hadWork = scan != nil || !connections.isEmpty || advertising || advertiseId != nil
      || !services.isEmpty || !serviceAdds.isEmpty
    if !keepWatching {
      generation += 1
    }

    // the answers to the permission question first: they are a status, not a failure
    answerPermission()

    if let scan = scan {
      scan.timer?.cancel()
      self.scan = nil
      central?.stopScan()
      emit("scanStopped", ["scanId": scan.scanId, "reason": reason, "error": NSNull()])
    }

    for (deviceId, connection) in connections {
      connection.disconnectTimer?.cancel()
      central?.cancelConnection(deviceId: deviceId)
      if connection.state != .connecting {
        emit("connectionState", ["deviceId": deviceId, "state": "disconnected", "reason": reason, "error": NSNull()])
      }
    }
    connections = [:]
    // The reports of the OS for these connects have nowhere to go any more (the manager object goes, or the
    // radio is off): a connect after this stop must not wait for them.
    ending.values.forEach { $0.cancel() }
    ending = [:]

    for request in requests.values {
      request.timer?.cancel()
      peripheral?.respond(token: request.token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
    }
    requests = [:]
    if advertising || advertiseId != nil {
      peripheral?.stopAdvertising()
      if advertising {
        emit("advertisingStopped", ["reason": reason, "error": NSNull()])
      }
    }
    advertising = false
    advertiseId = nil
    services = [:]
    serviceAdds = [:]
    subscriptions = [:]
    readCache = [:]
    writeCommands = [:]
    notifyJobs = []

    let code: String
    let message: String
    switch reason {
    case "poweredOff": (code, message) = ("POWERED_OFF", "Bluetooth is off")
    case "unauthorized": (code, message) = ("PERMISSION_DENIED", "The app has no Bluetooth permission")
    default: (code, message) = ("STOPPED", "The module stopped everything")
    }
    for id in Array(pendings.keys).sorted() {
      fail(id, code, message, facts: ["reason": reason])
    }
    activationWaiters = []
    centralWaiters = []
    peripheralWaiters = []
    permissionWaiters = []

    if keepWatching {
      // the OS made every object of before of no use
      central?.reset()
      peripheral?.reset()
    } else {
      // shutdown() ends what is left in the OS (scan, connections, advertisement, services)
      central?.shutdown()
      central = nil
      peripheral?.shutdown()
      peripheral = nil
      if active || activating {
        environment.unwatchLifecycle()
      }
      active = false
      activating = false
    }

    // only when something ended: a call that found Bluetooth off, or a state question, is not "everything stopped"
    if hadWork {
      emit("stopped", ["reason": reason])
    }
  }

  @objc func stopAll(_ completion: @escaping Completion) {
    queue.async {
      if self.nothingCanRun() { return completion([:], nil, nil, nil) }
      self.stop("stopAll")
      completion([:], nil, nil, nil)
    }
  }

  // MARK: - State and permission

  private func stateDictionary(permission: String, adapterState: String?) -> [String: Any] {
    let supported = unsupportedReason == nil
    var poweredOn: Any = NSNull()
    if let adapterState = adapterState, adapterState != "unknown" {
      poweredOn = adapterState == "poweredOn"
    }
    var state = adapterState ?? "unknown"
    if !supported {
      state = "unsupported"
    } else if permission == "denied" || permission == "restricted" {
      state = "unauthorized"
    }
    return [
      "supported": supported,
      "unsupportedReason": unsupportedReason ?? NSNull(),
      "permission": supported ? permission : "notSupported",
      "poweredOn": poweredOn,
      "adapterState": state,
      // iOS tells it when an advertisement starts
      "canAdvertise": peripheral?.state == "poweredOn" ? true : NSNull(),
      // Android counts the exceptions it caught inside the module; this code has no place where one can be lost
      "internalErrors": 0,
      "scanning": scan != nil,
      "advertising": advertising,
      "connections": connections.filter { $0.value.state == .connected }.keys.sorted(),
      "services": services.keys.sorted(),
    ]
  }

  /// Never fails and never shows the question. With the permission given it makes the central manager to
  /// learn the state of the radio (no question then).
  @objc func getState(_ completion: @escaping Completion) {
    queue.async {
      let permission = self.environment.authorization()
      guard !self.ended, self.unsupportedReason == nil, permission == "granted" else {
        return completion(self.stateDictionary(permission: permission, adapterState: nil), nil, nil, nil)
      }

      let id = self.open("state", self.stateReply(completion))
      self.withCentral(id) { driver in
        self.settle(id, self.stateDictionary(permission: permission, adapterState: driver.state))
      }
    }
  }

  /// The state never fails: a failure of the way to it becomes "not known", "off" or "not allowed".
  private func stateReply(_ completion: @escaping Completion) -> Reply {
    return { [weak self] result, failure in
      guard let self = self else { return }
      if let result = result {
        return completion(result, nil, nil, nil)
      }
      // no state in time, the app is not in front, or the radio is off (which ends everything)
      var adapterState: String?
      switch failure?.code {
      case "POWERED_OFF": adapterState = "poweredOff"
      case "PERMISSION_DENIED": adapterState = "unauthorized"
      default: adapterState = nil
      }
      completion(self.stateDictionary(permission: self.environment.authorization(), adapterState: adapterState), nil, nil, nil)
    }
  }

  @objc func getPermissionStatus(_ completion: @escaping Completion) {
    queue.async {
      let supported = self.unsupportedReason == nil
      completion(["status": supported ? self.environment.authorization() : "notSupported"], nil, nil, nil)
    }
  }

  private func permissionResult() -> [String: Any] {
    let status = environment.authorization()
    return ["status": status, "blocked": status == "denied" || status == "restricted"]
  }

  private func answerPermission() {
    let waiting = permissionWaiters
    permissionWaiters = []
    waiting.forEach { settle($0, permissionResult()) }
  }

  /// The ONE call that can show the permission question: with the status "not determined" it makes the
  /// central manager, and iOS asks the user at that moment.
  @objc func requestPermission(_ completion: @escaping Completion) {
    queue.async {
      let id = self.open("permission", XamanBluetoothLe.reply(completion))
      guard self.unsupportedReason == nil else {
        return self.settle(id, ["status": "notSupported", "blocked": true])
      }
      guard self.environment.authorization() == "notDetermined" else {
        return self.settle(id, self.permissionResult())
      }
      self.activate(id, needsPermission: false) {
        self.permissionWaiters.append(id)
        _ = self.makeCentral()
        // the answer comes with the first state of the manager after the user answered
        if self.environment.authorization() != "notDetermined" {
          self.answerPermission()
        }
      }
    }
  }

  /// Both managers report the state of the same radio. An event only for a state that is not the last one the
  /// module knew (a new manager reports the state it finds, which is not a change).
  private func stateChanged(_ state: String) {
    if state != lastAdapterState {
      lastAdapterState = state
      emit("stateChanged", ["adapterState": state, "poweredOn": state == "unknown" ? NSNull() : (state == "poweredOn")])
    }
    if environment.authorization() != "notDetermined" {
      answerPermission()
    }
    switch state {
    case "poweredOff", "resetting":
      // resetting: the OS lost its Bluetooth service; every object of before is of no use
      stop("poweredOff", keepWatching: true)
    case "unauthorized":
      stop("unauthorized")
    case "unsupported":
      // the device has no Bluetooth LE radio: from here every call says so (the gate), getState() too
      noHardware = true
      stop("unsupported")
    default:
      break
    }
  }

  func centralStateChanged(_ state: String) {
    guard central != nil else { return }
    stateChanged(state)
    if state == "poweredOn" {
      let ready = centralWaiters
      centralWaiters = []
      run(ready)
    }
  }

  func peripheralStateChanged(_ state: String) {
    guard peripheral != nil else { return }
    stateChanged(state)
    if state == "poweredOn" {
      let ready = peripheralWaiters
      peripheralWaiters = []
      run(ready)
    }
  }

  // MARK: - Central role: scan

  @objc func startScan(_ options: [String: Any], completion: @escaping Completion) {
    queue.async {
      let id = self.open("scan", XamanBluetoothLe.reply(completion))
      let uuids = ((options["serviceUuids"] as? [Any]) ?? []).compactMap { ($0 as? String).flatMap(BluetoothLeUuid.normalize) }
      guard !uuids.isEmpty, uuids.count == (options["serviceUuids"] as? [Any])?.count, uuids.count <= 8 else {
        return self.fail(id, "INVALID_OPTIONS", "serviceUuids is a list of 1 to 8 UUIDs")
      }
      let allowDuplicates = (options["allowDuplicates"] as? Bool) ?? false
      let timeoutMs = max(1000, min(300_000, (options["timeoutMs"] as? NSNumber)?.intValue ?? 30_000))

      self.withCentral(id) { driver in
        guard self.scan == nil else {
          return self.fail(id, "BUSY", "A scan is going")
        }
        self.scanCounter += 1
        let scanId = self.scanCounter
        self.scan = Scan(scanId: scanId, allowDuplicates: allowDuplicates, timer: self.scanTimer(scanId: scanId, timeoutMs: timeoutMs))
        driver.startScan(serviceUuids: uuids, allowDuplicates: allowDuplicates)
        self.settle(id, ["scanId": scanId])
      }
    }
  }

  private func scanTimer(scanId: Int, timeoutMs: Int) -> BluetoothLeCancellable {
    return environment.schedule(afterMs: timeoutMs, on: queue) { [weak self] in
      guard let self = self, self.scan?.scanId == scanId else { return }
      self.endScan("timeout")
    }
  }

  private func endScan(_ reason: String) {
    guard let scan = scan else { return }
    scan.timer?.cancel()
    self.scan = nil
    central?.stopScan()
    emit("scanStopped", ["scanId": scan.scanId, "reason": reason, "error": NSNull()])
  }

  @objc func stopScan(_ completion: @escaping Completion) {
    queue.async {
      if self.nothingCanRun() { return completion(["stopped": false], nil, nil, nil) }
      let going = self.scan != nil
      self.endScan("stopped")
      completion(["stopped": going], nil, nil, nil)
    }
  }

  func centralScanListFull() {
    guard var scan = scan, !scan.full else { return }
    scan.full = true
    self.scan = scan
    emit("scanFull", ["scanId": scan.scanId, "maxDevices": BluetoothLeLimits.maxScanDevices])
  }

  func centralDiscovered(deviceId: String, advertisement: BluetoothLeAdvertisement, rssi: Int) {
    guard var scan = scan else { return }
    let now = environment.nowMs()
    var events = 1
    if let before = scan.seen[deviceId] {
      // The OS gives a device a second time when its scan response comes (more data). Without
      // allowDuplicates that is the only repeat that goes to JS.
      if before.advertisement == advertisement && !scan.allowDuplicates {
        return
      }
      // One event of a device in duplicateIntervalMs, also when its data changes with each packet. The first
      // events of a device are free: the scan response comes right after the advertisement. A report that is
      // dropped is not written down: the next one after the interval goes out with the data of then.
      if before.events >= BluetoothLeLimits.scanFirstEvents && now - before.atMs < BluetoothLeLimits.duplicateIntervalMs {
        return
      }
      events = min(before.events + 1, BluetoothLeLimits.scanFirstEvents)
    } else if scan.seen.count >= BluetoothLeLimits.maxScanDevices {
      // A sender can use a new address for each packet: the number of devices of a scan has a limit. JS is told
      // one time: a device that starts to advertise now gives no event in THIS scan, only a new scan finds it.
      return centralScanListFull()
    }
    // and all devices together: many devices that each keep to their own limit
    if now - scan.windowStartMs >= 1000 {
      scan.windowStartMs = now
      scan.windowCount = 0
    }
    guard scan.windowCount < BluetoothLeLimits.maxScanEventsPerSecond else {
      self.scan = scan
      return
    }
    scan.windowCount += 1
    scan.seen[deviceId] = (advertisement, now, events)
    self.scan = scan

    var serviceData = [String: Any]()
    for (uuid, value) in advertisement.serviceData {
      serviceData[uuid] = BluetoothLeHex.string(value)
    }
    emit("scanResult", [
      "scanId": scan.scanId,
      "deviceId": deviceId,
      "localName": advertisement.localName ?? NSNull(),
      "serviceUuids": advertisement.serviceUuids,
      "serviceData": serviceData,
      "manufacturerData": advertisement.manufacturerData.map(BluetoothLeHex.string) ?? NSNull(),
      "rssi": rssi,
      "txPower": advertisement.txPower ?? NSNull(),
      "connectable": advertisement.connectable ?? NSNull(),
    ])
  }

  // MARK: - Central role: connection

  @objc func connect(_ deviceId: String, options: [String: Any], completion: @escaping Completion) {
    queue.async {
      let id = self.open("connect", XamanBluetoothLe.reply(completion))
      let timeoutMs = max(1000, min(60_000, (options["timeoutMs"] as? NSNumber)?.intValue ?? 15_000))

      self.withCentral(id) { driver in
        if let connection = self.connections[deviceId] {
          if connection.state == .connected {
            return self.settle(id, ["deviceId": deviceId, "mtu": driver.mtu(deviceId: deviceId)])
          }
          return self.fail(id, "BUSY", "A connect or a disconnect of this device is going")
        }
        guard self.ending[deviceId] == nil else {
          return self.fail(id, "BUSY", "The end of the connect before this one is not reported yet")
        }
        guard self.connections.count < BluetoothLeLimits.maxConnections else {
          return self.fail(id, "BUSY", "Too many connections", facts: ["maxConnections": BluetoothLeLimits.maxConnections])
        }
        guard driver.connect(deviceId: deviceId) else {
          return self.fail(id, "NOT_FOUND", "The device is not known: scan first")
        }
        let connection = Connection()
        connection.connectId = id
        self.connections[deviceId] = connection
        // Core Bluetooth has no time limit of its own for a connect
        self.limit(id, ms: timeoutMs) {
          guard self.connections[deviceId] === connection else { return }
          self.connections[deviceId] = nil
          self.central?.cancelConnection(deviceId: deviceId)
          self.expectEnd(of: deviceId)
        }
      }
    }
  }

  func centralConnected(deviceId: String) {
    guard let connection = connections[deviceId], connection.state == .connecting, let id = connection.connectId else {
      // a connect that was given up (time limit, disconnect())
      if connections[deviceId] == nil {
        central?.cancelConnection(deviceId: deviceId)
        expectEnd(of: deviceId)
      }
      return
    }
    connection.state = .connected
    connection.connectId = nil
    emit("connectionState", ["deviceId": deviceId, "state": "connected", "reason": NSNull(), "error": NSNull()])
    settle(id, ["deviceId": deviceId, "mtu": central?.mtu(deviceId: deviceId) ?? 23])
  }

  func centralConnectFailed(deviceId: String, error: Error?) {
    if wasExpectedEnd(of: deviceId) { return }
    guard let connection = connections[deviceId], connection.state == .connecting else { return }
    connections[deviceId] = nil
    if let id = connection.connectId {
      fail(id, error: error, otherwise: "CONNECT_FAILED", "The connection could not be made")
    }
  }

  func centralDisconnected(deviceId: String, error: Error?) {
    if wasExpectedEnd(of: deviceId) { return }
    guard let connection = connections[deviceId] else { return }
    connections[deviceId] = nil
    connection.disconnectTimer?.cancel()

    if connection.state == .connecting {
      // "Disconnected" for a connection that was never made: the report of a connect before this one that came
      // after its 2 seconds. The connect of now ends with it; the OS must not keep it as a connect that waits.
      central?.cancelConnection(deviceId: deviceId)
      expectEnd(of: deviceId)
      if let id = connection.connectId {
        fail(id, error: error, otherwise: "CONNECT_FAILED", "The connection could not be made")
      }
      return
    }

    let local = connection.state == .disconnecting
    failOperations(connection, error: local ? nil : error)
    var errorBody: Any = NSNull()
    if !local, let error = error {
      errorBody = BluetoothLeFailure(error: error, stage: "connection").dictionary
    }
    emit("connectionState", [
      "deviceId": deviceId, "state": "disconnected", "reason": connection.endReason ?? (local ? "local" : "remote"),
      "error": errorBody,
    ])
    connection.disconnectIds.forEach { settle($0, ["disconnected": true]) }
  }

  private func failOperations(_ connection: Connection, error: Error?) {
    var all = connection.waiting
    if let current = connection.current {
      all.insert(current, at: 0)
    }
    connection.current = nil
    connection.waiting = []
    for operation in all {
      var facts = [String: Any]()
      if let nsError = error as NSError? {
        facts = ["domain": nsError.domain, "code": nsError.code]
      }
      fail(operation.id, "DISCONNECTED", "The connection ended", facts: facts)
    }
  }

  @objc func disconnect(_ deviceId: String, completion: @escaping Completion) {
    queue.async {
      if self.nothingCanRun() { return completion(["disconnected": false], nil, nil, nil) }
      let id = self.open("disconnect", XamanBluetoothLe.reply(completion))
      guard let connection = self.connections[deviceId] else {
        return self.settle(id, ["disconnected": false])
      }

      if connection.state == .connecting {
        // never connected: no event
        self.connections[deviceId] = nil
        self.central?.cancelConnection(deviceId: deviceId)
        self.expectEnd(of: deviceId)
        if let connectId = connection.connectId {
          self.fail(connectId, "DISCONNECTED", "disconnect() during the connect")
        }
        return self.settle(id, ["disconnected": true])
      }

      connection.disconnectIds.append(id)
      guard connection.state == .connected else { return }
      connection.state = .disconnecting
      self.failOperations(connection, error: nil)
      self.central?.cancelConnection(deviceId: deviceId)
      // the OS reports the end; do not let JS wait for ever when it does not
      connection.disconnectTimer = self.disconnectTimer(deviceId, connection)
    }
  }

  private func disconnectTimer(_ deviceId: String, _ connection: Connection) -> BluetoothLeCancellable {
    return environment.schedule(afterMs: BluetoothLeLimits.disconnectTimeoutMs, on: queue) { [weak self] in
      guard let self = self, self.connections[deviceId] === connection else { return }
      self.centralDisconnected(deviceId: deviceId, error: nil)
    }
  }

  // MARK: - Central role: one operation at a time for each connection

  private func enqueue(_ deviceId: String, _ operation: Operation) {
    guard let connection = connections[deviceId], connection.state == .connected else {
      return fail(operation.id, "NOT_CONNECTED", "No connection to this device")
    }
    connection.waiting.append(operation)
    pump(deviceId)
  }

  private func pump(_ deviceId: String) {
    guard let connection = connections[deviceId], connection.state == .connected, let driver = central else { return }
    while connection.current == nil, !connection.waiting.isEmpty {
      let operation = connection.waiting.removeFirst()
      guard isOpen(operation.id) else { continue }
      connection.current = operation
      var manyPackets = false
      switch operation.kind {
      case .read: manyPackets = true
      case .write(let value, let withResponse): manyPackets = withResponse && value.count > driver.mtu(deviceId: deviceId) - 3
      default: break
      }
      limit(operation.id, ms: manyPackets ? BluetoothLeLimits.longOperationTimeoutMs : BluetoothLeLimits.operationTimeoutMs) { [weak self] in
        self?.endAfterTimeout(deviceId, connection)
      }
      start(operation, deviceId: deviceId, connection: connection, driver: driver)
    }
  }

  /// The OS gave no answer for an operation. Its answer can still come, and it does not say for which call it
  /// is: with the next operation started, a late answer would be taken as the answer of that one, and every
  /// answer after it would be one behind. So the connection ends here, the same way as with disconnect(): the
  /// calls that waited are answered now, the event comes when the OS reported the end (2 seconds at most), and
  /// until then a new connect to the device gets BUSY (the report of the OS has no mark of which connection it
  /// is for).
  private func endAfterTimeout(_ deviceId: String, _ connection: Connection) {
    guard connections[deviceId] === connection, connection.state == .connected else { return }
    connection.state = .disconnecting
    connection.endReason = "timeout"
    connection.current = nil
    let waiting = connection.waiting
    connection.waiting = []
    waiting.forEach { fail($0.id, "DISCONNECTED", "The connection ended", facts: ["reason": "timeout"]) }
    central?.cancelConnection(deviceId: deviceId)
    connection.disconnectTimer = disconnectTimer(deviceId, connection)
  }

  /// The operation has its answer: the next one can go.
  private func finish(_ deviceId: String, _ operation: Operation) {
    guard let connection = connections[deviceId], connection.current === operation else { return }
    connection.current = nil
    pump(deviceId)
  }

  private func knows(_ connection: Connection, _ operation: Operation) -> Bool {
    return connection.services[operation.service]?.contains(where: { $0.uuid == operation.characteristic }) ?? false
  }

  private func start(_ operation: Operation, deviceId: String, connection: Connection, driver: BluetoothLeCentralDriver) {
    var found = true
    switch operation.kind {
    case .discover(let serviceUuids):
      found = driver.discoverServices(deviceId: deviceId, serviceUuids: serviceUuids)
    case .rssi:
      found = driver.readRssi(deviceId: deviceId)
    case .read:
      found = knows(connection, operation)
        && driver.read(deviceId: deviceId, service: operation.service, characteristic: operation.characteristic)
    case .notify(let enabled):
      found = knows(connection, operation)
        && driver.setNotify(deviceId: deviceId, service: operation.service, characteristic: operation.characteristic, enabled: enabled)
    case .write(let value, let withResponse):
      guard knows(connection, operation) else {
        found = false
        break
      }
      if withResponse {
        found = driver.write(deviceId: deviceId, service: operation.service, characteristic: operation.characteristic, value: value, withResponse: true)
        break
      }
      let maxLength = driver.mtu(deviceId: deviceId) - 3
      guard value.count <= maxLength else {
        fail(operation.id, "VALUE_TOO_LONG", "A write without response is one packet", facts: ["maxLength": maxLength])
        return finish(deviceId, operation)
      }
      if driver.canWriteWithoutResponse(deviceId: deviceId) {
        found = driver.write(deviceId: deviceId, service: operation.service, characteristic: operation.characteristic, value: value, withResponse: false)
        if found {
          // no confirmation exists for this kind of write
          settle(operation.id, [:])
          return finish(deviceId, operation)
        }
      } else {
        operation.waitsForReady = true
      }
    }
    if !found {
      fail(operation.id, "NOT_FOUND", "The service or characteristic is not known: discover first")
      finish(deviceId, operation)
    }
  }

  /// The operation of this moment when it is of this kind for this characteristic. An operation that ran out of
  /// time ended its connection (endAfterTimeout): its late answer finds no connection here.
  private func current(_ deviceId: String, service: String? = nil, characteristic: String? = nil, _ matches: (OperationKind) -> Bool) -> Operation? {
    guard let operation = connections[deviceId]?.current, isOpen(operation.id), matches(operation.kind) else { return nil }
    if let service = service, let characteristic = characteristic,
       operation.service != service || operation.characteristic != characteristic {
      return nil
    }
    return operation
  }

  private func servicesBody(_ operation: Operation) -> [[String: Any]] {
    return operation.order.map { uuid in
      [
        "uuid": uuid,
        "characteristics": (operation.found[uuid] ?? []).map { ["uuid": $0.uuid, "properties": $0.properties] },
      ]
    }
  }

  func centralServices(deviceId: String, services: [String], error: Error?) {
    guard let connection = connections[deviceId],
          let operation = current(deviceId, { if case .discover = $0 { return true } else { return false } })
    else { return }
    if let error = error {
      fail(operation.id, error: error, otherwise: "FAILED", "")
      return finish(deviceId, operation)
    }
    var wanted = services
    if case .discover(let asked) = operation.kind, !asked.isEmpty {
      wanted = services.filter { asked.contains($0) }
    }
    operation.order = wanted
    for service in wanted where central?.discoverCharacteristics(deviceId: deviceId, service: service) == true {
      operation.remaining.insert(service)
    }
    if operation.remaining.isEmpty {
      wanted.forEach { connection.services[$0] = [] }
      settle(operation.id, ["services": servicesBody(operation)])
      finish(deviceId, operation)
    }
  }

  func centralCharacteristics(deviceId: String, service: String, characteristics: [BluetoothLeCharacteristicSpec], error: Error?) {
    guard let connection = connections[deviceId],
          let operation = current(deviceId, { if case .discover = $0 { return true } else { return false } }),
          operation.remaining.contains(service)
    else { return }
    if let error = error {
      fail(operation.id, error: error, otherwise: "FAILED", "")
      return finish(deviceId, operation)
    }
    operation.remaining.remove(service)
    operation.found[service] = characteristics
    if operation.remaining.isEmpty {
      for uuid in operation.order {
        connection.services[uuid] = operation.found[uuid] ?? []
      }
      settle(operation.id, ["services": servicesBody(operation)])
      finish(deviceId, operation)
    }
  }

  func centralServicesChanged(deviceId: String) {
    // the peer changed its services: what was discovered is of no use, JS must discover again
    guard let connection = connections[deviceId], connection.state == .connected else { return }
    connection.services = [:]
    connection.subscribed = []
    emit("servicesChanged", ["deviceId": deviceId])
  }

  func centralValue(deviceId: String, service: String, characteristic: String, value: Data?, error: Error?) {
    guard let connection = connections[deviceId] else { return }
    // Core Bluetooth has one callback for the answer to a read and for a notification. With a read open for
    // this characteristic the value is its answer.
    if let operation = current(deviceId, service: service, characteristic: characteristic, { if case .read = $0 { return true } else { return false } }) {
      if let error = error {
        fail(operation.id, error: error, otherwise: "FAILED", "")
      } else {
        settle(operation.id, ["value": BluetoothLeHex.string(value ?? Data())])
      }
      return finish(deviceId, operation)
    }
    guard error == nil, let value = value, connection.subscribed.contains(service + "|" + characteristic) else { return }
    // A peer can send notifications as fast as the radio goes. Above the limit they are dropped, which the
    // protocol allows (a notification has no answer).
    let now = environment.nowMs()
    if now - connection.valueWindowStartMs >= 1000 {
      connection.valueWindowStartMs = now
      connection.valueWindowCount = 0
    }
    guard connection.valueWindowCount < BluetoothLeLimits.maxValuesPerSecond else {
      // JS is told, one time for each second in which values were dropped: what it has can be old (the last
      // value of a burst), or a value in several notifications can have a hole.
      connection.valuesDropped += 1
      if connection.valuesDropped == 1 {
        _ = environment.schedule(afterMs: 1000 - (now - connection.valueWindowStartMs), on: queue) { [weak self, weak connection] in
          guard let self = self, let connection = connection, self.connections[deviceId] === connection, connection.valuesDropped > 0 else { return }
          self.emit("valuesDropped", ["deviceId": deviceId, "count": connection.valuesDropped])
          connection.valuesDropped = 0
        }
      }
      return
    }
    connection.valueWindowCount += 1
    emit("valueChanged", ["deviceId": deviceId, "service": service, "characteristic": characteristic, "value": BluetoothLeHex.string(value)])
  }

  func centralWrote(deviceId: String, service: String, characteristic: String, error: Error?) {
    guard let operation = current(deviceId, service: service, characteristic: characteristic, {
      if case .write(_, let withResponse) = $0 { return withResponse } else { return false }
    }) else { return }
    if let error = error {
      fail(operation.id, error: error, otherwise: "FAILED", "")
    } else {
      settle(operation.id, [:])
    }
    finish(deviceId, operation)
  }

  func centralReadyToWrite(deviceId: String) {
    guard let operation = current(deviceId, { if case .write(_, let withResponse) = $0 { return !withResponse } else { return false } }),
          operation.waitsForReady, case .write(let value, _) = operation.kind
    else { return }
    operation.waitsForReady = false
    if central?.write(deviceId: deviceId, service: operation.service, characteristic: operation.characteristic, value: value, withResponse: false) == true {
      settle(operation.id, [:])
    } else {
      fail(operation.id, "NOT_FOUND", "The service or characteristic is not known: discover first")
    }
    finish(deviceId, operation)
  }

  func centralNotifyState(deviceId: String, service: String, characteristic: String, enabled: Bool, error: Error?) {
    guard let connection = connections[deviceId],
          let operation = current(deviceId, service: service, characteristic: characteristic, { if case .notify = $0 { return true } else { return false } })
    else { return }
    if let error = error {
      fail(operation.id, error: error, otherwise: "FAILED", "")
    } else {
      let key = service + "|" + characteristic
      if enabled {
        connection.subscribed.insert(key)
      } else {
        connection.subscribed.remove(key)
      }
      settle(operation.id, [:])
    }
    finish(deviceId, operation)
  }

  func centralRssi(deviceId: String, rssi: Int, error: Error?) {
    guard let operation = current(deviceId, { if case .rssi = $0 { return true } else { return false } }) else { return }
    if let error = error {
      fail(operation.id, error: error, otherwise: "FAILED", "")
    } else {
      settle(operation.id, ["rssi": rssi])
    }
    finish(deviceId, operation)
  }

  @objc func discover(_ deviceId: String, options: [String: Any], completion: @escaping Completion) {
    queue.async {
      if self.refused("discover", completion) { return }
      let id = self.open("discover", XamanBluetoothLe.reply(completion))
      let asked = (options["serviceUuids"] as? [Any]) ?? []
      let uuids = asked.compactMap { ($0 as? String).flatMap(BluetoothLeUuid.normalize) }
      guard uuids.count == asked.count else {
        return self.fail(id, "INVALID_VALUE", "serviceUuids is a list of UUIDs")
      }
      self.enqueue(deviceId, Operation(id: id, kind: .discover(serviceUuids: uuids)))
    }
  }

  private func characteristicOperation(_ stage: String, _ deviceId: String, _ service: String, _ characteristic: String, _ kind: OperationKind, _ completion: @escaping Completion) {
    if refused(stage, completion) { return }
    let id = open(stage, XamanBluetoothLe.reply(completion))
    guard let serviceUuid = BluetoothLeUuid.normalize(service), let characteristicUuid = BluetoothLeUuid.normalize(characteristic) else {
      return fail(id, "INVALID_VALUE", "Not a UUID")
    }
    enqueue(deviceId, Operation(id: id, kind: kind, service: serviceUuid, characteristic: characteristicUuid))
  }

  @objc func read(_ deviceId: String, service: String, characteristic: String, completion: @escaping Completion) {
    queue.async {
      self.characteristicOperation("read", deviceId, service, characteristic, .read, completion)
    }
  }

  @objc func write(_ deviceId: String, service: String, characteristic: String, value: String, withResponse: Bool, completion: @escaping Completion) {
    queue.async {
      if self.refused("write", completion) { return }
      guard let data = BluetoothLeHex.data(value) else {
        return XamanBluetoothLe.reply(completion)(nil, BluetoothLeFailure("INVALID_VALUE", "The value is not hex", stage: "write"))
      }
      guard data.count <= BluetoothLeLimits.maxValueBytes else {
        return XamanBluetoothLe.reply(completion)(nil, BluetoothLeFailure(
          "VALUE_TOO_LONG", "The value is too long", stage: "write", facts: ["maxLength": BluetoothLeLimits.maxValueBytes]))
      }
      self.characteristicOperation("write", deviceId, service, characteristic, .write(value: data, withResponse: withResponse), completion)
    }
  }

  @objc func setNotify(_ deviceId: String, service: String, characteristic: String, enabled: Bool, completion: @escaping Completion) {
    queue.async {
      self.characteristicOperation("subscribe", deviceId, service, characteristic, .notify(enabled: enabled), completion)
    }
  }

  @objc func readRssi(_ deviceId: String, completion: @escaping Completion) {
    queue.async {
      if self.refused("rssi", completion) { return }
      let id = self.open("rssi", XamanBluetoothLe.reply(completion))
      self.enqueue(deviceId, Operation(id: id, kind: .rssi))
    }
  }

  /// iOS agrees on the MTU itself when the connection is made: this gives the value it has.
  @objc func requestMtu(_ deviceId: String, mtu: Int, completion: @escaping Completion) {
    queue.async {
      if self.refused("mtu", completion) { return }
      let id = self.open("mtu", XamanBluetoothLe.reply(completion))
      guard let connection = self.connections[deviceId], connection.state == .connected, let driver = self.central else {
        return self.fail(id, "NOT_CONNECTED", "No connection to this device")
      }
      self.settle(id, ["mtu": driver.mtu(deviceId: deviceId)])
    }
  }

  // MARK: - Peripheral role: services and advertisement

  private static func specs(_ service: [String: Any]) -> (uuid: String, specs: [BluetoothLeCharacteristicSpec])? {
    guard let uuid = (service["uuid"] as? String).flatMap(BluetoothLeUuid.normalize),
          let list = service["characteristics"] as? [[String: Any]], !list.isEmpty, list.count <= 16
    else { return nil }
    let allowed: Set<String> = ["read", "write", "writeWithoutResponse", "notify", "indicate"]
    var specs = [BluetoothLeCharacteristicSpec]()
    for item in list {
      guard let characteristic = (item["uuid"] as? String).flatMap(BluetoothLeUuid.normalize),
            let properties = item["properties"] as? [String], !properties.isEmpty,
            properties.allSatisfy(allowed.contains), !specs.contains(where: { $0.uuid == characteristic })
      else { return nil }
      var value: Data?
      if let hex = item["value"] as? String {
        guard let data = BluetoothLeHex.data(hex), data.count <= BluetoothLeLimits.maxValueBytes, properties.contains("read") else { return nil }
        value = data
      }
      specs.append(BluetoothLeCharacteristicSpec(uuid: characteristic, properties: properties, value: value))
    }
    return (uuid, specs)
  }

  @objc func addService(_ service: [String: Any], completion: @escaping Completion) {
    queue.async {
      let id = self.open("addService", XamanBluetoothLe.reply(completion))
      guard let (uuid, specs) = XamanBluetoothLe.specs(service) else {
        return self.fail(id, "INVALID_OPTIONS", "The service is not valid")
      }
      self.withPeripheral(id) { driver in
        guard self.services[uuid] == nil, self.serviceAdds[uuid] == nil else {
          return self.fail(id, "BUSY", "A service with this UUID is there already")
        }
        guard self.services.count + self.serviceAdds.count < 4 else {
          return self.fail(id, "BUSY", "Too many services", facts: ["maxServices": 4])
        }
        self.serviceAdds[uuid] = (id, specs)
        self.limit(id, ms: BluetoothLeLimits.operationTimeoutMs) {
          self.serviceAdds[uuid] = nil
        }
        driver.addService(uuid: uuid, characteristics: specs)
      }
    }
  }

  func peripheralServiceAdded(uuid: String, error: Error?) {
    guard let adding = serviceAdds.removeValue(forKey: uuid) else { return }
    if let error = error {
      return fail(adding.id, error: error, otherwise: "FAILED", "")
    }
    guard isOpen(adding.id) else { return }
    services[uuid] = adding.specs
    settle(adding.id, [:])
  }

  @objc func removeAllServices(_ completion: @escaping Completion) {
    queue.async {
      if self.nothingCanRun() { return completion([:], nil, nil, nil) }
      for request in self.requests.values {
        request.timer?.cancel()
        self.peripheral?.respond(token: request.token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      }
      self.requests = [:]
      for adding in self.serviceAdds.values {
        self.fail(adding.id, "STOPPED", "The services were removed", facts: ["reason": "removeAllServices"])
      }
      for job in self.notifyJobs {
        self.fail(job.id, "NOT_SUBSCRIBED", "The services were removed")
      }
      self.serviceAdds = [:]
      self.notifyJobs = []
      self.services = [:]
      // the same as on Android: JS hears of each subscription that ended with the services
      for (key, centrals) in self.subscriptions.sorted(by: { $0.key < $1.key }) {
        let parts = key.split(separator: "|").map(String.init)
        for centralId in centrals.sorted() where parts.count == 2 {
          self.emit("subscriptionChanged", [
            "centralId": centralId, "service": parts[0], "characteristic": parts[1], "subscribed": false,
            "maxUpdateLength": 20,
          ])
        }
      }
      self.subscriptions = [:]
      self.readCache = [:]
      self.writeCommands = [:]
      self.peripheral?.removeAllServices()
      completion([:], nil, nil, nil)
    }
  }

  @objc func startAdvertising(_ options: [String: Any], completion: @escaping Completion) {
    queue.async {
      let id = self.open("advertise", XamanBluetoothLe.reply(completion))
      guard let uuid = (options["serviceUuid"] as? String).flatMap(BluetoothLeUuid.normalize) else {
        return self.fail(id, "INVALID_OPTIONS", "serviceUuid is not a UUID")
      }
      let localName = options["localName"] as? String
      if let localName = localName, localName.isEmpty || localName.utf8.count > BluetoothLeLimits.maxLocalNameBytes {
        return self.fail(id, "INVALID_OPTIONS", "localName is text of 1 to 13 bytes")
      }
      self.withPeripheral(id) { driver in
        guard !self.advertising, self.advertiseId == nil else {
          return self.fail(id, "BUSY", "An advertisement is going")
        }
        self.advertiseId = id
        self.limit(id, ms: BluetoothLeLimits.operationTimeoutMs) {
          guard self.advertiseId == id else { return }
          self.advertiseId = nil
          self.peripheral?.stopAdvertising()
        }
        driver.startAdvertising(serviceUuid: uuid, localName: localName)
      }
    }
  }

  func peripheralAdvertisingStarted(error: Error?) {
    guard let id = advertiseId else { return }
    advertiseId = nil
    if let error = error {
      return fail(id, error: error, otherwise: "ADVERTISE_FAILED", "")
    }
    advertising = true
    settle(id, [:])
  }

  @objc func stopAdvertising(_ completion: @escaping Completion) {
    queue.async {
      if self.nothingCanRun() { return completion(["stopped": false], nil, nil, nil) }
      let going = self.advertising
      if let id = self.advertiseId {
        self.advertiseId = nil
        self.fail(id, "STOPPED", "stopAdvertising() during the start", facts: ["reason": "stopAdvertising"])
        self.peripheral?.stopAdvertising()
      }
      if going {
        self.advertising = false
        self.peripheral?.stopAdvertising()
        self.emit("advertisingStopped", ["reason": "stopped", "error": NSNull()])
      }
      completion(["stopped": going], nil, nil, nil)
    }
  }

  // MARK: - Peripheral role: requests of a central

  private func spec(_ service: String, _ characteristic: String) -> BluetoothLeCharacteristicSpec? {
    return services[service]?.first(where: { $0.uuid == characteristic })
  }

  private func answerRead(token: Int, value: Data, offset: Int) {
    if let part = BluetoothLeValues.slice(value, from: offset) {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.success, value: part)
    } else {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.invalidOffset, value: nil)
    }
  }

  /// A request that waits for JS. nil: too many wait already (the central gets an error).
  private func openRequest(centralId: String, token: Int, isRead: Bool, cacheKey: String, offset: Int) -> Int? {
    // Core Bluetooth does not tell a write without response from a write: a central can send them without
    // waiting for an answer. One central cannot take all the places.
    let ofCentral = requests.values.reduce(0) { $0 + ($1.centralId == centralId ? 1 : 0) }
    guard requests.count < BluetoothLeLimits.maxOpenRequests, ofCentral < BluetoothLeLimits.maxOpenRequestsPerCentral else {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      return nil
    }
    requestCounter += 1
    let requestId = requestCounter
    let timer = environment.schedule(afterMs: BluetoothLeLimits.requestTimeoutMs, on: queue) { [weak self] in
      guard let self = self, let request = self.requests.removeValue(forKey: requestId) else { return }
      // JS did not answer: the central must not wait for the 30 seconds of the protocol
      self.peripheral?.respond(token: request.token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      self.emit("requestTimedOut", ["requestId": requestId])
    }
    requests[requestId] = OpenRequest(centralId: centralId, token: token, isRead: isRead, cacheKey: cacheKey, offset: offset, timer: timer)
    return requestId
  }

  func peripheralReadRequest(token: Int, centralId: String, service: String, characteristic: String, offset: Int) {
    guard let spec = spec(service, characteristic) else {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      return
    }
    if let fixed = spec.value {
      return answerRead(token: token, value: fixed, offset: offset)
    }
    let cacheKey = centralId + "|" + service + "|" + characteristic
    // The next part of a long read: the value JS gave for the first part, for a short time only. After that JS
    // is asked again (it can have another answer by then).
    if let cached = readCache[cacheKey] {
      if environment.nowMs() - cached.atMs >= BluetoothLeLimits.readCacheMs {
        readCache[cacheKey] = nil
      } else if offset > 0 {
        // the time starts again with each part: a long read on a slow link is one read
        readCache[cacheKey] = (cached.value, environment.nowMs())
        return answerRead(token: token, value: cached.value, offset: offset)
      }
    }
    guard let requestId = openRequest(centralId: centralId, token: token, isRead: true, cacheKey: cacheKey, offset: offset) else { return }
    emit("readRequest", ["requestId": requestId, "centralId": centralId, "service": service, "characteristic": characteristic, "offset": offset])
  }

  /// A write without response has no answer and no end: a central can send them as fast as the radio goes. true:
  /// this one is inside the number of its central for this second. Above it they are dropped, which the protocol
  /// allows for this kind of write.
  private func insideWriteCommandLimit(_ centralId: String) -> Bool {
    let now = environment.nowMs()
    var window = writeCommands[centralId] ?? (now, 0)
    if now - window.startMs >= 1000 {
      window = (now, 0)
    }
    let inside = window.count < BluetoothLeLimits.maxWriteCommandsPerSecond
    if inside {
      window.count += 1
    }
    writeCommands[centralId] = window
    if writeCommands.count > BluetoothLeLimits.maxReadCache {
      writeCommands = writeCommands.filter { now - $0.value.startMs < 1000 }
    }
    return inside
  }

  func peripheralWriteRequests(token: Int, centralId: String, parts: [BluetoothLeWritePart]) {
    guard let first = parts.first else { return }
    // one answer for all parts: only one characteristic in one request
    guard parts.allSatisfy({ $0.service == first.service && $0.characteristic == first.characteristic }) else {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.requestNotSupported, value: nil)
      return
    }
    guard let spec = spec(first.service, first.characteristic) else {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      return
    }
    guard let value = BluetoothLeValues.assemble(parts.map { ($0.offset, $0.value) }) else {
      let tooLong = parts.reduce(0) { max($0, $1.offset + $1.value.count) } > BluetoothLeLimits.maxValueBytes
      peripheral?.respond(token: token, attCode: tooLong ? BluetoothLeAtt.invalidLength : BluetoothLeAtt.invalidOffset, value: nil)
      return
    }

    var body: [String: Any] = [
      "centralId": centralId, "service": first.service, "characteristic": first.characteristic,
      "value": BluetoothLeHex.string(value),
    ]
    // Core Bluetooth does not tell if the central wants an answer. A characteristic that has only "write
    // without response" gets none from JS.
    if !spec.properties.contains("write") {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.success, value: nil)
      guard insideWriteCommandLimit(centralId) else { return }
      body["requestId"] = NSNull()
      body["responseNeeded"] = false
      return emit("writeRequest", body)
    }
    // A characteristic with "write" AND "write without response": Core Bluetooth does not tell which kind this
    // write is, so the same number is the limit here (a write with an answer cannot come that fast).
    if spec.properties.contains("writeWithoutResponse"), !insideWriteCommandLimit(centralId) {
      peripheral?.respond(token: token, attCode: BluetoothLeAtt.unlikelyError, value: nil)
      return
    }
    guard let requestId = openRequest(centralId: centralId, token: token, isRead: false, cacheKey: "", offset: 0) else { return }
    body["requestId"] = requestId
    body["responseNeeded"] = true
    emit("writeRequest", body)
  }

  @objc func respond(_ requestId: Int, status: Int, value: String, completion: @escaping Completion) {
    queue.async {
      if self.refused("respond", completion) { return }
      let id = self.open("respond", XamanBluetoothLe.reply(completion))
      guard BluetoothLeAtt.allowed.contains(status) else {
        return self.fail(id, "INVALID_OPTIONS", "status is not valid")
      }
      guard let data = BluetoothLeHex.data(value) else {
        return self.fail(id, "INVALID_VALUE", "The value is not hex")
      }
      guard data.count <= BluetoothLeLimits.maxValueBytes else {
        return self.fail(id, "VALUE_TOO_LONG", "The value is too long", facts: ["maxLength": BluetoothLeLimits.maxValueBytes])
      }
      guard let request = self.requests.removeValue(forKey: requestId) else {
        return self.fail(id, "NOT_FOUND", "No open request with this id: answered, out of time, or stopped")
      }
      request.timer?.cancel()
      if request.isRead, status == BluetoothLeAtt.success {
        // the oldest value goes when the list is full (not all of them: other centrals are in the middle of a read)
        self.readCache[request.cacheKey] = nil
        if self.readCache.count >= BluetoothLeLimits.maxReadCache,
           let oldest = self.readCache.min(by: { $0.value.atMs < $1.value.atMs })?.key {
          self.readCache[oldest] = nil
        }
        self.readCache[request.cacheKey] = (data, self.environment.nowMs())
        self.answerRead(token: request.token, value: data, offset: request.offset)
      } else {
        self.peripheral?.respond(token: request.token, attCode: status, value: nil)
      }
      self.settle(id, [:])
    }
  }

  func peripheralSubscribed(centralId: String, service: String, characteristic: String, maxUpdateLength: Int) {
    subscriptions[service + "|" + characteristic, default: []].insert(centralId)
    emit("subscriptionChanged", [
      "centralId": centralId, "service": service, "characteristic": characteristic, "subscribed": true,
      "maxUpdateLength": maxUpdateLength,
    ])
  }

  func peripheralUnsubscribed(centralId: String, service: String, characteristic: String) {
    subscriptions[service + "|" + characteristic]?.remove(centralId)
    readCache = readCache.filter { !$0.key.hasPrefix(centralId + "|") }
    emit("subscriptionChanged", [
      "centralId": centralId, "service": service, "characteristic": characteristic, "subscribed": false,
      "maxUpdateLength": peripheral?.maxUpdateLength(centralId: centralId) ?? 20,
    ])
  }

  // MARK: - Peripheral role: notifications

  @objc func notify(_ service: String, characteristic: String, value: String, centralId: String?, completion: @escaping Completion) {
    queue.async {
      if self.refused("notify", completion) { return }
      let id = self.open("notify", XamanBluetoothLe.reply(completion))
      guard let serviceUuid = BluetoothLeUuid.normalize(service), let characteristicUuid = BluetoothLeUuid.normalize(characteristic),
            let data = BluetoothLeHex.data(value)
      else {
        return self.fail(id, "INVALID_VALUE", "Not a UUID, or the value is not hex")
      }
      guard let driver = self.peripheral, let spec = self.spec(serviceUuid, characteristicUuid),
            spec.properties.contains("notify") || spec.properties.contains("indicate")
      else {
        return self.fail(id, "NOT_FOUND", "No characteristic of this module with notifications")
      }
      var targets = self.subscriptions[serviceUuid + "|" + characteristicUuid] ?? []
      if let centralId = centralId {
        targets = targets.contains(centralId) ? [centralId] : []
      }
      guard !targets.isEmpty else {
        return self.fail(id, "NOT_SUBSCRIBED", "No central listens to this characteristic")
      }
      let maxLength = targets.map { driver.maxUpdateLength(centralId: $0) }.min() ?? 20
      guard data.count <= maxLength else {
        return self.fail(id, "VALUE_TOO_LONG", "A notification is one packet", facts: ["maxLength": maxLength])
      }

      self.notifyJobs.append(NotifyJob(id: id, service: serviceUuid, characteristic: characteristicUuid, value: data, centralId: centralId, count: targets.count))
      self.pumpNotify()
    }
  }

  /// In the order of the calls. The OS can refuse a value when its queue is full: it tells when it has room.
  private func pumpNotify() {
    while let job = notifyJobs.first {
      guard isOpen(job.id) else {
        notifyJobs.removeFirst()
        continue
      }
      if !job.started {
        // the time limit is for the notification that is going, not for the wait behind others
        notifyJobs[0].started = true
        let id = job.id
        limit(id, ms: BluetoothLeLimits.notifyTimeoutMs) {
          self.notifyJobs.removeAll { $0.id == id }
          self.pumpNotify()
        }
      }
      guard let driver = peripheral,
            driver.update(value: job.value, service: job.service, characteristic: job.characteristic, centralId: job.centralId)
      else { return }
      notifyJobs.removeFirst()
      settle(job.id, ["sent": job.count])
    }
  }

  func peripheralReadyToUpdate() {
    pumpNotify()
  }

  // MARK: - Objective-C form

  private static func reply(_ completion: @escaping Completion) -> Reply {
    return { result, failure in
      if let failure = failure {
        completion(nil, failure.code, failure.message, failure.facts)
      } else {
        completion(result ?? [:], nil, nil, nil)
      }
    }
  }
}
