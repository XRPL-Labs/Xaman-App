const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { verifyTangemSdk, readZip } = require('../check-tangem-sdk');

const source = path.resolve(__dirname, '../..');
const appLayouts = 'android/app/src/main/res/layout';
const codeLayouts = ['pin_code_request_layout.xml', 'pin_code_change_layout.xml'];
const iosCodeField = 'vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/UI/Views/Common/FloatingTextField.swift';

const androidArchive = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/android/3.7.2/android-3.7.2.aar';

// A zip archive (files stored, not packed) from name -> content: to make an SDK archive with one more layout.
function zipOf(files) {
    const parts = [];
    const directory = [];
    let offset = 0;
    for (const [name, data] of Object.entries(files)) {
        const nameBytes = Buffer.from(name);
        const crc = typeof zlib.crc32 === 'function' ? zlib.crc32(data) : 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        parts.push(local, nameBytes, data);
        directory.push(central, nameBytes);
        offset += 30 + nameBytes.length + data.length;
    }
    const directoryBytes = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 8);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directoryBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, directoryBytes, end]);
}

// the SDK archive of a fixture with one more file (a newer SDK)
function addToArchive(root, name, content) {
    const file = path.join(root, androidArchive);
    const files = readZip(fs.readFileSync(file));
    files[name] = Buffer.from(content);
    fs.writeFileSync(file, zipOf(files));
}

// a new snapshot comes with a new manifest: make the manifest of a fixture match a changed file
function acceptInManifest(root, relative) {
    const manifestFile = path.join(root, 'vendor/tangem/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const entry = manifest.files.find((item) => item.path === relative);
    const data = fs.readFileSync(path.join(root, relative));
    entry.bytes = data.length;
    entry.sha256 = require('node:crypto').createHash('sha256').update(data).digest('hex');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
}

// change one of the app's code-entry layouts in a fixture
function editLayout(root, layout, change) {
    const file = path.join(root, appLayouts, layout);
    fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
}

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-tangem-recovery-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.cpSync(path.join(source, 'vendor/tangem'), path.join(root, 'vendor/tangem'), { recursive: true });
    for (const file of ['package.json', 'package-lock.json']) {
        fs.copyFileSync(path.join(source, file), path.join(root, file));
    }
    // the app's copies of the two code-entry layouts of the SDK
    fs.mkdirSync(path.join(root, appLayouts), { recursive: true });
    for (const layout of codeLayouts) {
        fs.copyFileSync(path.join(source, appLayouts, layout), path.join(root, appLayouts, layout));
    }
    return root;
}

test('committed SDK is usable without node_modules or a downloaded SDK', (t) => {
    const root = fixture(t);
    assert.ok(verifyTangemSdk(root).files > 250);
    assert.equal(fs.existsSync(path.join(root, 'node_modules')), false);
});

test('missing Android artifact fails before a build can fall back to a CDN', (t) => {
    const root = fixture(t);
    const relative = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/android/3.7.2/android-3.7.2.aar';
    fs.unlinkSync(path.join(root, relative));
    assert.throws(() => verifyTangemSdk(root), /android-3\.7\.2\.aar: missing/);
});

test('changed Android metadata is detected as well as binary changes', (t) => {
    const root = fixture(t);
    const relative = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/core/3.7.2/core-3.7.2.module';
    fs.appendFileSync(path.join(root, relative), '\n');
    assert.throws(() => verifyTangemSdk(root), /core-3\.7\.2\.module: checksum differs/);
});

test('deleted iOS source is detected before CocoaPods runs', (t) => {
    const root = fixture(t);
    const relative = 'vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/TangemSdk.swift';
    fs.unlinkSync(path.join(root, relative));
    assert.throws(() => verifyTangemSdk(root), /TangemSdk\.swift: missing/);
});

