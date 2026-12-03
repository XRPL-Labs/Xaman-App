package libs.security.crypto;

import java.math.BigInteger;

/**
 * The two forms of an ECDSA signature of a 256-bit curve:
 * raw = r | s, each 32 bytes big-endian (IEEE P1363), and der = SEQUENCE { INTEGER r, INTEGER s } in strict DER.
 *
 * The parser accepts only the one correct encoding of a signature (no BER length forms, no padding, no data
 * after the end): the same rule as the iOS code (EcdsaSignature in CryptoPrimitives.swift).
 */
final class EcdsaSignature {
    private EcdsaSignature() {
    }

    /** @return {r, s}, or null when the bytes are not a signature in this form */
    static BigInteger[] parse(byte[] signature, String format) {
        if ("der".equals(format)) {
            return parseDer(signature);
        }
        if (signature.length != 64) {
            return null;
        }
        byte[] r = new byte[32];
        byte[] s = new byte[32];
        System.arraycopy(signature, 0, r, 0, 32);
        System.arraycopy(signature, 32, s, 0, 32);
        return new BigInteger[]{new BigInteger(1, r), new BigInteger(1, s)};
    }

    static BigInteger[] parseDer(byte[] der) {
        // 30 len 02 lenR r 02 lenS s; r and s at most 33 bytes, so every length is one byte below 0x80
        if (der == null || der.length < 8 || der.length > 72 || der[0] != 0x30) {
            return null;
        }
        int total = der[1] & 0xff;
        if (total >= 0x80 || total != der.length - 2) {
            return null;
        }
        int[] position = {2};
        BigInteger r = integer(der, position);
        if (r == null) {
            return null;
        }
        BigInteger s = integer(der, position);
        if (s == null || position[0] != der.length) {
            return null;
        }
        return new BigInteger[]{r, s};
    }

    private static BigInteger integer(byte[] der, int[] position) {
        int at = position[0];
        if (at + 2 > der.length || der[at] != 0x02) {
            return null;
        }
        int length = der[at + 1] & 0xff;
        int start = at + 2;
        if (length == 0 || length > 33 || start + length > der.length) {
            return null;
        }
        // negative values are not valid
        if ((der[start] & 0x80) != 0) {
            return null;
        }
        // a leading zero is only correct in front of a byte with the top bit set
        if (length > 1 && der[start] == 0x00 && (der[start + 1] & 0x80) == 0) {
            return null;
        }
        byte[] value = new byte[length];
        System.arraycopy(der, start, value, 0, length);
        position[0] = start + length;
        return new BigInteger(1, value);
    }

    static byte[] encode(BigInteger r, BigInteger s, String format) {
        if ("der".equals(format)) {
            byte[] rBytes = r.toByteArray();
            byte[] sBytes = s.toByteArray();
            byte[] out = new byte[6 + rBytes.length + sBytes.length];
            out[0] = 0x30;
            out[1] = (byte) (4 + rBytes.length + sBytes.length);
            out[2] = 0x02;
            out[3] = (byte) rBytes.length;
            System.arraycopy(rBytes, 0, out, 4, rBytes.length);
            out[4 + rBytes.length] = 0x02;
            out[5 + rBytes.length] = (byte) sBytes.length;
            System.arraycopy(sBytes, 0, out, 6 + rBytes.length, sBytes.length);
            return out;
        }
        byte[] out = new byte[64];
        copyFixed(r, out, 0);
        copyFixed(s, out, 32);
        return out;
    }

    private static void copyFixed(BigInteger value, byte[] out, int offset) {
        byte[] raw = value.toByteArray();
        int copy = Math.min(raw.length, 32);
        System.arraycopy(raw, raw.length - copy, out, offset + 32 - copy, copy);
    }
}
