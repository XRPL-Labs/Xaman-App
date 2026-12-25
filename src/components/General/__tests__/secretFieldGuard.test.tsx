/**
 * No secret field may be offered for saving, suggesting or filling by the system (the Passwords app, the
 * keychain, the autofill framework). The guard is `secretNoAutofillProps`
 * (src/components/General/TextInput/noAutofill.ts).
 *
 * Two kinds of test:
 *   - render: the native text field of each field component gets the guard;
 *   - source scan: every text field element of the app is read from the source (one JSX element at a time) and
 *     must be in the lists below, with the guard in the place where nothing can override it. A new text field
 *     fails the scan until it is added to a list on purpose: as a secret field, or as a field without a secret.
 *
 * What the guard does on a device (iOS: no "Passwords" key above the keyboard) is in docs/passkeys.md.
 */
import React from 'react';
import { TextInput as RNTextInput } from 'react-native';
// Note: test renderer must be required after react-native.
import renderer from 'react-test-renderer';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';

import { PasswordInput, PinInput, SecurePinInput, TextInput, noAutofillProps, secretNoAutofillProps } from '..';

const SRC = join(__dirname, '..', '..', '..');

/* The lists ==================================================================== */
// Every field of the app that holds a secret, by file and by name (the kind of field and its testID).
//   RNTextInput     a TextInput of React Native: it must spread secretNoAutofillProps, last
//   TextInput       the TextInput of components/General: it must have secureTextEntry (then the component
//                   itself adds the guard, last)
//   PasswordInput, PinInput, SecurePinInput   the field components for a passphrase and a passcode: they hold
//                   the guard themselves and give no prop of a caller to the native field
// A NEW SECRET FIELD GOES IN THIS LIST. A secret never goes in a field of PLAIN_FIELDS.
const SECRET_FIELDS: Record<string, string[]> = {
    // the field components themselves
    'components/General/PasswordInput/PasswordInput.tsx': ['RNTextInput testID'],
    'components/General/PinInput/PinInput.tsx': ['RNTextInput pin-input'],
    'components/General/SecurePinInput/SecurePinInput.tsx': ['RNTextInput pin-input'],
    // secret numbers
    'components/Modules/SecretNumberInput/SecretNumberInput.tsx': ['SecurePinInput (no testID)'],
    // passphrase of an account: set, change, enter
    'screens/Account/Add/Generate/Steps/Passphrase/PassphraseStep.tsx': [
        'PasswordInput passphrase-input',
        'PasswordInput passphrase-confirm-input',
    ],
    'screens/Account/Add/Import/Steps/Passphrase/PassphraseStep.tsx': [
        'PasswordInput passphrase-input',
        'PasswordInput passphrase-confirm-input',
    ],
    'screens/Account/Edit/ChangePassphrase/ChangePassphraseView.tsx': [
        'PasswordInput current-passphrase-input',
        'PasswordInput new-passphrase-input',
        'PasswordInput new-confirm-passphrase-input',
    ],
    'screens/Overlay/PassphraseAuthentication/PassphraseAuthenticationOverlay.tsx': ['PasswordInput passphrase-input'],
    'screens/Overlay/Vault/Methods/Passphrase/PassphraseMethod.tsx': ['PasswordInput passphrase-input'],
    // mnemonic: the words (no secureTextEntry: the words show) and the mnemonic passphrase
    'screens/Account/Add/Import/Steps/EnterMnemonic/EnterMnemonicStep.tsx': [
        // eslint-disable-next-line no-template-curly-in-string
        'RNTextInput word-${i}-input',
        'PasswordInput (no testID)',
    ],
    // family seed / private key
    'screens/Account/Add/Import/Steps/EnterSeed/EnterSeedStep.tsx': ['TextInput seed-input'],
    // passcode: set, change, enter
    'screens/Overlay/Authenticate/AuthenticateOverlay.tsx': ['SecurePinInput (no testID)'],
    'screens/Overlay/Lock/LockOverlay.tsx': ['SecurePinInput (no testID)'],
    'screens/Overlay/Vault/Methods/Passcode/PasscodeMethod.tsx': ['SecurePinInput (no testID)'],
    'screens/Settings/Security/ChangePasscode/ChangePasscodeView.tsx': ['SecurePinInput (no testID)'],
    'screens/Setup/Passcode/PasscodeView.tsx': ['SecurePinInput (no testID)'],
};

