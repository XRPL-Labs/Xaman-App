//
//  BluetoothLeDriver.swift
//  Xaman
//
//  The line between the rules of the Bluetooth LE module (BluetoothLe.swift) and Core Bluetooth. The rules talk
//  to these protocols with plain values (text, Data); the classes here turn them into Core Bluetooth calls and
//  back. XamanTests/BluetoothLeTest.swift puts a fake behind the same protocols.
//
//  Nothing here is made before the first JS call that needs it: a Core Bluetooth manager object shows the
//  permission question of iOS when it is made.
//

import CoreBluetooth
import Foundation
import UIKit

// MARK: - Values

struct BluetoothLeAdvertisement: Equatable {
  var localName: String?
  var serviceUuids: [String] = []
  var serviceData: [String: Data] = [:]
  var manufacturerData: Data?
  var txPower: Int?
  var connectable: Bool?
}

struct BluetoothLeCharacteristicSpec: Equatable {
  let uuid: String
  /// read, write, writeWithoutResponse, notify, indicate
  let properties: [String]
  /// A fixed value: reads are answered without JS.
  var value: Data?
}

struct BluetoothLeWritePart {
  let service: String
  let characteristic: String
  let offset: Int
  let value: Data
}

protocol BluetoothLeCancellable: AnyObject {
  func cancel()
}

// MARK: - Central role

/// Every method is called on the queue of the module.
protocol BluetoothLeCentralEvents: AnyObject {
  func centralStateChanged(_ state: String)
  func centralDiscovered(deviceId: String, advertisement: BluetoothLeAdvertisement, rssi: Int)
  func centralConnected(deviceId: String)
  func centralConnectFailed(deviceId: String, error: Error?)
  func centralDisconnected(deviceId: String, error: Error?)
  func centralServices(deviceId: String, services: [String], error: Error?)
  func centralCharacteristics(deviceId: String, service: String, characteristics: [BluetoothLeCharacteristicSpec], error: Error?)
  /// The answer to a read, or a notification: Core Bluetooth has one callback for both.
  func centralValue(deviceId: String, service: String, characteristic: String, value: Data?, error: Error?)
  func centralWrote(deviceId: String, service: String, characteristic: String, error: Error?)
  func centralNotifyState(deviceId: String, service: String, characteristic: String, enabled: Bool, error: Error?)
  func centralRssi(deviceId: String, rssi: Int, error: Error?)
  func centralReadyToWrite(deviceId: String)
  func centralServicesChanged(deviceId: String)
  /// There is no place for one more device of the scan.
  func centralScanListFull()
}

/// A method that returns Bool gives false when the device, service or characteristic is not known.
protocol BluetoothLeCentralDriver: AnyObject {
  var events: BluetoothLeCentralEvents? { get set }
  /// poweredOn, poweredOff, resetting, unauthorized, unsupported, unknown
  var state: String { get }
  func startScan(serviceUuids: [String], allowDuplicates: Bool)
  func stopScan()
  func connect(deviceId: String) -> Bool
  func cancelConnection(deviceId: String)
  func discoverServices(deviceId: String, serviceUuids: [String]) -> Bool
  func discoverCharacteristics(deviceId: String, service: String) -> Bool
  func read(deviceId: String, service: String, characteristic: String) -> Bool
  func write(deviceId: String, service: String, characteristic: String, value: Data, withResponse: Bool) -> Bool
  func setNotify(deviceId: String, service: String, characteristic: String, enabled: Bool) -> Bool
  func readRssi(deviceId: String) -> Bool
  /// The ATT MTU of the connection.
  func mtu(deviceId: String) -> Int
  func canWriteWithoutResponse(deviceId: String) -> Bool
  /// Bluetooth went off: forget every device. The manager stays and reports the state.
  func reset()
  /// No call and no event after this.
  func shutdown()
}

// MARK: - Peripheral role

