/* eslint-disable max-len */
/**
 * The list behind Settings > Open Source Licenses (issue 645): scripts/oss-licenses.js and its parts.
 *
 * 1. The parts, on small made-up inputs: reading licence texts, zip files, npm packages, pods, Android modules,
 *    and the data file format.
 * 2. The check, on a small made-up project: it passes after `generate`, and it fails when a dependency comes in
 *    without an entry, when a package has no licence text, when the data file is changed by hand, when a licence
 *    text of a package changes, and when the hand-kept file names something that is gone.
 * 3. The check on this repository: the committed list is what the generator gives. This is the test that stops a
 *    new dependency without its notice.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const text = require('../oss-licenses/text');
const collect = require('../oss-licenses/collect');
const { openZip } = require('../oss-licenses/zip');
const { buildData, serialize, textOf, chunksOf } = require('../oss-licenses/build');

const root = path.join(__dirname, '..', '..');
const cli = path.join(root, 'scripts', 'oss-licenses.js');
const generator = require('../oss-licenses');

// the real text of the Apache License 2.0 (with its section 4 and its appendix)
const REAL_APACHE = text.normalizeText(
    fs.readFileSync(path.join(root, 'scripts', 'oss-licenses', 'texts', 'Apache-2.0.txt'), 'utf8'),
);

const MIT = (holder) =>
    [
        'MIT License',
        '',
        `Copyright (c) 2020 ${holder}`,
        '',
        'Permission is hereby granted, free of charge, to any person obtaining a copy',
        'of this software and associated documentation files (the "Software"), to deal',
        'in the Software without restriction.',
        '',
        'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.',
        '',
    ].join('\n');
const APACHE = [
    '                                 Apache License',
    '                           Version 2.0, January 2004',
    '                        http://www.apache.org/licenses/',
    '',
    '   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
    '',
    '   Copyright [yyyy] [name of copyright owner]',
    '',
].join('\n');
const BSD3 = [
    'Copyright 2011 The Example Authors. All rights reserved.',
    '',
    'Redistribution and use in source and binary forms, with or without',
    'modification, are permitted provided that the following conditions are met:',
    '',
    '  * Neither the name of Example nor the names of its contributors may be used',
    '    to endorse or promote products derived from this software.',
    '',
].join('\n');

/* helpers ==================================================================== */

