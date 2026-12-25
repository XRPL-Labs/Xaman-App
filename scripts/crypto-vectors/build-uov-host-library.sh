#!/bin/bash
# Builds the UOV engine + its JNI layer as a library for THIS machine, for the JVM unit tests of the Android
# crypto primitives (android/app/build.gradle, task buildUovHostLibrary). The sources are the ones of
# libxamancrypto.so (android/app/src/main/cpp/CMakeLists.txt), with the same compiler options.
# The library also holds the ML-DSA engine and its JNI layer, here WITH the test functions of that engine
# (XAMAN_MLDSA_TEST_HOOKS: the known-answer cases of the hedged variant give their random bytes, the key
# generation cases give the expanded secret key; the Java side is MldsaTestHooks in the test sources).
# This is the only place that turns those test functions on for Android code, and its output never goes into
# the app (src/common/libs/__tests__/mldsaEngine.test.ts checks the build files of the app).
#
#   build-uov-host-library.sh <output directory>
#
# Needs: a C compiler (cc) and JAVA_HOME with the JNI headers. Output: libxamancrypto.dylib (macOS) or
# libxamancrypto.so (Linux). Not part of the app.
set -eu
OUT="${1:?usage: build-uov-host-library.sh <output directory>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CRYPTO="$ROOT/ios/Xaman/Libs/Security/Crypto"
JNI="$ROOT/android/app/src/main/cpp/xaman_crypto_jni.c"
: "${JAVA_HOME:?JAVA_HOME is not set}"
[ -f "$JAVA_HOME/include/jni.h" ] || { echo "no jni.h in $JAVA_HOME/include" >&2; exit 2; }
case "$(uname -s)" in
    Darwin) PLATFORM=darwin; NAME=libxamancrypto.dylib ;;
    *) PLATFORM=linux; NAME=libxamancrypto.so ;;
esac
mkdir -p "$OUT"
"${CC:-cc}" -shared -fPIC -O2 -fwrapv -fvisibility=hidden -Wall -Wextra \
    -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/$PLATFORM" \
    -I"$CRYPTO" -iquote "$CRYPTO/vendor/pqov/src" -iquote "$CRYPTO/vendor/pqov/src/ref" \
    -iquote "$CRYPTO/vendor/pqov/src/amd64" -iquote "$CRYPTO/vendor/pqov/utils" \
    -DXAMAN_MLDSA_TEST_HOOKS \
    "$JNI" "$CRYPTO/Uov.c" "$ROOT/android/app/src/main/cpp/xaman_mldsa_jni.c" "$CRYPTO/Mldsa.c" -o "$OUT/$NAME"
echo "$OUT/$NAME"