test('wrapper upgrade needs an explicit recovery snapshot review', (t) => {
    const root = fixture(t);
    const file = path.join(root, 'package.json');
    const json = JSON.parse(fs.readFileSync(file));
    json.dependencies['tangem-sdk-react-native'] = '2.3.2';
    fs.writeFileSync(file, JSON.stringify(json));
    assert.throws(() => verifyTangemSdk(root), /wrapper version changed/);
});

test('installed native version drift is rejected after npm ci', (t) => {
    const root = fixture(t);
    const wrapper = path.join(root, 'node_modules/tangem-sdk-react-native');
    fs.mkdirSync(path.join(wrapper, 'android'), { recursive: true });
    fs.writeFileSync(path.join(wrapper, 'package.json'), JSON.stringify({ version: '2.3.1' }));
    fs.writeFileSync(path.join(wrapper, 'android/gradle.properties'), 'RNTangemSdk_tangemSdkVersion=3.7.3\n');
    fs.writeFileSync(path.join(wrapper, 'RNTangemSdk.podspec'), 's.dependency \'TangemSdk\', "3.4.0"\n');
    assert.throws(() => verifyTangemSdk(root, { requireInstalled: true }), /native versions differ/);
});

test('native builds require the installed wrapper as well as the recovery snapshot', (t) => {
    const root = fixture(t);
    assert.throws(() => verifyTangemSdk(root, { requireInstalled: true }), /wrapper is missing/);
});

test('local Maven metadata retains cached API/runtime dependency visibility', () => {
    const read = (file) => JSON.parse(fs.readFileSync(path.join(source, file), 'utf8'));
    const original = read('vendor/tangem/provenance/android-cached-variants.json');
    for (const name of ['android', 'core']) {
        const module = read(`vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/${name}/3.7.2/${name}-3.7.2.module`);
        for (const config of ['debugCompileClasspath', 'debugRuntimeClasspath']) {
            const cached = original[config].find(entry => entry.module.split(':')[1] === name);
            const variant = module.variants.find(entry => entry.name === cached.variants[0].name);
            const dependencies = variant.dependencies.map(entry =>
                `${entry.group}:${entry.module}:${entry.version.requires}`);
            assert.deepEqual(dependencies, cached.dependencies.map(entry => entry.requested));
            const attributes = { ...variant.attributes };
            if (attributes['org.gradle.jvm.version']) {
                attributes['org.gradle.jvm.version'] = String(attributes['org.gradle.jvm.version']);
            }
            assert.deepEqual(attributes, cached.variants[0].attributes);
        }
    }
});

test('a future cleanup cannot replace native SDK files with symlinks', (t) => {
    const root = fixture(t);
    const file = path.join(root, 'vendor/tangem/ios/TangemSdk/LICENSE');
    const contents = fs.readFileSync(file);
    const target = path.join(root, 'license-copy');
    fs.writeFileSync(target, contents);
    fs.unlinkSync(file);
    fs.symlinkSync(target, file);
    assert.throws(() => verifyTangemSdk(root), /LICENSE: missing or unreadable/);
});

test('a file that is not in the manifest fails: the pod would compile an extra Swift file', (t) => {
    const root = fixture(t);
    const relative = 'vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/Injected.swift';
    fs.writeFileSync(path.join(root, relative), '// not from the snapshot\n');
    assert.throws(() => verifyTangemSdk(root), /Injected\.swift: not in the manifest/);
});

test('another SDK version beside the pinned one fails', (t) => {
    const root = fixture(t);
    const dir = 'vendor/tangem/android/maven/com/github/tangem/tangem-sdk-android/core/3.7.3';
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'core-3.7.3.jar'), 'x');
    assert.throws(() => verifyTangemSdk(root), /core-3\.7\.3\.jar: not in the manifest/);
});

test('a folder of the snapshot cannot be replaced with a symlink to a copy', (t) => {
    const root = fixture(t);
    const real = path.join(root, 'vendor/tangem/ios');
    const moved = path.join(root, 'moved-ios');
    fs.renameSync(real, moved);
    fs.symlinkSync(moved, real);
    assert.throws(() => verifyTangemSdk(root), /vendor\/tangem\/ios: not a regular file or directory/);
});

