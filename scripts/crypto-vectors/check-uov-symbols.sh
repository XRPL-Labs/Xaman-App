#!/bin/bash
# Checks the global symbols of the UOV engine and of the vendored pqov code in an iOS binary: each must have the
# prefix xaman_uov_ (ios/Xaman/Libs/Security/Crypto/UovSymbols.h) or be a function of Uov.h.
#
#   check-uov-symbols.sh --object <Uov.o>
#       Every global symbol that the object defines must start with xaman_uov_ or be one of the functions of
#       Uov.h (XamanUov..., XamanXof). Finds a new global function of a vendor update.
#   check-uov-symbols.sh --object <Uov.o> --binary <app binary> [--stripped]
#       Also: no name of the vendored code (the prefixed symbols of the object, without the prefix) and no symbol
#       with a prefix of the library itself (pqov_uov_, ov_fips202_ref_) is a global symbol of the app binary
#       (Xaman.app/Xaman, or Xaman.debug.dylib of a Debug build), and the binary has symbols with the prefix.
#       --stripped: a binary whose symbols were removed (a Release build): no prefixed symbol is required.
#
# Exit 0: correct. Exit 1: a symbol without the prefix. Exit 2: the check could not be done.
set -u
OBJECT=""
BINARY=""
STRIPPED=no
while [ $# -gt 0 ]; do
    case "$1" in
        --object) OBJECT="${2:-}"; shift ;;
        --binary) BINARY="${2:-}"; shift ;;
        --stripped) STRIPPED=yes ;;
        *) echo "usage: check-uov-symbols.sh --object <Uov.o> [--binary <app binary> [--stripped]]"; exit 2 ;;
    esac
    shift
done
[ -n "$OBJECT" ] && [ -f "$OBJECT" ] || { echo "usage: check-uov-symbols.sh --object <Uov.o> [--binary <app binary> [--stripped]]"; exit 2; }
globals() {
    local list
    list="$(nm -gU "$1" 2>/dev/null)" || return 1
    echo "$list" | awk 'NF {print $NF}' | sed 's/^_//'
}
OBJECT_GLOBALS="$(globals "$OBJECT")" || { echo "nm could not read $OBJECT"; exit 2; }
PREFIXED="$(echo "$OBJECT_GLOBALS" | grep '^xaman_uov_')"
[ "$(echo "$PREFIXED" | grep -c .)" -ge 20 ] || { echo "the object has fewer than 20 symbols with the prefix xaman_uov_: not the object of Uov.c?"; exit 2; }
for NAME in XamanUovCheck XamanUovPublicKey XamanUovSign XamanUovVerify XamanXof; do
    echo "$OBJECT_GLOBALS" | grep -qx "$NAME" || { echo "the object does not define $NAME: not the object of Uov.c?"; exit 2; }
done
FOUND=0
# symbols of the compiler for code coverage and of the sanitizers are not functions of the code
OTHER="$(echo "$OBJECT_GLOBALS" | grep -v -e '^xaman_uov_' -e '^XamanUov[A-Za-z]*$' -e '^XamanXof$' -e '^__covrec_' -e '^__llvm_' -e '^__asan' -e '^__ubsan' -e '^$')"
if [ -n "$OTHER" ]; then echo "global symbols of the object without the prefix:"; echo "$OTHER"; FOUND=1; fi
echo "object: $(echo "$OBJECT_GLOBALS" | grep -c .) global symbols, $(echo "$PREFIXED" | grep -c .) with the prefix xaman_uov_"
if [ -n "$BINARY" ]; then
    [ -f "$BINARY" ] || { echo "no such file: $BINARY"; exit 2; }
    BINARY_GLOBALS="$(globals "$BINARY")" || { echo "nm could not read $BINARY"; exit 2; }
    for NAME in $(echo "$PREFIXED" | sed 's/^xaman_uov_//'); do
        if echo "$BINARY_GLOBALS" | grep -qx "$NAME"; then echo "global symbol of the binary without the prefix: $NAME"; FOUND=1; fi
    done
    LIBRARY="$(echo "$BINARY_GLOBALS" | grep -e '^pqov_uov_' -e '^ov_fips202_ref_')"
    if [ -n "$LIBRARY" ]; then echo "global symbols of the binary with a prefix of the library:"; echo "$LIBRARY"; FOUND=1; fi
    IN_BINARY=$(echo "$BINARY_GLOBALS" | grep -c '^xaman_uov_')
    if [ "$STRIPPED" = no ] && [ "$IN_BINARY" -eq 0 ]; then
        echo "no global symbol with the prefix xaman_uov_ in $BINARY: the wrong file, or a binary without symbols (use --stripped for a Release build)"
        exit 2
    fi
    echo "binary: $(echo "$BINARY_GLOBALS" | grep -c .) global symbols read, $IN_BINARY with the prefix xaman_uov_"
fi
exit $FOUND
