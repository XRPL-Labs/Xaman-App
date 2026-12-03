#!/bin/bash
# Checks the global symbols of the vendored key derivation code (scrypt, Argon2, BLAKE2b) in an iOS binary:
# each must have the prefix xaman_kdf_ (ios/Xaman/Libs/Security/Crypto/KdfSymbols.h).
#
#   check-kdf-symbols.sh --object <Kdf.o>
#       Every global symbol that the object defines must start with xaman_kdf_ or be one of the two entry
#       functions (XamanScrypt, XamanArgon2id). Finds a new global function of a vendor update.
#   check-kdf-symbols.sh <app binary>            (Xaman.app/Xaman, or Xaman.debug.dylib of a Debug build)
#       None of the names of KdfSymbols.h is a global symbol without the prefix, and the binary has global
#       symbols with the prefix (so that a check of the wrong file, or of a binary without symbols, fails).
#   check-kdf-symbols.sh --stripped <app binary>
#       The same for a binary whose symbols were removed (a Release build): no prefixed symbol is required.
#
# Exit 0: correct. Exit 1: a symbol without the prefix. Exit 2: the check could not be done.
set -u
MODE=binary
case "${1:-}" in --object) MODE=object; shift ;; --stripped) MODE=stripped; shift ;; esac
BINARY="${1:-}"
[ -n "$BINARY" ] || { echo "usage: check-kdf-symbols.sh [--object|--stripped] <file>"; exit 2; }
[ -f "$BINARY" ] || { echo "no such file: $BINARY"; exit 2; }
HEADER="$(cd "$(dirname "$0")/../.." && pwd)/ios/Xaman/Libs/Security/Crypto/KdfSymbols.h"
NAMES="$(sed -n 's/^#define \([A-Za-z0-9_]*\) *xaman_kdf_.*/\1/p' "$HEADER") PBKDF2_SHA256"
[ "$(echo $NAMES | wc -w)" -gt 40 ] || { echo "could not read the names from $HEADER"; exit 2; }
LIST="$(nm -gU "$BINARY" 2>/dev/null)" || { echo "nm could not read $BINARY"; exit 2; }
GLOBALS="$(echo "$LIST" | awk 'NF {print $NF}' | sed 's/^_//')"
PREFIXED=$(echo "$GLOBALS" | grep -c '^xaman_kdf_')
FOUND=0
if [ "$MODE" = object ]; then
  # symbols of the compiler for code coverage are not functions of the code
  OTHER="$(echo "$GLOBALS" | grep -v -e '^xaman_kdf_' -e '^XamanScrypt$' -e '^XamanArgon2id$' -e '^__covrec_' -e '^__llvm_' -e '^$')"
  if [ -n "$OTHER" ]; then echo "global symbols of the object without the prefix:"; echo "$OTHER"; FOUND=1; fi
  [ "$PREFIXED" -gt 0 ] || { echo "the object has no symbol with the prefix xaman_kdf_: not the object of Kdf.c?"; exit 2; }
  echo "$GLOBALS" | grep -qx 'XamanScrypt' || { echo "the object does not define XamanScrypt: not the object of Kdf.c?"; exit 2; }
else
  for NAME in $NAMES; do
    if echo "$GLOBALS" | grep -qx "$NAME"; then echo "global symbol without the prefix: $NAME"; FOUND=1; fi
  done
  if [ "$MODE" = binary ] && [ "$PREFIXED" -eq 0 ]; then
    echo "no global symbol with the prefix xaman_kdf_ in $BINARY: the wrong file, or a binary without symbols (use --stripped for a Release build)"
    exit 2
  fi
fi
echo "mode $MODE: $(echo $NAMES | wc -w | tr -d ' ') names checked, $(echo "$GLOBALS" | grep -c .) global symbols read, $PREFIXED with the prefix xaman_kdf_"
exit $FOUND