protocol BluetoothLePeripheralEvents: AnyObject {
  func peripheralStateChanged(_ state: String)
  func peripheralServiceAdded(uuid: String, error: Error?)
  func peripheralAdvertisingStarted(error: Error?)
  func peripheralReadRequest(token: Int, centralId: String, service: String, characteristic: String, offset: Int)
  /// One or more writes that get ONE answer (a long write comes as parts).
  func peripheralWriteRequests(token: Int, centralId: String, parts: [BluetoothLeWritePart])
  func peripheralSubscribed(centralId: String, service: String, characteristic: String, maxUpdateLength: Int)
  func peripheralUnsubscribed(centralId: String, service: String, characteristic: String)
  func peripheralReadyToUpdate()
}

protocol BluetoothLePeripheralDriver: AnyObject {
  var events: BluetoothLePeripheralEvents? { get set }
  var state: String { get }
  func addService(uuid: String, characteristics: [BluetoothLeCharacteristicSpec])
  func removeAllServices()
  func startAdvertising(serviceUuid: String, localName: String?)
  func stopAdvertising()
  /// The answer to a read or write request. `attCode` 0 = success.
  func respond(token: Int, attCode: Int, value: Data?)
  /// false: the OS did not take the value now (its queue is full); peripheralReadyToUpdate comes later.
  func update(value: Data, service: String, characteristic: String, centralId: String?) -> Bool
  func maxUpdateLength(centralId: String) -> Int
  /// Bluetooth went off: forget the services, requests and centrals. The manager stays and reports the state.
  func reset()
  func shutdown()
}

// MARK: - The phone around the module

protocol BluetoothLeEnvironment: AnyObject {
  /// nil = this device has Bluetooth LE for the app
  var unsupportedReason: String? { get }
  /// granted, denied, restricted, notDetermined. Never shows the question and makes no manager.
  func authorization() -> String
  /// Making a manager shows the permission question of iOS when the status is notDetermined.
  func makeCentral(queue: DispatchQueue) -> BluetoothLeCentralDriver
  func makePeripheral(queue: DispatchQueue) -> BluetoothLePeripheralDriver
  /// Starts to watch the app state. `then` gets "the app is in front now"; `onBackground` is called each time
  /// the app goes to the background after that. Both can come on any queue.
  func watchLifecycle(onBackground: @escaping () -> Void, then: @escaping (_ inFront: Bool) -> Void)
  func unwatchLifecycle()
  func schedule(afterMs: Int, on queue: DispatchQueue, _ work: @escaping () -> Void) -> BluetoothLeCancellable
  func nowMs() -> Int
}

// MARK: - Core Bluetooth names

enum BluetoothLeNames {
  static func state(_ state: CBManagerState) -> String {
    switch state {
    case .poweredOn: return "poweredOn"
    case .poweredOff: return "poweredOff"
    case .resetting: return "resetting"
    case .unauthorized: return "unauthorized"
    case .unsupported: return "unsupported"
    default: return "unknown"
    }
  }

  static func uuid(_ uuid: CBUUID) -> String {
    // Core Bluetooth gives the short form for a 16 bit or 32 bit UUID
    return BluetoothLeUuid.normalize(uuid.uuidString) ?? uuid.uuidString.uppercased()
  }

  static func properties(_ properties: CBCharacteristicProperties) -> [String] {
    var out = [String]()
    if properties.contains(.read) { out.append("read") }
    if properties.contains(.write) { out.append("write") }
    if properties.contains(.writeWithoutResponse) { out.append("writeWithoutResponse") }
    if properties.contains(.notify) { out.append("notify") }
    if properties.contains(.indicate) { out.append("indicate") }
    return out
  }

  static func properties(_ names: [String]) -> CBCharacteristicProperties {
    var out: CBCharacteristicProperties = []
    if names.contains("read") { out.insert(.read) }
    if names.contains("write") { out.insert(.write) }
    if names.contains("writeWithoutResponse") { out.insert(.writeWithoutResponse) }
    if names.contains("notify") { out.insert(.notify) }
    if names.contains("indicate") { out.insert(.indicate) }
    return out
  }

