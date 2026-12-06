//
//  AgeRangeTest.swift
//  XamanTests
//
//  The parts of the age range module that need no system sheet: the options, the results for JS, the one
//  request at a time rule and the values of the system (docs/age-range.md).
//

import XCTest
@testable import Xaman

#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

class AgeRangeTest: XCTestCase {
  func failure(_ options: [String: Any]?) -> String? {
    do {
      _ = try AgeRangeGates.parse(options)
      return nil
    } catch let error as AgeRangeOptionsError {
      return error.message
    } catch {
      return "another error: \(error)"
    }
  }

  // MARK: options

  func testDefaultAgeIs18() throws {
    XCTAssertEqual(try AgeRangeGates.parse(nil), [18])
    XCTAssertEqual(try AgeRangeGates.parse([:]), [18])
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": NSNull()]), [18])
    XCTAssertEqual(try AgeRangeGates.parse(["other": 1]), [18])
  }

  func testValidAges() throws {
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": [18]]), [18])
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": [2]]), [2])
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": [13, 16, 18]]), [13, 16, 18])
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": [16, 18]]), [16, 18])
    // what the React Native bridge gives for a JS number
    XCTAssertEqual(try AgeRangeGates.parse(["ageGates": [NSNumber(value: 18.0)]]), [18])
  }

  func testAgesThatAreRefused() {
    let bad: [Any] = [
      [Any](),
      [10, 12, 14, 16],
      [1],
      [19],
      [17.5],
      ["18"],
      [true],
      [NSNull()],
      [18, 16],
      [16, 16],
      [16, 17],
      "18",
      18,
      ["ageGates": [18]],
    ]
    for value in bad {
      let message = failure(["ageGates": value])
      XCTAssertNotNil(message, "accepted: \(value)")
      XCTAssertTrue(message?.contains("ageGates") ?? false, "\(String(describing: message))")
    }
  }

  // MARK: results for JS

  func testSharedResult() {
    let adult = AgeRangeOutcome.shared(lowerBound: 18, upperBound: nil, source: "confirmed", sourceDetail: "confirmed")
    XCTAssertEqual(
      adult.result as NSDictionary?,
      ["status": "shared", "lowerBound": 18, "source": "confirmed", "sourceDetail": "confirmed"] as NSDictionary
    )

    let minor = AgeRangeOutcome.shared(lowerBound: 13, upperBound: 15, source: "guardian", sourceDetail: nil)
    XCTAssertEqual(
      minor.result as NSDictionary?,
      ["status": "shared", "lowerBound": 13, "upperBound": 15, "source": "guardian"] as NSDictionary
    )

    let under = AgeRangeOutcome.shared(lowerBound: nil, upperBound: 17, source: "self", sourceDetail: "selfDeclared")
    XCTAssertEqual(
      under.result as NSDictionary?,
      ["status": "shared", "upperBound": 17, "source": "self", "sourceDetail": "selfDeclared"] as NSDictionary
    )
  }

  func testOtherResults() {
    XCTAssertEqual(AgeRangeOutcome.declined.result as NSDictionary?, ["status": "declined"] as NSDictionary)
    XCTAssertEqual(
      AgeRangeOutcome.notAvailable(reason: "SERVICE").result as NSDictionary?,
      ["status": "notAvailable", "reason": "SERVICE"] as NSDictionary
    )
    XCTAssertNil(AgeRangeOutcome.failure(code: "FAILED", message: "x").result)
  }

  // MARK: one request at a time

  func testSlot() {
    let slot = AgeRangeSlot()
    XCTAssertTrue(slot.begin())
    XCTAssertFalse(slot.begin())
    XCTAssertFalse(slot.begin())
    slot.end()
    XCTAssertTrue(slot.begin())
    slot.end()
    slot.end()
    XCTAssertTrue(slot.begin())
  }

  // MARK: the entry

