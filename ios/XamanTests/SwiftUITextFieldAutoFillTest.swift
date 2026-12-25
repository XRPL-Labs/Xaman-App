//
//  SwiftUITextFieldAutoFillTest.swift
//  XamanTests
//
//  The edit menu of a SwiftUI text field has no "AutoFill" item (TextInputAutoFillGuard).
//
//  The screens of the Tangem SDK for the access code and the passcode of a card are SwiftUI: a SecureField, and
//  a TextField when the user shows the code. SwiftUI puts a private subclass of UITextField behind each. The
//  guard is a method of UITextField; a subclass with an edit menu method of its own that does not call super
//  would leave the guard out. This test makes the real fields and checks the real class.
//

import SwiftUI
import UIKit
import XCTest

final class SwiftUITextFieldAutoFillTest: XCTestCase {
  private struct Fields: View {
    @State private var code = ""
    @State private var shown = ""

    var body: some View {
      VStack {
        SecureField("code", text: $code)
        TextField("code, shown", text: $shown)
      }
      .padding()
    }
  }

  private func textFields(in view: UIView) -> [UITextField] {
    var found: [UITextField] = []
    if let field = view as? UITextField {
      found.append(field)
    }
    for child in view.subviews {
      found.append(contentsOf: textFields(in: child))
    }
    return found
  }

  func testTheUIKitFieldsBehindSwiftUIFieldsHaveTheGuard() {
    let window = UIWindow(frame: UIScreen.main.bounds)
    let host = UIHostingController(rootView: Fields())
    window.rootViewController = host
    window.makeKeyAndVisible()
    host.view.layoutIfNeeded()
    defer { window.isHidden = true }

    // SwiftUI makes its UIKit fields when the view is on the screen
    var fields: [UITextField] = []
    let deadline = Date().addingTimeInterval(10)
    while fields.count < 2 && Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.1))
      fields = textFields(in: window)
    }
    XCTAssertEqual(2, fields.count, "SwiftUI did not make a UITextField for each field: the guard does not reach them")
    XCTAssertEqual(1, fields.filter { $0.isSecureTextEntry }.count)

    let selector = #selector(UIResponder.buildMenu(with:))
    let guarded = class_getMethodImplementation(UITextField.self, selector)
    for field in fields {
      let name = String(describing: type(of: field))
      // the class of SwiftUI uses the guarded method of UITextField, not one of its own
      XCTAssertEqual(class_getMethodImplementation(type(of: field), selector), guarded, "\(name) has an edit menu method of its own")
      // and the guarded code runs for it
      if #available(iOS 17.0, *) {
        let builder = RecordingMenuBuilder()
        field.buildMenu(with: builder)
        XCTAssertEqual(builder.removed as? [String], [UIMenu.Identifier.autoFill.rawValue], name)
      }
    }
  }
}
