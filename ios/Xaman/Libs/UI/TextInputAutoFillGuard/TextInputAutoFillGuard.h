//
//  TextInputAutoFillGuard.h
//  Xaman
//

#import <Foundation/Foundation.h>

/**
 * Takes the "AutoFill" item (Passwords, Contacts, ...) out of the edit menu of every text input of the app.
 *
 * The app has no field that the system may fill from the Passwords app or the keychain: its text fields hold
 * secrets (passphrase, family seed, mnemonic), addresses, amounts and labels. iOS 17 and later show "AutoFill"
 * in the edit menu of an empty text field, also of a secret one. React Native has no prop for it.
 *
 * The other part of the guard is in JS (src/components/General/TextInput/noAutofill.ts): the content type that
 * keeps the "Passwords" key off the keyboard.
 */
@interface TextInputAutoFillGuard : NSObject

/// The text input classes of React Native that have the guard (for a test).
+ (NSArray<NSString *> *)guardedClasses;

/// True when the class has its own edit menu method from this guard.
+ (BOOL)isGuarded:(Class)textInputClass;

@end