  static func permissions(_ names: [String]) -> CBAttributePermissions {
    var out: CBAttributePermissions = []
    if names.contains("read") { out.insert(.readable) }
    if names.contains("write") || names.contains("writeWithoutResponse") { out.insert(.writeable) }
    return out
  }

  static func advertisement(_ data: [String: Any]) -> BluetoothLeAdvertisement {
    var out = BluetoothLeAdvertisement()
    out.localName = data[CBAdvertisementDataLocalNameKey] as? String
    out.serviceUuids = ((data[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []).map(uuid)
    for (key, value) in (data[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data]) ?? [:] {
      out.serviceData[uuid(key)] = value
    }
    out.manufacturerData = data[CBAdvertisementDataManufacturerDataKey] as? Data
    out.txPower = (data[CBAdvertisementDataTxPowerLevelKey] as? NSNumber)?.intValue
    out.connectable = (data[CBAdvertisementDataIsConnectable] as? NSNumber)?.boolValue
    return out
  }
}

// MARK: - Central role with Core Bluetooth

final class BluetoothLeCoreCentral: NSObject, BluetoothLeCentralDriver, CBCentralManagerDelegate, CBPeripheralDelegate {
  weak var events: BluetoothLeCentralEvents?

  private let manager: CBCentralManager
  // The devices of the scan results and of the connections: Core Bluetooth needs the object to connect.
  private var peripherals = BluetoothLeDeviceList<CBPeripheral>(max: BluetoothLeLimits.maxScanDevices + BluetoothLeLimits.maxConnections)

  init(queue: DispatchQueue) {
    // no alert of the OS when Bluetooth is off: JS gets POWERED_OFF and decides what to show
    manager = CBCentralManager(delegate: nil, queue: queue, options: [CBCentralManagerOptionShowPowerAlertKey: false])
    super.init()
    manager.delegate = self
  }

  var state: String { return BluetoothLeNames.state(manager.state) }

  private var poweredOn: Bool { return manager.state == .poweredOn }

  func startScan(serviceUuids: [String], allowDuplicates: Bool) {
    guard poweredOn else { return }
    // Devices of a scan before this one are of no use (the address of a phone changes), and a scan with very
    // many addresses must not leave the list full for this one. The devices of the connections stay.
    for peripheral in peripherals.all where peripheral.state == .disconnected { peripheral.delegate = nil }
    peripherals.keep { _, peripheral in peripheral.state != .disconnected }
    manager.scanForPeripherals(
      withServices: serviceUuids.map { CBUUID(string: $0) },
      options: [CBCentralManagerScanOptionAllowDuplicatesKey: allowDuplicates])
  }

  func stopScan() {
    guard poweredOn else { return }
    manager.stopScan()
  }

  func connect(deviceId: String) -> Bool {
    // only a device that a scan of this module found: JS cannot make a connection to an identifier of its choice
    guard let peripheral = peripherals[deviceId], poweredOn else { return false }
    peripheral.delegate = self
    manager.connect(peripheral, options: nil)
    return true
  }

  func cancelConnection(deviceId: String) {
    guard let peripheral = peripherals[deviceId], poweredOn else { return }
    manager.cancelPeripheralConnection(peripheral)
  }

  private func connected(_ deviceId: String) -> CBPeripheral? {
    guard let peripheral = peripherals[deviceId], peripheral.state == .connected else { return nil }
    return peripheral
  }

  private func characteristic(_ deviceId: String, _ service: String, _ characteristic: String) -> (CBPeripheral, CBCharacteristic)? {
    guard let peripheral = connected(deviceId),
          let foundService = peripheral.services?.first(where: { BluetoothLeNames.uuid($0.uuid) == service }),
          let found = foundService.characteristics?.first(where: { BluetoothLeNames.uuid($0.uuid) == characteristic })
    else { return nil }
    return (peripheral, found)
  }

  func discoverServices(deviceId: String, serviceUuids: [String]) -> Bool {
    guard let peripheral = connected(deviceId) else { return false }
    peripheral.discoverServices(serviceUuids.isEmpty ? nil : serviceUuids.map { CBUUID(string: $0) })
    return true
  }

  func discoverCharacteristics(deviceId: String, service: String) -> Bool {
    guard let peripheral = connected(deviceId),
          let found = peripheral.services?.first(where: { BluetoothLeNames.uuid($0.uuid) == service })
    else { return false }
    peripheral.discoverCharacteristics(nil, for: found)
    return true
  }

  func read(deviceId: String, service: String, characteristic: String) -> Bool {
    guard let (peripheral, found) = self.characteristic(deviceId, service, characteristic) else { return false }
    peripheral.readValue(for: found)
    return true
  }

  func write(deviceId: String, service: String, characteristic: String, value: Data, withResponse: Bool) -> Bool {
    guard let (peripheral, found) = self.characteristic(deviceId, service, characteristic) else { return false }
    peripheral.writeValue(value, for: found, type: withResponse ? .withResponse : .withoutResponse)
    return true
  }

  func setNotify(deviceId: String, service: String, characteristic: String, enabled: Bool) -> Bool {
    guard let (peripheral, found) = self.characteristic(deviceId, service, characteristic) else { return false }
    peripheral.setNotifyValue(enabled, for: found)
    return true
  }

  func readRssi(deviceId: String) -> Bool {
    guard let peripheral = connected(deviceId) else { return false }
    peripheral.readRSSI()
    return true
  }

  func mtu(deviceId: String) -> Int {
    guard let peripheral = connected(deviceId) else { return 23 }
    // a write without response has the 3 bytes of the ATT header in front of the value
    return peripheral.maximumWriteValueLength(for: .withoutResponse) + 3
  }

  func canWriteWithoutResponse(deviceId: String) -> Bool {
    return connected(deviceId)?.canSendWriteWithoutResponse ?? false
  }

  func reset() {
    for peripheral in peripherals.all { peripheral.delegate = nil }
    peripherals.removeAll()
  }

  func shutdown() {
    events = nil
    manager.delegate = nil
    if poweredOn {
      if manager.isScanning { manager.stopScan() }
      for peripheral in peripherals.all where peripheral.state != .disconnected {
        manager.cancelPeripheralConnection(peripheral)
      }
    }
    for peripheral in peripherals.all { peripheral.delegate = nil }
    peripherals.removeAll()
  }

  // MARK: CBCentralManagerDelegate

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    events?.centralStateChanged(BluetoothLeNames.state(central.state))
  }

  func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
    let deviceId = peripheral.identifier.uuidString
    // a sender can use a new address for each packet: the list has a limit (the rules count the same way and
    // tell JS when the scan is full)
    guard peripherals.put(deviceId, peripheral) else {
      events?.centralScanListFull()
      return
    }
    events?.centralDiscovered(deviceId: deviceId, advertisement: BluetoothLeNames.advertisement(advertisementData), rssi: RSSI.intValue)
  }

