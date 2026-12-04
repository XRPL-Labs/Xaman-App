/* eslint-disable max-len */
/**
 * Licence texts: read them, name them, find the copyright lines (issue 645).
 *
 * Pure functions, no file access: the collectors and the unit tests use them.
 */
const crypto = require('node:crypto');

/** One form for every text: LF line ends, no BOM, no spaces at a line end, no empty lines at the start or the end. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const FORM_FEED = String.fromCharCode(12);

const normalizeText = (text) => {
    const raw = String(text);
    return (raw.startsWith(BYTE_ORDER_MARK) ? raw.slice(1) : raw)
        .replace(/\r\n?/g, '\n')
        .split(FORM_FEED)
        .join('\n')
        .replace(/[ \t]+$/gm, '')
        .replace(/^\n+/, '')
        .replace(/\n+$/, '');
};

const hashText = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

/** File names that hold a licence text or a notice that must go with the software. */
const LICENCE_FILE =
    /^(?:licen[cs]e|copying|copyright|notice|unlicense|third[-_ ]?party[-_ ]?(?:notices?|licen[cs]es?))(?:$|[-_. ])/i;
const isLicenceFileName = (name) => LICENCE_FILE.test(name) && !/\.(?:js|ts|json|class|png|gif|html?)$/i.test(name);

/**
 * The licences that a text holds, by the fixed sentences of each licence.
 * A text can hold more than one (a notice file with the licences of the parts).
 */
const SIGNATURES = [
    ['Apache-2.0', /Apache License,?\s+Version 2\.0, January 2004/],
    ['MPL-2.0', /Mozilla Public License Version 2\.0\s+=+\s+1\. Definitions/],
    [
        'MIT',
        /Permission is hereby granted, free of charge, to any person obtaining a copy of this (?:software|source file)/i,
    ],
    [
        'ISC',
        /Permission to use, copy, modify, and(?:\/or)? distribute this software for any\s+purpose with or without fee is hereby granted, provided/,
    ],
    [
        '0BSD',
        /Permission to use, copy, modify, and(?:\/or)? distribute this software for any\s+purpose with or without fee is hereby granted\.\s/,
    ],
    ['BSD', /Redistribution and use in source and binary forms, with or without\s+modification, are permitted/],
    ['BSL-1.0', /Boost Software License - Version 1\.0/],
    ['Unlicense', /This is free and unencumbered software released into the public domain/],
    ['CC0-1.0', /CC0 1\.0 Universal/],
    [
        'Unicode-DFS-2016',
        /UNICODE,? INC\. LICENSE AGREEMENT - DATA FILES AND SOFTWARE|obtaining a copy of the Unicode data files/,
    ],
    ['Zlib', /This software is provided 'as-is', without any express or implied\s+warranty/],
    ['EPL-1.0', /Eclipse Public License - v 1\.0/],
    ['CDDL-1.1', /COMMON DEVELOPMENT AND DISTRIBUTION LICENSE \(CDDL\)\s*Version 1\.1/],
    ['CDDL-1.0', /COMMON DEVELOPMENT AND DISTRIBUTION LICENSE \(CDDL\)\s*Version 1\.0/],
    ['UFL-1.0', /UBUNTU FONT LICENCE Version 1\.0/],
    ['OpenSSL', /OpenSSL License\s/],
];

/**
 * About the longest form of each licence text that SIGNATURES knows, in characters. scope.js uses it to see that a
 * file holds known licences and not much more (issue 678).
 */
const LICENCE_TEXT_LENGTH = {
    'Apache-2.0': 11500,
    'MPL-2.0': 16800,
    MIT: 1300,
    ISC: 900,
    '0BSD': 700,
    'BSD-2-Clause': 1500,
    'BSD-3-Clause': 1700,
    'BSL-1.0': 1400,
    Unlicense: 1250,
    'CC0-1.0': 7100,
    'Unicode-DFS-2016': 2600,
    Zlib: 1000,
    'zlib-acknowledgement': 1000,
    'EPL-1.0': 11800,
    'CDDL-1.0': 17000,
    'CDDL-1.1': 17500,
    'UFL-1.0': 4700,
    OpenSSL: 6500,
};

