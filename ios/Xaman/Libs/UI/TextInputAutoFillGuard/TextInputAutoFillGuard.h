//
//  TextInputAutoFillGuard.h
//  Xaman
//

#import <Foundation/Foundation.h>

/**
 * Takes the "AutoFill" item (Contact, Credit Card, Passwords, Scan Text) out of the edit menu of every native
 * text field of the app.
 *
 * The app has no field that the system may fill: its text fields hold secrets (passphrase, family seed,
 * mnemonic, the code of a card), addresses, amounts and labels. iOS 17 and later show "AutoFill" in the edit
 * menu of an empty text field, also of a secret one. React Native and SwiftUI have no setting for it.
 *
 * The guard is on the two text input classes of UIKit (UITextField, UITextView), so every subclass has it: the
 * text inputs of React Native, the SwiftUI fields of the Tangem SDK, a search field, the field of an alert.
 * Not covered: a web view (the text fields of a web page are not UIKit text fields).
 *
 * The other part of the guard is in JS (src/components/General/TextInput/noAutofill.ts): the content type that
 * keeps the "Passwords" key off the keyboard.
 */
@interface TextInputAutoFillGuard : NSObject

/// The text input classes of UIKit that have the guard (for a test).
+ (NSArray<NSString *> *)guardedClasses;

/// True when the class has its own edit menu method from this guard.
+ (BOOL)isGuarded:(Class)textInputClass;

@end