// Every other text field element, by file: how many, and they hold no secret (a label, an address, an amount, a
// search text, a memo, a tag). A TextInput of React Native in this list must spread noAutofillProps, last.
const PLAIN_FIELDS: Record<string, string[]> = {
    // the field components themselves
    'components/General/AmountInput/AmountInput.tsx': ['RNTextInput testID'],
    'components/General/DerivationPathInput/DerivationPathInput.tsx': [
        'RNTextInput (no testID)',
        'RNTextInput (no testID)',
        'RNTextInput (no testID)',
    ],
    'components/General/SearchBar/SearchBar.tsx': ['RNTextInput (no testID)'],
    // the General TextInput: the plain guard, or the secret one when it has secureTextEntry
    'components/General/TextInput/TextInput.tsx': ['RNTextInput (no testID)'],
    // account label, address
    'screens/Account/Add/Generate/Steps/Label/LabelStep.tsx': ['TextInput label-input'],
    'screens/Account/Add/Import/Steps/EnterAddress/EnterAddressStep.tsx': ['TextInput address-input'],
    'screens/Account/Add/Import/Steps/Label/LabelStep.tsx': ['TextInput label-input'],
    // destination, destination tag, memo
    'screens/Modal/DestinationPicker/DestinationPickerModal.tsx': ['TextInput (no testID)'],
    'screens/Overlay/EnterDestinationTag/EnterDestinationTagOverlay.tsx': ['TextInput (no testID)'],
    'screens/Overlay/FlaggedDestination/FlaggedDestinationOverlay.tsx': ['TextInput (no testID)'],
    'screens/Send/Steps/Recipient/RecipientStep.tsx': ['TextInput recipient-search-input'],
    'screens/Send/Steps/Summary/SummaryStep.tsx': ['TextInput (no testID)'],
    // address book: name, address, tag
    'screens/Settings/AddressBook/Add/AddContactView.tsx': [
        'TextInput (no testID)',
        'TextInput (no testID)',
        'TextInput (no testID)',
    ],
    'screens/Settings/AddressBook/Edit/EditContactView.tsx': [
        'TextInput (no testID)',
        'TextInput (no testID)',
        'TextInput (no testID)',
    ],
};

// Components that are a text field inside (they use the fields above in their own file) and take no secret.
const PLAIN_FIELD_COMPONENTS = ['AmountInput', 'EditableAmountInput', 'DerivationPathInput', 'SearchBar'];
// The number pad for secret numbers: its field is the SecurePinInput in its own file (in SECRET_FIELDS).
const SECRET_FIELD_COMPONENTS = ['SecretNumberInput'];

/* Render helpers ==================================================================== */
const expectSecretGuard = (props: Record<string, unknown>) => {
    // iOS: not a password field for the system (no "Passwords" key, no strong password, no "save password")
    expect(props.textContentType).toBe('oneTimeCode');
    // Android: out of the autofill framework and of Credential Manager
    expect(props.autoComplete).toBe('off');
    expect(props.importantForAutofill).toBe('noExcludeDescendants');
    expect(props.autoCorrect).toBe(false);
    expect(props.spellCheck).toBe(false);
};

const nativeInput = (element: React.ReactElement) => renderer.create(element).root.findByType(RNTextInput).props;

/* Source scan ==================================================================== */
const sourceFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return name === '__tests__' || name === '__mocks__' ? [] : sourceFiles(path);
        }
        return /\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
    });

// the props the guard sets: after the guard no attribute may set one of them
const GUARDED_PROPS = Object.keys(secretNoAutofillProps);
const FIELD_COMPONENTS = ['TextInput', 'PasswordInput', 'PinInput', 'SecurePinInput'];
// where the field components of the app come from
const APP_MODULE = /^(@components\/General(\/.*)?|\.{1,2}(\/.*)?)$/;
const LOOKS_LIKE_A_TEXT_FIELD = /(Input|TextField|TextArea|SearchBar|Searchbar)$/;

type Found = { secret: Record<string, string[]>; plain: Record<string, string[]>; problems: string[] };

