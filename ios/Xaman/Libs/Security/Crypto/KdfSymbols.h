//
//  KdfSymbols.h
//  Xaman
//
//  The vendored C code in vendor/ (scrypt, Argon2, BLAKE2b) has global functions with short, common names
//  (initialize, finalize, copy_block, blake2b, argon2id_ctx, ...). The pods of the app are static libraries:
//  a pod with its own blake2b or argon2 would give a duplicate symbol at link time, or would use this copy.
//
//  Kdf.c includes this file before the vendored files, so that every one of those functions gets the prefix
//  xaman_kdf_ in the app binary. The vendored files are not changed.
//  The three argon2_thread_ functions are compiled out today (ARGON2_NO_THREADS); they are here so that a build
//  with threads would have the prefix too.
//  When a vendored file gets a new global function: add it here. XamanTests (CryptoPrimitivesTest,
//  testVendoredCodeHasPrefixedSymbols) and scripts/crypto-vectors/check-kdf-symbols.sh check the result.
//

#ifndef XAMAN_KDF_SYMBOLS_H
#define XAMAN_KDF_SYMBOLS_H

#define FLAG_clear_internal_memory xaman_kdf_FLAG_clear_internal_memory
#define allocate_memory            xaman_kdf_allocate_memory
#define argon2_ctx                 xaman_kdf_argon2_ctx
#define argon2_encodedlen          xaman_kdf_argon2_encodedlen
#define argon2_error_message       xaman_kdf_argon2_error_message
#define argon2_hash                xaman_kdf_argon2_hash
#define argon2_thread_create       xaman_kdf_argon2_thread_create
#define argon2_thread_exit         xaman_kdf_argon2_thread_exit
#define argon2_thread_join         xaman_kdf_argon2_thread_join
#define argon2_type2string         xaman_kdf_argon2_type2string
#define argon2_verify              xaman_kdf_argon2_verify
#define argon2_verify_ctx          xaman_kdf_argon2_verify_ctx
#define argon2d_ctx                xaman_kdf_argon2d_ctx
#define argon2d_hash_encoded       xaman_kdf_argon2d_hash_encoded
#define argon2d_hash_raw           xaman_kdf_argon2d_hash_raw
#define argon2d_verify             xaman_kdf_argon2d_verify
#define argon2d_verify_ctx         xaman_kdf_argon2d_verify_ctx
#define argon2i_ctx                xaman_kdf_argon2i_ctx
#define argon2i_hash_encoded       xaman_kdf_argon2i_hash_encoded
#define argon2i_hash_raw           xaman_kdf_argon2i_hash_raw
#define argon2i_verify             xaman_kdf_argon2i_verify
#define argon2i_verify_ctx         xaman_kdf_argon2i_verify_ctx
#define argon2id_ctx               xaman_kdf_argon2id_ctx
#define argon2id_hash_encoded      xaman_kdf_argon2id_hash_encoded
#define argon2id_hash_raw          xaman_kdf_argon2id_hash_raw
#define argon2id_verify            xaman_kdf_argon2id_verify
#define argon2id_verify_ctx        xaman_kdf_argon2id_verify_ctx
#define b64len                     xaman_kdf_b64len
#define blake2b                    xaman_kdf_blake2b
#define blake2b_final              xaman_kdf_blake2b_final
#define blake2b_init               xaman_kdf_blake2b_init
#define blake2b_init_key           xaman_kdf_blake2b_init_key
#define blake2b_init_param         xaman_kdf_blake2b_init_param
#define blake2b_long               xaman_kdf_blake2b_long
#define blake2b_update             xaman_kdf_blake2b_update
#define clear_internal_memory      xaman_kdf_clear_internal_memory
#define copy_block                 xaman_kdf_copy_block
#define crypto_scrypt              xaman_kdf_crypto_scrypt
#define decode_string              xaman_kdf_decode_string
#define encode_string              xaman_kdf_encode_string
#define fill_first_blocks          xaman_kdf_fill_first_blocks
#define fill_memory_blocks         xaman_kdf_fill_memory_blocks
#define fill_segment               xaman_kdf_fill_segment
#define finalize                   xaman_kdf_finalize
#define free_memory                xaman_kdf_free_memory
#define index_alpha                xaman_kdf_index_alpha
#define init_block_value           xaman_kdf_init_block_value
#define initial_hash               xaman_kdf_initial_hash
#define initialize                 xaman_kdf_initialize
#define numlen                     xaman_kdf_numlen
#define secure_wipe_memory         xaman_kdf_secure_wipe_memory
#define validate_inputs            xaman_kdf_validate_inputs
#define xor_block                  xaman_kdf_xor_block

#endif /* XAMAN_KDF_SYMBOLS_H */
