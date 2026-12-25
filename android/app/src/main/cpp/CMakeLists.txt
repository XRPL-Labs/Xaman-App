# The native library of the app module: libxamancrypto.so (docs/crypto-module.md, "UOV").
#
# It holds the UOV engine and the SHAKE functions of the crypto primitives, and the ML-DSA engine. The C source
# is the one that the iOS app compiles (ios/Xaman/Libs/Security/Crypto/Uov.c + vendor/pqov, Mldsa.c +
# vendor/mldsa-native): one copy for the two platforms.
# xaman_crypto_jni.c is the JNI layer for libs.security.crypto.Uov, xaman_mldsa_jni.c the one for Mldsa.

cmake_minimum_required(VERSION 3.13)
project(xamancrypto C)

get_filename_component(XAMAN_CRYPTO_DIR
    "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../ios/Xaman/Libs/Security/Crypto" ABSOLUTE)

add_library(xamancrypto SHARED
    xaman_crypto_jni.c
    "${XAMAN_CRYPTO_DIR}/Uov.c"
    # The ML-DSA engine (docs/crypto-module.md, "ML-DSA"): Mldsa.c + vendor/mldsa-native, the file that iOS
    # compiles; xaman_mldsa_jni.c is the JNI layer for libs.security.crypto.Mldsa. The engine includes
    # MldsaConfig.h by name: the include directory below gives it. Its test functions are never in this library:
    # nothing here sets the macro that turns them on. -O2 is also what its stack scrub is sized for.
    xaman_mldsa_jni.c
    "${XAMAN_CRYPTO_DIR}/Mldsa.c")

# -iquote: the vendored files include each other by bare name ("config.h", "params.h"); these folders are
# searched for such includes before every -I folder.
target_include_directories(xamancrypto PRIVATE "${XAMAN_CRYPTO_DIR}")
# ("SHELL:" keeps each pair together: CMake removes a repeated option such as -iquote.)
target_compile_options(xamancrypto PRIVATE
    "SHELL:-iquote \"${XAMAN_CRYPTO_DIR}/vendor/pqov/src\""
    "SHELL:-iquote \"${XAMAN_CRYPTO_DIR}/vendor/pqov/src/ref\""
    "SHELL:-iquote \"${XAMAN_CRYPTO_DIR}/vendor/pqov/src/amd64\""
    "SHELL:-iquote \"${XAMAN_CRYPTO_DIR}/vendor/pqov/utils\"")

# -O2 for every build type: a Debug build of the app must not have a slow engine.
# -fwrapv: one shift in the vendored AES key schedule goes into the sign bit of an int (vendor/README.md).
# Only the JNI functions are visible from outside the library.
target_compile_options(xamancrypto PRIVATE -O2 -fwrapv -fvisibility=hidden -Wall -Wextra)

# 16 KB pages (the default of NDK 28; stated here so that an older NDK gives the same result).
target_link_options(xamancrypto PRIVATE -Wl,-z,max-page-size=16384)