test('the snapshot folder itself cannot be a symlink', (t) => {
    const root = fixture(t);
    const real = path.join(root, 'vendor/tangem');
    const moved = path.join(root, 'moved-tangem');
    fs.renameSync(real, moved);
    fs.symlinkSync(moved, real);
    assert.throws(() => verifyTangemSdk(root), /vendor\/tangem is not a real directory/);
});

test('a manifest without the Android archive does not pass', (t) => {
    const root = fixture(t);
    const file = path.join(root, 'vendor/tangem/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.files = manifest.files.filter((entry) => !entry.path.endsWith('android-3.7.2.aar'));
    fs.writeFileSync(file, JSON.stringify(manifest));
    assert.throws(() => verifyTangemSdk(root), /android-3\.7\.2\.aar is not listed/);
});

test('post-install and both native build paths enforce recovery integrity', () => {
    const text = (file) => fs.readFileSync(path.join(source, file), 'utf8');
    assert.match(text('scripts/post-install.sh'), /scripts\/check-native-deps\.sh --patches-only/);
    assert.match(text('scripts/check-native-deps.sh'), /node scripts\/check-tangem-sdk\.js --require-installed/);
    assert.match(text('android/build.gradle'), /apply from: "tangem-recovery\.gradle"/);
    assert.match(text('android/tangem-recovery.gradle'), /exclusiveContent/);
    assert.match(text('android/tangem-recovery.gradle'), /check-tangem-sdk\.js/);
    assert.match(text('ios/Podfile'), /check-tangem-sdk\.js/);
    assert.match(text('ios/Podfile'), /pod 'TangemSdk', :path => '\.\.\/vendor\/tangem\/ios\/TangemSdk'/);
    assert.match(text('.gitattributes'), /vendor\/tangem\/\*\* -text -filter/);
});

// No autofill on the screens for the code of a card ==========================================================
test('the code-entry layouts of the app are the layouts of the SDK plus the autofill attribute', (t) => {
    const root = fixture(t);
    assert.ok(verifyTangemSdk(root).files > 250);
});

test('a code-entry layout of the app that loses an id fails: the SDK looks every id up', (t) => {
    const root = fixture(t);
    editLayout(root, 'pin_code_request_layout.xml', (xml) => {
        assert.ok(xml.includes('android:id="@+id/etPinCode"'));
        return xml.replace('android:id="@+id/etPinCode"', 'android:id="@+id/etCode"');
    });
    assert.throws(() => verifyTangemSdk(root), /pin_code_request_layout\.xml: differs from the layout of the SDK archive \(ids not in the copy: etPinCode\)/);
});

test('a code-entry layout of the app with another view type fails', (t) => {
    const root = fixture(t);
    editLayout(root, 'pin_code_change_layout.xml', (xml) => {
        assert.ok(xml.includes('com.google.android.material.textfield.TextInputEditText'));
        return xml.replace('com.google.android.material.textfield.TextInputEditText', 'EditText');
    });
    assert.throws(() => verifyTangemSdk(root), /pin_code_change_layout\.xml: differs from the layout of the SDK archive \(the views differ\)/);
});

test('a code-entry layout of the app that loses the autofill attribute fails', (t) => {
    const root = fixture(t);
    editLayout(root, 'pin_code_request_layout.xml', (xml) =>
        xml.replace('    android:importantForAutofill="noExcludeDescendants"\n', ''));
    assert.throws(() => verifyTangemSdk(root), /pin_code_request_layout\.xml: the root must have android:importantForAutofill/);
});

test('the autofill attribute on another element than the root fails', (t) => {
    const root = fixture(t);
    editLayout(root, 'pin_code_request_layout.xml', (xml) => {
        const moved = xml.replace('    android:importantForAutofill="noExcludeDescendants"\n', '');
        return moved.replace('        android:id="@+id/flLayout"\n', '        android:id="@+id/flLayout"\n    android:importantForAutofill="noExcludeDescendants"\n');
    });
    assert.throws(() => verifyTangemSdk(root), /the root must have android:importantForAutofill/);
});

test('a missing code-entry layout of the app fails: the SDK layout would be open to autofill again', (t) => {
    const root = fixture(t);
    fs.unlinkSync(path.join(root, appLayouts, 'pin_code_change_layout.xml'));
    assert.throws(() => verifyTangemSdk(root), /pin_code_change_layout\.xml: missing/);
});

test('the iOS code field without the content type fails, also with a manifest that matches', (t) => {
    const root = fixture(t);
    const file = path.join(root, iosCodeField);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\.textContentType\(\.oneTimeCode\)/);
    const changed = text.replace(/^\s*\.textContentType\(\.oneTimeCode\)\n/m, '');
    assert.notEqual(changed, text);
    fs.writeFileSync(file, changed);
    // a new snapshot comes with a new manifest: the hash check alone would pass
    const manifestFile = path.join(root, 'vendor/tangem/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const entry = manifest.files.find((item) => item.path === iosCodeField);
    entry.bytes = Buffer.byteLength(changed);
    entry.sha256 = require('node:crypto').createHash('sha256').update(changed).digest('hex');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift: the code field has no \.textContentType\(\.oneTimeCode\)/);
});

