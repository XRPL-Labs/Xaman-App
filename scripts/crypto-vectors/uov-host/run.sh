#!/bin/bash
# Host check of the UOV engine (ios/Xaman/Libs/Security/Crypto/Uov.c + vendor/pqov) on THIS machine.
# Not part of the app; it needs a C compiler (clang).
#
#   run.sh <kat directory> [limit]
#
# <kat directory>: the response files of the pqov library and manifest.tsv, as build-uov-vectors.js leaves them
# in <work>/kat. limit: at most that number of cases of each file (default: all 100).
#
# 1. Builds Uov.c with the options of the app (-O2 -fwrapv) and checks the global symbols of the object.
# 2. Runs every case of every response file through the engine (kat_check.c).
# 3. Builds Uov.c again with ASan + UBSan and runs 3 cases of each file and the fuzz program (fuzz.c).
# 4. The failure paths (faults.c): every allocation of a call fails in turn; a sign loop without a solution.
# Exit 0 when everything is correct.
set -u
KAT="${1:?usage: run.sh <kat directory> [limit]}"
LIMIT="${2:-0}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
CRYPTO="$ROOT/ios/Xaman/Libs/Security/Crypto"
[ -f "$KAT/manifest.tsv" ] || { echo "no manifest.tsv in $KAT"; exit 2; }
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
INC=(-I"$CRYPTO" -iquote "$CRYPTO/vendor/pqov/src" -iquote "$CRYPTO/vendor/pqov/src/ref" -iquote "$CRYPTO/vendor/pqov/src/amd64" -iquote "$CRYPTO/vendor/pqov/utils")
SAN=(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer -g)
CC="${CC:-clang}"
FAILED=0

"$CC" -O2 -fwrapv -Wall -Wextra "${INC[@]}" -c "$CRYPTO/Uov.c" -o "$WORK/Uov.o" || exit 2
"$CC" -O2 "${INC[@]}" "$HERE/kat_check.c" "$WORK/Uov.o" -o "$WORK/kat_check" || exit 2
bash "$HERE/../check-uov-symbols.sh" --object "$WORK/Uov.o" || FAILED=1

"$CC" -O1 -fwrapv "${SAN[@]}" "${INC[@]}" -c "$CRYPTO/Uov.c" -o "$WORK/UovSan.o" || exit 2
"$CC" -O1 "${SAN[@]}" "${INC[@]}" "$HERE/kat_check.c" "$WORK/UovSan.o" -o "$WORK/kat_check_san" || exit 2
"$CC" -O1 "${SAN[@]}" "${INC[@]}" "$HERE/fuzz.c" "$WORK/UovSan.o" -o "$WORK/fuzz_san" || exit 2

FILES=0
while IFS=$'\t' read -r FILE FIELD N M COMPRESSED HASH ROUNDS SEED SALT; do
    [ -n "$FILE" ] || continue
    FILES=$((FILES + 1))
    "$WORK/kat_check" "$KAT/$FILE" "$FIELD" "$N" "$M" "$COMPRESSED" "$HASH" "$ROUNDS" "$SEED" "$SALT" "$LIMIT" | sed "s|^$KAT/||" || FAILED=1
    [ "${PIPESTATUS[0]}" = 0 ] || FAILED=1
    "$WORK/kat_check_san" "$KAT/$FILE" "$FIELD" "$N" "$M" "$COMPRESSED" "$HASH" "$ROUNDS" "$SEED" "$SALT" 3 > "$WORK/san.txt" 2>&1 \
        || { FAILED=1; echo "sanitizer run of $FILE failed:"; tail -5 "$WORK/san.txt"; }
done < "$KAT/manifest.tsv"
echo "response files: $FILES (each also with 3 cases under ASan + UBSan)"

"$WORK/fuzz_san" 2500 7 || FAILED=1
"$WORK/fuzz_san" 2500 99 || FAILED=1

# the failure paths: every allocation fails in turn; the sign loop ends without a solution (under ASan + UBSan)
"$CC" -O1 -fwrapv "${SAN[@]}" "${INC[@]}" -DFAULT_ALLOC "$HERE/faults.c" -o "$WORK/faults_alloc" || exit 2
"$CC" -O1 -fwrapv "${SAN[@]}" "${INC[@]}" -DXAMAN_UOV_MAX_SIGN_ATTEMPTS=0 "$HERE/faults.c" -o "$WORK/faults_attempts" || exit 2
"$WORK/faults_alloc" || FAILED=1
"$WORK/faults_attempts" || FAILED=1
[ "$FAILED" = 0 ] && echo "host check: correct" || echo "host check: FAILED"
exit $FAILED