  func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    events?.centralConnected(deviceId: peripheral.identifier.uuidString)
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
    events?.centralConnectFailed(deviceId: peripheral.identifier.uuidString, error: error)
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
    events?.centralDisconnected(deviceId: peripheral.identifier.uuidString, error: error)
  }

  // MARK: CBPeripheralDelegate

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    events?.centralServices(
      deviceId: peripheral.identifier.uuidString,
      services: (peripheral.services ?? []).map { BluetoothLeNames.uuid($0.uuid) },
      error: error)
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    events?.centralCharacteristics(
      deviceId: peripheral.identifier.uuidString,
      service: BluetoothLeNames.uuid(service.uuid),
      characteristics: (service.characteristics ?? []).map {
        BluetoothLeCharacteristicSpec(uuid: BluetoothLeNames.uuid($0.uuid), properties: BluetoothLeNames.properties($0.properties), value: nil)
      },
      error: error)
  }

  private func serviceUuid(_ characteristic: CBCharacteristic) -> String {
    return characteristic.service.map { BluetoothLeNames.uuid($0.uuid) } ?? ""
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
    events?.centralValue(
      deviceId: peripheral.identifier.uuidString, service: serviceUuid(characteristic),
      characteristic: BluetoothLeNames.uuid(characteristic.uuid), value: characteristic.value, error: error)
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    events?.centralWrote(
      deviceId: peripheral.identifier.uuidString, service: serviceUuid(characteristic),
      characteristic: BluetoothLeNames.uuid(characteristic.uuid), error: error)
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
    events?.centralNotifyState(
      deviceId: peripheral.identifier.uuidString, service: serviceUuid(characteristic),
      characteristic: BluetoothLeNames.uuid(characteristic.uuid), enabled: characteristic.isNotifying, error: error)
  }

  func peripheral(_ peripheral: CBPeripheral, didReadRSSI RSSI: NSNumber, error: Error?) {
    events?.centralRssi(deviceId: peripheral.identifier.uuidString, rssi: RSSI.intValue, error: error)
  }

  func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
    events?.centralReadyToWrite(deviceId: peripheral.identifier.uuidString)
  }

  func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) {
    events?.centralServicesChanged(deviceId: peripheral.identifier.uuidString)
  }
}

