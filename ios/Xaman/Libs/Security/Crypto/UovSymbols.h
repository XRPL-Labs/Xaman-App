//
//  UovSymbols.h
//  Xaman
//
//  The vendored pqov code (vendor/pqov) is compiled as one unit, Uov.c. Its global functions get the prefix
//  xaman_uov_ in the app binary, so that a pod with its own copy of pqov, of the fips202 code or of the
//  fixsliced AES code cannot give a duplicate symbol or use this copy. The vendored files are not changed.
//
//  Three sources of the prefix:
//  - the matrix functions: the macro PQOV_NAMESPACE of pqov, which Uov.c defines again after params.h;
//  - the SHAKE functions: the macro FIPS202_NAMESPACE of fips202.h, which Uov.c defines again;
//  - the four AES functions of aes128_4r_ffs.c, which has no such macro: the list below.
//  When a vendored file gets a new global function without a namespace macro: add it here.
//  scripts/crypto-vectors/check-uov-symbols.sh checks the result (every global symbol of the object file is
//  XamanUov..., XamanXof or has the prefix).
//

#ifndef XAMAN_UOV_SYMBOLS_H
#define XAMAN_UOV_SYMBOLS_H

#define aes128_keyschedule_ffs_lut    xaman_uov_aes128_keyschedule_ffs_lut
#define aes128_encrypt_ffs            xaman_uov_aes128_encrypt_ffs
#define aes128_4r_keyschedule_ffs_lut xaman_uov_aes128_4r_keyschedule_ffs_lut
#define aes128_4r_encrypt_ffs         xaman_uov_aes128_4r_encrypt_ffs

#endif /* XAMAN_UOV_SYMBOLS_H */
