#!/bin/bash
# The host proof of the ML-DSA engine (ios/Xaman/Libs/Security/Crypto/Mldsa.c + vendor/mldsa-native): the C code
# that iOS and Android compile, built for this machine. Not part of the app.
#
#   run.sh [work directory]        (default: $TMPDIR/xaman-mldsa-host; downloads are kept there)
#
# Needs: a C compiler (clang), git, curl, Node 24.7 or later (OpenSSL 3.5 with ML-DSA, for the cross-check).
# Steps (the script stops at the first failure):
#   1. the vendored files are the files of the upstream commit (a new clone + check-mldsa-vendor.sh)
#   2. the official vectors: NIST ACVP-Server and Wycheproof at fixed commits, SHA-256 of each file checked
#   3. build-mldsa-vectors.js: all cases for the host, and vectors-mldsa.json must be the file of the repository
#   4. kat: all cases through the engine, with the exact number of cases:
#      a. the object of the engine as an app build compiles it (no test functions): the code that ships
#      b. the engine with the test functions (the hedged cases with their random bytes, the expanded keys)
#      c. the two again with ASan + UBSan
#   5. fuzz with ASan + UBSan, without and with the test functions
#   6. stack depth without the scrub (fails when a wipe is missing; proved with a copy without one wipe), then
#      the residue check with the scrub
#   7. symbols and imports: the object of step 4a; proof that the check finds a test build and a second
#      source of random bytes
#   8. times
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
CRYPTO="$ROOT/ios/Xaman/Libs/Security/Crypto"
WORK="${1:-${TMPDIR:-/tmp}/xaman-mldsa-host}"
CC="${CC:-clang}"
MLDSA_NATIVE_COMMIT="$(sed -n 's/.*pq-code-package\/mldsa-native, commit `\([0-9a-f]\{40\}\)`.*/\1/p' "$CRYPTO/vendor/README.md" | head -1)"
ACVP_COMMIT=975de31eb83d87039ec88934fdc47d8c312b892d        # ACVP-Server v1.1.0.43
WYCHEPROOF_COMMIT=c0cfeee0654850a5f407628a00381e6e685227cd  # the commit of the other vector files
CASES=2473
mkdir -p "$WORK/acvp" "$WORK/wycheproof" "$WORK/build"
step() { echo; echo "== $1"; }

step "1. vendored files against a clone of mldsa-native ($MLDSA_NATIVE_COMMIT)"
if [ ! -d "$WORK/mldsa-native/.git" ]; then
    git clone -q https://github.com/pq-code-package/mldsa-native.git "$WORK/mldsa-native"
fi
git -C "$WORK/mldsa-native" cat-file -e "$MLDSA_NATIVE_COMMIT^{commit}" 2>/dev/null || git -C "$WORK/mldsa-native" fetch -q origin
"$HERE/../check-mldsa-vendor.sh" "$WORK/mldsa-native"

step "2. official vectors"
fetch() { # <url> <file> <sha256>
    [ -f "$2" ] || { mkdir -p "$(dirname "$2")"; curl -sfL -o "$2" "$1" || { echo "download failed: $1"; exit 2; }; }
    [ "$(shasum -a 256 "$2" | awk '{print $1}')" = "$3" ] || { echo "wrong SHA-256: $2"; exit 1; }
}
while read -r SUM FILE; do
    fetch "https://raw.githubusercontent.com/usnistgov/ACVP-Server/$ACVP_COMMIT/gen-val/json-files/$FILE" "$WORK/acvp/$FILE" "$SUM"
done <<'LIST'
361f47ca19d592adcc66ff2cb591686ad785fea157b295648738bed6921a68df ML-DSA-keyGen-FIPS204/expectedResults.json
43e81ad820e495dbcad086fe27c1008393a8c32100bbbff77c558c3f06dcefef ML-DSA-keyGen-FIPS204/prompt.json
8d86d120d128d2f2d29afb7843b7351677ac0f1bf649295d85b7bf3dd533949c ML-DSA-sigGen-FIPS204-tr1/expectedResults.json
0a81a213fb4825f0a9d8893a20445a3fed88a6f1832703548120b9588c74a08e ML-DSA-sigGen-FIPS204-tr1/prompt.json
228d011bbe274aeb93e22eea1e0d57b78f43795cf6a64fb5ef1e626485a0bedb ML-DSA-sigGen-FIPS204/expectedResults.json
447749d72817b211160d243311ce32302f3023e59c355b0f70be2bd3e9e7830d ML-DSA-sigGen-FIPS204/prompt.json
e1d84ef1b2f35196278ab0b0ed6a46ec62cc03d2dfa92c564199e1999bfb8ea6 ML-DSA-sigVer-FIPS204/expectedResults.json
e2cba4589389756fa0bea1a7e6837138bf0a81f9d14234c9ee8f6d33caa1654e ML-DSA-sigVer-FIPS204/prompt.json
LIST
while read -r SUM FILE; do
    fetch "https://raw.githubusercontent.com/C2SP/wycheproof/$WYCHEPROOF_COMMIT/testvectors_v1/$FILE" "$WORK/wycheproof/$FILE" "$SUM"