  func testIsAvailableFollowsTheOsVersion() {
    if #available(iOS 26.0, *) {
      XCTAssertTrue(XamanAgeRange.isAvailable())
    } else {
      XCTAssertFalse(XamanAgeRange.isAvailable())
    }
  }

  func testOptionsThatAreNotValidEndBeforeTheSystemIsAsked() {
    let done = expectation(description: "completion")
    XamanAgeRange.request(["ageGates": [18, 17]]) { result, code, message in
      XCTAssertTrue(Thread.isMainThread)
      XCTAssertNil(result)
      XCTAssertEqual(code, "INVALID_OPTIONS")
      XCTAssertTrue(message?.contains("ageGates") ?? false)
      done.fulfill()
    }
    wait(for: [done], timeout: 5)
    // the slot was not taken
    XCTAssertTrue(XamanAgeRange.slot.begin())
    XamanAgeRange.slot.end()
  }

  func testAnOpenRequestRefusesASecondOne() throws {
    guard #available(iOS 26.0, *) else {
      throw XCTSkip("Before iOS 26 no request takes the slot")
    }
    XCTAssertTrue(XamanAgeRange.slot.begin())
    defer { XamanAgeRange.slot.end() }
    let done = expectation(description: "completion")
    XamanAgeRange.request(nil) { result, code, _ in
      XCTAssertNil(result)
      XCTAssertEqual(code, "IN_PROGRESS")
      done.fulfill()
    }
    wait(for: [done], timeout: 5)
  }

  func testBeforeIos26TheRequestIsNotSupported() throws {
    if #available(iOS 26.0, *) {
      throw XCTSkip("For iOS 25 and earlier")
    }
    let done = expectation(description: "completion")
    XamanAgeRange.request(nil) { result, code, _ in
      XCTAssertEqual(result, ["status": "notAvailable", "reason": "NOT_SUPPORTED"] as NSDictionary)
      XCTAssertNil(code)
      done.fulfill()
    }
    wait(for: [done], timeout: 5)
  }

  // MARK: values of the system

  #if canImport(DeclaredAgeRange)
  func testDeclarationToSource() throws {
    guard #available(iOS 26.0, *) else {
      throw XCTSkip("Needs the Declared Age Range framework")
    }
    XCTAssertEqual(AgeRangeSystem.source(nil).source, "unknown")
    XCTAssertNil(AgeRangeSystem.source(nil).detail)
    XCTAssertEqual(AgeRangeSystem.source(.selfDeclared).source, "self")
    XCTAssertEqual(AgeRangeSystem.source(.selfDeclared).detail, "selfDeclared")
    XCTAssertEqual(AgeRangeSystem.source(.guardianDeclared).source, "guardian")
    XCTAssertEqual(AgeRangeSystem.source(.guardianDeclared).detail, "guardianDeclared")
    if #available(iOS 26.5, *) {
      XCTAssertEqual(AgeRangeSystem.source(.confirmed).source, "confirmed")
      XCTAssertEqual(AgeRangeSystem.source(.confirmed).detail, "confirmed")
    }
  }

  @available(iOS 26.2, *)
  @available(*, deprecated, message: "For iOS 26.2 to 26.4, which give these values")
  func checkedValues() {
    let expected: [(AgeRangeService.AgeRangeDeclaration, String, String)] = [
      (.paymentChecked, "confirmed", "paymentChecked"),
      (.governmentIDChecked, "confirmed", "governmentIDChecked"),
      (.checkedByOtherMethod, "confirmed", "checkedByOtherMethod"),
      (.guardianPaymentChecked, "guardian", "guardianPaymentChecked"),
      (.guardianGovernmentIDChecked, "guardian", "guardianGovernmentIDChecked"),
      (.guardianCheckedByOtherMethod, "guardian", "guardianCheckedByOtherMethod"),
    ]
    for (declaration, source, detail) in expected {
      XCTAssertEqual(AgeRangeSystem.source(declaration).source, source, detail)
      XCTAssertEqual(AgeRangeSystem.source(declaration).detail, detail)
    }
  }

  func testCheckedDeclarationsOfIos262() throws {
    guard #available(iOS 26.2, *) else {
      throw XCTSkip("Needs iOS 26.2")
    }
    checkedValues()
  }

  func testRangeToOutcome() throws {
    guard #available(iOS 26.0, *) else {
      throw XCTSkip("Needs the Declared Age Range framework")
    }
    XCTAssertEqual(AgeRangeSystem.outcome(.declinedSharing), .declined)
    XCTAssertEqual(
      AgeRangeSystem.outcome(lowerBound: 18, upperBound: nil, declaration: .selfDeclared),
      .shared(lowerBound: 18, upperBound: nil, source: "self", sourceDetail: "selfDeclared")
    )
    XCTAssertEqual(
      AgeRangeSystem.outcome(lowerBound: 13, upperBound: 15, declaration: .guardianDeclared),
      .shared(lowerBound: 13, upperBound: 15, source: "guardian", sourceDetail: "guardianDeclared")
    )
    XCTAssertEqual(
      AgeRangeSystem.outcome(lowerBound: nil, upperBound: 17, declaration: nil),
      .shared(lowerBound: nil, upperBound: 17, source: "unknown", sourceDetail: nil)
    )
    // a range without limits is not a shared range
    guard case let .failure(code, _) = AgeRangeSystem.outcome(lowerBound: nil, upperBound: nil, declaration: .selfDeclared)
    else {
      return XCTFail("a range without limits was accepted")
    }
    XCTAssertEqual(code, "FAILED")
  }

  func testErrorToOutcome() throws {
    guard #available(iOS 26.0, *) else {
      throw XCTSkip("Needs the Declared Age Range framework")
    }
    XCTAssertEqual(AgeRangeSystem.outcome(AgeRangeService.Error.notAvailable), .notAvailable(reason: "SERVICE"))

    guard case let .failure(invalidCode, _) = AgeRangeSystem.outcome(AgeRangeService.Error.invalidRequest) else {
      return XCTFail("invalidRequest is not a failure")
    }
    XCTAssertEqual(invalidCode, "INVALID_OPTIONS")

    guard case let .failure(otherCode, _) = AgeRangeSystem.outcome(NSError(domain: "test", code: 1)) else {
      return XCTFail("another error is not a failure")
    }
    XCTAssertEqual(otherCode, "FAILED")

    if #available(iOS 27.0, *) {
      XCTAssertEqual(AgeRangeSystem.outcome(AgeRangeService.Error.invalidAccount), .notAvailable(reason: "ACCOUNT"))
      XCTAssertEqual(AgeRangeSystem.outcome(AgeRangeService.Error.declinedOnboarding), .declined)
      guard case let .failure(networkCode, _) = AgeRangeSystem.outcome(AgeRangeService.Error.network) else {
        return XCTFail("network is not a failure")
      }
      XCTAssertEqual(networkCode, "NETWORK")
    }
  }
  #endif
}
