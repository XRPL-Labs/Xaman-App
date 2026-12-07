/* eslint-disable max-len */
/**
 * Feature test: Post-quantum engine (issue 745). The known answers of the page.
 *
 * Data only: nothing here runs at import. Every value is PUBLIC test data, a copy from the vector files that the
 * tests of the repository use (scripts/crypto-vectors/README.md names the sources and their licences):
 *
 * - scripts/crypto-vectors/vectors-uov.json: SHAKE128 / SHAKE256 (FIPS 202, values of Node / OpenSSL) and the
 *   first case of 7 groups of the pqov library (seed, message, signature of the library, SHA-256 of the public key);
 * - scripts/crypto-vectors/vectors-uov-ledger.json: case 0 (UOV as a ledger implementation uses it);
 * - scripts/crypto-vectors/vectors-mldsa.json: for each of the sets 44 / 65 / 87 the first NIST ACVP key
 *   generation case and the first Wycheproof case with a seed (deterministic signature).
 *
 * `source` of each vector names the file, the group and the case. __tests__/vectors.test.ts compares every value
 * with these files.
 *
 * The app loads this file at its start, so the large answers are not here as bytes:
 * - a UOV public key (342 to 446,992 bytes): its SHA-256, as the vector file has it;
 * - an ML-DSA signature (2,420 to 4,627 bytes): its SHA-256, as the vector file has it (`rh`);
 * - an ML-DSA public key: the bytes for set 44 (1,312 bytes: the one long answer that is compared byte for byte);
 *   for the sets 65 and 87 and for the key of the Wycheproof seed the SHA-256 of the bytes of the vector file.
 */
import type { CryptoXof, MldsaParameterSet, UovParams } from '@common/libs/cryptoPrimitives';

/* Types ==================================================================== */
export interface ShakeVector {
    id: string;
    name: string;
    source: string;
    hash: CryptoXof;
    data: string;
    length: number;
    /** the output, hex */
    expected: string;
}

export interface UovVector {
    id: string;
    name: string;
    source: string;
    params: UovParams;
    seed: string;
    message: string;
    /** the signature of the library for `message` (w | salt) */
    signature: string;
    /** bytes (hex) that come before the public key in the hash; empty: the hash is of the public key alone */
    keyPrefix: string;
    publicKeyBytes: number;
    publicKeySha256: string;
}

export interface MldsaVector {
    id: string;
    name: string;
    parameterSet: MldsaParameterSet;
    publicKeyBytes: number;
    signatureBytes: number;
    keyGen: { source: string; seed: string; publicKey?: string; publicKeySha256?: string };
    sign: {
        source: string;
        seed: string;
        data: string;
        signatureSha256: string;
        publicKeySha256: string;
        publicKeySource: string;
    };
}