done <<'LIST'
82191a3caf22c00a2c0686ca7e29dbf45b91b6d1c361bdd5687fb228d423d442 mldsa_44_sign_noseed_test.json
cc12df1c6c7dd5591195151ed2ae98708bf5de2df24bb06dc00b031f7c60b8cd mldsa_44_sign_seed_test.json
f70759c95146ff3057ae9708438f6e8d25ba822e3af11d2e87bb20d9a9c39d0e mldsa_44_verify_test.json
a83aa58a50bad259d34e0ad626e7eacd095ee7ae80d9717c4cbe1c765edd7223 mldsa_65_sign_noseed_test.json
e26b2bb9ab8d45ed570ba6828c7e40b6fa3e1545bb8bc2c449c77531760133e0 mldsa_65_sign_seed_test.json
1ca235f61928421a173a171780beb00264ae9155dc33c52a11e1766cc7979034 mldsa_65_verify_test.json
911e90bfc5a40e1ebed21580c079bb5e7233e6bd87a35fa285af5870ecfb79ad mldsa_87_sign_noseed_test.json
6e801c2916fee64e71cd845928513726cdbfe688ef41be4544e472e4d8742c8e mldsa_87_sign_seed_test.json
54adffe10f6dad7941ffd97f77ad4e5c85cb3a54d44cf5ce1c95cb1757b9ba14 mldsa_87_verify_test.json
LIST
echo "17 files, SHA-256 correct"

step "3. vector files"
BEFORE="$(shasum -a 256 "$HERE/../vectors-mldsa.json" | awk '{print $1}')"
node "$HERE/../build-mldsa-vectors.js" "$WORK/acvp" "$WORK/wycheproof" --host-cases "$WORK/build/host-cases.txt"
[ "$(shasum -a 256 "$HERE/../vectors-mldsa.json" | awk '{print $1}')" = "$BEFORE" ] || { echo "FAILED: vectors-mldsa.json of the repository was not the output of build-mldsa-vectors.js (it is now)"; exit 1; }
echo "vectors-mldsa.json is the output of the script"

FLAGS="-Wall -Wextra -iquote $CRYPTO -iquote $HERE"
SANITIZE="-O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined"
HOOKS="-DXAMAN_MLDSA_TEST_HOOKS"
step "4. known answers: all cases"
# a. the object as an app build compiles it: -O2, no test functions. kat is linked with THIS object, and
#    step 7 checks the symbols of the same file.
$CC -O2 $FLAGS -c "$CRYPTO/Mldsa.c" -o "$WORK/build/Mldsa.o"
$CC -O2 $FLAGS "$WORK/build/Mldsa.o" "$HERE/kat.c" -o "$WORK/build/kat-app"
"$WORK/build/kat-app" "$WORK/build/host-cases.txt" $CASES
# b. with the test functions
$CC -O2 $FLAGS $HOOKS "$CRYPTO/Mldsa.c" "$HERE/kat.c" -o "$WORK/build/kat"
"$WORK/build/kat" "$WORK/build/host-cases.txt" $CASES | tail -2
# c. with ASan + UBSan
$CC $SANITIZE $FLAGS "$CRYPTO/Mldsa.c" "$HERE/kat.c" -o "$WORK/build/kat-app-sanitize"
$CC $SANITIZE $FLAGS $HOOKS "$CRYPTO/Mldsa.c" "$HERE/kat.c" -o "$WORK/build/kat-sanitize"
echo "with ASan + UBSan:"
"$WORK/build/kat-app-sanitize" "$WORK/build/host-cases.txt" $CASES | tail -2
"$WORK/build/kat-sanitize" "$WORK/build/host-cases.txt" $CASES | tail -2

step "5. fuzz with ASan + UBSan"
$CC $SANITIZE $FLAGS "$CRYPTO/Mldsa.c" "$HERE/fuzz.c" -o "$WORK/build/fuzz-app"
$CC $SANITIZE $FLAGS $HOOKS "$CRYPTO/Mldsa.c" "$HERE/fuzz.c" -o "$WORK/build/fuzz"
echo "without the test functions:"
"$WORK/build/fuzz-app" 20000
echo "with the test functions:"
"$WORK/build/fuzz" 20000
"$WORK/build/fuzz" 10000 0x1234567