test('the Tangem workflow runs when a code-entry layout of the app changes', () => {
    const workflow = fs.readFileSync(path.join(source, '.github/workflows/tangem-sdk-recovery.yml'), 'utf8');
    for (const layout of codeLayouts) {
        assert.ok(workflow.includes(`'${appLayouts}/${layout}'`), layout);
    }
});

test('the test archive writer and the reader of the check agree', () => {
    const files = readZip(fs.readFileSync(path.join(source, androidArchive)));
    const again = readZip(zipOf(files));
    assert.deepEqual(Object.keys(again).sort(), Object.keys(files).sort());
    assert.ok(again['res/layout/pin_code_request_layout.xml'].equals(files['res/layout/pin_code_request_layout.xml']));
});

test('an SDK archive with another layout that has a text field fails: the app has no closed copy of it', (t) => {
    const root = fixture(t);
    addToArchive(root, 'res/layout/new_code_layout.xml', '<LinearLayout><EditText android:id="@+id/etNew" /></LinearLayout>');
    acceptInManifest(root, androidArchive);
    assert.throws(() => verifyTangemSdk(root), /res\/layout\/new_code_layout\.xml has a text field and the app has no copy/);
});

test('an SDK archive with a variant of a code-entry layout in another folder fails', (t) => {
    const root = fixture(t);
    const layout = readZip(fs.readFileSync(path.join(root, androidArchive)))['res/layout/pin_code_request_layout.xml'];
    addToArchive(root, 'res/layout-land/pin_code_request_layout.xml', layout);
    acceptInManifest(root, androidArchive);
    assert.throws(() => verifyTangemSdk(root), /res\/layout-land\/pin_code_request_layout\.xml is a variant of a code-entry layout/);
});

test('an SDK archive with one more layout without a text field passes', (t) => {
    const root = fixture(t);
    addToArchive(root, 'res/layout/new_info_layout.xml', '<LinearLayout><TextView /></LinearLayout>');
    acceptInManifest(root, androidArchive);
    assert.ok(verifyTangemSdk(root).files > 250);
});

test('the iOS code field with the content type only in a comment fails', (t) => {
    const root = fixture(t);
    const file = path.join(root, iosCodeField);
    const text = fs.readFileSync(file, 'utf8');
    const changed = text.replace(/^(\s*)\.textContentType\(\.oneTimeCode\)\n/m, '$1// .textContentType(.oneTimeCode)\n');
    assert.notEqual(changed, text);
    fs.writeFileSync(file, changed);
    acceptInManifest(root, iosCodeField);
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift: the code field has no \.textContentType\(\.oneTimeCode\)/);
});