const temporary = [];
const makeDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-oss-test-'));
    temporary.push(dir);
    return dir;
};
afterAll(() => {
    temporary.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

/** Writes { 'a/b.txt': 'content' } under dir. */
const write = (dir, files) => {
    Object.keys(files).forEach((name) => {
        const full = path.join(dir, name);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(
            full,
            typeof files[name] === 'string' || Buffer.isBuffer(files[name])
                ? files[name]
                : JSON.stringify(files[name], null, 2),
        );
    });
};

/** A zip file in memory: { name: content }. Names in `deflate` are compressed, the others are stored. */
const makeZip = (entries, deflate = []) => {
    const locals = [];
    const centrals = [];
    let offset = 0;
    Object.keys(entries).forEach((name) => {
        const raw = Buffer.from(entries[name]);
        const packed = deflate.includes(name) ? zlib.deflateRawSync(raw) : raw;
        const method = deflate.includes(name) ? 8 : 0;
        const nameBytes = Buffer.from(name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(method, 10);
        central.writeUInt32LE(packed.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, packed);
        centrals.push(central, nameBytes);
        offset += 30 + nameBytes.length + packed.length;
    });
    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(entries).length, 8);
    end.writeUInt16LE(Object.keys(entries).length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
};

const run = (args, cwd = root) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

/* 1. the parts ==================================================================== */

describe('licence texts', () => {
    it('gives every text one form', () => {
        expect(text.normalizeText('﻿\r\n\r\nA  \r\nB\t\r\n\r\n')).toBe('A\nB');
    });

    it('names a licence by its fixed sentences', () => {
        expect(text.detectLicences(MIT('A'))).toEqual(['MIT']);
        expect(text.detectLicences(APACHE)).toEqual(['Apache-2.0']);
        expect(text.detectLicences(BSD3)).toEqual(['BSD-3-Clause']);
        expect(text.detectLicences(BSD3.replace(/\n {2}\* Neither[\s\S]*$/, '\n'))).toEqual(['BSD-2-Clause']);
        expect(
            text.detectLicences(
                'Permission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above',
            ),
        ).toEqual(['ISC']);
        // the Unicode licence starts like the MIT licence and is not the MIT licence
        expect(
            text.detectLicences(
                'Permission is hereby granted, free of charge, to any person obtaining\na copy of the Unicode data files',
            ),
        ).toEqual(['Unicode-DFS-2016']);
        expect(text.detectLicences('some words')).toEqual([]);
        // a notice that names a licence does not hold the licence text
        const header =
            'Copyright 2012 The Dagger Authors\n\nLicensed under the Apache License, Version 2.0 (the "License");';
        expect(text.detectLicences(header)).toEqual([]);
        expect(text.referencedLicences(header)).toEqual(['Apache-2.0']);
        expect(text.chooseLicence(null, [header]).licence).toBe('Apache-2.0');
        const psl = 'This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.';
        expect(text.detectLicences(psl)).toEqual([]);
        expect(text.chooseLicence('The Apache Software License, Version 2.0', [APACHE, psl])).toEqual({
            licence: 'Apache-2.0',
            mismatch: null,
        });
    });

    it('shows the licence of the text when the declared name is another known licence', () => {
        expect(text.chooseLicence('ISC', [APACHE])).toEqual({ licence: 'Apache-2.0', mismatch: 'ISC' });
        expect(text.chooseLicence('MIT', [MIT('A')])).toEqual({ licence: 'MIT', mismatch: null });
        expect(text.chooseLicence('apache-2.0', [APACHE])).toEqual({ licence: 'Apache-2.0', mismatch: null });
        expect(text.chooseLicence('The Apache Software License, Version 2.0', [APACHE]).licence).toBe('Apache-2.0');
        // a name that is not a licence id gives way to the text, and that is not a mismatch
        expect(text.chooseLicence('Google', [BSD3])).toEqual({ licence: 'BSD-3-Clause', mismatch: null });
        expect(text.chooseLicence('BSD', [BSD3])).toEqual({ licence: 'BSD-3-Clause', mismatch: null });
        // a name with more than one licence stays
        expect(text.chooseLicence('(MIT AND BSD-3-Clause)', [MIT('A')]).licence).toBe('MIT AND BSD-3-Clause');
        expect(text.chooseLicence('CC0-1.0 OR Apache-2.0', [APACHE]).licence).toBe('CC0-1.0 OR Apache-2.0');
        // no name: the text names it, and a text that is not a known licence gives nothing
        // more than one licence text and no name: no id is right
        expect(text.chooseLicence(null, [MIT('A'), BSD3]).licence).toBe(null);
        expect(text.chooseLicence(null, [MIT('A')]).licence).toBe('MIT');
        expect(text.chooseLicence(null, ['words']).licence).toBe(null);
    });

    it('finds the copyright lines and not the lines of a form to fill in', () => {
        expect(text.extractCopyright(MIT('Jane Doe'))).toEqual(['Copyright (c) 2020 Jane Doe']);
        expect(text.extractCopyright(APACHE)).toEqual([]);
        expect(
            text.extractCopyright(
                '// Copyright 2015 The Chromium Authors. All rights reserved.\n//  (c) 2011 Someone Else\n',
            ),
        ).toEqual(['Copyright 2015 The Chromium Authors. All rights reserved.', '(c) 2011 Someone Else']);
        expect(
            text.extractCopyright('subject to the copyright notice above\nCopyright (c) <year> <copyright holders>'),
        ).toEqual([]);
    });

    it('a list item or a heading of a licence text is not a copyright line (the real Apache-2.0 text has none)', () => {
        // section 4 of the licence has the items (a) (b) (c) (d): "(c) You must retain, in the Source form…"
        expect(REAL_APACHE).toContain('(c) You must retain, in the Source form');
        expect(text.extractCopyright(REAL_APACHE)).toEqual([]);
        expect(
            text.extractCopyright(
                [
                    '(c) The licenses granted in Sections 2.1(a) and 2.1(b) above are effective',
                    'Copyright (C)',
                    'COPYRIGHT AND PERMISSION NOTICE',
                    'copyright years updated, but no other changes have been made to the APSL 2.0.',
                ].join('\n'),
            ),
        ).toEqual([]);
        // the line of the Free Software Foundation at the head of the GPL is about the licence document
        expect(
            text.extractCopyright(
                [
                    '                    GNU GENERAL PUBLIC LICENSE',
                    '                       Version 2, June 1991',
                    '',
                    ' Copyright (C) 1989, 1991 Free Software Foundation, Inc.,',
                    ' 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA',
                    ' Everyone is permitted to copy and distribute verbatim copies',
                    ' of this license document, but changing it is not allowed.',
                ].join('\n'),
            ),
        ).toEqual([]);
        // a holder in marks is a holder; a line of a disclaimer in capitals is not
        expect(text.extractCopyright('Copyright © `<2023>` `Michael Mclaughlin`')).toEqual([
            'Copyright © `<2023>` `Michael Mclaughlin`',
        ]);
        expect(
            text.extractCopyright(
                'COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE\nCopyright, patents and marks of others',
            ),
        ).toEqual([]);
        ['UFL-1.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense'].forEach((name) => {
            const fixed = fs.readFileSync(path.join(root, 'scripts', 'oss-licenses', 'texts', `${name}.txt`), 'utf8');
            expect([name, text.extractCopyright(fixed)]).toEqual([name, []]);
        });
        // real holders stay, with and without a year
        expect(
            text.extractCopyright(
                [
                    'Copyright © 1991-2020 Unicode, Inc. All rights reserved.',
                    '(c) 2011 Someone Else',
                    'Copyright Fedor Indutny, 2014.',
                    'Copyright (c) Meta Platforms, Inc. and affiliates.',
                    'Portions Copyright (c) 2015 A Company',
                ].join('\n'),
            ),
        ).toHaveLength(5);
    });

    it('gives a text without a declared name an id only when it is one plain licence text', () => {
        expect(text.plainLicenceOf([MIT('A')])).toBe('MIT');
        expect(text.plainLicenceOf([REAL_APACHE])).toBe('Apache-2.0');
        // a short notice that names the licence, with the licence text
        const header = 'Copyright 2012 The Dagger Authors\n\nLicensed under the Apache License, Version 2.0';
        expect(text.plainLicenceOf([header, REAL_APACHE])).toBe('Apache-2.0');
        // a notice file with more licences in it, also when only one of them has a signature here
        expect(text.plainLicenceOf([MIT('A'), BSD3])).toBe(null);
        expect(text.plainLicenceOf([`UNICODE LICENSE V3\n\n${MIT('Unicode')}`])).toBe(null);
        expect(text.plainLicenceOf([`${REAL_APACHE}\n\nGNU GENERAL PUBLIC LICENSE\nVersion 2`])).toBe(null);
        expect(text.plainLicenceOf([`${'A line of another notice.\n'.repeat(400)}${REAL_APACHE}`])).toBe(null);
        expect(text.plainLicenceOf([MIT('A'), 'Terms of a kit'])).toBe(null);
        expect(text.plainLicenceOf(['only words'])).toBe(null);
    });

    it('takes the version of the CDDL from the text', () => {
        const name = 'CDDL + GPLv2 with classpath exception';
        const v10 = 'COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.0\n\n1. Definitions.';
        const v11 = 'COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.1\n\n1. Definitions.';
        expect(text.chooseLicence(name, [v10]).licence).toBe('CDDL-1.0 OR GPL-2.0-only WITH Classpath-exception-2.0');
        expect(text.chooseLicence(name, [v11]).licence).toBe('CDDL-1.1 OR GPL-2.0-only WITH Classpath-exception-2.0');
    });

    it('knows the names of licence files', () => {
        expect(
            [
                'LICENSE',
                'LICENCE.md',
                'license.txt',
                'COPYING',
                'NOTICE',
                'LICENSE-MIT',
                'UNLICENSE',
                'THIRD-PARTY-NOTICES.txt',
            ].map(text.isLicenceFileName),
        ).toEqual(Array(8).fill(true));
        expect(
            ['README.md', 'index.js', 'license.js', 'licenses.json', 'LicenseHelper.class'].map(text.isLicenceFileName),
        ).toEqual(Array(5).fill(false));
    });
});

describe('zip files', () => {
    it('reads stored and compressed entries', () => {
        const zip = openZip(makeZip({ 'a.txt': 'stored', 'META-INF/LICENSE': 'x'.repeat(5000) }, ['META-INF/LICENSE']));
        expect(zip.names).toEqual(['a.txt', 'META-INF/LICENSE']);
        expect(zip.read('a.txt').toString()).toBe('stored');
        expect(zip.read('META-INF/LICENSE').toString()).toBe('x'.repeat(5000));
        expect(() => openZip(Buffer.from('not a zip file, only some words that are long enough'))).toThrow(
            'not a zip file',
        );
    });
});

describe('npm packages', () => {
    it('finds the package of a file in the bundle', () => {
        expect(collect.packagePathOf('/Users/x/app/node_modules/a/node_modules/@s/b/lib/i.js')).toBe(
            'node_modules/a/node_modules/@s/b',
        );
        expect(collect.packagePathOf('node_modules/react/index.js')).toBe('node_modules/react');
        expect(collect.packagePathOf('src/app.tsx')).toBe(null);
        expect(
            collect.packagesOfSourceMap({
                sources: ['src/a.ts', 'node_modules/b/x.js', 'node_modules/b/y.js', '/r/node_modules/@c/d/z.js'],
            }),
        ).toEqual(['node_modules/@c/d', 'node_modules/b']);
    });

    const project = () => {
        const dir = makeDir();
        write(dir, {
            'node_modules/with-file/package.json': { name: 'with-file', version: '1.0.0', license: 'MIT' },
            'node_modules/with-file/LICENSE': MIT('With File'),
            'node_modules/with-file/NOTICE.txt': 'A notice of with-file',
            'node_modules/in-readme/package.json': { name: 'in-readme', version: '2.0.0', license: 'MIT' },
            'node_modules/in-readme/README.md': `# in-readme\n\nWords.\n\n## License\n\n${MIT('In Readme')}\n## Other\n\nNot this.\n`,
            'node_modules/readme-link/package.json': { name: 'readme-link', version: '1.0.0', license: 'MIT' },
            'node_modules/readme-link/README.md': '# x\n\n## License\n\nMIT, see the repository.\n',
            'node_modules/fixed/package.json': { name: 'fixed', version: '3.0.0', license: 'Apache-2.0' },
            'node_modules/nothing/package.json': { name: 'nothing', version: '4.0.0' },
            'node_modules/by-hand/package.json': { name: 'by-hand', version: '5.0.0', license: 'MIT' },
            'node_modules/from-other/package.json': { name: 'from-other', version: '6.0.0', license: 'MIT' },
            'scripts/oss-licenses/texts/Apache-2.0.txt': APACHE,
            'scripts/oss-licenses/texts/upstream/by-hand.txt': MIT('By Hand'),
        });
        return dir;
    };
    const manual = {
        npm: {
            'by-hand': { texts: ['scripts/oss-licenses/texts/upstream/by-hand.txt'], reason: 'no file in the package' },
            'from-*': { textFrom: 'npm:with-file', reason: 'same repository' },
        },
    };

    it('takes the licence and notice files of the package', () => {
        const problems = [];
        const record = collect.describeNpmPackage(project(), 'node_modules/with-file', manual, problems);
        expect(record).toMatchObject({
            id: 'npm:with-file',
            name: 'with-file',
            version: '1.0.0',
            declared: 'MIT',
            byHand: null,
        });
        expect(record.texts.map((entry) => entry.from)).toEqual([
            'node_modules/with-file/LICENSE',
            'node_modules/with-file/NOTICE.txt',
        ]);
        expect(problems).toEqual([]);
    });

    it('takes the licence part of the README when it holds a licence text, and only then', () => {
        const problems = [];
        const dir = project();
        const record = collect.describeNpmPackage(dir, 'node_modules/in-readme', manual, problems);
        expect(record.texts).toHaveLength(1);
        expect(record.texts[0].text).toContain('Copyright (c) 2020 In Readme');
        expect(record.texts[0].text).not.toContain('Not this');
        expect(problems).toEqual([]);

        collect.describeNpmPackage(dir, 'node_modules/readme-link', manual, problems);
        expect(problems).toHaveLength(1);
        expect(problems[0].message).toContain('readme-link@1.0.0');
    });

    it('takes the fixed text of a licence that has one, a text that manual.json names, or the text of another package', () => {
        const problems = [];
        const dir = project();
        expect(collect.describeNpmPackage(dir, 'node_modules/fixed', manual, problems).texts[0].from).toBe(
            'scripts/oss-licenses/texts/Apache-2.0.txt',
        );
        const byHand = collect.describeNpmPackage(dir, 'node_modules/by-hand', manual, problems);
        expect(byHand.byHand).toBe('no file in the package');
        expect(byHand.texts[0].text).toContain('By Hand');
        const other = collect.describeNpmPackage(dir, 'node_modules/from-other', manual, problems);
        expect(other.texts.map((entry) => entry.from)).toEqual([
            'node_modules/with-file/LICENSE',
            'node_modules/with-file/NOTICE.txt',
        ]);
        expect(problems).toEqual([]);
    });

    it('a notice is not the licence text: the fixed text of the declared licence goes with it', () => {
        const dir = project();
        // as the Firebase packages have it: a LICENSE file with the short Apache header and no licence text
        const header =
            'Copyright (c) 2016-present A Company\n\nLicensed under the Apache License, Version 2.0 (the "License");';
        write(dir, {
            'node_modules/header-only/package.json': { name: 'header-only', version: '1.0.0', license: 'Apache-2.0' },
            'node_modules/header-only/LICENSE': header,
            'node_modules/whole/package.json': { name: 'whole', version: '1.0.0', license: 'Apache-2.0' },
            'node_modules/whole/LICENSE': APACHE,
            'node_modules/whole/NOTICE': 'A notice of whole',
            'node_modules/mit-notice/package.json': { name: 'mit-notice', version: '1.0.0', license: 'MIT' },
            'node_modules/mit-notice/NOTICE': 'A notice and no licence text',
        });
        const problems = [];
        const record = collect.describeNpmPackage(dir, 'node_modules/header-only', manual, problems);
        expect(record.texts.map((entry) => entry.from)).toEqual([
            'scripts/oss-licenses/texts/Apache-2.0.txt',
            'node_modules/header-only/LICENSE',
        ]);
        expect(
            text.chooseLicence(
                record.declared,
                record.texts.map((entry) => entry.text),
            ).licence,
        ).toBe('Apache-2.0');
        // the package that has the text is not given a second one
        const whole = collect.describeNpmPackage(dir, 'node_modules/whole', manual, problems);
        expect(whole.texts.map((entry) => entry.from)).toEqual([
            'node_modules/whole/LICENSE',
            'node_modules/whole/NOTICE',
        ]);
        expect(problems).toEqual([]);
    });

    it('a package without a licence text is a problem, never a guess', () => {
        const problems = [];
        const record = collect.describeNpmPackage(project(), 'node_modules/nothing', manual, problems);
        expect(record.texts).toEqual([]);
        expect(problems).toHaveLength(1);
        expect(problems[0].message).toContain('nothing@4.0.0 (node_modules/nothing) has no licence file');
    });
});

describe('iOS pods', () => {
    const LOCK = [
        'PODS:',
        '  - boost (1.83.0)',
        '  - Closed (1.0.0)',
        '  - Firebase/CoreOnly (10.29.0):',
        '    - FirebaseCore (= 10.29.0)',
        '  - FirebaseCore (10.29.0)',
        '  - Local (0.1.0):',
        '    - boost',
        '  - Vendored (3.4.0)',
        '',
        'DEPENDENCIES:',
        '  - boost (from `../node_modules/rn/third-party-podspecs/boost.podspec`)',
        '',
        'EXTERNAL SOURCES:',
        '  boost:',
        '    :podspec: "../node_modules/rn/third-party-podspecs/boost.podspec"',
        '  Local:',
        '    :path: "../node_modules/local-package/ios"',
        '  Vendored:',
        '    :path: "../vendor/sdk"',
        '',
        'SPEC CHECKSUMS:',
        '  boost: d3f49c53809116a5d38da093a8aa78bf551aed09',
        '  Closed: 1111111111111111111111111111111111111111',
        '  Firebase: 0000000000000000000000000000000000000000',
        '  FirebaseCore: 2222222222222222222222222222222222222222',
        '  Local: 3333333333333333333333333333333333333333',
        '  Vendored: 4444444444444444444444444444444444444444',
        '',
        'PODFILE CHECKSUM: abc',
        '',
        'COCOAPODS: 1.15.2',
        '',
    ].join('\n');

    it('reads the lock file', () => {
        const lock = collect.parsePodfileLock(LOCK);
        expect(lock.names).toEqual(['boost', 'Closed', 'Firebase', 'FirebaseCore', 'Local', 'Vendored']);
        expect(lock.pods).toEqual({
            boost: '1.83.0',
            Closed: '1.0.0',
            Firebase: '10.29.0',
            FirebaseCore: '10.29.0',
            Local: '0.1.0',
            Vendored: '3.4.0',
        });
        expect(lock.external.Local).toEqual({ path: '../node_modules/local-package/ios' });
        expect(lock.external.boost.podspec).toContain('boost.podspec');
    });

    it('reads the acknowledgements file of CocoaPods', () => {
        const plist = [
            '<dict><key>FooterText</key><string>Text of A &amp; B &lt;x&gt;</string><key>License</key><string>MIT</string><key>Title</key><string>A</string></dict>',
            '<dict><key>FooterText</key><string>no licence key</string><key>Title</key><string>B</string></dict>',
        ].join('');
        expect(collect.parseAcknowledgements(plist)).toEqual({ A: { licence: 'MIT', text: 'Text of A & B <x>' } });
    });

    it('takes the text from the pod, its local folder, its npm package or the acknowledgements, and skips what manual.json keeps out of the list', () => {
        const dir = makeDir();
        write(dir, {
            'ios/Podfile.lock': LOCK,
            'ios/Pods/boost/LICENSE_1_0.txt': 'Boost Software License - Version 1.0 - August 17th, 2003',
            'ios/Pods/Local Podspecs/boost.podspec.json': { name: 'boost', license: 'Boost Software License' },
            'ios/Pods/Local Podspecs/Local.podspec.json': { name: 'Local', license: { type: 'MIT' } },
            'ios/Pods/Target Support Files/Pods-Xaman/Pods-Xaman-acknowledgements.plist':
                '<dict><key>FooterText</key><string>Apache text of Firebase</string><key>License</key><string>Apache-2.0</string><key>Title</key><string>Firebase</string></dict>',
            'node_modules/local-package/package.json': { name: 'local-package', version: '0.1.0', license: 'MIT' },
            'node_modules/local-package/LICENSE': MIT('Local Package'),
            'node_modules/local-package/ios/Local.m': '',
            'vendor/sdk/LICENSE': MIT('Vendored SDK'),
        });
        const problems = [];
        const manual = { notListed: [{ match: 'pod:Closed', reason: 'not open source: used under its own terms' }] };
        const records = collect.collectPods(dir, manual, problems);
        const byName = Object.fromEntries(records.map((record) => [record.name, record]));

        expect(byName.boost.texts[0].from).toBe('ios/Pods/boost/LICENSE_1_0.txt');
        expect(byName.boost.declared).toBe('Boost Software License');
        expect(byName.Local.texts[0].from).toBe('node_modules/local-package/LICENSE');
        expect(byName.Vendored.texts[0].from).toBe('vendor/sdk/LICENSE');
        expect(byName.Firebase.texts[0].text).toBe('Apache text of Firebase');
        expect(byName.Closed).toMatchObject({
            notListed: 'not open source: used under its own terms',
            version: '1.0.0',
        });
        expect(records.every((record) => record.platform === 'ios')).toBe(true);
        // FirebaseCore has no text at any place
        expect(problems.map((problem) => problem.id)).toEqual(['pod:FirebaseCore']);
    });

    it('a pod with only a notice gets the fixed text of its declared licence', () => {
        const dir = makeDir();
        const lock =
            'PODS:\n  - HeaderOnly (2.0.0)\n\nSPEC CHECKSUMS:\n  HeaderOnly: 1111111111111111111111111111111111111111\n';
        write(dir, {
            'ios/Podfile.lock': lock,
            'ios/Pods/HeaderOnly/LICENSE':
                'Copyright (c) 2016 A Company\n\nLicensed under the Apache License, Version 2.0',
            'ios/Pods/Local Podspecs/HeaderOnly.podspec.json': { name: 'HeaderOnly', license: 'Apache-2.0' },
            'scripts/oss-licenses/texts/Apache-2.0.txt': APACHE,
        });
        const problems = [];
        const [record] = collect.collectPods(dir, {}, problems);
        expect(record.texts.map((entry) => entry.from)).toEqual([
            'scripts/oss-licenses/texts/Apache-2.0.txt',
            'ios/Pods/HeaderOnly/LICENSE',
        ]);
        expect(problems).toEqual([]);
    });
});

describe('Android libraries', () => {
    const pom = (licences, parent) =>
        [
            '<project>',
            parent
                ? `<parent><groupId>${parent.group}</groupId><artifactId>${parent.name}</artifactId><version>${parent.version}</version></parent>`
                : '',
            '<dependencies><dependency><licenses><license><name>never this</name></license></licenses></dependency></dependencies>',
            licences
                ? `<licenses>${licences.map((l) => `<license><name>${l}</name><url>https://example.org/${l}</url></license>`).join('')}</licenses>`
                : '',
            '</project>',
        ].join('\n');

    it('reads the licences of a POM, and of its parent when it has none', () => {
        expect(collect.licencesOfPom(pom(['The Apache Software License, Version 2.0']))).toEqual([
            {
                name: 'The Apache Software License, Version 2.0',
                url: 'https://example.org/The Apache Software License, Version 2.0',
            },
        ]);
        expect(collect.licencesOfPom(pom(null))).toBe(null);
        expect(collect.parentOfPom(pom(null, { group: 'g', name: 'parent', version: '1' }))).toEqual({
            group: 'g',
            name: 'parent',
            version: '1',
        });
    });

    const cache = () => {
        const dir = makeDir();
        const files = {};
        const module = (group, name, version, pomText, archive) => {
            files[`cache/${group}/${name}/${version}/aaa/${name}-${version}.pom`] = pomText;
            const file = `cache/${group}/${name}/${version}/bbb/${name}-${version}.jar`;
            if (archive) files[file] = archive;
            return { group, name, version, files: archive ? [path.join(dir, file)] : [], pom: null };
        };
        const classpath = {
            modules: [
                module(
                    'org.a',
                    'with-file',
                    '1.0',
                    pom(['MIT']),
                    makeZip({ 'META-INF/LICENSE.txt': MIT('With File'), 'org/a/LICENSE.class': 'binary' }),
                ),
                module(
                    'org.b',
                    'apache',
                    '2.0',
                    pom(null, { group: 'org.b', name: 'parent', version: '7' }),
                    makeZip({ 'org/b/B.class': 'x' }),
                ),
                module(
                    'org.c',
                    'notice-only',
                    '3.0',
                    pom(['Apache 2.0']),
                    makeZip({
                        'okhttp3/internal/NOTICE':
                            'This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.',
                        'META-INF/NOTICE': 'A notice',
                    }),
                ),
                module('org.d', 'mit-no-file', '4.0', pom(['MIT License']), makeZip({ 'D.class': 'x' })),
                module('org.e', 'by-hand', '5.0', pom(['MIT License']), makeZip({ 'E.class': 'x' })),
                module(
                    'com.closed',
                    'sdk',
                    '6.0',
                    pom(['Some Terms of Service']),
                    (() => {
                        const all = `${APACHE}\n----\n${MIT('Inside')}`;
                        const index = {
                            'Lib One': { start: 0, length: Buffer.byteLength(APACHE) },
                            'Lib Two': {
                                start: Buffer.byteLength(APACHE) + 6,
                                length: Buffer.byteLength(MIT('Inside')),
                            },
                        };
                        return makeZip({
                            'third_party_licenses.json': JSON.stringify(index),
                            'third_party_licenses.txt': all,
                            'classes.jar': makeZip({ 'x.class': 'x' }),
                        });
                    })(),
                ),
                module('org.f', 'bom', '1.0', pom(null), null),
                module(
                    'org.g',
                    'in-classes-jar',
                    '1.0',
                    pom(['MIT']),
                    makeZip({ 'classes.jar': makeZip({ 'META-INF/LICENSE': MIT('In Classes Jar') }) }),
                ),
            ],
            projects: [{ path: ':native-package', dir: path.join(dir, 'node_modules/native-package/android') }],
            files: [path.join(dir, 'android/app/libs/Prebuilt-release.aar')],
        };
        files['cache/org.b/parent/7/ccc/parent-7.pom'] = pom(['The Apache License, Version 2.0']);
        files['scripts/oss-licenses/texts/Apache-2.0.txt'] = APACHE;
        files['scripts/oss-licenses/texts/upstream/e.txt'] = MIT('By Hand E');
        files['node_modules/native-package/package.json'] = {
            name: 'native-package',
            version: '9.0.0',
            license: 'MIT',
        };
        files['node_modules/native-package/LICENSE'] = MIT('Native Package');
        files['node_modules/native-package/android/build.gradle'] = '';
        write(dir, files);
        return { dir, classpath };
    };

    it('takes the text from the archive, the fixed text of the POM licence, a text of manual.json, and the notices inside', () => {
        const { dir, classpath } = cache();
        const problems = [];
        const manual = {
            maven: {
                'org.e:*': {
                    texts: ['scripts/oss-licenses/texts/upstream/e.txt'],
                    reason: 'the POM names MIT with a link',
                },
            },
            notListed: [{ match: 'maven:com.closed:*', reason: 'not open source: used under its own terms' }],
        };
        const records = collect.collectAndroid(dir, classpath, manual, problems);
        const byName = Object.fromEntries(records.map((record) => [record.name, record]));

        // a licence file in the archive, and never a class file with that name
        expect(byName['org.a:with-file'].texts.map((entry) => entry.from)).toEqual([
            'org.a:with-file:1.0!META-INF/LICENSE.txt',
        ]);
        // the licence of the parent POM, with the fixed text
        expect(byName['org.b:apache']).toMatchObject({ declared: 'Apache-2.0', version: '2.0' });
        expect(byName['org.b:apache'].texts[0].from).toBe('scripts/oss-licenses/texts/Apache-2.0.txt');
        // only a notice in the archive: the fixed licence text and the notice
        expect(byName['org.c:notice-only'].texts.map((entry) => entry.from)).toEqual([
            'scripts/oss-licenses/texts/Apache-2.0.txt',
            'org.c:notice-only:3.0!META-INF/NOTICE',
            'org.c:notice-only:3.0!okhttp3/internal/NOTICE',
        ]);
        expect(byName['org.e:by-hand'].byHand).toBe('the POM names MIT with a link');
        expect(byName['org.g:in-classes-jar'].texts[0].from).toBe(
            'org.g:in-classes-jar:1.0!classes.jar!META-INF/LICENSE',
        );
        // a library under notListed is not in the list, the open source notices inside it are
        expect(byName['com.closed:sdk']).toMatchObject({ notListed: 'not open source: used under its own terms' });
        expect(byName['Lib One']).toMatchObject({ kind: 'bundled', inside: 'com.closed:sdk', version: '' });
        expect(byName['Lib Two'].texts[0].text).toContain('Copyright (c) 2020 Inside');
        // a module without a file puts nothing in the app
        expect(byName['org.f:bom']).toBeUndefined();
        // a Gradle project is the Android side of an npm package
        expect(byName['native-package']).toMatchObject({ kind: 'npm', platform: 'android', version: '9.0.0' });
        // MIT has no fixed text: without a file it is a problem
        expect(problems.map((problem) => problem.id)).toEqual(['maven:org.d:mit-no-file']);
        expect(problems[0].message).toContain(
            'org.d:mit-no-file:4.0 (MIT License <https://example.org/MIT License>) has no licence text',
        );
    });
});

describe('Android modules without a file', () => {
    const fixture = () => {
        const dir = makeDir();
        const at = (group, name, version, kind, file) => `cache/${group}/${name}/${version}/${kind}/${file}`;
        const redirect = {
            variants: [
                {
                    name: 'metadataApiElements',
                    attributes: { 'org.gradle.category': 'library', 'org.jetbrains.kotlin.platform.type': 'common' },
                    files: [{ name: 'okio-metadata.jar' }],
                },
                {
                    name: 'sources',
                    attributes: { 'org.gradle.category': 'documentation' },
                    files: [{ name: 'okio-sources.jar' }],
                },
                {
                    name: 'jvmRuntimeElements-published',
                    attributes: { 'org.gradle.category': 'library', 'org.jetbrains.kotlin.platform.type': 'jvm' },
                    'available-at': { url: '../../okio-jvm/3.6.0/okio-jvm-3.6.0.module' },
                },
            ],
        };
        const own = {
            variants: [
                {
                    name: 'jvmRuntimeElements',
                    attributes: { 'org.gradle.category': 'library', 'org.jetbrains.kotlin.platform.type': 'jvm' },
                    files: [{ name: 'lost-1.0.jar' }],
                },
            ],
        };
        write(dir, {
            [at('org.a', 'present', '1.0', 'aaa', 'present-1.0.pom')]: '<project><packaging>jar</packaging></project>',
            [at('org.a', 'present', '1.0', 'bbb', 'present-1.0.jar')]: makeZip({ 'A.class': 'x' }),
            [at('org.b', 'bom', '2.0', 'aaa', 'bom-2.0.pom')]:
                '<project><parent><artifactId>p</artifactId></parent><packaging>pom</packaging></project>',
            [at('com.squareup.okio', 'okio', '3.6.0', 'aaa', 'okio-3.6.0.pom')]:
                '<project><packaging>jar</packaging></project>',
            [at('com.squareup.okio', 'okio', '3.6.0', 'ccc', 'okio-3.6.0.module')]: redirect,
            [at('org.c', 'lost', '1.0', 'aaa', 'lost-1.0.pom')]: '<project></project>',
            [at('org.c', 'lost', '1.0', 'ccc', 'lost-1.0.module')]: own,
        });
        const module = (group, name, version, file) => ({
            group,
            name,
            version,
            pom: null,
            files: file ? [path.join(dir, at(group, name, version, 'bbb', file))] : [],
        });
        return {
            modules: [
                module('org.a', 'present', '1.0', 'present-1.0.jar'),
                module('org.b', 'bom', '2.0'),
                module('com.squareup.okio', 'okio', '3.6.0'),
                module('org.c', 'lost', '1.0'),
                module('org.d', 'nowhere', '1.0'),
            ],
            projects: [],
            files: [],
            unresolved: ['org.e:missing:9.9'],
        };
    };

    it('a BOM and the root of a multi-platform library are right to have no file; any other is a problem', () => {
        const problems = [];
        expect(collect.modulesWithoutFile(fixture(), problems)).toEqual([
            'com.squareup.okio:okio:3.6.0',
            'org.b:bom:2.0',
        ]);
        expect(problems.map((problem) => problem.id)).toEqual([
            'maven:org.c:lost',
            'maven:org.d:nowhere',
            'maven:org.e:missing:9.9',
        ]);
        expect(problems[0].message).toContain(
            'org.c:lost:1.0 is on the release classpath and has no jar / aar in the Gradle cache',
        );
        expect(problems[2].message).toBe('Gradle did not resolve org.e:missing:9.9 on the release classpath');
    });

    it('the Gradle script asks for the files in a way that fails when one is not there', () => {
        const script = fs.readFileSync(path.join(root, 'scripts/oss-licenses/classpath.init.gradle'), 'utf8');
        expect(script).not.toMatch(/lenient\s*=\s*true/);
        expect(script.match(/lenient = false/g)).toHaveLength(2);
        expect(script).toContain('UnresolvedDependencyResult');
    });
});

describe('the data file', () => {
    const record = (over) => ({
        id: `npm:${over.name}`,
        version: '1.0.0',
        declared: 'MIT',
        kind: 'npm',
        platform: 'both',
        ...over,
    });

    it('stores a paragraph once and gives every text back as it was', () => {
        const a = text.normalizeText(MIT('Alice'));
        const b = text.normalizeText(MIT('Bob'));
        const built = buildData([
            record({ name: 'a', texts: [{ from: 'a', text: a }] }),
            record({ name: 'b', texts: [{ from: 'b', text: b }] }),
        ]);
        expect(built.problems).toEqual([]);
        expect(built.data.components.map((component) => [component.n, component.l, component.c])).toEqual([
            ['a', 'MIT', ['Copyright (c) 2020 Alice']],
            ['b', 'MIT', ['Copyright (c) 2020 Bob']],
        ]);
        expect(textOf(built.data, built.data.components[0].t[0])).toBe(a);
        expect(textOf(built.data, built.data.components[1].t[0])).toBe(b);
        // 4 paragraphs each, 3 of them the same
        expect(Object.keys(built.data.chunks)).toHaveLength(5);
        expect(chunksOf('one\n\n\ntwo\nlines\n\nthree').join('')).toBe('one\n\n\ntwo\nlines\n\nthree');
    });

    it('makes one entry of the same component on two platforms, and keeps other versions and other texts apart', () => {
        const mit = text.normalizeText(MIT('Alice'));
        const built = buildData([
            record({ name: 'same', platform: 'ios', texts: [{ from: 'x', text: mit }] }),
            record({ name: 'same', platform: 'android', texts: [{ from: 'y', text: mit }] }),
            record({ name: 'same', version: '2.0.0', platform: 'android', texts: [{ from: 'y', text: mit }] }),
            record({
                name: 'Inside',
                version: '',
                kind: 'bundled',
                declared: null,
                inside: 'g:b',
                platform: 'android',
                texts: [{ from: 'z', text: mit }],
            }),
            record({
                name: 'Inside',
                version: '',
                kind: 'bundled',
                declared: null,
                inside: 'g:a',
                platform: 'android',
                texts: [{ from: 'z', text: mit }],
            }),
            record({
                name: 'Inside',
                version: '',
                kind: 'bundled',
                declared: null,
                inside: 'g:c',
                platform: 'android',
                texts: [{ from: 'z', text: 'Terms of a kit' }],
            }),
            record({
                id: 'maven:closed',
                name: 'closed',
                notListed: 'not open source: used under its own terms',
                texts: undefined,
            }),
        ]);
        expect(
            built.data.components.map((component) => [component.n, component.v, component.p, component.l, component.i]),
        ).toEqual([
            // one entry for a name: the libraries that hold it, and all its texts
            ['Inside', '', 'android', 'See the text', ['g:a', 'g:b', 'g:c']],
            ['same', '1.0.0', 'both', 'MIT', undefined],
            ['same', '2.0.0', 'android', 'MIT', undefined],
        ]);
        expect(built.report.notListed).toEqual([
            {
                id: 'maven:closed',
                name: 'closed',
                version: '1.0.0',
                reason: 'not open source: used under its own terms',
            },
        ]);
        expect(built.data.components[0].t).toHaveLength(2);
        expect(built.report.counts).toEqual({ 'bundled android': 1, 'npm android': 2, 'npm ios': 1 });
    });

    it('a new component adds lines to the file and changes no other line', () => {
        const entry = (name, holder) =>
            record({ name, texts: [{ from: name, text: text.normalizeText(MIT(holder)) }] });
        const before = serialize(buildData([entry('a', 'Alice'), entry('m', 'Mallory')]).data).split('\n');
        const after = serialize(buildData([entry('a', 'Alice'), entry('b', 'Bob'), entry('m', 'Mallory')]).data);
        const lines = new Set(after.split('\n').map((line) => line.replace(/,$/, '')));
        expect(before.filter((line) => !lines.has(line.replace(/,$/, '')))).toEqual([]);
        // 1 component, 1 text, 1 paragraph (the copyright line of Bob)
        expect(after.split('\n').length - before.length).toBe(3);
    });

    it('writes the chunks and the texts sorted by id, also ids of only digits', () => {
        const data = {
            format: 2,
            chunks: { b0000000: 'b', 99999999: 'nine', 10000000: 'one', '0abc0000': 'zero-a' },
            texts: { ffff: ['b0000000'], 1234: ['10000000'] },
            components: [],
        };
        const lines = serialize(data).split('\n');
        const chunkLines = lines.slice(lines.indexOf('"chunks": {') + 1, lines.indexOf('},'));
        expect(chunkLines.map((line) => line.slice(1, 9))).toEqual(['0abc0000', '10000000', '99999999', 'b0000000']);
        // somebody who sorts the lines by hand after a merge gets the same file
        expect([...chunkLines].map((line) => line.replace(/,$/, '')).sort()).toEqual(
            chunkLines.map((line) => line.replace(/,$/, '')),
        );
        const textLines = lines.slice(lines.indexOf('"texts": {') + 1, lines.lastIndexOf('},'));
        expect(textLines.map((line) => line.slice(1, 5))).toEqual(['1234', 'ffff']);
    });

    it('rows with the same name do not open other texts: one entry with all texts', () => {
        const notice = (inside, holder) =>
            record({
                name: 'Kotlin',
                version: '',
                kind: 'bundled',
                declared: null,
                inside,
                platform: 'android',
                texts: [{ from: inside, text: text.normalizeText(MIT(holder)) }],
            });
        const built = buildData([notice('g:one', 'First'), notice('g:two', 'Second'), notice('g:three', 'First')]);
        expect(built.data.components).toHaveLength(1);
        expect(built.data.components[0]).toMatchObject({ n: 'Kotlin', l: 'MIT', i: ['g:one', 'g:three', 'g:two'] });
        expect(built.data.components[0].t).toHaveLength(2);
        // the order of the texts does not come from the order of the libraries
        const other = buildData([notice('g:two', 'Second'), notice('g:three', 'First'), notice('g:one', 'First')]);
        expect(serialize(other.data)).toBe(serialize(built.data));
    });

    it('has no entry without a licence name, and the same input gives the same file', () => {
        const input = [
            record({ name: 'z', texts: [{ from: 'z', text: 'only words' }], declared: null }),
            record({ name: 'a', texts: [{ from: 'a', text: 'Apache words' }], declared: 'Apache-2.0' }),
        ];
        const built = buildData(input);
        expect(built.problems).toHaveLength(1);
        expect(built.problems[0].message).toContain('z 1.0.0: the licence has no name');
        expect(serialize(buildData(input).data)).toBe(serialize(built.data));
        expect(JSON.parse(serialize(built.data))).toEqual(built.data);
        // one component on a line
        expect(
            serialize(built.data)
                .split('\n')
                .filter((line) => line.startsWith('{"n":')),
        ).toHaveLength(1);
    });
});

/* 2. the check on a small project ==================================================================== */

describe('the check, on a small project', () => {
    const lock = (packages) => ({
        name: 'fixture',
        lockfileVersion: 3,
        packages: Object.fromEntries([
            ['', { name: 'fixture' }],
            ...packages.map(([name, version, dev]) => [
                `node_modules/${name}`,
                dev ? { version, dev: true } : { version },
            ]),
        ]),
    });
    const maps = (dir, names) => {
        const map = { sources: ['src/app.ts', ...names.map((name) => `node_modules/${name}/index.js`)] };
        write(dir, {
            'maps/ios.map': map,
            'maps/android.map': { sources: map.sources.filter((source) => !source.includes('ios-only')) },
        });
    };
    const generate = (dir) =>
        run([
            'generate',
            '--root',
            dir,
            '--maps',
            path.join(dir, 'maps'),
            '--classpath',
            path.join(dir, 'classpath.json'),
        ]);
    const project = () => {
        const dir = makeDir();
        write(dir, {
            'package-lock.json': lock([
                ['alpha', '1.0.0'],
                ['ios-only', '1.1.0'],
                ['tool', '9.9.9', true],
            ]),
            'node_modules/alpha/package.json': { name: 'alpha', version: '1.0.0', license: 'MIT' },
            'node_modules/alpha/LICENSE': MIT('Alpha'),
            'node_modules/ios-only/package.json': { name: 'ios-only', version: '1.1.0', license: 'MIT' },
            'node_modules/ios-only/LICENSE': MIT('Ios Only'),
            'node_modules/tool/package.json': { name: 'tool', version: '9.9.9', license: 'MIT' },
            'ios/Podfile.lock': 'PODS:\n\nSPEC CHECKSUMS:\n\nCOCOAPODS: 1.15.2\n',
            'ios/Pods/Manifest.lock': 'PODS:\n\nSPEC CHECKSUMS:\n\nCOCOAPODS: 1.15.2\n',
            'classpath.json': { modules: [], projects: [], files: [] },
            'src/app.ts': 'import alpha from "alpha";\nimport "./local";\n',
            'vendor/lib/code.c': '/* vendored */',
            'vendor/lib/LICENSE': BSD3,
            'scripts/oss-licenses/manual.json': {
                components: [
                    {
                        name: 'Vendored Lib',
                        version: '1',
                        licence: 'BSD-3-Clause',
                        platform: 'both',
                        kind: 'vendored',
                        texts: ['vendor/lib/LICENSE'],
                        present: ['vendor/lib/code.c'],
                    },
                ],
                npm: {},
                pods: {},
                maven: {},
                notListed: [],
            },
        });
        maps(dir, ['alpha', 'ios-only']);
        const made = generate(dir);
        expect([made.status, made.stderr]).toEqual([0, '']);
        return dir;
    };
    const check = (dir) => run(['check', '--root', dir]);
    const dataOf = (dir) =>
        JSON.parse(fs.readFileSync(path.join(dir, 'src/screens/Settings/OpenSourceLicenses/licenses.json'), 'utf8'));

    it('passes right after generate: bundle packages with their platform, the hand-kept component, no development tool', () => {
        const dir = project();
        expect(dataOf(dir).components.map((component) => [component.n, component.v, component.p, component.k])).toEqual(
            [
                ['alpha', '1.0.0', 'both', 'npm'],
                ['ios-only', '1.1.0', 'ios', 'npm'],
                ['Vendored Lib', '1', 'both', 'vendored'],
            ],
        );
        const result = check(dir);
        expect([result.status, result.stderr]).toEqual([0, '']);
    });

    it('fails for a new dependency without an entry', () => {
        const dir = project();
        write(dir, {
            'package-lock.json': lock([
                ['alpha', '1.0.0'],
                ['ios-only', '1.1.0'],
                ['tool', '9.9.9', true],
                ['newcomer', '0.1.0'],
            ]),
            'node_modules/newcomer/package.json': { name: 'newcomer', version: '0.1.0', license: 'MIT' },
            'src/app.ts': 'import alpha from "alpha";\nimport newcomer from "newcomer";\n',
        });
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'package-lock.json has other production packages: the js part of the licence list must be made again',
        );
        expect(result.stderr).toContain('the app code has other imports from packages (new: newcomer)');

        // to make the list again is not enough: the new package has no licence text
        maps(dir, ['alpha', 'ios-only', 'newcomer']);
        const made = generate(dir);
        expect(made.status).toBe(1);
        expect(made.stderr).toContain('newcomer@0.1.0 (node_modules/newcomer) has no licence file');
        expect(made.stderr).toContain('nothing was written');

        // with its licence file the list can be made, and the check passes again
        write(dir, { 'node_modules/newcomer/LICENSE': MIT('Newcomer') });
        expect(generate(dir).status).toBe(0);
        expect(dataOf(dir).components.map((component) => component.n)).toContain('newcomer');
        expect(check(dir).status).toBe(0);
    });

    it('a change of a development tool is not a change of the list', () => {
        const dir = project();
        write(dir, {
            'package-lock.json': lock([
                ['alpha', '1.0.0'],
                ['ios-only', '1.1.0'],
                ['tool', '10.0.0', true],
                ['other-tool', '1.0.0', true],
            ]),
        });
        expect(check(dir).status).toBe(0);
    });

    it('fails when the data file is not what the generator gives', () => {
        const dir = project();
        const file = path.join(dir, 'src/screens/Settings/OpenSourceLicenses/licenses.json');
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('{"n":"ios-only"', '{"n":"ios-only-renamed"'));
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'the committed list is not what the generator gives: src/screens/Settings/OpenSourceLicenses/licenses.json',
        );
        expect(result.stderr).toContain('Run: node scripts/oss-licenses.js generate');
        expect(result.stderr).toContain('ios-only-renamed');
    });

    it('fails when the licence text of an installed package is not the text of the list', () => {
        const dir = project();
        write(dir, { 'node_modules/alpha/LICENSE': MIT('Alpha and Others') });
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('is not what the generator gives');
    });

    it('fails when a component in the bundle list is no longer installed', () => {
        const dir = project();
        fs.rmSync(path.join(dir, 'node_modules/ios-only'), { recursive: true });
        const result = check(dir);
        expect(result.status).toBe(1);
        // the licence list is not wrong: the install is. The hint is `npm ci`, not `generate`
        expect(result.stderr).toContain('node_modules is not the install of package-lock.json');
        expect(result.stderr).toContain('node_modules/ios-only');
        expect(result.stderr).toContain('Run: npm ci');
        expect(result.stderr).not.toContain('generate');
    });

    it('fails when the hand-kept file names a component that is no longer there', () => {
        const dir = project();
        fs.rmSync(path.join(dir, 'vendor/lib/code.c'));
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('Vendored Lib is in manual.json, and vendor/lib/code.c is no longer there');
    });

    it('fails when the hand-kept file has an entry for a package that does not ship', () => {
        const dir = project();
        const file = path.join(dir, 'scripts/oss-licenses/manual.json');
        const manual = JSON.parse(fs.readFileSync(file, 'utf8'));
        manual.npm.gone = { licence: 'MIT', reason: 'was needed before' };
        manual.notListed.push({ match: 'pod:Gone', reason: 'was there before' });
        fs.writeFileSync(file, JSON.stringify(manual));
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('manual.json ("npm") names gone, and no such component ships');
        expect(result.stderr).toContain('manual.json ("notListed") names pod:Gone, and no such component ships');
    });

    it('fails for a font file that is in no entry, and passes when a component or notListed names it', () => {
        const dir = project();
        write(dir, {
            'ios/Xaman/Fonts/NewFont-Bold.otf': 'font',
            'android/app/src/main/assets/fonts/NewFont-Bold.otf': 'font',
        });
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'the font file ios/Xaman/Fonts/NewFont-Bold.otf ships and is not in the licence list',
        );
        expect(result.stderr).toContain(
            'the font file android/app/src/main/assets/fonts/NewFont-Bold.otf ships and is not in the licence list',
        );

        const file = path.join(dir, 'scripts/oss-licenses/manual.json');
        const manual = JSON.parse(fs.readFileSync(file, 'utf8'));

        // a font of a component that is in the list
        manual.components[0].fonts = ['NewFont-*'];
        fs.writeFileSync(file, JSON.stringify(manual));
        expect(check(dir).status).toBe(0);

        // or a font that is kept out of the list
        delete manual.components[0].fonts;
        manual.notListed = [{ match: 'font:NewFont-Bold.otf', reason: 'not open source: used under its own terms' }];
        fs.writeFileSync(file, JSON.stringify(manual));
        expect(check(dir).status).toBe(0);

        // an entry for a font that is gone
        fs.rmSync(path.join(dir, 'ios/Xaman/Fonts/NewFont-Bold.otf'));
        fs.rmSync(path.join(dir, 'android/app/src/main/assets/fonts/NewFont-Bold.otf'));
        manual.components[0].fonts = ['OldFont-*'];
        fs.writeFileSync(file, JSON.stringify(manual));
        const gone = check(dir);
        expect(gone.status).toBe(1);
        expect(gone.stderr).toContain('manual.json names the font OldFont-* ("fonts"), and no such font file ships');
        expect(gone.stderr).toContain(
            'manual.json ("notListed") names font:NewFont-Bold.otf, and no such component ships',
        );
    });

    it('fails when a pod comes in or the Gradle files change', () => {
        const dir = project();
        write(dir, {
            'ios/Podfile.lock':
                'PODS:\n  - NewPod (1.0.0)\n\nSPEC CHECKSUMS:\n  NewPod: 1111111111111111111111111111111111111111\n\nCOCOAPODS: 1.15.2\n',
            'android/app/build.gradle': 'implementation "g:new:1.0"',
        });
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'ios/Podfile.lock changed: the ios part of the licence list must be made again',
        );
        expect(result.stderr).toContain('the pod NewPod of ios/Podfile.lock has no entry in the licence list');
        expect(result.stderr).toContain(
            'a Gradle file in android/ or a Maven file in vendor/ changed (not counted: the app version): the android part of the licence list must be made again',
        );
    });

    it('a build number bump does not fail the check (the change of bump commit b22cf6f0a)', () => {
        const dir = project();
        // the Gradle file of the app as it is in this repository, with the version line of a store build
        const real = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
        expect(real).toMatch(/^def canonicalVersionCode = \d+$/m);
        write(dir, {
            'android/app/build.gradle': real.replace(
                /^def canonicalVersionCode = \d+$/m,
                'def canonicalVersionCode = 595',
            ),
        });
        expect(generate(dir).status).toBe(0);

        // the bump: 595 -> 642, and a comment and an empty line somewhere
        const bumped = fs
            .readFileSync(path.join(dir, 'android/app/build.gradle'), 'utf8')
            .replace('def canonicalVersionCode = 595', 'def canonicalVersionCode = 642')
            .replace('dependencies {', '// a note of the build\n\ndependencies {');
        write(dir, { 'android/app/build.gradle': bumped });
        const result = check(dir);
        expect([result.status, result.stderr]).toEqual([0, '']);

        // a dependency line is not the version of the app
        write(dir, {
            'android/app/build.gradle': bumped.replace(
                'dependencies {',
                'dependencies {\n    implementation "g:new:1.0"',
            ),
        });
        const changed = check(dir);
        expect(changed.status).toBe(1);
        expect(changed.stderr).toContain('a Gradle file in android/ or a Maven file in vendor/ changed');
    });

    it('a Gradle file that another one applies and a Maven file in vendor/ decide the classpath too', () => {
        const dir = project();
        write(dir, {
            'android/build.gradle': 'apply from: "recovery.gradle"\n',
            'android/recovery.gradle': 'repositories { maven { url "../vendor/sdk/maven" } }\n',
            'vendor/sdk/maven/g/a/1.0/a-1.0.pom': '<project><dependencies></dependencies></project>',
            'vendor/sdk/maven/g/a/1.0/a-1.0.module': '{"variants":[]}',
        });
        const before = generator.inputMarks(dir).android.gradle;
        write(dir, { 'android/recovery.gradle': 'repositories { maven { url "../vendor/other/maven" } }\n' });
        const afterGradle = generator.inputMarks(dir).android.gradle;
        expect(afterGradle).not.toBe(before);
        write(dir, {
            'vendor/sdk/maven/g/a/1.0/a-1.0.pom':
                '<project><dependencies><dependency><groupId>junit</groupId></dependency></dependencies></project>',
        });
        const afterPom = generator.inputMarks(dir).android.gradle;
        expect(afterPom).not.toBe(afterGradle);
        write(dir, { 'vendor/sdk/maven/g/a/1.0/a-1.0.module': '{"variants":[{"name":"x"}]}' });
        expect(generator.inputMarks(dir).android.gradle).not.toBe(afterPom);
    });

    it('reads imports from packages only: no words in a string, no path of the app, and the whole specifier', () => {
        const dir = project();
        write(dir, {
            'package-lock.json': lock([
                ['alpha', '1.0.0'],
                ['ios-only', '1.1.0'],
                ['lodash', '4.0.0'],
                ['tool', '9.9.9', true],
            ]),
            'src/app.ts': [
                'import alpha from "alpha";',
                'import Service from "@services/Thing";',
                'import { one,',
                '    two } from "lodash/get";',
                'export { z } from "lodash";',
                'const lazy = require("alpha/extra");',
                'const later = () => import("ios-only");',
                'const label = Localize.t("global.from");',
                'const next = "not/a/package";',
                'const text = `words from "lodash/never" in a text`;',
                'import "./local";',
                '',
            ].join('\n'),
        });
        expect(generator.importedPackages(dir)).toEqual(['alpha', 'alpha/extra', 'ios-only', 'lodash', 'lodash/get']);
        const mark = () => generator.inputMarks(dir).js.imports;
        const before = mark();

        // other spaces around the string with "from" in it, and a new file of the app that is imported by its alias
        const source = fs.readFileSync(path.join(dir, 'src/app.ts'), 'utf8');
        write(dir, {
            'src/app.ts': source
                .replace(
                    'const label = Localize.t("global.from");',
                    'const label =\n        Localize.t("global.from");',
                )
                .replace('import "./local";', 'import "./local";\nimport NewService from "@services/NewService";'),
            'src/services/NewService.ts': 'export default 1;\n',
        });
        expect(mark()).toBe(before);

        // another entry file of a package that is imported already can bring other packages into the bundle
        write(dir, { 'src/other.ts': 'import more from "alpha/more";\n' });
        expect(mark()).not.toBe(before);
    });

    it('a damaged data file gives the normal list of problems and what to run', () => {
        const dir = project();
        // a library with a notice inside, as the Google libraries have: its record is the short form in the state file
        const notices = `${APACHE}\n----\n${MIT('Inside')}`;
        const index = {
            'Lib One': { start: 0, length: Buffer.byteLength(APACHE) },
            'Lib Two': { start: Buffer.byteLength(APACHE) + 6, length: Buffer.byteLength(MIT('Inside')) },
        };
        write(dir, {
            'cache/com.closed/sdk/1.0/aaa/sdk-1.0.pom':
                '<project><licenses><license><name>Terms</name></license></licenses></project>',
            'cache/com.closed/sdk/1.0/bbb/sdk-1.0.aar': makeZip({
                'third_party_licenses.json': JSON.stringify(index),
                'third_party_licenses.txt': notices,
            }),
            'scripts/oss-licenses/texts/Apache-2.0.txt': APACHE,
        });
        const file = path.join(dir, 'scripts/oss-licenses/manual.json');
        const manual = JSON.parse(fs.readFileSync(file, 'utf8'));
        manual.notListed = [{ match: 'maven:com.closed:sdk', reason: 'not open source: used under its own terms' }];
        fs.writeFileSync(file, JSON.stringify(manual));
        write(dir, {
            'classpath.json': {
                modules: [
                    {
                        group: 'com.closed',
                        name: 'sdk',
                        version: '1.0',
                        pom: null,
                        files: [path.join(dir, 'cache/com.closed/sdk/1.0/bbb/sdk-1.0.aar')],
                    },
                ],
                projects: [],
                files: [],
            },
        });
        expect(generate(dir).status).toBe(0);
        expect(check(dir).status).toBe(0);
        expect(dataOf(dir).components.map((component) => component.n)).toEqual([
            'alpha',
            'ios-only',
            'Lib One',
            'Lib Two',
            'Vendored Lib',
        ]);

        // one id of a paragraph is another id: the text of "Lib Two" is no longer the text of the state file
        const dataFile = path.join(dir, 'src/screens/Settings/OpenSourceLicenses/licenses.json');
        const good = fs.readFileSync(dataFile, 'utf8');
        const data = JSON.parse(good);
        const libTwo = data.components.find((component) => component.n === 'Lib Two');
        const [first, second] = data.texts[libTwo.t[0]];
        fs.writeFileSync(dataFile, good.split(`"${first}","${second}"`).join(`"${second}","${first}"`));
        const changed = check(dir);
        expect(changed.status).toBe(1);
        expect(changed.stderr).not.toContain('Cannot read properties');
        expect(changed.stderr).toContain('the committed list is not what the generator gives');
        expect(changed.stderr).toContain('Run: node scripts/oss-licenses.js generate');

        // a file that is not JSON (a merge that went wrong)
        fs.writeFileSync(dataFile, `${good.slice(0, 400)}\n<<<<<<< HEAD\n${good.slice(400)}`);
        const broken = check(dir);
        expect(broken.status).toBe(1);
        expect(broken.stderr).not.toContain('Cannot read properties');
        expect(broken.stderr).toContain('licenses.json can not be read');
        expect(broken.stderr).toContain('Run: node scripts/oss-licenses.js generate');

        fs.writeFileSync(dataFile, good);
        const stateFile = path.join(dir, 'scripts/oss-licenses/state.json');
        fs.writeFileSync(
            stateFile,
            fs.readFileSync(stateFile, 'utf8').replace('"androidRecords": [', '"androidRecords": [\n=======\n'),
        );
        const brokenState = check(dir);
        expect(brokenState.status).toBe(1);
        expect(brokenState.stderr).toContain('state.json can not be read');
        expect(brokenState.stderr).toContain('Run: node scripts/oss-licenses.js generate');
    });

    it('fails when a text file of this repository changes that a pod uses (a pod is not made again in the fast check)', () => {
        const dir = project();
        const podfileLock = [
            'PODS:',
            '  - Vendored (3.4.0)',
            '',
            'EXTERNAL SOURCES:',
            '  Vendored:',
            '    :path: "../vendor/sdk"',
            '',
            'SPEC CHECKSUMS:',
            '  Vendored: 4444444444444444444444444444444444444444',
            '',
            'COCOAPODS: 1.15.2',
            '',
        ].join('\n');
        write(dir, {
            'ios/Podfile.lock': podfileLock,
            'ios/Pods/Manifest.lock': podfileLock,
            'vendor/sdk/LICENSE': MIT('Vendored SDK'),
        });
        expect(generate(dir).status).toBe(0);
        expect(check(dir).status).toBe(0);

        write(dir, { 'vendor/sdk/LICENSE': MIT('Somebody Else') });
        const result = check(dir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('vendor/sdk/LICENSE changed, and Vendored uses it');
        expect(result.stderr).toContain('generate --only ios');
    });
    it('takes the comments out of a Gradle file and keeps every statement next to one', () => {
        const dir = project();
        const gradle = (lines) => write(dir, { 'android/app/build.gradle': `${lines.join('\n')}\n` });
        const mark = () => generator.inputMarks(dir).android.gradle;
        const base = [
            '/**/apply from: "native_modules.gradle"; applyNativeModules(settings)',
            'def canonicalVersionCode = 595',
            'android {',
            '    packagingOptions { pickFirst "**/*.so" } // a pattern with a slash and a star',
            '    defaultConfig { versionCode 5; minSdkVersion 26 }',
            '}',
            'dependencies {',
            '    /* why */ implementation "g:a:1.0"',
            '    implementation "g:b:1.0" // https://example.org/why',
            '}',
        ];
        gradle(base);
        const before = mark();

        // not a change of the classpath: the version statement, a comment, an empty line
        const same = [...base];
        same[1] = 'def canonicalVersionCode = 642';
        same[7] = '    /* another reason */ implementation "g:a:1.0"';
        same[8] = '    implementation "g:b:1.0" // moved to another page';
        same.splice(6, 0, '', '// a note', '/*', ' * a block', ' */');
        gradle(same);
        expect(mark()).toBe(before);

        // a change: the statement after a comment, the line with the version and more on it, a line after a
        // string that looks like the start of a comment
        const changes = [
            [0, '/**/apply from: "other_modules.gradle"; applyNativeModules(settings)'],
            [4, '    defaultConfig { versionCode 5; minSdkVersion 28 }'],
            [7, '    /* why */ implementation "g:a:2.0"'],
            [8, '    implementation "g:c:1.0" // https://example.org/why'],
        ];
        changes.forEach(([line, statement]) => {
            const changed = [...base];
            changed[line] = statement;
            gradle(changed);
            expect([statement, mark() === before]).toEqual([statement, false]);
        });
    });

    it('gives the same marks and the same lists in whatever order the system lists a folder', () => {
        const dir = project();
        write(dir, {
            'package-lock.json': lock([
                ['alpha', '1.0.0'],
                ['ios-only', '1.1.0'],
                ['zeta', '1.0.0'],
            ]),
            'android/build.gradle': 'apply from: "extra.gradle"\n',
            'android/extra.gradle': 'repositories { google() }\n',
            'android/app/build.gradle': 'dependencies { implementation "g:a:1.0" }\n',
            'patches/alpha+1.0.0.patch': 'a',
            'patches/zeta+1.0.0.patch': 'z',
            'vendor/sdk/maven/g/core/1.0/core-1.0.pom': '<project/>',
            'vendor/sdk/maven/g/core/1.0/core-1.0.module': '{}',
            'vendor/sdk/maven/g/android/1.0/android-1.0.pom': '<project/>',
            'vendor/sdk/maven/g/android/1.0/android-1.0.module': '{}',
            'src/b.ts': 'import zeta from "zeta";\n',
            'src/a/c.ts': 'import alpha from "alpha/extra";\n',
            'node_modules/two-readmes/package.json': { name: 'two-readmes', version: '1.0.0', license: 'MIT' },
            'node_modules/two-readmes/README.md': `# x\n\n## License\n\n${MIT('From The Markdown File')}`,
            'node_modules/two-readmes/readme.txt': `License\n-------\n\n${MIT('From The Text File')}`,
            'ios/Xaman/Fonts/B-Font.ttf': 'b',
            'ios/Xaman/Fonts/A-Font.ttf': 'a',
        });
        const read = () => ({
            marks: generator.inputMarks(dir),
            imports: generator.importedPackages(dir),
            readme: collect.describeNpmPackage(dir, 'node_modules/two-readmes', {}, []).texts[0].from,
        });
        const normal = read();
        expect(normal.readme).toBe('node_modules/two-readmes/README.md (licence part)');

        const original = fs.readdirSync;
        const spy = jest.spyOn(fs, 'readdirSync').mockImplementation((...args) => original(...args).reverse());
        try {
            expect(read()).toEqual(normal);
        } finally {
            spy.mockRestore();
        }
        // and the spy did turn the order: the system order is not the sorted order here
        expect(original(path.join(dir, 'vendor/sdk/maven/g')).reverse()).not.toEqual(['android', 'core']);
    });

    it('a committed file that is JSON with another shape gives the normal message, not an error of the program', () => {
        const dir = project();
        const stateFile = path.join(dir, 'scripts/oss-licenses/state.json');
        const dataFile = path.join(dir, 'src/screens/Settings/OpenSourceLicenses/licenses.json');
        const goodState = fs.readFileSync(stateFile, 'utf8');
        const goodData = fs.readFileSync(dataFile, 'utf8');
        const cases = [
            [stateFile, JSON.stringify({ ...JSON.parse(goodState), ios: {} })],
            [stateFile, JSON.stringify({ ...JSON.parse(goodState), androidRecords: [null] })],
            [stateFile, JSON.stringify({ ...JSON.parse(goodState), bundle: { 'node_modules/alpha': 'both' } })],
            [stateFile, '[]'],
            [dataFile, JSON.stringify({ ...JSON.parse(goodData), texts: { abc: null } })],
            [dataFile, JSON.stringify({ ...JSON.parse(goodData), chunks: ['a'] })],
            [dataFile, JSON.stringify({ ...JSON.parse(goodData), components: null })],
            [dataFile, 'null'],
        ];
        cases.forEach(([file, content]) => {
            fs.writeFileSync(stateFile, goodState);
            fs.writeFileSync(dataFile, goodData);
            fs.writeFileSync(file, content);
            const result = check(dir);
            const label = `${path.basename(file)}: ${content.slice(0, 40)}`;
            expect([label, result.status]).toEqual([label, 1]);
            expect([label, /TypeError|Cannot read|is not a function|is not iterable/.test(result.stderr)]).toEqual([
                label,
                false,
            ]);
            expect(result.stderr).toContain('Run: node scripts/oss-licenses.js generate');
        });
        // a full generate makes good files again from files like these
        fs.writeFileSync(stateFile, '[]');
        fs.writeFileSync(dataFile, 'null');
        expect(generate(dir).status).toBe(0);
        expect(check(dir).status).toBe(0);
    });

    it('writes one mark on a line in the state file, and the imports that it read', () => {
        const dir = project();
        const state = fs.readFileSync(path.join(dir, 'scripts/oss-licenses/state.json'), 'utf8');
        [
            'js.config',
            'js.imports',
            'js.packages',
            'js.patches',
            'ios.packages',
            'ios.podfileLock',
            'android.gradle',
        ].forEach((mark) => expect(state).toMatch(new RegExp(`^  "${mark}": "[0-9a-f]{16}",?$`, 'm')));
        expect(JSON.parse(state).imports).toEqual(['alpha']);
    });
});