step "6. stack"
$CC -O2 $FLAGS $HOOKS -DXAMAN_MLDSA_STACK_SCRUB_BYTES=64 "$CRYPTO/Mldsa.c" "$HERE/stack.c" -o "$WORK/build/stack-noscrub"
$CC -O2 $FLAGS $HOOKS "$CRYPTO/Mldsa.c" "$HERE/stack.c" -o "$WORK/build/stack"
# without the scrub: the depth, and no secret bytes left by the wipes alone (the mode fails when it finds some)
"$WORK/build/stack-noscrub" depth | tee "$WORK/build/depth.txt"
DEPTH="$(awk '/^max-depth/{print $2}' "$WORK/build/depth.txt")"
"$WORK/build/stack" residue "$DEPTH" | tail -5
# The check above can fail: a copy of the engine WITHOUT the wipe of the expanded secret key in the signing
# function (a scratch file in the work directory, never in the repository) must fail it.
mkdir -p "$WORK/build/scratch"
sed 's|^  xaman_mldsa_wipe(secretKey, sizeof(secretKey));$|  /* the wipe is removed for this test */|' "$CRYPTO/Mldsa.c" > "$WORK/build/scratch/MldsaNoWipe.c"
REMOVED=$(diff "$CRYPTO/Mldsa.c" "$WORK/build/scratch/MldsaNoWipe.c" | grep -c '^> ')
[ "$REMOVED" -eq 2 ] || { echo "FAILED: the test copy must lose 2 wipe lines (public key function, signing function), it lost $REMOVED"; exit 1; }
$CC -O2 $FLAGS $HOOKS -DXAMAN_MLDSA_STACK_SCRUB_BYTES=64 "$WORK/build/scratch/MldsaNoWipe.c" "$HERE/stack.c" -o "$WORK/build/stack-nowipe"
if "$WORK/build/stack-nowipe" depth > "$WORK/build/nowipe.txt"; then echo "FAILED: an engine without the wipe of the secret key passed the stack check"; exit 1; fi
grep "8-byte windows" "$WORK/build/nowipe.txt" | tail -1
echo "an engine without the wipe of the expanded secret key fails the check (as it must)"

step "7. symbols and imports"
$CC -O2 $FLAGS $HOOKS -c "$CRYPTO/Mldsa.c" -o "$WORK/build/Mldsa-test.o"
"$HERE/../check-mldsa-symbols.sh" --object "$WORK/build/Mldsa.o"
"$HERE/../check-mldsa-symbols.sh" --object "$WORK/build/Mldsa-test.o" --test-build
# the check must fail for a test build that is given as a Release build
if "$HERE/../check-mldsa-symbols.sh" --object "$WORK/build/Mldsa-test.o" >/dev/null; then echo "FAILED: the symbol check accepted a test build"; exit 1; fi
# The import list can fail: a copy of the engine with a second source of random bytes (a static function that
# calls arc4random_buf: no new global symbol, one new import) must fail the check.
{ cat "$CRYPTO/Mldsa.c"; printf '\n#include <stdlib.h>\n__attribute__((used)) static void xaman_mldsa_script_test(uint8_t *out) { arc4random_buf(out, 32); }\n'; } > "$WORK/build/scratch/MldsaSecondRandom.c"
$CC -O2 $FLAGS -c "$WORK/build/scratch/MldsaSecondRandom.c" -o "$WORK/build/MldsaSecondRandom.o"
if "$HERE/../check-mldsa-symbols.sh" --object "$WORK/build/MldsaSecondRandom.o" > "$WORK/build/second-random.txt"; then echo "FAILED: the import check accepted a second source of random bytes"; exit 1; fi
grep "IMPORT THAT IS NOT ON THE LIST" "$WORK/build/second-random.txt"
"$HERE/../check-mldsa-symbols.sh" --binary "$WORK/build/kat-app"
"$HERE/../check-mldsa-symbols.sh" --binary "$WORK/build/kat" --test-build
if "$HERE/../check-mldsa-symbols.sh" --binary "$WORK/build/kat" >/dev/null; then echo "FAILED: the binary check accepted a test build"; exit 1; fi
# A file without readable symbols must not pass as checked (exit 2), and --stripped says that no symbol was
# checked.
printf 'not a binary, but with the text mldsa-native v2.1.0 (C)\n' > "$WORK/build/not-a-binary"
STATUS=0; "$HERE/../check-mldsa-symbols.sh" --binary "$WORK/build/not-a-binary" >/dev/null || STATUS=$?
[ "$STATUS" -eq 2 ] || { echo "FAILED: a file without symbols gave exit $STATUS, not 2"; exit 1; }
"$HERE/../check-mldsa-symbols.sh" --binary "$WORK/build/not-a-binary" --stripped
echo "the checks refuse: a test build given as a Release build, a second source of random bytes, a file whose symbols cannot be read"

step "8. times on this machine"
"$WORK/build/stack" time 300

echo
echo "ALL HOST CHECKS PASSED"