test('the content type on another view of the file than the field fails', (t) => {
    const root = fixture(t);
    const file = path.join(root, iosCodeField);
    const text = fs.readFileSync(file, 'utf8');
    const moved = text
        .replace(/^\s*\.textContentType\(\.oneTimeCode\)\n/m, '')
        .replace('Button(action: toggleSecured) {', 'Text("x")\n                    .textContentType(.oneTimeCode)\n                Button(action: toggleSecured) {');
    assert.match(moved, /\.textContentType\(\.oneTimeCode\)/);
    fs.writeFileSync(file, moved);
    acceptInManifest(root, iosCodeField);
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift: the code field has no \.textContentType\(\.oneTimeCode\)/);
});

test('a snapshot without the iOS code field file fails, also when its manifest does not list the file', (t) => {
    const root = fixture(t);
    fs.unlinkSync(path.join(root, iosCodeField));
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift: missing/);

    const manifestFile = path.join(root, 'vendor/tangem/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.files = manifest.files.filter((item) => item.path !== iosCodeField);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift is not listed/);
});

test('the iOS code field with the content type inside a block comment fails', (t) => {
    const root = fixture(t);
    const file = path.join(root, iosCodeField);
    const text = fs.readFileSync(file, 'utf8');
    const changed = text.replace(/^(\s*)\.textContentType\(\.oneTimeCode\)\n/m, '$1/*\n$1.textContentType(.oneTimeCode)\n$1*/\n');
    assert.notEqual(changed, text);
    // the modifier line is still there, on its own line, as the first rule looked for it
    assert.match(changed, /^\s*\.textContentType\(\.oneTimeCode\)\s*$/m);
    fs.writeFileSync(file, changed);
    acceptInManifest(root, iosCodeField);
    assert.throws(() => verifyTangemSdk(root), /FloatingTextField\.swift: the code field has no \.textContentType\(\.oneTimeCode\)/);
});

test('a text field in another file of the iOS SDK fails: it has no autofill guard', (t) => {
    const root = fixture(t);
    const relative = 'vendor/tangem/ios/TangemSdk/TangemSdk/TangemSdk/UI/Views/UserCodes/EnterUserCodeView.swift';
    const file = path.join(root, relative);
    const text = fs.readFileSync(file, 'utf8');
    // the real file passes: it uses the guarded component (FloatingTextField), and names a field only there
    assert.ok(verifyTangemSdk(root).files > 250);
    fs.writeFileSync(file, `${text}\nstruct OtherCodeView: View {\n    @State var code = ""\n    var body: some View { SecureField("", text: $code) }\n}\n`);
    acceptInManifest(root, relative);
    assert.throws(() => verifyTangemSdk(root), /EnterUserCodeView\.swift: a text field outside FloatingTextField\.swift \/ FocusableTextField\.swift/);

    // a UIKit field counts too; a text field named only in a comment does not
    fs.writeFileSync(file, `${text}\nlet field = UITextField()\n`);
    acceptInManifest(root, relative);
    assert.throws(() => verifyTangemSdk(root), /EnterUserCodeView\.swift: a text field outside/);
    fs.writeFileSync(file, `${text}\n// a SecureField( would need the guard\n/* TextField("", text: x) */\n`);
    acceptInManifest(root, relative);
    assert.ok(verifyTangemSdk(root).files > 250);
});

test('an SDK archive that cannot be read fails: the layouts of the app are not checked without it', (t) => {
    const root = fixture(t);
    fs.writeFileSync(path.join(root, androidArchive), 'this is not a zip archive');
    acceptInManifest(root, androidArchive);
    assert.throws(() => verifyTangemSdk(root), /android-3\.7\.2\.aar: cannot be read as an archive/);
});
