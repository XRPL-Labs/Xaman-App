#!/bin/bash
# Checks what the ML-DSA engine (ios/Xaman/Libs/Security/Crypto/Mldsa.c) puts in a binary.
#
#   check-mldsa-symbols.sh --object <Mldsa.o> [--test-build]
#       The global symbols that the object defines are exactly the 6 functions of Mldsa.h: no function of the
#       vendored mldsa-native code is global (they are all static), and no test function (...ForTests) is there.
#       The symbols that the object IMPORTS are on a fixed list: the platform random function
#       (XamanMldsaPlatformRandom), the memory copy / clear functions and the stack helpers of the compiler.
#       Every other import fails the check: a second source of random bytes (arc4random_buf, getentropy, ...),
#       a file or log function, an allocator.
#       --test-build: the object of a test build (XAMAN_MLDSA_TEST_HOOKS): the 4 test functions must be there,
#       and the imports of the stack depth test function (pthread, mmap, calloc) are allowed too.
#   check-mldsa-symbols.sh --binary <file> [--test-build] [--stripped]
#       <file>: the app binary (Xaman.app/Xaman, Xaman.debug.dylib) or libxamancrypto.so.
#       The file has the engine (its name text is there), it has NOT the text that only a build with the test
#       functions has, and no global symbol of the vendored code or of a test function.
#       The symbol table must be readable and not empty: a file that `nm` cannot read, or a binary without
#       global symbols, is exit 2 (the check was not done), never a pass.
#       --stripped: say so when the binary has no symbol table on purpose; then only the two texts are
#       checked, and the output says that no symbol was checked.
#       --test-build: the text of the test functions must be there (a Debug build of the iOS app, the host
#       library of the Android unit tests, a host program with the test functions): proves that the check can
#       find it.
#
# Exit 0: correct. Exit 1: a wrong symbol or a test function. Exit 2: the check could not be done (wrong file,
# no readable symbols).
set -u
MODE=""; FILE=""; TEST=no; STRIPPED=no
while [ $# -gt 0 ]; do
    case "$1" in
        --object) MODE=object; FILE="${2:-}"; shift ;;
        --binary) MODE=binary; FILE="${2:-}"; shift ;;
        --test-build) TEST=yes ;;
        --stripped) STRIPPED=yes ;;
        *) MODE=""; break ;;
    esac
    shift