const detectLicences = (text) => {
    const flat = String(text).replace(/[ \t]*\n[ \t>*#/]*/g, ' ');
    const found = [];
    SIGNATURES.forEach(([id, pattern]) => {
        if (!pattern.test(flat)) return;
        // the zlib licence says that an acknowledgment in a product "would be appreciated but is not required"; a
        // variant (SPDX zlib-acknowledgement) asks for it: that one needs a notice (issue 678)
        if (id === 'Zlib') {
            // each copy of the zlib text in the file, and each one that says the acknowledgment is "not required"
            const copies = flat.match(/This software is provided 'as-is', without any express or implied\s+warranty/g);
            const plain = flat.match(
                /acknowledg(?:e)?ment in the product documentation would be\s+appreciated but is not required/gi,
            );
            if (plain) found.push('Zlib');
            if (copies.length > (plain ? plain.length : 0)) found.push('zlib-acknowledgement');
            return;
        }
        if (id === 'BSD') {
            const three =
                /Neither the names? of|may not be used to endorse or promote|may be used to endorse or promote/i.test(
                    flat,
                );
            found.push(three ? 'BSD-3-Clause' : 'BSD-2-Clause');
            return;
        }
        found.push(id);
    });
    return found;
};

/**
 * A notice can name a licence and not hold its text ("Licensed under the Apache License, Version 2.0").
 * That gives the name of the licence. It is not the licence text: the text must still be added.
 */
const REFERENCES = [
    ['Apache-2.0', /Licensed under the Apache License, Version 2\.0/],
    ['MPL-2.0', /subject to the terms of the Mozilla Public License, v\. 2\.0/],
];

const referencedLicences = (text) => {
    const flat = String(text).replace(/[ \t]*\n[ \t>*#/]*/g, ' ');
    return REFERENCES.filter(([, pattern]) => pattern.test(flat)).map(([id]) => id);
};

/** The many ways to write a licence name in a package.json, a podspec or a POM, as one id. `null`: not known. */
const NAMES = [
    [/^apache(?:[- ]2(?:\.0)?| license,? (?:version |v)2(?:\.0)?| software license,? version 2\.0)?$/i, 'Apache-2.0'],
    [/^the apache (?:software )?license,? version 2\.0$/i, 'Apache-2.0'],
    [/^apache 2\.0$/i, 'Apache-2.0'],
    [/^(?:the )?mit(?: license)?(?: \(.*\))?$/i, 'MIT'],
    [/^(?:new bsd license|bsd[- ]3[- ]clause|bsd 3-clause "new" or "revised" license)$/i, 'BSD-3-Clause'],
    [/^bsd[- ]2[- ]clause$/i, 'BSD-2-Clause'],
    [/^isc$/i, 'ISC'],
    [/^0bsd$/i, '0BSD'],
    [/^(?:boost software license|bsl-1\.0)$/i, 'BSL-1.0'],
    [/^zlib$/i, 'Zlib'],
    [/^(?:the )?unlicense$/i, 'Unlicense'],
    [/^(?:cc0 1\.0 universal|cc0-1\.0)$/i, 'CC0-1.0'],
    [/^(?:eclipse public license 1\.0|epl-1\.0)$/i, 'EPL-1.0'],
    [/^(?:mozilla public license 2\.0|mpl-2\.0)$/i, 'MPL-2.0'],
    [/^unicode-dfs-2016$/i, 'Unicode-DFS-2016'],
    [/^public domain$/i, 'Public Domain'],
    // the CDDL version is not in the name: chooseLicence takes it from the text
    [/^cddl \+ gplv2 with classpath exception$/i, 'CDDL OR GPL-2.0-only WITH Classpath-exception-2.0'],
];

const canonicalLicenceName = (name) => {
    if (!name) return null;
    const clean = String(name).trim().replace(/\s+/g, ' ');
    const hit = NAMES.find(([pattern]) => pattern.test(clean));
    return hit ? hit[1] : null;
};

// Words of a licence that has no signature above. A text with such words holds more than the licence that the
// signatures found, so one id for it would be wrong.
const OTHER_LICENCE =
    /GNU (?:LESSER |LIBRARY )?GENERAL PUBLIC LICENSE|Mozilla Public License|UNICODE LICENSE V3|APPLE PUBLIC SOURCE LICENSE|Eclipse Public License|COMMON DEVELOPMENT AND DISTRIBUTION LICENSE|Artistic License|SIL OPEN FONT|Creative Commons|PYTHON SOFTWARE FOUNDATION LICENSE|ICU License|SOFTWARE DEVELOPMENT KIT|Terms of Service/i;
const OWN_WORDS = ['MPL-2.0', 'EPL-1.0', 'CDDL-1.0', 'CDDL-1.1', 'CC0-1.0'];
// A text that is much longer than its licence is a notice file with more in it.
const LONGEST = { 'Apache-2.0': 13000, 'MPL-2.0': 18000, 'CC0-1.0': 8000, 'EPL-1.0': 13000 };

/**
 * The one licence that a text without a declared name is: one signature, no words of another licence, and not
 * longer than that licence. `null` when the text is more than one licence text (a composite notice).
 */
const plainLicenceOf = (texts) => {
    const detected = [];
    texts.forEach((text) => {
        detectLicences(text).forEach((id) => {
            if (!detected.includes(id)) detected.push(id);
        });
    });
    let id = detected.length === 1 ? detected[0] : null;
    if (detected.length === 0) {
        // no licence text at all: a short notice that names one licence
        const named = texts.flatMap(referencedLicences).filter((name, index, all) => all.indexOf(name) === index);
        id = named.length === 1 ? named[0] : null;
    }
    if (!id) return null;
    const plain = texts.every((text) => {
        const own = detectLicences(text);
        if (own.length === 0) {
            // a notice next to the licence text: it must name the same licence and be short
            return text.length <= 3500 && referencedLicences(text).includes(id) && !OTHER_LICENCE.test(text);
        }
        if (text.length > (LONGEST[id] || 4500)) return false;
        return OWN_WORDS.includes(id) || !OTHER_LICENCE.test(text);
    });
    return plain ? id : null;
};

/**
 * The licence id to show for a component.
 * The text wins over the declared name when the text is one known licence and the declared name is one other
 * known licence (a package that declares ISC and ships the Apache-2.0 text is shown as Apache-2.0).
 * Without a declared name the id comes from the text, and only when the text is one plain licence text.
 * Returns { licence, mismatch } where mismatch is the declared name when the text won.
 */
/** `(A OR B)` → `A OR B`; `(A OR B) AND (C OR D)` stays: its first parenthesis does not close at the end. */
const withoutOuterParentheses = (expression) => {
    let text = expression.trim();
    for (;;) {
        if (!text.startsWith('(') || !text.endsWith(')')) return text;
        let depth = 0;
        let closesAt = -1;
        for (let i = 0; i < text.length && closesAt < 0; i++) {
            if (text[i] === '(') depth += 1;
            if (text[i] === ')') {
                depth -= 1;
                if (depth === 0) closesAt = i;
            }
        }
        if (closesAt !== text.length - 1) return text;
        text = text.slice(1, -1).trim();
    }
};

const chooseLicence = (declared, texts) => {
    const detected = [];
    texts.forEach((text) => {
        detectLicences(text).forEach((id) => {
            if (!detected.includes(id)) detected.push(id);
        });
    });
    const clean = declared ? String(declared).trim().replace(/\s+/g, ' ') : null;
    if (!clean) {
        return { licence: plainLicenceOf(texts), mismatch: null };
    }

    // a name with AND / OR in it is kept as it is written (with its parentheses), with each known part in its one
    // form; only parentheses around the whole expression go
    const known = canonicalLicenceName(clean);
    const expression = known && / (?:AND|OR) /.test(known) ? known : clean;
    if (/ (?:AND|OR) /.test(expression)) {
        const bsd = detected.filter((id) => id.startsWith('BSD-'));
        const cddl = detected.filter((id) => id.startsWith('CDDL-'));
        const parts = withoutOuterParentheses(expression)
            .split(/(\(|\)| AND | OR )/)
            .map((part) => {
                if (part === '' || part === '(' || part === ')' || part === ' AND ' || part === ' OR ') return part;
                const name = part.trim();
                if (/^bsd(?: license)?$/i.test(name) && bsd.length === 1) return bsd[0];
                // the text says which version of the CDDL it is
                if (name === 'CDDL' && cddl.length === 1) return cddl[0];
                return canonicalLicenceName(name) || name;
            });
        return { licence: parts.join(''), mismatch: null };
    }

    if (detected.length === 1 && detected[0] !== known) {
        // a known name that is not the licence of the text is a mismatch; a name that is not a licence id
        // ("BSD", "Google", a sentence) only gives way to the text
        return { licence: detected[0], mismatch: known && !/^BSD/.test(known) ? known : null };
    }
    return { licence: known || clean, mismatch: null };
};

// "Copyright" (with a capital: "copyright years updated…" is a sentence) with a holder or a year after it; the
// holder can be in marks ("Copyright © `<2023>` `A Name`"). "COPYRIGHT" in capitals needs a year or a (c) after
// it: "COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT" is a line of a disclaimer.
// "(c)" and "©" count only with a year after them: "(c) You must
// retain, in the Source form…" is item (c) of a list in the Apache-2.0 text, not a copyright line.
const COPYRIGHT_LINE =
    /^(?:(?:Portions|Parts|Some parts)\s+(?:of this software are\s+)?)?(?:Copyright\b\s*(?:\([cC]\)|©)?[\s:`<"'([]*[0-9A-Za-z]|COPYRIGHT\s*(?:\([cC]\)|©|[0-9]{4})|(?:\([cC]\)|©)\s*[0-9]{4})/;
const NOT_A_HOLDER =
    /\[yyyy\]|\{yyyy\}|<year>|\[year\]|19yy|<owner>|<name of author>|\[name of copyright owner\]|\{name of copyright owner\}|<copyright holders?>|copyright (?:notice|notices|holders?|owners?|license|licence|law|laws|statement|and other proprietary|and permission notice|interest|treaty|rights?|disclaimer|protection|infringement)\b|^copyright:?$|^copyright,|^copyright \(c\)$|^copyright \(c\) <|copyright ownership|copyrighted|copyright and related rights|copyright (?:in|on|to|of|is|for|or|as|shall|may|must) /i;
// The copyright line of a licence document itself (the GPL and LGPL texts start with the line of the Free Software
// Foundation) is not a copyright line of the component.
const OF_THE_LICENCE_TEXT = /Everyone is permitted to copy and distribute verbatim copies/;

/** The copyright lines of a licence text, as written, without the comment marks in front of them. */
const extractCopyright = (text) => {
    const lines = [];
    const all = String(text).split('\n');
    all.forEach((raw, index) => {
        const line = raw
            .replace(/^[\s>*#/;|-]+/, '')
            .replace(/\s+/g, ' ')
            .replace(/[\s*/]+$/, '')
            .trim();
        if (line.length < 12 || line.length > 300) return;
        if (!COPYRIGHT_LINE.test(line) || NOT_A_HOLDER.test(line)) return;
        if (OF_THE_LICENCE_TEXT.test(all.slice(index + 1, index + 4).join(' '))) return;
        if (!lines.includes(line)) lines.push(line);
    });
    return lines;
};

module.exports = {
    normalizeText,
    hashText,
    isLicenceFileName,
    detectLicences,
    LICENCE_TEXT_LENGTH,
    referencedLicences,
    canonicalLicenceName,
    chooseLicence,
    withoutOuterParentheses,
    plainLicenceOf,
    extractCopyright,
};
