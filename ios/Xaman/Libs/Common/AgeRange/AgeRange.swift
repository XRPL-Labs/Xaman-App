//
//  AgeRange.swift
//  Xaman
//
//  The age range that iOS has for the user (Declared Age Range framework, iOS 26 and later), for the
//  AgeRangeModule. See docs/age-range.md.
//
//  Nothing here runs until JS calls the module. The answer is given to JS and that is all: it is not stored, not
//  logged and not sent anywhere.
//
//  The framework is not in iOS 25 and earlier. Each use of it is behind an availability check, and the app links
//  it weakly (-weak_framework DeclaredAgeRange), so that the app starts on those versions.
//

import Foundation
import UIKit

#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

/* Values ==================================================================== */
// The values JS knows (src/common/libs/ageRange.ts). Keep the two files the same.
enum AgeRangeStatus {
  static let shared = "shared"
  static let declined = "declined"
  static let notAvailable = "notAvailable"
}

enum AgeRangeSource {
  static let own = "self"
  static let guardian = "guardian"
  static let confirmed = "confirmed"
  static let unknown = "unknown"
}

enum AgeRangeReason {
  static let notSupported = "NOT_SUPPORTED"
  static let account = "ACCOUNT"
  static let service = "SERVICE"
}

enum AgeRangeErrorCode {
  static let invalidOptions = "INVALID_OPTIONS"
  static let inProgress = "IN_PROGRESS"
  static let noScreen = "NO_SCREEN"
  static let network = "NETWORK"
  static let failed = "FAILED"
}

// What a request ends with: a result for JS, or an error code with a text for a log line.
enum AgeRangeOutcome: Equatable {
  case shared(lowerBound: Int?, upperBound: Int?, source: String, sourceDetail: String?)
  case declined
  case notAvailable(reason: String)
  case failure(code: String, message: String)

  // The result for JS; nil for a failure (the promise is rejected with the code).
  var result: [String: Any]? {
    switch self {
    case let .shared(lowerBound, upperBound, source, sourceDetail):
      var values: [String: Any] = ["status": AgeRangeStatus.shared, "source": source]
      if let lowerBound = lowerBound {
        values["lowerBound"] = lowerBound
      }
      if let upperBound = upperBound {
        values["upperBound"] = upperBound
      }
      if let sourceDetail = sourceDetail {
        values["sourceDetail"] = sourceDetail
      }
      return values
    case .declined:
      return ["status": AgeRangeStatus.declined]
    case let .notAvailable(reason):
      return ["status": AgeRangeStatus.notAvailable, "reason": reason]
    case .failure:
      return nil
    }
  }
}

/* Options ==================================================================== */
struct AgeRangeOptionsError: Error, Equatable {
  let message: String
}

enum AgeRangeGates {
  static let defaultGates = [18]
  static let maxCount = 3
  static let minAge = 2
  static let maxAge = 18
  static let minDistance = 2

  // The ages of the request: one to three whole numbers from 2 to 18, lowest first, two years or more apart.
  // The same rules as the JS wrapper: a caller that goes around the wrapper gets the same refusal.
  static func parse(_ options: [String: Any]?) throws -> [Int] {
    guard let value = options?["ageGates"], !(value is NSNull) else {
      return defaultGates
    }
    guard let list = value as? [Any], (1...maxCount).contains(list.count) else {
      throw AgeRangeOptionsError(message: "ageGates must have 1 to \(maxCount) ages")
    }
    var gates: [Int] = []
    for item in list {
      // A JS number comes as NSNumber: refuse a boolean and a number with a fraction.
      guard let number = item as? NSNumber,
        CFGetTypeID(number) != CFBooleanGetTypeID(),
        number.doubleValue == number.doubleValue.rounded(),
        number.doubleValue >= Double(minAge), number.doubleValue <= Double(maxAge)
      else {
        throw AgeRangeOptionsError(message: "ageGates: each age must be a whole number from \(minAge) to \(maxAge)")
      }
      let gate = number.intValue
      if let last = gates.last, gate - last < minDistance {
        throw AgeRangeOptionsError(message: "ageGates: lowest first, \(minDistance) years or more apart")
      }
      gates.append(gate)
    }
    return gates
  }
}