/* 2b. the step of the pre-commit hook ==================================================================== */

describe('the step of the pre-commit hook (scripts/oss-licenses/hook.sh)', () => {
    const FILES = ['src/screens/Settings/OpenSourceLicenses/licenses.json', 'scripts/oss-licenses/state.json'];
    // The unit tests can run inside a git hook, and git gives a hook GIT_DIR, GIT_INDEX_FILE and more. With those
    // a `git add` of a test would go to the real repository: the tests give their git a clean environment.
    const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: cleanEnv });

    // a checkout with the hook step, the two generated files (staged), and a stand-in for the check that says
    // that it ran
    const checkout = () => {
        const dir = makeDir();
        write(dir, {
            'scripts/oss-licenses/hook.sh': fs.readFileSync(path.join(root, 'scripts/oss-licenses/hook.sh'), 'utf8'),
            'scripts/oss-licenses.js': 'require("fs").writeFileSync("check-ran.txt", "yes");\n',
            [FILES[0]]: '{"format": 2}\n',
            [FILES[1]]: '{"marks": {}}\n',
        });
        expect(git(dir, 'init', '-q').status).toBe(0);
        expect(git(dir, 'add', '-A').status).toBe(0);
        return dir;
    };
    const hook = (dir, env = cleanEnv) =>
        spawnSync('bash', ['scripts/oss-licenses/hook.sh'], { cwd: dir, encoding: 'utf8', env });
    const ran = (dir) => fs.existsSync(path.join(dir, 'check-ran.txt'));

    it('says that it is skipped, and passes, in a checkout with no node_modules (a linked worktree)', () => {
        const dir = checkout();
        const result = hook(dir);
        expect([result.status, result.stdout.trim()]).toEqual([
            0,
            'Open Source Licenses check skipped: no node_modules in this checkout',
        ]);
        expect(ran(dir)).toBe(false);
    });

    it('runs the check when node_modules is there', () => {
        const dir = checkout();
        fs.mkdirSync(path.join(dir, 'node_modules'));
        const result = hook(dir);
        expect([result.status, result.stdout]).toEqual([0, '']);
        expect(ran(dir)).toBe(true);
    });

    it('fails when the list was made again and is not staged: the commit would go in without it', () => {
        const dir = checkout();
        fs.mkdirSync(path.join(dir, 'node_modules'));
        fs.writeFileSync(path.join(dir, FILES[0]), '{"format": 2, "components": []}\n');
        const result = hook(dir);
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('the Open Source Licenses list was made again and is not staged');
        expect(result.stdout).toContain(FILES[0]);
        expect(result.stdout).toContain(`Run: git add ${FILES.join(' ')}`);
        expect(ran(dir)).toBe(false);

        expect(git(dir, 'add', FILES[0]).status).toBe(0);
        expect(hook(dir).status).toBe(0);
        expect(ran(dir)).toBe(true);
    });

    it('the tests of the hook do not see the git environment of a hook that runs them', () => {
        expect(Object.keys(cleanEnv).filter((name) => name.startsWith('GIT_'))).toEqual([]);
        // with GIT_DIR and GIT_INDEX_FILE of another repository set, the test repository is still its own
        const other = makeDir();
        const before = { ...process.env };
        process.env.GIT_DIR = path.join(other, '.git');
        process.env.GIT_INDEX_FILE = path.join(other, '.git', 'index');
        try {
            const dir = checkout();
            expect(git(dir, 'rev-parse', '--show-toplevel').stdout.trim()).toBe(fs.realpathSync(dir));
            expect(fs.existsSync(path.join(other, '.git'))).toBe(false);
        } finally {
            process.env.GIT_DIR = before.GIT_DIR;
            process.env.GIT_INDEX_FILE = before.GIT_INDEX_FILE;
            if (before.GIT_DIR === undefined) delete process.env.GIT_DIR;
            if (before.GIT_INDEX_FILE === undefined) delete process.env.GIT_INDEX_FILE;
        }
    });

    it('runs the check with node, also on a machine that has bun (the generator runs under node)', () => {
        const dir = checkout();
        fs.mkdirSync(path.join(dir, 'node_modules'));
        const bin = makeDir();
        write(bin, { bun: '#!/bin/sh\necho bun > bun-ran.txt\n' });
        fs.chmodSync(path.join(bin, 'bun'), 0o755);
        const result = hook(dir, { ...cleanEnv, PATH: `${bin}:${cleanEnv.PATH}` });
        expect(result.status).toBe(0);
        expect(ran(dir)).toBe(true);
        expect(fs.existsSync(path.join(dir, 'bun-ran.txt'))).toBe(false);
    });

    it('gives the message of a failed check and stops the commit', () => {
        const dir = checkout();
        fs.mkdirSync(path.join(dir, 'node_modules'));
        write(dir, {
            'scripts/oss-licenses.js': 'process.stderr.write("oss-licenses: check failed (1):\\n");process.exit(1);\n',
        });
        git(dir, 'add', '-A');
        const result = hook(dir);
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('ERROR: Check the Open Source Licenses list');
        expect(result.stdout).toContain('oss-licenses: check failed (1):');
    });

    it('the pre-commit hook calls the step only on a branch that has it, and says so when it has not', () => {
        const preCommit = fs.readFileSync(path.join(root, 'scripts/pre-commit.sh'), 'utf8');
        expect(preCommit).toContain('if [ -f scripts/oss-licenses/hook.sh ]; then');
        expect(preCommit).toContain('bash scripts/oss-licenses/hook.sh || exit 1');
        expect(preCommit).toContain(
            'Open Source Licenses check skipped: this branch has no scripts/oss-licenses/hook.sh',
        );
    });
});