// MARK: - Peripheral role with Core Bluetooth

final class BluetoothLeCorePeripheral: NSObject, BluetoothLePeripheralDriver, CBPeripheralManagerDelegate {
  weak var events: BluetoothLePeripheralEvents?

  private let manager: CBPeripheralManager
  private var characteristics = [String: CBMutableCharacteristic]()
  private var requests = [Int: [CBATTRequest]]()
  private var tokenCounter = 0
  /// The centrals that made a request or that listen: Core Bluetooth needs the object for a notification to
  /// one central. Core Bluetooth does not tell when a central leaves, so the list has a limit: when it is
  /// full, the centrals that do not listen go out of it.
  private var centrals = BluetoothLeDeviceList<CBCentral>(max: BluetoothLeLimits.maxCentrals)
  private var listening = [String: Int]()
  /// removeAllServices() / stopAdvertising() came while Bluetooth was off: Core Bluetooth takes no call then.
  /// The work is done when Bluetooth is on again, before anything else.
  private var servicesAreStale = false
  private var advertisementIsStale = false

  init(queue: DispatchQueue) {
    manager = CBPeripheralManager(delegate: nil, queue: queue, options: [CBPeripheralManagerOptionShowPowerAlertKey: false])
    super.init()
    manager.delegate = self
  }

  var state: String { return BluetoothLeNames.state(manager.state) }

  private var poweredOn: Bool { return manager.state == .poweredOn }

  private static func key(_ service: String, _ characteristic: String) -> String {
    return service + "|" + characteristic
  }

  func addService(uuid: String, characteristics specs: [BluetoothLeCharacteristicSpec]) {
    let service = CBMutableService(type: CBUUID(string: uuid), primary: true)
    var made = [CBMutableCharacteristic]()
    for spec in specs {
      // No value here, also for a fixed one: Core Bluetooth takes a value only for a characteristic that can
      // do nothing but read. The rules answer the reads of a fixed value themselves, the same way on Android.
      let characteristic = CBMutableCharacteristic(
        type: CBUUID(string: spec.uuid), properties: BluetoothLeNames.properties(spec.properties),
        value: nil, permissions: BluetoothLeNames.permissions(spec.properties))
      made.append(characteristic)
      characteristics[BluetoothLeCorePeripheral.key(uuid, spec.uuid)] = characteristic
    }
    service.characteristics = made
    manager.add(service)
  }