/* One request at a time ==================================================================== */
final class AgeRangeSlot {
  private let lock = NSLock()
  private var busy = false

  // true: the caller has the slot and must call end() when its request has its answer.
  func begin() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if busy {
      return false
    }
    busy = true
    return true
  }

  func end() {
    lock.lock()
    busy = false
    lock.unlock()
  }
}

/* System values to outcomes ==================================================================== */
#if canImport(DeclaredAgeRange)
@available(iOS 26.0, *)
enum AgeRangeSystem {
  // Who gave the age, and the name of the system value.
  // The six "...Checked" values are from iOS 26.2 to 26.4; iOS 26.5 and later give "confirmed" for them.
  static func source(_ declaration: AgeRangeService.AgeRangeDeclaration?) -> (source: String, detail: String?) {
    guard let declaration = declaration else {
      return (AgeRangeSource.unknown, nil)
    }
    switch declaration {
    case .selfDeclared:
      return (AgeRangeSource.own, "selfDeclared")
    case .guardianDeclared:
      return (AgeRangeSource.guardian, "guardianDeclared")
    default:
      break
    }
    if #available(iOS 26.5, *), declaration == .confirmed {
      return (AgeRangeSource.confirmed, "confirmed")
    }
    if #available(iOS 26.2, *) {
      return checked(declaration)
    }
    return (AgeRangeSource.unknown, nil)
  }

  // The values that iOS 26.5 replaced by "confirmed". A guardian value says who gave the age: the guardian.
  // iOS 26.2 to 26.4 still give them, so they are read here. The SDK marks them as deprecated: this function has
  // the same mark, so the compiler gives one warning (at the call) and not one for each value.
  @available(iOS 26.2, *)
  @available(*, deprecated, message: "For iOS 26.2 to 26.4, which give these values")
  private static func checked(_ declaration: AgeRangeService.AgeRangeDeclaration) -> (source: String, detail: String?) {
    switch declaration {
    case .paymentChecked:
      return (AgeRangeSource.confirmed, "paymentChecked")
    case .governmentIDChecked:
      return (AgeRangeSource.confirmed, "governmentIDChecked")
    case .checkedByOtherMethod:
      return (AgeRangeSource.confirmed, "checkedByOtherMethod")
    case .guardianPaymentChecked:
      return (AgeRangeSource.guardian, "guardianPaymentChecked")
    case .guardianGovernmentIDChecked:
      return (AgeRangeSource.guardian, "guardianGovernmentIDChecked")
    case .guardianCheckedByOtherMethod:
      return (AgeRangeSource.guardian, "guardianCheckedByOtherMethod")
    default:
      return (AgeRangeSource.unknown, nil)
    }
  }

  static func outcome(_ response: AgeRangeService.Response) -> AgeRangeOutcome {
    switch response {
    case .declinedSharing:
      return .declined
    case let .sharing(range):
      return outcome(lowerBound: range.lowerBound, upperBound: range.upperBound, declaration: range.ageRangeDeclaration)
    @unknown default:
      return .failure(code: AgeRangeErrorCode.failed, message: "The system gave a response that is not known")
    }
  }

  static func outcome(
    lowerBound: Int?,
    upperBound: Int?,
    declaration: AgeRangeService.AgeRangeDeclaration?
  ) -> AgeRangeOutcome {
    // A range without limits says nothing about the age.
    if lowerBound == nil && upperBound == nil {
      return .failure(code: AgeRangeErrorCode.failed, message: "The system gave a range without limits")
    }
    let from = source(declaration)
    return .shared(lowerBound: lowerBound, upperBound: upperBound, source: from.source, sourceDetail: from.detail)
  }

  static func outcome(_ error: Error) -> AgeRangeOutcome {
    guard let known = error as? AgeRangeService.Error else {
      return .failure(code: AgeRangeErrorCode.failed, message: error.localizedDescription)
    }
    switch known {
    case .notAvailable:
      // The system gives no cause. Also the answer for an app without the entitlement.
      return .notAvailable(reason: AgeRangeReason.service)
    case .invalidRequest:
      return .failure(code: AgeRangeErrorCode.invalidOptions, message: "The system refused the request as not valid")
    default:
      break
    }
    if #available(iOS 27.0, *) {
      switch known {
      case .invalidAccount:
        return .notAvailable(reason: AgeRangeReason.account)
      case .declinedOnboarding:
        // The user closed the first-time explanation of iOS: no range is shared.
        return .declined
      case .network:
        return .failure(code: AgeRangeErrorCode.network, message: "No network, or the system did not get an answer")
      default:
        break
      }
    }
    return .failure(code: AgeRangeErrorCode.failed, message: "The system gave an error that is not known")
  }
}
#endif