/* 2c. the same result on every machine ==================================================================== */

describe('the same result on every machine', () => {
    it('sorts names by their characters, not by the language of the machine', () => {
        expect(['Yoga', 'ionic', 'Jest', 'boost', 'Ionic', 'Čech'].sort(collect.compareNames)).toEqual([
            'boost',
            'Ionic',
            'ionic',
            'Jest',
            'Yoga',
            'Čech',
        ]);
        // in Lithuanian "y" sorts next to "i": the order of the pods must not follow the language
        const script = [
            `const collect = require(${JSON.stringify(path.join(root, 'scripts/oss-licenses/collect.js'))});`,
            'const lock = "SPEC CHECKSUMS:\\n  Yoga: 1\\n  Ionic: 2\\n  Jest: 3\\n";',
            'process.stdout.write(collect.parsePodfileLock(lock).names.join(","));',
        ].join('\n');
        ['lt_LT.UTF-8', 'cs_CZ.UTF-8', 'en_US.UTF-8'].forEach((language) => {
            const result = spawnSync(process.execPath, ['-e', script], {
                encoding: 'utf8',
                env: { ...process.env, LC_ALL: language, LANG: language },
            });
            expect([language, result.stdout]).toEqual([language, 'Ionic,Jest,Yoga']);
        });
    });

    it('keeps the line ends of the generated files and the licence texts the same (.gitattributes)', () => {
        const rules = fs.readFileSync(path.join(root, '.gitattributes'), 'utf8');
        [
            'src/screens/Settings/OpenSourceLicenses/licenses.json text eol=lf',
            'scripts/oss-licenses/state.json text eol=lf',
            'scripts/oss-licenses/texts/** text eol=lf',
        ].forEach((rule) => expect(rules).toContain(rule));
    });
});