  func removeAllServices() {
    characteristics.removeAll()
    requests.removeAll()
    listening.removeAll()
    guard poweredOn else {
      servicesAreStale = true
      return
    }
    manager.removeAllServices()
  }

  func startAdvertising(serviceUuid: String, localName: String?) {
    var data: [String: Any] = [CBAdvertisementDataServiceUUIDsKey: [CBUUID(string: serviceUuid)]]
    if let localName = localName {
      data[CBAdvertisementDataLocalNameKey] = localName
    }
    manager.startAdvertising(data)
  }

  func stopAdvertising() {
    guard poweredOn else {
      advertisementIsStale = true
      return
    }
    manager.stopAdvertising()
  }

  func respond(token: Int, attCode: Int, value: Data?) {
    guard let list = requests.removeValue(forKey: token), let first = list.first, poweredOn else { return }
    if let value = value {
      first.value = value
    }
    // Core Bluetooth: one answer, to the first request, for all requests of one callback
    manager.respond(to: first, withResult: CBATTError.Code(rawValue: attCode) ?? .unlikelyError)
  }

  func update(value: Data, service: String, characteristic: String, centralId: String?) -> Bool {
    guard poweredOn, let found = characteristics[BluetoothLeCorePeripheral.key(service, characteristic)] else { return false }
    var targets: [CBCentral]?
    if let centralId = centralId {
      guard let central = centrals[centralId] else { return false }
      targets = [central]
    }
    return manager.updateValue(value, for: found, onSubscribedCentrals: targets)
  }

  func maxUpdateLength(centralId: String) -> Int {
    return centrals[centralId]?.maximumUpdateValueLength ?? 20
  }

  func reset() {
    // the module ended everything while this object stays (Bluetooth went off): nothing of before may come back
    if poweredOn {
      if manager.isAdvertising { manager.stopAdvertising() }
      manager.removeAllServices()
    } else {
      servicesAreStale = true
      advertisementIsStale = true
    }
    characteristics.removeAll()
    requests.removeAll()
    centrals.removeAll()
    listening.removeAll()
  }

  func shutdown() {
    events = nil
    manager.delegate = nil
    if poweredOn {
      if manager.isAdvertising { manager.stopAdvertising() }
      manager.removeAllServices()
    }
    characteristics.removeAll()
    requests.removeAll()
    centrals.removeAll()
    listening.removeAll()
  }

  // MARK: CBPeripheralManagerDelegate

