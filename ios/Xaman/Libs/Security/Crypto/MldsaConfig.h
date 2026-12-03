//
//  MldsaConfig.h
//  Xaman
//
//  The configuration of the vendored mldsa-native library (vendor/mldsa-native) for the ML-DSA engine (Mldsa.c).
//  The library reads this file through MLD_CONFIG_FILE; the options are described in the file
//  mldsa/mldsa_native_config.h of the library (not vendored: this file takes its place).
//
//  Written for Xaman. Not an upstream file.
//

#ifndef XAMAN_MLDSA_CONFIG_H
#define XAMAN_MLDSA_CONFIG_H

// The three parameter sets in one compilation unit: Mldsa.c includes the library three times and sets
// MLD_CONFIG_PARAMETER_SET (44, 65, 87) before each one.
#define MLD_CONFIG_MULTILEVEL_BUILD

// Every function of the library gets the name xaman_mldsa<set>_<name> (level dependent) or xaman_mldsa_<name>.
#define MLD_CONFIG_NAMESPACE_PREFIX xaman_mldsa

// No function and no table of the library is a global symbol: only the functions of Mldsa.h are.
#define MLD_CONFIG_INTERNAL_API_QUALIFIER static
#define MLD_CONFIG_EXTERNAL_API_QUALIFIER static

// The library never asks for random bytes: Mldsa.c gives the 32 random bytes of a hedged signature to the
// "internal" functions of FIPS 204 (ML-DSA.Sign_internal), and the key pair always comes from a seed.
#define MLD_CONFIG_NO_RANDOMIZED_API

// Not set, on purpose:
// - MLD_CONFIG_USE_NATIVE_BACKEND_ARITH / _FIPS202: the portable C code is used on every CPU, so that every
//   platform and ABI runs the same code.
// - MLD_CONFIG_NO_ASM: the value barriers and the zeroization of the library use inline assembly (clang).
// - MLD_CONFIG_CUSTOM_ALLOC_FREE: the working buffers are on the stack; Mldsa.c clears the stack after a call.
// - MLD_CONFIG_KEYGEN_PCT: Mldsa.c verifies every signature before it returns it.

#endif /* XAMAN_MLDSA_CONFIG_H */