done
[ -n "$MODE" ] && [ -f "$FILE" ] || { echo "usage: check-mldsa-symbols.sh --object <Mldsa.o> | --binary <file> [--test-build] [--stripped]"; exit 2; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SOURCE="$ROOT/ios/Xaman/Libs/Security/Crypto/Mldsa.c"
ENGINE="$(sed -n 's/^  return "\(mldsa-native [^"]*\)";$/\1/p' "$SOURCE")"
MARKER="$(sed -n 's/^static const char xaman_mldsa_test_marker\[\] = "\([A-Z_]*\)";$/\1/p' "$SOURCE")"
[ -n "$ENGINE" ] && [ -n "$MARKER" ] || { echo "could not read the engine name and the test text from $SOURCE"; exit 2; }
NM=nm
# an ELF shared library needs the dynamic symbol table; llvm-nm of the NDK or of Xcode reads both forms
if [ "$(head -c 4 "$FILE" | od -An -c | tr -d ' ')" = '177ELF' ]; then NM="${LLVM_NM:-nm} -D"; fi
RAW="$($NM -g "$FILE" 2>/dev/null)"; NM_STATUS=$?
LIST="$(echo "$RAW" | awk 'NF >= 3 && $(NF-1) != "U" {print $NF}' | sed 's/^_//')"
SYMBOLS=$(echo "$LIST" | grep -c .)
FOUND=0
if [ "$STRIPPED" = no ] && { [ "$NM_STATUS" -ne 0 ] || [ "$SYMBOLS" -eq 0 ]; }; then
    echo "no global symbol could be read from $FILE (nm status $NM_STATUS): the check was NOT done. For a binary without a symbol table on purpose, give --stripped"
    exit 2
fi
if [ "$MODE" = object ]; then
    [ -n "$LIST" ] || { echo "no global symbol read from $FILE"; exit 2; }
    WANTED="XamanMldsaDigestBytes XamanMldsaEngine XamanMldsaGetSizes XamanMldsaPublicKey XamanMldsaSign XamanMldsaVerify"
    TESTS="XamanMldsaKeyPairForTests XamanMldsaSignWithRandomForTests XamanMldsaStackScrubBytesForTests XamanMldsaStackDepthForTests"
    for NAME in $WANTED; do
        echo "$LIST" | grep -qx "$NAME" || { echo "the object does not define $NAME: not the object of Mldsa.c?"; exit 2; }
    done
    ALLOWED="$WANTED"
    if [ "$TEST" = yes ]; then
        ALLOWED="$WANTED $TESTS"
        for NAME in $TESTS; do
            echo "$LIST" | grep -qx "$NAME" || { echo "a test build without $NAME"; FOUND=1; }
        done
    fi
    # symbols of the compiler for code coverage and of the sanitizers are not functions of the code
    for NAME in $(echo "$LIST" | grep -v -e '^__covrec_' -e '^__llvm_' -e '^__asan' -e '^__ubsan' -e '^$'); do
        echo " $ALLOWED " | grep -q " $NAME " || { echo "global symbol that is not a function of Mldsa.h: $NAME"; FOUND=1; }
    done
    # The imports: the names without their leading underscores (Mach-O has one more than ELF).
    IMPORTS="$($NM -u "$FILE" 2>/dev/null | awk 'NF {print $NF}' | sed 's/^_*//' | sort -u)"
    [ -n "$IMPORTS" ] || { echo "no import could be read from $FILE: the check was NOT done"; exit 2; }
    echo "$IMPORTS" | grep -qx 'XamanMldsaPlatformRandom' || { echo "the object does not import XamanMldsaPlatformRandom: not the object of Mldsa.c?"; exit 2; }
    ALLOWED_IMPORTS="XamanMldsaPlatformRandom memcpy memset memmove bzero memcpy_chk memset_chk memmove_chk stack_chk_fail stack_chk_guard chkstk_darwin aeabi_memcpy aeabi_memcpy4 aeabi_memcpy8 aeabi_memclr aeabi_memclr4 aeabi_memclr8 aeabi_memset aeabi_memset4 aeabi_memset8 aeabi_memmove aeabi_memmove4 aeabi_memmove8 llvm_profile_runtime"
    [ "$TEST" = yes ] && ALLOWED_IMPORTS="$ALLOWED_IMPORTS calloc free mmap munmap pthread_attr_init pthread_attr_setstack pthread_attr_destroy pthread_create pthread_join"
    for NAME in $IMPORTS; do
        echo " $ALLOWED_IMPORTS " | grep -q " $NAME " || { echo "IMPORT THAT IS NOT ON THE LIST: $NAME"; FOUND=1; }
    done
    echo "object: $(echo "$LIST" | grep -c .) global symbols, $(echo "$IMPORTS" | grep -c .) imports, test build: $TEST"
else
    grep -a -q -F "$ENGINE" "$FILE" || { echo "the text \"$ENGINE\" is not in $FILE: the wrong file, or a build without the engine"; exit 2; }
    HAS_MARKER=no
    grep -a -q -F "$MARKER" "$FILE" && HAS_MARKER=yes
    if [ "$TEST" = yes ]; then
        [ "$HAS_MARKER" = yes ] || { echo "a test build without the text of the test functions"; FOUND=1; }
    else
        [ "$HAS_MARKER" = no ] || { echo "TEST FUNCTIONS IN THE BINARY: the text $MARKER is in $FILE"; FOUND=1; }
        BAD="$(echo "$LIST" | grep -e 'ForTests$' -e 'WithRandom')"
        [ -z "$BAD" ] || { echo "test functions are global symbols:"; echo "$BAD"; FOUND=1; }
    fi
    VENDORED="$(echo "$LIST" | grep -i -e '^xaman_mldsa' -e '^mld_' -e '^PQCP_MLDSA' -e '^mldsa[0-9_]')"
    [ -z "$VENDORED" ] || { echo "global symbols of the vendored code:"; echo "$VENDORED"; FOUND=1; }
    if [ "$STRIPPED" = yes ]; then
        echo "binary (--stripped): engine \"$ENGINE\" found, text of the test functions: $HAS_MARKER, NO symbol checked ($SYMBOLS read)"
    else
        echo "binary: engine \"$ENGINE\" found, text of the test functions: $HAS_MARKER, $SYMBOLS global symbols read"
    fi
fi
exit $FOUND