  func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    if peripheral.state == .poweredOn {
      // what the module ended while Bluetooth was off must not be there when it is on again
      if advertisementIsStale, peripheral.isAdvertising { peripheral.stopAdvertising() }
      if servicesAreStale { peripheral.removeAllServices() }
      advertisementIsStale = false
      servicesAreStale = false
    }
    events?.peripheralStateChanged(BluetoothLeNames.state(peripheral.state))
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
    events?.peripheralServiceAdded(uuid: BluetoothLeNames.uuid(service.uuid), error: error)
  }

  func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
    events?.peripheralAdvertisingStarted(error: error)
  }

  private func remember(_ central: CBCentral) -> String {
    let centralId = central.identifier.uuidString
    if !centrals.put(centralId, central) {
      // full: the centrals that do not listen go out (Core Bluetooth does not tell when a central leaves)
      centrals.keep { id, _ in (listening[id] ?? 0) > 0 }
      _ = centrals.put(centralId, central)
    }
    return centralId
  }

  private func serviceUuid(_ characteristic: CBCharacteristic) -> String {
    return characteristic.service.map { BluetoothLeNames.uuid($0.uuid) } ?? ""
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
    tokenCounter += 1
    requests[tokenCounter] = [request]
    events?.peripheralReadRequest(
      token: tokenCounter, centralId: remember(request.central), service: serviceUuid(request.characteristic),
      characteristic: BluetoothLeNames.uuid(request.characteristic.uuid), offset: request.offset)
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
    guard let first = requests.first else { return }
    tokenCounter += 1
    self.requests[tokenCounter] = requests
    events?.peripheralWriteRequests(
      token: tokenCounter, centralId: remember(first.central),
      parts: requests.map {
        BluetoothLeWritePart(
          service: serviceUuid($0.characteristic), characteristic: BluetoothLeNames.uuid($0.characteristic.uuid),
          offset: $0.offset, value: $0.value ?? Data())
      })
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didSubscribeTo characteristic: CBCharacteristic) {
    listening[central.identifier.uuidString, default: 0] += 1
    events?.peripheralSubscribed(
      centralId: remember(central), service: serviceUuid(characteristic),
      characteristic: BluetoothLeNames.uuid(characteristic.uuid), maxUpdateLength: central.maximumUpdateValueLength)
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom characteristic: CBCharacteristic) {
    let centralId = central.identifier.uuidString
    if let count = listening[centralId] {
      listening[centralId] = count > 1 ? count - 1 : nil
    }
    events?.peripheralUnsubscribed(
      centralId: central.identifier.uuidString, service: serviceUuid(characteristic),
      characteristic: BluetoothLeNames.uuid(characteristic.uuid))
  }

  func peripheralManagerIsReady(toUpdateSubscribers peripheral: CBPeripheralManager) {
    events?.peripheralReadyToUpdate()
  }
}

// MARK: - The real phone

private final class BluetoothLeWorkItem: BluetoothLeCancellable {
  private let item: DispatchWorkItem

  init(_ item: DispatchWorkItem) {
    self.item = item
  }

  func cancel() {
    item.cancel()
  }
}

final class BluetoothLeSystemEnvironment: BluetoothLeEnvironment {
  private let lock = NSLock()
  private var observers = [NSObjectProtocol]()
  private var watch = 0

  var unsupportedReason: String? {
    #if targetEnvironment(simulator)
    // the simulator has no Bluetooth radio
    return "simulator"
    #else
    return nil
    #endif
  }

  func authorization() -> String {
    switch CBManager.authorization {
    case .allowedAlways: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    default: return "notDetermined"
    }
  }

  func makeCentral(queue: DispatchQueue) -> BluetoothLeCentralDriver {
    return BluetoothLeCoreCentral(queue: queue)
  }

  func makePeripheral(queue: DispatchQueue) -> BluetoothLePeripheralDriver {
    return BluetoothLeCorePeripheral(queue: queue)
  }

  func watchLifecycle(onBackground: @escaping () -> Void, then: @escaping (_ inFront: Bool) -> Void) {
    lock.lock()
    watch += 1
    let mine = watch
    lock.unlock()

    // the app state is a value of the main thread
    DispatchQueue.main.async {
      self.lock.lock()
      guard mine == self.watch else {
        // unwatchLifecycle came first
        self.lock.unlock()
        return then(false)
      }
      let observer = NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { _ in onBackground() }
      self.observers.append(observer)
      self.lock.unlock()
      then(UIApplication.shared.applicationState != .background)
    }
  }

  func unwatchLifecycle() {
    lock.lock()
    watch += 1
    let old = observers
    observers = []
    lock.unlock()
    old.forEach { NotificationCenter.default.removeObserver($0) }
  }

  func schedule(afterMs: Int, on queue: DispatchQueue, _ work: @escaping () -> Void) -> BluetoothLeCancellable {
    let item = DispatchWorkItem(block: work)
    queue.asyncAfter(deadline: .now() + .milliseconds(afterMs), execute: item)
    return BluetoothLeWorkItem(item)
  }

  func nowMs() -> Int {
    return Int(DispatchTime.now().uptimeNanoseconds / 1_000_000)
  }

  deinit {
    unwatchLifecycle()
  }
}