/* 3. this repository ==================================================================== */

describe('the list of this repository', () => {
    const data = JSON.parse(
        fs.readFileSync(path.join(root, 'src/screens/Settings/OpenSourceLicenses/licenses.json'), 'utf8'),
    );

    it('is what the generator gives (node scripts/oss-licenses.js check)', () => {
        const result = run(['check']);
        expect([result.status, result.stderr]).toEqual([0, '']);
    });

    it('has a name, a licence and a full text for every component, on a known platform', () => {
        expect(data.components.length).toBeGreaterThan(400);
        const bad = data.components.filter(
            (component) =>
                !component.n ||
                !component.l ||
                !Array.isArray(component.c) ||
                component.t.length === 0 ||
                !['ios', 'android', 'both'].includes(component.p) ||
                component.t.some((index) => !data.texts[index] || textOf(data, index).trim().length < 20),
        );
        expect(bad.map((component) => component.n)).toEqual([]);
    });

    it('the hand-kept file gives a text to an npm package by its name, never by a pattern', () => {
        const manual = JSON.parse(fs.readFileSync(path.join(root, 'scripts/oss-licenses/manual.json'), 'utf8'));
        expect(Object.keys(manual.npm).filter((name) => name.includes('*'))).toEqual([]);
        expect(Object.keys(manual.npm)).toContain('expo-updates');
    });

    it('shows no line of a licence text as a copyright line, and no two rows that look the same', () => {
        const wrong = data.components.filter((component) =>
            component.c.some((line) => /^\(c\) (?:You|The) |^Copyright \(C\)$|^COPYRIGHT AND |^copyright /.test(line)),
        );
        expect(wrong.map((component) => component.n)).toEqual([]);
        ['ios', 'android'].forEach((platform) => {
            const rows = data.components
                .filter((component) => component.p === platform || component.p === 'both')
                .map((component) => [component.n, component.v, component.l].join(' | '));
            expect(rows.filter((row, index) => rows.indexOf(row) !== index)).toEqual([]);
        });
    });

    it('names a licence only where the text is that licence', () => {
        const byName = (name) => data.components.filter((component) => component.n === name);
        // the three Java API jars hold the text of CDDL 1.0 (and the GPL 2 with the Classpath exception)
        ['javax.el:javax.el-api', 'javax.interceptor:javax.interceptor-api', 'javax.servlet:javax.servlet-api'].forEach(
            (name) => {
                const [component] = byName(name);
                expect([name, component.l]).toEqual([name, 'CDDL-1.0 OR GPL-2.0-only WITH Classpath-exception-2.0']);
                expect(textOf(data, component.t[0])).toContain(
                    'COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.0',
                );
            },
        );
        // a package that ships only a notice has the Apache-2.0 text with it
        ['@react-native-firebase/app', 'RNFBApp', 'com.squareup.okhttp3:okhttp'].forEach((name) => {
            const [component] = byName(name);
            expect([name, component.l]).toEqual([name, 'Apache-2.0']);
            expect(component.t.map((id) => textOf(data, id)).join('\n')).toContain('Apache License\n');
            expect(component.t.map((id) => textOf(data, id)).join('\n')).toContain(
                'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
            );
        });
        // notices with the texts of more licences have no id of one of them
        ['ICU4C', 'Kotlin', 'J2ObjC'].forEach((name) => {
            expect(byName(name).map((component) => [component.n, component.l])).toEqual([[name, 'See the text']]);
        });
    });

    it('has components for iOS and for Android, and the hand-kept ones are in it', () => {
        const names = (platform) =>
            data.components
                .filter((component) => component.p === platform || component.p === 'both')
                .map((component) => component.n);
        expect(names('ios').length).toBeGreaterThan(200);
        expect(names('android').length).toBeGreaterThan(300);
        const manual = JSON.parse(fs.readFileSync(path.join(root, 'scripts/oss-licenses/manual.json'), 'utf8'));
        manual.components.forEach((entry) => {
            const platforms = entry.platform === 'both' ? ['ios', 'android'] : [entry.platform];
            platforms.forEach((platform) =>
                expect([entry.name, platform, names(platform).includes(entry.name)]).toEqual([
                    entry.name,
                    platform,
                    true,
                ]),
            );
        });
    });
});