/* Vectors ==================================================================== */
export const SHAKE_VECTORS: ShakeVector[] = [
    {
        id: 'shake128-in0-out32',
        name: 'SHAKE128, 0 bytes in, 32 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake128 (values of Node / OpenSSL)", case "in0-out32"',
        hash: 'shake128',
        data: '',
        length: 32,
        expected: '7f9c2ba4e88f827d616045507605853ed73b8093f6efbc88eb1a6eacfa66ef26',
    },
    {
        id: 'shake128-in136-out137',
        name: 'SHAKE128, 136 bytes in, 137 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake128 (values of Node / OpenSSL)", case "in136-out137"',
        hash: 'shake128',
        data: '030a11181f262d343b424950575e656c737a81888f969da4abb2b9c0c7ced5dce3eaf1f8ff060d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6cdd4dbe2e9f0f7fe050c131a21282f363d444b525960676e757c838a91989fa6adb4',
        length: 137,
        expected:
            'c9b065cf999862c0c15d02ffa9450e5bf9b57d8457e3a366700de35043f450b4824f8f71f320454fb83ead19fd35ca85995f35c3ac30389bc89348b91a02b3e6ed61b955b8a3a4f5444cdbb8563b04c340b94766e67831415bbb944dc9c09e4066fdeb41249ff1edd0b11327b9099fb524c433e7eece752b4a2b61336992cdc0888e9540567c3a1029',
    },
    {
        id: 'shake128-in169-out169',
        name: 'SHAKE128, 169 bytes in, 169 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake128 (values of Node / OpenSSL)", case "in169-out169"',
        hash: 'shake128',
        data: '030a11181f262d343b424950575e656c737a81888f969da4abb2b9c0c7ced5dce3eaf1f8ff060d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6cdd4dbe2e9f0f7fe050c131a21282f363d444b525960676e757c838a91989fa6adb4bbc2c9d0d7dee5ecf3fa01080f161d242b323940474e555c636a71787f868d949b',
        length: 169,
        expected:
            '30454dd0f630ab1bb8fada554060d54012efdbb8e782d013f83a16af1282ca8158bbd3cd16300be2c0433a1e7da75f049b033913c5a74ce6c648b1b25dbc72fc1cb715e0ccd4622617572cb4fde7636a4b1f72f9477d35addc18119ab656a552c8a30d20fe574794a7581b21e6bd6c095afd6ac5c1022fc3c6b70f0b8c01c227e6f44dd1ed119efaae5319676b7ce0356defe665ff228577b0e35a44e4536919b163c2784010bd09dc',
    },
    {
        id: 'shake256-in0-out32',
        name: 'SHAKE256, 0 bytes in, 32 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake256 (values of Node / OpenSSL)", case "in0-out32"',
        hash: 'shake256',
        data: '',
        length: 32,
        expected: '46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f',
    },
    {
        id: 'shake256-in136-out137',
        name: 'SHAKE256, 136 bytes in, 137 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake256 (values of Node / OpenSSL)", case "in136-out137"',
        hash: 'shake256',
        data: '030a11181f262d343b424950575e656c737a81888f969da4abb2b9c0c7ced5dce3eaf1f8ff060d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6cdd4dbe2e9f0f7fe050c131a21282f363d444b525960676e757c838a91989fa6adb4',
        length: 137,
        expected:
            'c00f43811e5b4a38e14e3c06d8a5ce34115a19cd604ce5bac6c3823b76046d5c6b149f173bef3089dbfe66774f9723bc344ecbaa7e9674df4ceb8558811423c5913b6167176f8c2e18378ec5f62a4342aff67ea93d488ca27140a678ce2163ff449e2fad54a00e0e2ab9c0d8a15379cdde8c9de63b699ea9bb935d384f92a76e28b18d0b7dfea5e871',
    },
    {
        id: 'shake256-in169-out169',
        name: 'SHAKE256, 169 bytes in, 169 bytes out',
        source: 'vectors-uov.json, group "FIPS 202 shake256 (values of Node / OpenSSL)", case "in169-out169"',
        hash: 'shake256',
        data: '030a11181f262d343b424950575e656c737a81888f969da4abb2b9c0c7ced5dce3eaf1f8ff060d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6cdd4dbe2e9f0f7fe050c131a21282f363d444b525960676e757c838a91989fa6adb4bbc2c9d0d7dee5ecf3fa01080f161d242b323940474e555c636a71787f868d949b',
        length: 169,
        expected:
            'e76eaecce9983b4be8a8b9cd8b5a457e9b6995449ad142af68a83a0e171e52bb638feadda7d5732e1596f07e6a05e58b8668c23733ebf58ae88f783f6bbef4eb54935702cc44283ced92cf1aa4362c916567e1fd0256d167ccc16b750b8f6e8aed4bdd9b4f853fcc4524a3b83544e1bde7b980d8349688db0995869eb82c48e29b5786be73a9759d121c68acdb868fcc4fac5a9b5904aec79600f1a6d304fd515a28cd672b85e1d3d4',
    },
];

