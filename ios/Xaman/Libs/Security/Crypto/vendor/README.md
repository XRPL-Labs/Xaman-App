# Vendored reference implementations (iOS)

iOS has no system implementation of scrypt or Argon2. `../Kdf.c` compiles the two reference implementations in this
directory as one compilation unit and gives the app two functions (`../Kdf.h`): `XamanScrypt` and `XamanArgon2id`.
Android does not use this code: it has both functions in BouncyCastle.

The upstream files are **byte for byte** the files of the commits below (the SHA-256 list at the end). They are
not members of the Xcode target: only `Kdf.c` is, and it includes them. Do not edit them; to update, replace the
files, update this list and run the tests (`CryptoPrimitivesTest`: RFC 7914, RFC 9106 and the reference values).

## scrypt

| | |
|---|---|
| Origin | https://github.com/Tarsnap/scrypt, commit `cbdef576b8d4640e86b208fa3f063d4ec449110a` |
| Licence | BSD 2-clause (`scrypt/COPYRIGHT`, and the header of each file) |
| Upstream files | `crypto_scrypt-ref.c` (from `lib/crypto/`: the portable reference implementation), `crypto_scrypt.h` (from `lib-platform/crypto/`), `sysendian.h` (from `libcperciva/util/`), `COPYRIGHT` |
| Written for Xaman (NOT upstream) | `sha256.h`: only the declaration of `PBKDF2_SHA256` (static), which `Kdf.c` implements with CommonCrypto (the distribution has its own SHA-256 code for it, not taken). `insecure_memzero.h`: `memset_s` (the distribution uses a volatile function pointer in a `.c` file, not taken). |

## Argon2

| | |
|---|---|
| Origin | https://github.com/P-H-C/phc-winner-argon2, commit `f57e61e19229e23c4445b85494dbf7c07de721cb` |
| Licence | CC0 1.0 Universal or Apache 2.0, at the user's option (`argon2/LICENSE`, and the header of each file) |
| Upstream files | `include/argon2.h`, `src/argon2.c`, `src/core.c`, `src/core.h`, `src/ref.c` (the portable reference; not `opt.c`), `src/encoding.c`, `src/encoding.h`, `src/thread.c`, `src/thread.h`, `src/blake2/*` (without `blamka-round-opt.h`), `LICENSE` |
| Build | `Kdf.c` defines `ARGON2_NO_THREADS` (the lanes are computed one after the other: the same result) and is compiled with `-I vendor/argon2/include` (a per-file flag in the project file), because the sources include `argon2.h` by name. |
| Used | `argon2id_ctx` only (Argon2id, version 1.3) |

## SHA-256 of the upstream files

```
ac36638bcfcedb75441a5daeeaf4ef75b565911712583c272830e9fa7fddb590  argon2/LICENSE
25ed629feca91ca9d361441160c6fbc10318bb0fb3757555b418ed47b705b35b  argon2/include/argon2.h
b1289ec7134e8502e9113396fdac89402bf2575ee1b35e33fb7410f2fb63bb6d  argon2/src/argon2.c
ec9884fe834c30eb362f0cef3432a43a5c496b0d6d1d637a5a590a45bec4d79c  argon2/src/blake2/blake2-impl.h
196cd9adf0660474ea04cb686c122f3ca8c758445c5ff0806f438e6412ac8423  argon2/src/blake2/blake2.h
7eb2f3faac14c532fb75f645f518686f3ef0db4c7b9849a1ffc73d262b596281  argon2/src/blake2/blake2b.c
8d5fc886bbc0b55af10ac6f1e9a5995a4e8d4abace46642fb1832c84d38c3007  argon2/src/blake2/blamka-round-ref.h
d6ddc9e28c51d2c3b0d542c0c4678c4d9d788da048e4f557166030d0ef62618b  argon2/src/core.c
32f6ab8c0c313d9336d2731a001426b68d246bba5b362fabeaf593c333da7d37  argon2/src/core.h
7b9a0c019abc6fca7e6e0a9abd2f7b22a885f8831827cfbd4bfd4502dd9f7806  argon2/src/encoding.c
a4e0681ef4b0eb229a35760b603b7a32e9019cfe98c31732f747f087e5e39828  argon2/src/encoding.h
9ac347fd8dc737af69bbb93d56ac8b4ab5488152f606880c8d7fc4592e207647  argon2/src/ref.c
af2ab481fcf5ef00f1b2deb346bda3642797b417fc0ed98bfb7ae80e716f90d1  argon2/src/thread.c
650e713fb584de2e6aeb307e64228f95cef733ea667faa0bb111960aaace30ef  argon2/src/thread.h
35cae11c2152ded714d8833663746a6b3a5472b24d64bc9dea83af1bcfc33dee  scrypt/COPYRIGHT
6ae283580ec9b1d574929bbc74805ba580667b4b01bf0fa52617b449a0f99722  scrypt/crypto_scrypt-ref.c
b1179b31600c277a3bf600ed801d41ba3437d55d7076053e09bbacc44200a3f2  scrypt/crypto_scrypt.h
c4842afadff3e5bae1c8e8e0af8cc1c0e54d70ccf197da44b9c5652576b814b8  scrypt/sysendian.h
```