/* The entry for the module ==================================================================== */
@objc(XamanAgeRange)
final class XamanAgeRange: NSObject {
  static let slot = AgeRangeSlot()

  // iOS 26 and later, in an app that was built with an SDK that has the framework.
  @objc static func isAvailable() -> Bool {
    #if canImport(DeclaredAgeRange)
    if #available(iOS 26.0, *) {
      return true
    }
    #endif
    return false
  }

  // completion: (result, nil, nil) or (nil, error code, text). Called once, on the main thread.
  @objc static func request(
    _ options: NSDictionary?,
    completion: @escaping (_ result: NSDictionary?, _ code: String?, _ message: String?) -> Void
  ) {
    let finish: (AgeRangeOutcome) -> Void = { outcome in
      let deliver = {
        if case let .failure(code, message) = outcome {
          completion(nil, code, message)
        } else {
          completion(outcome.result as NSDictionary?, nil, nil)
        }
      }
      if Thread.isMainThread {
        deliver()
      } else {
        DispatchQueue.main.async(execute: deliver)
      }
    }

    let gates: [Int]
    do {
      gates = try AgeRangeGates.parse(options as? [String: Any])
    } catch let error as AgeRangeOptionsError {
      finish(.failure(code: AgeRangeErrorCode.invalidOptions, message: error.message))
      return
    } catch {
      finish(.failure(code: AgeRangeErrorCode.invalidOptions, message: "The options are not valid"))
      return
    }

    #if canImport(DeclaredAgeRange)
    if #available(iOS 26.0, *) {
      guard slot.begin() else {
        finish(.failure(code: AgeRangeErrorCode.inProgress, message: "Another age range request is open"))
        return
      }
      Task { @MainActor in
        let outcome = await ask(gates)
        slot.end()
        finish(outcome)
      }
      return
    }
    #endif
    finish(.notAvailable(reason: AgeRangeReason.notSupported))
  }

  #if canImport(DeclaredAgeRange)
  @available(iOS 26.0, *)
  @MainActor
  private static func ask(_ gates: [Int]) async -> AgeRangeOutcome {
    guard UIApplication.shared.applicationState == .active, let controller = frontViewController() else {
      return .failure(code: AgeRangeErrorCode.noScreen, message: "No screen of the app is in front")
    }
    do {
      let response = try await AgeRangeService.shared.requestAgeRange(
        ageGates: gates[0],
        gates.count > 1 ? gates[1] : nil,
        gates.count > 2 ? gates[2] : nil,
        in: controller
      )
      return AgeRangeSystem.outcome(response)
    } catch {
      return AgeRangeSystem.outcome(error)
    }
  }
  #endif

  // The view controller on top in the window that has the key input: the system shows its sheet over it.
  @MainActor
  private static func frontViewController() -> UIViewController? {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }
      .flatMap { $0.windows }
    // not a window that can never be the key window (the screenshot cover at the back)
    guard var controller = (windows.first { $0.isKeyWindow } ?? windows.first { $0.canBecomeKey })?.rootViewController else {
      return nil
    }
    while let presented = controller.presentedViewController, !presented.isBeingDismissed {
      controller = presented
    }
    return controller
  }
}