export const UOV_VECTORS: UovVector[] = [
    {
        id: 'uov-256-119-45',
        name: 'OV(256,119,45) compressed, shake256, aes128ctr',
        source: 'vectors-uov.json, group "pqov KAT OV(256,119,45)", case "0"',
        params: {
            field: 256,
            n: 119,
            m: 45,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            '560652772e8aafccba2ca4719537906164a9bf5c066ebbdb485bd4f46d404fa2f31d95d985f6a8f93e56c8d2c4bd40e2263b533d15dbd66b310ec80f059f5492b521ee8aadc3292eed319d2364f005fb8e8fbde5b81e91852ebaa92eccc745bbed4cf6e40e0ee9a6acb0bc7f27b559d299b40e47f235358626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 46591,
        publicKeySha256: 'ff4fc87d3a34878982553f2d9d648dd6ac191f910027cb6bf1611e75cba5e455',
    },
    {
        id: 'uov-16-160-64',
        name: 'OV(16,160,64) compressed, shake256, aes128ctr',
        source: 'vectors-uov.json, group "pqov KAT OV(16,160,64)", case "0"',
        params: {
            field: 16,
            n: 160,
            m: 64,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            'a355a5e07ae95394b9d6f2ffd2323583f62d9673b4410d8702c697ee0f36156da6b3e34deb043c63d85c1b9c3cae7c9fa01aca369305a93a592401cc35f807395e99d24b4f54f6be3ec9c0ff1a9017a48626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 66576,
        publicKeySha256: 'e0f7c8851e0542040e9265964b3079dda4ed6400027172bc9d39bd9625bd85cb',
    },
    {
        id: 'uov-256-193-72',
        name: 'OV(256,193,72) compressed, shake256, aes128ctr',
        source: 'vectors-uov.json, group "pqov KAT OV(256,193,72)", case "0"',
        params: {
            field: 256,
            n: 193,
            m: 72,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            'f0520c1dd1b59b6569330286c0fe64db82284d5ced197cef0b098d1c9bf6f82edcc9b10cf7f91f4511a2fa36743b32d532328c9a8ace96060984c2203e57f959153f9d16964c0ce7e8731d3d44cc0426ceb814b3a326a40aa58abd205de520ac59f16bb33a48a9e600a4a03c4dbdf8709a05905d0e460b91391e6c2f8caa9f47c03056a1491aab7a53286c18fb7c585283416c6bc6a571856847c909ed5561bfd1b7025c7052fc3b5b31a18a23b99ec624ee449aecc858e4eddd04c0cc776bfc728626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 189232,
        publicKeySha256: '1293de9536689fe3c4d309f92558522337b47260ca713f89473d34968617f224',
    },
    {
        id: 'uov-256-259-96',
        name: 'OV(256,259,96) compressed, shake256, aes128ctr',
        source: 'vectors-uov.json, group "pqov KAT OV(256,259,96)", case "0"',
        params: {
            field: 256,
            n: 259,
            m: 96,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            'db7e537128d64189d6048af304a0d7e208fba01290fbc7864b6b24f7165c56b39c4f66ad6108a2d50c94649144e3c7048e36e20ec22b61f3a39252c619f00d8822dcace722150177eb8a3f71027c9d18701c6585dc08710c22641f22feb349b68ecaae2248db553eaf3cae133d56647c70e2639f3e4ba8ffec98152443bbeb927ba91bbf3c26e1137ddc1671318eb7e291cc1685d3df9b241d65257b8860207db263e1f285e5fe85d1253d45d2db2202b22d30e4da07645ab9abaac45882f3d4fe7009fa704cf15347cee48c445270d53c8c5c980a47322f87025e01da6df7ce9102be2c42ac91d11cd6561dd1ac2936e87e5d58fd24c56d4e01ea8aa406c5914d59c38626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 446992,
        publicKeySha256: 'fb0f78e8ee2dab7004d04d85ee2845cbc7343cd295c8a9bc7aa1fe076b9a9eb0',
    },
    {
        id: 'uov-256-18-2-classic',
        name: 'OV(256,18,2) classic, shake256, aes128ctr',
        source: 'vectors-uov.json, group "pqov with sizes OV(256,18,2) seed 32 salt 16", case "0"',
        params: {
            field: 256,
            n: 18,
            m: 2,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'classic',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature: '64f90b1f037d7bf302b33c6f53965e7f91f28626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 342,
        publicKeySha256: '64bbca7443d02d042fee5d19050a8979179cb94cd79e8de387a8f2aeeeb16608',
    },
    {
        id: 'uov-256-119-45-4r',
        name: 'OV(256,119,45) compressed, shake256, aes128ctr-4r',
        source: 'vectors-uov.json, group "pqov build option Ip-pkc-4r", case "0"',
        params: {
            field: 256,
            n: 119,
            m: 45,
            hash: 'shake256',
            expander: 'aes128ctr-4r',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            '170dce2e846069731409afd304414754f107d375b2d9fe3c12d4e6d1ed93489b0e00a2d409d0f83e632f26b7dae948c407cf65f2ec82fb509d8f7d7f580209eedab8999f789558d99624186fe20b732e2b7b64c260f1aeb0a10e913c170640a140157ed600141540059b834c6f487d13782aa66de3ebcb8626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 46591,
        publicKeySha256: '081f5dbd563ba547ce067b6fbb284edc3f7fb0ff65860f08f899748dbf5534fe',
    },
    {
        id: 'uov-256-119-45-shake128',
        name: 'OV(256,119,45) compressed, shake128, aes128ctr',
        source: 'vectors-uov.json, group "pqov build option Ip-pkc-s128", case "0"',
        params: {
            field: 256,
            n: 119,
            m: 45,
            hash: 'shake128',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '7c9935a0b07694aa0c6d10e4db6b1add2fd81a25ccb148032dcd739936737f2d',
        message: 'd81c4d8d734fcbfbeade3d3f8a039faa2a2c9957e835ad55b22e75bf57bb556ac8',
        signature:
            '4a5383f0301afb8766298712eab610f2d14b5643a197c10fc848aff1128927a9dcb5e6c25d992d52c45840184136a7ab2c32c5685b092a9b158ed2aeb50d8fc895321b3a5dd8659dae2ea821b43cfa632ab770e2c27a9e82906ca134c3ecb0ae164c865eac7bab6463564e8d916bbc66f3da168e6b90aa8626ed79d451140800e03b59b956f821',
        keyPrefix: '',
        publicKeyBytes: 46591,
        publicKeySha256: '1c702d057628d7c158338d0273da04f23a4b85db4ad03a2799c4958845078974',
    },
    {
        id: 'uov-ledger-0',
        name: 'Ledger rules, OV(256,119,45) compressed',
        source: 'vectors-uov-ledger.json, case 0 (src/tests/libxrpl/protocol/UOV.cpp:55)',
        params: {
            field: 256,
            n: 119,
            m: 45,
            hash: 'shake256',
            expander: 'aes128ctr',
            saltBytes: 16,
            secretSeedBytes: 32,
            publicSeedBytes: 16,
            keyForm: 'compressed',
        },
        seed: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
        message: '7872706c6420756f76207465737420766563746f72206d65737361676520302e',
        signature:
            '59499b80ee9fbb1e322e5ad748ccf39fc4ef38be3d636579714029f6a3cb71522bb8699eadabcfc3ee9e648cdd1fd4b3ed76cda68c2d7afda7a2ddff51b62deb549ef4af2e4252647c15a9e2999c472098d5a5dee2e4521368fa2136e7dca0e9354990e608c1c5c9c0f723d48b98f840bc251f36269dc5a0a1a2a3a4a5a6a7a8a9aaabacadaeaf',
        keyPrefix: 'f001',
        publicKeyBytes: 46591,
        publicKeySha256: '4dce7b4290e90e8cabc66177870bc0c509864f8476e49474ee548a57a9322234',
    },
];

export const MLDSA_VECTORS: MldsaVector[] = [
    {
        id: 'mldsa-44',
        name: 'ML-DSA-44',
        parameterSet: 44,
        publicKeyBytes: 1312,
        signatureBytes: 2420,
        keyGen: {
            source: 'vectors-mldsa.json, group "acvp ML-DSA-keyGen-FIPS204", set 44, case "keyGen#1/1"',
            seed: '7194b13c95231010afd2c909992bd2003ba6f437c3886bdbe3f6b867a14ba161',
            publicKey:
                '0b89806f0eec39f2891116152ed4319d4260dfb8ac0710765bd497e6e1de17783cf81e435a412eabef5db3af5d15867bbb4c60f8cf98ba31bad6d41a5f8eb0c11b632c3f19d844a223c353bd182883dcf13b5c97823d0c0e6902db25ad8d344a37f59f4afaca5bc8874792da1e6a3eae742ab7034b20a4ab75a93bca4b68002dd242ced348920b7e5abf645a0e2e79617bcb3ee7ba972b3e718d3effc59b1869814ba3f526927477b12bf25cbad8b04b09905fdad3820715a8b9a905de1cd65eff6b0b0886305efb6cfeec9e90b5ef9a5aaec45c753298e8df9b017ce0fec9b7431b20775ce8cb11f1f42d1d9fe936d0803196e71addc26cc430cc3b69760c7ccafab7651e21baa28f92bbff1c4a6eef156d6f08f80b5e3b6fc943e6e984378b90888d09a6ea38b0ba86a3446211452e076dc9f65620014205d5271c7a44fec3cc5375eb246affc11b26cafb8b96cee3a68e31642e3d69b9130795f25ed818ebb211cd8be648adb5c8a120c8186017727fbcab31c7425c08fe9195de6bdbada5778d727ee5cde0674facb7ab81786357b529c71ddb24df770e8e95e5f3112bd297b352cb91b08ed1097a98e87bd7ce4235b8dd42292cd4c59d87c1f0ff00734aa22d7cae4361adc47742c897601048526702538828ba3c3a959990c0e99463fd22417e147ff2daa74c0c8d3a06e9703a2e160590086db8011a3d9cec5ae6348706f87cb2379632ce56e660a0ba1b30e3846c5b5c6c0339dd993e543a5322af5a11fc7040a2df23a0b43e882d7a0ff4431a723bbb918aff7f14bc045cbe94bcab27ae3109147b588665ef486006562b1297016efde787b46237060ee431e0f011166f916aa0789a7647103b7400a1cbcf0e22bd7b6dd2bb3ec51ec98f0ec6a5baa4cdc83f993d302f8fa849f2046b78aa32f0b3751885ecb941799e250e6546dca5c20c24845190f239edc20dda77353d555de61509ca6d3c6dc3195bbc6f1703cb03ead5e7fcbcf5d196e9ab71522408e11d6337c74f9a31eb22ad084a19132bf72e7076a9743ed070aba78789791824e050cd27694c2648263d1200811fa1b81a00b8fc09cb7a338795e54f6598d7753395f05c60e6eba9630912b7aa8caab3017565def72c7929f4e7736c2b8043feb448801e2ded704e834294b69f6a109c0968214fdc5c3ff0d1b1555d617e16df61829231962c59b22a10fe400f8b8cb2a3f19fb4b2e8d087f22687506e7f0d061857d1c1789c7f55b899ff4b322982d64bd0aa751d5bee320b135c7f5ddcd5e6245b57dd22f44042f2ba6de942365a59fd0c6b0f20c07b71277c6ee7dd9d225032605aed1d3cf8242eb85c33a0afc3ab42764088d8f4a80faf804cd84360b2055181e58a0b5ad4c367abc667982045ad0fd7e048af8c326d5db60233302b107e515b15b0f90e5f348c54192b559b4c0a86cdf0719387ea3ff6b1d60b324a98963c56927e2b8dd5a39ac792aeb85ebdbd8dc34b395c2b4def4d853ac21a7660348ea8c96c943de0baff3aa6849179e5ef2baa1731c81c605bec3860fc4a6a08cc9f75bde9533511780ff1e0b01d34c0dc3eb80a7e2f52a7a4b815dda98ea775dfe0c5b3d419b05934dda05a9616c0978cc99cc8d7b68227bd846419d765956c3d7aa811ce60af22df322fef0dce38c4278e0237f1d29ef139e201c8ecb4d36e79910d06c5ca4caa8c2886b96de6edd40d2499e30eb942f22bebf6ed5c8e37df9557e74d67dc467baafa68f1ce37c8bd9b3a4f9de71670128125aa16aca7232239575e1c6819c820ad16832f23647dd53c5740a8552f86901aa4f883efd5a3efd7c3bf458c5122712d44be43306c9b8264',
        },
        sign: {
            source: 'vectors-mldsa.json, group "wycheproof mldsa_44_sign_seed_test", case "mldsa_44_sign_seed_test#1"',
            seed: '2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a',
            data: '48656c6c6f20776f726c64',
            signatureSha256: '8cd6fc03daa72e87210a4e721523e84c14f27733789075e65736744d4787fdd5',
            publicKeySha256: 'd87f8ca136ac1aa55e2d6c4521680efb3a378cbb9bc0bfb446e9c60893931ea3',
            publicKeySource:
                'vectors-mldsa.json, group "wycheproof mldsa_44_verify_test", case "mldsa_44_verify_test#1" (publicKey)',
        },
    },
    {
        id: 'mldsa-65',
        name: 'ML-DSA-65',
        parameterSet: 65,
        publicKeyBytes: 1952,
        signatureBytes: 3309,
        keyGen: {
            source: 'vectors-mldsa.json, group "acvp ML-DSA-keyGen-FIPS204", set 65, case "keyGen#2/26"',
            seed: 'a991fd42b071d49c48ae3e75c647459e0daad1e1ba356a04801912d3294bcff8',
            publicKeySha256: 'b1a7d0d2f0d7a04b9d5ffccd9bd578864dab4a01cdd7f70a05cd1f4f0672e43a',
        },
        sign: {
            source: 'vectors-mldsa.json, group "wycheproof mldsa_65_sign_seed_test", case "mldsa_65_sign_seed_test#1"',
            seed: '2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a',
            data: '48656c6c6f20776f726c64',
            signatureSha256: '39fbbb0d97a52c79844213b325af823a7f16a174e00a5b3daeb3e6e6d1c89681',
            publicKeySha256: 'b7acce2ddb11f8cc1aa46e2bafac6eacfa2b732ef192bd636ad8d3a56d649c66',
            publicKeySource:
                'vectors-mldsa.json, group "wycheproof mldsa_65_verify_test", case "mldsa_65_verify_test#1" (publicKey)',
        },
    },
    {
        id: 'mldsa-87',
        name: 'ML-DSA-87',
        parameterSet: 87,
        publicKeyBytes: 2592,
        signatureBytes: 4627,
        keyGen: {
            source: 'vectors-mldsa.json, group "acvp ML-DSA-keyGen-FIPS204", set 87, case "keyGen#3/51"',
            seed: 'a16f5b0796703e2d1a0140a35cbf36efabe70e752ba59b6a9a0e9c4b05302f73',
            publicKeySha256: '33f49649f05ec2fc3b050007b18ade043bbc8d1c0ded03a269d540486daaa5f4',
        },
        sign: {
            source: 'vectors-mldsa.json, group "wycheproof mldsa_87_sign_seed_test", case "mldsa_87_sign_seed_test#1"',
            seed: '2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a',
            data: '48656c6c6f20776f726c64',
            signatureSha256: '1ad45bd0419e694375bd38ec11d8e0c228ab9ffac2fce4adbe6218d9c949e293',
            publicKeySha256: 'd43128fa8a8c785c1d44c9e7db538dbf9dd88fe6c8ad911a344bcec1017c6d54',
            publicKeySource:
                'vectors-mldsa.json, group "wycheproof mldsa_87_verify_test", case "mldsa_87_verify_test#1" (publicKey)',
        },
    },
];