const scanSource = (file: string, text: string, found: Found) => {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const name = relative(SRC, file);
    const at = (node: ts.Node) => `${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const add = (list: Record<string, string[]>, entry: string) => {
        (list[name] = list[name] ?? []).push(entry);
    };

    // local name -> where it comes from
    const imported: Record<string, { module: string; name: string }> = {};
    const namespaces: Record<string, string> = {};
    source.statements.forEach((statement) => {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
            return;
        }
        const module = statement.moduleSpecifier.text;
        const clause = statement.importClause;
        if (clause?.name) {
            imported[clause.name.text] = { module, name: 'default' };
        }
        if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
            namespaces[clause.namedBindings.name.text] = module;
        }
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            clause.namedBindings.elements.forEach((element) => {
                imported[element.name.text] = { module, name: (element.propertyName ?? element.name).text };
            });
        }
    });

    const origin = (tag: ts.JsxTagNameExpression): { module?: string; name: string } => {
        if (ts.isIdentifier(tag)) {
            return imported[tag.text] ?? { name: tag.text };
        }
        if (ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression)) {
            const module = namespaces[tag.expression.text] ?? imported[tag.expression.text]?.module;
            return { module, name: tag.name.text };
        }
        return { name: tag.getText() };
    };

    const isNativeTextInput = (node: ts.Node): boolean => {
        if (ts.isIdentifier(node)) {
            const from = imported[node.text];
            return from?.module === 'react-native' && from.name === 'TextInput';
        }
        return (
            ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            namespaces[node.expression.text] === 'react-native' &&
            node.name.text === 'TextInput'
        );
    };

    const testIdOf = (attributes: ts.JsxAttributes): string => {
        const attribute = attributes.properties.find(
            (property) => ts.isJsxAttribute(property) && property.name.getText() === 'testID',
        ) as ts.JsxAttribute | undefined;
        const value = attribute?.initializer;
        if (value && ts.isStringLiteral(value)) {
            return value.text;
        }
        if (value && ts.isJsxExpression(value) && value.expression) {
            return value.expression.getText().replace(/^[`'"]|[`'"]$/g, '');
        }
        return '(no testID)';
    };

    const element = (node: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => {
        const from = origin(node.tagName);
        const properties = [...node.attributes.properties];
        const names = properties.map((property) => (ts.isJsxAttribute(property) ? property.name.getText() : null));
        const field = `${testIdOf(node.attributes)}`;

        if (isNativeTextInput(node.tagName)) {
            // which guard, and where: the last spread, and no guarded prop after it
            const spreads = properties.map((property) =>
                ts.isJsxSpreadAttribute(property) ? property.expression.getText().replace(/\s+/g, ' ') : null,
            );
            const lastSpread = spreads.reduce((last, spread, index) => (spread !== null ? index : last), -1);
            const guard = lastSpread >= 0 ? spreads[lastSpread] : null;
            const secretByProp = '(secureTextEntry !== undefined ? secretNoAutofillProps : noAutofillProps)';
            const kind =
                guard === 'secretNoAutofillProps' || guard === secretByProp
                    ? 'secret'
                    : guard === 'noAutofillProps'
                      ? 'plain'
                      : null;
            if (!kind) {
                found.problems.push(`${at(node)}: a TextInput of React Native without the guard as its last spread`);
                return;
            }
            const after = names.slice(lastSpread + 1).filter((prop) => prop && GUARDED_PROPS.includes(prop));
            if (after.length > 0) {
                found.problems.push(`${at(node)}: ${after.join(', ')} after the guard overrides it`);
            }
            if (names.includes('secureTextEntry') && kind !== 'secret') {
                found.problems.push(`${at(node)}: a secure TextInput of React Native with the guard for plain fields`);
            }
            if (guard === secretByProp && name !== 'components/General/TextInput/TextInput.tsx') {
                found.problems.push(`${at(node)}: the guard by secureTextEntry is for the General TextInput only`);
            }
            add(kind === 'secret' && guard !== secretByProp ? found.secret : found.plain, `RNTextInput ${field}`);
            return;
        }

        if (FIELD_COMPONENTS.includes(from.name)) {
            if (!from.module || !APP_MODULE.test(from.module)) {
                found.problems.push(
                    `${at(node)}: <${from.name}> from ${from.module ?? 'this file'}: not a known field`,
                );
                return;
            }
            if (from.name !== 'TextInput') {
                add(found.secret, `${from.name} ${field}`);
                return;
            }
            if (names.includes(null)) {
                // a spread could bring secureTextEntry: the scan cannot tell which kind of field this is
                found.problems.push(`${at(node)}: <TextInput> with a spread: give the props by name`);
            }
            add(names.includes('secureTextEntry') ? found.secret : found.plain, `TextInput ${field}`);
            return;
        }

        const known = [...PLAIN_FIELD_COMPONENTS, ...SECRET_FIELD_COMPONENTS];
        if (LOOKS_LIKE_A_TEXT_FIELD.test(from.name) && !known.includes(from.name)) {
            found.problems.push(`${at(node)}: <${from.name}> looks like a text field and is not in a list`);
        } else if (
            known.includes(from.name) &&
            from.module &&
            !/^(@components|@screens|\.{1,2})(\/|$)/.test(from.module)
        ) {
            found.problems.push(`${at(node)}: <${from.name}> from ${from.module}: not a component of the app`);
        }
    };

    const visit = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
            element(node);
        } else if (ts.isCallExpression(node) && node.expression.getText() === 'require') {
            const [argument] = node.arguments;
            if (argument && ts.isStringLiteral(argument) && argument.text === 'react-native') {
                found.problems.push(`${at(node)}: require('react-native'): the scan cannot follow its TextInput`);
            }
        } else if (isNativeTextInput(node)) {
            // the TextInput of React Native outside a JSX tag: as a type, or for its static State / defaultProps.
            // Anything else (a wrapper made from it, a new name for it) hides a text field from this scan.
            const { parent } = node;
            const inImport = ts.isImportSpecifier(parent);
            const asTag =
                (ts.isJsxOpeningElement(parent) ||
                    ts.isJsxSelfClosingElement(parent) ||
                    ts.isJsxClosingElement(parent)) &&
                parent.tagName === node;
            const asType = ts.isTypeNode(parent) || ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent);
            const asStatic =
                ts.isPropertyAccessExpression(parent) &&
                parent.expression === node &&
                ['State', 'defaultProps'].includes(parent.name.text);
            const inNamespace = ts.isPropertyAccessExpression(parent) && parent.name === node;
            if (!inImport && !asTag && !asType && !asStatic && !inNamespace) {
                found.problems.push(`${at(node)}: the TextInput of React Native is used as a value`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
};

const scanApp = (): Found => {
    const found: Found = { secret: {}, plain: {}, problems: [] };
    sourceFiles(SRC).forEach((file) => scanSource(file, readFileSync(file, 'utf8'), found));
    return found;
};

// the same scan on a piece of source, to show that it catches what it must
const scanText = (text: string, file = 'screens/Some/NewView.tsx'): Found => {
    const found: Found = { secret: {}, plain: {}, problems: [] };
    scanSource(join(SRC, file), text, found);
    return found;
};

describe('secret fields: the system never offers to save, suggest or fill them', () => {
    it('has a guard that is the general one plus the content type that iOS obeys', () => {
        expect(secretNoAutofillProps).toEqual({ ...noAutofillProps, textContentType: 'oneTimeCode' });
        expectSecretGuard(secretNoAutofillProps);
        // the general guard, for fields that hold no secret, stays as it was
        expect(noAutofillProps.textContentType).toBe('none');
    });

    it('guards the passphrase field', () => {
        const props = nativeInput(<PasswordInput testID="passphrase-input" placeholder="Enter password" />);
        expect(props.secureTextEntry).toBe(true);
        expectSecretGuard(props);
    });

    it('guards a text field that can hide its text, also while the text shows', () => {
        expectSecretGuard(nativeInput(<TextInput testID="seed-input" secureTextEntry />));
        // "Show secret": not secure for the moment, still a secret
        expectSecretGuard(nativeInput(<TextInput testID="seed-input" secureTextEntry={false} />));
        // a prop of the caller cannot take the guard away
        const props = { secureTextEntry: true, textContentType: 'password', autoComplete: 'password' } as any;
        // eslint-disable-next-line react/jsx-props-no-spreading
        expectSecretGuard(nativeInput(<TextInput {...props} />));
    });

    it('keeps the general guard on a text field without a secret', () => {
        const props = nativeInput(<TextInput testID="label-input" placeholder="Account label" />);
        expect(props.textContentType).toBe('none');
        expect(props.autoComplete).toBe('off');
        expect(props.importantForAutofill).toBe('noExcludeDescendants');
    });

    // PinInput and SecurePinInput give no prop of a caller to the native field (the extra props here go nowhere);
    // that the guard is the last spread on that field is a check of the source scan below.
    it('guards the passcode fields', () => {
        const extra = { textContentType: 'password', autoComplete: 'password', importantForAutofill: 'yes' } as any;
        // eslint-disable-next-line react/jsx-props-no-spreading
        const pin = nativeInput(<PinInput {...extra} />);
        expect(pin.secureTextEntry).toBe(true);
        expectSecretGuard(pin);

        const securePin = nativeInput(
            <SecurePinInput
                virtualKeyboard={false}
                supportBiometric={false}
                length={6}
                clearOnFinish
                onInputFinish={() => {}}
                onBiometryPress={() => {}}
                // eslint-disable-next-line react/jsx-props-no-spreading
                {...extra}
            />,
        );
        expect(securePin.secureTextEntry).toBe(true);
        expectSecretGuard(securePin);
    });

    describe('source scan', () => {
        const found = scanApp();

        it('finds no text field with a missing, overridden or wrong guard', () => {
            expect(found.problems).toEqual([]);
        });

        // A new field makes this fail: add it to SECRET_FIELDS (a secret) or PLAIN_FIELDS (no secret) on purpose.
        it('finds exactly the secret fields of the list', () => {
            expect(found.secret).toEqual(SECRET_FIELDS);
        });

        it('finds exactly the fields without a secret of the list', () => {
            expect(found.plain).toEqual(PLAIN_FIELDS);
        });

        it('has the mnemonic word fields, which have no secureTextEntry, as secret fields', () => {
            const file = 'screens/Account/Add/Import/Steps/EnterMnemonic/EnterMnemonicStep.tsx';
            // eslint-disable-next-line no-template-curly-in-string
            expect(SECRET_FIELDS[file]).toContain('RNTextInput word-${i}-input');
            expect(found.secret[file]).toEqual(SECRET_FIELDS[file]);
        });

        const native = 'import { TextInput } from "react-native";\n';
        const guards = 'import { noAutofillProps, secretNoAutofillProps } from "@components/General";\n';
        const catches: [string, string, RegExp][] = [
            [
                'a new secure field without the guard',
                `${native}const a = <TextInput secureTextEntry />;`,
                /without the guard/,
            ],
            [
                'a field without secureTextEntry and without the guard',
                `${native}const a = <TextInput placeholder="Word 1" />;`,
                /without the guard/,
            ],
            [
                'a spread after the guard',
                `${native}${guards}const a = (p: any) => <TextInput {...secretNoAutofillProps} {...p} />;`,
                /without the guard as its last spread/,
            ],
            [
                'a guarded prop after the guard',
                `${native}${guards}const a = <TextInput {...secretNoAutofillProps} textContentType="password" />;`,
                /textContentType after the guard/,
            ],
            [
                'a secure field with the guard for plain fields',
                `${native}${guards}const a = <TextInput secureTextEntry {...noAutofillProps} />;`,
                /guard for plain fields/,
            ],
            [
                'another name for the TextInput of React Native',
                'import { TextInput as Field } from "react-native";\nconst a = <Field secureTextEntry />;',
                /without the guard/,
            ],
            [
                'the namespace of React Native',
                'import * as RN from "react-native";\nconst a = <RN.TextInput secureTextEntry />;',
                /without the guard/,
            ],
            ['require', 'const { TextInput } = require("react-native");', /require\('react-native'\)/],
            [
                'a wrapper made from the TextInput of React Native',
                `${native}import { Animated } from 'react-native';\nconst Field = Animated.createAnimatedComponent(TextInput);`,
                /used as a value/,
            ],
            [
                'a text field of another package',
                'import { MaskedTextInput } from "some-package";\nconst a = <MaskedTextInput secureTextEntry />;',
                /looks like a text field/,
            ],
            [
                'a TextInput that is not the one of the app',
                'import { TextInput } from "some-package";\nconst a = <TextInput secureTextEntry />;',
                /not a known field/,
            ],
            [
                'the General TextInput with a spread',
                'import { TextInput } from "@components/General";\nconst a = (p: any) => <TextInput {...p} />;',
                /with a spread/,
            ],
        ];
        it.each(catches)('catches %s', (_name, text, problem) => {
            const result = scanText(text);
            expect(result.problems.length).toBeGreaterThan(0);
            expect(result.problems.join('\n')).toMatch(problem);
        });

        it('lists a new field, so that the lists must change on purpose', () => {
            const app = 'import { TextInput, PasswordInput } from "@components/General";\n';
            const result = scanText(
                `${app}const a = <><TextInput testID="pk-input" secureTextEntry /><TextInput testID="note-input" />` +
                    '<PasswordInput testID="pass-input" /></>;',
            );
            expect(result.problems).toEqual([]);
            expect(result.secret).toEqual({
                'screens/Some/NewView.tsx': ['TextInput pk-input', 'PasswordInput pass-input'],
            });
            expect(result.plain).toEqual({ 'screens/Some/NewView.tsx': ['TextInput note-input'] });
        });
    });
});
