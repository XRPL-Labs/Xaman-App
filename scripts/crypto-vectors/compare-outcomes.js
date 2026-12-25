#!/usr/bin/env node
/* eslint-disable no-console, no-restricted-syntax */
/**
 * Compares the outcome files of the vector runs on two platforms (docs/crypto-module.md, "Tests").
 *
 *   node scripts/crypto-vectors/compare-outcomes.js <ios outcomes> <android outcomes>
 *
 * A run of ios/XamanTests/CryptoPrimitivesTest.swift or of the Android CryptoPrimitivesTest writes one line per
 * vector case: "<source> | <operation> | <id><TAB><outcome>", with outcome = ok:<hash of the result> or
 * err:<error value>. The same input must give the same outcome on both platforms. Accepted differences:
 *   - NOT_SUPPORTED on one platform (ML-KEM / ML-DSA on Android, an algorithm that a build does not have),
 *   - ok:verified (a randomized signature that was checked with verify) against a result.
 * Exit code 1 when any other line differs or a case is missing on one side.
 */

const fs = require('fs');

const [, , fileA, fileB] = process.argv;
if (!fileA || !fileB) {
    console.error('usage: compare-outcomes.js <outcomes of platform A> <outcomes of platform B>');
    process.exit(2);
}

const read = (file) => {
    const map = new Map();
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        const tab = line.lastIndexOf('\t');
        map.set(line.slice(0, tab), line.slice(tab + 1));
    }
    return map;
};

const a = read(fileA);
const b = read(fileB);
const names = new Set([...a.keys(), ...b.keys()]);
const counts = { same: 0, sameResult: 0, sameError: 0, notSupported: 0, randomized: 0 };
const different = [];
const notSupported = {};

for (const name of [...names].sort()) {
    const left = a.get(name);
    const right = b.get(name);
    if (left === undefined || right === undefined) {
        different.push(`${name}: only in ${left === undefined ? 'B' : 'A'}`);
    } else if (left === right) {
        counts.same += 1;
        if (left.startsWith('ok:')) counts.sameResult += 1;
        else counts.sameError += 1;
    } else if (left === 'err:NOT_SUPPORTED' || right === 'err:NOT_SUPPORTED') {
        counts.notSupported += 1;
        const key = `${name.split(' | ')[1]} (${left === 'err:NOT_SUPPORTED' ? 'A' : 'B'})`;
        notSupported[key] = (notSupported[key] || 0) + 1;
    } else if ([left, right].includes('ok:verified') && left.startsWith('ok:') && right.startsWith('ok:')) {
        counts.randomized += 1;
    } else {
        different.push(`${name}: A ${left}, B ${right}`);
    }
}

console.log(`cases: ${names.size}`);
console.log(`same outcome: ${counts.same} (same result: ${counts.sameResult}, same error value: ${counts.sameError})`);
console.log(`not supported on one platform: ${counts.notSupported} ${JSON.stringify(notSupported)}`);
console.log(`randomized signature, checked with verify: ${counts.randomized}`);
console.log(`different: ${different.length}`);
different.forEach((line) => console.log(`  ${line}`));
process.exit(different.length ? 1 : 0);
